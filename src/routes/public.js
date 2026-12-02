'use strict';
/**
 * Oeffentliche API der Meldeseite. Kein Login, keine Cookies, keine IPs.
 */
const express = require('express');
const Busboy = require('busboy');
const { db, getAllSettings, getSetting } = require('../lib/db');
const { config } = require('../lib/config');
const { encrypt, hmac, randomAlias, timingSafeEqualStr } = require('../lib/crypto');
const { nowIso, clean, looksLikeEmail, publicRef } = require('../lib/util');
const rate = require('../lib/ratelimit');
const uploads = require('../lib/uploads');
const push = require('../notify/push');
const alarm = require('../notify/alarm');

const router = express.Router();

const AAD = {
  message: 'reports.message',
  personDesc: 'reports.person_desc',
  when: 'reports.when_text',
  contact: 'reports.contact',
};

// --- Formular-Token: Anti-Bot ohne Cookie und ohne IP ----------------------
// Signierter Zeitstempel. Zu schnell abgeschickt = Bot, zu alt = abgelaufen.
const MIN_FILL_MS = 2500;
const MAX_FORM_AGE_MS = 6 * 3600 * 1000;

function issueFormToken() {
  const ts = Date.now();
  return ts + '.' + hmac(ts, 'formtoken');
}

function checkFormToken(token) {
  const [tsRaw, sig] = String(token || '').split('.');
  const ts = parseInt(tsRaw, 10);
  if (!Number.isFinite(ts) || !sig) return { ok: false, reason: 'missing' };
  if (!timingSafeEqualStr(sig, hmac(ts, 'formtoken'))) return { ok: false, reason: 'bad_signature' };
  const age = Date.now() - ts;
  if (age < 0 || age > MAX_FORM_AGE_MS) return { ok: false, reason: 'expired' };
  if (age < MIN_FILL_MS) return { ok: false, reason: 'too_fast' };
  return { ok: true };
}

// --- Multipart einlesen ------------------------------------------------------
function readMultipart(req, { maxFiles, maxFileBytes }) {
  return new Promise((resolve, reject) => {
    const fields = {};
    const files = [];
    let aborted = false;

    let bb;
    try {
      bb = Busboy({
        headers: req.headers,
        limits: { fields: 25, fieldSize: 20000, files: maxFiles, fileSize: maxFileBytes },
      });
    } catch (err) { return reject(err); }

    bb.on('field', (name, val) => { if (!aborted) fields[name] = val; });

    bb.on('file', (name, stream, info) => {
      const chunks = [];
      let size = 0;
      let truncated = false;
      stream.on('data', (c) => { size += c.length; chunks.push(c); });
      stream.on('limit', () => { truncated = true; });
      stream.on('end', () => {
        if (truncated) { files.push({ field: name, tooLarge: true, info }); return; }
        if (size > 0) files.push({ field: name, buffer: Buffer.concat(chunks), info, size });
      });
    });

    bb.on('filesLimit', () => { fields.__filesLimit = '1'; });
    bb.on('error', (err) => { aborted = true; reject(err); });
    bb.on('close', () => { if (!aborted) resolve({ fields, files }); });

    req.pipe(bb);
  });
}

function activeLocations() {
  return db.prepare('SELECT id, label FROM locations WHERE active = 1 ORDER BY sort, id').all();
}

function locationLabel(id) {
  if (!id) return '';
  const row = db.prepare('SELECT label FROM locations WHERE id = ?').get(id);
  return row ? row.label : '';
}

// --- GET /api/public-config --------------------------------------------------
router.get('/public-config', (_req, res) => {
  const s = getAllSettings();
  res.set('Cache-Control', 'no-store');
  res.json({
    texts: {
      title: s.public_title,
      intro: s.public_intro,
      emergencyLabel: s.public_emergency_label,
      emergencyHint: s.public_emergency_hint,
      thanks: s.public_thanks,
      footerNote: s.public_footer_note,
    },
    features: {
      photoUpload: !!s.feature_photo_upload,
      locationSelect: !!s.feature_location_select,
      locationFreetext: !!s.feature_location_freetext,
      personDescription: !!s.feature_person_description,
      whenField: !!s.feature_when_field,
      contactField: !!s.feature_contact_field && config.smtp.enabled,
      emergencyButton: !!s.feature_emergency_button,
    },
    maxPhotos: s.max_photos_per_report,
    locations: s.feature_location_select ? activeLocations() : [],
    formToken: issueFormToken(),
    serverTime: nowIso(),
  });
});

