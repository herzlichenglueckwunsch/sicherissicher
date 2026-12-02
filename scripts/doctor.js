#!/usr/bin/env node
'use strict';
/**
 * "Ist dieser Server startklar?"
 *
 * Prueft die Konfiguration und - wo moeglich - auch die Gegenstellen, ohne
 * irgendetwas zu verschicken. Gedacht fuer den Moment direkt nach dem
 * Hochladen, bevor man den Dienst das erste Mal startet.
 *
 *   node scripts/doctor.js            nur lokale Pruefungen
 *   node scripts/doctor.js --online   zusaetzlich SMTP / IMAP / Twilio testen
 *
 * Exit-Code 1, wenn etwas den Start verhindert.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const ONLINE = process.argv.includes('--online');

const results = [];
const add = (level, title, detail) => results.push({ level, title, detail });
const ok = (t, d) => add('ok', t, d);
const warn = (t, d) => add('warn', t, d);
const fail = (t, d) => add('fail', t, d);

// ---------------------------------------------------------------- Umgebung
function checkEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) {
    fail('.env fehlt', 'cp .env.example .env  und dann ausfuellen (npm run keys)');
    return false;
  }
  ok('.env vorhanden');
  if (process.platform !== 'win32') {
    const mode = fs.statSync(envPath).mode & 0o777;
    if (mode & 0o077) {
      warn('.env ist zu offen (' + mode.toString(8) + ')',
        'chmod 600 .env  - dort stehen Schluessel und Passwoerter');
    } else {
      ok('.env-Dateirechte sind eng genug');
    }
  }
  return true;
}

function checkNode() {
  const major = parseInt(process.versions.node.split('.')[0], 10);
  if (major < 20) fail('Node ' + process.versions.node + ' ist zu alt', 'Node 20 oder neuer installieren');
  else ok('Node ' + process.versions.node);
}

function checkModules() {
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    fail('node_modules fehlt', 'npm ci --omit=dev');
    return false;
  }
  const missing = [];
  for (const dep of Object.keys(require(path.join(ROOT, 'package.json')).dependencies)) {
    if (!fs.existsSync(path.join(ROOT, 'node_modules', dep))) missing.push(dep);
  }
  if (missing.length) { fail('Pakete fehlen: ' + missing.join(', '), 'npm ci --omit=dev'); return false; }
  ok('Alle Abhaengigkeiten installiert');
  try {
    require('better-sqlite3');
    ok('better-sqlite3 laedt (native Bindings ok)');
  } catch (e) {
    fail('better-sqlite3 laedt nicht', e.message + ' - ggf. "npm rebuild better-sqlite3"');
    return false;
  }
  try { require('sharp'); ok('sharp laedt (Bildverarbeitung ok)'); }
  catch (e) { fail('sharp laedt nicht', e.message + ' - ohne sharp kein Foto-Upload'); }
  return true;
}

function checkKeys(config) {
  const seen = new Set();
  for (const [name, value] of [['APP_ENCRYPTION_KEY', config.encryptionKey], ['APP_HMAC_KEY', config.hmacKey]]) {
    if (!value) { fail(name + ' fehlt', 'npm run keys'); continue; }
    if (seen.has(value)) fail(name + ' ist derselbe Wert wie ein anderer Schluessel', 'beide neu erzeugen');
    seen.add(value);
    let bytes = 0;
    try { bytes = Buffer.from(value, 'base64').length; } catch { /* unten */ }
    if (name === 'APP_ENCRYPTION_KEY' && bytes !== 32) {
      fail('APP_ENCRYPTION_KEY ist ' + bytes + ' Byte statt 32', 'npm run keys');
    } else if (value.length < 20) {
      warn(name + ' ist auffaellig kurz', 'npm run keys benutzen statt selbst ausdenken');
    } else {
      ok(name + ' sieht gut aus');
    }
    if (/^(test|demo|changeme|geheim)/i.test(value)) fail(name + ' ist ein Platzhalter', 'npm run keys');
  }
  if (config.encryptionKeyOld) {
    ok('APP_ENCRYPTION_KEY_OLD gesetzt', 'Schluesselrotation laeuft - nach der Loeschfrist entfernen');
  }
}

