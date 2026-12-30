'use strict';
/*
 * TreeAI – a kész Windows telepítő kiadásának előkészítése (GitHub Releases + letöltő oldal).
 *
 * Futtatás a `npm run dist` (Windows gépen vagy GitHub Actionsben) UTÁN:
 *   npm run publish:update
 *
 * Mit tesz?
 *   1. A dist/ mappából kiolvassa a latest.yml-t (verzió, telepítő neve, méret).
 *   2. Lekérdezi a GitHubról a legfrissebb Android APK-t (TreeAI-Android-x.y.z.apk) a kiadások
 *      mellékletei közül, és a letöltő oldalra beteszi az „Android app letöltése” szekciót
 *      (a legfrissebb APK verziójával és linkjével). Ha a lekérdezés nem megy, a szekció egy
 *      általános, a GitHub kiadásokra mutató gombbal jelenik meg – az oldal akkor is elkészül.
 *   3. Összeállítja a letöltő oldalt a release/ mappába – CSAK a Firebase Hostingra való fájlokat:
 *        release/index.html               → átirányítás a /treeai/ oldalra
 *        release/treeai/index.html        → letöltő oldal (https://treeai-app.web.app/treeai/)
 *        release/treeai-updates/index.html→ ugyanez a https://treeai-app.web.app/treeai-updates/ címen
 *        release/treeai-updates/version.json → kis JSON-összefoglaló (verzió, fájl, méret, linkek)
 *        release/treeai-updates/android.json → a legfrissebb Android APK adatai (külön fájl; a version.json nem változik)
 *      A Windows letöltő gomb a GitHub Releases legutóbbi kiadásának letöltő linkjére mutat:
 *        https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-x.y.z.exe
 *      Az Android gomb ugyanígy: …/releases/latest/download/TreeAI-Android-a.b.c.apk
 *      A version.json szerkezete VÁLTOZATLAN (ugyanazok a kulcsok), így a laptopos frissítő
 *      és a régi oldalak nem törnek el tőle.
 *   4. A telepítőt, a .blockmap-ot és a latest.yml-t NEM másolja a release/ mappába: ezek a
 *      GitHub Release mellékletei (a dist/ mappában vannak, onnan kell feltölteni).
 *   5. Kiírja a feltöltéshez szükséges gh release create (illetve létező kiadásnál gh release upload)
 *      parancsot, és a Hosting deploy parancsát.
 *
 * A telepített TreeAI az induláskor és 6 óránként a GitHub Releases legutóbbi kiadását nézi
 * (latest.yml); ha ott nagyobb verziószám szerepel, automatikusan letölti, és a következő
 * induláskor telepíti. Ezért a verziószámot minden kiadás előtt növelni kell a package.json-ban
 * (pl. 0.3.2 → 0.3.3).
 *
 * Miért nem a Firebase Hostingon van az .exe? A Firebase Hosting ingyenes (Spark) csomagja nem
 * enged végrehajtható fájlt feltölteni („Executable files are forbidden on the Spark billing plan”).
 * A Hostingon ezért csak a letöltő oldal (HTML + version.json + android.json) van, a telepítő a GitHub Release-en.
 * Ugyanez igaz az APK-ra is: az is a GitHub Release-en van, nem a Hostingon.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_DIST = path.join(ROOT, 'dist');
const DEFAULT_RELEASE = path.join(ROOT, 'release');
const GITHUB_OWNER = 'Noel-Mtf';
const GITHUB_REPO = 'treeai';
const RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const DOWNLOAD_PAGE_URL = 'https://treeai-app.web.app/treeai/';
const ANDROID_RE = /^TreeAI-Android-(\d+\.\d+\.\d+)\.apk$/;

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

/* --------------------------- Android APK a kiadásokból --------------------------- */
/** Az APK nevéből a verzió (pl. TreeAI-Android-1.0.1.apk → 1.0.1), egyébként üres szöveg. */
function androidVersionOf(name) {
  const m = ANDROID_RE.exec(String(name || '').trim());
  return m ? m[1] : '';
}
function cmpVersion(a, b) {
  const pa = String(a).split('.').map((x) => Number(x) || 0);
  const pb = String(b).split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}
