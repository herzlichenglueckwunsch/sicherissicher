#!/usr/bin/env node
'use strict';
/**
 * Selbsttest fuer E-Mail-Relay und Loeschfrist.
 *
 * Laeuft komplett im Prozess, ohne Server und ohne echte Zugangsdaten:
 *   - ausgehend gegen einen lokalen SMTP-Sink (scripts/smtp-sink.js)
 *   - eingehend ueber dieselbe ingest()-Funktion, die auch der IMAP-Poller
 *     benutzt, gefuettert mit selbst gebauten MIME-Mails
 *
 * Geprueft wird vor allem das, was im echten Betrieb weh tut, wenn es falsch
 * ist: dass die Alias-Adresse als Absender rausgeht (und nicht die echte),
 * dass eine Antwort wieder der richtigen Meldung zugeordnet wird, dass
 * doppelt zugestellte Mails nicht doppelt im Thread landen - und dass die
 * Loeschfrist Fotos wirklich von der Platte raeumt.
 *
 * Aufruf:  npm run selftest:relay
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-relay-'));

let passed = 0;
let failed = 0;
const failures = [];
function ok(name) { passed++; console.log('  ✓ ' + name); }
function bad(name, detail) {
  failed++;
  failures.push(name + (detail ? ' -> ' + detail : ''));
  console.log('  ✗ ' + name + (detail ? ' -> ' + detail : ''));
}
function check(name, cond, detail) { cond ? ok(name) : bad(name, detail); }

async function run() {
  const sink = await require('./smtp-sink').start(0);

  // Konfiguration setzen, BEVOR config.js geladen wird. dotenv ueberschreibt
  // vorhandene Variablen nicht, die lokale .env kommt uns also nicht dazwischen.
  Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    PUBLIC_BASE_URL: 'http://127.0.0.1:3000',
    TRUST_PROXY: '0',
    COOKIE_SECURE: '0',
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
    APP_ENCRYPTION_KEY_OLD: '',
    APP_HMAC_KEY: crypto.randomBytes(32).toString('base64'),
    DB_PATH: path.join(TMP, 'relay.db'),
    UPLOAD_DIR: path.join(TMP, 'uploads'),
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(sink.port),
    SMTP_SECURE: '0',
    SMTP_USER: '',
    SMTP_PASS: '',
    RELAY_DOMAIN: 'relay.test',
    RELAY_LOCAL_PREFIX: 'meldung',
    RELAY_FROM_NAME: 'Awareness-Team',
    IMAP_HOST: '',
    TWILIO_ACCOUNT_SID: '',
    VAPID_PUBLIC_KEY: '',
    VAPID_PRIVATE_KEY: '',
  });

  const { assertRuntimeConfig } = require('../src/lib/config');
  assertRuntimeConfig();

  const { db, setSetting } = require('../src/lib/db');
  const { encrypt, decryptSafe, randomAlias } = require('../src/lib/crypto');
  const { nowIso, publicRef, stripQuotedReply } = require('../src/lib/util');
  const mailer = require('../src/notify/mailer');
  const imap = require('../src/notify/imap');
  const uploads = require('../src/lib/uploads');
  const retention = require('../src/lib/retention');
  const { simpleParser } = require('mailparser');

  // --- Testmeldung mit Kontaktadresse anlegen -----------------------------
  const secretMail = 'melder-' + crypto.randomBytes(4).toString('hex') + '@example.org';
  const alias = randomAlias(20);
  const ref = publicRef();
  const ts = nowIso();
  const reportId = db.prepare(
    'INSERT INTO reports (public_ref, kind, status, message_enc, contact_enc, contact_present, alias_id, created_at, updated_at) ' +
    "VALUES (?, 'report', 'new', ?, ?, 1, ?, ?, ?)"
  ).run(ref, encrypt('Testmeldung', 'reports.message'),
    encrypt(secretMail, 'reports.contact'), alias, ts, ts).lastInsertRowid;

  console.log('\nAlias-Adressen');
  // ------------------------------------------------------------------ 1
  {
    const addr = mailer.aliasAddress(alias);
    check('Alias-Adresse hat die erwartete Form', addr === 'meldung-' + alias + '@relay.test', addr);
    check('Alias-Adresse enthaelt die echte Adresse nicht', !addr.includes(secretMail.split('@')[0]));
    check('Alias laesst sich wieder herauslesen', mailer.parseAliasFromAddress(addr) === alias);
    check('Adresse mit Plus-Suffix wird toleriert',
      mailer.parseAliasFromAddress('meldung-' + alias + '+irgendwas@relay.test') === alias);
    check('Fremde Adresse liefert keinen Alias',
      mailer.parseAliasFromAddress('hallo@relay.test') === null);
    check('Falsches Praefix liefert keinen Alias',
      mailer.parseAliasFromAddress('anfrage-' + alias + '@relay.test') === null);
  }

  console.log('\nAusgehend (gegen lokalen SMTP-Sink)');
  // ------------------------------------------------------------------ 2
  {
    const res = await mailer.sendRelay(secretMail, alias, 'Rueckmeldung (' + ref + ')',
      'Danke fuer deine Meldung. Magst du sagen, wann genau das war?');
    check('Versand meldet Erfolg', res.ok, res.error);
    check('Genau eine Mail beim Sink angekommen', sink.messages.length === 1,
      'angekommen: ' + sink.messages.length);

    const mail = sink.messages[0];
    const parsed = await simpleParser(mail.data);

    check('Umschlag-Absender ist die Alias-Adresse',
      (mail.mailFrom || '').includes('meldung-' + alias + '@relay.test'), mail.mailFrom);
    check('From-Header ist die Alias-Adresse',
      parsed.from.value[0].address === 'meldung-' + alias + '@relay.test', parsed.from.text);
    check('Reply-To zeigt auf die Alias-Adresse',
      parsed.replyTo.value[0].address === 'meldung-' + alias + '@relay.test', parsed.replyTo.text);
    check('Empfaenger ist die echte Adresse des Melders',
      parsed.to.value[0].address === secretMail);
    check('Mail traegt die Ref-Kennung im Header',
      parsed.headers.get('x-entity-ref-id') === alias);
    check('Mail ist als automatisch erzeugt markiert',
      String(parsed.headers.get('auto-submitted') || '').includes('auto-generated'));
    check('Text enthaelt die Antwort', parsed.text.includes('Magst du sagen, wann genau das war?'));
    check('Fusszeile erklaert die Weiterleitung', parsed.text.includes('Adresse bleibt dabei verdeckt'));
  }

  // ------------------------------------------------------------------ 3
  {
    const before = sink.messages.length;
    const res = await mailer.sendRelay(secretMail, alias, 'Test', 'zweite Nachricht');
    check('Zweite Antwort geht ebenfalls raus', res.ok && sink.messages.length === before + 1);
  }

  console.log('\nEingehend (ingest wie beim IMAP-Poller)');

  function mime({ to, from, subject, body, messageId, extraHeaders }) {
    const lines = [
      'From: ' + (from || secretMail),
      'To: ' + to,
      'Subject: ' + (subject || 'Re: Rueckmeldung'),
      'Message-ID: ' + (messageId || '<' + crypto.randomBytes(8).toString('hex') + '@example.org>'),
      'Date: ' + new Date().toUTCString(),
      'Content-Type: text/plain; charset=utf-8',
    ];
    if (extraHeaders) lines.push(...extraHeaders);
    return lines.join('\r\n') + '\r\n\r\n' + body + '\r\n';
  }

  const threadCount = () =>
    db.prepare("SELECT COUNT(*) AS c FROM report_messages WHERE report_id = ? AND direction = 'in'").get(reportId).c;

  // ------------------------------------------------------------------ 4
  {
    const parsed = await simpleParser(mime({
      to: mailer.aliasAddress(alias),
      body: 'Das war so gegen halb zwei.\r\n\r\nAm 17.09.2026 schrieb Awareness-Team:\r\n> Magst du sagen, wann genau das war?',
    }));
    const res = imap.ingest(parsed);
    check('Antwort wird der richtigen Meldung zugeordnet', res.matched && res.reportId === reportId,
      JSON.stringify(res));
    check('Antwort liegt im Thread', threadCount() === 1);

    const row = db.prepare("SELECT body_enc FROM report_messages WHERE report_id = ? AND direction = 'in' ORDER BY id DESC").get(reportId);
    const body = decryptSafe(row.body_enc, 'report_messages.body');
    check('Zitierter Verlauf wurde entfernt', body === 'Das war so gegen halb zwei.', JSON.stringify(body));
    check('Meldung ist als "ungelesene Antwort" markiert',
      db.prepare('SELECT has_unread_reply FROM reports WHERE id = ?').get(reportId).has_unread_reply === 1);
  }

  // ------------------------------------------------------------------ 5
  {
    const raw = mime({ to: mailer.aliasAddress(alias), body: 'nochmal dasselbe', messageId: '<doppelt@example.org>' });
    imap.ingest(await simpleParser(raw));
    const after1 = threadCount();
    const res = imap.ingest(await simpleParser(raw));
    check('Doppelt zugestellte Mail landet nur einmal im Thread',
      res.duplicate === true && threadCount() === after1, 'jetzt: ' + threadCount());
  }

  // ------------------------------------------------------------------ 6
  {
    const before = threadCount();
    // Manche Mailserver setzen den Alias nur in Delivered-To, nicht in To.
    const parsed = await simpleParser(mime({
      to: 'catchall@relay.test',
      body: 'ueber Delivered-To zugestellt',
      extraHeaders: ['Delivered-To: ' + mailer.aliasAddress(alias)],
    }));
    const res = imap.ingest(parsed);
    check('Zuordnung klappt auch nur ueber Delivered-To', res.matched && threadCount() === before + 1,
      JSON.stringify(res));
  }

  // ------------------------------------------------------------------ 7
  {
    const before = threadCount();
    const res = imap.ingest(await simpleParser(mime({ to: 'jemand@relay.test', body: 'Hallo, ich bin Spam' })));
    check('Mail ohne Alias wird nicht zugeordnet', res.matched === false && threadCount() === before);
  }

  // ------------------------------------------------------------------ 8
  {
    const before = threadCount();
    const fremd = 'meldung-' + randomAlias(20) + '@relay.test';
    const res = imap.ingest(await simpleParser(mime({ to: fremd, body: 'Alias existiert nicht' })));
    check('Unbekannter Alias wird nicht zugeordnet', res.matched === false && threadCount() === before);
  }

  // ------------------------------------------------------------------ 9
  {
    const cases = [
      ['On Tue, 16 Sep 2026 at 21:00, Team wrote:', 'Neuer Text.\n\nOn Tue, 16 Sep 2026 at 21:00, Team wrote:\n> alt'],
      ['Von:-Block', 'Neuer Text.\n\nVon: Awareness-Team\nGesendet: gestern\n> alt'],
      ['Signaturtrenner', 'Neuer Text.\n\n-- \nGesendet von meinem Telefon'],
    ];
    const allOk = cases.every(([, input]) => stripQuotedReply(input).trim() === 'Neuer Text.');
    check('Zitat-Erkennung greift bei den ueblichen Mailclients', allOk,
      cases.map(([n, i]) => n + '=' + JSON.stringify(stripQuotedReply(i).trim())).join(' | '));
  }

  // ----------------------------------------------------------------- 10
  {
    const alles = JSON.stringify(db.prepare('SELECT * FROM report_messages').all());
    check('Thread-Inhalte stehen nicht im Klartext in der DB', !alles.includes('halb zwei'));
    const raw = fs.readFileSync(process.env.DB_PATH).toString('latin1') +
      (fs.existsSync(process.env.DB_PATH + '-wal') ? fs.readFileSync(process.env.DB_PATH + '-wal').toString('latin1') : '');
    check('Kontaktadresse steht nicht im Klartext in der DB', !raw.includes(secretMail));
  }

  console.log('\nLoeschfrist');
  // ----------------------------------------------------------------- 11
  {
    const sharp = require('sharp');
    const img = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#333' } }).jpeg().toBuffer();
    const stored = await uploads.processAndStore(img);
    db.prepare('INSERT INTO report_photos (report_id, filename, mime, width, height, bytes, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(reportId, stored.filename, stored.mime, stored.width, stored.height, stored.bytes, nowIso());
    db.prepare('INSERT INTO notes (report_id, body_enc, created_at) VALUES (?,?,?)')
      .run(reportId, encrypt('interne Notiz', 'notes.body'), nowIso());

    const file = path.join(process.env.UPLOAD_DIR, stored.filename);
    check('Foto liegt vor dem Aufraeumen auf der Platte', fs.existsSync(file));

    // Meldung kuenstlich altern lassen und Frist auf 30 Tage setzen
    setSetting('retention_days', 30);
    db.prepare('UPDATE reports SET created_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 45 * 86400000).toISOString(), reportId);

    await retention.runOnce();

    check('Alte Meldung ist geloescht',
      !db.prepare('SELECT id FROM reports WHERE id = ?').get(reportId));
    check('Thread der Meldung ist mitgeloescht',
      db.prepare('SELECT COUNT(*) AS c FROM report_messages WHERE report_id = ?').get(reportId).c === 0);
    check('Notizen sind mitgeloescht',
      db.prepare('SELECT COUNT(*) AS c FROM notes WHERE report_id = ?').get(reportId).c === 0);
    check('Foto-Eintrag ist mitgeloescht',
      db.prepare('SELECT COUNT(*) AS c FROM report_photos WHERE report_id = ?').get(reportId).c === 0);
    check('Fotodatei ist von der Platte verschwunden', !fs.existsSync(file), file);
  }

  // ----------------------------------------------------------------- 12
  {
    const junge = db.prepare(
      'INSERT INTO reports (public_ref, kind, status, message_enc, created_at, updated_at) ' +
      "VALUES (?, 'report', 'new', ?, ?, ?)"
    ).run(publicRef(), encrypt('frisch', 'reports.message'), nowIso(), nowIso()).lastInsertRowid;
    await retention.runOnce();
    check('Frische Meldung bleibt erhalten', !!db.prepare('SELECT id FROM reports WHERE id = ?').get(junge));

    setSetting('retention_days', 0);
    db.prepare('UPDATE reports SET created_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 900 * 86400000).toISOString(), junge);
    await retention.runOnce();
    check('Loeschfrist 0 schaltet das Aufraeumen ab',
      !!db.prepare('SELECT id FROM reports WHERE id = ?').get(junge));
  }

  await sink.close();
  db.close();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* egal */ }

  console.log('\n----------------------------------------');
  console.log('  ' + passed + ' bestanden, ' + failed + ' fehlgeschlagen');
  console.log('----------------------------------------\n');
  if (failed) {
    failures.forEach((f) => console.log('  FEHLER: ' + f));
    console.log('');
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Selbsttest abgebrochen:', err);
  process.exit(1);
});
