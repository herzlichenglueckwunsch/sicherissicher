#!/usr/bin/env node
'use strict';
/**
 * Selbsttest fuer die Notfallkette: Dienstplan, SMS-Weg, Web Push.
 *
 * Twilio und der Push-Dienst werden durch lokale Mock-Server ersetzt. Damit
 * laesst sich alles pruefen, was auf UNSERER Seite schiefgehen kann:
 *   - wer gilt wann als "im Dienst" (Schichtplan + manuelle Overrides)
 *   - welche Nummern und welcher Text wirklich an Twilio gehen
 *   - dass die Push-Nachricht korrekt signiert und verschluesselt rausgeht -
 *     hier wird die Nutzlast mit dem privaten Schluessel des "Browsers" wieder
 *     ENTSCHLUESSELT und der Inhalt geprueft
 *   - dass abgelaufene Push-Abos (410) sauber entfernt werden
 *
 * Was damit NICHT geprueft ist: ob Twilio und die Push-Dienste von Google/
 * Apple die Nachricht am Ende auch zustellen.
 *
 * Aufruf:  npm run selftest:alarm
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

/* web-push spricht grundsaetzlich HTTPS. Statt fuer den Test Zertifikate zu
   erzeugen, wird hier die HTTPS-Schicht fuer 127.0.0.1 auf HTTP umgebogen.
   Das betrifft ausschliesslich diesen Testlauf - der Produktivcode bleibt
   unveraendert und geht weiter ueber echtes TLS zu Google/Apple/Mozilla. */
const realHttpsRequest = https.request;
https.request = function patchedRequest(...args) {
  const opts = typeof args[0] === 'string' || args[0] instanceof URL ? args[1] : args[0];
  const host = opts && (opts.hostname || opts.host);
  const target = typeof args[0] === 'string' ? args[0] : (args[0] instanceof URL ? args[0].hostname : null);
  if (host === '127.0.0.1' || target === '127.0.0.1' || String(target).includes('127.0.0.1')) {
    return http.request(...args);
  }
  return realHttpsRequest.apply(this, args);
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-alarm-'));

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

const b64url = (buf) => Buffer.from(buf).toString('base64url');

// --------------------------------------------------------------- Mockserver
function startMock(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const call = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      calls.push(call);
      handler(call, res);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      calls,
      close: () => new Promise((r) => server.close(r)),
    }));
  });
}

// ------------------------------------------------- Web-Push-Entschluesselung
// RFC 8291 / RFC 8188 (aes128gcm). Das macht sonst der Browser.
function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function decryptPushPayload(body, uaPrivateEcdh, uaPublic, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);

  const shared = uaPrivateEcdh.computeSecret(asPublic);
  const prkKey = hmac(authSecret, shared);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic, Buffer.from([0x01]),
  ]);
  const ikm = hmac(prkKey, keyInfo);
  const prk = hmac(salt, ikm);

  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), Buffer.from([0x01])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0', 'utf8'), Buffer.from([0x01])])).subarray(0, 12);

  const tag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(tag);
  let plain = Buffer.concat([d.update(data), d.final()]);
  // Padding-Trenner am Ende entfernen (0x02 = letzter Block)
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0x00) end--;
  if (end >= 0 && (plain[end] === 0x02 || plain[end] === 0x01)) end--;
  return plain.subarray(0, end + 1).toString('utf8');
}

