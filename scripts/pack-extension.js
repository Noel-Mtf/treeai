#!/usr/bin/env node
'use strict';
/*
 * TreeAI 0.4.1 – a böngésző-kiterjesztés csomagolása áruházi / kézi telepítéshez.
 *
 * Futtatás:
 *   node scripts/pack-extension.js            → dist/treeai-browser-<verzió>.zip
 *   node scripts/pack-extension.js --out x.zip
 *
 * A zip gyökerében a manifest.json áll (így kéri az áruház és a „Csomag kiterjesztése” is).
 * A store/ mappa (áruházi leírás, képernyőképek) és a README nem kerül a zipbe.
 * Ugyanezt a csomagolást használja az app is (src/main/ext-pack.js), amikor a felhasználó
 * a Bővítmény fülön egy kattintással letölti a zipet.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const extPack = require('../src/main/ext-pack');

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const ver = extPack.version();
const outFile = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : path.join(__dirname, '..', 'dist', `treeai-browser-${ver}.zip`);
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-extpack-'));
const res = extPack.packZip(outFile, tmpData);
fs.rmSync(tmpData, { recursive: true, force: true });
if (!res.ok) { console.error('HIBA:', res.error); process.exit(1); }
const AdmZip = require('adm-zip');
const names = new AdmZip(outFile).getEntries().map((e) => e.entryName);
if (!names.includes('manifest.json')) { console.error('HIBA: a zip gyökerében nincs manifest.json'); process.exit(1); }
if (names.some((n) => n.startsWith('store/') || n === 'README.md')) { console.error('HIBA: a store/ vagy README a zipbe került'); process.exit(1); }
for (const need of ['background.js', 'popup.html', 'popup.js', 'popup.css', 'icons/icon128.png']) {
  if (!names.includes(need)) { console.error('HIBA: hiányzó fájl a zipben:', need); process.exit(1); }
}
console.log(`OK bővítmény csomag: ${outFile} (${res.files} fájl, ${(res.size / 1024).toFixed(1)} kB, verzió ${ver})`);
console.log('   fájlok:', names.join(', '));
