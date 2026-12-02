'use strict';
/**
 * Audit-Log. Bewusst ohne IP, ohne User-Agent, ohne alles, was den Melder
 * identifizierbar machen koennte. Geloggt wird: welcher Admin, wann, was.
 */
const { db } = require('./db');
const { nowIso } = require('./util');

const insert = db.prepare(
  'INSERT INTO audit_log (admin_id, actor_label, action, target_type, target_id, meta_json, created_at) ' +
  'VALUES (@admin_id, @actor_label, @action, @target_type, @target_id, @meta_json, @created_at)'
);

/**
 * @param {object|null} actor  Admin-Row oder null fuer Systemaktionen
 * @param {string} action      z.B. 'report.status', 'settings.update'
 */
function log(actor, action, targetType = null, targetId = null, meta = null) {
  try {
    insert.run({
      admin_id: actor ? actor.id : null,
      actor_label: actor ? (actor.display_name || actor.username) : 'system',
      action,
      target_type: targetType,
      target_id: targetId === null || targetId === undefined ? null : String(targetId),
      meta_json: meta ? JSON.stringify(meta) : null,
      created_at: nowIso(),
    });
  } catch (err) {
    console.error('[audit] konnte nicht schreiben:', err.message);
  }
}

function list({ limit = 200, offset = 0 } = {}) {
  return db.prepare(
    'SELECT id, actor_label, action, target_type, target_id, meta_json, created_at ' +
    'FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?'
  ).all(Math.min(limit, 1000), offset);
}

module.exports = { log, list };
