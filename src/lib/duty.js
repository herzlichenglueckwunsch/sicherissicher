'use strict';
/**
 * "Wer ist gerade im Dienst?"
 *
 * Regel:
 *   manual_state = 'on'   -> im Dienst, egal was der Schichtplan sagt
 *   manual_state = 'off'  -> nicht im Dienst, egal was der Schichtplan sagt
 *   manual_state = NULL   -> im Dienst, wenn eine Schicht das Jetzt abdeckt
 * Deaktivierte Personen (active = 0) sind nie im Dienst.
 */
const { db } = require('./db');
const { decryptSafe } = require('./crypto');

const AAD_PHONE = 'persons.phone';

function personRows() {
  return db.prepare('SELECT * FROM persons ORDER BY name COLLATE NOCASE').all();
}

function currentShiftPersonIds(at = new Date()) {
  const iso = at.toISOString();
  const rows = db.prepare(
    'SELECT DISTINCT person_id FROM shifts WHERE starts_at <= ? AND ends_at >= ?'
  ).all(iso, iso);
  return new Set(rows.map((r) => r.person_id));
}

function isOnDuty(person, shiftIds) {
  if (!person.active) return false;
  if (person.manual_state === 'on') return true;
  if (person.manual_state === 'off') return false;
  return shiftIds.has(person.id);
}

/** Alle Personen mit berechnetem Dienststatus (ohne Klartext-Telefonnummer). */
function listPersonsWithDuty(at = new Date()) {
  const shiftIds = currentShiftPersonIds(at);
  return personRows().map((p) => ({
    id: p.id,
    name: p.name,
    phone_hint: p.phone_hint,
    has_phone: !!p.phone_enc,
    admin_id: p.admin_id,
    manual_state: p.manual_state,
    active: !!p.active,
    on_duty: isOnDuty(p, shiftIds),
  }));
}

/**
 * Empfaenger fuer einen Notfall-Alarm.
 * @returns {{persons: Array, adminIds: number[], usedFallback: boolean}}
 */
function alertTargets({ fallbackAll = true, at = new Date() } = {}) {
  const shiftIds = currentShiftPersonIds(at);
  const all = personRows().filter((p) => p.active);
  let targets = all.filter((p) => isOnDuty(p, shiftIds));
  let usedFallback = false;

  if (targets.length === 0 && fallbackAll) {
    targets = all.filter((p) => p.manual_state !== 'off');
    usedFallback = true;
  }

  const persons = targets.map((p) => ({
    id: p.id,
    name: p.name,
    admin_id: p.admin_id,
    phone: decryptSafe(p.phone_enc, AAD_PHONE),
  }));

  const adminIds = [...new Set(persons.map((p) => p.admin_id).filter(Boolean))];
  return { persons, adminIds, usedFallback };
}

module.exports = { listPersonsWithDuty, alertTargets, currentShiftPersonIds, isOnDuty, AAD_PHONE };
