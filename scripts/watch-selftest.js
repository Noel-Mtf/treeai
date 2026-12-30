'use strict';
/* Mappa-figyelő önteszt (0.3.0): valódi mappák, új fájl → háttérfeladat, minta, kikapcsolás, törlés. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-watch-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const watchers = require('../src/main/watchers');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  const started = [];
  const jobsStub = {
    ACTIVE_STATES: new Set(['queued', 'running']),
    get: () => null,
    startJob(opts) {
      started.push(opts);
      return { ok: true, id: `job_${started.length}`, conversationId: `conv_${started.length}` };
    }
  };
  watchers.init({ dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }), jobs: jobsStub, notify: () => {}, intervalMs: 0, stableMs: 0 });
  const byte = store.getAgent('byte');
  const folder = path.join(tmp, 'figyelt');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'mar-letezo.txt'), 'régi fájl', 'utf8');

  // 1) Figyelő hozzáadása: a már meglévő fájl nem vált ki feladatot
  let r = watchers.add({ folder: path.join(tmp, 'nincs-ilyen-mappa'), agentId: byte.id });
  assert.strictEqual(r.ok, false, 'nem létező mappára nem lehet figyelőt tenni');
  r = watchers.add({ folder, agentId: byte.id, instruction: 'Olvasd el a(z) {{name}} fájlt ({{file}}), és foglald össze.', patterns: '*.pdf, *.txt' });
  assert.strictEqual(r.ok, true, `a figyelő létrejött: ${JSON.stringify(r)}`);
  const w = r.watcher;
  assert.strictEqual(w.seenCount, 1, 'a meglévő fájl kiinduló állapotba került');
  r = watchers.add({ folder, agentId: byte.id });
  assert.strictEqual(r.ok, false, 'ugyanarra a mappára és ügynökre nem lehet két figyelő');
  let res = watchers.scanWatcher(watchers.get(w.id), { force: true });
  assert.strictEqual(res.triggered.length, 0, 'a meglévő fájl nem indít feladatot');
  assert.strictEqual(started.length, 0);

  // 2) Új fájl érkezik → háttérfeladat indul, a helyőrzők kitöltve
  fs.writeFileSync(path.join(folder, 'szamla-2026.pdf'), 'PDF tartalom', 'utf8');
  res = watchers.scanWatcher(watchers.get(w.id), { force: true });
  assert.strictEqual(res.triggered.length, 1, 'az új fájl kiváltott egy feladatot');
  assert.strictEqual(started.length, 1);
  assert.strictEqual(started[0].agentId, byte.id);
  assert.strictEqual(started[0].source, 'watcher');
  assert.ok(started[0].instruction.includes('szamla-2026.pdf'), 'a fájl neve bekerült az utasításba');
  assert.ok(started[0].instruction.includes(path.join(folder, 'szamla-2026.pdf')), 'a fájl útvonala bekerült az utasításba');
  assert.ok(/Új fájl: szamla-2026\.pdf/.test(started[0].title), 'a feladat címe az új fájlra utal');
  assert.ok(events.some((e) => e.ch === 'watchers:changed'), 'esemény ment a felületnek');
  assert.strictEqual(watchers.publicState().watchers[0].runs.length, 1, 'a találat naplózva van');

  // 3) Ugyanaz a fájl másodszor már nem vált ki feladatot
  res = watchers.scanWatcher(watchers.get(w.id), { force: true });
  assert.strictEqual(res.triggered.length, 0, 'egy fájlt csak egyszer dolgoz fel');
  assert.strictEqual(started.length, 1);

  // 4) Fájlminta: a nem illeszkedő fájl kimarad
  fs.writeFileSync(path.join(folder, 'kep.jpg'), 'JPG', 'utf8');
  res = watchers.scanWatcher(watchers.get(w.id), { force: true });
  assert.strictEqual(res.triggered.length, 0, 'a *.jpg nem illeszkedik a *.pdf, *.txt mintára');

  // 5) Kikapcsolt figyelő nem indít feladatot, de a fájlt látottnek jelöli
  watchers.toggle(w.id, false);
  fs.writeFileSync(path.join(folder, 'kikapcsolt.txt'), 'szöveg', 'utf8');
  res = watchers.scanWatcher(watchers.get(w.id), { force: true });
  assert.strictEqual(res.triggered.length, 0, 'kikapcsolva nem indul feladat');
  assert.strictEqual(started.length, 1);
  assert.strictEqual(watchers.publicState().active, 0, 'a kikapcsolt figyelő nem aktív');
  watchers.toggle(w.id, true);
  assert.strictEqual(watchers.publicState().active, 1);

  // 6) Módosítás (utasítás, minta), majd azonnali átnézés (tick) új fájllal
  r = watchers.update(w.id, { instruction: 'Csak foglald össze: {{name}}', patterns: ['*.csv'] });
  assert.strictEqual(r.ok, true);
  fs.writeFileSync(path.join(folder, 'adatok.csv'), 'a;b\n1;2', 'utf8');
  const tickRes = await watchers.tick({ force: true });
  assert.strictEqual(tickRes.triggered.length, 1, 'a tick megtalálta az új CSV-t');
  assert.strictEqual(started.length, 2);
  assert.strictEqual(started[1].instruction, 'Csak foglald össze: adatok.csv');

  // 7) Minta-illesztés és almappák
  assert.strictEqual(watchers.matchPattern('szamla.PDF', ['*.pdf']), true, 'a minta kis- és nagybetűtől független');
  assert.strictEqual(watchers.matchPattern('kep.jpg', ['*.pdf', '*.txt']), false);
  const sub = path.join(folder, 'alma');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'belso.csv'), 'x', 'utf8');
  assert.strictEqual(watchers.listFiles(folder, false).some((f) => f.endsWith('belso.csv')), false, 'nem rekurzív módban az almappa kimarad');
  assert.strictEqual(watchers.listFiles(folder, true).some((f) => f.endsWith('belso.csv')), true, 'rekurzív módban az almappa is benne van');

  // 8) Törlés és perzisztencia
  r = watchers.remove(w.id);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(watchers.list().length, 0);
  const w2 = watchers.add({ folder, agentId: byte.id, patterns: '*.txt' });
  assert.strictEqual(w2.ok, true);
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'watchers.json')), 'a watchers.json létezik');
  watchers.init({ dataDir: paths.dataDir, emit: () => {}, jobs: jobsStub, intervalMs: 0 });
  assert.strictEqual(watchers.list().length, 1, 'újraindítás után visszatöltődött a figyelő');
  watchers.stop();
  console.log('Mappa-figyelő önteszt OK – kiinduló állapot, új fájl → feladat, helyőrzők, minta, kikapcsolás, tick, rekurzió, perzisztencia.');
  process.exit(0);
})().catch((err) => { console.error('Mappa-figyelő önteszt HIBA:', err); process.exit(1); });
