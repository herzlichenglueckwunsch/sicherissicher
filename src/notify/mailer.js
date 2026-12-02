'use strict';
/**
 * Ausgehendes E-Mail-Relay.
 *
 * Der Admin sieht nie die Adresse des Melders. Er schreibt eine Antwort ins
 * Backend, diese Datei entschluesselt die Adresse nur fuer die Dauer des
 * SMTP-Versands und schickt die Mail von der Alias-Adresse
 *   <prefix>-<alias>@<RELAY_DOMAIN>
 * ab. Antwortet der Melder, landet das ueber das Catch-All-Postfach wieder
 * beim IMAP-Poller (notify/imap.js) und damit im Thread der Meldung.
 */
const nodemailer = require('nodemailer');
const { config } = require('../lib/config');

let transport = null;

function getTransport() {
  if (transport) return transport;
  if (!config.smtp.enabled) return null;
  transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    tls: { minVersion: 'TLSv1.2' },
  });
  return transport;
}

function aliasAddress(aliasId) {
  return config.relay.prefix + '-' + aliasId + '@' + config.relay.domain;
}

/** Local-Part einer eingehenden Adresse -> Alias-ID (oder null). */
function parseAliasFromAddress(address) {
  const m = String(address || '').toLowerCase().match(/([a-z0-9_.+-]+)@/);
  if (!m) return null;
  const local = m[1];
  const prefix = config.relay.prefix.toLowerCase() + '-';
  if (!local.startsWith(prefix)) return null;
  const alias = local.slice(prefix.length).replace(/\+.*$/, '');
  return /^[a-z0-9]{8,64}$/.test(alias) ? alias : null;
}

function buildBody(text, aliasId) {
  const footer = [
    '',
    '--',
    'Du bekommst diese Nachricht, weil du bei einer Meldung eine Kontaktadresse',
    'hinterlassen hast. Antworte einfach auf diese E-Mail, dann landet deine',
    'Nachricht wieder beim Awareness-Team - deine Adresse bleibt dabei verdeckt.',
    'Wenn du nicht mehr schreiben willst, ignoriere die Mail einfach.',
    'Referenz: ' + aliasId.slice(0, 8),
  ].join('\n');
  return text.trim() + '\n' + footer + '\n';
}

/**
 * @param {string} toPlain   Klartext-Adresse (nur hier, nie im UI)
 * @param {string} aliasId
 * @param {string} subject
 * @param {string} text
 */
async function sendRelay(toPlain, aliasId, subject, text) {
  const t = getTransport();
  if (!t) return { ok: false, error: 'smtp_not_configured' };
  const from = aliasAddress(aliasId);
  try {
    const info = await t.sendMail({
      from: { name: config.relay.fromName, address: from },
      replyTo: from,
      to: toPlain,
      subject: subject || 'Rueckmeldung zu deiner Meldung',
      text: buildBody(text, aliasId),
      headers: {
        'Auto-Submitted': 'auto-generated',
        'X-Entity-Ref-ID': aliasId,
      },
    });
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error('[mail] Versand fehlgeschlagen:', err.message);
    return { ok: false, error: err.message };
  }
}

async function verify() {
  const t = getTransport();
  if (!t) return { ok: false, error: 'smtp_not_configured' };
  try { await t.verify(); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = { sendRelay, aliasAddress, parseAliasFromAddress, verify };
