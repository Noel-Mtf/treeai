'use strict';
/* PDF stúdió önteszt (0.6.0) – tiszta Node, Electron nélkül. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const ps = require('../src/main/pdfstudio');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-pfs-'));
  ps.init({ dir: path.join(dir, 'sessions') });
  const src = path.join(dir, 'bemenet.pdf');
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 4; i++) {
    const p = d.addPage([420, 595]);
    p.drawText(`Oldal ${i} - teszt szoveg`, { x: 40, y: 540, size: 14, font: f });
  }
  fs.writeFileSync(src, await d.save());

  // 1. megnyitás, leírás, renderelés
  const o = await ps.open(src);
  assert.ok(o.ok && o.sessionId, 'megnyílik');
  assert.strictEqual(o.count, 4, '4 oldal');
  assert.strictEqual(o.pages[0].w, 420);
  assert.ok(o.fonts.length >= 5, 'betűtípusok listája');
  const r1 = await ps.render(o.sessionId, 1, 0.6);
  assert.ok(/^data:image\/png;base64,/.test(r1.dataUrl), 'a renderelés PNG-t ad');
  assert.ok(r1.dataUrl.length > 500, 'a kép nem üres');
  const id = o.sessionId;

  // 2. szöveg magyar ékezetekkel (beágyazott betűtípus)
  let a = await ps.apply(id, { type: 'text', page: 1, x: 40, y: 100, text: 'Árvíztűrő tükörfúrógép – őű', size: 14, font: 'sans', color: '#1a237e' });
  assert.ok(/szöveg/.test(a.log), 'szöveg művelet: ' + a.log);
  assert.strictEqual(a.ops, 1);

  // 3. alakzatok, kiemelés, megjegyzés, pecsét, rajz, kép, aláírás
  const png = r1.dataUrl;
  a = await ps.apply(id, { type: 'rect', page: 1, x: 30, y: 200, w: 120, h: 60, color: '#3366cc', fill: false, thickness: 2 });
  assert.ok(/téglalap/.test(a.log));
  a = await ps.apply(id, { type: 'ellipse', page: 1, x: 180, y: 200, w: 80, h: 80, color: '#cc3333', fill: false });
  assert.ok(/ellipszis/.test(a.log));
  a = await ps.apply(id, { type: 'line', page: 1, x1: 30, y1: 300, x2: 300, y2: 300, color: '#222222', thickness: 1.5 });
  assert.ok(/vonal/.test(a.log));
  a = await ps.apply(id, { type: 'highlight', page: 1, x: 40, y: 310, w: 150, h: 18, color: '#ffe066' });
  assert.ok(/kiemelés/.test(a.log));
  a = await ps.apply(id, { type: 'note', page: 1, x: 260, y: 320, w: 120, h: 50, text: 'Megjegyzés: ellenőrizni!' });
  assert.ok(/megjegyzés/.test(a.log));
  a = await ps.apply(id, { type: 'stamp', page: 1, x: 60, y: 400, text: 'JÓVÁHAGYVA', size: 22, color: '#c62828' });
  assert.ok(/pecsét/.test(a.log));
  a = await ps.apply(id, { type: 'freehand', page: 1, points: [[20, 470], [60, 480], [100, 465], [140, 490]], color: '#e91e63', thickness: 2 });
  assert.ok(/rajz/.test(a.log));
  a = await ps.apply(id, { type: 'image', page: 1, x: 300, y: 380, w: 80, h: 60, image: png });
  assert.ok(/kép/.test(a.log));
  a = await ps.apply(id, { type: 'signature', page: 2, x: 250, y: 480, w: 120, h: 40, image: png });
  assert.ok(/aláírás/.test(a.log));

  // 4. oldalműveletek
  a = await ps.apply(id, { type: 'rotate', pages: [2], degrees: 90 });
  assert.ok(/elforgatva 90/.test(a.log));
  assert.strictEqual(a.pages.find((p) => p.n === 2).rot, 90, 'a 2. oldal el van forgatva');
  assert.strictEqual(a.pages.find((p) => p.n === 2).w, 595, 'a látható szélesség/magasság felcserélődik');
  a = await ps.apply(id, { type: 'duplicate', page: 1 });
  assert.strictEqual(a.pages.length, 5, 'megkettőzés');
  a = await ps.apply(id, { type: 'insert_blank', at: 5 });
  assert.strictEqual(a.pages.length, 6, 'üres oldal');
  a = await ps.apply(id, { type: 'insert_image', at: 6, image: png });
  assert.strictEqual(a.pages.length, 7, 'kép oldalként');
  a = await ps.apply(id, { type: 'reorder', order: [7, 1, 2, 3, 4, 5, 6] });
  assert.ok(/új sorrend/.test(a.log));
  assert.strictEqual(a.pages.length, 7);
  a = await ps.apply(id, { type: 'delete', pages: [7] });
  assert.strictEqual(a.pages.length, 6, 'törlés');

  // 5. vízjel, oldalszám, fejléc/lábléc
  a = await ps.apply(id, { type: 'watermark', text: 'PISZKOZAT', size: 48, opacity: 0.2 });
  assert.ok(/vízjel/.test(a.log));
  a = await ps.apply(id, { type: 'pagenumbers', position: 'bottom-center', format: '{n} / {total}', start: 1 });
  assert.ok(/oldalszámok/.test(a.log));
  a = await ps.apply(id, { type: 'headerfooter', header: 'TreeAI teszt – {date}', footer: '{title} · {n}. oldal', title: 'Bemenet' });
  assert.ok(/fejléc/.test(a.log));

  // 6. szöveg keresése és kiolvasása
  const sr = await ps.search(id, 'teszt');
  assert.ok(sr.hits.length >= 1, 'keresés talál');
  assert.strictEqual(sr.hits[0].page, 1, 'az első találat az 1. oldalon');

  // 7. visszavonás / újra
  const before = a.ops;
  const u = await ps.undo(id);
  assert.strictEqual(u.ops, before - 1, 'visszavonás');
  assert.ok(u.canRedo, 'újra lehetséges');
  const rd = await ps.redo(id);
  assert.strictEqual(rd.ops, before, 'újra');
  // teljes visszavonás az elejére
  while ((await ps.undo(id)).canUndo) { /* addig */ }
  const z = await ps.describe((await ps.open(src)).sessionId);
  assert.strictEqual(z.count, 4);
  // visszateszünk egy szöveget, hogy legyen mit menteni
  const id2 = (await ps.open(src)).sessionId;
  await ps.apply(id2, { type: 'text', page: 1, x: 40, y: 60, text: 'Mentés előtti sor', size: 12 });
  const sv = await ps.save(id2, path.join(dir, 'kimenet.pdf'));
  assert.ok(sv.ok && fs.statSync(sv.path).size > 1000, 'mentés');
  const back = await PDFDocument.load(fs.readFileSync(sv.path));
  assert.strictEqual(back.getPageCount(), 4, 'a mentett PDF 4 oldalas');

  // 8. kitakarás (redact): az oldal képpé alakul, a szöveg eltűnik
  const id3 = (await ps.open(src)).sessionId;
  const before3 = await ps.texts(id3);
  assert.ok(/Oldal 1/.test(before3.texts[0]), 'a szöveg kiolvasható a kitakarás előtt');
  const rr = await ps.apply(id3, { type: 'redact', page: 1, rects: [[30, 520, 300, 40]] });
  assert.ok(/kitakarva/.test(rr.log), 'kitakarás: ' + rr.log);
  const after3 = await ps.texts(id3);
  assert.ok(!/Oldal 1/.test(after3.texts[0] || ''), 'a kitakart oldal szövege eltűnt: ' + JSON.stringify((after3.texts[0] || '').slice(0, 60)));
  assert.ok(/Oldal 2/.test(after3.texts[1] || ''), 'a többi oldal érintetlen');

  // 9. űrlap kitöltése
  const form = await PDFDocument.create();
  const fp = form.addPage([400, 300]);
  const ff = await form.embedFont(StandardFonts.Helvetica);
  fp.drawText('Név:', { x: 30, y: 240, size: 12, font: ff });
  const tf = form.getForm().createTextField('nev');
  tf.addToPage(fp, { x: 100, y: 230, width: 200, height: 22 });
  const cb = form.getForm().createCheckBox('elfogad');
  cb.addToPage(fp, { x: 100, y: 180, width: 18, height: 18 });
  const formPath = path.join(dir, 'urlap.pdf');
  fs.writeFileSync(formPath, await form.save());
  const fo = await ps.open(formPath);
  assert.strictEqual(fo.fields.length, 2, 'két űrlapmező');
  assert.strictEqual(fo.fields.find((x) => x.name === 'nev').type, 'text');
  const fr = await ps.apply(fo.sessionId, { type: 'form_fill', fields: { nev: 'Nagy Béla', elfogad: true } });
  assert.ok(/2 űrlapmező/.test(fr.log), 'űrlap kitöltve: ' + fr.log);
  const fr2 = await ps.apply(fo.sessionId, { type: 'form_flatten' });
  assert.ok(/véglegesítve/.test(fr2.log));

  // 9/b. magyar ékezetes űrlapkitöltés (ő, ű – a beépített Helvetica nem tudná), új űrlapmező létrehozása
  const fo2 = await ps.open(formPath);
  const fr3 = await ps.apply(fo2.sessionId, { type: 'form_fill', fields: { nev: 'Árvíztűrő tükörfúrógép', elfogad: true } });
  assert.ok(/2 űrlapmező/.test(fr3.log), 'magyar ékezetes űrlap kitöltve: ' + fr3.log);
  assert.strictEqual(fr3.fields.find((x) => x.name === 'nev').value, 'Árvíztűrő tükörfúrógép', 'az űrlapmező értéke ékezetesen mentődik');
  const fa = await ps.apply(fo2.sessionId, { type: 'form_add', page: 1, name: 'email', kind: 'text', value: 'teszt@árvíz.hu', x: 100, y: 120, w: 200, h: 22 });
  assert.ok(/űrlapmező létrehozva: email/.test(fa.log), 'új űrlapmező: ' + fa.log);
  assert.strictEqual(fa.fields.length, 3, 'három űrlapmező');
  assert.strictEqual(fa.fields.find((x) => x.name === 'email').value, 'teszt@árvíz.hu');
  assert.ok(Array.isArray(fa.opList) && fa.opList.some((o) => o.type === 'form_add' && o.name === 'email'), 'a műveletlista tartalmazza az új mezőt');
  assert.ok(fa.opList.every((o) => !('image' in o)), 'a műveletlista nem tartalmaz képadatot');
  let badField = false;
  try { await ps.apply(fo2.sessionId, { type: 'form_add', page: 1, name: 'email' }); } catch (e) { badField = /Már van ilyen nevű/.test(e.message); }
  assert.ok(badField, 'kétszer ugyanaz az űrlapmezőnév nem hozható létre');
  const fr4 = await ps.apply(fo2.sessionId, { type: 'form_flatten' });
  assert.ok(/véglegesítve/.test(fr4.log), 'magyar ékezetes űrlap véglegesítve: ' + fr4.log);
  assert.strictEqual(fr4.fields.length, 0, 'véglegesítés után nincs kitölthető mező');
  const savedForm = await ps.save(fo2.sessionId, path.join(dir, 'urlap-kesz.pdf'));
  assert.ok(savedForm.ok && fs.existsSync(savedForm.path), 'a kitöltött űrlap elmentve');

  // 10. metaadatok
  const id4 = (await ps.open(src)).sessionId;
  let mr = await ps.apply(id4, { type: 'meta', meta: { title: 'Teszt dokumentum', author: 'TreeAI', keywords: 'teszt, pdf' } });
  assert.ok(/metaadatok mentve/.test(mr.log));
  assert.strictEqual(mr.meta.title, 'Teszt dokumentum');
  mr = await ps.apply(id4, { type: 'meta', remove: true });
  assert.strictEqual(mr.meta.title, '', 'metaadat törölve');

  // 11. kinyerés, egyesítés, szétvágás
  const ex = await ps.extractToFile(id4, [1, 2], path.join(dir, 'kinyert.pdf'));
  assert.ok(ex.ok && fs.existsSync(ex.path));
  assert.strictEqual((await PDFDocument.load(fs.readFileSync(ex.path))).getPageCount(), 2, 'kinyert PDF 2 oldalas');
  const mg = await ps.mergeFiles([src, ex.path], path.join(dir, 'egyesitett.pdf'));
  assert.strictEqual(mg.pages, 6, 'egyesítve 4 + 2 oldal');
  const sp = await ps.splitFile(src, path.join(dir, 'darabok'), { groups: [[1, 2], [3], [4]] });
  assert.strictEqual(sp.files.length, 3, '3 darab');
  assert.strictEqual((await PDFDocument.load(fs.readFileSync(sp.files[0]))).getPageCount(), 2);

  // 12. hibakezelés
  let bad = false;
  try { await ps.apply(id4, { type: 'delete', pages: [1, 2, 3, 4] }); } catch (e) { bad = /Nem törölhető minden oldal/.test(e.message); }
  assert.ok(bad, 'minden oldal nem törölhető');
  bad = false;
  try { await ps.apply(id4, { type: 'rotate', pages: [99], degrees: 90 }); } catch (e) { bad = /Nincs 99\. oldal/.test(e.message); }
  assert.ok(bad, 'hibás oldalszám');
  bad = false;
  try { await ps.apply(id4, { type: 'ismeretlen' }); } catch (e) { bad = /Ismeretlen PDF-művelet/.test(e.message); }
  assert.ok(bad, 'ismeretlen művelet');
  assert.strictEqual(ps.toPagePoint({ getSize: () => ({ width: 400, height: 600 }), getRotation: () => ({ angle: 0 }) }, 10, 20).y, 580);
  const rotPage = { getSize: () => ({ width: 400, height: 600 }), getRotation: () => ({ angle: 90 }) };
  assert.deepStrictEqual(ps.toPagePoint(rotPage, 10, 20), { x: 20, y: 10 }, '90°-os oldal pontátszámítás');

  for (const s of [id, id2, id3, fo.sessionId, fo2.sessionId, id4]) { try { ps.close(s); } catch (_) { /* ignore */ } }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK pdfstudio önteszt – megnyitás/renderelés, magyar ékezetes szöveg, alakzatok, kép, aláírás, oldalműveletek, vízjel, oldalszám, fejléc, keresés, visszavonás/újra, mentés, kitakarás, űrlap, metaadat, kinyerés/egyesítés/szétvágás');
})().catch((e) => { console.error('FAIL pdfstudio-selftest:', (e && e.stack) || e); process.exit(1); });
