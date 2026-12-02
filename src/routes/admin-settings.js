'use strict';
/**
 * Einstellungen, Feature-Flags, Orte, Admin-Konten, Push-Abos, Audit, QR-Code.
 */
const express = require('express');
const QRCode = require('qrcode');
const { db, getAllSettings, setSetting, DEFAULT_SETTINGS } = require('../lib/db');
const { config } = require('../lib/config');
const { nowIso, clean } = require('../lib/util');
const auth = require('../lib/auth');
const audit = require('../lib/audit');
const push = require('../notify/push');
const mailer = require('../notify/mailer');
const sms = require('../notify/sms');
const imap = require('../notify/imap');
const smsBudget = require('../lib/sms-budget');

const router = express.Router();
const json = express.json({ limit: '64kb' });

router.use(auth.requireAuth);

const BOOL_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => typeof DEFAULT_SETTINGS[k] === 'boolean');
const TEXT_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => typeof DEFAULT_SETTINGS[k] === 'string');
const NUM_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => typeof DEFAULT_SETTINGS[k] === 'number');

// ------------------------------------------------------------- Einstellungen
router.get('/settings', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, settings: getAllSettings(), defaults: DEFAULT_SETTINGS });
});

router.post('/settings', auth.requireCsrf, json, (req, res) => {
  const incoming = req.body && typeof req.body === 'object' ? req.body : {};
  const changed = {};

  for (const [key, raw] of Object.entries(incoming)) {
    if (BOOL_KEYS.includes(key)) { setSetting(key, !!raw); changed[key] = !!raw; continue; }
    if (TEXT_KEYS.includes(key)) { const v = clean(raw, 1200); setSetting(key, v); changed[key] = v; continue; }
    if (NUM_KEYS.includes(key)) {
      let v = parseInt(raw, 10);
      if (!Number.isFinite(v) || v < 0) v = DEFAULT_SETTINGS[key];
      if (key === 'retention_days') v = Math.min(v, 3650);
      if (key === 'max_photos_per_report') v = Math.min(Math.max(v, 0), 6);
      setSetting(key, v); changed[key] = v;
    }
  }

  if (Object.keys(changed).length) audit.log(req.admin, 'settings.update', null, null, changed);
  res.json({ ok: true, settings: getAllSettings(), changed });
});

// -------------------------------------------------------------------- Orte
router.get('/locations', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, locations: db.prepare('SELECT * FROM locations ORDER BY sort, id').all() });
});

router.post('/locations', auth.requireCsrf, json, (req, res) => {
  const label = clean(req.body && req.body.label, 80);
  if (!label) return res.status(400).json({ error: 'empty' });
  const maxSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM locations').get().m;
  const info = db.prepare('INSERT INTO locations (label, sort, active) VALUES (?, ?, 1)').run(label, maxSort + 10);
  audit.log(req.admin, 'location.created', 'location', info.lastInsertRowid, { label });
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/locations/:id', auth.requireCsrf, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const b = req.body || {};
  const sets = [];
  const params = [];
  if (b.label !== undefined) { const l = clean(b.label, 80); if (!l) return res.status(400).json({ error: 'empty' }); sets.push('label = ?'); params.push(l); }
  if (b.active !== undefined) { sets.push('active = ?'); params.push(b.active ? 1 : 0); }
  if (b.sort !== undefined) { const s = parseInt(b.sort, 10); if (Number.isFinite(s)) { sets.push('sort = ?'); params.push(s); } }
  if (!sets.length) return res.json({ ok: true, unchanged: true });
  params.push(id);
  const info = db.prepare('UPDATE locations SET ' + sets.join(', ') + ' WHERE id = ?').run(...params);
  if (!info.changes) return res.status(404).json({ error: 'not_found' });
  audit.log(req.admin, 'location.updated', 'location', id, b);
  res.json({ ok: true });
});

