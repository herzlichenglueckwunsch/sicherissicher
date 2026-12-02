'use strict';
/**
 * Sessions, Login, CSRF.
 *
 * Bewusst ohne express-session: der Token liegt nur als SHA-256-Hash in der DB,
 * das Cookie hat Path=/admin und wird daher auf der oeffentlichen Meldeseite
 * gar nicht erst mitgeschickt. Auf der oeffentlichen Seite gibt es keinerlei
 * Cookies.
 */
const { db } = require('./db');
const { config } = require('./config');
const { randomToken, sha256hex, hashPassword, verifyPassword, hmac, timingSafeEqualStr } = require('./crypto');
const { nowIso, isoPlus } = require('./util');
const audit = require('./audit');

const COOKIE_NAME = 'sis_admin';
const COOKIE_PATH = '/admin';

const q = {
  adminByName: db.prepare('SELECT * FROM admins WHERE username = ? COLLATE NOCASE'),
  adminById: db.prepare('SELECT * FROM admins WHERE id = ?'),
  insertSession: db.prepare(
    'INSERT INTO sessions (admin_id, token_hash, csrf_secret, created_at, last_seen_at, expires_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ),
  sessionByHash: db.prepare('SELECT * FROM sessions WHERE token_hash = ?'),
  touchSession: db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
  deleteSessionsOfAdmin: db.prepare('DELETE FROM sessions WHERE admin_id = ?'),
  purgeExpired: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
  markLogin: db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?'),
};

function cookieOptions(maxAgeMs) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: maxAgeMs,
  };
}

function createSession(res, admin) {
  const token = randomToken(32);
  const csrfSecret = randomToken(32);
  const maxMs = config.sessionMaxHours * 3600 * 1000;
  q.insertSession.run(admin.id, sha256hex(token), csrfSecret, nowIso(), nowIso(), isoPlus(maxMs));
  q.markLogin.run(nowIso(), admin.id);
  res.cookie(COOKIE_NAME, token, cookieOptions(maxMs));
  return token;
}

function destroySession(req, res) {
  if (req.session) q.deleteSession.run(req.session.id);
  res.clearCookie(COOKIE_NAME, { path: COOKIE_PATH });
}

/** Liest die Session aus dem Cookie, prueft Ablauf und haengt sie an req. */
function loadSession(req, _res, next) {
  req.admin = null;
  req.session = null;
  const token = req.cookies ? req.cookies[COOKIE_NAME] : null;
  if (!token) return next();

  const row = q.sessionByHash.get(sha256hex(token));
  if (!row) return next();

  const now = Date.now();
  if (new Date(row.expires_at).getTime() < now) { q.deleteSession.run(row.id); return next(); }
  const idleMs = config.sessionIdleMinutes * 60 * 1000;
  if (now - new Date(row.last_seen_at).getTime() > idleMs) { q.deleteSession.run(row.id); return next(); }

  const admin = q.adminById.get(row.admin_id);
  if (!admin || !admin.active) { q.deleteSession.run(row.id); return next(); }

  q.touchSession.run(nowIso(), row.id);
  req.session = row;
  req.admin = admin;
  return next();
}

function requireAuth(req, res, next) {
  if (req.admin) return next();
  if (req.accepts(['json', 'html']) === 'json' || req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'unauthenticated' });
  }
  return res.redirect('/admin/');
}

function requireOwner(req, res, next) {
  if (req.admin && req.admin.role === 'owner') return next();
  return res.status(403).json({ error: 'forbidden', message: 'Nur fuer Owner-Konten.' });
}

function csrfToken(session) {
  return hmac(session.csrf_secret, 'csrf');
}

/** Pruefung fuer alle schreibenden Admin-Requests. */
function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.session) return res.status(401).json({ error: 'unauthenticated' });
  const sent = req.get('X-CSRF-Token') || (req.body && req.body._csrf) || '';
  if (sent && timingSafeEqualStr(sent, csrfToken(req.session))) return next();
  return res.status(403).json({ error: 'csrf', message: 'Sicherheits-Token ungueltig. Seite neu laden.' });
}

/** Login. Gibt {ok, admin} oder {ok:false, reason} zurueck. */
function attemptLogin(username, password) {
  const admin = q.adminByName.get(String(username || '').trim());
  // Auch bei unbekanntem Konto einen Hash pruefen, damit die Antwortzeit
  // keinen Rueckschluss auf die Existenz des Kontos zulaesst.
  const hash = admin ? admin.password_hash : DUMMY_HASH;
  const ok = verifyPassword(String(password || ''), hash);
  if (!admin || !admin.active || !ok) return { ok: false, reason: 'invalid' };
  return { ok: true, admin };
}

// Einmaliger Dummy-Hash fuer die konstante Antwortzeit oben.
const DUMMY_HASH = hashPassword(randomToken(16));

function createAdmin({ username, password, displayName = '', role = 'admin', mustChange = 0 }) {
  const u = String(username || '').trim();
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(u)) throw new Error('Benutzername: 3-40 Zeichen, a-z 0-9 . _ -');
  if (String(password || '').length < 12) throw new Error('Passwort muss mindestens 12 Zeichen haben.');
  if (q.adminByName.get(u)) throw new Error('Benutzername existiert bereits.');
  const info = db.prepare(
    'INSERT INTO admins (username, display_name, password_hash, role, active, must_change, created_at) ' +
    'VALUES (?, ?, ?, ?, 1, ?, ?)'
  ).run(u, displayName || u, hashPassword(password), role === 'owner' ? 'owner' : 'admin', mustChange ? 1 : 0, nowIso());
  return q.adminById.get(info.lastInsertRowid);
}

function setPassword(adminId, newPassword, { logoutEverywhere = true, actor = null } = {}) {
  if (String(newPassword || '').length < 12) throw new Error('Passwort muss mindestens 12 Zeichen haben.');
  db.prepare('UPDATE admins SET password_hash = ?, must_change = 0 WHERE id = ?')
    .run(hashPassword(newPassword), adminId);
  if (logoutEverywhere) q.deleteSessionsOfAdmin.run(adminId);
  audit.log(actor, 'admin.password_changed', 'admin', adminId);
}

function purgeExpiredSessions() {
  q.purgeExpired.run(nowIso());
}

module.exports = {
  COOKIE_NAME, COOKIE_PATH,
  loadSession, requireAuth, requireOwner, requireCsrf, csrfToken,
  createSession, destroySession, attemptLogin,
  createAdmin, setPassword, purgeExpiredSessions,
};
