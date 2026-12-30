'use strict';
/*
 * TreeAI – kiadási megjegyzés a CHANGELOG.md-ből.
 *
 * A release-windows.yml ezért hívja meg, hogy a GitHub-kiadás (release body) megjegyzése
 * a verzió változásait tartalmazza. A CHANGELOG.md-ben a legfrissebb verzió szakasza van
 * legfelül, a szakasz címe pl. „## 0.3.3 – 2026. december 30.”; a szakasz a következő
 * „## ” kezdetű sorig tart.
 *
 * Használat:
 *   node scripts/release-notes.js --version 0.3.3 --out release-notes.md
 *   node scripts/release-notes.js            (a package.json verziójával, kimenet a konzolra)
 *
 * Kilépési kód: 0, ha megvan a szakasz; 1, ha nincs (ilyenkor a workflow az egysoros
 * megjegyzésre esik vissza).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * Az adott verzió szakaszának szövege egy Markdown-ből (tiszta függvény).
 * Elfogadja a „## 0.3.3”, „## [0.3.3]”, „## v0.3.3” és a „## 0.3.3 – dátum” címeket.
 * Üres szöveget ad, ha a verzió szakasza nincs meg.
 */
function notesForVersion(markdown, version) {
  const v = String(version || '').trim().replace(/^v/i, '');
  if (!v) return '';
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const head = new RegExp('^##\\s+(?:\\[)?v?' + escRe(v) + '(?:\\])?(?=\\s|$|[-–—:(])');
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (head.test(lines[i])) { start = i + 1; break; }
  }
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n').trim();
}

function main(argv = process.argv.slice(2)) {
  let version = '';
  let file = path.join(ROOT, 'CHANGELOG.md');
  let out = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version' || a === '-v') { version = String(argv[++i] || ''); }
    else if (a === '--file' || a === '-f') { file = String(argv[++i] || ''); }
    else if (a === '--out' || a === '-o') { out = String(argv[++i] || ''); }
    else if (a === '--help' || a === '-h') {
      console.log('Használat: node scripts/release-notes.js [--version 0.3.3] [--file CHANGELOG.md] [--out release-notes.md]');
      return 0;
    }
  }
  if (!version) {
    try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch (_) { version = ''; }
  }
  if (!fs.existsSync(file)) { console.error('[TreeAI] A változáslista nem található: ' + file); return 1; }
  const notes = notesForVersion(fs.readFileSync(file, 'utf8'), version);
  if (!notes) { console.error(`[TreeAI] A(z) ${version || '(ismeretlen)'} verzió szakasza nincs meg a változáslistában (${file}).`); return 1; }
  if (out) fs.writeFileSync(out, notes + '\n', 'utf8');
  else process.stdout.write(notes + '\n');
  return 0;
}

if (require.main === module) process.exit(main());
module.exports = { notesForVersion, main };