/**
 * A legfrissebb Android APK kiválasztása egy névlistából (tiszta függvény).
 * Csak a TreeAI-Android-x.y.z.apk neveket veszi figyelembe, a legnagyobb verziót adja vissza.
 */
function pickAndroidAsset(names) {
  let best = null;
  for (const n of Array.isArray(names) ? names : []) {
    const name = String(n || '').trim();
    const version = androidVersionOf(name);
    if (!version) continue;
    if (!best || cmpVersion(version, best.version) > 0) best = { name, version };
  }
  if (!best) return null;
  return {
    ...best,
    url: `${RELEASES_URL}/latest/download/${encodeURIComponent(best.name)}`,
    directUrl: '', tag: '', releaseUrl: RELEASES_URL
  };
}
/**
 * A GitHub kiadások listájából (API JSON tömb) a legfrissebb Android APK kiválasztása.
 * Visszaad: { name, version, tag, url (latest/download), directUrl (a tag pontos linkje), releaseUrl } vagy null.
 */
function androidAssetFromReleases(releases) {
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    // A draft/prerelease kiadás melléklete nem publikus latest/download célpont.
    // Már a választás előtt szűrjük, különben egy nagyobb, nem publikus APK
    // elnyomhatná a kisebb, de ténylegesen letölthető kiadást.
    if (!r || r.draft || r.prerelease || !Array.isArray(r.assets)) continue;
    for (const a of r.assets) {
      const name = String((a && a.name) || '').trim();
      const version = androidVersionOf(name);
      if (!version) continue;
      if (!best || cmpVersion(version, best.version) > 0) best = { name, version, tag: String(r.tag_name || '') };
    }
  }
  if (!best) return null;
  const tag = best.tag;
  return {
    name: best.name,
    version: best.version,
    tag,
    url: `${RELEASES_URL}/latest/download/${encodeURIComponent(best.name)}`,
    directUrl: tag ? `${RELEASES_URL}/download/${encodeURIComponent(tag)}/${encodeURIComponent(best.name)}` : '',
    releaseUrl: tag ? `${RELEASES_URL}/tag/${encodeURIComponent(tag)}` : RELEASES_URL
  };
}
/**
 * A legfrissebb APK lekérdezése a GitHub API-ról (max. 30 legutóbbi kiadás).
 * Soha nem dob hibát: ha nem megy (nincs internet, sebességkorlát), null az eredmény.
 * httpGet injektálható a teszthez.
 */
async function fetchAndroidApk({ token, timeoutMs = 6000, httpGet, apiUrl = RELEASES_API } = {}) {
  const get = httpGet || require('../src/main/relay').httpRequest;
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'TreeAI-publish-update' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await get(`${apiUrl}?per_page=30`, { method: 'GET', headers, timeoutMs });
    if (!res || res.status !== 200) return null;
    const list = JSON.parse(res.text || '[]');
    return androidAssetFromReleases(list);
  } catch (_) { return null; }
}
/** Az android paraméter egységesítése: név szöveg, részleges objektum vagy null. */
function normalizeAndroid(a) {
  if (!a) return null;
  if (typeof a === 'string') return pickAndroidAsset([a]);
  if (typeof a === 'object' && a.name) {
    const base = pickAndroidAsset([a.name]);
    if (!base) return null;
    const tag = String(a.tag || '');
    return {
      ...base,
      version: androidVersionOf(a.name),
      tag,
      url: a.url || base.url,
      directUrl: a.directUrl || (tag ? `${RELEASES_URL}/download/${encodeURIComponent(tag)}/${encodeURIComponent(base.name)}` : ''),
      releaseUrl: a.releaseUrl || (tag ? `${RELEASES_URL}/tag/${encodeURIComponent(tag)}` : RELEASES_URL)
    };
  }
  return null;
}

