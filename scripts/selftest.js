#!/usr/bin/env node
'use strict';
/**
 * Selbsttest. Startet den Server mit einer Wegwerf-Datenbank und laeuft die
 * wichtigsten Wege einmal durch - inklusive der Sachen, die nicht kaputtgehen
 * duerfen: keine Cookies oeffentlich, Klartext nirgends in der DB, CSRF greift,
 * Honeypot greift, Kontaktadresse taucht nirgends im Admin-JSON auf.
 *
 * Aufruf:  npm run selftest
 * Braucht KEIN SMTP/Twilio/VAPID - diese Kanaele werden uebersprungen.
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-test-'));
const PORT = 30000 + Math.floor(Math.random() * 20000);
const BASE = 'http://127.0.0.1:' + PORT;

const ENV = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: String(PORT),
  HOST: '127.0.0.1',
  PUBLIC_BASE_URL: BASE,
  TRUST_PROXY: '0',
  COOKIE_SECURE: '0',
  APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  APP_HMAC_KEY: crypto.randomBytes(32).toString('base64'),
  APP_ENCRYPTION_KEY_OLD: '',
  DB_PATH: path.join(TMP, 'test.db'),
  UPLOAD_DIR: path.join(TMP, 'uploads'),
  // SMTP absichtlich auf einen toten Port: das Kontaktfeld ist dadurch
  // aktiv (wird gespeichert/verschluesselt), echter Versand wird nicht getestet.
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '2525',
  RELAY_DOMAIN: 'relay.test',
  IMAP_HOST: '',
  TWILIO_ACCOUNT_SID: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  RATE_REPORT_MAX: '50',
  RATE_EMERGENCY_MAX: '50',
};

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(BASE + '/healthz');
      if (r.ok) return true;
    } catch { /* noch nicht da */ }
    await sleep(250);
  }
  return false;
}

