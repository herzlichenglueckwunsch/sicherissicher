'use strict';
/**
 * Verschluesselung sensibler Felder (Encryption at rest).
 *
 * Verfahren: AES-256-GCM, 12-Byte-IV pro Wert, Authentication Tag 16 Byte.
 * Als AAD wird ein Kontext-String mitgegeben (z.B. "reports.message"), damit
 * ein Ciphertext nicht in ein anderes Feld kopiert werden kann.
 *
 * Format:  v1.<iv b64>.<tag b64>.<ciphertext b64>
 * Der Versionspraefix erlaubt spaetere Schluessel-/Verfahrenswechsel.
 * APP_ENCRYPTION_KEY_OLD wird beim Entschluesseln als Fallback probiert.
 */
const crypto = require('crypto');
const { config } = require('./config');

const VERSION = 'v1';

function keyBuf(b64) {
  if (!b64) return null;
  const b = Buffer.from(b64, 'base64');
  return b.length === 32 ? b : null;
}

let PRIMARY = null;
let SECONDARY = null;
function keys() {
  if (PRIMARY === null) {
    PRIMARY = keyBuf(config.encryptionKey);
    SECONDARY = keyBuf(config.encryptionKeyOld);
    if (!PRIMARY) throw new Error('APP_ENCRYPTION_KEY fehlt oder ist ungueltig');
  }
  return [PRIMARY, SECONDARY].filter(Boolean);
}

/** Verschluesselt einen String. null/'' bleibt null. */
function encrypt(plain, aad = '') {
  if (plain === null || plain === undefined || plain === '') return null;
  const key = keys()[0];
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join('.');
}

/** Entschluesselt. Gibt null zurueck, wenn nichts da ist; wirft bei Manipulation. */
function decrypt(stored, aad = '') {
  if (stored === null || stored === undefined || stored === '') return null;
  const parts = String(stored).split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unbekanntes Ciphertext-Format');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ct = Buffer.from(parts[3], 'base64');
  let lastErr;
  for (const key of keys()) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      if (aad) d.setAAD(Buffer.from(aad, 'utf8'));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Entschluesselung fehlgeschlagen');
}

/** Wie decrypt(), aber liefert bei Fehlern einen Platzhalter statt zu werfen. */
function decryptSafe(stored, aad = '', fallback = null) {
  try { return decrypt(stored, aad); } catch { return fallback; }
}

/** Binaerdaten (Fotos) verschluesseln. Liefert einen Buffer. */
function encryptBuffer(buf, aad = '') {
  const key = keys()[0];
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(buf), c.final()]);
  // Layout: magic(4) | iv(12) | tag(16) | ciphertext
  return Buffer.concat([Buffer.from('SIS1', 'ascii'), iv, c.getAuthTag(), ct]);
}

function decryptBuffer(blob, aad = '') {
  if (!Buffer.isBuffer(blob) || blob.length < 32 || blob.subarray(0, 4).toString('ascii') !== 'SIS1') {
    throw new Error('Unbekanntes Dateiformat');
  }
  const iv = blob.subarray(4, 16);
  const tag = blob.subarray(16, 32);
  const ct = blob.subarray(32);
  let lastErr;
  for (const key of keys()) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      if (aad) d.setAAD(Buffer.from(aad, 'utf8'));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Entschluesselung fehlgeschlagen');
}

/** HMAC-SHA256 hex ueber APP_HMAC_KEY. Fuer Tokens und fluechtige Buckets. */
function hmac(value, context = '') {
  return crypto.createHmac('sha256', Buffer.from(config.hmacKey || 'dev', 'utf8'))
    .update(context + '|' + String(value)).digest('hex');
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Kurze, gut unterscheidbare Alias-ID fuer Relay-Adressen (kein 0/O/1/l). */
function randomAlias(len = 20) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// --- Passwort-Hashing -------------------------------------------------------
// scrypt aus node:crypto. Speicherhart wie argon2/bcrypt, aber ohne native
// Build-Abhaengigkeit - wichtig, weil das Ding auf einem beliebigen VPS ohne
// Compiler-Toolchain laufen koennen soll.
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, keylen: 64, maxmem: 160 * 1024 * 1024 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT.keylen, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), dk.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, saltB64, dkB64] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(dkB64, 'base64');
    const dk = crypto.scryptSync(password.normalize('NFKC'), salt, expected.length, {
      N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
    });
    return crypto.timingSafeEqual(dk, expected);
  } catch { return false; }
}

function sha256hex(v) {
  return crypto.createHash('sha256').update(v).digest('hex');
}

module.exports = {
  encrypt, decrypt, decryptSafe,
  encryptBuffer, decryptBuffer,
  hmac, randomToken, randomAlias, timingSafeEqualStr,
  hashPassword, verifyPassword, sha256hex,
};
