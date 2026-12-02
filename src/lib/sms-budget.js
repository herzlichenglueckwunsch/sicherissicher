'use strict';
/**
 * Taegliches SMS-Kostenlimit.
 *
 * Schuetzt das Twilio-Guthaben davor, dass jemand durch wiederholtes
 * Ausloesen des Notfall-Buttons an einem Abend das komplette Budget
 * verbrennt. Das ist die Ergaenzung zum Twilio-seitigen Riegel (kein
 * Auto-Recharge, festes Guthaben) - dieser hier greift schon WAEHREND des
 * Abends, damit fuer einen echten Notfall spaeter noch etwas uebrig ist.
 *
 * Zaehlt jeden VERSUCH, eine SMS zu verschicken - nicht nur erfolgreiche.
 * Das ist absichtlich konservativ (keine Abrechnung gegen die echte
 * Twilio-Rechnung, sondern ein Sicherheitsabstand).
 *
 * sms_daily_limit = 0  ->  kein Limit.
 * Der Zaehler setzt sich beim naechsten Kalendertag (UTC) automatisch
 * zurueck - es braucht dafuer keinen Cronjob, das passiert einfach beim
 * naechsten Lesezugriff.
 */
const { getSetting, setSetting } = require('./db');

const STATE_KEY = '_sms_usage';

function today() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function readState() {
  const v = getSetting(STATE_KEY);
  if (v && v.date === today() && Number.isFinite(v.count)) return v;
  return { date: today(), count: 0 };
}

/** Aktueller Stand: Limit, bereits verbraucht, wie viele noch gehen. */
function status() {
  const limit = Number(getSetting('sms_daily_limit')) || 0;
  const used = readState().count;
  const unlimited = limit <= 0;
  return {
    limit,
    used,
    remaining: unlimited ? Infinity : Math.max(0, limit - used),
    unlimited,
  };
}

/**
 * Reserviert bis zu `want` SMS-Sendungen aus dem Tagesbudget und gibt
 * zurueck, wie viele davon tatsaechlich erlaubt sind.
 * @param {number} want
 */
function reserve(want) {
  const s = status();
  const allowed = s.unlimited ? want : Math.min(want, s.remaining);
  if (allowed > 0) {
    const state = readState();
    state.count += allowed;
    setSetting(STATE_KEY, state);
  }
  return { allowed, limit: s.limit, usedBefore: s.used, unlimited: s.unlimited };
}

module.exports = { status, reserve };
