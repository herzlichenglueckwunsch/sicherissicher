'use strict';
/**
 * Foto-Verarbeitung.
 *
 * Jedes hochgeladene Bild wird neu kodiert (WebP). Dadurch fallen saemtliche
 * EXIF-/XMP-/IPTC-Daten weg - insbesondere GPS-Koordinaten, Geraetename und
 * Aufnahmezeit. Die Orientierung wird vorher noch aus EXIF uebernommen, damit
 * das Bild nicht gedreht ankommt.
 *
 * Danach wird der Bytestrom mit AES-256-GCM verschluesselt und erst dann auf
 * die Platte geschrieben. Auf dem Server liegt also kein ansehbares Bild.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { config } = require('./config');
const { encryptBuffer, decryptBuffer } = require('./crypto');

const MAX_EDGE = 1600;
const QUALITY = 72;

function aadFor(filename) { return 'report_photos:' + filename; }

/**
 * @param {Buffer} input Rohdaten des Uploads
 * @returns {Promise<{filename:string, mime:string, width:number, height:number, bytes:number}>}
 */
async function processAndStore(input) {
  const img = sharp(input, { failOn: 'none', limitInputPixels: 50e6 }).rotate();
  const meta = await img.metadata();
  if (!meta.format) throw new Error('Datei ist kein lesbares Bild');

  const out = await img
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  const filename = crypto.randomBytes(24).toString('hex') + '.bin';
  const blob = encryptBuffer(out.data, aadFor(filename));
  await fs.promises.writeFile(path.join(config.uploadDir, filename), blob, { mode: 0o600 });

  return {
    filename,
    mime: 'image/webp',
    width: out.info.width,
    height: out.info.height,
    bytes: out.data.length,
  };
}

async function read(filename) {
  if (!/^[a-f0-9]{48}\.bin$/.test(filename)) throw new Error('Ungueltiger Dateiname');
  const blob = await fs.promises.readFile(path.join(config.uploadDir, filename));
  return decryptBuffer(blob, aadFor(filename));
}

async function remove(filename) {
  if (!/^[a-f0-9]{48}\.bin$/.test(filename)) return;
  await fs.promises.unlink(path.join(config.uploadDir, filename)).catch(() => {});
}

module.exports = { processAndStore, read, remove, MAX_EDGE };