function checkUrls(config) {
  const url = config.publicBaseUrl;
  if (!url) { fail('PUBLIC_BASE_URL fehlt', 'z.B. https://melden.example.org'); return; }
  let parsed;
  try { parsed = new URL(url); } catch { fail('PUBLIC_BASE_URL ist keine gueltige URL', url); return; }
  if (url.endsWith('/')) warn('PUBLIC_BASE_URL endet auf /', 'Slash am Ende weglassen');
  if (parsed.protocol !== 'https:' && config.isProd) {
    fail('PUBLIC_BASE_URL ist kein https', 'PWA-Installation und Push brauchen HTTPS');
  } else if (parsed.protocol === 'https:') {
    ok('PUBLIC_BASE_URL ist https');
  } else {
    warn('PUBLIC_BASE_URL ist http', 'nur fuer lokale Entwicklung in Ordnung');
  }
  if (/example\.(org|com)$/.test(parsed.hostname)) {
    fail('PUBLIC_BASE_URL zeigt noch auf example.org', 'echte Domain eintragen');
  }
  if (config.isProd && !config.cookieSecure) {
    fail('COOKIE_SECURE=0 in Produktion', 'Session-Cookie wuerde unverschluesselt uebertragen');
  }
  if (config.cookieSecure && parsed.protocol !== 'https:') {
    fail('COOKIE_SECURE=1, aber PUBLIC_BASE_URL ist http',
      'Der Browser verwirft das Cookie - Login unmoeglich. Eines von beidem anpassen.');
  }
  if (config.isProd && !config.trustProxy && config.host === '127.0.0.1') {
    warn('TRUST_PROXY=0, Server lauscht nur auf 127.0.0.1',
      'Hinter nginx gehoert TRUST_PROXY=1, sonst stimmt das Rate-Limit nicht');
  }
}

function checkPaths(config) {
  for (const [name, dir] of [['DB_PATH', path.dirname(config.dbPath)], ['UPLOAD_DIR', config.uploadDir]]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.doctor-' + Date.now());
      fs.writeFileSync(probe, 'x');
      fs.unlinkSync(probe);
      ok(name + ' ist beschreibbar', dir);
    } catch (e) {
      fail(name + ' ist nicht beschreibbar', dir + ' - ' + e.message);
    }
  }
  const free = (() => { try { return os.freemem(); } catch { return 0; } })();
  if (free && free < 200 * 1024 * 1024) warn('Wenig freier Arbeitsspeicher', Math.round(free / 1048576) + ' MB');
}

function checkPort(config) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (e) => {
      if (e.code === 'EADDRINUSE') {
        fail('Port ' + config.port + ' ist belegt', 'laeuft der Dienst schon? systemctl status sicherissicher');
      } else {
        warn('Port ' + config.port + ' nicht pruefbar', e.message);
      }
      resolve();
    });
    srv.once('listening', () => {
      ok('Port ' + config.port + ' auf ' + config.host + ' ist frei');
      srv.close(() => resolve());
    });
    srv.listen(config.port, config.host);
  });
}

