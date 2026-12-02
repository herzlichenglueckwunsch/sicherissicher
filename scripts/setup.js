#!/usr/bin/env node
'use strict';
/**
 * Erstinstallation.
 *   node scripts/setup.js --user chef
 *   node scripts/setup.js --user chef --password "mein langes passwort"
 *
 * Legt die Datenbank an und erzeugt das erste Owner-Konto. Ohne --password
 * wird eines gewuerfelt und einmalig ausgegeben.
 */
const crypto = require('crypto');

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function passphrase() {
  // 4 Bloecke aus dem Zufallsalphabet - gut tippbar, > 80 Bit Entropie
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

const { assertRuntimeConfig, config } = require('../src/lib/config');
assertRuntimeConfig();

const { db } = require('../src/lib/db');
const auth = require('../src/lib/auth');

const username = arg('user', 'admin');
const existing = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;

console.log('');
console.log('sicherissicher - Einrichtung');
console.log('  Datenbank: ' + config.dbPath);
console.log('  Uploads:   ' + config.uploadDir);
console.log('');

if (existing > 0) {
  console.log('Es gibt bereits ' + existing + ' Konto/Konten. Es wird keines neu angelegt.');
  console.log('Weiteres Konto: node scripts/admin-add.js --user NAME');
  console.log('Passwort neu:   node scripts/admin-passwd.js --user NAME');
  process.exit(0);
}

const password = arg('password') || passphrase();

try {
  const admin = auth.createAdmin({
    username,
    password,
    displayName: arg('name', username),
    role: 'owner',
    mustChange: arg('password') ? 0 : 1,
  });
  console.log('Owner-Konto angelegt.');
  console.log('');
  console.log('  Benutzername: ' + admin.username);
  console.log('  Passwort:     ' + password);
  console.log('');
  console.log('Dieses Passwort wird nie wieder angezeigt. Jetzt notieren,');
  console.log('nach dem ersten Login im Backend aendern.');
  console.log('');
  console.log('Naechste Schritte:');
  console.log('  1. npm run icons      (PWA-Icons erzeugen)');
  console.log('  2. npm start          (Server starten)');
  console.log('  3. ' + config.publicBaseUrl + '/admin/  oeffnen');
  console.log('');
} catch (err) {
  console.error('Fehlgeschlagen: ' + err.message);
  process.exit(1);
}
