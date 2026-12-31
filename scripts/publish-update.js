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
 *        release/index.html               → a TreeAI nyilvános főoldala (https://treeai-app.web.app/)
 *        release/privacy/index.html       → adatvédelmi szabályzat, magyar és angol (https://treeai-app.web.app/privacy/)
 *        release/privacy.html             → ugyanaz az oldal (a /privacy.html cím is működjön)
 *        release/treeai/index.html        → letöltő oldal (https://treeai-app.web.app/treeai/)
 *        release/treeai-updates/index.html→ ugyanez a https://treeai-app.web.app/treeai-updates/ címen
 *        release/treeai-updates/version.json → kis JSON-összefoglaló (verzió, fájl, méret, linkek)
 *        release/treeai-updates/android.json → a legfrissebb Android APK adatai (külön fájl; a version.json nem változik)
 *      A főoldal és az adatvédelmi szabályzat a dist/ nélkül is elkészíthető:
 *        node scripts/publish-update.js --static
 *      (ilyenkor csak ezt a három HTML-t írja a release/ mappába, a többi fájlt nem bántja).
 *      A Google OAuth engedélyező képernyő közzétételéhez (In production) kell egy nyilvános
 *      főoldal és egy nyilvános adatvédelmi szabályzat – ezért vannak itt.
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

/* ---------------------- Nyilvános főoldal és adatvédelmi szabályzat ---------------------- */
const CONTACT_EMAIL = 'mtf.1800s@gmail.com';
const PRIVACY_UPDATED_HU = '2026. december 30.';
const PRIVACY_UPDATED_EN = 'December 30, 2026';

/* A főoldal és az adatvédelmi oldal közös stílusa (ugyanaz a zöld-fehér világos/sötét téma). */
const STATIC_PAGE_CSS = `
  :root { color-scheme: light dark; --bg: #f4f2ec; --card: #fffdf8; --ink: #1f2a24; --muted: #5d6a62; --accent: #3c6550; --accent-ink: #fff; --border: #dcd8cc; }
  @media (prefers-color-scheme: dark) { :root { --bg: #171915; --card: #21241e; --ink: #ece8dc; --muted: #9a9587; --accent: #8bbca0; --accent-ink: #14211a; --border: #343930; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); display: flex; flex-direction: column; align-items: center; min-height: 100vh; padding: 24px; }
  .stack { display: flex; flex-direction: column; gap: 18px; width: 100%; max-width: 760px; }
  .card { width: 100%; background: var(--card); border: 1px solid var(--border); border-radius: 22px; padding: 30px 28px 26px; box-shadow: 0 18px 50px rgba(30, 40, 30, .12); }
  .leaf { width: 54px; height: 54px; border-radius: 16px; background: #7cc272; display: grid; place-items: center; margin-bottom: 16px; }
  h1 { font-size: 28px; margin: 0 0 8px; letter-spacing: -.4px; }
  h2 { font-size: 19px; margin: 0 0 10px; letter-spacing: -.2px; }
  h3 { font-size: 15.5px; margin: 20px 0 6px; letter-spacing: -.1px; }
  .sub { color: var(--muted); margin: 0 0 20px; font-size: 15px; line-height: 1.6; }
  .sub.small { font-size: 13px; margin: 0; }
  p, li { font-size: 14.5px; line-height: 1.65; }
  p { margin: 0 0 12px; }
  ul { margin: 8px 0 12px; padding-left: 20px; }
  li { margin-bottom: 6px; }
  a { color: var(--accent); }
  .actions { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 18px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; padding: 14px 22px; border-radius: 14px; background: var(--accent); color: var(--accent-ink); font-weight: 650; font-size: 15.5px; text-decoration: none; }
  .btn:hover { filter: brightness(1.06); }
  .btn-alt { background: transparent; color: var(--accent); border: 1.6px solid var(--accent); }
  .btn-alt:hover { filter: none; background: rgba(127, 160, 140, .12); }
  .meta { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; font-size: 12.5px; color: var(--muted); flex-wrap: wrap; }
  .foot { text-align: center; color: var(--muted); font-size: 12.5px; padding: 4px 0 10px; }
  .langs { display: flex; gap: 10px; font-size: 13px; margin-bottom: 4px; }
  .langs a { text-decoration: none; border: 1px solid var(--border); border-radius: 999px; padding: 4px 12px; }
  .box { border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; background: rgba(127, 160, 140, .08); margin: 14px 0; }
  .box p:last-child { margin-bottom: 0; }
  hr { border: 0; border-top: 1px solid var(--border); margin: 26px 0; }
  code { font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; background: rgba(127,127,127,.14); padding: 1px 5px; border-radius: 5px; }
`;

const LEAF_LOGO_SVG = '<svg viewBox="0 0 120 120" width="34" height="34"><path d="M60 18 C92 18 106 46 106 74 C106 98 88 110 60 110 C32 110 14 98 14 74 C14 46 28 18 60 18 Z" fill="#eef7e6" stroke="#2f6b48" stroke-width="5"/><circle cx="43" cy="58" r="11" fill="#fff" stroke="#2f6b48" stroke-width="4"/><circle cx="77" cy="58" r="11" fill="#fff" stroke="#2f6b48" stroke-width="4"/><circle cx="45" cy="59" r="5.4" fill="#1e2a22"/><circle cx="79" cy="59" r="5.4" fill="#1e2a22"/><path d="M60 20 C60 12 66 6 74 4 C74 12 68 19 60 20 Z" fill="#6cc47c" stroke="#2f6b48" stroke-width="4"/></svg>';

/** A nyilvános főoldal (https://treeai-app.web.app/). */
function buildHomePage() {
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TreeAI – asztali AI-platform és Android app</title>
<meta name="description" content="TreeAI: asztali AI-platform Windowson TreeBit asszisztenssel és TreeByte ügynökökkel, Google Workspace és más MCP Connectorokkal, valamint Android app a telefonra.">
<style>${STATIC_PAGE_CSS}</style>
</head>
<body>
  <div class="stack">
    <main class="card">
      <div class="leaf" aria-hidden="true">${LEAF_LOGO_SVG}</div>
      <h1>TreeAI</h1>
      <p class="sub">Asztali AI-platform Windowson: a <b>TreeBit</b> asszisztens és a <b>TreeByte</b> ügynökök saját memóriával, böngészővel, fájlszerkesztővel és eszközökkel – ugyanaz a TreeAI a telefonodon, Android appként.</p>
      <div class="actions">
        <a class="btn" href="/treeai/">TreeAI letöltése</a>
        <a class="btn btn-alt" href="/privacy/">Adatvédelmi szabályzat</a>
      </div>
      <div class="meta"><span>Windows telepítő (.exe) · Android app (.apk)</span><span>A legfrissebb kiadások a GitHubon</span></div>
    </main>
    <section class="card">
      <h2>Mit tud a TreeAI?</h2>
      <ul>
        <li><b>TreeBit és TreeByte</b>: beszélgetés, háttérfeladatok, terv mód, felvett műveletsorok (makrók), visszavonás, mappafigyelő, önellenőrzés és újrapróbálás.</li>
        <li><b>Connectors (MCP)</b>: több ezer távoli MCP-alkalmazás, köztük a Google Workspace (Gmail, Drive, Naptár, Docs, Sheets, Slides, Tasks, Chat, Meet, Keep, Névjegyzék) – elég bejelentkezni és engedélyezni.</li>
        <li><b>Jegyzetek, festés, fájltudás</b>: jegyzetek a laptopon és a telefonon ugyanazzal a szinkronkóddal, titkosítva.</li>
        <li><b>Távoli elérés</b>: a telefonról a laptop és a laptopról a telefon irányítható, az AI pedig eszközként is használhatja.</li>
        <li><b>Fájlmegnyitó</b>: szöveg, kód, kép, PDF, dokumentum, táblázat, prezentáció, hang, videó és archívumok (zip, rar, 7z) megnyitása, szerkesztése, mentése.</li>
      </ul>
      <p class="sub small">A TreeAI a saját eszközödön fut, a saját API-kulcsaidat használja; a titkok titkosított tárolóban vannak. Részletek: <a href="/privacy/">adatvédelmi szabályzat</a>.</p>
    </section>
    <section class="card">
      <h2>Kapcsolat</h2>
      <p>Kérdés, hiba, adattörlési kérelem: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
      <p class="sub small">TreeAI – saját projekt, magyar fejlesztés. A letöltő oldal: <a href="/treeai/">treeai-app.web.app/treeai/</a></p>
    </section>
    <div class="foot">© 2026 TreeAI · <a href="/treeai/">Letöltés</a> · <a href="/privacy/">Adatvédelmi szabályzat</a> · <a href="mailto:${CONTACT_EMAIL}">Kapcsolat</a></div>
  </div>
</body>
</html>
`;
}

/** Az adatvédelmi szabályzat (https://treeai-app.web.app/privacy/), magyar és angol nyelven egy oldalon. */
function buildPrivacyPage() {
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TreeAI – Adatvédelmi szabályzat / Privacy Policy</title>
<meta name="description" content="A TreeAI asztali és Android alkalmazás adatvédelmi szabályzata – magyar és angol nyelven.">
<style>${STATIC_PAGE_CSS}</style>
</head>
<body>
  <div class="stack">
    <main class="card">
      <div class="leaf" aria-hidden="true">${LEAF_LOGO_SVG}</div>
      <h1>Adatvédelmi szabályzat</h1>
      <p class="sub">TreeAI asztali alkalmazás (Windows) és TreeAI Android alkalmazás · Utolsó frissítés: ${esc(PRIVACY_UPDATED_HU)}</p>
      <div class="langs"><a href="#hu">Magyar</a><a href="#en">English</a></div>

      <section id="hu" lang="hu">
        <h2>Magyar</h2>
        <h3>1. Ki kezeli az adatokat?</h3>
        <p>A TreeAI a felhasználó saját számítógépén és telefonján futó alkalmazás. Az adatkezelő és a kapcsolattartó: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. A TreeAI nem üzemeltet saját hirdetési vagy elemző hálózatot, és nem ad el adatot.</p>

        <h3>2. A felhasználó eszközén tárolt adatok</h3>
        <p>A beszélgetések, ügynökök (TreeBit, TreeByte), jegyzetek, beállítások, megnyitott fájlok, memóriák és a mappafigyelő adatai elsősorban a felhasználó saját eszközén, az alkalmazás helyi adatkönyvtárában maradnak. A megnyitott fájlokat a TreeAI csak akkor olvassa vagy módosítja, ha a felhasználó megnyitja őket, vagy erre utasítást ad.</p>

        <h3>3. Firebase (treeai-app projekt)</h3>
        <p>A TreeAI a Google Firebase szolgáltatásait használja a <code>treeai-app</code> nevű projekten keresztül:</p>
        <ul>
          <li><b>Firebase Authentication</b>: a fiók létrehozása és bejelentkezés (Google-fiókkal vagy e-mail címmel és jelszóval) a bejelentkezési azonosító kezeléséhez;</li>
          <li><b>Cloud Firestore</b>: a jegyzet-felhőszinkron (<code>treeaiNotes</code>) – a jegyzetek tartalma a szinkronkódból származtatott kulccsal, végponttól végpontig titkosítva kerül a felhőbe, így a szerver a tartalmat nem tudja elolvasni; a távoli elérés átjárója (<code>treeaiRelay</code>) – a laptop és a telefon közötti üzenetek szintén titkosítva, a szobakulcs a párosításból származik; valamint a csoportos beszélgetések (<code>treeaiGroups</code>) ugyanilyen titkosított formátumban;</li>
          <li>a TreeAI Firebase-konfigurációja a beépített <code>treeai-app</code> projekthez van kötve, egyéni Firebase projekt nem adható meg.</li>
        </ul>
        <p>A Firebase szolgáltatásokat a Google nyújtja, a Google saját adatvédelmi szabályzata szerint (<a href="https://firebase.google.com/support/privacy" rel="noopener">firebase.google.com/support/privacy</a>).</p>

        <h3>4. Google Workspace Connectorok és a Google API-k</h3>
        <p>A Google-os Connectorok (Gmail, Google Drive, Google Naptár, Google Docs, Google Sheets, Google Slides, Google Tasks, Google Chat, Google Meet, Google Keep, Google Névjegyzék) <b>csak akkor működnek, ha a felhasználó bejelentkezik a Google-fiókjába, és engedélyt ad</b> a kért hozzáférési körökre (scope-okra). A bejelentkezés a Google saját engedélyező képernyőjén történik, a TreeAI a jelszót nem látja. A Google-tól kapott hozzáférési és frissítő token a készüléken, titkosított tárolóban marad. A Google szolgáltatásaiból származó adatokat a TreeAI <b>közvetlenül a Google szolgáltatásaival érintkezve</b> dolgozza fel, a felhasználó kérésére, és azokat harmadik félnek nem adja át, nem értékesíti és nem használja hirdetésre.</p>
        <div class="box">
          <p><b>Google API Services User Data Policy – Limited Use.</b> A TreeAI a Google API-król kapott felhasználói adatokat a <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener">Google API Services User Data Policy</a> (beleértve a <b>Limited Use</b> követelményeket) szerint használja. Az adat csak a felhasználó által kért funkció ellátásához kell; nem kerül továbbításra harmadik félnek, kivéve ha a felhasználó kifejezetten kéri, ha a jogszabály előírja, vagy ha az a biztonságos működéshez elengedhetetlen; nem használják hirdetésre és nem adják el; és a felhasználó bármikor visszavonhatja a hozzáférést.</p>
        </div>

        <h3>5. Külső AI-szolgáltatók</h3>
        <p>A TreeAI a felhasználó által megadott API-kulccsal működik külső AI-szolgáltatókkal (pl. OpenAI, Anthropic, Google Gemini, NVIDIA, DeepSeek, Groq, OpenRouter, Mistral, xAI, Together, Fireworks, Cerebras, Perplexity, helyi Ollama / LM Studio). A beszélgetés szövege és a kéréshez szükséges tartalom (pl. egy megnyitott fájl részlete vagy egy MCP-eszköz eredménye) <b>csak a felhasználó kérésére</b> és az adott szolgáltatóhoz megy el, azzal a szolgáltatóval, amelynek a kulcsát a felhasználó megadta. A TreeAI a saját szerverein nem tárol beszélgetést, és nem küld adatot olyan szolgáltatónak, amelyet a felhasználó nem állított be.</p>

        <h3>6. Titkok és API-kulcsok</h3>
        <p>Az API-kulcsok, az OAuth tokenek, a kliens-titkok és a jelszavak a készüléken, <b>titkosított tárolóban</b> (Windows DPAPI-vel védett tároló, illetve Android <code>AndroidKeyStore</code>-os titkosított tároló) vannak; nem kerülnek a felhőbe, naplóba vagy a felületre. A jelszavakat a TreeAI csak a bejelentkezéshez továbbítja a Firebase Authenticationnek.</p>

        <h3>7. Adatok megőrzése, törlése és a jogok</h3>
        <p>A helyi adatok addig maradnak a készüléken, amíg a felhasználó nem törli őket (vagy az alkalmazást el nem távolítja). A felhőbe került titkosított jegyzetek, átjáró-üzenetek és csoportos beszélgetések a felhasználó fiókjához tartoznak; a felhasználó bármikor törölheti őket az alkalmazásból, és <b>adattörlési kérelmet</b> küldhet a <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> címre – a kérést jóváhagyás után teljesítjük. A felhasználó kérheti az adataihoz való hozzáférést, azok helyesbítését és törlését is. A Google-fiókokhoz adott hozzájárulás a Google-fiók „Harmadik felekhez kapcsolt alkalmazások” oldalán bármikor visszavonható.</p>

        <h3>8. Gyermekek</h3>
        <p>A TreeAI nem 13 év alatti gyermekeknek készült, és nem gyűjt szándékosan tőlük adatot.</p>

        <h3>9. A szabályzat változásai</h3>
        <p>A szabályzat változásakor a lap tetején az „Utolsó frissítés” dátumát frissítjük.</p>

        <h3>10. Kapcsolat</h3>
        <p>Kérdés, észrevétel, adattörlési kérelem: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
      </section>

      <hr>

      <section id="en" lang="en">
        <h2>English</h2>
        <h3>1. Who is responsible?</h3>
        <p>TreeAI is an application that runs on the user's own computer and phone. Controller and contact: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. TreeAI has no advertising or analytics network of its own and does not sell data.</p>

        <h3>2. Data stored on the user's device</h3>
        <p>Conversations, agents (TreeBit, TreeByte), notes, settings, opened files, memories and folder-watcher data are stored primarily on the user's own device, in the application's local data directory. TreeAI reads or modifies an opened file only when the user opens it or asks it to.</p>

        <h3>3. Firebase (treeai-app project)</h3>
        <p>TreeAI uses Google Firebase services through the <code>treeai-app</code> project:</p>
        <ul>
          <li><b>Firebase Authentication</b>: account creation and sign-in (with Google or email and password) to manage the sign-in identity;</li>
          <li><b>Cloud Firestore</b>: note cloud sync (<code>treeaiNotes</code>) – note contents are end-to-end encrypted with a key derived from the sync code, so the server cannot read them; the remote-access relay (<code>treeaiRelay</code>) – messages between laptop and phone are encrypted too, with a room key derived from pairing; and group chats (<code>treeaiGroups</code>) in the same encrypted format;</li>
          <li>TreeAI's Firebase configuration is bound to the built-in <code>treeai-app</code> project; a custom Firebase project cannot be configured.</li>
        </ul>
        <p>Firebase services are provided by Google under Google's own privacy policy (<a href="https://firebase.google.com/support/privacy" rel="noopener">firebase.google.com/support/privacy</a>).</p>

        <h3>4. Google Workspace Connectors and Google APIs</h3>
        <p>The Google connectors (Gmail, Google Drive, Google Calendar, Google Docs, Google Sheets, Google Slides, Google Tasks, Google Chat, Google Meet, Google Keep, Google Contacts) <b>work only when the user signs in to their Google account and grants permission</b> for the requested scopes. Sign-in happens on Google's own consent screen; TreeAI never sees the password. Access and refresh tokens from Google stay on the device in encrypted storage. Data obtained from Google services is processed by TreeAI <b>directly with Google's services</b>, at the user's request, and is not transferred to third parties, sold or used for advertising.</p>
        <div class="box">
          <p><b>Google API Services User Data Policy – Limited Use.</b> TreeAI's use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener">Google API Services User Data Policy</a>, including the <b>Limited Use</b> requirements. Data is used only to provide the feature the user requested; it is not transferred to third parties except when the user explicitly asks for it, when required by law, or when necessary for secure operation; it is not used for advertising and not sold; and the user can revoke access at any time.</p>
        </div>

        <h3>5. External AI providers</h3>
        <p>TreeAI works with external AI providers (e.g. OpenAI, Anthropic, Google Gemini, NVIDIA, DeepSeek, Groq, OpenRouter, Mistral, xAI, Together, Fireworks, Cerebras, Perplexity, local Ollama / LM Studio) using the API key supplied by the user. The conversation text and the content needed for the request (e.g. part of an opened file or an MCP tool result) are sent <b>only at the user's request</b> to the provider whose key the user entered. TreeAI does not store conversations on its own servers and does not send data to a provider the user has not configured.</p>

        <h3>6. Secrets and API keys</h3>
        <p>API keys, OAuth tokens, client secrets and passwords are kept on the device in <b>encrypted storage</b> (Windows DPAPI-protected storage, and Android <code>AndroidKeyStore</code>-based encrypted storage); they are not sent to the cloud, to logs or to the interface. Passwords are forwarded only to Firebase Authentication for sign-in.</p>

        <h3>7. Retention, deletion and user rights</h3>
        <p>Local data stays on the device until the user deletes it (or uninstalls the app). Encrypted cloud notes, relay messages and group chats belong to the user's account; the user can delete them in the app at any time and may send a <b>data deletion request</b> to <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>, which we fulfil after verification. The user may also request access to, rectification of and erasure of their data. Consent granted to a Google account can be revoked at any time in the Google account's “Third-party apps” page.</p>

        <h3>8. Children</h3>
        <p>TreeAI is not intended for children under 13 and does not knowingly collect data from them.</p>

        <h3>9. Changes to this policy</h3>
        <p>When the policy changes, the “Last updated” date at the top of this page is updated.</p>

        <h3>10. Contact</h3>
        <p>Questions, feedback, data deletion requests: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>
      </section>

      <hr>
      <div class="foot"><a href="/">TreeAI főoldal</a> · <a href="/treeai/">Letöltés</a> · <a href="mailto:${CONTACT_EMAIL}">Kapcsolat</a></div>
    </main>
  </div>
</body>
</html>
`;
}

/**
 * A nyilvános főoldal és az adatvédelmi szabályzat kiírása a release/ mappába.
 * A dist/ mappától függetlenül működik (a `--static` mód és a run() is ezt használja).
 */
function writeStaticPages(releaseDir) {
  const RELEASE = releaseDir || DEFAULT_RELEASE;
  fs.mkdirSync(RELEASE, { recursive: true });
  const home = buildHomePage();
  const privacy = buildPrivacyPage();
  fs.writeFileSync(path.join(RELEASE, 'index.html'), home, 'utf8');
  fs.mkdirSync(path.join(RELEASE, 'privacy'), { recursive: true });
  fs.writeFileSync(path.join(RELEASE, 'privacy', 'index.html'), privacy, 'utf8');
  fs.writeFileSync(path.join(RELEASE, 'privacy.html'), privacy, 'utf8');
  // 0.4.1: WebPages betöltő oldal (https://treeai-app.web.app/pages/<pageId>)
  const pagesDir = path.join(RELEASE, 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });
  fs.writeFileSync(path.join(pagesDir, 'index.html'), buildPagesLoader(), 'utf8');
  return { home: path.join(RELEASE, 'index.html'), privacy: path.join(RELEASE, 'privacy', 'index.html'), privacyHtml: path.join(RELEASE, 'privacy.html'), pages: path.join(pagesDir, 'index.html') };
}

/**
 * 0.4.1 – TreeAI WebPages betöltő oldal.
 *
 * A https://treeai-app.web.app/pages/<pageId> címre érkező látogatót szolgálja ki: a Firestore-ból
 * (nyilvános olvasás, webes API-kulcs) letölti a treeaiPages/<pageId> dokumentumot és a hozzá tartozó
 * darabokat (chunks), összefűzi, majd egy sandboxolt <iframe srcdoc>-ba teszi. Így a közzétett oldalak
 * statikusak, ingyenes Hosting (Spark) csomagon is működnek, és nincs szükség Hosting REST API-ra.
 * A firebase.json a /pages/** útvonalat erre az egy fájlra irányítja (rewrite).
 */
function buildPagesLoader() {
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>TreeAI WebPages</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: #f4f7f3; color: #1d2a24; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .ta-shell { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .ta-card { max-width: 460px; width: 100%; background: #fff; border: 1px solid #dfe8e1; border-radius: 20px; padding: 28px 26px; box-shadow: 0 10px 34px rgba(31, 68, 48, .08); text-align: center; }
  .ta-logo { width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 15px; background: #eaf5e7; display: flex; align-items: center; justify-content: center; font-size: 26px; }
  .ta-card h1 { font-size: 21px; margin: 0 0 8px; letter-spacing: -0.01em; }
  .ta-card p { margin: 0 0 16px; color: #56675d; font-size: 15px; line-height: 1.55; }
  .ta-card button { appearance: none; border: 0; background: #2f6b48; color: #fff; font: inherit; font-weight: 600; padding: 10px 18px; border-radius: 11px; cursor: pointer; }
  .ta-card button:hover { background: #27593c; }
  .ta-card a.ta-link { display: inline-block; margin-top: 12px; color: #2f6b48; font-size: 14px; text-decoration: none; }
  .ta-card a.ta-link:hover { text-decoration: underline; }
  .ta-spin { width: 30px; height: 30px; margin: 0 auto 14px; border-radius: 50%; border: 3px solid #d7e6db; border-top-color: #2f6b48; animation: ta-spin .8s linear infinite; }
  @keyframes ta-spin { to { transform: rotate(360deg); } }
  #ta-frame { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; display: none; }
  @media (prefers-color-scheme: dark) {
    html, body { background: #101513; color: #e6efe9; }
    .ta-card { background: #18201c; border-color: #2a3831; }
    .ta-logo { background: #22332a; }
    .ta-card p { color: #a9b9af; }
    .ta-card a.ta-link { color: #8fcfa7; }
  }
</style>
</head>
<body>
<div id="ta-shell" class="ta-shell" aria-live="polite"></div>
<iframe id="ta-frame" title="TreeAI oldal" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock"></iframe>
<script>
(function () {
  'use strict';
  var PROJECT = 'treeai-app';
  var KEY = 'AIzaSyCw4vUbs9KDT4wMwtfyEK5zjB9XGe2Xqys';
  var COLL = 'treeaiPages';
  var BASE = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
  var shell = document.getElementById('ta-shell');
  var frame = document.getElementById('ta-frame');
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  }
  /* Az oldal azonosítója a /pages/<id> útvonalból, vagy ?id= / #id alakból. */
  function pageId() {
    try {
      var p = String(location.pathname || '');
      try { p = decodeURIComponent(p); } catch (e) {}
      var m = /^\\/pages\\/([^\\/]+)\\/?$/.exec(p);
      if (m && m[1] && m[1] !== 'index.html' && m[1] !== 'index.htm') return m[1];
      var q = /[?&]id=([^&#]+)/.exec(String(location.search || ''));
      if (q) { try { return decodeURIComponent(q[1]); } catch (e) { return q[1]; } }
      var h = /^#\\/?([^\\/?#]+)/.exec(String(location.hash || ''));
      if (h) { try { return decodeURIComponent(h[1]); } catch (e) { return h[1]; } }
    } catch (e) {}
    return '';
  }
  function show(html) { shell.innerHTML = html; shell.style.display = 'flex'; frame.style.display = 'none'; }
  function loadingCard(text) {
    return '<div class="ta-card"><div class="ta-spin"></div><h1>Betöltés…</h1><p>' + esc(text || 'Az oldal tartalma épp letöltődik.') + '</p></div>';
  }
  function infoCard() {
    return '<div class="ta-card"><div class="ta-logo">🌐</div><h1>TreeAI WebPages</h1>' +
      '<p>Ez a TreeAI közzétett oldalainak betöltője. Minden oldal saját címen érhető el, például: <b>/pages/kertinaplo-a3f9</b>.</p>' +
      '<p>A saját oldalaidat a TreeAI asztali app Oldalak panelén készítheted és teheted közzé.</p>' +
      '<a class="ta-link" href="/">TreeAI főoldal</a></div>';
  }
  function fail(title, text, canRetry) {
    show('<div class="ta-card"><div class="ta-logo">🍃</div><h1>' + esc(title) + '</h1><p>' + esc(text) + '</p>' +
      (canRetry ? '<button id="ta-retry" type="button">Újrapróbálás</button>' : '') +
      '<br><a class="ta-link" href="/">TreeAI főoldal</a></div>');
    var b = document.getElementById('ta-retry');
    if (b) b.addEventListener('click', function () { load(); });
  }
  function fval(v) {
    if (!v || typeof v !== 'object') return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return !!v.booleanValue;
    return null;
  }
  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, ok: r.ok, body: j }; });
    });
  }
  function load() {
    var id = pageId();
    if (!id) { document.title = 'TreeAI WebPages'; show(infoCard()); return; }
    document.title = 'Betöltés… – TreeAI WebPages';
    show(loadingCard());
    getJson(BASE + '/' + COLL + '/' + encodeURIComponent(id) + '?key=' + KEY).then(function (res) {
      if (res.status === 404 || !res.body || !res.body.fields) {
        fail('Az oldal nem található', 'Ezen a címen nincs közzétett TreeAI oldal (/pages/' + id + '). Ellenőrizd a címet, vagy kérd meg a készítőjét, hogy tegye közzé.', false);
        return null;
      }
      if (!res.ok) {
        fail('Hiba történt a betöltéskor', 'A Firestore ' + res.status + ' hibát adott. Próbáld újra kicsit később.', true);
        return null;
      }
      var f = res.body.fields;
      var title = String(fval(f.title) || 'TreeAI oldal');
      var published = fval(f.published);
      if (published === false) {
        fail('Az oldal jelenleg nem elérhető', 'A tulajdonos visszavonta a közzétételt. Ha a tiéd, a TreeAI Oldalak panelén újra közzéteheted.', false);
        return null;
      }
      return getJson(BASE + '/' + COLL + '/' + encodeURIComponent(id) + '/chunks?key=' + KEY + '&pageSize=300').then(function (cr) {
        if (!cr.ok || !cr.body || !Array.isArray(cr.body.documents)) {
          fail('Hiba történt a betöltéskor', 'Az oldal tartalma nem érhető el (HTTP ' + cr.status + ').', true);
          return;
        }
        var parts = cr.body.documents.map(function (d) {
          var ff = (d && d.fields) || {};
          return { i: Number(fval(ff.i) || 0), data: String(fval(ff.data) || '') };
        }).sort(function (a, b) { return a.i - b.i; });
        var html = parts.map(function (p) { return p.data; }).join('');
        if (!html) { fail('Az oldal üres', 'A közzétett oldal tartalma üres.', false); return; }
        document.title = title + ' – TreeAI WebPages';
        frame.addEventListener('load', function () { frame.style.display = 'block'; shell.style.display = 'none'; }, { once: true });
        frame.srcdoc = html;
      });
    }).catch(function (err) {
      fail('Nincs kapcsolat', 'Az oldal betöltéséhez internetkapcsolat kell (' + String((err && err.message) || err) + ').', true);
    });
  }
  load();
})();
</script>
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
  // A gyökér címen (https://treeai-app.web.app/) a TreeAI nyilvános főoldala van,
  // a /privacy/ címen pedig az adatvédelmi szabályzat (a Google OAuth ellenőrzéséhez kell).
  writeStaticPages(RELEASE);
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
  console.log('    release/index.html (főoldal), release/privacy/index.html és release/privacy.html (adatvédelmi szabályzat),');
  console.log('    release/treeai/index.html, release/treeai-updates/index.html, release/treeai-updates/version.json, release/treeai-updates/android.json');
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
  // --static: csak a nyilvános főoldal és az adatvédelmi szabályzat (dist/ nélkül, a többi fájl érintetlen).
  if (process.argv.includes('--static')) {
    const out = writeStaticPages(DEFAULT_RELEASE);
    console.log('[TreeAI] Nyilvános oldalak kész:');
    console.log('  főoldal:            https://treeai-app.web.app/            → ' + out.home);
    console.log('  adatvédelmi oldal:  https://treeai-app.web.app/privacy/   → ' + out.privacy);
    console.log('                      https://treeai-app.web.app/privacy.html → ' + out.privacyHtml);
    console.log('  A többi release/ fájl (letöltő oldal, version.json, android.json) érintetlen maradt.');
    return;
  }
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
  parseLatest, downloadUrlFor, run, buildPage, buildHomePage, buildPrivacyPage, writeStaticPages, buildPagesLoader, CONTACT_EMAIL,
  RELEASES_URL, RELEASES_API, GITHUB_OWNER, GITHUB_REPO,
  androidVersionOf, cmpVersion, pickAndroidAsset, androidAssetFromReleases, fetchAndroidApk, normalizeAndroid
};