async function run() {
  // ---------------------------------------------------- Konto vorbereiten
  const setup = spawn(process.execPath, [path.join(ROOT, 'scripts', 'setup.js'),
    '--user', 'testadmin', '--password', 'test-passwort-1234'], { env: ENV, cwd: ROOT });
  await new Promise((res) => setup.on('close', res));

  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: ENV, cwd: ROOT });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  const up = await waitForServer();
  if (!up) {
    console.error('Server startete nicht.\n' + serverLog);
    server.kill();
    process.exit(1);
  }

  console.log('\nOeffentliche Seite');
  // ------------------------------------------------------------------ 1
  let cfg;
  {
    const r = await fetch(BASE + '/api/public-config');
    cfg = await r.json();
    check('public-config laedt', r.ok && !!cfg.formToken);
    check('keine Cookies auf der oeffentlichen Seite', !r.headers.get('set-cookie'),
      r.headers.get('set-cookie') || '');
    check('Security-Header gesetzt', !!r.headers.get('content-security-policy'));
  }

  // ------------------------------------------------------------------ 2
  {
    const fd = new FormData();
    fd.set('formToken', cfg.formToken);
    fd.set('message', 'zu schnell abgeschickt');
    const r = await fetch(BASE + '/api/report', { method: 'POST', body: fd });
    const d = await r.json();
    check('zu schnelles Absenden wird abgelehnt', r.status === 400 && d.reason === 'too_fast', JSON.stringify(d));
  }

  await sleep(2700);

  // ------------------------------------------------------------------ 3
  const secretText = 'GEHEIMER-MELDETEXT-' + crypto.randomBytes(4).toString('hex');
  const secretMail = 'melder-' + crypto.randomBytes(4).toString('hex') + '@example.org';
  let reportRef;
  {
    const fd = new FormData();
    fd.set('formToken', cfg.formToken);
    fd.set('message', secretText);
    fd.set('locationId', String((cfg.locations[0] || {}).id || ''));
    fd.set('personDescription', 'rote Jacke, Cap');
    fd.set('contact', secretMail);
    const r = await fetch(BASE + '/api/report', { method: 'POST', body: fd });
    const d = await r.json();
    reportRef = d.ref;
    check('Meldung wird angenommen', r.ok && d.ok && /^M-[A-Z0-9]{6}$/.test(d.ref || ''), JSON.stringify(d));
  }

  // ------------------------------------------------------------------ 4
  {
    const fd = new FormData();
    fd.set('formToken', cfg.formToken);
    fd.set('message', 'Spam');
    fd.set('website', 'http://spam.example');
    const r = await fetch(BASE + '/api/report', { method: 'POST', body: fd });
    const d = await r.json();
    check('Honeypot schluckt Bot-Meldung still', r.ok && d.ok);
  }

  // ------------------------------------------------------------------ 5
  {
    const r = await fetch(BASE + '/api/emergency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Notfall-Test' }),
    });
    const d = await r.json();
    check('Notfall-Button legt Meldung an', r.ok && d.ok && !!d.ref, JSON.stringify(d));
  }

  console.log('\nVerschluesselung in der Datenbank');
  // ------------------------------------------------------------------ 6
  {
    const raw = fs.readFileSync(ENV.DB_PATH);
    const walPath = ENV.DB_PATH + '-wal';
    const wal = fs.existsSync(walPath) ? fs.readFileSync(walPath) : Buffer.alloc(0);
    const blob = Buffer.concat([raw, wal]).toString('latin1');
    check('Meldungstext steht nicht im Klartext in der DB', blob.indexOf(secretText) === -1);
    check('Kontaktadresse steht nicht im Klartext in der DB', blob.indexOf(secretMail) === -1);
    check('Personenbeschreibung steht nicht im Klartext in der DB', blob.indexOf('rote Jacke, Cap') === -1);
  }

  console.log('\nAdmin-Backend');
  // ------------------------------------------------------------------ 7
  let cookie = '';
  let csrf = '';
  {
    const r = await fetch(BASE + '/admin/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testadmin', password: 'falsch-falsch-falsch' }),
    });
    check('falsches Passwort wird abgelehnt', r.status === 401);
  }
  {
    const r = await fetch(BASE + '/admin/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testadmin', password: 'test-passwort-1234' }),
    });
    const setCookie = r.headers.get('set-cookie') || '';
    cookie = setCookie.split(';')[0];
    check('Login funktioniert', r.ok && !!cookie);
    check('Session-Cookie ist HttpOnly', /httponly/i.test(setCookie), setCookie);
    check('Session-Cookie gilt nur unter /admin', /path=\/admin/i.test(setCookie), setCookie);
    check('Session-Cookie ist SameSite=Strict', /samesite=strict/i.test(setCookie), setCookie);
  }
  {
    const r = await fetch(BASE + '/admin/api/me', { headers: { Cookie: cookie } });
    const d = await r.json();
    csrf = d.csrfToken;
    check('Session wird erkannt', r.ok && d.admin.username === 'testadmin');
  }

  // ------------------------------------------------------------------ 8
  let reportId;
  {
    const r = await fetch(BASE + '/admin/api/reports', { headers: { Cookie: cookie } });
    const d = await r.json();
    const mine = d.reports.find((x) => x.ref === reportRef);
    reportId = mine && mine.id;
    check('Meldungen erscheinen im Backend', d.reports.length === 2, 'gefunden: ' + d.reports.length +
      ' (erwartet: Meldung + Notfall; die Honeypot-Meldung darf NICHT angelegt worden sein)');
    check('Notfall steht oben', d.reports[0] && d.reports[0].kind === 'emergency');
    check('Meldung ist entschluesselbar', !!mine && mine.snippet.indexOf(secretText) === 0);
    check('Kontakt wird nur als Flag gemeldet', !!mine && mine.contactPresent === true);
    check('Kontaktadresse taucht in der Liste nicht auf', JSON.stringify(d).indexOf(secretMail) === -1);
  }

  // ------------------------------------------------------------------ 9
  {
    const r = await fetch(BASE + '/admin/api/reports/' + reportId, { headers: { Cookie: cookie } });
    const body = await r.text();
    check('Detailansicht laedt', r.ok);
    check('Kontaktadresse taucht im Detail-JSON nicht auf', body.indexOf(secretMail) === -1);
    const d = JSON.parse(body);
    check('Relay-Alias wird statt der Adresse gezeigt', !!d.report.contactAlias && d.report.contactAlias.indexOf('@') > 0);
  }

  // ----------------------------------------------------------------- 10
  {
    const r = await fetch(BASE + '/admin/api/reports/' + reportId + '/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    check('Schreibzugriff ohne CSRF-Token wird blockiert', r.status === 403);
  }
  {
    const r = await fetch(BASE + '/admin/api/reports/' + reportId + '/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    check('Statuswechsel mit CSRF-Token funktioniert', r.ok);
  }
  {
    const r = await fetch(BASE + '/admin/api/reports');
    check('Admin-API ohne Session ist dicht', r.status === 401);
  }

  // ----------------------------------------------------------------- 11
  {
    const r = await fetch(BASE + '/admin/api/reports/' + reportId + '/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf },
      body: JSON.stringify({ body: 'interne Notiz' }),
    });
    check('Interne Notiz speichern', r.ok);
  }
  {
    const r = await fetch(BASE + '/admin/api/export?format=csv', { headers: { Cookie: cookie } });
    const csv = await r.text();
    check('CSV-Export laeuft', r.ok && csv.indexOf(reportRef) > -1);
    check('Export enthaelt keine Kontaktadresse', csv.indexOf(secretMail) === -1);
  }

  console.log('\nFotos: EXIF, Verschluesselung, Auslieferung');
  // ----------------------------------------------------------------- 11b
  // "EXIF-Daten server-seitig entfernen" ist eine der nicht verhandelbaren
  // Zusagen. Also mit einem Bild pruefen, in dem nachweislich EXIF drinsteht.
  const EXIF_MARKER = 'EXIFMARKER' + crypto.randomBytes(3).toString('hex');
  let photoReportId = null;
  {
    const sharp = require('sharp');
    const withExif = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#4a6ea9' } })
      .withExif({
        IFD0: { Copyright: EXIF_MARKER, Artist: EXIF_MARKER, Model: EXIF_MARKER },
        IFD3: { GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' },
      })
      .jpeg().toBuffer();

    check('Testbild enthaelt tatsaechlich EXIF', withExif.toString('latin1').includes(EXIF_MARKER));

    const fd = new FormData();
    fd.set('formToken', cfg.formToken);
    fd.set('message', 'Meldung mit Foto');
    // Bewusst 5 Bilder bei max_photos_per_report = 3
    for (let i = 0; i < 5; i++) {
      fd.append('photos', new Blob([withExif], { type: 'image/jpeg' }), 'bild' + i + '.jpg');
    }
    const r = await fetch(BASE + '/api/report', { method: 'POST', body: fd });
    const d = await r.json();
    check('Meldung mit Fotos wird angenommen', r.ok && d.ok, JSON.stringify(d));
    check('Mehr Bilder als erlaubt werden gekappt (3 von 5)', d.photos === 3, 'gespeichert: ' + d.photos);

    const list = await (await fetch(BASE + '/admin/api/reports', { headers: { Cookie: cookie } })).json();
    const mine = list.reports.find((x) => x.ref === d.ref);
    photoReportId = mine && mine.id;
    check('Fotos haengen an der Meldung', !!mine && mine.photoCount === 3);
  }

  // ----------------------------------------------------------------- 11c
  {
    const files = fs.readdirSync(ENV.UPLOAD_DIR).filter((f) => f.endsWith('.bin'));
    check('Fotos liegen als .bin auf der Platte', files.length === 3, 'gefunden: ' + files.length);

    let allEncrypted = true;
    let anyMarker = false;
    let anyImageMagic = false;
    for (const f of files) {
      const raw = fs.readFileSync(path.join(ENV.UPLOAD_DIR, f));
      if (raw.subarray(0, 4).toString('ascii') !== 'SIS1') allEncrypted = false;
      const txt = raw.toString('latin1');
      if (txt.includes(EXIF_MARKER)) anyMarker = true;
      // Weder JPEG (FFD8FF) noch WebP (RIFF....WEBP) duerfen erkennbar sein
      if (raw.includes(Buffer.from([0xff, 0xd8, 0xff])) || txt.includes('WEBP')) anyImageMagic = true;
    }
    check('Fotodateien sind verschluesselt (SIS1-Header)', allEncrypted);
    check('Kein Bildformat in der Datei erkennbar', !anyImageMagic);
    check('EXIF-Marker steht nicht in der Fotodatei', !anyMarker);
  }

  // ----------------------------------------------------------------- 11d
  {
    const detail = await (await fetch(BASE + '/admin/api/reports/' + photoReportId, { headers: { Cookie: cookie } })).json();
    const photo = detail.report.photos[0];
    const r = await fetch(BASE + '/admin/api/photos/' + photo.id, { headers: { Cookie: cookie } });
    const bytes = Buffer.from(await r.arrayBuffer());
    check('Foto wird fuer Admins entschluesselt ausgeliefert',
      r.ok && r.headers.get('content-type') === 'image/webp', r.status + ' ' + r.headers.get('content-type'));
    check('Foto wird nicht gecacht', /no-store/.test(r.headers.get('cache-control') || ''),
      r.headers.get('cache-control'));

    const sharp = require('sharp');
    const meta = await sharp(bytes).metadata();
    check('Ausgeliefertes Bild ist gueltiges WebP', meta.format === 'webp' && meta.width === 120);
    check('Ausgeliefertes Bild hat KEINE EXIF-Daten mehr', !meta.exif, meta.exif ? meta.exif.length + ' Byte EXIF' : '');
    check('EXIF-Marker ist aus dem Bild verschwunden', !bytes.toString('latin1').includes(EXIF_MARKER));
  }

  // ----------------------------------------------------------------- 11e
  {
    const detail = await (await fetch(BASE + '/admin/api/reports/' + photoReportId, { headers: { Cookie: cookie } })).json();
    const photoId = detail.report.photos[0].id;
    const r = await fetch(BASE + '/admin/api/photos/' + photoId);
    check('Fotos sind ohne Login nicht abrufbar', r.status === 401 || r.status === 403, 'HTTP ' + r.status);
  }

  // ----------------------------------------------------------------- 12
  {
    const r = await fetch(BASE + '/admin/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf },
      body: JSON.stringify({ feature_photo_upload: false }),
    });
    check('Feature-Flag laesst sich schalten', r.ok);
    const pub = await (await fetch(BASE + '/api/public-config')).json();
    check('Flag wirkt sofort auf der oeffentlichen Seite', pub.features.photoUpload === false);
  }

  // ----------------------------------------------------------------- 13
  {
    const r = await fetch(BASE + '/admin/api/audit', { headers: { Cookie: cookie } });
    const d = await r.json();
    const actions = d.entries.map((e) => e.action);
    check('Audit-Log schreibt mit', actions.indexOf('login.ok') > -1 && actions.indexOf('settings.update') > -1,
      actions.slice(0, 6).join(','));
    check('Audit-Log enthaelt keine IP', JSON.stringify(d).indexOf('127.0.0.1') === -1);
  }

  // ----------------------------------------------------------------- 14
  {
    const r = await fetch(BASE + '/admin/api/logout', {
      method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': csrf },
    });
    check('Logout funktioniert', r.ok);
    const after = await fetch(BASE + '/admin/api/me', { headers: { Cookie: cookie } });
    check('Session ist danach ungueltig', after.status === 401);
  }

  console.log('\nPWA-Dateien (statisch pruefbar)');
  // ----------------------------------------------------------------- 15
  // Eine tote Datei in der Service-Worker-Shell oder im Manifest faellt sonst
  // erst auf, wenn jemand die App offline oeffnen oder installieren will.
  {
    const swFiles = [
      ['oeffentlich', path.join(ROOT, 'public', 'app', 'sw.js')],
      ['admin', path.join(ROOT, 'public', 'admin', 'sw.js')],
    ];
    for (const [label, file] of swFiles) {
      const src = fs.readFileSync(file, 'utf8');
      const m = src.match(/var SHELL = \[([\s\S]*?)\];/);
      const urls = m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
      const missing = [];
      for (const u of urls) {
        const r = await fetch(BASE + u, { redirect: 'manual' });
        if (!r.ok) missing.push(u + ' (' + r.status + ')');
      }
      check('SW-Shell ' + label + ': alle ' + urls.length + ' Dateien erreichbar',
        urls.length > 0 && missing.length === 0, missing.join(', '));
    }
  }

  // ----------------------------------------------------------------- 16
  {
    for (const [label, url] of [['oeffentlich', '/manifest.webmanifest'], ['admin', '/admin/manifest.webmanifest']]) {
      const r = await fetch(BASE + url);
      const ok = r.ok && (r.headers.get('content-type') || '').includes('manifest');
      let manifest = null;
      try { manifest = await r.json(); } catch { /* unten gemeldet */ }
      check('Manifest ' + label + ' wird als manifest+json ausgeliefert', ok,
        r.status + ' ' + r.headers.get('content-type'));
      if (!manifest) { bad('Manifest ' + label + ' ist gueltiges JSON'); continue; }

      const missing = [];
      for (const icon of manifest.icons || []) {
        const ir = await fetch(BASE + icon.src);
        if (!ir.ok) missing.push(icon.src);
      }
      check('Manifest ' + label + ': alle ' + (manifest.icons || []).length + ' Icons vorhanden',
        missing.length === 0, missing.join(', '));
      check('Manifest ' + label + ': start_url liegt im Scope',
        String(manifest.start_url || '').startsWith(manifest.scope),
        manifest.start_url + ' vs ' + manifest.scope);
    }
  }

  // ----------------------------------------------------------------- 17
  {
    const pages = [['oeffentlich', '/'], ['admin', '/admin/'], ['admin-dashboard', '/admin/dashboard.html']];
    for (const [label, url] of pages) {
      const html = await (await fetch(BASE + url)).text();
      const touch = html.match(/rel="apple-touch-icon" href="([^"]+)"/);
      if (!touch) { bad('apple-touch-icon in ' + label); continue; }
      const r = await fetch(BASE + touch[1]);
      check('apple-touch-icon vorhanden (' + label + ')', r.ok, touch[1] + ' -> ' + r.status);
    }
  }

  // ----------------------------------------------------------------- 18
  // "keine externen Font-/Script-CDNs" - hart nachgeprueft statt nur behauptet.
  {
    const offenders = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        if (!/\.(html|css|js|webmanifest)$/.test(e.name)) continue;
        let text = fs.readFileSync(full, 'utf8');
        // data:-URIs rauswerfen: darin steckt Inline-SVG, das den
        // XML-Namensraum http://www.w3.org/2000/svg nennen MUSS. Das ist eine
        // Kennung, kein Netzwerkaufruf - sonst wuerde jedes Inline-Icon hier
        // faelschlich als CDN durchgehen.
        text = text.replace(/data:[^"')\s]+/g, '');
        // Der XML-Namensraum kann auch ausserhalb von data: stehen (SVG im HTML).
        text = text.replace(/https?:\/\/www\.w3\.org\/[^\s"'`)]*/g, '');
        for (const hit of text.matchAll(/https?:\/\/[^\s"'`)]+/g)) {
          offenders.push(path.relative(ROOT, full).split(path.sep).join('/') + ': ' + hit[0]);
        }
      }
    };
    walk(path.join(ROOT, 'public'));
    check('Keine externen URLs im Frontend (keine CDNs, keine Fonts)',
      offenders.length === 0, offenders.slice(0, 3).join(' | '));
  }

  // ----------------------------------------------------------------- 19
  // Jede id, die das Frontend-JS anspricht, muss es im HTML auch geben.
  // Sonst faellt ein umbenannter oder vergessener Knopf erst auf, wenn ihn
  // jemand druecken will.
  {
    const pairs = [
      ['Admin-Dashboard', 'public/admin/admin.js', ['public/admin/dashboard.html']],
      ['Admin-Login', 'public/admin/login.js', ['public/admin/index.html']],
      ['Meldeseite', 'public/app/app.js', ['public/app/index.html']],
    ];
    for (const [label, jsFile, htmlFiles] of pairs) {
      const js = fs.readFileSync(path.join(ROOT, jsFile), 'utf8');
      const html = htmlFiles.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
      const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
      const used = new Set([
        ...[...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]),
        ...[...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]),
      ]);
      // Dynamisch erzeugte ids (Textfelder der Einstellungen) ausklammern
      const missing = [...used].filter((id) => !ids.has(id) && !id.startsWith('txt_'));
      check(label + ': alle ' + used.size + ' angesprochenen Element-ids existieren im HTML',
        missing.length === 0, 'fehlt: ' + missing.join(', '));
    }
  }

  server.kill();
  await sleep(300);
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
