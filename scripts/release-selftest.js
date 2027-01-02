'use strict';
/*
 * Kiadás önteszt (11. kör, 0.3.7): a telepítő és az automatikus frissítés forrása a GitHub Releases
 * (Noel-Mtf/treeai); a Firebase Hostingon csak a letöltő oldal (HTML + version.json) van.
 * Ellenőrzi a package.json publish beállítását, a workflow-t, a firebase.json ignore-t, a
 * dist.js-t (nem írja felül genericre), az updater alapértelmezett csatornáját, és egy próba
 * kiadással (hamis dist/ mappa) a publish-update kimenetét.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 1. Verzió és a build publish beállítása: GitHub Releases (Noel-Mtf/treeai) */
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
// A verziót nem beégetve várjuk: a package.json, a package-lock és a CHANGELOG legfelső
// szakasza mindig ugyanaz legyen (így minden kiadási körben ez az önteszt marad az egyezés őre).
const VER = pkg.version;
assert.ok(/^0\.\d+\.\d+$/.test(VER), 'a verzió 0.x.y alakú (most: ' + VER + ')');
assert.strictEqual(lock.version, VER, 'a package-lock verziója is ' + VER);
assert.strictEqual(lock.packages[''].version, VER, 'a package-lock gyökér verziója is ' + VER);
assert.ok(pkg.build && pkg.build.publish, 'van build.publish');
assert.strictEqual(pkg.build.publish.provider, 'github', 'a publish provider github');
assert.strictEqual(pkg.build.publish.owner, 'Noel-Mtf');
assert.strictEqual(pkg.build.publish.repo, 'treeai');
assert.strictEqual(pkg.build.publish.releaseType, 'release');
assert.strictEqual(pkg.build.publish.channel, 'latest');