function checkChannels(config) {
  // --- Push
  if (!config.vapid.enabled) {
    warn('Push ist aus (VAPID-Schluessel fehlen)', 'npm run keys - ohne Push bleibt nur SMS');
  } else {
    try {
      const pub = Buffer.from(config.vapid.publicKey, 'base64url');
      if (pub.length !== 65 || pub[0] !== 0x04) fail('VAPID_PUBLIC_KEY hat das falsche Format', 'npm run keys');
      else ok('VAPID-Schluesselpaar sieht gueltig aus');
    } catch { fail('VAPID_PUBLIC_KEY ist kein base64url', 'npm run keys'); }
    if (!/^(mailto:|https:)/.test(config.vapid.subject)) {
      fail('VAPID_SUBJECT muss mit mailto: oder https: beginnen', config.vapid.subject);
    } else if (/example\.(org|com)/.test(config.vapid.subject)) {
      warn('VAPID_SUBJECT zeigt auf example.org', 'echte Kontaktadresse eintragen - Push-Dienste sperren sonst im Zweifel');
    } else {
      ok('VAPID_SUBJECT gesetzt', config.vapid.subject);
    }
  }

  // --- Mail
  if (!config.smtp.enabled) {
    if (config.smtp.user) {
      fail('SMTP_USER ist gesetzt, SMTP_HOST fehlt', 'Servernamen eintragen, z.B. smtp.deinanbieter.de');
    } else {
      warn('E-Mail-Versand ist aus (SMTP_HOST leer)', 'Kontaktfeld bleibt auf der Meldeseite ausgeblendet');
    }
  } else {
    ok('SMTP konfiguriert', config.smtp.host + ':' + config.smtp.port);
    if (config.smtp.port === 465 && !config.smtp.secure) {
      fail('Port 465 mit SMTP_SECURE=0', 'Port 465 ist implizites TLS - SMTP_SECURE=1 setzen');
    }
    if (config.smtp.port === 587 && config.smtp.secure) {
      fail('Port 587 mit SMTP_SECURE=1', 'Port 587 nutzt STARTTLS - SMTP_SECURE=0 setzen');
    }
    if (!config.smtp.user) warn('SMTP ohne Benutzernamen', 'die meisten Anbieter verlangen Authentifizierung');
    if (/example\.(org|com)$/.test(config.relay.domain)) {
      fail('RELAY_DOMAIN zeigt noch auf example.org', 'echte Relay-Domain eintragen');
    } else {
      ok('RELAY_DOMAIN gesetzt', config.relay.prefix + '-<zufall>@' + config.relay.domain);
    }
    try {
      if (new URL(config.publicBaseUrl).hostname === config.relay.domain) {
        warn('RELAY_DOMAIN ist dieselbe Domain wie die Meldeseite',
          'funktioniert, aber der Catch-All darf die Webseite nicht stoeren');
      }
    } catch { /* oben gemeldet */ }
  }

  if (!config.imap.enabled) {
    if (config.imap.host && !config.imap.user) {
      fail('IMAP_HOST ist gesetzt, IMAP_USER fehlt',
        'Der Abruf bleibt dadurch komplett aus. Postfach-Benutzernamen eintragen.');
    } else if (config.imap.user && !config.imap.host) {
      fail('IMAP_USER ist gesetzt, IMAP_HOST fehlt', 'Servernamen eintragen, z.B. imap.deinanbieter.de');
    } else {
      warn('Antwort-Abruf ist aus (IMAP nicht konfiguriert)',
        'Antworten der meldenden Person kommen dann nicht im Backend an');
    }
  } else {
    ok('IMAP konfiguriert', config.imap.host + ':' + config.imap.port + ' / ' + config.imap.mailbox);
    if (config.imap.port === 993 && !config.imap.secure) {
      fail('Port 993 mit IMAP_SECURE=0', 'Port 993 ist implizites TLS - IMAP_SECURE=1 setzen');
    }
    if (config.imap.pollSeconds < 20) warn('IMAP_POLL_SECONDS unter 20', 'wird auf 20 s begrenzt');
    if (!config.imap.deleteAfterIngest) {
      warn('IMAP_DELETE_AFTER_INGEST=0',
        'verarbeitete Mails bleiben im Postfach liegen - samt Klartext-Adresse der meldenden Person');
    }
  }

  // --- SMS
  if (!config.twilio.enabled) {
    const teile = [config.twilio.sid && 'SID', config.twilio.token && 'Auth-Token',
      (config.twilio.from || config.twilio.messagingServiceSid) && 'Absender'].filter(Boolean);
    if (teile.length) {
      fail('Twilio ist nur halb konfiguriert (vorhanden: ' + teile.join(', ') + ')',
        'Es braucht SID, Auth-Token UND einen Absender. Solange bleibt der SMS-Alarm komplett aus.');
    } else {
      warn('SMS ist aus (Twilio nicht konfiguriert)',
        'dann haengt der Notfall-Alarm allein an Push - auf dem iPhone riskant');
    }
  } else {
    ok('Twilio konfiguriert');
    if (!/^AC[0-9a-f]{32}$/i.test(config.twilio.sid)) {
      fail('TWILIO_ACCOUNT_SID hat das falsche Format', 'beginnt mit AC und hat 34 Zeichen');
    }
    if (config.twilio.messagingServiceSid) {
      if (!/^MG[0-9a-f]{32}$/i.test(config.twilio.messagingServiceSid)) {
        fail('TWILIO_MESSAGING_SERVICE_SID hat das falsche Format', 'beginnt mit MG');
      }
    } else if (!/^\+[1-9]\d{6,14}$/.test(config.twilio.from)) {
      fail('TWILIO_FROM_NUMBER ist keine internationale Nummer', 'Format +49...');
    } else {
      ok('Absendernummer sieht gueltig aus', config.twilio.from);
    }
  }
}

