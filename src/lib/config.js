'use strict';
/**
 * Zentrale Konfiguration. Liest .env, validiert das Noetigste und stellt
 * ueberall dieselben, bereits geparsten Werte bereit.
 */
const path = require('path');
const fs = require('fs');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const ROOT = path.join(__dirname, '..', '..');

function str(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : String(v).trim();
}
function num(name, fallback) {
  const v = parseInt(str(name, ''), 10);
  return Number.isFinite(v) ? v : fallback;
}
function bool(name, fallback = false) {
  const v = str(name, '').toLowerCase();
  if (v === '') return fallback;
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}
function abs(p) {
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

const config = {
  root: ROOT,
  env: str('NODE_ENV', 'development'),
  get isProd() { return this.env === 'production'; },

  port: num('PORT', 3000),
  host: str('HOST', '127.0.0.1'),
  publicBaseUrl: str('PUBLIC_BASE_URL', '').replace(/\/+$/, ''),
  trustProxy: bool('TRUST_PROXY', false),
  cookieSecure: bool('COOKIE_SECURE', true),

  encryptionKey: str('APP_ENCRYPTION_KEY'),
  encryptionKeyOld: str('APP_ENCRYPTION_KEY_OLD'),
  hmacKey: str('APP_HMAC_KEY'),

  dbPath: abs(str('DB_PATH', './data/sicherissicher.db')),
  uploadDir: abs(str('UPLOAD_DIR', './data/uploads')),
  maxUploadBytes: num('MAX_UPLOAD_BYTES', 12 * 1024 * 1024),

  sessionIdleMinutes: num('SESSION_IDLE_MINUTES', 240),
  sessionMaxHours: num('SESSION_MAX_HOURS', 24),

  vapid: {
    publicKey: str('VAPID_PUBLIC_KEY'),
    privateKey: str('VAPID_PRIVATE_KEY'),
    subject: str('VAPID_SUBJECT', 'mailto:admin@example.org'),
    get enabled() { return !!(this.publicKey && this.privateKey); },
  },

  smtp: {
    host: str('SMTP_HOST'),
    port: num('SMTP_PORT', 587),
    secure: bool('SMTP_SECURE', false),
    user: str('SMTP_USER'),
    pass: str('SMTP_PASS'),
    get enabled() { return !!this.host; },
  },
  relay: {
    domain: str('RELAY_DOMAIN', 'relay.example.org'),
    prefix: str('RELAY_LOCAL_PREFIX', 'meldung'),
    fromName: str('RELAY_FROM_NAME', 'Awareness-Team'),
  },

  imap: {
    host: str('IMAP_HOST'),
    port: num('IMAP_PORT', 993),
    secure: bool('IMAP_SECURE', true),
    user: str('IMAP_USER'),
    pass: str('IMAP_PASS'),
    mailbox: str('IMAP_MAILBOX', 'INBOX'),
    pollSeconds: num('IMAP_POLL_SECONDS', 60),
    deleteAfterIngest: bool('IMAP_DELETE_AFTER_INGEST', true),
    get enabled() { return !!(this.host && this.user); },
  },

  twilio: {
    sid: str('TWILIO_ACCOUNT_SID'),
    token: str('TWILIO_AUTH_TOKEN'),
    from: str('TWILIO_FROM_NUMBER'),
    messagingServiceSid: str('TWILIO_MESSAGING_SERVICE_SID'),
    apiBase: str('TWILIO_API_BASE', 'https://api.twilio.com').replace(/\/+$/, ''),
    get enabled() { return !!(this.sid && this.token && (this.from || this.messagingServiceSid)); },
  },

  emergencyFallbackAll: bool('EMERGENCY_FALLBACK_ALL', true),

  rate: {
    report: { max: num('RATE_REPORT_MAX', 5), windowMs: num('RATE_REPORT_WINDOW_MINUTES', 10) * 60000 },
    emergency: { max: num('RATE_EMERGENCY_MAX', 6), windowMs: num('RATE_EMERGENCY_WINDOW_MINUTES', 5) * 60000 },
    login: { max: num('RATE_LOGIN_MAX', 8), windowMs: num('RATE_LOGIN_WINDOW_MINUTES', 15) * 60000 },
  },
};

/** Harte Startvoraussetzungen. Lieber laut abbrechen als unverschluesselt laufen. */
function assertRuntimeConfig() {
  const problems = [];
  if (!config.encryptionKey) problems.push('APP_ENCRYPTION_KEY fehlt (npm run keys)');
  if (!config.hmacKey) problems.push('APP_HMAC_KEY fehlt (npm run keys)');
  try {
    if (config.encryptionKey && Buffer.from(config.encryptionKey, 'base64').length !== 32) {
      problems.push('APP_ENCRYPTION_KEY muss 32 Byte base64 sein');
    }
  } catch { problems.push('APP_ENCRYPTION_KEY ist kein gueltiges base64'); }
  if (!config.publicBaseUrl) problems.push('PUBLIC_BASE_URL fehlt');
  if (problems.length) {
    console.error('\n[Start abgebrochen] Konfiguration unvollstaendig:');
    for (const p of problems) console.error('  - ' + p);
    console.error('\nSiehe .env.example.\n');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(config.uploadDir, { recursive: true });
}

module.exports = { config, assertRuntimeConfig };