router.delete('/locations/:id', auth.requireCsrf, (req, res) => {
  const id = parseInt(req.params.id, 10);
  // Nicht wirklich loeschen, solange Meldungen daran haengen - sonst geht der
  // Ortsbezug alter Meldungen verloren.
  const used = db.prepare('SELECT COUNT(*) AS c FROM reports WHERE location_id = ?').get(id).c;
  if (used > 0) {
    db.prepare('UPDATE locations SET active = 0 WHERE id = ?').run(id);
    audit.log(req.admin, 'location.deactivated', 'location', id, { reason: 'in_use', reports: used });
    return res.json({ ok: true, deactivated: true, reports: used });
  }
  db.prepare('DELETE FROM locations WHERE id = ?').run(id);
  audit.log(req.admin, 'location.deleted', 'location', id);
  res.json({ ok: true });
});

// ------------------------------------------------------------ Admin-Konten
router.get('/admins', (req, res) => {
  const rows = db.prepare(
    'SELECT a.id, a.username, a.display_name, a.role, a.active, a.created_at, a.last_login_at, a.person_id, ' +
    '(SELECT COUNT(*) FROM push_subscriptions ps WHERE ps.admin_id = a.id) AS push_devices ' +
    'FROM admins a ORDER BY a.username COLLATE NOCASE'
  ).all();
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, admins: rows, isOwner: req.admin.role === 'owner' });
});

router.post('/admins', auth.requireCsrf, auth.requireOwner, json, (req, res) => {
  const b = req.body || {};
  try {
    const created = auth.createAdmin({
      username: clean(b.username, 40),
      password: String(b.password || ''),
      displayName: clean(b.displayName, 80),
      role: b.role === 'owner' ? 'owner' : 'admin',
      mustChange: 1,
    });
    audit.log(req.admin, 'admin.created', 'admin', created.id, { username: created.username, role: created.role });
    res.json({ ok: true, id: created.id });
  } catch (err) {
    res.status(400).json({ error: 'invalid', message: err.message });
  }
});

router.patch('/admins/:id', auth.requireCsrf, auth.requireOwner, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const target = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};

  if (b.active !== undefined) {
    const owners = db.prepare("SELECT COUNT(*) AS c FROM admins WHERE role = 'owner' AND active = 1").get().c;
    if (!b.active && target.role === 'owner' && owners <= 1) {
      return res.status(400).json({ error: 'last_owner', message: 'Das letzte aktive Owner-Konto kann nicht deaktiviert werden.' });
    }
    db.prepare('UPDATE admins SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id);
    if (!b.active) db.prepare('DELETE FROM sessions WHERE admin_id = ?').run(id);
  }
  if (b.displayName !== undefined) {
    db.prepare('UPDATE admins SET display_name = ? WHERE id = ?').run(clean(b.displayName, 80), id);
  }
  if (b.personId !== undefined) {
    const pid = parseInt(b.personId, 10);
    db.prepare('UPDATE admins SET person_id = ? WHERE id = ?').run(Number.isFinite(pid) ? pid : null, id);
  }
  if (b.newPassword) {
    try { auth.setPassword(id, String(b.newPassword), { logoutEverywhere: true, actor: req.admin }); }
    catch (err) { return res.status(400).json({ error: 'weak', message: err.message }); }
  }
  audit.log(req.admin, 'admin.updated', 'admin', id, { fields: Object.keys(b) });
  res.json({ ok: true });
});

// ------------------------------------------------------------------- Push
router.post('/push/subscribe', auth.requireCsrf, json, (req, res) => {
  try {
    push.saveSubscription(req.admin.id, req.body && req.body.subscription, req.get('user-agent') || '');
    audit.log(req.admin, 'push.subscribed', 'admin', req.admin.id);
    res.json({ ok: true, devices: push.countForAdmin(req.admin.id) });
  } catch (err) {
    res.status(400).json({ error: 'invalid', message: err.message });
  }
});

router.post('/push/unsubscribe', auth.requireCsrf, json, (req, res) => {
  const endpoint = (req.body && req.body.endpoint) || '';
  if (endpoint) push.removeSubscription(endpoint);
  audit.log(req.admin, 'push.unsubscribed', 'admin', req.admin.id);
  res.json({ ok: true, devices: push.countForAdmin(req.admin.id) });
});

