'use strict';
/*
 * TreeAI – a kész Windows telepítő kiadásának előkészítése (GitHub Releases + letöltő oldal).
 *
 * Futtatás a `npm run dist` (Windows gépen vagy GitHub Actionsben) UTÁN:
 *   npm run publish:update
 *
 * Mit tesz?
 *   1. A dist/ mappából kiolvassa a latest.yml-t (verzió, telepítő neve, méret).
 *   2. Összeállítja a letöltő oldalt a release/ mappába – CSAK a Firebase Hostingra való fájlokat:
 *        release/index.html               → átirányítás a /treeai/ oldalra
 *        release/treeai/index.html        → letöltő oldal (https://treeai-app.web.app/treeai/)
 *        release/treeai-updates/index.html→ ugyanez a https://treeai-app.web.app/treeai-updates/ címen
 *        release/treeai-updates/version.json → kis JSON-összefoglaló (verzió, fájl, méret, linkek)
 *      A letöltő gomb a GitHub Releases legutóbbi kiadásának letöltő linkjére mutat:
 *        https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-x.y.z.exe
 *   3. A telepítőt, a .blockmap-ot és a latest.yml-t NEM másolja a release/ mappába: ezek a
 *      GitHub Release mellékletei (a dist/ mappában vannak, onnan kell feltölteni).
 *   4. Kiírja a feltöltéshez szükséges gh release create (illetve létező kiadásnál gh release upload)
 *      parancsot, és a Hosting deploy parancsát.
 *
 * A telepített TreeAI az induláskor és 6 óránként a GitHub Releases legutóbbi kiadását nézi
 * (latest.yml); ha ott nagyobb verziószám szerepel, automatikusan letölti, és a következő
 * induláskor telepíti. Ezért a verziószámot minden kiadás előtt növelni kell a package.json-ban
 * (pl. 0.2.2 → 0.2.3).
 *
 * Miért nem a Firebase Hostingon van az .exe? A Firebase Hosting ingyenes (Spark) csomagja nem
 * enged végrehajtható fájlt feltölteni („Executable files are forbidden on the Spark billing plan”).
 * A Hostingon ezért csak a letöltő oldal (HTML + version.json) van, a telepítő a GitHub Release-en.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_DIST = path.join(ROOT, 'dist');
const DEFAULT_RELEASE = path.join(ROOT, 'release');
const GITHUB_OWNER = 'Noel-Mtf';
const GITHUB_REPO = 'treeai';
const RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const DOWNLOAD_PAGE_URL = 'https://treeai-app.web.app/treeai/';

function fail(msg) { console.error('[TreeAI] ' + msg); process.exit(1); }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

/** A letöltő gomb linkje: a GitHub Releases legutóbbi kiadásának telepítője. */
function downloadUrlFor(exeName) { return `${RELEASES_URL}/latest/download/${encodeURIComponent(exeName)}`; }

/** Egyszerű YAML-érték olvasó a latest.yml-hez (kulcs: érték sorok, nincs beágyazás). */
function parseLatest(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '').trim();
  }
  return out;
}

