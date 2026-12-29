'use strict';
/* Visszavonás önteszt (0.3.0): fájl, szerkesztő, jegyzet visszaállítása valódi lemezzel. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-undo-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const ed = require('../src/main/editor');
const undo = require('../src/main/undo');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  undo.init({ dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }) });
  const byte = store.getAgent('byte');
  const ws = store.workspaceDir(byte.id);
  fs.mkdirSync(ws, { recursive: true });

  // 1) Meglévő fájl módosítása: a pillanatkép az eredeti tartalmat tartalmazza, a visszavonás helyreállítja
  const abs = path.join(ws, 'szamla.txt');
  fs.writeFileSync(abs, 'eredeti számla tartalma', 'utf8');
  const id1 = undo.snapshotFile({ kind: 'file', agentId: byte.id, tool: 'write_file', abs, rel: 'szamla.txt' });
  assert.ok(id1, 'van visszavonási azonosító');
  fs.writeFileSync(abs, 'elrontott tartalom', 'utf8');
  let res = undo.revert(id1);
  assert.strictEqual(res.ok, true, `a visszavonás sikerült: ${JSON.stringify(res)}`);
  assert.strictEqual(fs.readFileSync(abs, 'utf8'), 'eredeti számla tartalma', 'a fájl eredeti tartalma visszaállt');
  assert.ok(events.some((e) => e.ch === 'undo:changed'), 'esemény ment a felületnek');
  res = undo.revert(id1);
  assert.strictEqual(res.ok, false, 'ugyanazt a műveletet nem lehet kétszer visszavonni');

  // 2) Új fájl létrehozása: a visszavonás törli a fájlt
  const uj = path.join(ws, 'uj-fajl.txt');
  const id2 = undo.snapshotFile({ kind: 'file', agentId: byte.id, tool: 'write_file', abs: uj, rel: 'uj-fajl.txt' });
  fs.writeFileSync(uj, 'új tartalom', 'utf8');
  res = undo.revert(id2);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(fs.existsSync(uj), false, 'az új fájl a visszavonás után eltűnt');

  // 3) Törölt fájl visszaállítása
  const torolt = path.join(ws, 'torolt.txt');
  fs.writeFileSync(torolt, 'ezt ne töröld', 'utf8');
  const id3 = undo.snapshotFile({ kind: 'file', agentId: byte.id, tool: 'delete_file', abs: torolt, rel: 'torolt.txt', label: 'delete_file: torolt.txt' });
  fs.unlinkSync(torolt);
  res = undo.revert(id3);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(fs.readFileSync(torolt, 'utf8'), 'ezt ne töröld', 'a törölt fájl visszakerült');

  // 4) Szerkesztő dokumentum: az AI módosítása visszavonható
  const doc = ed.create({ name: 'visszavonas.md', content: '# Eredeti\n\nElső bekezdés.' });
  const id4 = undo.snapshotEditor({ agentId: byte.id, tool: 'editor_edit', docId: doc.id, docName: doc.name, content: doc.content, label: 'editor_edit: visszavonas.md' });
  ed.setContent(doc.id, '# Eredeti\n\nElrontott bekezdés.', { coalesce: false });
  res = undo.revert(id4);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(ed.get(doc.id).content, '# Eredeti\n\nElső bekezdés.', 'a szerkesztő tartalma visszaállt');
  assert.ok(events.some((e) => e.ch === 'editor:changed'), 'a szerkesztő értesítést kapott');

  // 5) Jegyzet: visszaáll a cím és a szöveg
  const note = store.createNote({ title: 'Eredeti cím', body: 'eredeti szöveg' });
  const id5 = undo.snapshotNote({ agentId: byte.id, tool: 'note_update', noteId: note.id, title: 'Eredeti cím', body: 'eredeti szöveg' });
  store.updateNote(note.id, { title: 'Elrontott cím', body: 'elrontott szöveg' });
  res = undo.revert(id5);
  assert.strictEqual(res.ok, true);
  const after = store.getNotesState().notes.find((n) => n.id === note.id);
  assert.strictEqual(after.title, 'Eredeti cím', 'a jegyzet címe visszaállt');
  assert.strictEqual(after.body, 'eredeti szöveg', 'a jegyzet szövege visszaállt');

  // 6) Legutóbbi visszavonása (conversationId szerint szűrve)
  const c1 = path.join(ws, 'c1.txt');
  const c2 = path.join(ws, 'c2.txt');
  fs.writeFileSync(c1, 'c1 régi', 'utf8'); fs.writeFileSync(c2, 'c2 régi', 'utf8');
  undo.snapshotFile({ kind: 'file', agentId: byte.id, conversationId: 'conv-a', tool: 'write_file', abs: c1, rel: 'c1.txt' });
  undo.snapshotFile({ kind: 'file', agentId: byte.id, conversationId: 'conv-b', tool: 'write_file', abs: c2, rel: 'c2.txt' });
  fs.writeFileSync(c1, 'c1 új', 'utf8'); fs.writeFileSync(c2, 'c2 új', 'utf8');
  const last = undo.revertLast({ conversationId: 'conv-a' });
  assert.strictEqual(last.ok, true, 'a legutóbbi visszavonása sikerült');
  assert.strictEqual(fs.readFileSync(c1, 'utf8'), 'c1 régi', 'a megfelelő beszélgetés fájlja állt vissza');
  assert.strictEqual(fs.readFileSync(c2, 'utf8'), 'c2 új', 'a másik beszélgetés fájljához nem nyúlt');

  // 7) Nyilvántartás, állapot és a pillanatkép eldobása
  const st = undo.publicState();
  assert.ok(st.total >= 6, 'a nyilvántartásban megvannak a műveletek');
  assert.ok(st.active >= 1, 'van még visszavonható művelet');
  assert.ok(st.entries.every((e) => e.id && e.kind && e.label), 'a nyilvántartás bejegyzései hiányosak');
  const c3 = path.join(ws, 'c3.txt');
  const id6 = undo.snapshotFile({ kind: 'file', agentId: byte.id, tool: 'write_file', abs: c3, rel: 'c3.txt' });
  assert.strictEqual(undo.discard(id6), true, 'a pillanatkép eldobható');
  assert.strictEqual(undo.get(id6), null, 'az eldobott pillanatkép eltűnt');
  assert.strictEqual(undo.revert('undo_nincs_ilyen').ok, false, 'ismeretlen azonosítóra hibaüzenet jön');

  // 8) Perzisztencia: újraindítás után is megvannak a bejegyzések
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'undo.json')), 'az undo.json létezik');
  undo.init({ dataDir: paths.dataDir, emit: () => {} });
  assert.ok(undo.publicState().total >= 6, 'újraindítás után visszatöltődtek a bejegyzések');
  console.log('Visszavonás önteszt OK – fájl módosítás/törlés/létrehozás, szerkesztő, jegyzet, legutóbbi visszavonása, perzisztencia.');
  process.exit(0);
})().catch((err) => { console.error('Visszavonás önteszt HIBA:', err); process.exit(1); });
