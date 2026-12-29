'use strict';
/*
 * Kiadás önteszt (11. kör): a telepítő és az automatikus frissítés forrása a GitHub Releases
 * (Noel-Mtf/treeai); a Firebase Hostingon csak a letöltő oldal (HTML + version.json) van.
 * Ellenőrzi a package.json publish beállítását, a workflow-t, a firebase.json ignore-t, a
 * dist.js-t (nem írja felül genericre), az updater alapértelmezett csatornáját, és egy próba
 * kiadással (hamis dist/ mappa) a publish-update kimenetét.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const yaml = require('js-yaml');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 1. Verzió és a build publish beállítása: GitHub Releases (Noel-Mtf/treeai) */
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert.strictEqual(pkg.version, '0.3.1', 'a verzió 0.3.1');
assert.strictEqual(lock.version, '0.3.1', 'a package-lock verziója is 0.3.1');
assert.strictEqual(lock.packages[''].version, '0.3.1');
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
for (const k of ['GOOGLE_CLIENT_SECRET', 'FIREBASE_SERVICE_ACCOUNT', 'FIREBASE_TOKEN', 'GH_TOKEN']) {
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

/* 3. firebase.json: az .exe, .blockmap és latest.yml nem kerül a Hostingra */
const fb = JSON.parse(read('firebase.json'));
const ignore = (fb.hosting && fb.hosting.ignore) || [];
for (const pat of ['**/*.exe', '**/*.blockmap', '**/latest.yml']) {
  assert.ok(ignore.includes(pat), 'a firebase.json ignore tartalmazza: ' + pat);
}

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
assert.strictEqual(pub.downloadUrlFor('TreeAI-Setup-0.3.1.exe'), 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.1.exe');
assert.strictEqual(pub.RELEASES_URL, 'https://github.com/Noel-Mtf/treeai/releases');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-release-'));
const distDir = path.join(tmp, 'dist');
const relDir = path.join(tmp, 'release');
fs.mkdirSync(distDir, { recursive: true });
// régi szemét a release/ mappában: a próba kiadásnak törölnie kell
fs.mkdirSync(path.join(relDir, 'treeai-updates'), { recursive: true });
fs.writeFileSync(path.join(relDir, 'treeai-updates', 'TreeAI-Setup-0.2.1.exe'), 'regi');
fs.writeFileSync(path.join(relDir, 'treeai-updates', 'latest.yml'), 'regi: true\n');
const exe = 'TreeAI-Setup-0.3.1.exe';
fs.writeFileSync(path.join(distDir, exe), Buffer.alloc(1536 * 1024, 1));
fs.writeFileSync(path.join(distDir, exe + '.blockmap'), 'blockmap');
fs.writeFileSync(path.join(distDir, 'latest.yml'), `version: 0.3.1\nfiles:\n  - url: ${exe}\n    sha512: teszt\n    size: 1572864\npath: ${exe}\nsha512: teszt\nreleaseDate: '2026-12-28T00:00:00.000Z'\n`);
const logs = [];
const origLog = console.log;
console.log = (...a) => logs.push(a.join(' '));
let res;
try {
  res = pub.run({ distDir, releaseDir: relDir });
} finally {
  console.log = origLog;
}
assert.strictEqual(res.version, '0.3.1');
assert.strictEqual(res.exeName, exe);
assert.strictEqual(res.downloadUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.1.exe');
assert.deepStrictEqual(res.attach, ['latest.yml', exe, exe + '.blockmap']);
// a release/ mappában csak a Hostingra való fájlok vannak (HTML + version.json)
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(path.relative(relDir, f).replace(/\\/g, '/')); } };
walk(relDir);
files.sort();
assert.deepStrictEqual(files, ['index.html', 'treeai-updates/index.html', 'treeai-updates/version.json', 'treeai/index.html'], 'a release/ csak HTML-eket és version.json-t tartalmaz');
const page = fs.readFileSync(path.join(relDir, 'treeai', 'index.html'), 'utf8');
assert.strictEqual(page, fs.readFileSync(path.join(relDir, 'treeai-updates', 'index.html'), 'utf8'), 'a két letöltő oldal ugyanaz');
assert.ok(page.includes('href="https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.1.exe"'), 'a letöltő gomb a GitHub Releases legutóbbi kiadására mutat');
assert.ok(page.includes('href="https://github.com/Noel-Mtf/treeai/releases"'), 'van link a kiadásokhoz');
assert.ok(!page.includes('treeai-updates/latest.yml') && !page.includes('treeai-app.web.app/treeai-updates/TreeAI'), 'a letöltő oldal nem a Hostingon lévő exe-re mutat');
assert.ok(/Automatikus frissítés/.test(page) && /GitHub Releases/.test(page), 'a letöltő oldal a GitHub Releases-es frissítést írja le');
assert.ok(/http-equiv="refresh" content="0; url=\.\/treeai\/"/.test(fs.readFileSync(path.join(relDir, 'index.html'), 'utf8')), 'a Hosting gyökere a /treeai/ oldalra irányít');
const vj = JSON.parse(fs.readFileSync(path.join(relDir, 'treeai-updates', 'version.json'), 'utf8'));
assert.strictEqual(vj.version, '0.3.1');
assert.strictEqual(vj.file, exe);
assert.strictEqual(vj.size, 1572864);
assert.strictEqual(vj.downloadUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest/download/TreeAI-Setup-0.3.1.exe');
assert.strictEqual(vj.releaseUrl, 'https://github.com/Noel-Mtf/treeai/releases/tag/v0.3.1');
assert.strictEqual(vj.releases, 'https://github.com/Noel-Mtf/treeai/releases');
const out = logs.join('\n');
assert.ok(out.includes(`gh release create v0.3.1 --repo Noel-Mtf/treeai --title "TreeAI 0.3.1"`), 'kiírja a gh release create parancsot');
assert.ok(out.includes(`--latest dist/latest.yml dist/${exe} dist/${exe}.blockmap`), 'a gh parancs a dist/ fájljait csatolja');
assert.ok(out.includes(`gh release upload v0.3.1 --repo Noel-Mtf/treeai --clobber dist/latest.yml dist/${exe}`), 'kiírja a cseréhez a gh release upload parancsot');
assert.ok(out.includes('firebase-tools@13 deploy --only hosting --project treeai-app'), 'kiírja a Hosting deploy parancsát');
fs.rmSync(tmp, { recursive: true, force: true });

console.log('OK kiadás önteszt – 0.3.1, GitHub Releases publish (Noel-Mtf/treeai), workflow (contents: write, gh release, FIREBASE_SERVICE_ACCOUNT, Hosting csak HTML), firebase.json ignore, dist.js nem generic, updater GitHub csatorna, publish-update kimenet (csak HTML + version.json, GitHub letöltő link, gh parancsok) rendben.');
