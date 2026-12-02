'use strict';
/**
 * Admin-API: Login, Meldungen, Thread, Notizen, Verknuepfungen, Export.
 *
 * Grundregel dieser Datei: die Kontaktadresse des Melders verlaesst sie
 * NIEMALS. Sie wird ausschliesslich in sendReply() entschluesselt, direkt an
 * den SMTP-Versand uebergeben und danach nicht weiterverwendet. Kein Endpunkt
 * hier gibt contact_enc oder dessen Klartext aus.
 */
const express = require('express');
const { db, getSetting } = require('../lib/db');
const { config } = require('../lib/config');
const { encrypt, decryptSafe } = require('../lib/crypto');
const { nowIso, clean, csvCell } = require('../lib/util');
const auth = require('../lib/auth');
const audit = require('../lib/audit');
const rate = require('../lib/ratelimit');
const uploads = require('../lib/uploads');
const mailer = require('../notify/mailer');

const router = express.Router();
const json = express.json({ limit: '256kb' });

const AAD = {
  message: 'reports.message',
  personDesc: 'reports.person_desc',
  when: 'reports.when_text',
  contact: 'reports.contact',
  note: 'notes.body',
  msg: 'report_messages.body',
  entity: 'entities.notes',
};

const STATUSES = ['new', 'in_progress', 'done', 'escalated'];
const REDACTED = '[nicht entschluesselbar]';

// ============================================================ Login / Session
router.post('/login', json, (req, res) => {
  const username = clean(req.body && req.body.username, 60);
  const password = String((req.body && req.body.password) || '');

  const byUser = rate.hit('login:user', username.toLowerCase(), config.rate.login);
  const byClient = rate.hit('login:client', rate.clientBucket(req), config.rate.login);
  if (!byUser.ok || !byClient.ok) {
    const wait = Math.max(byUser.retryAfterSec, byClient.retryAfterSec);
    res.set('Retry-After', String(wait));
    return res.status(429).json({ error: 'rate_limited', retryAfterSec: wait, message: 'Zu viele Login-Versuche. Bitte ' + wait + ' Sekunden warten.' });
  }

  const result = auth.attemptLogin(username, password);
  if (!result.ok) {
    audit.log(null, 'login.failed', 'admin', null, { username: username.slice(0, 40) });
    return res.status(401).json({ error: 'invalid', message: 'Benutzername oder Passwort stimmt nicht.' });
  }

  rate.reset('login:user', username.toLowerCase());
  rate.reset('login:client', rate.clientBucket(req));
  auth.createSession(res, result.admin);
  audit.log(result.admin, 'login.ok');
  res.json({ ok: true, mustChangePassword: !!result.admin.must_change });
});

router.post('/logout', auth.requireAuth, auth.requireCsrf, (req, res) => {
  audit.log(req.admin, 'logout');
  auth.destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.admin) return res.status(401).json({ error: 'unauthenticated' });
  res.json({
    ok: true,
    admin: {
      id: req.admin.id,
      username: req.admin.username,
      displayName: req.admin.display_name,
      role: req.admin.role,
      mustChangePassword: !!req.admin.must_change,
      personId: req.admin.person_id,
    },
    csrfToken: auth.csrfToken(req.session),
    vapidPublicKey: config.vapid.publicKey || null,
    channels: {
      push: config.vapid.enabled,
      sms: config.twilio.enabled,
      emailRelay: config.smtp.enabled,
      emailInbound: config.imap.enabled,
    },
  });
});

router.post('/password', auth.requireAuth, auth.requireCsrf, json, (req, res) => {
  const current = String((req.body && req.body.current) || '');
  const next = String((req.body && req.body.next) || '');
  const check = auth.attemptLogin(req.admin.username, current);
  if (!check.ok) return res.status(403).json({ error: 'invalid', message: 'Aktuelles Passwort stimmt nicht.' });
  try {
    auth.setPassword(req.admin.id, next, { logoutEverywhere: true, actor: req.admin });
  } catch (err) {
    return res.status(400).json({ error: 'weak', message: err.message });
  }
  auth.destroySession(req, res);
  res.json({ ok: true, message: 'Passwort geaendert. Bitte neu anmelden.' });
});

