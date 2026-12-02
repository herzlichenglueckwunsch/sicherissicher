'use strict';
/**
 * SMS-Versand ueber die Twilio-REST-API - bewusst per fetch statt SDK, damit
 * keine weitere grosse Abhaengigkeit mitlaeuft.
 */
const { config } = require('../lib/config');

// Basis-URL konfigurierbar, damit der Selbsttest gegen einen lokalen
// Mock-Server laufen kann. Im Betrieb bleibt es bei Twilio.
const API = () => config.twilio.apiBase + '/2010-04-01/Accounts';

async function sendOne(to, body) {
  if (!config.twilio.enabled) return { ok: false, error: 'twilio_not_configured' };

  const params = new URLSearchParams();
  params.set('To', to);
  params.set('Body', body);
  if (config.twilio.messagingServiceSid) params.set('MessagingServiceSid', config.twilio.messagingServiceSid);
  else params.set('From', config.twilio.from);

  const auth = Buffer.from(config.twilio.sid + ':' + config.twilio.token).toString('base64');

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12000);
  try {
    const res = await fetch(API() + '/' + config.twilio.sid + '/Messages.json', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + auth,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: ac.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.message || ('HTTP ' + res.status) };
    return { ok: true, sid: data.sid };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {Array<{name:string, phone:string|null}>} persons
 * @returns {{sent:number, failed:number, details:Array}}
 */
async function sendToPersons(persons, body) {
  const withPhone = persons.filter((p) => p.phone);
  const results = await Promise.all(withPhone.map(async (p) => {
    const r = await sendOne(p.phone, body);
    if (!r.ok) console.error('[sms] an ' + p.name + ' fehlgeschlagen:', r.error);
    // Achtung: die Nummer selbst wird bewusst nicht geloggt.
    return { person: p.name, ok: r.ok, error: r.error || null };
  }));
  return {
    sent: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    noPhone: persons.length - withPhone.length,
    details: results,
  };
}

/**
 * Prueft die Twilio-Zugangsdaten, OHNE eine SMS zu verschicken.
 * Ein GET auf die Account-Ressource kostet nichts und sagt trotzdem, ob
 * SID und Token stimmen.
 */
async function verify() {
  if (!config.twilio.enabled) return { ok: false, error: 'twilio_not_configured' };
  const auth = Buffer.from(config.twilio.sid + ':' + config.twilio.token).toString('base64');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 12000);
  try {
    const res = await fetch(API() + '/' + config.twilio.sid + '.json', {
      headers: { Authorization: 'Basic ' + auth },
      signal: ac.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) return { ok: false, error: 'Zugangsdaten abgelehnt (SID oder Auth-Token falsch)' };
    if (!res.ok) return { ok: false, error: data.message || ('HTTP ' + res.status) };
    return {
      ok: true,
      account: data.friendly_name || data.sid,
      status: data.status,
      hinweis: data.type === 'Trial'
        ? 'Trial-Account: SMS gehen NUR an in Twilio verifizierte Nummern.'
        : undefined,
    };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'timeout' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { sendOne, sendToPersons, verify };
