#!/usr/bin/env node
'use strict';
/** Passwort zuruecksetzen:  node scripts/admin-passwd.js --user name [--password "..."] */
const crypto = require('crypto');

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function passphrase() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const parts = [];
  for (let b = 0; b < 4; b++) {
    const bytes = crypto.randomBytes(5);
    let s = '';
    for (let i = 0; i < 5; i++) s += alphabet[bytes[i] % alphabet.length];
    parts.push(s);
  }
  return parts.join('-');
}

const { assertRuntimeConfig } = require('../src/lib/config');
assertRuntimeConfig();
const { db } = require('../src/lib/db');
const auth = require('../src/lib/auth');

const username = arg('user');
if (!username) {
  console.error('Aufruf: node scripts/admin-passwd.js --user NAME [--password "..."]');
  process.exit(1);
}

const admin = db.prepare('SELECT * FROM admins WHERE username = ? COLLATE NOCASE').get(username);
if (!admin) {
  console.error('Konto nicht gefunden: ' + username);
  process.exit(1);
}

const password = arg('password') || passphrase();
try {
  auth.setPassword(admin.id, password, { logoutEverywhere: true, actor: null });
  db.prepare('UPDATE admins SET must_change = 1, active = 1 WHERE id = ?').run(admin.id);
  console.log('');
  console.log('Neues Passwort fuer ' + admin.username + ': ' + password);
  console.log('Alle offenen Sitzungen wurden beendet.');
  console.log('');
} catch (err) {
  console.error('Fehlgeschlagen: ' + err.message);
  process.exit(1);
}