// ==================================================================== Meldungen
function entityRows(reportId) {
  return db.prepare(
    'SELECT e.id, e.type, e.label FROM report_entities re ' +
    'JOIN entities e ON e.id = re.entity_id WHERE re.report_id = ? ORDER BY e.type, e.label'
  ).all(reportId);
}

function listRow(r) {
  const msg = decryptSafe(r.message_enc, AAD.message, REDACTED) || '';
  return {
    id: r.id,
    ref: r.public_ref,
    kind: r.kind,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    readAt: r.read_at,
    location: r.location_label || r.location_text || '',
    locationId: r.location_id,
    snippet: msg.length > 180 ? msg.slice(0, 180) + '...' : msg,
    contactPresent: !!r.contact_present,
    hasUnreadReply: !!r.has_unread_reply,
    photoCount: r.photo_count,
    noteCount: r.note_count,
    messageCount: r.message_count,
    entities: entityRows(r.id),
  };
}

const LIST_SQL =
  'SELECT r.*, l.label AS location_label, ' +
  '(SELECT COUNT(*) FROM report_photos p WHERE p.report_id = r.id) AS photo_count, ' +
  '(SELECT COUNT(*) FROM notes n WHERE n.report_id = r.id) AS note_count, ' +
  '(SELECT COUNT(*) FROM report_messages m WHERE m.report_id = r.id) AS message_count ' +
  'FROM reports r LEFT JOIN locations l ON l.id = r.location_id ';

router.get('/reports', auth.requireAuth, (req, res) => {
  const where = [];
  const params = [];

  const status = clean(req.query.status, 30);
  if (status && STATUSES.includes(status)) { where.push('r.status = ?'); params.push(status); }
  if (clean(req.query.kind, 20) === 'emergency') where.push("r.kind = 'emergency'");
  const locationId = parseInt(req.query.locationId, 10);
  if (Number.isFinite(locationId)) { where.push('r.location_id = ?'); params.push(locationId); }
  const entityId = parseInt(req.query.entityId, 10);
  if (Number.isFinite(entityId)) {
    where.push('r.id IN (SELECT report_id FROM report_entities WHERE entity_id = ?)');
    params.push(entityId);
  }
  if (clean(req.query.unread, 5) === '1') where.push('(r.read_at IS NULL OR r.has_unread_reply = 1)');

  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

  const sql = LIST_SQL + (where.length ? 'WHERE ' + where.join(' AND ') + ' ' : '') +
    'ORDER BY (r.kind = \'emergency\' AND r.status != \'done\') DESC, r.created_at DESC LIMIT ? OFFSET ?';
  const rows = db.prepare(sql).all(...params, limit, offset);

  const counts = db.prepare(
    "SELECT " +
    "SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_count, " +
    "SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count, " +
    "SUM(CASE WHEN status = 'escalated' THEN 1 ELSE 0 END) AS escalated_count, " +
    "SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count, " +
    "SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread_count, " +
    "SUM(has_unread_reply) AS unread_reply_count, COUNT(*) AS total FROM reports"
  ).get();

  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, reports: rows.map(listRow), counts, serverTime: nowIso() });
});