/** A kiadás előkészítése. A mappák felülírhatók (a teszthez). */
function run({ distDir, releaseDir } = {}) {
  const DIST = distDir || DEFAULT_DIST;
  const RELEASE = releaseDir || DEFAULT_RELEASE;
  const OUT = path.join(RELEASE, 'treeai-updates');
  const PAGE_DIR = path.join(RELEASE, 'treeai');
  if (!fs.existsSync(DIST)) fail(`Nincs dist/ mappa (${DIST}). Előbb futtasd Windowson vagy GitHub Actionsben: npm run dist`);
  const latestPath = path.join(DIST, 'latest.yml');
  if (!fs.existsSync(latestPath)) fail('A dist/latest.yml nem található. A build csak akkor készít latest.yml-t, ha a publish be van állítva (ez az alapértelmezés).');
  const latestText = fs.readFileSync(latestPath, 'utf8');
  const meta = parseLatest(latestText);
  const version = meta.version || '';
  const exeName = meta.path || '';
  if (!version || !exeName) fail('A latest.yml-ből nem olvasható a verzió vagy a telepítő neve.');
  const exePath = path.join(DIST, exeName);
  if (!fs.existsSync(exePath)) fail(`A latest.yml által hivatkozott telepítő nem található: ${exePath}`);

  // A GitHub Release-hez csatolandó fájlok (a dist/ mappában maradnak, nem kerülnek a release/ mappába).
  const attach = ['latest.yml', exeName];
  const bmName = exeName + '.blockmap';
  if (fs.existsSync(path.join(DIST, bmName))) attach.push(bmName);
  for (const f of fs.readdirSync(DIST)) {
    if (f.endsWith('.blockmap') && !attach.includes(f) && (f.startsWith(exeName) || f === bmName)) attach.push(f);
  }

  // A release/treeai-updates mappa csak a Hostingra való fájlokat tartalmazza (index.html, version.json):
  // a korábbi kiadások maradékait (régi .exe, .blockmap, latest.yml) töröljük.
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(PAGE_DIR, { recursive: true });

  const size = fs.statSync(exePath).size;
  const dateStr = new Date().toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' });
  const tag = 'v' + version;
  const exeHref = downloadUrlFor(exeName);
  const releaseUrl = `${RELEASES_URL}/tag/${encodeURIComponent(tag)}`;
  const html = `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TreeAI ${esc(version)} letöltése</title>
<meta name="description" content="TreeAI asztali app letöltése – Windows telepítő (.exe)">
<style>
  :root { color-scheme: light dark; --bg: #f4f2ec; --card: #fffdf8; --ink: #1f2a24; --muted: #5d6a62; --accent: #3c6550; --accent-ink: #fff; --border: #dcd8cc; }
  @media (prefers-color-scheme: dark) { :root { --bg: #171915; --card: #21241e; --ink: #ece8dc; --muted: #9a9587; --accent: #8bbca0; --accent-ink: #14211a; --border: #343930; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); display: grid; place-items: center; min-height: 100vh; padding: 24px; }
  .card { width: 100%; max-width: 520px; background: var(--card); border: 1px solid var(--border); border-radius: 22px; padding: 30px 28px 26px; box-shadow: 0 18px 50px rgba(30, 40, 30, .12); }
  .leaf { width: 54px; height: 54px; border-radius: 16px; background: #7cc272; display: grid; place-items: center; margin-bottom: 16px; }
  h1 { font-size: 24px; margin: 0 0 6px; letter-spacing: -.3px; }
  .sub { color: var(--muted); margin: 0 0 22px; font-size: 14.5px; line-height: 1.55; }
  .btn { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; padding: 15px 18px; border-radius: 14px; background: var(--accent); color: var(--accent-ink); font-weight: 650; font-size: 16px; text-decoration: none; }
  .btn:hover { filter: brightness(1.06); }
  .meta { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; font-size: 12.5px; color: var(--muted); flex-wrap: wrap; }
  .more { margin-top: 8px; font-size: 12.5px; }
  .more a { color: var(--accent); }
  .note { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); line-height: 1.6; }
  .note b { color: var(--ink); }
  ol { margin: 8px 0 0; padding-left: 20px; }
  li { margin-bottom: 4px; }
  code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: rgba(127,127,127,.14); padding: 1px 5px; border-radius: 5px; }
</style>
</head>
<body>
  <main class="card">
    <div class="leaf" aria-hidden="true"><svg viewBox="0 0 120 120" width="34" height="34"><path d="M60 18 C92 18 106 46 106 74 C106 98 88 110 60 110 C32 110 14 98 14 74 C14 46 28 18 60 18 Z" fill="#eef7e6" stroke="#2f6b48" stroke-width="5"/><circle cx="43" cy="58" r="11" fill="#fff" stroke="#2f6b48" stroke-width="4"/><circle cx="77" cy="58" r="11" fill="#fff" stroke="#2f6b48" stroke-width="4"/><circle cx="45" cy="59" r="5.4" fill="#1e2a22"/><circle cx="79" cy="59" r="5.4" fill="#1e2a22"/><path d="M60 20 C60 12 66 6 74 4 C74 12 68 19 60 20 Z" fill="#6cc47c" stroke="#2f6b48" stroke-width="4"/></svg></div>
    <h1>TreeAI ${esc(version)}</h1>
    <p class="sub">Asztali AI munkatársak Windowson: TreeBit asszisztensek és TreeByte ügynökök saját memóriával, böngészővel és eszközökkel.</p>
    <a class="btn" href="${esc(exeHref)}" download>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/></svg>
      TreeAI letöltése (.exe)
    </a>
    <div class="meta"><span>${esc(exeName)}</span><span>${esc(fmtSize(size))} · ${esc(dateStr)}</span></div>
    <div class="more"><a href="${esc(RELEASES_URL)}">Korábbi és újabb kiadások a GitHubon</a></div>
    <div class="note">
      <b>Telepítés:</b> töltsd le és indítsd el az .exe-t, majd kövesd a telepítőt. Az első indításkor a TreeAI bemutatja a fő funkciókat, és beállíthatod a modellt (API-kulccsal) vagy a beépített demó módot.
      <ol>
        <li>Ha a Windows SmartScreen figyelmeztet (a telepítő nincs hitelesítő aláírással), válaszd a <code>További információk → Futtatás mindenképp</code> lehetőséget.</li>
        <li><b>Automatikus frissítés:</b> az app induláskor és 6 óránként a GitHub Releases legutóbbi kiadását nézi; ha új verzió van, letölti a háttérben, és a következő újraindításkor telepíti.</li>
      </ol>
    </div>
  </main>
</body>
</html>
`;
  fs.writeFileSync(path.join(OUT, 'index.html'), html, 'utf8');
  // Ugyanez a letöltő oldal külön mappában is (a Hosting treeai/ útvonalára: https://treeai-app.web.app/treeai/).
  fs.writeFileSync(path.join(PAGE_DIR, 'index.html'), html, 'utf8');
  // A hosting gyökere (https://treeai-app.web.app/) a letöltő oldalra irányít.
  fs.writeFileSync(path.join(RELEASE, 'index.html'),
    '<!doctype html>\n<html lang="hu">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="refresh" content="0; url=./treeai/">\n<title>TreeAI letöltése</title>\n</head>\n<body>\n<p><a href="./treeai/">TreeAI letöltése</a></p>\n</body>\n</html>\n', 'utf8');
  // A letöltő oldal kis JSON-összefoglalója (kézi ellenőrzéshez, pl. böngészőből).
  fs.writeFileSync(path.join(OUT, 'version.json'), JSON.stringify({
    version,
    file: exeName,
    size,
    sizeText: fmtSize(size),
    publishedAt: new Date().toISOString(),
    downloadUrl: exeHref,
    releaseUrl,
    releases: RELEASES_URL
  }, null, 2) + '\n', 'utf8');

  const attachArgs = attach.map((f) => 'dist/' + f).join(' ');
  console.log(`[TreeAI] Kiadás előkészítve – verzió: ${version} · telepítő: ${exeName} (${fmtSize(size)})`);
  console.log('  Letöltő oldal (Firebase Hostingra való fájlok a release/ mappában):');
  console.log('    release/index.html, release/treeai/index.html, release/treeai-updates/index.html, release/treeai-updates/version.json');
  console.log('  A letöltő gomb linkje: ' + exeHref);
  console.log('');
  console.log('1) GitHub Release – a telepítő, a blockmap és a latest.yml a dist/ mappából kerül a kiadás mellé:');
  console.log(`     gh release create ${tag} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --title "TreeAI ${version}" --notes "TreeAI ${version} – Windows telepítő (automatikus frissítés a GitHub Releases-ről)." --latest ${attachArgs}`);
  console.log('   Ha a kiadás már létezik, a fájlok cseréje:');
  console.log(`     gh release upload ${tag} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --clobber ${attachArgs}`);
  console.log('');
  console.log('2) Letöltő oldal a Firebase Hostingra (csak a release/ mappa HTML-jei és version.json-a; az .exe nincs benne):');
  console.log('     npx firebase-tools@13 deploy --only hosting --project treeai-app');
  console.log('   (A firebase.json kizárja az *.exe, *.blockmap és latest.yml fájlokat, így a deploy nem bukik el a Spark csomag korlátján.)');
  console.log('');
  console.log('Letöltő oldal: ' + DOWNLOAD_PAGE_URL + ' · kiadások: ' + RELEASES_URL);
  return { version, exeName, attach, downloadUrl: exeHref, releaseUrl, releaseDir: RELEASE, distDir: DIST };
}

function main() { run(); }

if (require.main === module) main();
module.exports = { parseLatest, downloadUrlFor, run, RELEASES_URL, GITHUB_OWNER, GITHUB_REPO };
