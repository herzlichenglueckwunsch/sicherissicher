'use strict';
/**
 * Eingehendes E-Mail-Relay: pollt das Catch-All-Postfach von RELAY_DOMAIN.
 *
 * Ablauf pro ungelesener Mail:
 *   1. Alias-ID aus To / Delivered-To / X-Original-To ziehen
 *   2. passende Meldung suchen
 *   3. Body (ohne zitierten Verlauf) verschluesselt in den Thread schreiben
 *   4. Meldung als "ungelesene Antwort" markieren + Push an alle Admins
 *   5. Mail im Postfach loeschen - sie enthaelt die Klartext-Adresse des
 *      Melders, die soll dort nicht liegenbleiben.
 *
 * Mails ohne erkennbaren Alias werden nur als gelesen markiert und
 * liegengelassen (koennten legitime Mails an das Postfach sein).
 */
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { db } = require('../lib/db');
const { config } = require('../lib/config');
const { encrypt } = require('../lib/crypto');
const { nowIso, clean, stripQuotedReply } = require('../lib/util');
const { parseAliasFromAddress } = require('./mailer');
const push = require('./push');

const AAD_MSG = 'report_messages.body';

let running = false;
let timer = null;

function addressesOf(parsed) {
  const out = [];
  const push2 = (v) => {
    if (!v) return;
    if (Array.isArray(v)) v.forEach(push2);
    else if (v.value) v.value.forEach((a) => a.address && out.push(a.address));
  };
  push2(parsed.to);
  push2(parsed.cc);
  const h = parsed.headers;
  for (const key of ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to']) {
    const val = h && h.get(key);
    if (typeof val === 'string') out.push(val);
    else if (val && val.text) out.push(val.text);
    else if (Array.isArray(val)) val.forEach((v) => out.push(String(v)));
  }
  return out;
}

function findAlias(parsed) {
  for (const addr of addressesOf(parsed)) {
    const alias = parseAliasFromAddress(addr);
    if (alias) return alias;
  }
  // Fallback: X-Entity-Ref-ID aus unserer eigenen ausgehenden Mail
  const ref = parsed.headers && parsed.headers.get('x-entity-ref-id');
  if (typeof ref === 'string' && /^[a-z0-9]{8,64}$/.test(ref)) return ref;
  return null;
}

function ingest(parsed) {
  const alias = findAlias(parsed);
  if (!alias) return { matched: false };

  const report = db.prepare('SELECT id, public_ref FROM reports WHERE alias_id = ?').get(alias);
  if (!report) return { matched: false };

  const msgId = parsed.messageId || null;
  if (msgId) {
    const dup = db.prepare('SELECT id FROM report_messages WHERE email_msg_id = ?').get(msgId);
    if (dup) return { matched: true, duplicate: true, reportId: report.id };
  }

  const raw = parsed.text || (parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : '');
  const body = clean(stripQuotedReply(raw), 8000) || '(leere Nachricht)';

  db.prepare(
    'INSERT INTO report_messages (report_id, direction, admin_id, body_enc, email_msg_id, delivery, created_at) ' +
    "VALUES (?, 'in', NULL, ?, ?, 'received', ?)"
  ).run(report.id, encrypt(body, AAD_MSG), msgId, nowIso());

  db.prepare('UPDATE reports SET has_unread_reply = 1, updated_at = ? WHERE id = ?')
    .run(nowIso(), report.id);

  return { matched: true, reportId: report.id, publicRef: report.public_ref };
}