router.get('/reports/:id', auth.requireAuth, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const r = db.prepare(LIST_SQL + 'WHERE r.id = ?').get(id);
  if (!r) return res.status(404).json({ error: 'not_found' });

  if (!r.read_at) {
    db.prepare('UPDATE reports SET read_at = ? WHERE id = ?').run(nowIso(), id);
    r.read_at = nowIso();
    audit.log(req.admin, 'report.read', 'report', id);
  }

  const photos = db.prepare('SELECT id, width, height, bytes, created_at FROM report_photos WHERE report_id = ? ORDER BY id').all(id);
  const messages = db.prepare(
    'SELECT m.id, m.direction, m.delivery, m.error_text, m.created_at, m.body_enc, a.display_name, a.username ' +
    'FROM report_messages m LEFT JOIN admins a ON a.id = m.admin_id WHERE m.report_id = ? ORDER BY m.created_at'
  ).all(id).map((m) => ({
    id: m.id,
    direction: m.direction,
    delivery: m.delivery,
    error: m.error_text,
    createdAt: m.created_at,
    author: m.direction === 'out' ? (m.display_name || m.username || 'Team') : 'Melder*in',
    body: decryptSafe(m.body_enc, AAD.msg, REDACTED),
  }));
  const notes = db.prepare(
    'SELECT n.id, n.created_at, n.body_enc, a.display_name, a.username FROM notes n ' +
    'LEFT JOIN admins a ON a.id = n.admin_id WHERE n.report_id = ? ORDER BY n.created_at'
  ).all(id).map((n) => ({
    id: n.id,
    createdAt: n.created_at,
    author: n.display_name || n.username || 'geloeschtes Konto',
    body: decryptSafe(n.body_enc, AAD.note, REDACTED),
  }));

  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    report: {
      ...listRow(r),
      message: decryptSafe(r.message_enc, AAD.message, REDACTED),
      personDescription: decryptSafe(r.person_desc_enc, AAD.personDesc, REDACTED),
      whenText: decryptSafe(r.when_text_enc, AAD.when, REDACTED),
      // Nur der Hinweis, DASS eine Adresse da ist - plus die Alias-Kennung.
      contactPresent: !!r.contact_present,
      contactAlias: r.alias_id ? mailer.aliasAddress(r.alias_id) : null,
      canReply: !!(r.contact_present && r.alias_id && config.smtp.enabled),
      photos,
      messages,
      notes,
    },
  });
});

router.post('/reports/:id/status', auth.requireAuth, auth.requireCsrf, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const status = clean(req.body && req.body.status, 20);
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'bad_status' });
  const info = db.prepare('UPDATE reports SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), id);
  if (!info.changes) return res.status(404).json({ error: 'not_found' });
  audit.log(req.admin, 'report.status', 'report', id, { status });
  res.json({ ok: true });
});

router.post('/reports/:id/seen-reply', auth.requireAuth, auth.requireCsrf, (req, res) => {
  const id = parseInt(req.params.id, 10);
  db.prepare('UPDATE reports SET has_unread_reply = 0 WHERE id = ?').run(id);
  res.json({ ok: true });
});

router.delete('/reports/:id', auth.requireAuth, auth.requireCsrf, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const r = db.prepare('SELECT public_ref FROM reports WHERE id = ?').get(id);
  if (!r) return res.status(404).json({ error: 'not_found' });
  const photos = db.prepare('SELECT filename FROM report_photos WHERE report_id = ?').all(id);
  db.prepare('DELETE FROM reports WHERE id = ?').run(id);
  for (const p of photos) await uploads.remove(p.filename);
  audit.log(req.admin, 'report.deleted', 'report', id, { ref: r.public_ref });
  res.json({ ok: true });
});

// ------------------------------------------------------------------- Notizen
router.post('/reports/:id/notes', auth.requireAuth, auth.requireCsrf, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const body = clean(req.body && req.body.body, 6000);
  if (!body) return res.status(400).json({ error: 'empty' });
  if (!db.prepare('SELECT id FROM reports WHERE id = ?').get(id)) return res.status(404).json({ error: 'not_found' });
  db.prepare('INSERT INTO notes (report_id, admin_id, body_enc, created_at) VALUES (?, ?, ?, ?)')
    .run(id, req.admin.id, encrypt(body, AAD.note), nowIso());
  db.prepare('UPDATE reports SET updated_at = ? WHERE id = ?').run(nowIso(), id);
  audit.log(req.admin, 'note.added', 'report', id);
  res.json({ ok: true });
});