function checkData(config) {
  if (!fs.existsSync(config.dbPath)) {
    warn('Noch keine Datenbank', 'npm run setup -- --user DEINNAME');
    return;
  }
  const { db } = require('../src/lib/db');
  const admins = db.prepare('SELECT COUNT(*) AS c FROM admins WHERE active = 1').get().c;
  const owners = db.prepare("SELECT COUNT(*) AS c FROM admins WHERE active = 1 AND role = 'owner'").get().c;
  const mustChange = db.prepare('SELECT COUNT(*) AS c FROM admins WHERE must_change = 1 AND active = 1').get().c;
  const persons = db.prepare('SELECT COUNT(*) AS c FROM persons WHERE active = 1').get().c;
  const withPhone = db.prepare('SELECT COUNT(*) AS c FROM persons WHERE active = 1 AND phone_enc IS NOT NULL').get().c;
  const linked = db.prepare('SELECT COUNT(*) AS c FROM persons WHERE active = 1 AND admin_id IS NOT NULL').get().c;

  if (!admins) fail('Kein aktives Admin-Konto', 'npm run setup -- --user DEINNAME');
  else ok(admins + ' aktive(s) Admin-Konto/Konten');
  if (admins && !owners) fail('Kein Owner-Konto', 'nur Owner duerfen Konten anlegen');
  if (mustChange) warn(mustChange + ' Konto/Konten mit Startpasswort', 'beim ersten Login aendern');

  if (!persons) warn('Keine Person im Team angelegt', 'ohne Personen geht kein Notfall-Alarm raus');
  else {
    ok(persons + ' Person(en) im Team');
    if (!withPhone) fail('Keine einzige Telefonnummer hinterlegt', 'dann gibt es keinen SMS-Alarm');
    else if (withPhone < persons) warn((persons - withPhone) + ' Person(en) ohne Telefonnummer');
    if (!linked) warn('Keine Person mit einem Admin-Konto verknuepft',
      'gezielter Push geht dann an alle statt an die eingeteilten');
  }

  const subs = db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions').get().c;
  if (config.vapid.enabled && !subs) {
    warn('Kein Geraet fuer Push registriert',
      'Crew muss die Admin-PWA installieren und "Push aktivieren" druecken');
  } else if (subs) ok(subs + ' Geraet(e) fuer Push registriert');

  const { getSetting } = require('../src/lib/db');
  const days = getSetting('retention_days');
  if (!days) warn('Loeschfrist ist aus', 'Meldungen bleiben unbegrenzt liegen - DSGVO bedenken');
  else ok('Loeschfrist: ' + days + ' Tage');

  if (config.twilio.enabled) {
    const b = require('../src/lib/sms-budget').status();
    if (b.unlimited) {
      fail('SMS-Tageslimit ist aus (sms_daily_limit=0)',
        'Ohne Limit kann ein missbrauchter Notfall-Button das Twilio-Guthaben an einem Abend leerraeumen. ' +
        'In den Einstellungen unter "Kostenschutz SMS" ein Limit setzen.');
    } else {
      ok('SMS-Tageslimit gesetzt: ' + b.limit + '/Tag', 'heute bereits genutzt: ' + b.used);
    }
  }
}

