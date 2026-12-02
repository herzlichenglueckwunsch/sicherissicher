'use strict';
/**
 * Web Push (VAPID, ohne Firebase).
 * Subscriptions liegen verschluesselt in der DB; indiziert wird nur ein
 * SHA-256-Hash des Endpoints, damit dort nichts Lesbares steht.
 */
const webpush = require('web-push');
const { db } = require('../lib/db');
const { config } = require('../lib/config');
const { encrypt, decryptSafe, sha256hex } = require('../lib/crypto');
const { nowIso } = require('../lib/util');

const AAD = 'push_subscriptions.subscription';
let configured = false;

function ensureConfigured() {
  if (configured) return config.vapid.enabled;
  if (!config.vapid.enabled) return false;
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);
  configured = true;
  return true;
}

function saveSubscription(adminId, subscription, userAgent = '') {
  if (!subscription || !subscription.endpoint) throw new Error('Ungueltige Subscription');
  const hash = sha256hex(subscription.endpoint);
  db.prepare(
    'INSERT INTO push_subscriptions (admin_id, endpoint_hash, subscription_enc, user_agent, created_at, fail_count) ' +
    'VALUES (?, ?, ?, ?, ?, 0) ' +
    'ON CONFLICT(endpoint_hash) DO UPDATE SET admin_id = excluded.admin_id, ' +
    'subscription_enc = excluded.subscription_enc, fail_count = 0'
  ).run(adminId, hash, encrypt(JSON.stringify(subscription), AAD), String(userAgent || '').slice(0, 200), nowIso());
  return hash;
}

function removeSubscription(endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint_hash = ?').run(sha256hex(endpoint));
}

function countForAdmin(adminId) {
  return db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE admin_id = ?').get(adminId).c;
}

function rowsFor(adminIds) {
  if (adminIds === 'all') return db.prepare('SELECT * FROM push_subscriptions').all();
  if (!adminIds || adminIds.length === 0) return [];
  const marks = adminIds.map(() => '?').join(',');
  return db.prepare('SELECT * FROM push_subscriptions WHERE admin_id IN (' + marks + ')').all(...adminIds);
}

/**
 * @param {number[]|'all'} adminIds
 * @param {object} payload  { title, body, tag, url, urgency }
 */
async function sendTo(adminIds, payload) {
  if (!ensureConfigured()) return { sent: 0, failed: 0, skipped: 'vapid_not_configured' };

  const rows = rowsFor(adminIds);
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;

  await Promise.all(rows.map(async (row) => {
    const raw = decryptSafe(row.subscription_enc, AAD);
    if (!raw) { failed++; return; }
    let sub;
    try { sub = JSON.parse(raw); } catch { failed++; return; }
    try {
      await webpush.sendNotification(sub, body, {
        TTL: payload.urgency === 'high' ? 3600 : 86400,
        urgency: payload.urgency === 'high' ? 'high' : 'normal',
      });
      sent++;
      db.prepare('UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE id = ?')
        .run(nowIso(), row.id);
    } catch (err) {
      failed++;
      const gone = err && (err.statusCode === 404 || err.statusCode === 410);
      if (gone) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
      } else {
        db.prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?').run(row.id);
      }
      console.error('[push] Zustellung fehlgeschlagen:', err.statusCode || err.message);
    }
  }));

  return { sent, failed };
}

module.exports = { saveSubscription, removeSubscription, sendTo, countForAdmin, ensureConfigured };
