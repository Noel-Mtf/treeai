'use strict';
/*
 * TreeAI 0.4.8 – iOS ingyenes útjai önteszt.
 *
 * Electron és internet nélkül, utánzattal (deps: which, runAsync, runSync, httpGet, httpDownload, homedir,
 * openTerminal) végigpróbálja az egész folyamatot:
 *   - az Expo böngészős bejelentkezést (expo login → ~/.expo/state.json munkamenet → titkosított tároló),
 *     a hiányzó Node.js és a be nem fejezett belépés magyar üzenetét, a kézi token ellenőrzését
 *     (eas whoami: elfogad / elutasít / érvénytelen formátum), a kijelentkezést,
 *   - az EAS projekt összekapcsolását (project:init → app.json extra.eas.projectId) és a felhőbeli build
 *     indítását (eas build -p ios --profile preview|simulator --no-wait --json → buildId, állapot, build link),
 *   - a build állapotát (eas build:view: fut / kész / hiba) és a kész .ipa letöltését a projekt ios/build mappájába,
 *   - az xtool-t (telepítve / nincs, xtool setup terminálablakban, xtool dev telepítés, 7 napos érvényesség),
 *   - a Codemagic csatlakozást (API 200 / 401, token tárolás, appok száma) és a GitHub Actions workflow-t,
 *   - az ingyenes utak listáját, az összesített állapotot, az ismert hibák magyar magyarázatát,
 *   - az apps.js iOS-integrációját egy valódi TreeAppon: buildApp('ios', {profile}), iosRefresh, iosDownload,
 *     iosXtool (xtoolDaysLeft === 7), iosGithub, és a bejelentkezés nélküli build érthető üzenetét.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-ios-test-'));
const fakeHome = path.join(tmp, 'home');
fs.mkdirSync(fakeHome, { recursive: true });
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir, { recursive: true });
process.env.TREEAI_DATA_DIR = dataDir;
delete process.env.EXPO_TOKEN;

const config = require('../src/main/config');
const store = require('../src/main/store');
const ios = require('../src/main/ios');
const apps = require('../src/main/apps');

let passed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('HIBA:', name, extra != null ? extra : ''); process.exitCode = 1; throw new Error('ios-selftest: ' + name); }
  passed += 1;
  console.log('OK', name);
}

/* ------------------------------ utánzatok ------------------------------ */
const blobs = new Map();
const vault = {
  hasBlob: (n) => blobs.has(n),
  getBlob: (n) => (blobs.has(n) ? blobs.get(n) : ''),
  setBlob: (n, v) => { blobs.set(n, String(v)); },
  deleteBlob: (n) => { blobs.delete(n); }
};
const emitted = [];
const calls = [];
const statePath = path.join(fakeHome, '.expo', 'state.json');
const flags = {
  npx: '/usr/bin/npx', xtool: '', loginOk: true, loginOut: '', whoamiOk: true, whoamiUser: 'noel',
  projectInitOk: true, easBuild: { id: 'build-abc123', status: 'in-progress', webPageUrl: '' },
  buildView: { status: 'finished', artifacts: { buildUrl: 'https://expo.dev/artifacts/fake-app.ipa' }, completedAt: new Date().toISOString() },
  easCode: 0, easOut: '', downloadOk: true, xtoolCode: 0, xtoolOut: '', cmStatus: 200, cmBody: '{"applications":[{"_id":"cm1","appName":"Demo app"}]}', terminalOk: true
};
function writeState() {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify({ sessionSecret: 'sess-secret-1234567890', username: 'noel', email: 'noel@example.test' }), 'utf8');
}
function addProjectId(dir) {
  const f = path.join(dir, 'app.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.expo = j.expo || {};
  j.expo.owner = j.expo.owner || 'noel';
  j.expo.extra = j.expo.extra || {};
  j.expo.extra.eas = { ...(j.expo.extra.eas || {}), projectId: '11111111-2222-3333-4444-555555555555' };
  fs.writeFileSync(f, JSON.stringify(j, null, 2), 'utf8');
}
ios._setDeps({
  which: (cmd) => (cmd === 'npx' ? flags.npx : cmd === 'xtool' ? flags.xtool : ''),
  homedir: () => fakeHome,
  openTerminal: (cmd, args, cwd) => { calls.push({ cmd, args, cwd, terminal: true }); return { ok: flags.terminalOk }; },
  runSync: (cmd, args) => ({ code: cmd === flags.xtool ? flags.xtoolCode : 0, out: cmd === flags.xtool ? 'xtool help' : '', stdout: '', stderr: '', seconds: 0.1, error: '' }),
  runAsync: async (cmd, args, opts = {}) => {
    const a = args.join(' ');
    calls.push({ cmd, args, cwd: opts.cwd || '', env: opts.env || {} });
    const res = (code, out) => ({ code, out, stdout: out, stderr: '', seconds: 0.2, error: '' });
    if (/expo@latest login/.test(a)) { if (flags.loginOk) writeState(); return res(flags.loginOk ? 0 : 1, flags.loginOut); }
    if (/expo@latest logout/.test(a)) { try { if (fs.existsSync(statePath)) fs.unlinkSync(statePath); } catch (_) { /* ignore */ } return res(0, ''); }
    if (/eas-cli@latest whoami/.test(a)) return res(flags.whoamiOk ? 0 : 1, flags.whoamiOk ? flags.whoamiUser + '\n' : 'Not logged in');
    if (/project:init/.test(a)) { if (flags.projectInitOk) addProjectId(opts.cwd); return res(flags.projectInitOk ? 0 : 1, flags.projectInitOk ? '' : 'EAS project not configured'); }
    if (/eas-cli@latest build -p ios/.test(a)) return res(flags.easCode, flags.easOut || JSON.stringify(flags.easBuild));
    if (/build:view/.test(a)) return res(0, JSON.stringify(flags.buildView));
    if (/build:download/.test(a)) return res(0, '');
    if (cmd === flags.xtool) return res(flags.xtoolCode, flags.xtoolOut);
    return res(1, 'ismeretlen parancs');
  },
  httpGet: async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers || {} });
    return { status: flags.cmStatus, body: flags.cmBody };
  },
  httpDownload: async (url, dest) => {
    calls.push({ download: url, dest });
    if (!flags.downloadOk) return { ok: false, status: 404, size: 0 };
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.alloc(4096, 7));
    return { ok: true, status: 200, size: 4096 };
  }
});

