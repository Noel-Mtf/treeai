'use strict';
/*
 * TreeAI 0.4.1 – a böngésző-kiterjesztés csomagolása a felhasználónak.
 *
 * A telepített TreeAI-ból egy kattintással elérhető legyen a kiterjesztés:
 *   - a forrás (extensions/treeai-browser) az app csomagjában is benne van;
 *   - az „Előkészítés” a saját adatmappába másolja (<dataDir>/extensions/treeai-browser),
 *     így a Chrome/Edge „Csomagolatlan kiterjesztés betöltése” közvetlenül ezt a mappát tudja
 *     kiválasztani (az asar-ból nem lehetne);
 *   - a zip (<dataDir>/extensions/treeai-browser-<verzió>.zip) az áruházi / kézi telepítéshez.
 * A store/ mappa (áruházi leírás, képernyőképek) és a README nem kerül a zipbe.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');

const SKIP = new Set(['store', 'README.md', '.DS_Store']);

function sourceDir() { return path.join(__dirname, '..', '..', 'extensions', 'treeai-browser'); }
function version() {
  try { return String(JSON.parse(fs.readFileSync(path.join(sourceDir(), 'manifest.json'), 'utf8')).version || '1.0.0'); } catch (_) { return '1.0.0'; }
}
function filesIn(dir, base = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    const st = fs.statSync(full);
    if (st.isDirectory()) out.push(...filesIn(full, rel));
    else if (st.isFile()) out.push(rel);
  }
  return out;
}

/** A kiterjesztés mappájának másolása a saját adatmappába (ha még nincs vagy új verzió jött). */
function ensureDir(dataDir) {
  const target = path.join(dataDir, 'extensions', 'treeai-browser');
  const marker = path.join(target, '.treeai-version');
  const ver = version();
  try {
    const have = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
    if (have !== ver || !fs.existsSync(path.join(target, 'manifest.json'))) {
      fs.rmSync(target, { recursive: true, force: true });
      fs.mkdirSync(target, { recursive: true });
      const src = sourceDir();
      for (const rel of filesIn(src)) {
        const dst = path.join(target, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(path.join(src, rel), dst);
      }
      fs.writeFileSync(marker, ver, 'utf8');
    }
  } catch (err) {
    return { ok: false, error: `A kiterjesztés mappája nem készíthető elő: ${err.message || err}`, dir: target, version: ver };
  }
  return { ok: true, dir: target, version: ver };
}

/** Zip készítése a kiterjesztésből (a fájlok a zip gyökerében, ahogy az áruház kéri). */
function packZip(outFile, dataDir) {
  const prep = ensureDir(dataDir);
  if (!prep.ok) return prep;
  try {
    const zip = new AdmZip();
    const src = sourceDir();
    let count = 0;
    for (const rel of filesIn(src)) { zip.addLocalFile(path.join(src, rel), path.dirname(rel) === '.' ? '' : path.dirname(rel), path.basename(rel)); count++; }
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    zip.writeZip(outFile);
    const size = fs.statSync(outFile).size;
    return { ok: true, path: outFile, files: count, size, version: prep.version, dir: prep.dir };
  } catch (err) {
    return { ok: false, error: `A zip nem készíthető el: ${err.message || err}`, dir: prep.dir, version: prep.version };
  }
}

/** Az alapértelmezett zip a saját adatmappában (ha kell, elkészíti). */
function defaultZip(dataDir) {
  const out = path.join(dataDir, 'extensions', `treeai-browser-${version()}.zip`);
  if (fs.existsSync(out) && fs.statSync(out).size > 200) return { ok: true, path: out, size: fs.statSync(out).size, version: version(), cached: true };
  return packZip(out, dataDir);
}

module.exports = { sourceDir, version, ensureDir, packZip, defaultZip, filesIn };