router.delete('/notes/:noteId', auth.requireAuth, auth.requireCsrf, (req, res) => {
  const noteId = parseInt(req.params.noteId, 10);
  const info = db.prepare('DELETE FROM notes WHERE id = ?').run(noteId);
  if (!info.changes) return res.status(404).json({ error: 'not_found' });
  audit.log(req.admin, 'note.deleted', 'note', noteId);
  res.json({ ok: true });
});

// --------------------------------------------------------------- Antwort/Relay
router.post('/reports/:id/reply', auth.requireAuth, auth.requireCsrf, json, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const text = clean(req.body && req.body.body, 6000);
  if (!text) return res.status(400).json({ error: 'empty', message: 'Kein Text eingegeben.' });

  const r = db.prepare('SELECT id, public_ref, alias_id, contact_enc, contact_present FROM reports WHERE id = ?').get(id);
  if (!r) return res.status(404).json({ error: 'not_found' });
  if (!r.contact_present || !r.alias_id) {
    return res.status(400).json({ error: 'no_contact', message: 'Zu dieser Meldung gibt es keine Kontaktadresse.' });
  }
  if (!config.smtp.enabled) {
    return res.status(503).json({ error: 'smtp_off', message: 'E-Mail-Versand ist nicht konfiguriert (SMTP_HOST fehlt).' });
  }

  const msgRow = db.prepare(
    "INSERT INTO report_messages (report_id, direction, admin_id, body_enc, delivery, created_at) " +
    "VALUES (?, 'out', ?, ?, 'pending', ?)"
  ).run(id, req.admin.id, encrypt(text, AAD.msg), nowIso());

  // Einziger Ort im Admin-Pfad, an dem die Adresse entschluesselt wird.
  const to = decryptSafe(r.contact_enc, AAD.contact);
  let result;
  if (!to) {
    result = { ok: false, error: 'Adresse nicht entschluesselbar' };
  } else {
    result = await mailer.sendRelay(to, r.alias_id, 'Rueckmeldung zu deiner Meldung (' + r.public_ref + ')', text);
  }

  db.prepare('UPDATE report_messages SET delivery = ?, error_text = ? WHERE id = ?')
    .run(result.ok ? 'sent' : 'failed', result.ok ? null : String(result.error).slice(0, 300), msgRow.lastInsertRowid);
  db.prepare('UPDATE reports SET updated_at = ? WHERE id = ?').run(nowIso(), id);

  audit.log(req.admin, 'report.replied', 'report', id, { ok: result.ok });

  if (!result.ok) {
    return res.status(502).json({ error: 'send_failed', message: 'Versand fehlgeschlagen: ' + result.error });
  }
  res.json({ ok: true });
});

// ------------------------------------------------------- Verknuepfungen (Tags)
router.get('/entities', auth.requireAuth, (req, res) => {
  const rows = db.prepare(
    'SELECT e.id, e.type, e.label, e.created_at, ' +
    '(SELECT COUNT(*) FROM report_entities re WHERE re.entity_id = e.id) AS report_count ' +
    'FROM entities e ORDER BY e.type, e.label COLLATE NOCASE'
  ).all();
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, entities: rows });
});

router.post('/entities', auth.requireAuth, auth.requireCsrf, json, (req, res) => {
  const type = clean(req.body && req.body.type, 20);
  const label = clean(req.body && req.body.label, 120);
  if (!['person', 'location'].includes(type)) return res.status(400).json({ error: 'bad_type' });
  if (!label) return res.status(400).json({ error: 'empty_label' });
  const existing = db.prepare('SELECT * FROM entities WHERE type = ? AND label = ?').get(type, label);
  if (existing) return res.json({ ok: true, entity: existing, existed: true });
  const info = db.prepare('INSERT INTO entities (type, label, created_at) VALUES (?, ?, ?)')
    .run(type, label, nowIso());
  audit.log(req.admin, 'entity.created', 'entity', info.lastInsertRowid, { type, label });
  res.json({ ok: true, entity: db.prepare('SELECT * FROM entities WHERE id = ?').get(info.lastInsertRowid) });
});