// --- POST /api/report ---------------------------------------------------------
router.post('/report', rate.limiter('report', config.rate.report), async (req, res) => {
  const s = getAllSettings();
  const maxPhotos = s.feature_photo_upload ? Math.max(0, Math.min(6, s.max_photos_per_report)) : 0;

  let fields = {};
  let files = [];
  try {
    if ((req.get('content-type') || '').includes('multipart/form-data')) {
      const parsed = await readMultipart(req, { maxFiles: maxPhotos, maxFileBytes: config.maxUploadBytes });
      fields = parsed.fields;
      files = parsed.files;
    } else {
      fields = req.body || {};
    }
  } catch (err) {
    return res.status(400).json({ error: 'bad_request', message: 'Formulardaten konnten nicht gelesen werden.' });
  }

  // Honeypot: echtes Formularfeld, per CSS unsichtbar. Bots fuellen es aus.
  if (clean(fields.website, 200) !== '' || clean(fields.email_confirm, 200) !== '') {
    // Bewusst "ok" antworten, damit der Bot nicht lernt.
    return res.json({ ok: true, ref: publicRef() });
  }

  const tok = checkFormToken(fields.formToken);
  if (!tok.ok) {
    const msg = tok.reason === 'too_fast'
      ? 'Bitte kurz warten und noch einmal senden.'
      : 'Das Formular ist abgelaufen. Bitte Seite neu laden.';
    return res.status(400).json({ error: 'form_token', reason: tok.reason, message: msg });
  }

  const message = clean(fields.message, 8000);
  if (message.length < 5) {
    return res.status(400).json({ error: 'message_required', message: 'Bitte schreib kurz, worum es geht.' });
  }

  let locationId = null;
  let locationText = null;
  if (s.feature_location_select && fields.locationId) {
    const id = parseInt(fields.locationId, 10);
    const row = Number.isFinite(id) ? db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(id) : null;
    if (row) locationId = row.id;
  }
  if (!locationId && s.feature_location_freetext) {
    locationText = clean(fields.locationText, 120) || null;
  }

  const personDesc = s.feature_person_description ? clean(fields.personDescription, 3000) : '';
  const whenText = s.feature_when_field ? clean(fields.whenText, 200) : '';

  let contact = '';
  if (s.feature_contact_field && config.smtp.enabled) {
    contact = clean(fields.contact, 254);
    if (contact && !looksLikeEmail(contact)) {
      return res.status(400).json({
        error: 'contact_invalid',
        message: 'Die E-Mail-Adresse sieht nicht richtig aus. Du kannst das Feld auch leer lassen.',
      });
    }
  }

  // Fotos verarbeiten (EXIF weg, komprimiert, verschluesselt)
  const stored = [];
  const photoWarnings = [];
  for (const f of files.slice(0, maxPhotos)) {
    if (f.tooLarge) { photoWarnings.push('Ein Bild war zu gross und wurde nicht uebernommen.'); continue; }
    try {
      stored.push(await uploads.processAndStore(f.buffer));
    } catch (err) {
      photoWarnings.push('Ein Bild konnte nicht verarbeitet werden.');
    }
  }

  const ref = publicRef();
  const alias = contact ? randomAlias(20) : null;
  const ts = nowIso();

  const insert = db.transaction(() => {
    const info = db.prepare(
      'INSERT INTO reports (public_ref, kind, status, location_id, location_text, message_enc, ' +
      'person_desc_enc, when_text_enc, contact_enc, contact_present, alias_id, created_at, updated_at) ' +
      "VALUES (?, 'report', 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      ref, locationId, locationText,
      encrypt(message, AAD.message),
      personDesc ? encrypt(personDesc, AAD.personDesc) : null,
      whenText ? encrypt(whenText, AAD.when) : null,
      contact ? encrypt(contact, AAD.contact) : null,
      contact ? 1 : 0,
      alias, ts, ts
    );
    const reportId = info.lastInsertRowid;
    const ph = db.prepare(
      'INSERT INTO report_photos (report_id, filename, mime, width, height, bytes, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const p of stored) ph.run(reportId, p.filename, p.mime, p.width, p.height, p.bytes, ts);
    return reportId;
  });

  let reportId;
  try {
    reportId = insert();
  } catch (err) {
    console.error('[report] Speichern fehlgeschlagen:', err.message);
    for (const p of stored) await uploads.remove(p.filename);
    return res.status(500).json({ error: 'server', message: 'Speichern fehlgeschlagen. Bitte noch einmal versuchen.' });
  }

  // Push an alle Admins - Inhalt bewusst ohne Details.
  push.sendTo('all', {
    title: 'Neue Meldung',
    body: (locationLabel(locationId) || locationText || 'Ohne Ortsangabe') + ' - Ref ' + ref,
    tag: 'report-' + reportId,
    url: '/admin/dashboard.html#report-' + reportId,
  }).catch(() => {});

  res.json({ ok: true, ref, warnings: photoWarnings, photos: stored.length });
});

// --- POST /api/emergency -------------------------------------------------------
router.post('/emergency', express.json({ limit: '16kb' }), rate.limiter('emergency', config.rate.emergency), async (req, res) => {
  const s = getAllSettings();
  if (!s.feature_emergency_button) {
    return res.status(404).json({ error: 'disabled', message: 'Der Notfall-Button ist gerade deaktiviert.' });
  }

  const body = req.body || {};
  const note = clean(body.message, 500);

  let locationId = null;
  if (body.locationId) {
    const id = parseInt(body.locationId, 10);
    const row = Number.isFinite(id) ? db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(id) : null;
    if (row) locationId = row.id;
  }
  const locationText = locationId ? null : (clean(body.locationText, 120) || null);

  const ref = publicRef();
  const ts = nowIso();
  const info = db.prepare(
    'INSERT INTO reports (public_ref, kind, status, location_id, location_text, message_enc, created_at, updated_at) ' +
    "VALUES (?, 'emergency', 'escalated', ?, ?, ?, ?, ?)"
  ).run(ref, locationId, locationText, encrypt(note || 'Notfall-Button ausgeloest (ohne Text).', AAD.message), ts, ts);

  const reportId = info.lastInsertRowid;
  const label = locationLabel(locationId) || locationText || '';

  let summary;
  try {
    summary = await alarm.fire({ publicRef: ref, reportId, locationLabel: label, snippet: note });
  } catch (err) {
    console.error('[emergency] Alarm fehlgeschlagen:', err.message);
    summary = { sms: { sent: 0 }, push: { sent: 0 } };
  }

  res.json({
    ok: true,
    ref,
    // Nur so viel Rueckmeldung, dass der Mensch vor dem Handy weiss, ob was rausging.
    reached: (summary.sms.sent || 0) + (summary.push.sent || 0),
  });
});

module.exports = router;
