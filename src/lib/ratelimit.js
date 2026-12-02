'use strict';
/**
 * Rate-Limiting ohne IP-Speicherung.
 *
 * Idee: Die IP wird nie gespeichert und nie geloggt. Statt dessen wird pro
 * Anfrage ein fluechtiger Bucket-Schluessel berechnet:
 *     bucket = HMAC(rotierendes_Zufalls-Salt, ip)
 * Das Salt liegt ausschliesslich im RAM und wird regelmaessig neu gewuerfelt.
 * Nach der Rotation ist aus keinem Bucket-Schluessel mehr eine IP ableitbar -
 * auch nicht mit dem Server-Key, weil das alte Salt weg ist.
 *
 * Nebeneffekt: bei der Rotation werden alle Zaehler zurueckgesetzt. Das ist
 * gewollt - im Zweifel lieber eine Meldung zu viel durchlassen als eine echte
 * Meldung blockieren.
 */
const crypto = require('crypto');

const SALT_ROTATE_MS = 30 * 60 * 1000; // 30 Minuten

let salt = crypto.randomBytes(32);
let buckets = new Map();

const rotateTimer = setInterval(() => {
  salt = crypto.randomBytes(32);
  buckets = new Map();
}, SALT_ROTATE_MS);
if (rotateTimer.unref) rotateTimer.unref();

/** Der Client-Identifier fuer diese Anfrage - fluechtig, nicht rueckrechenbar. */
function clientBucket(req) {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  return crypto.createHmac('sha256', salt).update(String(ip)).digest('base64');
}

/**
 * @returns {{ok: boolean, retryAfterSec: number, remaining: number}}
 */
function hit(scope, key, { max, windowMs }) {
  const now = Date.now();
  const id = scope + '|' + key;
  let entry = buckets.get(id);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(id, entry);
  }
  entry.count += 1;
  const ok = entry.count <= max;
  return {
    ok,
    remaining: Math.max(0, max - entry.count),
    retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
  };
}

/** Express-Middleware-Fabrik. */
function limiter(scope, opts, keyFn = clientBucket) {
  return function rateLimitMiddleware(req, res, next) {
    const r = hit(scope, keyFn(req), opts);
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfterSec));
    return res.status(429).json({
      error: 'rate_limited',
      retryAfterSec: r.retryAfterSec,
      message: 'Zu viele Anfragen in kurzer Zeit. Bitte kurz warten.',
    });
  };
}

/** Nach erfolgreichem Login den Fehlversuchs-Zaehler leeren. */
function reset(scope, key) {
  buckets.delete(scope + '|' + key);
}

module.exports = { limiter, hit, reset, clientBucket };