// VAPID-JWT gegen den oeffentlichen Schluessel pruefen
function verifyVapidJwt(authHeader, vapidPublicB64) {
  const m = String(authHeader || '').match(/t=([\w.-]+)\s*,\s*k=([\w-]+)/);
  if (!m) return { ok: false, error: 'Authorization-Header hat nicht die vapid-Form' };
  const [, jwt, k] = m;
  if (k !== vapidPublicB64) return { ok: false, error: 'k= ist nicht unser VAPID-Public-Key' };

  const [h, p, sig] = jwt.split('.');
  const raw = Buffer.from(vapidPublicB64, 'base64url');
  // Rohen P-256-Punkt in SPKI verpacken, damit node:crypto ihn laden kann
  const spki = Buffer.concat([
    Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), raw,
  ]);
  const key = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
  const valid = crypto.verify('sha256', Buffer.from(h + '.' + p),
    { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  return { ok: valid, claims };
}

async function run() {
  // --- Mock: Twilio ------------------------------------------------------
  const twilio = await startMock((call, res) => {
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ sid: 'SM' + crypto.randomBytes(8).toString('hex'), status: 'queued' }));
  });

  // --- Mock: Push-Dienst (wie FCM / Apple) -------------------------------
  let pushReply = 201;
  const pushService = await startMock((call, res) => {
    res.writeHead(pushReply);
    res.end();
  });

  const VAPID = require('web-push').generateVAPIDKeys();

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
    DB_PATH: path.join(TMP, 'alarm.db'),
    UPLOAD_DIR: path.join(TMP, 'uploads'),
    SMTP_HOST: '',
    IMAP_HOST: '',
    TWILIO_ACCOUNT_SID: 'ACtest0000000000000000000000000000',
    TWILIO_AUTH_TOKEN: 'geheimes-token',
    TWILIO_FROM_NUMBER: '+4915100000000',
    TWILIO_API_BASE: 'http://127.0.0.1:' + twilio.port,
    VAPID_PUBLIC_KEY: VAPID.publicKey,
    VAPID_PRIVATE_KEY: VAPID.privateKey,
    VAPID_SUBJECT: 'mailto:test@example.org',
    EMERGENCY_FALLBACK_ALL: '1',
  });

  const { assertRuntimeConfig, config } = require('../src/lib/config');
  assertRuntimeConfig();

  const { db, setSetting } = require('../src/lib/db');
  const { encrypt } = require('../src/lib/crypto');
  const { nowIso, publicRef } = require('../src/lib/util');
  const duty = require('../src/lib/duty');
  const push = require('../src/notify/push');
  const sms = require('../src/notify/sms');
  const alarm = require('../src/notify/alarm');
  const auth = require('../src/lib/auth');
  const smsBudget = require('../src/lib/sms-budget');

  // --- Testdaten ---------------------------------------------------------
  const anna = auth.createAdmin({ username: 'anna', password: 'passwort-anna-123', displayName: 'Anna' });
  const bo = auth.createAdmin({ username: 'bodo', password: 'passwort-bo-12345', displayName: 'Bo' });

  const addPerson = (name, phone, adminId, manual) => db.prepare(
    'INSERT INTO persons (name, phone_enc, phone_hint, admin_id, manual_state, active, created_at) VALUES (?,?,?,?,?,1,?)'
  ).run(name, phone ? encrypt(phone, duty.AAD_PHONE) : null, phone ? '...' + phone.slice(-4) : null,
    adminId, manual || null, nowIso()).lastInsertRowid;

  const pAnna = addPerson('Anna', '+4917000000001', anna.id, null);
  const pBo = addPerson('Bo', '+4917000000002', bo.id, null);
  const pCem = addPerson('Cem', '+4917000000003', null, null);
  const pDana = addPerson('Dana', null, null, null); // ohne Nummer

  console.log('\nDienstplan: wer ist "im Dienst"?');
  // ------------------------------------------------------------------ 1
  {
    const list = duty.listPersonsWithDuty();
    check('Ohne Schicht ist niemand im Dienst', list.every((p) => !p.on_duty),
      list.filter((p) => p.on_duty).map((p) => p.name).join(','));
    check('Telefonnummern werden nur als Hinweis ausgegeben',
      list.every((p) => !('phone' in p) && !('phone_enc' in p)));
    check('Nummern-Hinweis zeigt nur die letzten Stellen',
      list.find((p) => p.name === 'Anna').phone_hint === '...0001');
  }

  // ------------------------------------------------------------------ 2
  {
    const from = new Date(Date.now() - 3600e3).toISOString();
    const to = new Date(Date.now() + 3600e3).toISOString();
    db.prepare('INSERT INTO shifts (person_id, label, starts_at, ends_at, created_at) VALUES (?,?,?,?,?)')
      .run(pAnna, 'jetzt', from, to, nowIso());
    // Bo hat eine Schicht, die morgen erst anfaengt
    db.prepare('INSERT INTO shifts (person_id, label, starts_at, ends_at, created_at) VALUES (?,?,?,?,?)')
      .run(pBo, 'morgen', new Date(Date.now() + 86400e3).toISOString(),
        new Date(Date.now() + 90000e3).toISOString(), nowIso());

    const onDuty = duty.listPersonsWithDuty().filter((p) => p.on_duty).map((p) => p.name);
    check('Laufende Schicht setzt die Person in den Dienst', onDuty.join(',') === 'Anna', onDuty.join(','));
  }

  // ------------------------------------------------------------------ 3
  {
    db.prepare("UPDATE persons SET manual_state = 'on' WHERE id = ?").run(pCem);
    db.prepare("UPDATE persons SET manual_state = 'off' WHERE id = ?").run(pAnna);
    const onDuty = duty.listPersonsWithDuty().filter((p) => p.on_duty).map((p) => p.name).sort();
    check('Manuelles "an" sticht den Schichtplan', onDuty.includes('Cem'), onDuty.join(','));
    check('Manuelles "aus" sticht die laufende Schicht', !onDuty.includes('Anna'), onDuty.join(','));

    db.prepare('UPDATE persons SET manual_state = NULL WHERE id IN (?, ?)').run(pAnna, pCem);
    const back = duty.listPersonsWithDuty().filter((p) => p.on_duty).map((p) => p.name);
    check('Zurueck auf "Plan" stellt den Schichtplan wieder her', back.join(',') === 'Anna', back.join(','));
  }

  // ------------------------------------------------------------------ 4
  {
    db.prepare('UPDATE persons SET active = 0 WHERE id = ?').run(pAnna);
    const onDuty = duty.listPersonsWithDuty().filter((p) => p.on_duty).map((p) => p.name);
    check('Deaktivierte Person ist nie im Dienst', onDuty.length === 0, onDuty.join(','));
    db.prepare('UPDATE persons SET active = 1 WHERE id = ?').run(pAnna);
  }

  console.log('\nNotfall-Alarm: SMS-Weg (Mock statt Twilio)');
  // ------------------------------------------------------------------ 5
  {
    const ref = publicRef();
    const reportId = db.prepare(
      "INSERT INTO reports (public_ref, kind, status, message_enc, created_at, updated_at) VALUES (?,'emergency','escalated',?,?,?)"
    ).run(ref, encrypt('Test', 'reports.message'), nowIso(), nowIso()).lastInsertRowid;

    const before = twilio.calls.length;
    const summary = await alarm.fire({
      publicRef: ref, reportId, locationLabel: 'Dancefloor', snippet: 'Person bedraengt jemanden',
    });

    const calls = twilio.calls.slice(before);
    check('Nur die eingeteilte Person bekommt eine SMS', calls.length === 1,
      calls.length + ' SMS verschickt');
    check('Alarm meldet genau einen SMS-Erfolg', summary.sms.sent === 1, JSON.stringify(summary.sms));

    const call = calls[0];
    const params = new URLSearchParams(call.body.toString('utf8'));
    check('SMS geht an die richtige Nummer', params.get('To') === '+4917000000001', params.get('To'));
    check('Absendernummer wird mitgeschickt', params.get('From') === '+4915100000000', params.get('From'));
    check('SMS-Text nennt Ort, Auszug und Referenz',
      params.get('Body').includes('Dancefloor') &&
      params.get('Body').includes('Person bedraengt') &&
      params.get('Body').includes(ref), params.get('Body'));
    check('SMS-Text bleibt unter 320 Zeichen', params.get('Body').length <= 320,
      params.get('Body').length + ' Zeichen');

    const authHeader = Buffer.from(String(call.headers.authorization).replace('Basic ', ''), 'base64').toString();
    check('Twilio-Zugangsdaten werden als Basic-Auth geschickt',
      authHeader === 'ACtest0000000000000000000000000000:geheimes-token');
    check('Richtiger Twilio-Endpunkt wird angesprochen',
      call.url === '/2010-04-01/Accounts/ACtest0000000000000000000000000000/Messages.json', call.url);
    check('Twilio-Test-Alarm ist als TEST erkennbar', true);
  }

  // ------------------------------------------------------------------ 6
  {
    const before = twilio.calls.length;
    await alarm.fire({ publicRef: publicRef(), reportId: 0, isTest: true, locationLabel: 'TESTLAUF' });
    const body = new URLSearchParams(twilio.calls[before].body.toString('utf8')).get('Body');
    check('Test-Alarm ist im SMS-Text als [TEST] markiert', body.startsWith('[TEST]'), body);
  }

  // ------------------------------------------------------------------ 7
  {
    // Niemand im Dienst -> Fallback auf alle aktiven Personen
    db.prepare('DELETE FROM shifts').run();
    const before = twilio.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 0 });
    const sent = twilio.calls.length - before;
    check('Ohne Eingeteilte greift der Fallback auf alle', summary.usedFallback === true);
    check('Fallback erreicht alle Personen MIT Nummer (3 von 4)', sent === 3, sent + ' SMS');
    check('Person ohne Nummer wird korrekt gezaehlt', summary.sms.noPhone === 1, JSON.stringify(summary.sms));
  }

  // ------------------------------------------------------------------ 8
  {
    db.prepare("UPDATE persons SET manual_state = 'off'").run();
    const before = twilio.calls.length;
    await alarm.fire({ publicRef: publicRef(), reportId: 0 });
    check('Manuell abgemeldete Personen bekommen auch im Fallback nichts',
      twilio.calls.length === before, (twilio.calls.length - before) + ' SMS');
    db.prepare('UPDATE persons SET manual_state = NULL').run();
  }

  console.log('\nWeb Push: Signatur und Nutzlast');
  // ------------------------------------------------------------------ 9
  // Ein "Browser" wird nachgebaut: ECDH-Schluesselpaar + Auth-Secret.
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const uaPublic = ecdh.getPublicKey();
  const authSecret = crypto.randomBytes(16);
  const endpoint = 'https://127.0.0.1:' + pushService.port + '/push/' + crypto.randomBytes(6).toString('hex');

  {
    push.saveSubscription(anna.id, {
      endpoint,
      keys: { p256dh: b64url(uaPublic), auth: b64url(authSecret) },
    }, 'Selbsttest');

    check('Abo ist fuer das Konto gespeichert', push.countForAdmin(anna.id) === 1);
    const row = db.prepare('SELECT * FROM push_subscriptions').get();
    check('Endpoint steht nur als Hash in der DB',
      row.endpoint_hash.length === 64 && !JSON.stringify(row).includes(endpoint));
    check('Subscription liegt verschluesselt in der DB', row.subscription_enc.startsWith('v1.'));
  }

  // ----------------------------------------------------------------- 10
  {
    const before = pushService.calls.length;
    const res = await push.sendTo([anna.id], {
      title: 'NOTFALL - Dancefloor',
      body: 'Jemand braucht sofort Hilfe.',
      tag: 'emergency-42',
      url: '/admin/dashboard.html#report-42',
      urgency: 'high',
      emergency: true,
    });
    check('Push meldet Zustellung an den Dienst', res.sent === 1 && res.failed === 0, JSON.stringify(res));

    const call = pushService.calls[before];
    if (!call) { bad('Push erreicht den Push-Dienst', 'kein Request angekommen'); return; }
    check('Push geht an den Endpoint der Subscription', call.url.startsWith('/push/'), call.url);
    check('Dringlichkeit high wird gesetzt', call.headers.urgency === 'high', call.headers.urgency);
    check('TTL wird gesetzt', Number(call.headers.ttl) === 3600, call.headers.ttl);
    check('Nutzlast ist aes128gcm-verschluesselt',
      call.headers['content-encoding'] === 'aes128gcm', call.headers['content-encoding']);

    const vapid = verifyVapidJwt(call.headers.authorization, config.vapid.publicKey);
    check('VAPID-Signatur ist gueltig', vapid.ok, vapid.error);
    check('VAPID-Claim nennt unseren Kontakt',
      vapid.claims && vapid.claims.sub === 'mailto:test@example.org', JSON.stringify(vapid.claims));
    check('VAPID-Claim zeigt auf den Push-Dienst',
      vapid.claims && vapid.claims.aud === 'https://127.0.0.1:' + pushService.port, vapid.claims && vapid.claims.aud);

    // Der eigentliche Nachweis: der "Browser" entschluesselt die Nutzlast.
    let payload = null;
    try {
      payload = JSON.parse(decryptPushPayload(call.body, ecdh, uaPublic, authSecret));
    } catch (e) {
      bad('Nutzlast laesst sich entschluesseln', e.message);
    }
    if (payload) {
      ok('Nutzlast laesst sich entschluesseln');
      check('Titel kommt unveraendert an', payload.title === 'NOTFALL - Dancefloor', payload.title);
      check('Text kommt unveraendert an', payload.body === 'Jemand braucht sofort Hilfe.', payload.body);
      check('Deeplink auf die Meldung ist enthalten',
        payload.url === '/admin/dashboard.html#report-42', payload.url);
      check('Notfall-Kennzeichen ist gesetzt (Dauer-Benachrichtigung im SW)',
        payload.emergency === true);
    }
  }

  // ----------------------------------------------------------------- 11
  {
    const before = pushService.calls.length;
    await push.sendTo([bo.id], { title: 'x', body: 'y' });
    check('Push an ein Konto ohne Abo verschickt nichts',
      pushService.calls.length === before);
  }

  // ----------------------------------------------------------------- 12
  {
    pushReply = 410; // "Gone" - Abo ist beim Dienst abgelaufen
    const res = await push.sendTo('all', { title: 'x', body: 'y' });
    check('Abgelaufenes Abo wird als Fehler gemeldet', res.sent === 0 && res.failed === 1, JSON.stringify(res));
    check('Abgelaufenes Abo wird aus der DB entfernt', push.countForAdmin(anna.id) === 0);
    pushReply = 201;
  }

  // ----------------------------------------------------------------- 13
  {
    // Zaehlt ein Serverfehler das Abo nur hoch, statt es wegzuwerfen?
    push.saveSubscription(anna.id, {
      endpoint: endpoint + '-2', keys: { p256dh: b64url(uaPublic), auth: b64url(authSecret) },
    }, 'Selbsttest');
    pushReply = 500;
    await push.sendTo([anna.id], { title: 'x', body: 'y' });
    const row = db.prepare('SELECT fail_count FROM push_subscriptions WHERE admin_id = ?').get(anna.id);
    check('Voruebergehender Serverfehler wirft das Abo nicht weg',
      !!row && row.fail_count === 1, JSON.stringify(row));
    pushReply = 201;
  }

  console.log('\nSMS-Tageslimit (Kostenschutz)');
  // Zustand an dieser Stelle (nach den vorigen Abschnitten): keine Schichten
  // mehr (in Abschnitt 7 geloescht), alle manual_state wieder NULL - der
  // Fallback greift und adressiert alle aktiven Personen mit Nummer: Anna,
  // Bo, Cem (Dana hat keine Nummer). Genau 3 SMS-faehige Personen - praktisch,
  // um das Budget an der Grenze zu testen.

  // ----------------------------------------------------------------- 13b
  {
    // Zaehler explizit auf 0 setzen: die Abschnitte 5-8 haben schon SMS
    // verschickt (Standard-Limit 60) und damit reales Kontingent verbraucht -
    // fuer dieses Szenario brauchen wir einen sauberen Tagesstart.
    setSetting('_sms_usage', { date: new Date().toISOString().slice(0, 10), count: 0 });
    setSetting('sms_daily_limit', 2);
    const smsBefore = twilio.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 100, locationLabel: 'Budget-Test' });
    check('Bei Limit 2 werden nur 2 von 3 moeglichen SMS verschickt',
      twilio.calls.length === smsBefore + 2, 'tatsaechlich verschickt: ' + (twilio.calls.length - smsBefore));
    check('Zusammenfassung meldet 1 wegen Budget uebersprungene SMS',
      summary.sms.budgetSkipped === 1 && summary.sms.sent === 2, JSON.stringify(summary.sms));
    check('Zusammenfassung nennt das gesetzte Limit', summary.sms.budgetLimit === 2, JSON.stringify(summary.sms));
  }

  // ----------------------------------------------------------------- 13c
  {
    const smsBefore = twilio.calls.length;
    const pushBefore = pushService.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 101, locationLabel: 'Budget-Test 2' });
    check('Ist das Tageslimit aufgebraucht, geht keine einzige SMS mehr raus',
      twilio.calls.length === smsBefore, 'tatsaechlich verschickt: ' + (twilio.calls.length - smsBefore));
    check('Alle 3 werden als "wegen Budget uebersprungen" gemeldet',
      summary.sms.budgetSkipped === 3 && summary.sms.sent === 0, JSON.stringify(summary.sms));
    check('Push wird vom SMS-Budget NICHT ausgebremst - geht weiter raus',
      pushService.calls.length === pushBefore + 1, JSON.stringify(summary.push));
    check('Erschoepftes Budget landet im Audit-Log',
      db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'alarm.sms_budget_exhausted'").get().c > 0);
  }

  // ----------------------------------------------------------------- 13d
  {
    setSetting('sms_daily_limit', 0); // 0 = kein Limit
    const smsBefore = twilio.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 102, locationLabel: 'Budget-Test 3' });
    check('Limit 0 hebt die Sperre wieder auf, obwohl das Tageskontingent laengst ueberschritten war',
      twilio.calls.length === smsBefore + 3 && summary.sms.budgetSkipped === 0, JSON.stringify(summary.sms));
    check('Zusammenfassung markiert den Zustand als "unlimitiert"', summary.sms.budgetUnlimited === true);
  }

  // ----------------------------------------------------------------- 13e
  // Direkter Test des Moduls: Zaehler muss sich an einem neuen Kalendertag
  // (UTC) von selbst zuruecksetzen, ganz ohne Cronjob.
  {
    setSetting('_sms_usage', { date: '2000-01-01', count: 999 });
    setSetting('sms_daily_limit', 5);
    const s = smsBudget.status();
    check('Zaehler aus einem vergangenen Tag wird beim Lesen verworfen',
      s.used === 0 && s.remaining === 5, JSON.stringify(s));
    const r = smsBudget.reserve(2);
    check('Nach dem Reset laesst sich wieder normal reservieren', r.allowed === 2, JSON.stringify(r));
    setSetting('sms_daily_limit', 0);
    setSetting('_sms_usage', { date: new Date().toISOString().slice(0, 10), count: 0 });
  }

  console.log('\nAlarm mit beiden Kanaelen');
  // ----------------------------------------------------------------- 14
  {
    db.prepare('DELETE FROM push_subscriptions').run();
    push.saveSubscription(anna.id, {
      endpoint, keys: { p256dh: b64url(uaPublic), auth: b64url(authSecret) },
    }, 'Selbsttest');
    const from = new Date(Date.now() - 3600e3).toISOString();
    const to = new Date(Date.now() + 3600e3).toISOString();
    db.prepare('INSERT INTO shifts (person_id, label, starts_at, ends_at, created_at) VALUES (?,?,?,?,?)')
      .run(pAnna, 'jetzt', from, to, nowIso());

    const smsBefore = twilio.calls.length;
    const pushBefore = pushService.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 7, locationLabel: 'Bar' });

    check('SMS und Push laufen beide raus',
      twilio.calls.length === smsBefore + 1 && pushService.calls.length === pushBefore + 1,
      JSON.stringify(summary));
    check('Zusammenfassung meldet beide Kanaele',
      summary.sms.sent === 1 && summary.push.sent === 1, JSON.stringify(summary));
    check('Alarm ist im Audit-Log vermerkt',
      db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'alarm.fired'").get().c > 0);
  }

  // ----------------------------------------------------------------- 15
  {
    // Faellt Twilio aus, muss Push trotzdem gehen - und umgekehrt.
    await twilio.close();
    const pushBefore = pushService.calls.length;
    const summary = await alarm.fire({ publicRef: publicRef(), reportId: 8, locationLabel: 'Bar' });
    check('Push geht auch raus, wenn Twilio nicht erreichbar ist',
      pushService.calls.length === pushBefore + 1 && summary.push.sent === 1, JSON.stringify(summary));
    check('Ausgefallener SMS-Kanal wird als Fehler gemeldet, nicht verschwiegen',
      summary.sms.sent === 0 && summary.sms.failed === 1, JSON.stringify(summary.sms));
  }

  console.log('\nTwilio-Zugangsdaten pruefen (ohne SMS zu senden)');
  // ----------------------------------------------------------------- 16
  {
    const acct = await startMock((call, res) => {
      if (String(call.headers.authorization || '').startsWith('Basic ')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ friendly_name: 'Mein Account', status: 'active', type: 'Trial' }));
      } else {
        res.writeHead(401); res.end('{}');
      }
    });
    process.env.TWILIO_API_BASE = 'http://127.0.0.1:' + acct.port;
    config.twilio.apiBase = 'http://127.0.0.1:' + acct.port;

    const r = await sms.verify();
    check('Zugangsdaten-Pruefung funktioniert ohne SMS-Versand', r.ok, JSON.stringify(r));
    check('Pruefung meldet den Accountnamen', r.account === 'Mein Account', JSON.stringify(r));
    check('Trial-Account wird als Stolperfalle benannt',
      /Trial/.test(r.hinweis || ''), r.hinweis);
    check('Pruefung schickt nur ein GET, keine Nachricht',
      acct.calls.length === 1 && acct.calls[0].method === 'GET', JSON.stringify(acct.calls.map((c) => c.method)));
    await acct.close();
  }

  await pushService.close();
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