router.post('/reports/:id/entities', auth.requireAuth, auth.requireCsrf, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const entityId = parseInt(req.body && req.body.entityId, 10);
  if (!db.prepare('SELECT id FROM reports WHERE id = ?').get(id)) return res.status(404).json({ error: 'not_found' });
  if (!db.prepare('SELECT id FROM entities WHERE id = ?').get(entityId)) return res.status(404).json({ error: 'entity_not_found' });
  db.prepare(
    'INSERT OR IGNORE INTO report_entities (report_id, entity_id, admin_id, created_at) VALUES (?, ?, ?, ?)'
  ).run(id, entityId, req.admin.id, nowIso());
  audit.log(req.admin, 'report.linked', 'report', id, { entityId });
  res.json({ ok: true, entities: entityRows(id) });
});

router.delete('/reports/:id/entities/:entityId', auth.requireAuth, auth.requireCsrf, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const entityId = parseInt(req.params.entityId, 10);
  db.prepare('DELETE FROM report_entities WHERE report_id = ? AND entity_id = ?').run(id, entityId);
  audit.log(req.admin, 'report.unlinked', 'report', id, { entityId });
  res.json({ ok: true, entities: entityRows(id) });
});

// --------------------------------------------------------------------- Fotos
router.get('/photos/:photoId', auth.requireAuth, async (req, res) => {
  const photoId = parseInt(req.params.photoId, 10);
  const row = db.prepare('SELECT filename, mime FROM report_photos WHERE id = ?').get(photoId);
  if (!row) return res.status(404).end();
  try {
    const buf = await uploads.read(row.filename);
    res.set('Content-Type', row.mime);
    res.set('Cache-Control', 'no-store, private');
    res.set('Content-Disposition', 'inline');
    res.send(buf);
  } catch (err) {
    console.error('[photo] nicht lesbar:', err.message);
    res.status(500).end();
  }
});

// -------------------------------------------------------------------- Export
router.get('/export', auth.requireAuth, (req, res) => {
  const format = clean(req.query.format, 10) === 'csv' ? 'csv' : 'json';
  const rows = db.prepare(LIST_SQL + 'ORDER BY r.created_at DESC').all();

  const data = rows.map((r) => ({
    ref: r.public_ref,
    kind: r.kind,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    location: r.location_label || r.location_text || '',
    message: decryptSafe(r.message_enc, AAD.message, REDACTED),
    personDescription: decryptSafe(r.person_desc_enc, AAD.personDesc, REDACTED) || '',
    whenText: decryptSafe(r.when_text_enc, AAD.when, REDACTED) || '',
    // Klartext-Kontakt wird bewusst NICHT exportiert.
    contactPresent: r.contact_present ? 'ja' : 'nein',
    photos: r.photo_count,
    notes: r.note_count,
    messages: r.message_count,
    links: entityRows(r.id).map((e) => e.type + ':' + e.label).join(' | '),
  }));

  audit.log(req.admin, 'export', null, null, { format, count: data.length });
  const stamp = nowIso().slice(0, 19).replace(/[:T]/g, '-');

  if (format === 'json') {
    res.set('Content-Type', 'application/json; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="meldungen-' + stamp + '.json"');
    return res.send(JSON.stringify({ exportedAt: nowIso(), count: data.length, reports: data }, null, 2));
  }

  const cols = Object.keys(data[0] || {
    ref: '', kind: '', status: '', createdAt: '', updatedAt: '', location: '', message: '',
    personDescription: '', whenText: '', contactPresent: '', photos: '', notes: '', messages: '', links: '',
  });
  const lines = [cols.map(csvCell).join(';')];
  for (const row of data) lines.push(cols.map((c) => csvCell(row[c])).join(';'));
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="meldungen-' + stamp + '.csv"');
  res.send('﻿' + lines.join('\r\n'));
});

module.exports = router;