router.post('/push/test', auth.requireCsrf, json, async (req, res) => {
  const result = await push.sendTo([req.admin.id], {
    title: 'Testbenachrichtigung',
    body: 'Wenn du das siehst, funktioniert Push auf diesem Geraet.',
    tag: 'push-test',
    url: '/admin/dashboard.html',
  });
  res.json({ ok: true, ...result, devices: push.countForAdmin(req.admin.id) });
});

// ------------------------------------------------------------------- Audit
router.get('/audit', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, entries: audit.list({ limit, offset }) });
});

// ------------------------------------------------------------------ QR-Code
router.get('/qr', async (req, res) => {
  const target = config.publicBaseUrl + '/';
  const format = clean(req.query.format, 10) === 'png' ? 'png' : 'svg';
  const opts = { errorCorrectionLevel: 'M', margin: 2, width: 1024, color: { dark: '#000000', light: '#FFFFFF' } };
  try {
    if (format === 'png') {
      const buf = await QRCode.toBuffer(target, { ...opts, type: 'png' });
      res.set('Content-Type', 'image/png');
      res.set('Content-Disposition', 'attachment; filename="meldeseite-qr.png"');
      return res.send(buf);
    }
    const svg = await QRCode.toString(target, { ...opts, type: 'svg' });
    res.set('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: 'qr_failed', message: err.message });
  }
});

// -------------------------------------------------------- Systemstatus/Check
router.get('/status', (req, res) => {
  const counts = db.prepare(
    'SELECT (SELECT COUNT(*) FROM reports) AS reports, (SELECT COUNT(*) FROM persons WHERE active = 1) AS persons, ' +
    '(SELECT COUNT(*) FROM push_subscriptions) AS pushDevices, (SELECT COUNT(*) FROM admins WHERE active = 1) AS admins'
  ).get();
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    version: require('../../package.json').version,
    publicUrl: config.publicBaseUrl + '/',
    channels: {
      push: config.vapid.enabled,
      sms: config.twilio.enabled,
      emailOut: config.smtp.enabled,
      emailIn: config.imap.enabled,
    },
    relayDomain: config.relay.domain,
    retentionDays: getAllSettings().retention_days,
    smsBudget: smsBudget.status(),
    counts,
    serverTime: nowIso(),
  });
});

router.post('/check/smtp', auth.requireCsrf, async (req, res) => {
  const result = await mailer.verify();
  if (result.ok && config.relay.domain && config.smtp.host &&
      !config.smtp.host.includes(config.relay.domain.split('.').slice(-2).join('.'))) {
    result.hinweis = 'SMTP-Server und RELAY_DOMAIN gehoeren zu verschiedenen Domains. ' +
      'Das ist erlaubt, aber der Server muss dann Mails im Namen von ' + config.relay.domain +
      ' verschicken duerfen (SPF/DKIM), sonst landen die Antworten im Spam.';
  }
  audit.log(req.admin, 'check.smtp', null, null, { ok: result.ok });
  res.json({ ok: true, result });
});

router.post('/check/imap', auth.requireCsrf, async (req, res) => {
  const result = await imap.verifyConnection();
  audit.log(req.admin, 'check.imap', null, null, { ok: result.ok });
  res.json({ ok: true, result });
});

// Jetzt sofort abrufen statt bis zum naechsten Poll zu warten.
router.post('/check/imap-fetch', auth.requireCsrf, async (req, res) => {
  if (!config.imap.enabled) return res.json({ ok: true, result: { ok: false, error: 'imap_not_configured' } });
  const result = await imap.pollOnce();
  audit.log(req.admin, 'imap.manual_fetch', null, null, result);
  res.json({ ok: true, result });
});

router.post('/check/twilio', auth.requireCsrf, async (req, res) => {
  const result = await sms.verify();
  if (result.ok && !config.twilio.messagingServiceSid && !/^\+[1-9]\d{6,14}$/.test(config.twilio.from)) {
    result.hinweis = (result.hinweis ? result.hinweis + ' ' : '') +
      'TWILIO_FROM_NUMBER sieht nicht wie eine internationale Nummer aus (+49...).';
  }
  audit.log(req.admin, 'check.twilio', null, null, { ok: result.ok });
  res.json({ ok: true, result });
});

module.exports = router;