async function pollOnce() {
  if (!config.imap.enabled || running) return { skipped: true };
  running = true;
  const client = new ImapFlow({
    host: config.imap.host,
    port: config.imap.port,
    secure: config.imap.secure,
    auth: { user: config.imap.user, pass: config.imap.pass },
    logger: false,
  });

  const touched = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock(config.imap.mailbox);
    try {
      const uids = await client.search({ seen: false }, { uid: true });
      for (const uid of (uids || []).slice(0, 50)) {
        let parsed;
        try {
          const dl = await client.download(uid, undefined, { uid: true });
          parsed = await simpleParser(dl.content);
        } catch (err) {
          console.error('[imap] Mail nicht lesbar:', err.message);
          continue;
        }
        let res;
        try { res = ingest(parsed); } catch (err) {
          console.error('[imap] Verarbeitung fehlgeschlagen:', err.message);
          continue;
        }
        if (res.matched && !res.duplicate) touched.push(res);
        if (res.matched && config.imap.deleteAfterIngest) {
          await client.messageDelete(uid, { uid: true }).catch(() => {});
        } else {
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true }).catch(() => {});
        }
      }
    } finally {
      lock.release();
    }
  } catch (err) {
    console.error('[imap] Poll fehlgeschlagen:', err.message);
  } finally {
    running = false;
    await client.logout().catch(() => {});
  }

  if (touched.length) {
    await push.sendTo('all', {
      title: 'Neue Antwort von einer meldenden Person',
      body: touched.length === 1
        ? 'Meldung ' + touched[0].publicRef + ' hat geantwortet.'
        : touched.length + ' Meldungen haben geantwortet.',
      tag: 'reply',
      url: '/admin/dashboard.html' + (touched.length === 1 ? '#report-' + touched[0].reportId : ''),
    }).catch(() => {});
  }

  return { processed: touched.length };
}

/**
 * Verbindungstest, der NICHTS verarbeitet und nichts loescht.
 * Beantwortet genau die Fragen, die beim Einrichten wehtun:
 * Komme ich rein? Gibt es das Postfach? Liegt da ueberhaupt was?
 */
async function verifyConnection() {
  if (!config.imap.enabled) return { ok: false, error: 'imap_not_configured' };
  const client = new ImapFlow({
    host: config.imap.host,
    port: config.imap.port,
    secure: config.imap.secure,
    auth: { user: config.imap.user, pass: config.imap.pass },
    logger: false,
  });
  try {
    await client.connect();
    let boxes = [];
    try { boxes = (await client.list()).map((b) => b.path); } catch { /* optional */ }
    if (!boxes.length || boxes.includes(config.imap.mailbox)) {
      const lock = await client.getMailboxLock(config.imap.mailbox);
      try {
        const status = await client.status(config.imap.mailbox, { messages: true, unseen: true });
        return {
          ok: true,
          postfach: config.imap.mailbox,
          nachrichten: status.messages,
          ungelesen: status.unseen,
          ordner: boxes,
          hinweis: config.imap.deleteAfterIngest
            ? 'Verarbeitete Antworten werden im Postfach geloescht (IMAP_DELETE_AFTER_INGEST=1).'
            : 'Verarbeitete Antworten bleiben im Postfach liegen und enthalten die Klartext-Adresse der meldenden Person.',
        };
      } finally { lock.release(); }
    }
    return {
      ok: false,
      error: 'Postfach "' + config.imap.mailbox + '" gibt es nicht',
      ordner: boxes,
      tipp: 'IMAP_MAILBOX auf einen der gelisteten Ordner setzen.',
    };
  } catch (err) {
    const msg = String(err.message || err);
    let tipp;
    if (/auth/i.test(msg)) tipp = 'Benutzername oder Passwort stimmt nicht. Viele Anbieter brauchen hier ein App-Passwort, nicht das Login-Passwort.';
    else if (/certificate|self.signed/i.test(msg)) tipp = 'TLS-Zertifikat wird abgelehnt - stimmt der Hostname?';
    else if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(msg)) tipp = 'Server nicht erreichbar - Host, Port und Firewall pruefen (993 fuer TLS, 143 ohne).';
    return { ok: false, error: msg, tipp };
  } finally {
    await client.logout().catch(() => {});
  }
}

function start() {
  if (!config.imap.enabled) {
    console.log('[imap] deaktiviert (IMAP_HOST leer) - eingehende Antworten werden nicht abgeholt');
    return;
  }
  const every = Math.max(20, config.imap.pollSeconds) * 1000;
  console.log('[imap] Poller aktiv, alle ' + (every / 1000) + 's');
  pollOnce().catch(() => {});
  timer = setInterval(() => { pollOnce().catch(() => {}); }, every);
  if (timer.unref) timer.unref();
}

function stop() { if (timer) clearInterval(timer); }

// ingest/findAlias werden exportiert, damit der Selbsttest die Zuordnung
// pruefen kann, ohne einen echten IMAP-Server zu brauchen.
module.exports = { start, stop, pollOnce, verifyConnection, ingest, findAlias };
