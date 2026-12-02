#!/usr/bin/env node
'use strict';
/**
 * Erzeugt alle Schluessel, die in die .env gehoeren.
 * Aufruf:  npm run keys
 */
const crypto = require('crypto');

let vapid = null;
try {
  vapid = require('web-push').generateVAPIDKeys();
} catch (err) {
  // web-push noch nicht installiert - dann eben ohne VAPID
}

const lines = [
  'APP_ENCRYPTION_KEY=' + crypto.randomBytes(32).toString('base64'),
  'APP_HMAC_KEY=' + crypto.randomBytes(32).toString('base64'),
];

if (vapid) {
  lines.push('VAPID_PUBLIC_KEY=' + vapid.publicKey);
  lines.push('VAPID_PRIVATE_KEY=' + vapid.privateKey);
}

console.log('');
console.log('Diese Zeilen in die .env uebernehmen:');
console.log('------------------------------------------------------------');
lines.forEach((l) => console.log(l));
console.log('------------------------------------------------------------');
console.log('');
console.log('WICHTIG:');
console.log('  - APP_ENCRYPTION_KEY sicher sichern. Weg = alle Meldungen unlesbar.');
console.log('  - Niemals in ein Repo committen, niemals per Chat verschicken.');
if (!vapid) {
  console.log('  - VAPID-Keys fehlen: erst "npm install", dann diesen Befehl noch einmal.');
}
console.log('');
