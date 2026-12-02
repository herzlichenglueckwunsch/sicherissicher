'use strict';
/**
 * Team- und Schichtverwaltung + Alarm-Test.
 * Telefonnummern werden verschluesselt gespeichert; die API gibt nur einen
 * Hinweis auf die letzten Stellen zurueck ("...4711"), nie die volle Nummer.
 */
const express = require('express');
const { db } = require('../lib/db');
const { config } = require('../lib/config');
const { encrypt } = require('../lib/crypto');
const { nowIso, clean, normalizePhone, publicRef } = require('../lib/util');
const auth = require('../lib/auth');
const audit = require('../lib/audit');
const duty = require('../lib/duty');
const alarm = require('../notify/alarm');

const router = express.Router();
const json = express.json({ limit: '64kb' });

router.use(auth.requireAuth);

function phoneHint(e164) {
  return e164 ? '...' + e164.slice(-4) : null;
}

function isoOrNull(v) {
  const s = clean(v, 40);
  if (!s) return null;
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

// ------------------------------------------------------------------ Personen
router.get('/persons', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    persons: duty.listPersonsWithDuty(),
    channels: { sms: config.twilio.enabled, push: config.vapid.enabled },
  });
});

router.post('/persons', auth.requireCsrf, json, (req, res) => {
  const name = clean(req.body && req.body.name, 80);
  const phoneRaw = clean(req.body && req.body.phone, 40);
  const adminId = parseInt(req.body && req.body.adminId, 10);
  if (!name) return res.status(400).json({ error: 'empty_name', message: 'Name fehlt.' });

  let phone = null;
  if (phoneRaw) {
    phone = normalizePhone(phoneRaw);
    if (!phone) return res.status(400).json({ error: 'bad_phone', message: 'Nummer bitte international angeben, z.B. +49170...' });
  }

  const info = db.prepare(
    'INSERT INTO persons (name, phone_enc, phone_hint, admin_id, manual_state, active, created_at) ' +
    'VALUES (?, ?, ?, ?, NULL, 1, ?)'
  ).run(name, phone ? encrypt(phone, duty.AAD_PHONE) : null, phoneHint(phone),
    Number.isFinite(adminId) ? adminId : null, nowIso());

  audit.log(req.admin, 'person.created', 'person', info.lastInsertRowid, { name });
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.patch('/persons/:id', auth.requireCsrf, json, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const person = db.prepare('SELECT * FROM persons WHERE id = ?').get(id);
  if (!person) return res.status(404).json({ error: 'not_found' });

  const b = req.body || {};
  const sets = [];
  const params = [];
  const meta = {};

  if (b.name !== undefined) {
    const name = clean(b.name, 80);
    if (!name) return res.status(400).json({ error: 'empty_name' });
    sets.push('name = ?'); params.push(name); meta.name = name;
  }
  if (b.phone !== undefined) {
    const raw = clean(b.phone, 40);
    if (!raw) {
      sets.push('phone_enc = NULL', 'phone_hint = NULL'); meta.phone = 'entfernt';
    } else {
      const phone = normalizePhone(raw);
      if (!phone) return res.status(400).json({ error: 'bad_phone', message: 'Nummer bitte international angeben, z.B. +49170...' });
      sets.push('phone_enc = ?', 'phone_hint = ?'); params.push(encrypt(phone, duty.AAD_PHONE), phoneHint(phone));
      meta.phone = 'geaendert';
    }
  }
  if (b.adminId !== undefined) {
    const adminId = parseInt(b.adminId, 10);
    sets.push('admin_id = ?'); params.push(Number.isFinite(adminId) ? adminId : null);
    meta.adminId = Number.isFinite(adminId) ? adminId : null;
  }
  if (b.manualState !== undefined) {
    const v = clean(b.manualState, 10);
    const state = ['on', 'off'].includes(v) ? v : null;
    sets.push('manual_state = ?'); params.push(state); meta.manualState = state;
  }
  if (b.active !== undefined) {
    sets.push('active = ?'); params.push(b.active ? 1 : 0); meta.active = !!b.active;
  }
  if (!sets.length) return res.json({ ok: true, unchanged: true });

  params.push(id);
  db.prepare('UPDATE persons SET ' + sets.join(', ') + ' WHERE id = ?').run(...params);
  audit.log(req.admin, 'person.updated', 'person', id, meta);
  res.json({ ok: true, persons: duty.listPersonsWithDuty() });
});

router.delete('/persons/:id', auth.requireCsrf, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const info = db.prepare('DELETE FROM persons WHERE id = ?').run(id);
  if (!info.changes) return res.status(404).json({ error: 'not_found' });
  audit.log(req.admin, 'person.deleted', 'person', id);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ Schichten
router.get('/shifts', (req, res) => {
  const from = isoOrNull(req.query.from) || new Date(Date.now() - 12 * 3600e3).toISOString();
  const to = isoOrNull(req.query.to) || new Date(Date.now() + 14 * 24 * 3600e3).toISOString();
  const rows = db.prepare(
    'SELECT s.*, p.name AS person_name FROM shifts s JOIN persons p ON p.id = s.person_id ' +
    'WHERE s.ends_at >= ? AND s.starts_at <= ? ORDER BY s.starts_at, p.name COLLATE NOCASE'
  ).all(from, to);
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, shifts: rows, from, to });
});

router.post('/shifts', auth.requireCsrf, json, (req, res) => {
  const b = req.body || {};
  const personIds = Array.isArray(b.personIds)
    ? b.personIds.map((v) => parseInt(v, 10)).filter(Number.isFinite)
    : [parseInt(b.personId, 10)].filter(Number.isFinite);
  const startsAt = isoOrNull(b.startsAt);
  const endsAt = isoOrNull(b.endsAt);
  const label = clean(b.label, 80);

  if (!personIds.length) return res.status(400).json({ error: 'no_person' });
  if (!startsAt || !endsAt) return res.status(400).json({ error: 'bad_time', message: 'Start- und Endzeit fehlen oder sind ungueltig.' });
  if (new Date(endsAt) <= new Date(startsAt)) return res.status(400).json({ error: 'bad_time', message: 'Ende muss nach dem Start liegen.' });

  const ins = db.prepare('INSERT INTO shifts (person_id, label, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?)');
  const created = db.transaction(() => personIds.map((pid) => ins.run(pid, label, startsAt, endsAt, nowIso()).lastInsertRowid))();
  audit.log(req.admin, 'shift.created', 'shift', created.join(','), { personIds, startsAt, endsAt, label });
  res.json({ ok: true, ids: created });
});

router.delete('/shifts/:id', auth.requireCsrf, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const info = db.prepare('DELETE FROM shifts WHERE id = ?').run(id);
  if (!info.changes) return res.status(404).json({ error: 'not_found' });
  audit.log(req.admin, 'shift.deleted', 'shift', id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Alarm-Test
router.post('/alarm-test', auth.requireCsrf, json, async (req, res) => {
  const ref = publicRef();
  const summary = await alarm.fire({
    publicRef: ref,
    reportId: 0,
    locationLabel: 'TESTLAUF',
    snippet: 'Test durch ' + (req.admin.display_name || req.admin.username) + '. Keine echte Notlage.',
    isTest: true,
  });
  res.json({ ok: true, ref, summary });
});

module.exports = router;
