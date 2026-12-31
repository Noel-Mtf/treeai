'use strict';
/* Makró önteszt (0.3.0): felvétel, mentés „receptként”, keresés név szerint, helyőrzők, módosítás, törlés, perzisztencia. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-macro-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const macros = require('../src/main/macros');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  macros.init({ dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }) });

  // 1) Felvétel: lépések gyűjtése, a böngésző és a kérés-típusú eszközök kimaradnak
  let r = macros.startRecording('conv-1', { name: 'Számla letöltése', description: 'Letölti és elmenti a számlát', agentId: 'byte' });
  assert.strictEqual(r.ok, true, 'a felvétel elindult');
  assert.strictEqual(macros.isRecording('conv-1'), true);
  r = macros.startRecording('conv-1', { name: 'Másik' });
  assert.strictEqual(r.ok, false, 'ugyanabban a beszélgetésben nem indulhat két felvétel');
  assert.strictEqual(macros.recordStep('conv-1', 'write_file', { path: 'szamla-{{honap}}.pdf', content: '...' }), true);
  assert.strictEqual(macros.recordStep('conv-1', 'browser', { action: 'navigate', url: 'https://example.com' }), false, 'a böngésző lépés nem kerül a receptbe');
  assert.strictEqual(macros.recordStep('conv-1', 'request_secret', { label: 'jelszó' }), false, 'a titokkérés nem kerül a receptbe');
  assert.strictEqual(macros.recordStep('conv-1', 'editor_edit', { id: 'd1', find: 'a', replace: 'b' }), true);
  const st0 = macros.publicState();
  assert.strictEqual(st0.recordings.length, 1, 'a folyamatban lévő felvétel látszik a felületen');
  assert.strictEqual(st0.recordings[0].stepCount, 2, 'két lépés van felvéve');
  r = macros.stopRecording('conv-1');
  assert.strictEqual(r.ok, true, `a felvétel mentése sikerült: ${JSON.stringify(r)}`);
  assert.strictEqual(r.steps, 2);
  assert.strictEqual(r.macro.name, 'Számla letöltése');
  assert.strictEqual(r.macro.steps.length, 2);
  assert.strictEqual(macros.isRecording('conv-1'), false, 'a felvétel leállt');
  assert.ok(events.some((e) => e.ch === 'macros:changed'), 'esemény ment a felületnek');

  // 2) Keresés név szerint: ékezet nélkül és részlettel is megtalálja
  const m = macros.find('szamla letoltes');
  assert.ok(m, 'a makró ékezet nélküli névvel is megtalálható');
  assert.strictEqual(macros.find(m.id).id, m.id, 'azonosítóval is megtalálható');
  assert.strictEqual(macros.find('nincs ilyen makró'), null);
  assert.ok(macros.describe(m).includes('write_file'), 'a leírás felsorolja a lépéseket');

  // 3) Helyőrzők feloldása ({{kulcs}})
  const steps = macros.resolveSteps(m, { honap: '2026-01' });
  assert.strictEqual(steps[0].args.path, 'szamla-2026-01.pdf', 'a helyőrző behelyettesítve');
  assert.strictEqual(steps[1].tool, 'editor_edit');
  assert.deepStrictEqual(macros.applyParams({ a: ['{{x}}', 2], b: { c: 'x {{y}}' } }, { x: 'X', y: 'Y' }), { a: ['X', 2], b: { c: 'x Y' } });
  assert.strictEqual(macros.applyParams('{{ismeretlen}}', {}), '{{ismeretlen}}', 'az ismeretlen helyőrző érintetlen marad');

  // 4) Üres felvétel nem menthető
  macros.startRecording('conv-2', { name: 'Üres' });
  r = macros.stopRecording('conv-2');
  assert.strictEqual(r.ok, false, 'lépés nélküli felvétel nem menthető');
  assert.strictEqual(macros.isRecording('conv-2'), false, 'a felvétel ilyenkor is lezárul');

  // 5) Azonos nevű makró felülírja a régi receptet, új lépésekkel
  r = macros.add({ name: 'Számla letöltése', steps: [{ tool: 'write_file', args: { path: 'uj.txt', content: 'új' } }] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.updated, true, 'az azonos nevű makró frissült');
  assert.strictEqual(macros.list().length, 1, 'nem lett belőle két makró');
  assert.strictEqual(macros.list()[0].steps[0].args.path, 'uj.txt');

  // 6) Módosítás, futásszámláló, törlés
  r = macros.update(m.id, { name: 'Számla letöltése és mentése', description: 'Új leírás' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(macros.get(m.id).name, 'Számla letöltése és mentése');
  macros.markRun(m.id, 'conv-9');
  assert.strictEqual(macros.get(m.id).runCount, 1);
  assert.strictEqual(macros.get(m.id).lastConversationId, 'conv-9');
  r = macros.add({ name: 'Második makró', steps: [{ tool: 'note_create', args: { title: 'x', body: 'y' } }] });
  assert.strictEqual(macros.list().length, 2);
  r = macros.remove('Masodik makro');
  assert.strictEqual(r.ok, true, 'a makró név szerint is törölhető');
  assert.strictEqual(macros.list().length, 1);
  assert.strictEqual(macros.remove('nincs ilyen').ok, false);

  // 7) Perzisztencia: újraindítás után visszatöltődik
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'macros.json')));
  macros.init({ dataDir: paths.dataDir, emit: () => {} });
  assert.strictEqual(macros.list().length, 1, 'újraindítás után megmaradt a makró');
  assert.strictEqual(macros.list()[0].steps.length, 1);
  console.log('Makró önteszt OK – felvétel, mentés, keresés, helyőrzők, frissítés, törlés, perzisztencia.');
  process.exit(0);
})().catch((err) => { console.error('Makró önteszt HIBA:', err); process.exit(1); });
