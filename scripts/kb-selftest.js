'use strict';
/* Tudásbázis önteszt: bázis létrehozás, darabolás, keresés, törlés, formázás. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-kb-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const kb = require('../src/main/kb');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  kb.initKb();

  // 1) Darabolás
  const longText = Array.from({ length: 40 }, (_, i) => `A(z) ${i + 1}. bekezdés a naplóban: a hegyi tó vize tiszta, a fenyők illata erős.`).join('\n\n');
  const chunks = kb.chunkText(longText);
  assert.ok(chunks.length >= 3, 'a hosszú szöveg több darabra esik');
  assert.ok(chunks.every((c) => c.length <= 1300), 'egy darab sem túl hosszú');
  assert.ok(kb.chunkText('').length === 0, 'üres szövegből nincs darab');
  const huge = 'szó '.repeat(1200);
  const hugeChunks = kb.chunkText(huge);
  assert.ok(hugeChunks.length >= 2 && hugeChunks.every((c) => c.length <= 1300), 'egyetlen hatalmas bekezdés is darabolódik');
  console.log('OK darabolás:', chunks.length, 'darab');

  // 2) Bázis létrehozás és dokumentumok
  const base = kb.createBase({ name: 'Kertészeti jegyzetek', description: 'Növények és gondozásuk' });
  assert.ok(base.id, 'bázis azonosító');
  assert.throws(() => kb.createBase({ name: 'Kertészeti jegyzetek' }), /Már van ilyen nevű/, 'azonos nevű bázis elutasítva');
  const doc1 = kb.addDocument({ baseId: base.id, title: 'Paradicsom', text: 'A paradicsom napfénykedvelő növény. Öntözni reggel érdemes, és a leveleket nem szabad eláztatni. A palántákat május közepén ültetjük ki.' });
  assert.strictEqual(doc1.chunks, 1, 'rövid dokumentum egy darab');
  kb.addDocument({ baseId: base.id, title: 'Fenyőfa gondozása', text: 'A fenyőfa savanyú talajt kedvel. Télen kevesebb vizet igényel. A fenyők illata jellegzetes.\n\n' + longText });
  assert.throws(() => kb.addDocument({ baseId: base.id, title: 'Üres', text: 'rövid' }), /túl rövid/, 'túl rövid szöveg elutasítva');
  assert.throws(() => kb.addDocument({ baseId: 'nincs', title: 'x', text: 'valamilyen hosszabb szöveg itt' }), /nem található/, 'ismeretlen bázis elutasítva');
  const listed = kb.listBases();
  assert.strictEqual(listed.length, 1);
  assert.strictEqual(listed[0].docCount, 2, 'két dokumentum');
  assert.ok(listed[0].chunkCount >= 4, 'több darab');
  console.log('OK bázis és dokumentumok:', listed[0].docCount, 'dokumentum,', listed[0].chunkCount, 'darab');

  // 3) Keresés
  let res = kb.search({ query: 'paradicsom öntözés' });
  assert.ok(res.ok && res.results.length >= 1, 'van találat');
  assert.strictEqual(res.results[0].docTitle, 'Paradicsom', 'a paradicsom dokumentum a legjobb találat');
  assert.ok(res.results[0].text.includes('napfénykedvelő'), 'a találat a megfelelő szövegrészt tartalmazza');
  // ékezet nélküli keresés is talál
  res = kb.search({ query: 'fenyofa illata' });
  assert.ok(res.ok && res.results.length >= 1 && /Fenyőfa/.test(res.results[0].docTitle), 'ékezet nélküli keresés is működik');
  // több találat, sorrend
  res = kb.search({ query: 'hegyi tó fenyők', limit: 3 });
  assert.ok(res.results.length >= 1 && res.results.length <= 3, 'a limit érvényesül');
  // nincs találat
  res = kb.search({ query: 'kvantummechanika' });
  assert.ok(res.ok && res.results.length === 0, 'ismeretlen szóra nincs találat');
  assert.ok(/nincs találat/.test(kb.formatSearchResult(res)), 'a formázás jelzi a hiányt');
  // üres kérdés
  res = kb.search({ query: '   ' });
  assert.ok(!res.ok, 'üres kérdés hiba');
  // bázis szűrés
  const base2 = kb.createBase({ name: 'Munka' });
  kb.addDocument({ baseId: base2.id, title: 'Jegyzőkönyv', text: 'A megbeszélésen a paradicsom termesztéséről és a öntözési rendről is szó esett a csapatban.' });
  res = kb.search({ query: 'paradicsom', baseIds: [base2.id] });
  assert.ok(res.results.length >= 1 && res.results.every((r) => r.baseId === base2.id), 'a bázis szűrés működik');
  res = kb.search({ query: 'paradicsom', baseIds: [base.id] });
  assert.ok(res.results.every((r) => r.baseId === base.id), 'a másik bázis kizárva');
  const fmt = kb.formatSearchResult(kb.search({ query: 'paradicsom' }));
  assert.ok(/^Tudásbázis-találatok/.test(fmt) && /Kertészeti jegyzetek › Paradicsom/.test(fmt), 'a formázott eredmény olvasható');
  console.log('OK keresés és formázás');

  // 4) Módosítás, törlés, mentés
  const renamed = kb.updateBase(base.id, { name: 'Kert', description: 'Új leírás' });
  assert.strictEqual(renamed.name, 'Kert');
  assert.ok(kb.deleteDocument(base.id, doc1.id), 'dokumentum törlése');
  assert.strictEqual(kb.listDocuments(base.id).length, 1, 'egy dokumentum maradt');
  // újratöltés lemezről
  kb.initKb();
  assert.strictEqual(kb.listBases().length, 2, 'a mentett bázisok visszatöltődnek');
  assert.ok(kb.deleteBase(base2.id), 'bázis törlése');
  assert.strictEqual(kb.listBases().length, 1);
  const raw = fs.readFileSync(path.join(config.getPaths().dataDir, 'knowledge.json'), 'utf8');
  assert.ok(raw.includes('Fenyőfa'), 'a tudásbázis a lemezen van');
  console.log('OK módosítás, törlés, tartósság');

  console.log('Tudásbázis önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
