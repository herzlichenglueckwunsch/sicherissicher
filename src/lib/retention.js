'use strict';
/**
 * Automatische Loeschfrist (DSGVO).
 *
 * Laeuft stuendlich. Loescht Meldungen, die aelter als "retention_days" sind,
 * samt Fotos, Notizen, Thread und Verknuepfungen. retention_days = 0 schaltet
 * das Loeschen ab (dann muss jemand von Hand aufraeumen).
 */
const { db, getSetting } = require('./db');
const uploads = require('./uploads');
const audit = require('./audit');
const auth = require('./auth');

const EVERY_MS = 60 * 60 * 1000;
const AUDIT_KEEP_DAYS = 730;
let timer = null;

async function runOnce() {
  const days = parseInt(getSetting('retention_days'), 10);
  let deleted = 0;

  if (Number.isFinite(days) && days > 0) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const old = db.prepare('SELECT id, public_ref FROM reports WHERE created_at < ?').all(cutoff);
    for (const r of old) {
      const photos = db.prepare('SELECT filename FROM report_photos WHERE report_id = ?').all(r.id);
      db.prepare('DELETE FROM reports WHERE id = ?').run(r.id);
      for (const p of photos) await uploads.remove(p.filename);
      deleted++;
    }
    if (deleted) {
      audit.log(null, 'retention.purge', null, null, { deleted, olderThanDays: days });
      console.log('[retention] ' + deleted + ' Meldung(en) aelter als ' + days + ' Tagen geloescht');
    }
  }

  // Verwaiste Dateien aufraeumen (z.B. nach abgebrochenen Uploads)
  try {
    const fs = require('fs');
    const path = require('path');
    const { config } = require('./config');
    const known = new Set(db.prepare('SELECT filename FROM report_photos').all().map((r) => r.filename));
    const files = await fs.promises.readdir(config.uploadDir).catch(() => []);
    const dayAgo = Date.now() - 86400000;
    for (const f of files) {
      if (known.has(f) || !f.endsWith('.bin')) continue;
      const st = await fs.promises.stat(path.join(config.uploadDir, f)).catch(() => null);
      if (st && st.mtimeMs < dayAgo) await uploads.remove(f);
    }
  } catch (err) {
    console.error('[retention] Dateiaufraeumen fehlgeschlagen:', err.message);
  }

  auth.purgeExpiredSessions();
  db.prepare('DELETE FROM audit_log WHERE created_at < ?')
    .run(new Date(Date.now() - AUDIT_KEEP_DAYS * 86400000).toISOString());

  return { deleted };
}

function start() {
  runOnce().catch((e) => console.error('[retention]', e.message));
  timer = setInterval(() => { runOnce().catch((e) => console.error('[retention]', e.message)); }, EVERY_MS);
  if (timer.unref) timer.unref();
}

function stop() { if (timer) clearInterval(timer); }

module.exports = { start, stop, runOnce };
