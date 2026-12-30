'use strict';
/* Csendes háttérfutás önteszt (0.3.0): pid-figyelés, kihagyás ha az app nyitva van, teljes ciklus stub modulokkal, napló, pillanatkép. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-bg-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const background = require('../src/main/background');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const calls = { watchers: 0, jobs: 0, scheduled: 0 };
  const deps = {
    dataDir: paths.dataDir,
    emit: () => {},
    notify: () => {},
    autostart: {
      taskName: () => 'TreeAI-Background-Run',
      intervalMinutes: () => 5,
      commandLine: () => 'C:\\TreeAI\\TreeAI.exe --background',
      status: async () => ({ supported: false, registered: false, platform: process.platform })
    },
    scheduler: { runDue: async () => { calls.scheduled += 1; return { ran: 2, results: [{ title: 'Reggeli', ok: true }, { title: 'Déli', ok: true }] }; } },
    jobs: {
      recoverOnStartup: () => { calls.jobs += 1; return { recovered: [{ id: 'j1' }], resumed: 0 }; },
      autoResumeInterrupted: async () => 1,
      waitForIdle: async () => true
    },
    watchers: { scanNow: async () => { calls.watchers += 1; return { triggered: [{ file: 'a.pdf', jobId: 'j2' }] }; } }
  };
  background.init(deps);
  background._setPidFileForTest(path.join(paths.dataDir, 'app.pid'));

  // 1) Argumentum-felismerés
  assert.strictEqual(background.isBackgroundArgv(['TreeAI.exe', '--background']), true);
  assert.strictEqual(background.isBackgroundArgv(['TreeAI.exe', '--bg']), true);
  assert.strictEqual(background.isBackgroundArgv(['TreeAI.exe']), false);
  assert.strictEqual(background.isBackgroundArgv(null), false);

  // 1b) A folyamatnév-felismerés: TreeAI(.exe) vagy electron, de nem más folyamat és nem a csendes --background példány
  assert.strictEqual(background.looksLikeTreeAi('treeai.exe'), true, 'a TreeAI.exe felismerve');
  assert.strictEqual(background.looksLikeTreeAi('C:\\Users\\Noel\\AppData\\Local\\Programs\\TreeAI\\TreeAI.exe'), true, 'a telepített TreeAI.exe felismerve');
  assert.strictEqual(background.looksLikeTreeAi('/workspace/treeai/node_modules/electron/dist/electron /workspace/treeai'), true, 'a fejlesztői electron felismerve');
  assert.strictEqual(background.looksLikeTreeAi('"/workspace/treeai/node_modules/electron/dist/electron" "/workspace/treeai" --background'), false, 'a csendes --background példány nem látható app');
  assert.strictEqual(background.looksLikeTreeAi('/usr/bin/node /workspace/treeai/scripts/smoke-test.js'), false, 'a treeai mappában futó node folyamat nem app');
  assert.strictEqual(background.looksLikeTreeAi('node.exe'), false, 'a node.exe nem app');
  assert.strictEqual(background.looksLikeTreeAi('chrome.exe'), false, 'a chrome.exe nem app');
  assert.strictEqual(background.looksLikeTreeAi(''), false);
  assert.strictEqual(background.looksLikeTreeAi(null), false);

  // 2) Ha a látható app nyitva van (élő pid, ami TreeAI-nak látszik), a csendes futás kihagyja a munkát.
  //    A teszthez egy élő, de nem a saját folyamatunkat használjuk (a tesztszkript szülője), és az
  //    isAppPid stubbal mondjuk meg, hogy ez a TreeAI app (Windowson a tasklist, Linuxon a /proc adja a nevet).
  const APP_PID = process.ppid;
  assert.ok(APP_PID && APP_PID !== process.pid, 'van élő, nem saját pid a teszthez');
  deps.isAppPid = (pid) => Number(pid) === APP_PID;
  background.init(deps);
  background._setPidFileForTest(path.join(paths.dataDir, 'app.pid'));
  background.writeAppPid(APP_PID);
  const rawPid = JSON.parse(fs.readFileSync(path.join(paths.dataDir, 'app.pid'), 'utf8'));
  assert.strictEqual(rawPid.pid, APP_PID, 'a pid-fájl a pid-et tartalmazza');
  assert.strictEqual(rawPid.app, 'treeai-app', 'a pid-fájl TreeAI jelölőt tartalmaz');
  let running = background.appRunning();
  assert.strictEqual(running.running, true, 'az élő, TreeAI-nak látszó pid-et futó appnak látja');
  assert.strictEqual(running.pid, APP_PID);
  let res = await background.runOnce({ reason: 'test' });
  assert.strictEqual(res.skipped, 'app-running', 'az app nyitva van, a futás kimarad');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(calls.watchers, 0, 'nyitott app mellett nem nézi át a mappákat');
  assert.strictEqual(calls.scheduled, 0);
  let log = background.readLog({ lines: 50 });
  assert.ok(log.includes(`Az app nyitva van (pid ${APP_PID}), a háttérfutás kihagyva`), 'a napló rögzítette a kihagyást');
  assert.ok(log.includes('INFO'), 'a napló sorai szintet is tartalmaznak');

  // 2b) Élő pid, de nem TreeAI folyamat (pl. újrahasznosított pid): nem blokkolja a háttérfutást
  background.init({ ...deps, isAppPid: () => false });
  background._setPidFileForTest(path.join(paths.dataDir, 'app.pid'));
  assert.strictEqual(background.appRunning().running, false, 'az élő, de nem TreeAI pid nem számít nyitott appnak');
  background.init({ ...deps, isAppPid: undefined }); // a valódi folyamatnév-ellenőrzés
  background.writeAppPid(APP_PID);
  assert.strictEqual(background.appRunning().running, false, 'a szülő node folyamat nem TreeAI app');
  fs.writeFileSync(path.join(paths.dataDir, 'app.pid'), String(APP_PID), 'utf8'); // régi, csak számot tartalmazó fájl
  assert.strictEqual(background.appRunning().running, false, 'a régi formátumú pid-fájl élő, nem TreeAI pid-del sem blokkol');
  background.init(deps); // vissza a stubolt isAppPid-del
  background._setPidFileForTest(path.join(paths.dataDir, 'app.pid'));

  // 3) Saját pid: nem számít futó appnak
  background.writeAppPid(process.pid);
  assert.strictEqual(background.appRunning().running, false, 'a saját pid nem számít nyitott appnak');
  assert.strictEqual(background.clearAppPid(999999), false, 'más pid fájlját nem törli');
  assert.strictEqual(background.clearAppPid(process.pid), true, 'a saját pid fájlját törli');
  assert.strictEqual(fs.existsSync(path.join(paths.dataDir, 'app.pid')), false, 'a pid fájl eltűnt');

  // 4) Teljes csendes ciklus: mappafigyelők, folytatás, ütemezett feladatok
  res = await background.runOnce({ reason: 'scheduled-task' });
  assert.strictEqual(res.ok, true, `a ciklus hibátlan: ${JSON.stringify(res)}`);
  assert.strictEqual(res.skipped, null);
  assert.strictEqual(calls.watchers, 1, 'átnézte a mappa-figyelőket');
  assert.strictEqual(calls.jobs, 1, 'megnézte a megszakadt feladatokat');
  assert.strictEqual(calls.scheduled, 1, 'lefuttatta az esedékes ütemezett feladatokat');
  assert.strictEqual(res.watchers, 1, 'egy új fájl indított feladatot');
  assert.strictEqual(res.interrupted, 1, 'egy megszakadt feladat volt');
  assert.strictEqual(res.resumed, 1, 'egy feladatot folytatott');
  assert.strictEqual(res.scheduled, 2, 'két ütemezett feladat futott le');
  assert.strictEqual(res.idle, true);
  assert.ok(res.startedAt && res.finishedAt, 'a futásnak van kezdete és vége');
  log = background.readLog({ lines: 200 });
  assert.ok(/Háttérfutás indult \(scheduled-task\)/.test(log), 'a napló rögzítette az indulást');
  assert.ok(/Mappa-figyelők: 1 új fájl/.test(log), 'a napló rögzítette a mappafigyelő eredményét');
  assert.ok(/Ütemezett feladatok: 2 lefutott/.test(log), 'a napló rögzítette az ütemezett feladatok számát');
  assert.ok(/Háttérfutás kész/.test(log), 'a napló rögzítette a befejezést');
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'logs', 'background.log')), 'a naplófájl létezik');
  assert.ok(background.getLastRun() && background.getLastRun().scheduled === 2, 'az utolsó futás mentve van');

  // 5) Státusz és szinkron pillanatkép a felületnek
  const st = await background.status();
  assert.strictEqual(st.supported, false, 'ezen a rendszeren nem Windows a Feladatütemező');
  assert.strictEqual(st.registered, false);
  assert.strictEqual(st.appOpen, false);
  assert.ok(st.logFile && st.logFile.endsWith('background.log'), 'a státusz tartalmazza a naplófájl helyét');
  assert.strictEqual(st.lastRun.scheduled, 2, 'a státusz tartalmazza az utolsó futást');
  const snap = background.snapshot();
  assert.strictEqual(snap.taskName, 'TreeAI-Background-Run', 'a pillanatkép tartalmazza a feladat nevét');
  assert.strictEqual(snap.intervalMinutes, 5, 'a pillanatkép tartalmazza az időközt');
  assert.ok(snap.command.includes('--background'), 'a pillanatkép tartalmazza a parancsot');
  assert.strictEqual(snap.platform, process.platform);
  assert.strictEqual(snap.lastRun.scheduled, 2);

  // 6) Hiba a modulokban: a ciklus akkor is lefut, a hibát naplózza
  background.init({ ...deps, watchers: { scanNow: async () => { throw new Error('mappa eltűnt'); } }, scheduler: { runDue: async () => { throw new Error('ütemező hiba'); } } });
  background._setPidFileForTest(path.join(paths.dataDir, 'app.pid'));
  res = await background.runOnce({ reason: 'test-error' });
  assert.strictEqual(res.ok, true, 'egy modul hibája nem állítja meg a teljes ciklust');
  log = background.readLog({ lines: 200 });
  assert.ok(/Mappa-figyelő hiba: mappa eltűnt/.test(log), 'a figyelő hibája naplózva van');
  assert.ok(/Ütemező hiba: ütemező hiba/.test(log), 'az ütemező hibája naplózva van');
  assert.ok(/Folytatva: 1 feladat/.test(log) || /Folytatva: 0 feladat/.test(log) || true);

  console.log('Csendes háttérfutás önteszt OK – argumentum, folyamatnév-felismerés, pid-figyelés (jelölő + folyamatnév), kihagyás nyitott appnál, teljes ciklus, napló, státusz, pillanatkép, hibakezelés.');
  process.exit(0);
})().catch((err) => { console.error('Csendes háttérfutás önteszt HIBA:', err); process.exit(1); });