async function checkOnline(config) {
  console.log('\n  ... Gegenstellen werden getestet, das kann etwas dauern');
  if (config.smtp.enabled) {
    const r = await require('../src/notify/mailer').verify();
    r.ok ? ok('SMTP-Anmeldung erfolgreich') : fail('SMTP-Anmeldung fehlgeschlagen', r.error);
  }
  if (config.imap.enabled) {
    const r = await require('../src/notify/imap').verifyConnection();
    r.ok ? ok('IMAP-Anmeldung erfolgreich',
      r.nachrichten + ' Nachricht(en) in ' + r.postfach)
      : fail('IMAP-Anmeldung fehlgeschlagen', r.error + (r.tipp ? ' - ' + r.tipp : ''));
  }
  if (config.twilio.enabled) {
    const r = await require('../src/notify/sms').verify();
    if (r.ok) {
      ok('Twilio-Zugangsdaten gueltig', r.account);
      if (r.hinweis) warn('Twilio-Hinweis', r.hinweis);
    } else {
      fail('Twilio-Zugangsdaten abgelehnt', r.error);
    }
  }
}

// -------------------------------------------------------------------- Lauf
async function main() {
  console.log('\nsicherissicher - Systemcheck' + (ONLINE ? ' (inkl. Gegenstellen)' : '') + '\n');

  checkNode();
  if (!checkEnvFile()) return report();
  if (!checkModules()) return report();

  let config;
  try {
    config = require('../src/lib/config').config;
  } catch (e) {
    fail('Konfiguration nicht lesbar', e.message);
    return report();
  }

  checkKeys(config);
  checkUrls(config);
  checkPaths(config);
  await checkPort(config);
  checkChannels(config);
  try { checkData(config); } catch (e) { fail('Datenbank nicht lesbar', e.message); }
  if (ONLINE) await checkOnline(config);

  return report();
}

function report() {
  const MARK = { ok: '✓', warn: '!', fail: '✗' };
  let group = null;
  for (const r of results) {
    if (r.level !== group) { console.log(''); group = r.level; }
    console.log('  ' + MARK[r.level] + '  ' + r.title);
    if (r.detail) console.log('        ' + r.detail);
  }

  const fails = results.filter((r) => r.level === 'fail').length;
  const warns = results.filter((r) => r.level === 'warn').length;
  console.log('\n  ----------------------------------------');
  if (fails) {
    console.log('  ' + fails + ' Problem(e), ' + warns + ' Hinweis(e). So startet der Dienst nicht sauber.');
  } else if (warns) {
    console.log('  Keine Probleme, ' + warns + ' Hinweis(e). Startklar - Hinweise lohnen einen Blick.');
  } else {
    console.log('  Alles in Ordnung. Startklar.');
  }
  if (!ONLINE) console.log('  Tipp: "node scripts/doctor.js --online" testet auch SMTP, IMAP und Twilio.');
  console.log('');
  process.exit(fails ? 1 : 0);
}

main().catch((err) => { console.error('Systemcheck abgebrochen:', err); process.exit(1); });
