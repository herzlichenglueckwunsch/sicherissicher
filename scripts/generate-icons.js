#!/usr/bin/env node
'use strict';
/**
 * Erzeugt die PNG-Icons fuer beide PWAs aus den SVG-Vorlagen.
 * Aufruf:  npm run icons
 *
 * Braucht keine .env - laeuft auch vor der Erstkonfiguration.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');

const JOBS = [
  {
    src: 'public/app/icons/icon.svg',
    dir: 'public/app/icons',
    bg: '#16181d',
    sizes: [
      { name: 'icon-192.png', size: 192 },
      { name: 'icon-512.png', size: 512 },
      { name: 'icon-180.png', size: 180 },
      { name: 'icon-maskable-512.png', size: 512, padding: 0.12 },
    ],
  },
  {
    src: 'public/admin/icons/icon.svg',
    dir: 'public/admin/icons',
    bg: '#0e1116',
    sizes: [
      { name: 'icon-192.png', size: 192 },
      { name: 'icon-512.png', size: 512 },
      { name: 'icon-180.png', size: 180 },
      { name: 'icon-maskable-512.png', size: 512, padding: 0.12 },
    ],
  },
  {
    src: 'public/admin/icons/badge.svg',
    dir: 'public/admin/icons',
    bg: 'transparent',
    sizes: [{ name: 'badge-96.png', size: 96 }],
  },
];

async function run() {
  for (const job of JOBS) {
    const svgPath = path.join(ROOT, job.src);
    if (!fs.existsSync(svgPath)) {
      console.error('  fehlt: ' + job.src);
      continue;
    }
    const svg = fs.readFileSync(svgPath);
    for (const out of job.sizes) {
      const inner = out.padding ? Math.round(out.size * (1 - 2 * out.padding)) : out.size;
      const pad = Math.round((out.size - inner) / 2);

      let img = sharp(svg, { density: 384 }).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
      if (pad > 0) {
        img = img.extend({
          top: pad, bottom: out.size - inner - pad, left: pad, right: out.size - inner - pad,
          background: job.bg === 'transparent' ? { r: 0, g: 0, b: 0, alpha: 0 } : job.bg,
        });
      }
      if (job.bg !== 'transparent') img = img.flatten({ background: job.bg });

      const target = path.join(ROOT, job.dir, out.name);
      await img.png({ compressionLevel: 9 }).toFile(target);
      console.log('  ' + path.relative(ROOT, target).replace(/\\/g, '/') + '  (' + out.size + 'px)');
    }
  }
}

console.log('Icons werden erzeugt...');
run().then(() => console.log('Fertig.')).catch((err) => {
  console.error('Fehlgeschlagen:', err.message);
  process.exit(1);
});
