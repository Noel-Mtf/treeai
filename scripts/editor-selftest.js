'use strict';
/* „+ File” szerkesztő önteszt: dokumentumtár, célzott AI-szerkesztés, visszavonás, mentés, diff, eszközök. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-editor-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const ed = require('../src/main/editor');
const tools = require('../src/main/tools');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();

  // 1) Üres tár és alapértelmezések
  assert.deepStrictEqual(ed.list(), [], 'a szerkesztő kezdetben üres');
  assert.ok(ed.defaultDir() && fs.existsSync(ed.defaultDir()), 'van alapértelmezett mentési mappa');
  const qd = ed.quickDirs();
  assert.ok(Array.isArray(qd) && qd.length >= 1 && qd.every((q) => q.label && q.dir), 'vannak gyorsmappák');
  assert.strictEqual(ed.langFor('jegyzet.md'), 'Markdown');
  assert.strictEqual(ed.langFor('index.js'), 'JavaScript');
  assert.strictEqual(ed.langFor('nincs-kiterjesztes'), 'Szöveg');
  assert.strictEqual(ed.langFor('.env'), 'Környezeti változók');

  // 2) Új dokumentum + gépelés (coalesce: a gyors egymás utáni gépelés egy undo lépés)
  const d0 = ed.create({ name: 'jegyzet.md', content: 'Első sor' });
  assert.strictEqual(d0.name, 'jegyzet.md');
  assert.strictEqual(d0.path, null, 'az új dokumentumnak még nincs útvonala');
  assert.strictEqual(d0.dirty, true, 'a nem üres, mentetlen dokumentum módosítottnak számít');
  let r = ed.setContent(d0.id, 'Első sor\nKávé', { label: 'Gépelés' });
  assert.ok(r.changed);
  r = ed.setContent(d0.id, 'Első sor\nKávé és Tea', { label: 'Gépelés' });
  assert.strictEqual(r.changed, true);
  r = ed.setContent(d0.id, 'Első sor\nKávé és Tea', { label: 'Gépelés' });
  assert.strictEqual(r.changed, false, 'változatlan tartalomnál nincs változás');
  let u = ed.undo(d0.id);
  assert.ok(u.changed);
  assert.strictEqual(u.doc.content, 'Első sor', 'a coalesce miatt egy undo visszavisz a gépelés előtti állapotra');
  assert.strictEqual(u.label, 'Gépelés');
  let rd = ed.redo(d0.id);
  assert.ok(rd.changed);
  assert.strictEqual(rd.doc.content, 'Első sor\nKávé és Tea', 'a redo visszahozza a gépelést');
  assert.strictEqual(ed.undo(d0.id).changed, true);
  assert.strictEqual(ed.redo(d0.id).changed, true);

  // 3) Célzott csere (find/replace): több előfordulás → pontos hiba, majd occurrence és all
  const d1 = ed.create({ name: 'szoveg.txt', content: 'A kávé jó.\nA kávé erős.\nA tea finom.' });
  let f = ed.editFind(d1.id, { find: 'kávé', replace: 'tea' });
  assert.strictEqual(f.ok, false, 'több előfordulásnál nem cserél találomra');
  assert.strictEqual(f.ambiguous, true);
  assert.strictEqual(f.count, 2);
  assert.ok(/2-ször szerepel/.test(f.error));
  f = ed.editFind(d1.id, { find: 'kávé', replace: 'tea', occurrence: 2 });
  assert.ok(f.ok && f.mode === 'find');
  assert.strictEqual(f.replacements, 1);
  assert.strictEqual(f.line, 2, 'a 2. előfordulás a 2. sorban van');
  assert.strictEqual(f.doc.content, 'A kávé jó.\nA tea erős.\nA tea finom.');
  f = ed.editFind(d1.id, { find: 'tea', replace: 'kakaó', all: true });
  assert.ok(f.ok);
  assert.strictEqual(f.replacements, 2);
  assert.strictEqual(f.doc.content, 'A kávé jó.\nA kakaó erős.\nA kakaó finom.');
  f = ed.editFind(d1.id, { find: 'nincs ilyen', replace: 'x' });
  assert.strictEqual(f.ok, false);
  assert.ok(/nem található/.test(f.error));
  f = ed.editFind(d1.id, { find: '', replace: 'x' });
  assert.strictEqual(f.ok, false);
  // a célzott csere után csak a kívánt sor változott, a többi érintetlen
  assert.strictEqual(f && ed.get(d1.id).content.split('\n')[0], 'A kávé jó.', 'az első sor érintetlen maradt');

  // 4) Sorszám szerinti csere és beszúrás
  const d2 = ed.create({ name: 'kod.js', content: 'const a = 1;\nconst b = 2;\nconsole.log(a + b);' });
  let l = ed.editLines(d2.id, { start_line: 2, end_line: 2, new_text: 'const b = 20;' });
  assert.ok(l.ok && l.mode === 'lines');
  assert.strictEqual(l.removed, 1);
  assert.strictEqual(l.added, 1);
  assert.strictEqual(l.doc.content, 'const a = 1;\nconst b = 20;\nconsole.log(a + b);');
  l = ed.editLines(d2.id, { start_line: 1, end_line: 0, new_text: '// fejléc' });
  assert.ok(l.ok);
  assert.strictEqual(l.doc.content.split('\n')[0], '// fejléc', 'beszúrás a sor elé (end_line = start_line − 1)');
  assert.strictEqual(l.doc.content.split('\n').length, 4);
  l = ed.editLines(d2.id, { start_line: 99, end_line: 99, new_text: 'x' });
  assert.strictEqual(l.ok, false);
  assert.ok(/csak 4 sora van/.test(l.error));

  // 5) Teljes újraírás
  const w = ed.writeAll(d2.id, '// új eleje\nconst x = 42;\n');
  assert.ok(w.ok && w.changed);
  assert.strictEqual(w.doc.content, '// új eleje\nconst x = 42;\n');

  // 6) Változások (diff) és összefoglaló
  const st = ed.diffStats('a\nb\nc', 'a\nB\nc\nd');
  assert.ok(st.added >= 1 && st.removed >= 1, 'a diff számol hozzáadott és törölt sort');
  assert.deepStrictEqual(ed.diffStats('', 'a\nb\nc'), { added: 3, removed: 0 }, 'üres (mentetlen) alapnál nincs törölt sor');
  assert.deepStrictEqual(ed.diffStats('a\nb\nc', ''), { added: 0, removed: 3 });
  assert.deepStrictEqual(ed.diffStats('', ''), { added: 0, removed: 0 });
  const dl = ed.diffLines('a\nb', 'a\nc');
  assert.ok(dl.some((x) => x.type === 'same' && x.text === 'a'));
  assert.ok(dl.some((x) => x.type === 'del' && x.text === 'b'));
  assert.ok(dl.some((x) => x.type === 'add' && x.text === 'c'));
  const cs = ed.changeSummary(d0.id);
  assert.ok(cs && typeof cs.added === 'number' && typeof cs.removed === 'number' && cs.lines >= 1 && typeof cs.dirty === 'boolean');

  // 7) Mentés másként: tetszőleges mappa, név és kiterjesztés; meglévő fájl felülírása csak megerősítéssel
  const outDir = path.join(tmp, 'ki', 'mély', 'mappa');
  const target = path.join(outDir, 'kávé-terv.md');
  let sa = ed.saveAs(d0.id, target);
  assert.ok(sa.ok, 'mentés másként bárhová működik: ' + (sa.error || ''));
  assert.strictEqual(sa.doc.path, target);
  assert.strictEqual(sa.doc.name, 'kávé-terv.md');
  assert.strictEqual(sa.doc.dirty, false);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'Első sor\nKávé és Tea');
  assert.ok(fs.existsSync(outDir), 'a hiányzó mappákat létrehozza');
  // mentés a saját helyére
  ed.setContent(d0.id, 'Első sor\nKávé és Tea\nÚj sor', { label: 'Gépelés', coalesce: false });
  assert.strictEqual(ed.get(d0.id).dirty, true);
  let sv = ed.save(d0.id);
  assert.ok(sv.ok);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'Első sor\nKávé és Tea\nÚj sor');
  assert.strictEqual(sv.doc.dirty, false);
  // idegen fájl felülírása csak force-szal
  const idegen = path.join(tmp, 'idegen.txt');
  fs.writeFileSync(idegen, 'valaki másé', 'utf8');
  let ex = ed.saveAs(d1.id, idegen);
  assert.strictEqual(ex.ok, false);
  assert.strictEqual(ex.exists, true);
  assert.strictEqual(fs.readFileSync(idegen, 'utf8'), 'valaki másé', 'megerősítés nélkül nem írja felül');
  ex = ed.saveAs(d1.id, idegen, { force: true });
  assert.ok(ex.ok);
  assert.strictEqual(fs.readFileSync(idegen, 'utf8'), ed.get(d1.id).content);
  // útvonal nélküli dokumentum mentése → needPath
  const d3 = ed.create({ name: 'nev-nelkul.txt', content: 'x' });
  sv = ed.save(d3.id);
  assert.strictEqual(sv.ok, false);
  assert.strictEqual(sv.needPath, true);
  // mappa megadása fájlnév nélkül → magyar hiba
  const dirAsFile = ed.saveAs(d3.id, outDir);
  assert.strictEqual(dirAsFile.ok, false);
  assert.ok(/mappa/i.test(dirAsFile.error));
  // üres útvonal
  assert.strictEqual(ed.saveAs(d3.id, '   ').ok, false);

  // 8) Konfliktus: a fájlt közben más program módosította
  ed.setContent(d0.id, 'Első sor\nKávé és Tea\nÚj sor\nHelyi változás', { label: 'Gépelés', coalesce: false });
  fs.writeFileSync(target, 'Külső program írta át!', 'utf8');
  sv = ed.save(d0.id);
  assert.strictEqual(sv.ok, false);
  assert.strictEqual(sv.conflict, true, 'jelzi, ha a fájl időközben módosult a lemezen');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'Külső program írta át!', 'konfliktusnál nem ír felül');
  sv = ed.save(d0.id, { force: true });
  assert.ok(sv.ok, 'megerősítéssel felülírható');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'Első sor\nKávé és Tea\nÚj sor\nHelyi változás');

  // 9) Újratöltés a lemezről és megnyitás
  fs.writeFileSync(target, 'Lemezről jött tartalom\nmásodik sor', 'utf8');
  const rl = ed.reload(d0.id);
  assert.ok(rl.ok);
  assert.strictEqual(rl.doc.content, 'Lemezről jött tartalom\nmásodik sor');
  assert.strictEqual(rl.doc.dirty, false);
  const op = ed.open(target);
  assert.strictEqual(op.alreadyOpen, true, 'a már nyitott fájlt nem nyitja meg kétszer');
  const ujFajl = path.join(tmp, 'megnyit.md');
  fs.writeFileSync(ujFajl, '# Cím\n\nSzöveg.', 'utf8');
  const op2 = ed.open(ujFajl);
  assert.strictEqual(op2.alreadyOpen, false);
  assert.strictEqual(op2.doc.content, '# Cím\n\nSzöveg.');
  assert.strictEqual(op2.doc.lang, 'Markdown');
  assert.throws(() => ed.open(path.join(tmp, 'nincs-ilyen.md')), /nem található/);
  assert.throws(() => ed.open(outDir), /mappa/);
  const bin = path.join(tmp, 'kep.bin');
  fs.writeFileSync(bin, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
  assert.throws(() => ed.open(bin), /bináris/);
  // relatív útvonal az alapértelmezett mappához képest oldódik fel
  assert.ok(path.isAbsolute(ed.expand('valami.txt')));
  assert.strictEqual(ed.expand('~'), require('os').homedir());

  // 10) Bezárás és perzisztencia
  ed.persistNow();
  const storeFile = path.join(config.getPaths().dataDir, 'editor-docs.json');
  assert.ok(fs.existsSync(storeFile), 'a nyitott dokumentumok a lemezre mentődnek');
  const before = ed.list().length;
  const cl = ed.close(d2.id);
  assert.ok(cl.ok);
  assert.strictEqual(ed.list().length, before - 1);
  assert.strictEqual(ed.close('nincs-ilyen').ok, false, 'ismeretlen azonosítóra nem dob hibát, csak jelzi');
  ed.persistNow();
  ed._reset();
  const after = ed.list();
  assert.strictEqual(after.length, before - 1, 'újratöltés után megmaradnak a dokumentumok');
  assert.ok(after.some((d) => d.path === target), 'a fájlhoz kötött dokumentum útvonala is megmarad');
  assert.ok(!after.some((d) => d.id === d2.id), 'a bezárt dokumentum nem jön vissza');

  // 11) AI eszközök: minden ügynök eléri; célzott szerkesztés, olvasás, mentés
  const byte = store.listAgents().find((a) => a.kind === 'byte');
  const bit = store.listAgents().find((a) => a.kind === 'bit');
  for (const ag of [byte, bit]) {
    const nm = tools.getToolsForAgent(ag).map((t) => t.function.name);
    for (const need of ['editor_list', 'editor_read', 'editor_edit', 'editor_write', 'editor_save']) {
      assert.ok(nm.includes(need), `hiányzó eszköz: ${need}`);
    }
  }
  const events = [];
  const exec = tools.createExecutor({ agent: byte, conversation: { id: 'c1', title: 'teszt' }, emit: (ch, p) => events.push({ ch, p }) });
  const listTxt = await exec.execute('editor_list', {});
  assert.ok(listTxt.includes('megnyit.md') && listTxt.includes('kávé-terv.md'), 'az editor_list felsorolja a nyitott dokumentumokat: ' + listTxt);
  // új dokumentum létrehozása teljes írással (id nélkül)
  const wr = await exec.execute('editor_write', { name: 'ai-jegyzet.md', content: 'Cím\nA kutya boldog.\nA macska alszik.\nVége' });
  assert.ok(/Új dokumentum létrehozva/.test(wr), 'editor_write üzenet: ' + wr);
  const created = ed.list().find((d) => d.name === 'ai-jegyzet.md');
  assert.ok(created, 'az AI új dokumentumot hozott létre a szerkesztőben');
  // célzott csere név alapján
  const e1 = await exec.execute('editor_edit', { id: 'ai-jegyzet.md', find: 'A kutya boldog.', replace: 'A kutya nagyon boldog.' });
  assert.ok(/Kész|sor|csere/i.test(e1), 'editor_edit üzenet: ' + e1);
  const doc1 = ed.get(created.id);
  assert.strictEqual(doc1.content, 'Cím\nA kutya nagyon boldog.\nA macska alszik.\nVége', 'csak a kért sor változott meg');
  assert.strictEqual(doc1.content.split('\n').length, 4, 'nem lett új sor és nem tűnt el sor');
  // a változás visszavonható
  const un = ed.undo(created.id);
  assert.strictEqual(un.doc.content, 'Cím\nA kutya boldog.\nA macska alszik.\nVége');
  ed.redo(created.id);
  // olvasás sorszámozva, intervallummal
  const rtxt = await exec.execute('editor_read', { id: 'ai-jegyzet.md', start_line: 2, end_line: 3 });
  assert.ok(/2\| A kutya nagyon boldog\./.test(rtxt) && /3\| A macska alszik\./.test(rtxt), 'editor_read sorszámozva olvas: ' + rtxt);
  assert.ok(!/4\| Vége/.test(rtxt), 'az intervallumon kívüli sor nem szerepel');
  // hiányzó dokumentum → érthető hiba
  const bad = await exec.execute('editor_read', { id: 'nincs-ilyen-dokumentum' });
  assert.ok(/Hiba/.test(bad));
  // több előfordulás → az eszköz nem cserél találomra
  const amb = await exec.execute('editor_edit', { id: 'ai-jegyzet.md', find: 'a', replace: 'X' });
  assert.ok(/Hiba|szerepel|több/i.test(amb), 'többszörös találatnál pontosítást kér: ' + amb);
  assert.ok(ed.get(created.id).content.includes('A kutya nagyon boldog.'), 'bizonytalan csere nem módosított');
  // sorszám szerinti csere eszközzel
  const e2 = await exec.execute('editor_edit', { id: 'ai-jegyzet.md', start_line: 4, end_line: 4, new_text: 'Vége, kész.' });
  assert.ok(ed.get(created.id).content.endsWith('Vége, kész.'), 'sorszám szerinti csere eszközzel: ' + e2);
  // mentés eszközzel egy tetszőleges útvonalra
  const aiOut = path.join(tmp, 'ai-ki', 'jegyzet.md');
  const e3 = await exec.execute('editor_save', { id: 'ai-jegyzet.md', path: aiOut });
  assert.ok(/Elmentve/.test(e3), 'editor_save üzenet: ' + e3);
  assert.strictEqual(fs.readFileSync(aiOut, 'utf8'), ed.get(created.id).content);
  assert.ok(events.some((e) => e.ch === 'editor:changed' && e.p.reason === 'ai'), 'az AI szerkesztése editor:changed eseményt küld');
  assert.ok(events.some((e) => e.ch === 'editor:changed' && e.p.reason === 'save'), 'a mentés editor:changed eseményt küld');

  // 12) Kézi és AI szerkesztés ugyanabban a veremben: az AI cseréje után a felhasználó visszavonhatja
  const d4 = ed.create({ name: 'kozös.md', content: 'egy\nkettő\nhárom' });
  ed.editFind(d4.id, { find: 'kettő', replace: 'KETTŐ' });
  const back = ed.undo(d4.id);
  assert.strictEqual(back.doc.content, 'egy\nkettő\nhárom', 'az AI szerkesztése a felhasználó Ctrl+Z-jével visszavonható');

  console.log('Szerkesztő (+ File) önteszt OK – dokumentumtár, célzott AI-szerkesztés, visszavonás, mentés, konfliktus, diff, eszközök.');
  process.exit(0);
})().catch((err) => { console.error('Szerkesztő önteszt HIBA:', err); process.exit(1); });
