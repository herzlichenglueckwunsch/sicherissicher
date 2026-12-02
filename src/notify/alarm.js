'use strict';
/**
 * Notfall-Alarm ueber zwei unabhaengige Kanaele, parallel:
 *   1. SMS via Twilio  - langsamer, aber zuverlaessig, kommt auch an, wenn
 *                        die PWA nie installiert oder Push blockiert wurde
 *   2. Web Push        - schnell, direkt auf den Sperrbildschirm der Admin-PWA
 *
 * Beide werden immer versucht. Faellt ein Kanal aus, traegt der andere.
 *
 * SMS hat zusaetzlich ein Tagesbudget (sms-budget.js): das schuetzt das
 * Twilio-Guthaben davor, durch wiederholtes Ausloesen des Notfall-Buttons an
 * einem Abend leergeraeumt zu werden. Push hat kein Budget - es kostet
 * nichts und soll niemals wegen eines Kostenlimits ausbleiben.
 */
const { config } = require('../lib/config');
const { getSetting } = require('../lib/db');
const duty = require('../lib/duty');
const sms = require('./sms');
const push = require('./push');
const audit = require('../lib/audit');
const smsBudget = require('../lib/sms-budget');

function smsBody({ publicRef, locationLabel, snippet, isTest }) {
  const head = (isTest ? '[TEST] ' : '') + (getSetting('emergency_sms_text') || 'AWARENESS-ALARM');
  const parts = [head];
  if (locationLabel) parts.push('Ort: ' + locationLabel);
  if (snippet) parts.push(snippet.slice(0, 90));
  parts.push('Ref ' + publicRef);
  if (config.publicBaseUrl) parts.push(config.publicBaseUrl + '/admin/');
  return parts.join(' | ').slice(0, 320);
}

/**
 * @param {object} p
 * @param {string} p.publicRef
 * @param {number} p.reportId
 * @param {string} [p.locationLabel]
 * @param {string} [p.snippet]   kurzer, bereits gekuerzter Klartextauszug
 * @param {boolean} [p.isTest]
 */
async function fire({ publicRef, reportId, locationLabel = '', snippet = '', isTest = false }) {
  const { persons, adminIds, usedFallback } = duty.alertTargets({
    fallbackAll: config.emergencyFallbackAll,
  });

  const body = smsBody({ publicRef, locationLabel, snippet, isTest });
  const pushPayload = {
    title: (isTest ? 'TEST-ALARM' : 'NOTFALL') + (locationLabel ? ' - ' + locationLabel : ''),
    body: snippet ? snippet.slice(0, 160) : 'Jemand braucht sofort Hilfe. Ref ' + publicRef,
    tag: 'emergency-' + reportId,
    url: '/admin/dashboard.html' + (isTest || !reportId ? '' : '#report-' + reportId),
    urgency: 'high',
    emergency: true,
    ref: publicRef,
  };

  // Push geht an die eingeteilten Admin-Konten; ist keins verknuepft, an alle,
  // damit ein Alarm nie ins Leere laeuft.
  const pushTargets = adminIds.length ? adminIds : 'all';

  // Nur Personen MIT Nummer verbrauchen ueberhaupt Budget - wer keine
  // hinterlegt hat, wuerde sowieso nie eine SMS bekommen.
  const withPhone = persons.filter((p) => p.phone);
  const noPhone = persons.length - withPhone.length;
  const reservation = smsBudget.reserve(withPhone.length);
  const smsTargets = withPhone.slice(0, reservation.allowed);
  const budgetSkipped = withPhone.length - smsTargets.length;

  const [smsRes, pushRes] = await Promise.all([
    smsTargets.length
      ? sms.sendToPersons(smsTargets, body).catch((e) => ({ sent: 0, failed: smsTargets.length, error: e.message }))
      : Promise.resolve({ sent: 0, failed: 0 }),
    push.sendTo(pushTargets, pushPayload).catch((e) => ({ sent: 0, failed: 0, error: e.message })),
  ]);

  const summary = {
    persons: persons.length,
    usedFallback,
    sms: {
      sent: smsRes.sent || 0,
      failed: smsRes.failed || 0,
      noPhone,
      configured: config.twilio.enabled,
      budgetLimit: reservation.limit,
      budgetUnlimited: reservation.unlimited,
      budgetSkipped,
    },
    push: { sent: pushRes.sent || 0, failed: pushRes.failed || 0, configured: config.vapid.enabled },
  };

  audit.log(null, isTest ? 'alarm.test' : 'alarm.fired', 'report', reportId, summary);
  console.log('[alarm] ' + (isTest ? 'TEST ' : '') + publicRef +
    ' -> SMS ' + summary.sms.sent + '/' + withPhone.length +
    (budgetSkipped ? ' (' + budgetSkipped + ' wegen Tageslimit NICHT versucht)' : '') +
    ', Push ' + summary.push.sent + (usedFallback ? ' (Fallback: niemand eingeteilt)' : ''));

  if (budgetSkipped > 0) {
    console.warn('[alarm] SMS-Tageslimit erreicht (' + reservation.limit + '/Tag) - ' +
      budgetSkipped + ' SMS wurden NICHT verschickt. Push ging trotzdem raus.');
    audit.log(null, 'alarm.sms_budget_exhausted', 'report', reportId,
      { budgetSkipped, limit: reservation.limit });
  }

  return summary;
}

module.exports = { fire };
