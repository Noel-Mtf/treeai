'use strict';
/* Fájltudás önteszt: létrehozás, írás, olvasás, listázás, feltöltés, keresés, eszközök, törlés. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-fk-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const fk = require('../src/main/fileknowledge');
const tools = require('../src/main/tools');
(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  // 1) Üres tár
  assert.deepStrictEqual(fk.list(), [], 'a Fájltudás kezdetben üres');
  // 2) Létrehozás és írás-olvasás
  const a = fk.create('jegyzet.md', '# Első jegyzet\n\nA hegyi tó vize tiszta.');
  assert.strictEqual(a.path, 'jegyzet.md');
  assert.strictEqual(a.kind, 'text');
  const b = fk.create('jegyzet.md', 'második');
  assert.ok(/^jegyzet-\d+\.md$/.test(b.path), 'azonos névnél sorszámozott nevet kap');
  const read = fk.read('jegyzet.md');
  assert.ok(read.text.includes('hegyi tó'), 'a szöveg visszaolvasható');
  fk.write('tervek/lista.txt', 'tej, kenyér, kávé');
  assert.strictEqual(fk.list().length, 3, 'alkönyvtárba írt fájl is megjelenik');
  // 3) Biztonság: kilépés a mappából nem engedett
  assert.throws(() => fk.read('../titok.txt'), /Érvénytelen útvonal/, 'nem lehet a Fájltudáson kívülre lépni');
  assert.throws(() => fk.write('../kint.md', 'x'), /Érvénytelen útvonal/, 'írásnál sem lehet kilépni a mappából');
  assert.throws(() => fk.read('nincs-ilyen.md'), /nem található/);
  // 4) Keresés név és tartalom szerint
  const byName = fk.search('tervek');
  assert.ok(byName.some((f) => f.path === 'tervek/lista.txt'), 'névre keresés talál');
  const byContent = fk.search('hegyi tó');
  assert.ok(byContent.length === 1 && byContent[0].where === 'content' && byContent[0].snippet.includes('hegyi tó'), 'tartalomra keresés talál és kiemel');
  assert.deepStrictEqual(fk.search('nincs benne ilyen szó xyz'), [], 'nincs találat üres listát ad');
  // 5) Feltöltés (kép és szöveg) bájtokból
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f00050001ffa2f3d5a50000000049454e44ae426082', 'hex');
  const img = fk.importBuffer('kep.png', png);
  assert.strictEqual(img.kind, 'image');
  const imgRead = fk.read('kep.png');
  assert.ok(imgRead.dataUrl.startsWith('data:image/png;base64,'), 'a kép dataUrl-ként olvasható');
  const pdf = fk.importBuffer('doksi.pdf', Buffer.from('%PDF-1.4 teszt'));
  assert.strictEqual(pdf.kind, 'pdf');
  assert.ok(/PDF/.test(fk.read('doksi.pdf').note || ''), 'a PDF jelzi, hogy nem szövegként szerkeszthető');
  // 6) Forrásfájl beemelése útvonalról
  const srcFile = path.join(tmp, 'behuzott.md');
  fs.writeFileSync(srcFile, 'Behúzott fájl tartalma.', 'utf8');
  const imported = fk.importPaths([srcFile, path.join(tmp, 'nincs.txt')]);
  assert.strictEqual(imported.length, 1, 'csak a létező fájl kerül be');
  assert.strictEqual(imported[0].name, 'behuzott.md');
  // 7) Kontextus az AI-nak
  const summary = fk.contextSummary();
  assert.ok(summary.includes('jegyzet.md') && summary.includes('behuzott.md'), 'a rendszerprompt összefoglaló listázza a fájlokat');
  const forTool = fk.readForTool('jegyzet.md');
  assert.ok(forTool.text.includes('Első jegyzet'));
  // 8) AI eszközök: minden ügynök eléri, és működnek a handlerek
  const byte = store.getAgent('byte'); const bit = store.getAgent('bit');
  for (const ag of [byte, bit]) {
    const names = tools.getToolsForAgent(ag).map((t) => t.function.name);
    for (const need of ['fk_list', 'fk_read', 'fk_write']) assert.ok(names.includes(need), `${ag.name} eléri a ${need} eszközt`);
  }
  const events = [];
  const ex = tools.createExecutor({ agent: byte, conversation: { id: 'c1' }, emit: (ch, p) => events.push({ ch, p }) });
  const w = await ex.execute('fk_write', { path: 'ai-jegyzet.md', content: '# AI jegyzet\n\nEzt az AI írta.' });
  assert.ok(/Elmentve a Fájltudásba: ai-jegyzet\.md/.test(w), 'fk_write visszajelzése magyar');
  assert.ok(events.some((e) => e.ch === 'fk:changed' && e.p.action === 'ai-write' && e.p.path === 'ai-jegyzet.md'), 'fk:changed esemény ment');
  const list = await ex.execute('fk_list', {});
  assert.ok(list.includes('ai-jegyzet.md') && list.includes('jegyzet.md'), 'fk_list listázza a fájlokat');
  const q = await ex.execute('fk_list', { query: 'hegyi' });
  assert.ok(q.includes('jegyzet.md'), 'fk_list kereséssel is működik');
  const r = await ex.execute('fk_read', { path: 'ai-jegyzet.md' });
  assert.ok(r.includes('Fájl: ai-jegyzet.md') && r.includes('Ezt az AI írta.'), 'fk_read visszaadja a tartalmat');
  const rImg = await ex.execute('fk_read', { path: 'kep.png' });
  assert.ok(/kép/.test(rImg), 'fk_read képre magyarázatot ad');
  // 9) Törlés
  fk.remove('ai-jegyzet.md');
  assert.ok(!fk.list().some((f) => f.path === 'ai-jegyzet.md'), 'törlés után eltűnik');
  assert.throws(() => fk.remove('ai-jegyzet.md'), /nem található/);
  // 10) Méret formázás
  assert.strictEqual(fk.humanSize(512), '512 B');
  assert.ok(/KB/.test(fk.humanSize(2048)));
  console.log('Fájltudás önteszt OK – létrehozás, írás, olvasás, feltöltés, keresés, AI eszközök, törlés.');
  process.exit(0);
})().catch((err) => { console.error('Fájltudás önteszt HIBA:', err); process.exit(1); });