/** A letöltő oldal HTML-je. */
function buildPage({ version, exeName, size, dateStr, exeHref, apk }) {
  const androidCard = apk
    ? `    <section class="card android" id="android">
      <div class="android-head">
        <div class="leaf android-leaf" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#1f3a2a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.6"/><path d="M10.5 18.5h3"/><path d="M9.2 6.2h5.6"/></svg></div>
        <div>
          <h2>TreeAI Android</h2>
          <p class="sub small">Ugyanaz a TreeAI a telefonodon: TreeBit és TreeByte, jegyzetek felhőszinkronnal és távoli elérés a laptopról.</p>
        </div>
      </div>
      <a class="btn btn-alt" href="${esc(apk.url)}" download>
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/></svg>
        Android app letöltése (.apk)
      </a>
      <div class="meta"><span>${esc(apk.name)}</span><span>v${esc(apk.version)} · Android 8.0 vagy újabb</span></div>
      <div class="more">${apk.directUrl && apk.tag ? `<a href="${esc(apk.directUrl)}">Közvetlen APK link (${esc(apk.tag)})</a> · ` : ''}<a href="${esc(apk.releaseUrl || RELEASES_URL)}">Android kiadás a GitHubon</a></div>
      <div class="note small">
        <b>Telepítés a telefonra:</b> engedélyezd az „Ismeretlen forrásból származó alkalmazások” telepítését, majd nyisd meg a letöltött APK-t. A jegyzetek a laptopon és a telefonon ugyanazzal a szinkronkóddal egyeznek (Beállítások → Jegyzetek → Felhőszinkron).
      </div>
    </section>
`
    : `    <section class="card android" id="android">
      <div class="android-head">
        <div class="leaf android-leaf" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#1f3a2a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.6"/><path d="M10.5 18.5h3"/><path d="M9.2 6.2h5.6"/></svg></div>
        <div>
          <h2>TreeAI Android</h2>
          <p class="sub small">Ugyanaz a TreeAI a telefonodon: TreeBit és TreeByte, jegyzetek felhőszinkronnal és távoli elérés a laptopról.</p>
        </div>
      </div>
      <a class="btn btn-alt" href="${esc(RELEASES_URL)}" download>
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/></svg>
        Android app letöltése
      </a>
      <div class="meta"><span>TreeAI-Android-x.y.z.apk</span><span>A legfrissebb APK a GitHub kiadások között</span></div>
      <div class="more"><a href="${esc(RELEASES_URL)}">Kiadások a GitHubon</a></div>
      <div class="note small">
        <b>Telepítés a telefonra:</b> a GitHub kiadások közül töltsd le a legfrissebb <code>TreeAI-Android-x.y.z.apk</code> fájlt, engedélyezd az „Ismeretlen forrásból származó alkalmazások” telepítését, majd nyisd meg. A jegyzetek a laptopon és a telefonon ugyanazzal a szinkronkóddal egyeznek.
      </div>
    </section>
`;
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TreeAI ${esc(version)} letöltése</title>
<meta name="description" content="TreeAI letöltése – Windows telepítő (.exe) és Android app (.apk)">
<style>
  :root { color-scheme: light dark; --bg: #f4f2ec; --card: #fffdf8; --ink: #1f2a24; --muted: #5d6a62; --accent: #3c6550; --accent-ink: #fff; --border: #dcd8cc; }
  @media (prefers-color-scheme: dark) { :root { --bg: #171915; --card: #21241e; --ink: #ece8dc; --muted: #9a9587; --accent: #8bbca0; --accent-ink: #14211a; --border: #343930; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); display: flex; flex-direction: column; align-items: center; min-height: 100vh; padding: 24px; }
  .stack { display: flex; flex-direction: column; gap: 18px; width: 100%; max-width: 520px; }
  .card { width: 100%; max-width: 520px; background: var(--card); border: 1px solid var(--border); border-radius: 22px; padding: 30px 28px 26px; box-shadow: 0 18px 50px rgba(30, 40, 30, .12); }
  .leaf { width: 54px; height: 54px; border-radius: 16px; background: #7cc272; display: grid; place-items: center; margin-bottom: 16px; }
  h1 { font-size: 24px; margin: 0 0 6px; letter-spacing: -.3px; }
  h2 { font-size: 19px; margin: 0 0 5px; letter-spacing: -.2px; }
  .sub { color: var(--muted); margin: 0 0 22px; font-size: 14.5px; line-height: 1.55; }
  .sub.small { font-size: 13px; margin: 0; }
  .btn { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; padding: 15px 18px; border-radius: 14px; background: var(--accent); color: var(--accent-ink); font-weight: 650; font-size: 16px; text-decoration: none; margin-top: 18px; }
  .btn:hover { filter: brightness(1.06); }
  .btn-alt { background: transparent; color: var(--accent); border: 1.6px solid var(--accent); }
  .btn-alt:hover { filter: none; background: rgba(127, 160, 140, .12); }
  .meta { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; font-size: 12.5px; color: var(--muted); flex-wrap: wrap; }
  .more { margin-top: 8px; font-size: 12.5px; }
  .more a { color: var(--accent); }
  .note { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); line-height: 1.6; }
  .note.small { margin-top: 16px; padding-top: 13px; font-size: 12.5px; }
  .note b { color: var(--ink); }
  .android-head { display: flex; gap: 14px; align-items: flex-start; }
  .leaf.android-leaf { width: 48px; height: 48px; border-radius: 14px; background: #a8d8a0; flex-shrink: 0; margin-bottom: 0; }
  ol { margin: 8px 0 0; padding-left: 20px; }
  li { margin-bottom: 4px; }
  code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: rgba(127,127,127,.14); padding: 1px 5px; border-radius: 5px; }
</style>
</head>
<body>
  <div class="stack">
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
${androidCard}  </div>
</body>
</html>
`;
}

/**
 * A kiadás előkészítése. A mappák felülírhatók (a teszthez).
 * android: undefined → a TREEAI_ANDROID_APK környezeti változóból (ha van), különben általános Android szekció;
 *          null → általános Android szekció; { name, tag?, url? } vagy 'TreeAI-Android-1.0.1.apk' → az adott APK.
 */
function run({ distDir, releaseDir, android } = {}) {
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

  // A legfrissebb Android APK (a letöltő oldal Android szekciójához). Az android paraméter felülírja a környezetet.
  const apk = android !== undefined ? normalizeAndroid(android) : normalizeAndroid(process.env.TREEAI_ANDROID_APK || null);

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
  const html = buildPage({ version, exeName, size, dateStr, exeHref, apk });
  fs.writeFileSync(path.join(OUT, 'index.html'), html, 'utf8');
  // Ugyanez a letöltő oldal külön mappában is (a Hosting treeai/ útvonalára: https://treeai-app.web.app/treeai/).
  fs.writeFileSync(path.join(PAGE_DIR, 'index.html'), html, 'utf8');
  // A hosting gyökere (https://treeai-app.web.app/) a letöltő oldalra irányít.
  fs.writeFileSync(path.join(RELEASE, 'index.html'),
    '<!doctype html>\n<html lang="hu">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="refresh" content="0; url=./treeai/">\n<title>TreeAI letöltése</title>\n</head>\n<body>\n<p><a href="./treeai/">TreeAI letöltése</a></p>\n</body>\n</html>\n', 'utf8');
  // A letöltő oldal kis JSON-összefoglalója (kézi ellenőrzéshez, pl. böngészőből).
  // 0.3.3: a kulcsok VÁLTOZATLANOK (a laptopos frissítő és a régi oldalak ezt olvassák) – az Android
  // adat nem kerül bele, az a HTML-ben van.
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
  // Az Android adat külön fájlban (a version.json kulcsaihoz nem nyúlunk, hogy a laptopos frissítő ne törjön el).
  fs.writeFileSync(path.join(OUT, 'android.json'), JSON.stringify({
    available: !!apk,
    name: apk ? apk.name : '',
    version: apk ? apk.version : '',
    tag: apk ? (apk.tag || '') : '',
    url: apk ? apk.url : RELEASES_URL,
    directUrl: apk ? (apk.directUrl || '') : '',
    releaseUrl: apk ? (apk.releaseUrl || RELEASES_URL) : RELEASES_URL,
    downloadPage: DOWNLOAD_PAGE_URL
  }, null, 2) + '\n', 'utf8');

  const attachArgs = attach.map((f) => 'dist/' + f).join(' ');
  console.log(`[TreeAI] Kiadás előkészítve – verzió: ${version} · telepítő: ${exeName} (${fmtSize(size)})`);
  if (apk) console.log(`  Android: ${apk.name} (v${apk.version}) → ${apk.url}${apk.tag ? ' · közvetlen: ' + apk.directUrl : ''}`);
  else console.log('  Android: a legfrissebb APK nem ismert most – a letöltő oldalon általános Android gomb (GitHub kiadások) lesz.');
  console.log('  Letöltő oldal (Firebase Hostingra való fájlok a release/ mappában):');
  console.log('    release/index.html, release/treeai/index.html, release/treeai-updates/index.html, release/treeai-updates/version.json, release/treeai-updates/android.json');
  console.log('  A letöltő gomb linkje: ' + exeHref);
  console.log('');
  console.log('1) GitHub Release – a telepítő, a blockmap és a latest.yml a dist/ mappából kerül a kiadás mellé:');
  console.log(`     gh release create ${tag} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --title "TreeAI ${version}" --notes "TreeAI ${version} – Windows telepítő (automatikus frissítés a GitHub Releases-ről)." --latest ${attachArgs}`);
  console.log(`   A kiadás megjegyzése a CHANGELOG.md-ből: node scripts/release-notes.js --version ${version} --out release-notes.md, majd a parancsban --notes-file release-notes.md (a workflow ezt magától teszi).`);
  console.log('   Ha a kiadás már létezik, a fájlok cseréje:');
  console.log(`     gh release upload ${tag} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --clobber ${attachArgs}`);
  if (apk) {
    console.log('   Az Android gomb a legutóbbi kiadásra mutat (…/releases/latest/download/' + apk.name + '), ezért a legfrissebb APK-t');
    console.log('   az új kiadásba is át kell tenni (a workflow ezt magától megteszi):');
    console.log(`     gh release download ${apk.tag || '<android kiadás tagje>'} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --pattern ${apk.name} --dir . --clobber`);
    console.log(`     gh release upload ${tag} --repo ${GITHUB_OWNER}/${GITHUB_REPO} --clobber ${apk.name}`);
  }
  console.log('');
  console.log('2) Letöltő oldal a Firebase Hostingra (csak a release/ mappa HTML-jei, version.json-a és android.json-ja; az .exe és az .apk nincs benne):');
  console.log('     npx firebase-tools@13 deploy --only hosting --project treeai-app');
  console.log('   (A firebase.json kizárja az *.exe, *.blockmap és latest.yml fájlokat, így a deploy nem bukik el a Spark csomag korlátján.)');
  console.log('');
  console.log('Letöltő oldal: ' + DOWNLOAD_PAGE_URL + ' · kiadások: ' + RELEASES_URL);
  return { version, exeName, attach, downloadUrl: exeHref, releaseUrl, releaseDir: RELEASE, distDir: DIST, android: apk };
}

async function main() {
  let apk = null;
  const envApk = String(process.env.TREEAI_ANDROID_APK || '').trim();
  if (envApk) apk = normalizeAndroid(envApk);
  else {
    apk = await fetchAndroidApk({ token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN });
    if (!apk) console.warn('[TreeAI] Az Android APK-t most nem sikerült lekérdezni a GitHubról – a letöltő oldalon általános Android gomb lesz (a GitHub kiadásokra mutat).');
  }
  run({ android: apk });
}

if (require.main === module) main();
module.exports = {
  parseLatest, downloadUrlFor, run, buildPage, RELEASES_URL, RELEASES_API, GITHUB_OWNER, GITHUB_REPO,
  androidVersionOf, cmpVersion, pickAndroidAsset, androidAssetFromReleases, fetchAndroidApk, normalizeAndroid
};
