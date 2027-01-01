'use strict';
/*
 * TreeAI 0.4.6 – TreeApps (app-stúdió) önteszt.
 *
 * Electron nélkül, helyi Firestore utánzattal (scripts/relay-mock.js) végigpróbálja:
 *   - a hat kész sablont és a tíz ötletet, a platformlistát (android, windows, ios),
 *   - a kész sablonból való azonnali app-készítést (szokas): három munkamappa (android/, windows/, ios/)
 *     és az előnézet (preview.html) létrejön, minden fájl a helyén van,
 *   - a valódi Android projektet: settings.gradle.kts, app/build.gradle.kts, AndroidManifest.xml,
 *     MainActivity.kt (APP_SPEC JSON-nel), a beépített Gradle wrapper (gradlew, gradle-wrapper.jar),
 *     és a Kotlin forrás fordítható szerkezetét (package, class MainActivity, setContent, APP_SPEC),
 *   - a Windows projektet: package.json (electron + electron-builder, portable), main.js, index.html
 *     (a preview.html ablak-változata), build-windows.bat/.sh,
 *   - az iOS projektet: Expo (package.json, app.json, eas.json, App.tsx), SwiftUI források
 *     (swiftui/<Név>App.swift, ContentView.swift), README-IOS.md,
 *   - a demó módú AI-készítést (createAppAI prompttal: bevásárlólista → sablon, források, notice),
 *   - a demó módú AI-módosítást (aiEditApp: „legyen egy statisztika képernyő is, kékkel” → új képernyő,
 *     új szín, a források és az előnézet újraíródnak, a „változott” jelzés beáll, ha közzé volt téve),
 *   - az élő előnézetet valódi HTTP-kéréssel (preview.html 200, tartalmazza a specifikációt),
 *   - az exportot (exportZip: érvényes ZIP, android/MainActivity.kt és windows/package.json benne),
 *   - a közzétételt a WebPages alá (treeaiPages/<pageId> kind:'app', appId, screens), a visszavonást,
 *     a törlést (távoli + helyi),
 *   - a 8 TreeApps AI-eszközt (create_app, update_app, build_app, install_app, list_apps, publish_app,
 *     unpublish_app, delete_app) a chat-kártyával (type:'app'),
 *   - opcionálisan (TREEAI_APPS_GRADLE=1) a VALÓDI Android fordítását: a generált projekt Gradle-lel
 *     lefordul, és kész APK keletkezik (a Sandboxon / a fejlesztőgépen Java 17 + Android SDK kell hozzá),
 *     utána az install_app és a kész APK-t tartalmazó export is.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-apps-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const apps = require('../src/main/apps');
const templates = require('../src/main/apps-templates');
const pages = require('../src/main/pages');
const preview = require('../src/main/preview');
const studioAi = require('../src/main/studio-ai');
const tools = require('../src/main/tools');
const { createMock } = require('./relay-mock');

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks), text: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}
function field(d, name) {
  const f = (d.fields || {})[name];
  if (!f) return undefined;
  if (f.stringValue != null) return f.stringValue;
  if (f.integerValue != null) return Number(f.integerValue);
  if (f.booleanValue != null) return f.booleanValue;
  if (f.doubleValue != null) return Number(f.doubleValue);
  return undefined;
}
function isZip(buf) { return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04; }
let passed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('HIBA:', name, extra != null ? extra : ''); process.exitCode = 1; throw new Error('apps-selftest: ' + name); }
  passed += 1;
  console.log('OK', name);
}
function cardOf(text) {
  const i = String(text).indexOf(tools.CARD_MARK);
  if (i < 0) return null;
  try { return JSON.parse(String(text).slice(i + tools.CARD_MARK.length)); } catch (_) { return null; }
}
function bodyOf(text) { const i = String(text).indexOf(tools.CARD_MARK); return i < 0 ? String(text) : String(text).slice(0, i); }

(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    ok('van adatkönyvtár', !!(paths && paths.dataDir));
    store.initStore();
    const relayOptions = { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl };
    pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });
    apps.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions });

    /* ---- állapot, sablonok, ötletek ---- */
    const st = apps.getState();
    ok('platformok: android, windows, ios', st.platforms.map((p) => p.id).join(',') === 'android,windows,ios');
    ok('hat sablon', st.templates.length === 6 && st.templates.some((t) => t.id === 'szokas') && st.templates.some((t) => t.id === 'pomodoro'));
    ok('tíz ötlet', st.ideas.length === 10 && st.ideas.every((i) => i.emoji && i.title && i.prompt));
    ok('kezdetben üres a tár', Array.isArray(st.projects) && st.projects.length === 0);

    /* ---- sablonból azonnali app ---- */
    const { app: a1 } = await apps.createAppAI({ template: 'szokas', name: 'Napi rutin' });
    ok('szokás sablonból készült app', !!a1 && a1.id && a1.name === 'Napi rutin' && a1.template === 'szokas');
    const d1 = a1.dir;
    for (const f of [
      'preview.html', 'spec.json',
      'android/settings.gradle.kts', 'android/build.gradle.kts', 'android/gradle.properties', 'android/app/build.gradle.kts',
      'android/app/src/main/AndroidManifest.xml', 'android/app/src/main/res/values/strings.xml', 'android/app/src/main/res/values/themes.xml',
      'android/gradlew', 'android/gradle/wrapper/gradle-wrapper.jar', 'android/gradle/wrapper/gradle-wrapper.properties', 'android/README.md',
      'windows/package.json', 'windows/main.js', 'windows/index.html', 'windows/build-windows.bat', 'windows/build-windows.sh', 'windows/README.md',
      'ios/package.json', 'ios/app.json', 'ios/eas.json', 'ios/babel.config.js', 'ios/App.tsx', 'ios/README-IOS.md'
    ]) ok('fájl a helyén: ' + f, fs.existsSync(path.join(d1, f)));
    const ktDir = path.join(d1, 'android/app/src/main/java/hu/treeai/app');
    const ktPath = fs.readdirSync(ktDir).map((n) => path.join(ktDir, n, 'MainActivity.kt')).find((f) => fs.existsSync(f));
    ok('MainActivity.kt létezik a hu.treeai.app csomag alatt', !!ktPath, ktDir);
    const kt = fs.readFileSync(ktPath, 'utf8');
    ok('MainActivity.kt: package, Compose, APP_SPEC JSON', /^package hu\.treeai\.app\.[a-z0-9]+$/m.test(kt) && kt.includes('class MainActivity : ComponentActivity()') && kt.includes('setContent') && kt.includes('const val APP_SPEC = "'));
    const specJson = kt.match(/const val APP_SPEC = "((?:[^"\\]|\\.)*)"/);
    ok('APP_SPEC visszafejthető érvényes JSON', (() => { try { const o = JSON.parse(JSON.parse('"' + specJson[1] + '"')); return o && Array.isArray(o.screens) && o.screens.length >= 2; } catch (_) { return false; } })());
    ok('MainActivity.kt: mind az öt képernyőtípus kezelve', ['CounterCard', 'ChecklistCard', 'NotesCard', 'TimerCard', 'InfoCard'].every((x) => kt.includes('fun ' + x)));
    ok('Android manifest: TreeApps téma, indító activity', /Theme\.TreeApps/.test(fs.readFileSync(path.join(d1, 'android/app/src/main/AndroidManifest.xml'), 'utf8')) && /MAIN/.test(fs.readFileSync(path.join(d1, 'android/app/src/main/AndroidManifest.xml'), 'utf8')));
    const pkg = JSON.parse(fs.readFileSync(path.join(d1, 'windows/package.json'), 'utf8'));
    ok('Windows package.json: electron + electron-builder portable', /electron/.test(JSON.stringify(pkg.devDependencies)) && /electron-builder/.test(JSON.stringify(pkg.devDependencies)) && pkg.build && pkg.build.win && JSON.stringify(pkg.build.win.target).includes('portable') && pkg.build.portable && /\$\{version\}\.exe$/.test(pkg.build.portable.artifactName));
    const wh = fs.readFileSync(path.join(d1, 'windows/index.html'), 'utf8');
    ok('Windows index.html: a teljes ablak változat (body.window, __APP_SPEC__)', wh.includes('class="window"') && wh.includes('__APP_SPEC__') && wh.includes('Napi rutin'));
    const ip = JSON.parse(fs.readFileSync(path.join(d1, 'ios/package.json'), 'utf8'));
    ok('iOS package.json: expo + react-native + eas build script', /expo/.test(JSON.stringify(ip.dependencies)) && /react-native/.test(JSON.stringify(ip.dependencies)) && /eas build -p ios --profile preview/.test(ip.scripts['build:ios']));
    ok('iOS package.json: ingyenes szimulátor build script', /eas build -p ios --profile simulator/.test(ip.scripts['build:ios:sim'] || ''));
    const eas = JSON.parse(fs.readFileSync(path.join(d1, 'ios/eas.json'), 'utf8'));
    ok('iOS eas.json: preview profil (internal)', eas.build && eas.build.preview && eas.build.preview.distribution === 'internal');
    ok('iOS eas.json: simulator profil (ingyenes, Apple fiók nélkül)', !!(eas.build && eas.build.simulator && eas.build.simulator.ios && eas.build.simulator.ios.simulator === true));
    ok('iOS App.tsx: mind az öt képernyőtípus', ['counter', 'checklist', 'notes', 'timer', 'info'].every((k) => fs.readFileSync(path.join(d1, 'ios/App.tsx'), 'utf8').includes(`'${k}'`)));
    const swiftRoot = path.join(d1, 'ios/swiftui');
    ok('SwiftUI: xtool SwiftPM csomag (Package.swift + xtool.yml)', fs.existsSync(path.join(swiftRoot, 'Package.swift')) && /bundleID: hu\.treeai\.apps\./.test(fs.readFileSync(path.join(swiftRoot, 'xtool.yml'), 'utf8')));
    const swiftSources = fs.existsSync(path.join(swiftRoot, 'Sources')) ? fs.readdirSync(path.join(swiftRoot, 'Sources')) : [];
    const swiftDir = swiftSources.length ? path.join(swiftRoot, 'Sources', swiftSources[0]) : '';
    const swiftFiles = swiftDir && fs.existsSync(swiftDir) ? fs.readdirSync(swiftDir) : [];
    ok('SwiftUI forrás: Sources/<Név>/<Név>App.swift + ContentView.swift', swiftFiles.some((f) => /App\.swift$/.test(f)) && swiftFiles.includes('ContentView.swift'));
    const swiftContent = swiftFiles.includes('ContentView.swift') ? fs.readFileSync(path.join(swiftDir, 'ContentView.swift'), 'utf8') : '';
    ok('SwiftUI ContentView: TabView + AppStorage', /TabView/.test(swiftContent) && /AppStorage/.test(swiftContent));
    const swiftReadme = fs.readFileSync(path.join(d1, 'ios/README-IOS.md'), 'utf8');
    ok('README-IOS: az ingyenes utak (Expo simulator, xtool 7 nap, Codemagic, GitHub Actions)', /simulator/.test(swiftReadme) && /xtool dev/.test(swiftReadme) && /Codemagic/.test(swiftReadme) && /GitHub Actions/.test(swiftReadme) && /7 nap/.test(swiftReadme));
    ok('előnézet HTML: specifikáció és a motor', (() => { const h = fs.readFileSync(path.join(d1, 'preview.html'), 'utf8'); return h.includes('__APP_SPEC__') && h.includes('class="preview"') && h.includes('localStorage'); })());
    ok('dekorált rekord: létezik, van előnézet, nincs kész fordítás', a1.exists === true && a1.artifacts && !a1.artifacts.android.artifactPath && a1.screens.length >= 2);

    /* ---- demó AI-készítés ---- */
    const r2 = await apps.createAppAI({ prompt: 'Bevásárlólista: tej, kenyér, tojás pipálható listával', title: 'Heti bevásárlás' });
    ok('demó AI: bevásárlólista sablonból', r2.app.source === 'demo' && r2.app.name === 'Heti bevásárlás' && r2.app.spec.screens.some((s) => s.kind === 'checklist') && /demó/i.test(r2.notice || ''));
    ok('demó AI: források mindhárom platformra', fs.existsSync(path.join(r2.app.dir, 'android/app/build.gradle.kts')) && fs.existsSync(path.join(r2.app.dir, 'windows/main.js')) && fs.existsSync(path.join(r2.app.dir, 'ios/App.tsx')));
    const r3 = await apps.createAppAI({ prompt: 'Saját ötlet: madármegfigyelő alkalmazás fajokkal és helyszínekkel', title: 'Madárfigyelő' });
    ok('demó AI: ismeretlen téma → info + checklist + notes', r3.app.spec.screens.length === 3 && r3.app.spec.screens.map((s) => s.kind).join(',') === 'info,checklist,notes');
    const bad = await apps.createAppAI({ prompt: '', title: '', template: '' }).then(() => null).catch((e) => e);
    ok('üres kérésre hibaüzenet', !!bad && /leírást/i.test(bad.message));

    /* ---- demó AI-módosítás (többkörös szerkesztés) ---- */
    const before = apps.getApp(a1.id).spec.screens.length;
    const ed = await apps.aiEditApp(a1.id, 'Legyen egy statisztika képernyő is, és legyen kék');
    ok('AI módosítás: új képernyő + új szín', ed.app.spec.screens.length === before + 1 && ed.app.spec.accent === '#2563eb' && /statisztika/i.test(ed.app.spec.screens[ed.app.spec.screens.length - 1].title));
    ok('AI módosítás: a források és az előnézet újraíródtak', fs.readFileSync(path.join(a1.dir, 'preview.html'), 'utf8').includes('Statisztika') || fs.readFileSync(ktPath, 'utf8').includes('Statisztika'));
    ok('AI módosítás: naplóbejegyzés', apps.getApp(a1.id).log.some((l) => /AI módosítás/.test(l.text)));
    const ed2 = await apps.aiEditApp(a1.id, 'Legyen piros');
    ok('AI módosítás: színváltás', ed2.app.spec.accent === '#dc2626');

    /* ---- élő előnézet ---- */
    const pv = await apps.previewApp(a1.id);
    ok('előnézet: helyi cím', !!(pv && pv.ok && /^http:\/\/127\.0\.0\.1:\d+\//.test(pv.url)), pv && pv.error);
    const hres = await httpGet(pv.url);
    ok('előnézet HTTP 200 + a specifikáció benne', hres.status === 200 && hres.text.includes('__APP_SPEC__') && hres.text.includes('Napi rutin'));

    /* ---- export ---- */
    const ex = apps.exportZip(a1.id, 'android');
    ok('exportZip: érvényes ZIP', ex.ok && fs.existsSync(ex.path) && isZip(fs.readFileSync(ex.path)));
    const AdmZip = require('adm-zip');
    const zn = new AdmZip(ex.path).getEntries().map((e) => e.entryName);
    ok('exportZip: tartalmazza az Android forrást, kihagyja a build mappát', zn.some((n) => /^android\/.*MainActivity\.kt$/.test(n)) && zn.some((n) => n === 'android/gradlew') && !zn.some((n) => /(^|\/)(build|\.gradle|node_modules)\//.test(n)));
    const exw = apps.exportZip(a1.id, 'windows');
    ok('exportZip: Windows forrás', exw.ok && new AdmZip(exw.path).getEntries().some((e) => e.entryName === 'windows/package.json'));

    /* ---- közzététel a WebPages alá ---- */
    const pub = await apps.publishApp(a1.id);
    ok('közzététel: nyilvános cím a /pages/ alatt', pub.published === true && /\/pages\/[a-z0-9-]+$/i.test(pub.url), pub.url);
    const pg = pages.getPage(pub.pageId);
    ok('közzétett oldal létezik a WebPages tárban', !!(pg && pg.exists));
    const pageHtml = fs.readFileSync(path.join(pg.dir, 'index.html'), 'utf8');
    ok('közzétett oldal: az app előnézete', pageHtml.includes('__APP_SPEC__') && pageHtml.includes('Napi rutin'));
    const doc = mock.docs().find((d) => d.key === 'treeaiPages/' + pub.pageId);
    ok('Firestore: treeaiPages/<id> kind:app', !!doc && field(doc, 'kind') === 'app' && field(doc, 'appId') === a1.id && field(doc, 'published') === true);
    ok('Firestore: appExtra (appName, screens)', field(doc, 'appName') === 'Napi rutin' && Number(field(doc, 'screens')) >= 2);
    const chunks = mock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pub.pageId + '/chunks/'));
    ok('Firestore: chunkolt tartalom feltöltve', Array.isArray(chunks) && chunks.length >= 1);
    const unp = await apps.unpublishApp(a1.id);
    ok('visszavonás: published=false, a mappa megmarad', unp.published === false && fs.existsSync(path.join(a1.dir, 'preview.html')));
    const doc2 = mock.docs().find((d) => d.key === 'treeaiPages/' + pub.pageId);
    ok('Firestore: a visszavont oldal published=false', !!doc2 && field(doc2, 'published') === false);

    /* ---- AI-eszközök (create_app, update_app, build_app, install_app, list_apps, publish_app, unpublish_app, delete_app) ---- */
    for (const n of ['create_app', 'update_app', 'build_app', 'install_app', 'list_apps', 'publish_app', 'unpublish_app', 'delete_app']) {
      ok('eszköz a listában: ' + n, tools.TOOL_NAMES.has(n) && tools.ALL_TOOLS.some((t) => t.function && t.function.name === n));
    }
    ok('összes eszköz: 171', tools.ALL_TOOLS.length === 171, tools.ALL_TOOLS.length);
    const events = [];
    const exe = tools.createExecutor({ agent: { id: 'bit', name: 'Bit' }, conversation: { id: 'c1' }, emit: (ch, p) => events.push([ch, p]), rpc: async () => ({}), requestApproval: async () => true, requestSecret: async () => ({}), runSubAgent: async () => ({}), signal: { aborted: false } });
    const tCreate = await exe.execute('create_app', { prompt: 'Pomodoro időzítő tanuláshoz', title: 'Fókuszóra' });
    const cCreate = cardOf(tCreate);
    ok('create_app: szöveg + app kártya', /Elkészült/.test(bodyOf(tCreate)) && !!cCreate && cCreate.type === 'app' && /^[a-z0-9-]+$/i.test(cCreate.id));
    const idT = cCreate.id;
    ok('create_app: apps:changed esemény', events.some((e) => e[0] === 'apps:changed'));
    const tList = await exe.execute('list_apps', {});
    ok('list_apps: felsorolja az appokat', tList.includes(idT) && tList.includes('Napi rutin') && tList.includes('Fókuszóra'));
    const tUpd = await exe.execute('update_app', { app: idT, instruction: 'Legyen egy jegyzet képernyő is' });
    ok('update_app: AI módosítás + kártya', /Módosítva/.test(bodyOf(tUpd)) && cardOf(tUpd) && cardOf(tUpd).type === 'app' && cardOf(tUpd).screens >= 3);
    const tUpd2 = await exe.execute('update_app', { app: idT, name: 'Fókuszóra Plusz', accent: '#16a34a' });
    ok('update_app: közvetlen mezők', cardOf(tUpd2) && cardOf(tUpd2).title === 'Fókuszóra Plusz' && apps.getApp(idT).accent === '#16a34a');
    const tInst0 = await exe.execute('install_app', { app: idT, platform: 'android' });
    ok('install_app: kész APK nélkül érthető hiba', /Hiba/.test(tInst0) && /fordítsd|Fordítás|Még nincs/i.test(tInst0), tInst0);
    const tBad = await exe.execute('create_app', { template: 'nincsilyen' });
    ok('create_app: ismeretlen sablon hibaüzenet', /Hiba/.test(tBad) && tBad.includes('szokas'));
    const tNo = await exe.execute('build_app', { app: 'nincs-ilyen-app' });
    ok('build_app: ismeretlen app hibaüzenet', /Hiba/.test(tNo) && /list_apps/.test(tNo));
    const tPub = await exe.execute('publish_app', { app: idT });
    ok('publish_app: közzétéve + kártya published', /Közzétéve/.test(bodyOf(tPub)) && cardOf(tPub) && cardOf(tPub).published === true && /\/pages\//.test(cardOf(tPub).url));
    const tUnp = await exe.execute('unpublish_app', { app: idT });
    ok('unpublish_app: visszavonva', /visszavonva/.test(bodyOf(tUnp)) && cardOf(tUnp) && cardOf(tUnp).published === false);
    const tPub2 = await exe.execute('publish_app', { app: idT });
    ok('publish_app: újraközzététel', /Közzétéve/.test(bodyOf(tPub2)) && cardOf(tPub2).published === true);
    const tDel = await exe.execute('delete_app', { app: idT });
    ok('delete_app: törölve (helyi + távoli)', /Töröltem/.test(tDel) && !fs.existsSync(path.join(apps.root(), idT)));
    ok('delete_app: a többi app megmaradt', apps.listApps().some((g) => g.id === a1.id) && apps.listApps().some((g) => g.id === r2.app.id));

    /* ---- valódi Android fordítás (opcionális, TREEAI_APPS_GRADLE=1) ---- */
    if (String(process.env.TREEAI_APPS_GRADLE || '') === '1') {
      const jv = apps._build.findJava();
      const sdk = apps._build.findAndroidSdk(path.join(a1.dir, 'android'));
      ok('gradle fordításhoz Java és Android SDK elérhető', !!jv && !!sdk, `java=${!!jv} sdk=${!!sdk}`);
      const t0 = Date.now();
      const b = await apps.buildApp(a1.id, 'android', { autoFix: true });
      ok('VALÓDI Android fordítás: kész APK', b.ok === true && /\.apk$/i.test(b.artifact || '') && fs.existsSync(b.artifactPath) && fs.statSync(b.artifactPath).size > 1000000, b.message);
      console.log('   Android fordítás ideje:', Math.round((Date.now() - t0) / 1000), 'mp, APK:', b.artifact, Math.round(fs.statSync(b.artifactPath).size / 1024), 'KB');
      const after = apps.getApp(a1.id);
      ok('a fordítás bekerült a rekordba (builds.android.ok, artifact)', after.builds.android.ok === true && after.artifacts.android.artifactPath === b.artifactPath);
      const tInst = await exe.execute('install_app', { app: a1.id, platform: 'android' });
      ok('install_app: kész APK elküldve / mappa', /APK|apk/.test(bodyOf(tInst)) && !/Hiba/.test(bodyOf(tInst)), bodyOf(tInst).slice(0, 200));
      const exApk = apps.exportZip(a1.id, 'android');
      ok('exportZip fordítás után is érvényes (a build mappa nélkül)', exApk.ok && isZip(fs.readFileSync(exApk.path)));
      // A Windows .exe fordítása (npm install + electron-builder) Windowson / wine-nal működik, itt nem
      // próbáljuk ki (a Sandboxon több száz MB letöltés és wine kellene hozzá) – csak a hiányzó Expo fiók
      // esetét ellenőrizzük, ami ingyenes fiók nélkül érthető üzenetet kell adjon.
      const bios = await apps.buildApp(a1.id, 'ios', { autoFix: false });
      ok('iOS fordítás: ingyenes Expo fiók nélkül érthető üzenet', bios.ok === true || bios.needs === 'expo' || /Expo|EAS/i.test(bios.message || ''), bios.message);
    }

    console.log(`\nTreeApps önteszt: ${passed} ellenőrzés zöld.`);
    try { preview.closeAll(); } catch (_) { /* ignore */ }
    await mock.stop();
    process.exit(0);
  } catch (err) {
    try { preview.closeAll(); } catch (_) { /* ignore */ }
    try { await mock.stop(); } catch (_) { /* ignore */ }
    console.error('TreeApps önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
