'use strict';
/**
 * SQLite-Anbindung + Schema. Eine Datei, WAL-Modus, synchron (better-sqlite3).
 * Alle sensiblen Spalten enden auf "_enc" und enthalten ausschliesslich
 * AES-256-GCM-Ciphertext (siehe lib/crypto.js).
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { config } = require('./config');

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Awareness-Team ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS persons (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  phone_enc    TEXT,
  phone_hint   TEXT,
  admin_id     INTEGER,
  manual_state TEXT,
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL
);

-- Admin-Konten --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin',
  active        INTEGER NOT NULL DEFAULT 1,
  must_change   INTEGER NOT NULL DEFAULT 0,
  person_id     INTEGER REFERENCES persons(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id     INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  csrf_secret  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_admin ON sessions(admin_id);

CREATE TABLE IF NOT EXISTS shifts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id  INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  label      TEXT NOT NULL DEFAULT '',
  starts_at  TEXT NOT NULL,
  ends_at    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shifts_window ON shifts(starts_at, ends_at);

-- Oeffentliche Ortsauswahl --------------------------------------------------
CREATE TABLE IF NOT EXISTS locations (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  label  TEXT NOT NULL,
  sort   INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Meldungen -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reports (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref       TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL DEFAULT 'report',
  status           TEXT NOT NULL DEFAULT 'new',
  location_id      INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  location_text    TEXT,
  message_enc      TEXT,
  person_desc_enc  TEXT,
  when_text_enc    TEXT,
  contact_enc      TEXT,
  contact_present  INTEGER NOT NULL DEFAULT 0,
  alias_id         TEXT UNIQUE,
  has_unread_reply INTEGER NOT NULL DEFAULT 0,
  read_at          TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status  ON reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_kind    ON reports(kind);

CREATE TABLE IF NOT EXISTS report_photos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  filename   TEXT NOT NULL,
  mime       TEXT NOT NULL DEFAULT 'image/webp',
  width      INTEGER,
  height     INTEGER,
  bytes      INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_report ON report_photos(report_id);

-- Nachrichten-Thread (E-Mail-Relay) -----------------------------------------
CREATE TABLE IF NOT EXISTS report_messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id    INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  direction    TEXT NOT NULL,
  admin_id     INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  body_enc     TEXT NOT NULL,
  email_msg_id TEXT,
  delivery     TEXT NOT NULL DEFAULT 'pending',
  error_text   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msgs_report ON report_messages(report_id, created_at);

-- Interne Notizen (nie fuer Melder sichtbar) --------------------------------
CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  admin_id   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  body_enc   TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_report ON notes(report_id, created_at);

-- Manuelle Verknuepfung ueber Events hinweg ---------------------------------
CREATE TABLE IF NOT EXISTS entities (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,
  label      TEXT NOT NULL,
  notes_enc  TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(type, label)
);

CREATE TABLE IF NOT EXISTS report_entities (
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  entity_id  INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  admin_id   INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (report_id, entity_id)
);

-- Web-Push -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id         INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  endpoint_hash    TEXT NOT NULL UNIQUE,
  subscription_enc TEXT NOT NULL,
  user_agent       TEXT,
  created_at       TEXT NOT NULL,
  last_ok_at       TEXT,
  fail_count       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_admin ON push_subscriptions(admin_id);

-- Einstellungen / Feature-Flags ----------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Audit-Log --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id    INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  actor_label TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  meta_json   TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
`;

db.exec(SCHEMA);

// Unique-Index auf die Message-ID getrennt anlegen (partieller Index).
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_msgs_emailid ON report_messages(email_msg_id) ' +
  'WHERE email_msg_id IS NOT NULL'
);

// --- Standard-Einstellungen --------------------------------------------------
const DEFAULT_SETTINGS = {
  // Feature-Flags oeffentliche Seite (Aenderung wirkt sofort)
  feature_photo_upload: true,
  feature_location_select: true,
  feature_location_freetext: true,
  feature_person_description: true,
  feature_when_field: true,
  feature_contact_field: true,
  feature_emergency_button: true,
  // Texte oeffentliche Seite
  public_title: 'Awareness melden',
  public_intro: 'Hier kannst du melden, wenn dir etwas passiert ist oder du etwas beobachtet hast. Wir sehen nicht, wer du bist.',
  public_emergency_label: 'Ich brauche JETZT Hilfe',
  public_emergency_hint: 'Loest sofort einen Alarm beim Awareness-Team aus. Bitte nur bei akuten Situationen.',
  public_thanks: 'Danke. Deine Meldung ist angekommen.',
  public_footer_note: 'Keine IP-Adressen, kein Tracking, keine Cookies auf dieser Seite.',
  // Betrieb
  retention_days: 90,
  emergency_sms_text: 'AWARENESS-ALARM',
  max_photos_per_report: 3,
  // Kostenschutz: max. SMS-Sendeversuche pro Kalendertag (UTC), unabhaengig
  // davon, wie oft der Notfall-Button gedrueckt wurde. 0 = kein Limit.
  // 60 * ~0,09EUR ~= 5,40EUR worst case pro Tag - siehe src/lib/sms-budget.js.
  sms_daily_limit: 60,
};

const getSettingStmt = db.prepare('SELECT value_json FROM settings WHERE key = ?');
const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ' +
  'ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at'
);

function getSetting(key) {
  const row = getSettingStmt.get(key);
  if (!row) return DEFAULT_SETTINGS[key];
  try { return JSON.parse(row.value_json); } catch { return DEFAULT_SETTINGS[key]; }
}

function setSetting(key, value) {
  setSettingStmt.run(key, JSON.stringify(value), new Date().toISOString());
}

function getAllSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of db.prepare('SELECT key, value_json FROM settings').all()) {
    if (!(row.key in DEFAULT_SETTINGS)) continue;
    try { out[row.key] = JSON.parse(row.value_json); } catch { /* Default behalten */ }
  }
  return out;
}

/** Erstbefuellung: Default-Orte, falls noch gar keine da sind. */
function seedIfEmpty() {
  const n = db.prepare('SELECT COUNT(*) AS c FROM locations').get().c;
  if (n === 0) {
    const ins = db.prepare('INSERT INTO locations (label, sort, active) VALUES (?, ?, 1)');
    [
      'Dancefloor', 'Bar', 'Raucherbereich / Draussen', 'Toiletten',
      'Eingang / Garderobe', 'Chill-Out', 'Woanders / weiss nicht',
    ].forEach((label, i) => ins.run(label, i * 10));
  }
  if (!db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('version')) {
    db.prepare('INSERT INTO schema_meta (key, value) VALUES (?, ?)').run('version', '1');
  }
}
seedIfEmpty();

module.exports = { db, getSetting, setSetting, getAllSettings, DEFAULT_SETTINGS };