function lastCall(re) { for (let i = calls.length - 1; i >= 0; i--) { if (re.test((calls[i].cmd || '') + ' ' + (calls[i].args || []).join(' '))) return calls[i]; } return null; }

(async () => {
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    ios.init({ dataDir: paths.dataDir, emit: (ch) => emitted.push(ch), vault });
    apps.init({ dataDir: paths.dataDir, emit: () => {} });
    ok('van adatkönyvtár', !!(paths && paths.dataDir));

    /* ---- JSON kinyerése a CLI kimenetéből ---- */
    const j1 = ios.extractJson('\x1b[32m›\x1b[0m naplósor\n{"id":"b1","status":"finished"}\nKész.');
    ok('extractJson: napló közül kinyeri a JSON-t', j1 && j1.id === 'b1' && j1.status === 'finished');
    ok('extractJson: érvénytelen szövegre null', ios.extractJson('nincs itt json') === null);
    ok('normalizeStatus / statusLabel magyar', ios.normalizeStatus('in_progress') === 'in-progress' && ios.statusLabel('in-progress') === 'fut a felhőben' && ios.statusLabel('finished') === 'kész');

    /* ---- kezdeti állapot: nincs bejelentkezve ---- */
    ok('kezdetben nincs Expo bejelentkezés', ios.expoAuth().loggedIn === false);
    ok('az állapot leírja az ingyenes utakat', (() => { const st = ios.status(); return st.ok && st.paid.appleDeveloper === 99 && st.free.length === 5 && /kártyaadatot soha nem kér/.test(st.paid.note); })());
    const fp = ios.freePaths();
    ok('öt ingyenes út: Expo, xtool, Codemagic, GitHub, fizetős jelzés', fp.map((x) => x.id).join(',') === 'expo,xtool,codemagic,github,paid');
    ok('a fizetős út csak jelzés (99 USD/év)', /99 USD/.test(fp.find((x) => x.id === 'paid').free) && /soha nem kér kártyaadatot/.test(fp.find((x) => x.id === 'paid').steps));

    /* ---- böngészős bejelentkezés ---- */
    const noNpx = await (async () => { const saved = flags.npx; flags.npx = ''; const r = await ios.expoLogin(); flags.npx = saved; return r; })();
    ok('Expo belépés Node.js nélkül: érthető magyar üzenet', noNpx.ok === false && /Node\.js/.test(noNpx.message), noNpx.message);
    flags.loginOk = false; flags.loginOut = 'Nyisd meg: https://expo.dev/login';
    const failedLogin = await ios.expoLogin();
    ok('be nem fejezett belépés: magyar magyarázat és token út', failedLogin.ok === false && /nem fejeződött be/.test(failedLogin.message) && /expo\.dev\/settings\/access-tokens/.test(failedLogin.message), failedLogin.message);
    flags.loginOk = true; flags.loginOut = '';
    const login = await ios.expoLogin();
    ok('böngészős Expo belépés sikerült', login.ok === true && login.username === 'noel' && /Bejelentkeztél/.test(login.message), login.message);
    ok('a munkamenet a titkosított tárolóba került', vault.hasBlob('expoSession') && vault.getBlob('expoSession') === 'sess-secret-1234567890' && vault.getBlob('expoUser') === 'noel');
    const auth1 = ios.expoAuth();
    ok('expoAuth: bejelentkezve a CLI munkamenettel', auth1.loggedIn === true && auth1.source === 'cli' && auth1.username === 'noel');
    ok('ios:changed esemény ment a belépésről', emitted.includes('ios:changed'));

    /* ---- kijelentkezés ---- */
    const lo = await ios.expoLogout();
    ok('kijelentkezés törli a munkamenetet és a tokent', lo.ok === true && !vault.hasBlob('expoSession') && !vault.hasBlob('expoToken') && ios.expoAuth().loggedIn === false);

    /* ---- kézi token ---- */
    ok('üres token elutasítva', (await ios.expoSetToken('   ')).ok === false);
    const badT = await ios.expoSetToken('rövid');
    ok('érvénytelen formátumú token elutasítva', badT.ok === false && /nem tűnik Expo tokennak/.test(badT.message), badT.message);
    flags.whoamiOk = false;
    const rejT = await ios.expoSetToken('abcdefghijklmnop123456');
    ok('az Expo által elutasított token nem kerül a tárolóba', rejT.ok === false && /nem fogadta el/.test(rejT.message) && !vault.hasBlob('expoToken'), rejT.message);
    flags.whoamiOk = true;
    const goodT = await ios.expoSetToken('abcdefghijklmnop123456');
    ok('érvényes token mentve, felhasználónév ellenőrizve', goodT.ok === true && goodT.username === 'noel' && vault.getBlob('expoToken') === 'abcdefghijklmnop123456' && ios.expoAuth().source === 'vault');
    ok('a token nem jelenik meg nyíltan az állapotban', (() => { const st = ios.status(); return st.expo.loggedIn && st.expo.tokenMasked.includes('••••') && !st.expo.tokenMasked.includes('abcdefghijklmnop'); })());

    /* ---- EAS projekt és felhőbeli build (önálló projektmappán) ---- */
    const unitDir = path.join(tmp, 'unit-ios');
    fs.mkdirSync(unitDir, { recursive: true });
    fs.writeFileSync(path.join(unitDir, 'app.json'), JSON.stringify({ expo: { name: 'Unit', slug: 'unit-demo', owner: '' } }, null, 2));
    ok('app.json olvasása', ios.readAppJson(unitDir).slug === 'unit-demo' && ios.readAppJson(unitDir).projectId === '');
    const link = await ios.ensureEasProject(unitDir);
    ok('EAS projekt összekapcsolva (project:init → projectId)', link.ok === true && link.projectId === '11111111-2222-3333-4444-555555555555' && link.owner === 'noel' && !!lastCall(/project:init/), link.message);
    const sbSim = await ios.startBuild(unitDir, { profile: 'simulator' });
    ok('szimulátor build elindult a felhőben', sbSim.ok === true && sbSim.buildId === 'build-abc123' && sbSim.status === 'in-progress' && sbSim.profile === 'simulator', sbSim.message);
    ok('a build linkje az expo.dev oldalra mutat', /expo\.dev\/accounts\/noel\/projects\/unit-demo\/builds\/build-abc123/.test(sbSim.pageUrl), sbSim.pageUrl);
    ok('a build parancs a simulator profillal futott', !!lastCall(/build -p ios --profile simulator --no-wait --json/));
    const sbPrev = await ios.startBuild(unitDir, { profile: 'preview' });
    ok('eszközre szóló (preview) build is elindult', sbPrev.ok === true && sbPrev.profile === 'preview' && !!lastCall(/build -p ios --profile preview --no-wait --json/));
    flags.easCode = 1; flags.easOut = 'Credentials are not set up. Run eas credentials';
    const sbErr = await ios.startBuild(unitDir, { profile: 'preview' });
    ok('hiányzó Apple Developer hitelesítés: magyar magyarázat az ingyenes utakról', sbErr.ok === false && /Apple Developer/.test(sbErr.message) && /Szimulátor build/.test(sbErr.message) && /xtool/.test(sbErr.message), sbErr.message);
    flags.easCode = 0; flags.easOut = '';

    /* ---- build állapota és letöltés ---- */
    const bsFin = await ios.buildStatus(unitDir, 'build-abc123');
    ok('build állapot: kész, letölthető linkkel', bsFin.ok === true && bsFin.status === 'finished' && bsFin.ipaUrl === 'https://expo.dev/artifacts/fake-app.ipa' && /kész/.test(bsFin.message), bsFin.message);
    flags.buildView = { status: 'errored', error: { message: 'Build failed' } };
    const bsErr = await ios.buildStatus(unitDir, 'build-abc123');
    ok('build állapot: hiba és az üzenete', bsErr.ok === true && bsErr.status === 'errored' && /hiba/.test(bsErr.message) && /Build failed/.test(bsErr.message), bsErr.message);
    flags.buildView = { status: 'in-progress' };
    const bsRun = await ios.buildStatus(unitDir, 'build-abc123');
    ok('build állapot: még fut', bsRun.status === 'in-progress' && /fut a felhőben/.test(bsRun.message), bsRun.message);
    ok('állapot build-azonosító nélkül: hibaüzenet', (await ios.buildStatus(unitDir, '')).ok === false);
    const dl = await ios.downloadBuild(unitDir, { ipaUrl: 'https://expo.dev/artifacts/fake-app.ipa', profile: 'preview' });
    ok('a kész .ipa letöltve a projekt ios/build mappájába', dl.ok === true && fs.existsSync(dl.path) && dl.path === path.join(unitDir, 'build', 'unit-demo-build.ipa') && dl.size === 4096, dl.path);
    flags.downloadOk = false;
    const dlBad = await ios.downloadBuild(unitDir, { ipaUrl: 'https://expo.dev/artifacts/fake-app.ipa' });
    ok('sikertelen letöltés: HTTP kódos magyar üzenet', dlBad.ok === false && /HTTP 404/.test(dlBad.message), dlBad.message);
    flags.downloadOk = true;

    /* ---- xtool ---- */
    ok('xtool nélkül: telepítve=false', ios.xtoolStatus().installed === false);
    const xs0 = ios.xtoolSetup();
    ok('xtool nélkül a beállítás telepítési útmutatót ad', xs0.ok === false && /nincs xtool/.test(xs0.message) && /github\.com\/xtool-org\/xtool\/releases/.test(xs0.message), xs0.message);
    const xi0 = await ios.xtoolInstall(path.join(unitDir, 'swiftui'));
    ok('xtool nélkül a telepítés érthető üzenetet ad', xi0.ok === false && /nincs xtool/.test(xi0.message), xi0.message);
    flags.xtool = '/usr/bin/xtool';
    const xst = ios.xtoolStatus();
    ok('xtool telepítve', xst.installed === true && xst.ok === true && xst.path === '/usr/bin/xtool');
    const xs1 = ios.xtoolSetup();
    ok('xtool setup terminálablakban nyílik (1: Password / Apple ID)', xs1.ok === true && /xtool setup/.test(xs1.message) && /Apple ID/.test(xs1.message) && !!lastCall(/xtool/), xs1.message);
    const noPkg = await ios.xtoolInstall(path.join(unitDir, 'nincs-swiftui'));
    ok('hiányzó SwiftUI csomag: érthető üzenet', noPkg.ok === false && /Package\.swift/.test(noPkg.message), noPkg.message);

    /* ---- Codemagic ---- */
    flags.cmStatus = 401; flags.cmBody = '';
    const cmBad = await ios.codemagicConnect('rossz-token');
    ok('Codemagic: érvénytelen token elutasítva, nem tárolódik', cmBad.ok === false && /érvénytelen/.test(cmBad.message) && !vault.hasBlob('codemagicToken'), cmBad.message);
    ok('Codemagic: üres token elutasítva', (await ios.codemagicConnect('  ')).ok === false);
    flags.cmStatus = 200; flags.cmBody = '{"applications":[{"_id":"cm1","appName":"Demo app"}]}';
    const cmOk = await ios.codemagicConnect('cm-token-123');
    ok('Codemagic csatlakozva (GitHub fiók, kártya nélkül)', cmOk.ok === true && /Codemagic csatlakozva \(1 app/.test(cmOk.message) && vault.getBlob('codemagicToken') === 'cm-token-123', cmOk.message);
    const cmSt = await ios.codemagicStatus(false);
    ok('Codemagic állapot: csatlakozva, 1 app', cmSt.connected === true && cmSt.count === 1 && cmSt.apps[0].name === 'Demo app');
    ok('Codemagic API a token fejlécével hívva', calls.some((c) => /api\.codemagic\.io\/apps/.test(c.url || '') && c.headers && c.headers['x-auth-token'] === 'cm-token-123'));

    /* ---- GitHub Actions workflow ---- */
    const gh = ios.githubWorkflow(unitDir, { slug: 'unit-demo', name: 'Unit Demo' });
    const wfText = fs.readFileSync(gh.path, 'utf8');
    ok('GitHub Actions workflow elkészült', fs.existsSync(gh.path) && /ios-unsigned\.yml$/.test(gh.path));
    ok('a workflow macOS runneren xcodebuild-del fordít, aláírás nélkül', /runs-on: macos-latest/.test(wfText) && /xcodebuild -workspace unit-demo\.xcworkspace -scheme unit-demo/.test(wfText) && /CODE_SIGNING_ALLOWED=NO/.test(wfText) && /upload-artifact/.test(wfText));
    ok('a GITHUB-IOS.md útmutató elkészült', fs.existsSync(gh.readme) && /7 naponta/.test(fs.readFileSync(gh.readme, 'utf8')));

    /* ---- ismert hibák magyar magyarázata ---- */
    ok('diagnózis: Apple Developer hiány → ingyenes utak', /99 USD/.test(ios.diagnoseIos('no credentials')) && /Szimulátor/.test(ios.diagnoseIos('no credentials')));
    ok('diagnózis: nincs bejelentkezve → belépés', /nincs bejelentkezve/.test(ios.diagnoseIos('EXPO_TOKEN invalid')));
    ok('diagnózis: keret betelt → 15 iOS build / következő hónap', /15 iOS build/.test(ios.diagnoseIos('rate limit exceeded')));
    ok('diagnózis: hálózat', /internetkapcsolat/.test(ios.diagnoseIos('getaddrinfo ENOTFOUND expo.dev')));

    /* ---- apps.js integráció egy valódi TreeAppon ---- */
    const { app } = await apps.createAppAI({ template: 'szokas', name: 'iOS teszt' });
    ok('TreeApp létrejött, az ios rekord alapértelmezett', !!app && app.ios.xtoolOk === false && app.ios.xtoolDaysLeft === 0 && fs.existsSync(path.join(app.dir, 'ios', 'swiftui', 'Package.swift')));
    flags.buildView = { status: 'finished', artifacts: { buildUrl: 'https://expo.dev/artifacts/fake-app.ipa' }, completedAt: new Date().toISOString() };
    const bSim = await apps.buildApp(app.id, 'ios', { profile: 'simulator' });
    ok('apps.buildApp iOS (szimulátor): build elindult, buildId és link a rekordban', bSim.ok === true && bSim.buildId === 'build-abc123' && bSim.profile === 'simulator' && !!bSim.pageUrl, bSim.message);
    const a1 = apps.getApp(app.id);
    ok('a rekord builds.ios mezői mentve', a1.builds.ios && a1.builds.ios.buildId === 'build-abc123' && a1.builds.ios.status === 'in-progress' && a1.builds.ios.profile === 'simulator');
    const rf = await apps.iosRefresh(app.id);
    ok('iosRefresh: az állapot kész lett', rf.ok === true && rf.status === 'finished' && rf.build.status === 'finished' && /kész/.test(rf.message), rf.message);
    const idl = await apps.iosDownload(app.id);
    ok('iosDownload: a .ipa a projekt ios/build mappájában', idl.ok === true && fs.existsSync(idl.path) && path.resolve(path.dirname(idl.path)) === path.resolve(app.dir, 'ios', 'build') && idl.size === 4096, idl.message);
    const a2 = apps.getApp(app.id);
    ok('a letöltött fájl a rekordba került (artifact, artifactPath)', a2.builds.ios.artifactPath === idl.path && a2.builds.ios.status === 'finished' && a2.artifacts.ios.artifactPath === idl.path);
    const xt = await apps.iosXtool(app.id);
    ok('iosXtool: telepítve, 7 napos érvényesség', xt.ok === true && xt.days === 7 && xt.expiresAt > Date.now() + 6 * 86400000, xt.message);
    const a3 = apps.getApp(app.id);
    ok('a rekord ios.xtoolDaysLeft === 7 és az üzenet emlékeztet', a3.ios.xtoolOk === true && a3.ios.xtoolDaysLeft === 7 && /7 nap/.test(a3.ios.xtoolMessage), a3.ios.xtoolMessage);
    const xfail = await (async () => { flags.xtoolCode = 1; flags.xtoolOut = 'Waiting for device'; const r = await apps.iosXtool(app.id); flags.xtoolCode = 0; flags.xtoolOut = ''; return r; })();
    ok('sikertelen xtool telepítés: az iPhone csatlakoztatására figyelmeztet', xfail.ok === false && /iPhone/.test(xfail.message), xfail.message);
    const ghApp = apps.iosGithub(app.id);
    ok('iosGithub: a workflow és az útmutató az ios mappában', ghApp.ok === true && fs.existsSync(ghApp.path) && fs.existsSync(ghApp.readme) && /xcodebuild/.test(fs.readFileSync(ghApp.path, 'utf8')));
    /* bejelentkezés nélkül: érthető üzenet, nem omlik össze */
    try { if (fs.existsSync(statePath)) fs.unlinkSync(statePath); } catch (_) { /* ignore */ }
    blobs.delete('expoSession'); blobs.delete('expoToken'); blobs.delete('expoUser');
    const bNo = await apps.buildApp(app.id, 'ios', { profile: 'preview' });
    ok('bejelentkezés nélküli iOS build: needs=expo és magyar útmutatás', bNo.ok === false && bNo.needs === 'expo' && /Expo\/EAS fiók/.test(bNo.message) && /kártya és telefonszám nélkül/.test(bNo.message), bNo.message);
    ok('az Expo nélküli build naplója is mentődik', fs.existsSync(path.join(app.dir, 'build-ios.log')));

    console.log(`\niOS önteszt: ${passed} ellenőrzés zöld.`);
    process.exit(0);
  } catch (err) {
    console.error('iOS önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
