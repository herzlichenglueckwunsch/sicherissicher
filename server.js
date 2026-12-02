'use strict';
/**
 * sicherissicher - Einstiegspunkt.
 *
 * Zwei getrennte PWAs auf einem Server:
 *   /         oeffentliche Meldeseite (kein Login, keine Cookies)
 *   /admin/   Admin-Backend (Login, Session-Cookie mit Path=/admin)
 *
 * Die Trennung ueber den Cookie-Pfad ist Absicht: auf der oeffentlichen Seite
 * wird nicht einmal ein Cookie mitgeschickt, wenn jemand parallel im Admin
 * eingeloggt ist.
 */
const path = require('path');
const express = require('express');

const { config, assertRuntimeConfig } = require('./src/lib/config');
assertRuntimeConfig();

const auth = require('./src/lib/auth');
const publicRoutes = require('./src/routes/public');
const adminRoutes = require('./src/routes/admin');
const adminTeamRoutes = require('./src/routes/admin-team');
const adminSettingsRoutes = require('./src/routes/admin-settings');
const retention = require('./src/lib/retention');
const imap = require('./src/notify/imap');
const push = require('./src/notify/push');

const app = express();
app.disable('x-powered-by');
app.set('etag', 'strong');
if (config.trustProxy) app.set('trust proxy', 1);

// --------------------------------------------------------- Sicherheitsheader
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join('; ');

app.use((req, res, next) => {
  res.set('Content-Security-Policy', CSP);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Permissions-Policy', 'geolocation=(), camera=(), microphone=(), interest-cohort=()');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (config.isProd && config.cookieSecure) {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ------------------------------------------------- Minimaler Cookie-Parser
// Nur fuer das eine Session-Cookie. Keine externe Abhaengigkeit noetig.
app.use((req, _res, next) => {
  req.cookies = {};
  const header = req.headers.cookie;
  if (header) {
    for (const part of header.split(';')) {
      const i = part.indexOf('=');
      if (i < 1) continue;
      const k = part.slice(0, i).trim();
      try { req.cookies[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignorieren */ }
    }
  }
  next();
});

// ---------------------------------------------------------- Oeffentliche API
// Kein Logging von Requests: kein Access-Log, keine IPs, nichts.
app.use('/api', express.urlencoded({ extended: false, limit: '32kb' }), publicRoutes);

// ------------------------------------------------------------------- Admin
app.use('/admin', auth.loadSession);
app.use('/admin/api', adminRoutes);
app.use('/admin/api', adminTeamRoutes);
app.use('/admin/api', adminSettingsRoutes);

// ------------------------------------------------------------------ Statik
const PUBLIC_DIR = path.join(__dirname, 'public');

// In der Entwicklung nicht cachen, sonst sieht man Aenderungen nicht.
const STATIC_MAX_AGE = config.isProd ? '5m' : 0;

const staticOpts = (maxAge) => ({
  maxAge,
  index: false,
  etag: true,
  redirect: false,
  setHeaders(res, filePath) {
    // Service Worker und Manifest nie lange cachen, sonst haengt ein altes
    // Deployment fest.
    if (/sw\.js$|\.webmanifest$/.test(filePath)) res.set('Cache-Control', 'no-cache');
  },
});

// Admin-Statik zuerst, damit /admin/... nicht in der oeffentlichen Statik landet.
app.use('/admin', express.static(path.join(PUBLIC_DIR, 'admin'), staticOpts(STATIC_MAX_AGE)));
// Ohne "strict routing" deckt diese eine Route sowohl /admin als auch /admin/
// ab. Eine zusaetzliche Redirect-Route von /admin auf /admin/ wuerde sich
// selbst treffen und eine Endlosschleife bauen.
app.get('/admin/', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'admin', 'index.html'));
});

app.use(express.static(path.join(PUBLIC_DIR, 'app'), staticOpts(STATIC_MAX_AGE)));
app.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'app', 'index.html'));
});

app.get('/healthz', (_req, res) => res.type('text/plain').send('ok'));

// ------------------------------------------------------------ 404 / Fehler
app.use((req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/admin/api')) {
    return res.status(404).json({ error: 'not_found' });
  }
  res.status(404).type('text/plain').send('Nicht gefunden.');
});

app.use((err, req, res, _next) => {
  // Bewusst ohne Request-Details (keine IP, keine Header) ins Log.
  console.error('[fehler] ' + req.method + ' ' + req.path + ': ' + err.message);
  if (res.headersSent) return;
  if (req.path.startsWith('/api') || req.path.startsWith('/admin/api')) {
    return res.status(500).json({ error: 'server', message: 'Unerwarteter Fehler.' });
  }
  res.status(500).type('text/plain').send('Unerwarteter Fehler.');
});

// -------------------------------------------------------------------- Start
const server = app.listen(config.port, config.host, () => {
  console.log('');
  console.log('  sicherissicher v' + require('./package.json').version);
  console.log('  laeuft auf http://' + config.host + ':' + config.port);
  console.log('  oeffentlich: ' + config.publicBaseUrl + '/');
  console.log('  admin:       ' + config.publicBaseUrl + '/admin/');
  console.log('');
  console.log('  Kanaele: ' +
    'Push ' + (config.vapid.enabled ? 'an' : 'AUS') + ' | ' +
    'SMS ' + (config.twilio.enabled ? 'an' : 'AUS') + ' | ' +
    'Mail raus ' + (config.smtp.enabled ? 'an' : 'AUS') + ' | ' +
    'Mail rein ' + (config.imap.enabled ? 'an' : 'AUS'));
  console.log('');
  push.ensureConfigured();
  retention.start();
  imap.start();
});

function shutdown(signal) {
  console.log('\n[' + signal + '] fahre herunter...');
  imap.stop();
  retention.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