/* 2. A workflow: írási jog, GitHub Release a gh CLI-val, Hosting csak a HTML-ekre, szolgáltatásfiók */
const wfText = read('.github/workflows/release-windows.yml');
const wf = yaml.load(wfText);
assert.strictEqual(wf.permissions && wf.permissions.contents, 'write', 'a workflow-nak contents: write joga van');
const job = wf.jobs['build-windows'];
assert.ok(job, 'van build-windows job');
assert.ok(/windows-latest/.test(job['runs-on']));
for (const k of ['GOOGLE_CLIENT_SECRET', 'GOOGLE_MCP_CLIENT_ID', 'GOOGLE_MCP_CLIENT_SECRET', 'FIREBASE_SERVICE_ACCOUNT', 'FIREBASE_TOKEN', 'GH_TOKEN']) {
  assert.ok(job.env && job.env[k] !== undefined, 'a workflow env-je tartalmazza: ' + k);
}
assert.ok(!/TREEAI_UPDATE_URL/.test(wfText), 'a workflow nem állít be TREEAI_UPDATE_URL-t (a GitHub-os beállítás marad)');
const stepNames = job.steps.map((s) => s.name || s.uses || '').join(' | ');
assert.ok(/npm run dist/.test(wfText) && /npm run publish:update/.test(wfText), 'a workflow lefuttatja a dist és publish:update parancsot');
assert.ok(/gh release create\s+\$tag\s+--repo\s+Noel-Mtf\/treeai/.test(wfText), 'a workflow gh release create paranccsal készít kiadást a Noel-Mtf/treeai repóban');
assert.ok(/gh release upload\s+\$tag\s+--repo\s+Noel-Mtf\/treeai\s+--clobber/.test(wfText), 'létező kiadásnál gh release upload --clobber');
assert.ok(/--latest/.test(wfText) && /--title\s+"TreeAI \$v"/.test(wfText), 'a kiadás a legutóbbi (latest) lesz, címmel');
assert.ok(wfText.includes('dist/latest.yml') && wfText.includes('TreeAI-Setup-$v.exe') && wfText.includes('.blockmap'), 'a kiadáshoz a latest.yml, az exe és a blockmap kerül');
assert.ok(/GOOGLE_APPLICATION_CREDENTIALS/.test(wfText) && /FIREBASE_SERVICE_ACCOUNT/.test(wfText), 'a Hosting deploy a FIREBASE_SERVICE_ACCOUNT szolgáltatásfiókból');
assert.ok(/WriteAllText\(\$sa, \$env:FIREBASE_SERVICE_ACCOUNT/.test(wfText), 'a szolgáltatásfiók JSON fájlba írása');
assert.ok(/deploy --only hosting --project treeai-app/.test(wfText), 'Hosting deploy a treeai-app projektre');
assert.ok(/FIREBASE_SERVICE_ACCOUNT == '' && env\.FIREBASE_TOKEN != ''/.test(wfText), 'a FIREBASE_TOKEN-es ág csak a szolgáltatásfiók nélkül fut');
assert.ok(/if-no-files-found:\s*error/.test(wfText), 'az artifact feltöltés hibázik, ha hiányzik egy fájl');
assert.ok(/uploads?.*release\/treeai\/index\.html|release\/treeai\/index\.html/.test(wfText), 'az artifact a letöltő oldalt is tartalmazza');
assert.ok(/workflow_dispatch/.test(wfText), 'kézzel indítható');
// 0.3.7: a kiadás megjegyzése a CHANGELOG.md-ből (--notes-file), hiányzó szakasznál egysoros megjegyzés;
// létező kiadásnál a megjegyzés is frissül; a régi v0.3.0–v0.3.2 kiadásokhoz a workflow nem nyúl.
assert.ok(fs.existsSync(path.join(ROOT, 'CHANGELOG.md')), 'van CHANGELOG.md a projektben');
const changelogText = read('CHANGELOG.md');
const firstHeading = (changelogText.split(/\r?\n/).find((l) => /^##\s+/.test(l)) || '');
assert.ok(new RegExp('^##\\s+' + VER.replace(/\./g, '\\.') + '(?=\\s|$|[-–—:(])').test(firstHeading), 'a CHANGELOG.md legfelső verziószakasza a ' + VER + ' (van: ' + firstHeading.trim() + ')');
assert.ok(/node scripts\/release-notes\.js --version \$v --out \$notesFile/.test(wfText), 'a workflow a release-notes.js-szel szedi ki a verzió szakaszát');
assert.ok(/gh release create \$tag --repo Noel-Mtf\/treeai --title "TreeAI \$v" --notes-file \$notesFile --latest @files/.test(wfText), 'új kiadásnál a gh release create --notes-file-t használ');
assert.ok(/gh release create \$tag --repo Noel-Mtf\/treeai --title "TreeAI \$v" --notes \$fallbackNotes --latest @files/.test(wfText), 'hiányzó változáslista esetén egysoros megjegyzésre esik vissza');
assert.ok(/gh release edit \$tag --repo Noel-Mtf\/treeai --notes-file \$notesFile/.test(wfText), 'létező kiadásnál a gh release edit --notes-file frissíti a megjegyzést');
assert.ok(/gh release edit \$tag --repo Noel-Mtf\/treeai --notes \$fallbackNotes/.test(wfText), 'létező kiadásnál is van egysoros megjegyzés fallback');
assert.ok(!/gh release (?:edit|create)[^\n]*v0\.3\.[012](?:\s|$|")/.test(wfText), 'a workflow nem nyúl a régi v0.3.0–v0.3.2 kiadások megjegyzéséhez');
assert.ok(/release\/treeai-updates\/android\.json/.test(wfText), 'az artifact a külön android.json fájlt is tartalmazza');

/* 3. firebase.json: az .exe, .blockmap és latest.yml nem kerül a Hostingra */
const fb = JSON.parse(read('firebase.json'));
const ignore = (fb.hosting && fb.hosting.ignore) || [];
for (const pat of ['**/*.exe', '**/*.blockmap', '**/latest.yml']) {
  assert.ok(ignore.includes(pat), 'a firebase.json ignore tartalmazza: ' + pat);
}
/* 3/b. a /privacy útvonalak és a főoldal no-cache fejléce (a Google OAuth ellenőrzéséhez mindig friss legyen) */
const fbHeaders = (fb.hosting && fb.hosting.headers) || [];
const headerSrc = fbHeaders.map((h) => h.source);
for (const src of ['/privacy/**', '/privacy.html', '/treeai/**', '/treeai-updates/version.json']) {
  assert.ok(headerSrc.includes(src), 'a firebase.json headers tartalmazza: ' + src);
}
const privacyHeader = fbHeaders.find((h) => h.source === '/privacy/**');
assert.ok(privacyHeader.headers.some((h) => /no-cache/.test(h.value)), 'a /privacy/** no-cache fejlécet kap');

/* 4. scripts/dist.js: nem írja felül generic providerre a TREEAI_UPDATE_URL-lel */
const distJs = read('scripts/dist.js');
assert.ok(!/config\.publish\.provider\s*=\s*generic/.test(distJs) && !/publish\.provider\s*=\s*['"]generic['"]/.test(distJs), 'a dist.js nem állít generic providert');
assert.ok(!/process\.env\.TREEAI_UPDATE_URL\s*=/.test(distJs), 'a dist.js nem írja át a TREEAI_UPDATE_URL-t');
assert.ok(/'--publish',\s*'never'/.test(distJs) || /--publish never/.test(distJs), 'a build --publish never kapcsolóval fut (a feltöltést a gh CLI végzi)');

/* 5. Az updater beépített csatornája a GitHub Releases */
const updater = require('../src/main/updater');
assert.strictEqual(updater.DEFAULT_FEED, 'https://github.com/Noel-Mtf/treeai/releases/latest');
assert.deepStrictEqual(updater.GITHUB_FEED, { provider: 'github', owner: 'Noel-Mtf', repo: 'treeai', releaseType: 'release', channel: 'latest' });
assert.ok(updater.LEGACY_FEEDS.includes('https://treeai-app.web.app/treeai-updates'), 'a régi treeai-updates cím a kizárt (legacy) listában van');

/* 6. publish-update: próba kiadás hamis dist/ mappával */
const pub = require('./publish-update');
assert.strictEqual(pub.downloadUrlFor('TreeAI-Setup-0.3.7.exe'), 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.7.exe');
assert.strictEqual(pub.RELEASES_URL, 'https://github.com/Noel-Mtf/treeai/releases');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-release-'));
const distDir = path.join(tmp, 'dist');
const relDir = path.join(tmp, 'release');
fs.mkdirSync(distDir, { recursive: true });
// régi szemét a release/ mappában: a próba kiadásnak törölnie kell
fs.mkdirSync(path.join(relDir, 'treeai-updates'), { recursive: true });
fs.writeFileSync(path.join(relDir, 'treeai-updates', 'TreeAI-Setup-0.2.1.exe'), 'regi');
fs.writeFileSync(path.join(relDir, 'treeai-updates', 'latest.yml'), 'regi: true\n');
const exe = 'TreeAI-Setup-0.3.7.exe';
fs.writeFileSync(path.join(distDir, exe), Buffer.alloc(1536 * 1024, 1));
fs.writeFileSync(path.join(distDir, exe + '.blockmap'), 'blockmap');
fs.writeFileSync(path.join(distDir, 'latest.yml'), `version: 0.3.7\nfiles:\n  - url: ${exe}\n    sha512: teszt\n    size: 1572864\npath: ${exe}\nsha512: teszt\nreleaseDate: '2026-12-28T00:00:00.000Z'\n`);
const logs = [];
const origLog = console.log;
console.log = (...a) => logs.push(a.join(' '));
let res;
try {
  res = pub.run({ distDir, releaseDir: relDir });
} finally {
  console.log = origLog;
}
assert.strictEqual(res.version, '0.3.7');
assert.strictEqual(res.exeName, exe);
assert.strictEqual(res.downloadUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.7.exe');
assert.deepStrictEqual(res.attach, ['latest.yml', exe, exe + '.blockmap']);
// a release/ mappában csak a Hostingra való fájlok vannak (HTML + version.json)
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(path.relative(relDir, f).replace(/\\/g, '/')); } };
walk(relDir);
files.sort();
assert.deepStrictEqual(files, ['index.html', 'pages/index.html', 'privacy.html', 'privacy/index.html', 'treeai-updates/android.json', 'treeai-updates/index.html', 'treeai-updates/version.json', 'treeai/index.html'], 'a release/ csak HTML-eket, version.json-t és android.json-t tartalmaz');
const page = fs.readFileSync(path.join(relDir, 'treeai', 'index.html'), 'utf8');
assert.strictEqual(page, fs.readFileSync(path.join(relDir, 'treeai-updates', 'index.html'), 'utf8'), 'a két letöltő oldal ugyanaz');
assert.ok(page.includes('href="https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.7.exe"'), 'a letöltő gomb a GitHub Releases legutóbbi kiadására mutat');
assert.ok(page.includes('href="https://github.com/Noel-Mtf/treeai/releases"'), 'van link a kiadásokhoz');
assert.ok(!page.includes('treeai-updates/latest.yml') && !page.includes('treeai-app.web.app/treeai-updates/TreeAI'), 'a letöltő oldal nem a Hostingon lévő exe-re mutat');
assert.ok(/Automatikus frissítés/.test(page) && /GitHub Releases/.test(page), 'a letöltő oldal a GitHub Releases-es frissítést írja le');
// 0.3.7: a gyökér címen rendes főoldal van (nem átirányítás), a /privacy/ címen pedig az adatvédelmi szabályzat.
const home = fs.readFileSync(path.join(relDir, 'index.html'), 'utf8');
assert.ok(!/http-equiv="refresh"/.test(home), 'a gyökér főoldal (nem átirányítás)');
assert.ok(home.includes('href="/treeai/"') && home.includes('href="/privacy/"'), 'a főoldal a letöltő oldalra és az adatvédelmi szabályzatra linkel');
assert.ok(home.includes('TreeAI') && home.includes('TreeBit') && home.includes('TreeByte'), 'a főoldal bemutatja a TreeAI-t');
assert.ok(home.includes('mailto:mtf.1800s@gmail.com'), 'a főoldalon ott a kapcsolat e-mail');
const privacy = fs.readFileSync(path.join(relDir, 'privacy', 'index.html'), 'utf8');
assert.strictEqual(privacy, fs.readFileSync(path.join(relDir, 'privacy.html'), 'utf8'), 'a /privacy/ és a /privacy.html ugyanaz');
assert.ok(privacy.includes('Google API Services User Data Policy') && /Limited Use/.test(privacy), 'az adatvédelmi szabályzat tartalmazza a Google Limited Use vállalást');
assert.ok(/Utolsó frissítés: \d{4}\. [a-záéíóöőúüű]+ \d{1,2}\./.test(privacy), 'az adatvédelmi szabályzaton ott az utolsó frissítés dátuma');
assert.ok(privacy.includes('id="hu"') && privacy.includes('id="en"') && /lang="en"/.test(privacy), 'az adatvédelmi szabályzat magyar és angol');
for (const needle of ['Firebase Authentication', 'Firestore', 'treeaiNotes', 'treeaiRelay', 'treeaiGroups', 'Google Workspace', 'OpenAI', 'Anthropic', 'NVIDIA', 'titkosított', 'encrypted', 'mtf.1800s@gmail.com']) {
  assert.ok(privacy.includes(needle), 'az adatvédelmi szabályzat említi: ' + needle);
}
assert.ok(pub.writeStaticPages && typeof pub.buildHomePage === 'function' && typeof pub.buildPrivacyPage === 'function', 'a publish-update exportálja a statikus oldalak generátorait');
assert.strictEqual(res.android, null, 'APK-információ nélkül általános Android szekció készül');
assert.ok(/id="android"/.test(page) && page.includes('Android app letöltése'), 'a letöltő oldalon van Android szekció és gomb');
assert.ok(!/latest\/download\/TreeAI-Android/.test(page), 'APK nélkül nincs latest/download/TreeAI-Android hivatkozás');
assert.ok(page.includes('href="https://github.com/Noel-Mtf/treeai/releases" download'), 'az általános Android gomb a GitHub kiadásokra mutat');
/* 0.4.1: a /pages/<id> betöltő (release/pages/index.html) – Firestore-ból olvas, iframe srcdoc-ba tesz */
const pagesLoader = fs.readFileSync(path.join(relDir, 'pages', 'index.html'), 'utf8');
for (const needle of ['treeaiPages', 'firestore.googleapis.com', 'srcdoc', 'allow-scripts', 'Noel-Mtf']) {
  if (needle === 'Noel-Mtf') continue;
  assert.ok(pagesLoader.includes(needle), 'a WebPages betöltő tartalmazza: ' + needle);
}
assert.ok(/AIza/.test(pagesLoader), 'a WebPages betöltő a beépített Firebase webes API-kulcsot használja (nyilvános)');
assert.ok(pagesLoader.includes('chunks') && pagesLoader.includes('published'), 'a betöltő a darabokat és a published jelzőt olvassa');
assert.ok(/nem elérhető|nem található/.test(pagesLoader), 'a betöltő kezeli a hiányzó vagy visszavont oldalt');
const aj = JSON.parse(fs.readFileSync(path.join(relDir, 'treeai-updates', 'android.json'), 'utf8'));
assert.strictEqual(aj.available, false, 'APK nélkül az android.json available: false');
assert.strictEqual(aj.version, '');
assert.strictEqual(aj.name, '');
assert.strictEqual(aj.url, 'https://github.com/Noel-Mtf/treeai/releases');
assert.strictEqual(aj.downloadPage, 'https://treeai-app.web.app/treeai/');

/* 7. Android APK a letöltő oldalon (0.3.7) */
assert.strictEqual(pub.androidVersionOf('TreeAI-Android-1.0.1.apk'), '1.0.1');
assert.strictEqual(pub.androidVersionOf('TreeAI-Setup-0.3.7.exe'), '');
assert.ok(pub.cmpVersion('1.0.10', '1.0.9') > 0, 'a verziószámok számként hasonlítódnak (1.0.10 > 1.0.9)');
let pick = pub.pickAndroidAsset(['TreeAI-Setup-0.3.7.exe', 'TreeAI-Android-1.0.0.apk', 'TreeAI-Android-1.0.1.apk', 'latest.yml', 'TreeAI-Android-1.0.10.apk', 'TreeAI-Android-1.0.9.apk']);
assert.deepStrictEqual(pick, { name: 'TreeAI-Android-1.0.10.apk', version: '1.0.10', url: 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Android-1.0.10.apk', directUrl: '', tag: '', releaseUrl: pub.RELEASES_URL }, 'a legnagyobb TreeAI-Android-x.y.z.apk-t választja');
assert.strictEqual(pub.pickAndroidAsset(['TreeAI-Setup-0.3.7.exe', 'latest.yml']), null, 'APK nélkül null');
assert.strictEqual(pub.pickAndroidAsset([]), null);
const fromApi = pub.androidAssetFromReleases([
  { tag_name: 'v0.3.7', draft: false, assets: [{ name: 'TreeAI-Setup-0.3.7.exe' }, { name: 'latest.yml' }] },
  { tag_name: 'v0.3.2', draft: false, assets: [{ name: 'TreeAI-Android-1.0.1.apk' }, { name: 'TreeAI-Setup-0.3.2.exe' }, { name: 'TreeAI-Android-1.0.0.apk' }] },
  { tag_name: 'v0.3.1', draft: false, assets: [{ name: 'TreeAI-Setup-0.3.1.exe' }] }
]);
assert.strictEqual(fromApi.name, 'TreeAI-Android-1.0.1.apk');
assert.strictEqual(fromApi.version, '1.0.1');
assert.strictEqual(fromApi.tag, 'v0.3.2');
assert.strictEqual(fromApi.url, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Android-1.0.1.apk', 'a gomb a legutóbbi kiadás APK-jára mutat');
assert.strictEqual(fromApi.directUrl, 'https://github.com/Noel-Mtf/treeai/releases/download/v0.3.2/TreeAI-Android-1.0.1.apk', 'van közvetlen (tag szerinti) link is');
assert.strictEqual(fromApi.releaseUrl, 'https://github.com/Noel-Mtf/treeai/releases/tag/v0.3.2');
assert.strictEqual(pub.androidAssetFromReleases([]), null);
assert.strictEqual(pub.androidAssetFromReleases([{ tag_name: 'v9', draft: true, assets: [{ name: 'TreeAI-Android-9.9.9.apk' }] }]), null, 'a piszkozat (draft) kiadás nem számít');
assert.strictEqual(pub.androidAssetFromReleases([
  { tag_name: 'v9', draft: true, prerelease: false, assets: [{ name: 'TreeAI-Android-9.9.9.apk' }] },
  { tag_name: 'v8', draft: false, prerelease: true, assets: [{ name: 'TreeAI-Android-8.8.8.apk' }] },
  { tag_name: 'v0.3.2', draft: false, prerelease: false, assets: [{ name: 'TreeAI-Android-1.0.1.apk' }] }
]).version, '1.0.1', 'a draft és prerelease már a választás előtt kiesik');

const vj = JSON.parse(fs.readFileSync(path.join(relDir, 'treeai-updates', 'version.json'), 'utf8'));
assert.strictEqual(vj.version, '0.3.7');
assert.strictEqual(vj.file, exe);
assert.strictEqual(vj.size, 1572864);
assert.strictEqual(vj.downloadUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.7.exe');
assert.strictEqual(vj.releaseUrl, 'https://github.com/Noel-Mtf/treeai/releases/tag/v0.3.7');
assert.strictEqual(vj.releases, 'https://github.com/Noel-Mtf/treeai/releases');
const out = logs.join('\n');
assert.ok(out.includes(`gh release create v0.3.7 --repo Noel-Mtf/treeai --title "TreeAI 0.3.7"`), 'kiírja a gh release create parancsot');
assert.ok(out.includes(`--latest dist/latest.yml dist/${exe} dist/${exe}.blockmap`), 'a gh parancs a dist/ fájljait csatolja');
assert.ok(out.includes(`gh release upload v0.3.7 --repo Noel-Mtf/treeai --clobber dist/latest.yml dist/${exe}`), 'kiírja a cseréhez a gh release upload parancsot');
assert.ok(out.includes('firebase-tools@13 deploy --only hosting --project treeai-app'), 'kiírja a Hosting deploy parancsát');

/* 6b. Kiadási megjegyzés a CHANGELOG.md-ből (scripts/release-notes.js) */
const rn = require('./release-notes');
const notes033 = rn.notesForVersion(changelogText, '0.3.7');
assert.ok(notes033.includes('Google Workspace') && notes033.includes('Google Docs') && notes033.includes('Beépített Google OAuth kliens') && notes033.includes('Android 1.0.6'), 'a 0.3.7 szakasz tartalmazza a fő változásokat');
const notes036 = rn.notesForVersion(changelogText, '0.3.6');
assert.ok(notes036.includes('Connectors') && notes036.includes('OAuth 2.1') && notes036.includes('Képszerkesztés a festővel') && notes036.includes('Android 1.0.5'), 'a 0.3.6 szakasz változatlanul megvan');
assert.ok(!/^##\s/m.test(notes033), 'a kinyert szakasz nem tartalmazza a következő verzió címsorát');
const notesOld = rn.notesForVersion(changelogText, '0.3.3');
assert.ok(notesOld.includes('Jegyzet-felhőszinkron') && notesOld.includes('Android app letöltése'), 'a korábbi 0.3.3 szakasz változatlanul megvan');
assert.strictEqual(rn.notesForVersion(changelogText, '9.9.9'), '', 'ismeretlen verzióra üres szakasz');
assert.strictEqual(rn.notesForVersion(changelogText, '0.3.70'), '', 'a 0.3.70 nem egyezik a 0.3.7-mal');
const notesSample = '# x\n\n## [1.2.3] – 2026\n\n- egy\n\n## v1.2.4 – 2026\n\n- kettő\n';
assert.strictEqual(rn.notesForVersion(notesSample, '1.2.3'), '- egy', 'a [x.y.z] cím is jó');
assert.strictEqual(rn.notesForVersion(notesSample, 'v1.2.4'), '- kettő', 'a vx.y.z cím is jó');
const notesCli = path.join(tmp, 'notes-cli.md');
const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-notes.js'), '--version', '0.3.7', '--out', notesCli], { encoding: 'utf8' });
assert.strictEqual(cli.status, 0, 'a release-notes.js CLI sikeresen kilép');
assert.strictEqual(fs.readFileSync(notesCli, 'utf8').trim(), notes033, 'a CLI a 0.3.7 szakaszát írja a fájlba');
const cliMissing = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-notes.js'), '--version', '9.9.9'], { encoding: 'utf8' });
assert.strictEqual(cliMissing.status, 1, 'hiányzó verziószakasznál a CLI 1-gyel kilép (a workflow az egysoros megjegyzésre esik vissza)');

/* Az Android APK-s szekció aszinkron próbái (a GitHub API-t hamis httpGet utánzat adja). */
const runAndroidTests = async () => {
  const calls = [];
  const fakeOk = async (url, opts) => { calls.push({ url, opts }); return { status: 200, text: JSON.stringify([{ tag_name: 'v0.3.2', draft: false, assets: [{ name: 'TreeAI-Android-1.0.1.apk' }] }]) }; };
  const got = await pub.fetchAndroidApk({ token: 'titok', httpGet: fakeOk });
  assert.strictEqual(got && got.version, '1.0.1', 'a GitHub API válaszából kiolvassa a legfrissebb APK-t');
  assert.ok(calls[0].url.startsWith(pub.RELEASES_API + '?per_page='), 'a GitHub kiadások API-ját kérdezi');
  assert.strictEqual(calls[0].opts.headers.Authorization, 'Bearer titok', 'tokennal kérdez');
  assert.strictEqual((await pub.fetchAndroidApk({ httpGet: async () => ({ status: 403, text: '{}' }) })), null, 'hibás válasz esetén null (nem dob hibát)');
  assert.strictEqual((await pub.fetchAndroidApk({ httpGet: async () => { throw new Error('nincs net'); } })), null, 'hálózati hiba esetén null');

  // Próba kiadás APK-információval: az Android szekció a legfrissebb APK-ra mutat, a version.json kulcsai nem változnak.
  const relDir2 = path.join(tmp, 'release-apk');
  const logs2 = [];
  console.log = (...a) => logs2.push(a.join(' '));
  let res2;
  try { res2 = pub.run({ distDir, releaseDir: relDir2, android: fromApi }); } finally { console.log = origLog; }
  assert.strictEqual(res2.android.name, 'TreeAI-Android-1.0.1.apk');
  const page2 = fs.readFileSync(path.join(relDir2, 'treeai', 'index.html'), 'utf8');
  assert.strictEqual(page2, fs.readFileSync(path.join(relDir2, 'treeai-updates', 'index.html'), 'utf8'), 'a két letöltő oldal ugyanaz (APK-val is)');
  assert.ok(page2.includes('href="https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Android-1.0.1.apk" download'), 'az Android gomb a legutóbbi kiadás APK-jára mutat');
  assert.ok(page2.includes('href="https://github.com/Noel-Mtf/treeai/releases/download/v0.3.2/TreeAI-Android-1.0.1.apk"'), 'van közvetlen APK link a tag kiadásához');
  assert.ok(page2.includes('TreeAI-Android-1.0.1.apk') && page2.includes('v1.0.1'), 'látszik a legfrissebb APK neve és verziója');
  assert.ok(/Android app letöltése \(\.apk\)/.test(page2) && /Android 8\.0 vagy újabb/.test(page2), 'az Android szekció a telefont leíró szöveggel jelenik meg');
  assert.ok(page2.includes('href="https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.7.exe"'), 'a Windows gomb változatlanul a GitHub Releases legutóbbi .exe-jére mutat');
  const vj2 = JSON.parse(fs.readFileSync(path.join(relDir2, 'treeai-updates', 'version.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(vj2), Object.keys(vj), 'a version.json kulcsai pontosan ugyanazok maradtak (a laptopos frissítő nem törik el)');
  assert.deepStrictEqual(Object.keys(vj2).sort(), ['downloadUrl', 'file', 'publishedAt', 'releaseUrl', 'releases', 'size', 'sizeText', 'version'], 'a version.json szerkezete változatlan');
  assert.strictEqual(vj2.version, '0.3.7'); assert.strictEqual(vj2.file, exe);
  assert.ok(!JSON.stringify(vj2).includes('Android'), 'a version.json-ba nem kerül Android adat');
  const aj2 = JSON.parse(fs.readFileSync(path.join(relDir2, 'treeai-updates', 'android.json'), 'utf8'));
  assert.strictEqual(aj2.available, true, 'APK-val az android.json available: true');
  assert.strictEqual(aj2.name, 'TreeAI-Android-1.0.1.apk');
  assert.strictEqual(aj2.version, '1.0.1');
  assert.strictEqual(aj2.tag, 'v0.3.2');
  assert.strictEqual(aj2.url, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Android-1.0.1.apk');
  assert.strictEqual(aj2.directUrl, 'https://github.com/Noel-Mtf/treeai/releases/download/v0.3.2/TreeAI-Android-1.0.1.apk');
  assert.strictEqual(aj2.releaseUrl, 'https://github.com/Noel-Mtf/treeai/releases/tag/v0.3.2');
  assert.strictEqual(aj2.downloadPage, 'https://treeai-app.web.app/treeai/');
  assert.ok(logs2.join('\n').includes('gh release upload v0.3.7 --repo Noel-Mtf/treeai --clobber TreeAI-Android-1.0.1.apk') || logs2.join('\n').includes('gh release upload v0.3.7 --repo Noel-Mtf/treeai --clobber TreeAI-Android-1.0.1.apk'), 'kiírja az APK átvételéhez a gh parancsot');
  const files2 = [];
  const walk2 = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk2(f); else files2.push(path.relative(relDir2, f).replace(/\\/g, '/')); } };
  walk2(relDir2); files2.sort();
  assert.deepStrictEqual(files2, ['index.html', 'pages/index.html', 'privacy.html', 'privacy/index.html', 'treeai-updates/android.json', 'treeai-updates/index.html', 'treeai-updates/version.json', 'treeai/index.html'], 'APK-val is csak HTML + version.json + android.json kerül a release/ mappába');
  // a TREEAI_ANDROID_APK környezeti változó felülírja (kézi futtatáshoz)
  process.env.TREEAI_ANDROID_APK = 'TreeAI-Android-1.2.3.apk';
  const res3 = pub.run({ distDir, releaseDir: relDir2 });
  delete process.env.TREEAI_ANDROID_APK;
  assert.strictEqual(res3.android && res3.android.version, '1.2.3', 'a TREEAI_ANDROID_APK környezeti változóból is lehet APK-t megadni');
  const page3 = fs.readFileSync(path.join(relDir2, 'treeai', 'index.html'), 'utf8');
  assert.ok(page3.includes('href="https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Android-1.2.3.apk"'), 'a kézzel megadott APK linkje is latest/download');
  const aj3 = JSON.parse(fs.readFileSync(path.join(relDir2, 'treeai-updates', 'android.json'), 'utf8'));
  assert.strictEqual(aj3.version, '1.2.3', 'a kézzel megadott APK verziója az android.json-ba is bekerül');
  // a workflow átveszi a legfrissebb APK-t az új kiadásba, hogy a latest/download link működjön
  assert.ok(wfText.includes('A legfrissebb Android APK átvétele az új kiadásba'), 'a workflow lépése átveszi a legfrissebb APK-t az új kiadásba');
  assert.ok(/gh release download \$bestTag --repo Noel-Mtf\/treeai --pattern \$best/.test(wfText) && /gh release upload \$tag --repo Noel-Mtf\/treeai --clobber/.test(wfText), 'a workflow letölti a régi kiadásból és feltölti az újba az APK-t');
  assert.ok(/\$r\.draft -or \$r\.prerelease/.test(wfText), 'a workflow is kizárja a draft és prerelease kiadásokat');
  assert.ok(/Android APK.*nem sikerült[\s\S]*exit 1/.test(wfText), 'APK-másolási hiba megállítja a workflow-t a Hosting deploy előtt');
  assert.ok(/gh release edit \$tag --repo Noel-Mtf\/treeai --latest/.test(wfText), 'a meglévő release csak ellenőrzött feltétellel kaphat latest állapotot');
  assert.ok(/TreeAI-Android-\(\\d\+\)\\\.\(\\d\+\)\\\.\(\\d\+\)\\\.apk/.test(wfText), 'a workflow a TreeAI-Android-x.y.z.apk nevet keresi');
  assert.ok(/GITHUB_TOKEN: \$\{\{ github\.token \}\}/.test(wfText), 'a publish:update lépés megkapja a GitHub tokent az APK lekérdezéséhez');
  fs.rmSync(relDir2, { recursive: true, force: true });
};

runAndroidTests().then(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
console.log('OK kiadás önteszt – 0.3.7, GitHub Releases publish (Noel-Mtf/treeai), workflow (contents: write, gh release, FIREBASE_SERVICE_ACCOUNT, Hosting csak HTML), firebase.json ignore és no-cache fejlécek (/privacy, /privacy.html), dist.js nem generic, updater GitHub csatorna, publish-update kimenet (csak HTML + version.json + android.json, GitHub letöltő link, gh parancsok), nyilvános főoldal (linkek, kapcsolat) és kétnyelvű adatvédelmi szabályzat (Google Limited Use, dátum, Firebase, Google Workspace, AI-szolgáltatók, titkosítás, adattörlés), Android APK szekció (legfrissebb APK, latest/download link, közvetlen link, version.json változatlan kulcsok, workflow APK-átvétel), kiadási megjegyzés a CHANGELOG.md-ből (release-notes.js, --notes-file, fallback, meglévő kiadás szerkesztése) rendben.');
}).catch((e) => { console.error('release-selftest HIBA:', e && e.stack ? e.stack : e); process.exit(1); });
