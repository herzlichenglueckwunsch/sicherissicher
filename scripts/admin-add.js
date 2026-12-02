#!/usr/bin/env node
'use strict';
/** Weiteres Admin-Konto anlegen:  node scripts/admin-add.js --user name [--owner] */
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
const auth = require('../src/lib/auth');

const username = arg('user');
if (!username) {
  console.error('Aufruf: node scripts/admin-add.js --user NAME [--name "Anzeigename"] [--owner]');
  process.exit(1);
}

const password = arg('password') || passphrase();
try {
  const admin = auth.createAdmin({
    username,
    password,
    displayName: arg('name', username),
    role: process.argv.includes('--owner') ? 'owner' : 'admin',
    mustChange: 1,
  });
  console.log('');
  console.log('Konto angelegt: ' + admin.username + ' (' + admin.role + ')');
  console.log('Startpasswort:  ' + password);
  console.log('Muss beim ersten Login geaendert werden.');
  console.log('');
} catch (err) {
  console.error('Fehlgeschlagen: ' + err.message);
  process.exit(1);
}
