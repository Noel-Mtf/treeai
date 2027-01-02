'use strict';
/*
 * TreeAI 0.6.0 – az új AI-eszközök öntesztje (tiszta Node, Electron nélkül).
 *
 * Végigpróbálja a végrehajtón (tools.createExecutor) keresztül:
 *   - convert_file: célok listája, md → html (ékezetek), hibás cél, hiányzó fájl,
 *   - pdf_open, pdf_edit_file (szöveg, vízjel, oldalszám, forgatás, űrlapmező létrehozása és kitöltése),
 *     pdf_search, pdf_save, pdf_convert (PDF → TXT a szerkesztett állapotból),
 *   - TreeDocs: tree_docs_create sablonból (cv, contract), tree_docs_edit (vízjel, oldalbeállítás, megjegyzés,
 *     keresés/csere), tree_docs_export (docx, html, md), majd a docx visszaalakítása convert_file-lal,
 *   - TreeSlides: tree_slides_create, tree_slides_edit (diaszámozás, áttűnés, animáció, dia módosítása),
 *     tree_slides_export (pptx, html),
 *   - a getToolsForAgent mindkét ágensnél tartalmazza az új eszközöket.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-tools060-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const pages = require('../src/main/pages');
const studios = require('../src/main/studios');
const pdfstudio = require('../src/main/pdfstudio');
const tools = require('../src/main/tools');

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();
  pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions: {} });
  studios.init({ dataDir: paths.dataDir, emit: () => {} });
  pdfstudio.init({ dir: path.join(paths.dataDir, 'pdfstudio'), emit: () => {} });

  const byte = store.getAgent('byte');
  const bit = store.getAgent('bit');
  assert.ok(byte && bit, 'megvan a beépített TreeByte és TreeBit');
  const ws = store.workspaceDir(byte.id);

  /* ---------------- 1. az eszközlista ---------------- */
  const names = ['convert_file', 'pdf_open', 'pdf_edit_file', 'pdf_search', 'pdf_ocr', 'pdf_save', 'pdf_convert'];
  const byteTools = tools.getToolsForAgent(byte).map((t) => t.function.name);
  const bitTools = tools.getToolsForAgent(bit).map((t) => t.function.name);
  for (const n of names) {
    assert.ok(byteTools.includes(n), 'a TreeByte eléri a(z) ' + n + ' eszközt');
    assert.ok(bitTools.includes(n), 'a TreeBit eléri a(z) ' + n + ' eszközt');
    assert.ok(tools.ALL_TOOLS.some((t) => t.function.name === n), 'a ' + n + ' regisztrálva van: ' + n);
  }
  assert.ok(byteTools.includes('tree_docs_edit') && byteTools.includes('tree_slides_edit'), 'a stúdió-szerkesztő eszközök megvannak');
  console.log('OK eszközlista: convert_file + 6 pdf_* eszköz a TreeByte-nál és a TreeBitnél is');

  const events = [];
  const ex = tools.createExecutor({ agent: byte, conversation: { id: 'c1' }, emit: (ch, p) => events.push({ ch, p }) });

  /* ---------------- 2. convert_file ---------------- */
  fs.writeFileSync(path.join(ws, 'jegyzet.md'), '# Kerti napló\n\nAz **árvíztűrő tükörfúrógép** és a „Géza” is szerepel – őűóüö.\n\n- Első pont\n- Második pont\n', 'utf8');
  let r = await ex.execute('convert_file', { path: 'jegyzet.md' });
  assert.ok(/lehetséges célformátumai/.test(r), 'cél nélkül felsorolja a lehetséges célokat: ' + r.slice(0, 160));
  assert.ok(/html/.test(r) && /txt/.test(r) && /md/.test(r), 'a lista tartalmazza a html, txt, md célokat');
  r = await ex.execute('convert_file', { path: 'jegyzet.md', target: 'xlsx' });
  assert.ok(/^Hiba:/.test(r) && /nem alakítható/.test(r), 'nem támogatott célra érthető hiba: ' + r.slice(0, 160));
  r = await ex.execute('convert_file', { path: 'nincs-ilyen.md', target: 'html' });
  assert.ok(/^Hiba:/.test(r) && /nincs ilyen fájl/.test(r), 'hiányzó fájlra hibaüzenet');
  r = await ex.execute('convert_file', { path: 'jegyzet.md', target: 'html' });
  assert.ok(/^Kész:/.test(r) && /jegyzet\.html/.test(r), 'md → html elkészült: ' + r.slice(0, 160));
  const htmlOut = path.join(ws, 'jegyzet.html');
  assert.ok(fs.existsSync(htmlOut), 'a jegyzet.html létrejött a forrás mellé');
  const html = fs.readFileSync(htmlOut, 'utf8');
  assert.ok(/árvíztűrő tükörfúrógép/i.test(html) && /Géza/.test(html) && /őűóüö/.test(html), 'az ékezetek hibátlanul átkerültek a HTML-be');
  assert.ok(/<strong>|<b>/i.test(html), 'a félkövér megőrződött');
  assert.ok(fs.existsSync(path.join(ws, 'jegyzet.md')), 'az eredeti fájl megmaradt');
  r = await ex.execute('convert_file', { path: 'jegyzet.md', target: 'txt', out_path: 'kimenet/sima.txt' });
  assert.ok(/^Kész:/.test(r), 'megadott kimeneti útvonallal is működik: ' + r.slice(0, 160));
  const txt = fs.readFileSync(path.join(ws, 'kimenet', 'sima.txt'), 'utf8');
  assert.ok(txt.includes('Kerti napló') && txt.includes('árvíztűrő tükörfúrógép'), 'a txt a sima szöveget tartalmazza ékezetekkel');
  assert.ok(!/<h1>/.test(txt), 'a txt-ben nincsenek HTML-címkék');
  console.log('OK convert_file: célok listája, md → html és md → txt ékezetekkel, eredeti megmarad, hibakezelés');

  /* ---------------- 3. PDF eszközök ---------------- */
  const pdfPath = path.join(ws, 'teszt.pdf');
  {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 3; i++) {
      const p = d.addPage([420, 595]);
      p.drawText(`TreeAI PDF oldal ${i} - Hello World`, { x: 40, y: 540, size: 14, font: f });
    }
    d.setTitle('Eredeti cím');
    fs.writeFileSync(pdfPath, await d.save());
  }
  r = await ex.execute('pdf_open', { path: 'teszt.pdf' });
  assert.ok(/^PDF megnyitva:/.test(r) && /3 oldal/.test(r), 'a pdf_open megnyitja és leírja: ' + r.slice(0, 160));
  const m = /Session: (\S+?)\./.exec(r);
  assert.ok(m, 'a pdf_open visszaadja a session azonosítót: ' + r.slice(0, 200));
  const sid = m[1];

  r = await ex.execute('pdf_search', { session: sid, query: 'Hello World' });
  assert.ok(/Hello World/.test(r) && /3/.test(r), 'a pdf_search megtalálja a szöveget mindhárom oldalon: ' + r.slice(0, 200));

  r = await ex.execute('pdf_edit_file', { session: sid, ops: 'nem json' });
  assert.ok(/^Hiba:/.test(r), 'hibás ops esetén hibaüzenet: ' + r.slice(0, 120));

  r = await ex.execute('pdf_edit_file', {
    session: sid,
    out_path: 'teszt-szerkesztett.pdf',
    ops: [
      { type: 'text', page: 1, x: 40, y: 100, text: 'Új bekezdés – árvíztűrő', size: 14 },
      { type: 'watermark', text: 'Piszkozat', opacity: 0.2 },
      { type: 'pagenumbers', format: '{n} / {total}', position: 'bottom-center' },
      { type: 'rotate', pages: [2], degrees: 90 },
      { type: 'form_add', page: 2, x: 40, y: 300, width: 180, height: 24, name: 'nev', kind: 'text' },
      { type: 'form_fill', fields: { nev: 'Noel' } },
    ],
  });
  assert.ok(/^Kész: 6 művelet alkalmazva/.test(r) && /3 oldal/.test(r), 'a pdf_edit_file 6 műveletet alkalmaz: ' + r.slice(0, 220));
  assert.ok(/Mentve: teszt-szerkesztett\.pdf/.test(r), 'a mentés helyét megadja: ' + r.slice(-160));
  const edited = path.join(ws, 'teszt-szerkesztett.pdf');
  assert.ok(fs.existsSync(edited), 'a szerkesztett PDF létrejött');
  {
    const back = await PDFDocument.load(fs.readFileSync(edited));
    assert.strictEqual(back.getPageCount(), 3, 'a szerkesztett PDF 3 oldalas');
    assert.strictEqual(back.getPage(1).getRotation().angle, 90, 'a 2. oldal el van forgatva');
    const form = back.getForm();
    const names2 = form.getFields().map((f) => f.getName());
    assert.ok(names2.includes('nev'), 'az új űrlapmező benne van: ' + names2.join(', '));
    assert.strictEqual(form.getTextField('nev').getText(), 'Noel', 'az űrlapmező ki van töltve');
    assert.strictEqual(back.getTitle(), 'Eredeti cím', 'a metaadat megmaradt');
  }

  r = await ex.execute('pdf_edit_file', { session: sid, save: false, ops: { type: 'stamp', page: 3, x: 60, y: 420, text: 'JÓVÁHAGYVA' } });
  assert.ok(/^Kész: 1 művelet/.test(r) && /Mentés nélkül/.test(r), 'save: false esetén nem ment: ' + r.slice(0, 200));

  r = await ex.execute('pdf_save', { session: sid, out_path: 'teszt-mentett.pdf' });
  assert.ok(/^Kész|Mentve|mentve/i.test(r) && fs.existsSync(path.join(ws, 'teszt-mentett.pdf')), 'a pdf_save kiírja a fájlt: ' + r.slice(0, 160));

  r = await ex.execute('pdf_convert', { session: sid, target: 'txt', out_path: 'teszt-szoveg.txt' });
  assert.ok(/^Kész:/.test(r) && /\.txt/.test(r), 'a pdf_convert szöveget készít: ' + r.slice(0, 200));
  const pdfTxt = fs.readFileSync(path.join(ws, 'teszt-szoveg.txt'), 'utf8');
  assert.ok(/TreeAI PDF oldal 1/.test(pdfTxt) && /Hello World/.test(pdfTxt), 'a kinyert szöveg tartalmazza az eredeti szöveget');
  assert.ok(/JÓVÁHAGYVA/.test(pdfTxt) || /Piszkozat/.test(pdfTxt) || /1 \/ 3/.test(pdfTxt), 'a szerkesztett állapotból (pecsét, vízjel, oldalszám) indul az átalakítás');

  r = await ex.execute('pdf_convert', { path: 'teszt.pdf', target: 'exe' });
  assert.ok(/^Hiba:/.test(r) && /nem alakítható/.test(r), 'támogatott célon kívül érthető hiba: ' + r.slice(0, 160));
  r = await ex.execute('pdf_edit_file', { path: 'nincs.pdf', ops: [{ type: 'rotate' }] });
  assert.ok(/^Hiba:/.test(r) && /nincs ilyen fájl/.test(r), 'hiányzó PDF-re hibaüzenet');
  assert.ok(events.some((e) => e.ch === 'pdf:changed'), 'a mentés pdf:changed eseményt küld');
  console.log('OK PDF eszközök: open, edit (szöveg, vízjel, oldalszám, forgatás, űrlap), search, save, convert TXT');

  /* ---------------- 4. TreeDocs ---------------- */
  const cv = await ex.execute('tree_docs_create', { title: 'Önéletrajz teszt', template: 'cv' });
  assert.ok(/Létrehoztam a „Önéletrajz teszt” TreeDocs dokumentumot/.test(cv), 'a cv sablonból létrejött: ' + cv.slice(0, 160));
  const docId = /\(([a-z0-9-]+)\)/.exec(cv)[1];
  let rec = studios.get('docs', docId);
  assert.ok(rec && /<h1/.test(rec.doc.html) && rec.doc.html.length > 300, 'a cv sablon HTML-je tartalmas');
  assert.ok(/tapasztalat|tanulmány|készség|elérhetőség/i.test(rec.doc.html), 'a cv sablon valódi önéletrajz-szerkezet');
  const contract = await ex.execute('tree_docs_create', { title: 'Szerződés teszt', template: 'contract' });
  assert.ok(/Létrehoztam/.test(contract), 'a contract sablonból is létrejött');
  const contractId = /\(([a-z0-9-]+)\)/.exec(contract)[1];
  assert.ok(/Szerződés|Felek|aláírás/i.test(studios.get('docs', contractId).doc.html), 'a szerződés sablon valódi szerződésszerkezet');

  r = await ex.execute('tree_docs_edit', { id: docId, html: '<p>Az <strong>árvíztűrő</strong> tükörfúrógép.</p>' });
  assert.ok(/^Frissítve/.test(r) && /lecseréltem/.test(r), 'a tree_docs_edit html cserével működik: ' + r.slice(0, 160));
  r = await ex.execute('tree_docs_edit', { id: docId, find: 'tükörfúrógép', replace: 'tükörfúró gép' });
  assert.ok(/1 előfordulást cseréltem/.test(r), 'a find/replace cseréli a szöveget: ' + r.slice(0, 200));
  r = await ex.execute('tree_docs_edit', { id: docId, watermark: 'Belső használatra', pageSetup: { size: 'A4', orientation: 'landscape', margin: 20 }, comments: [{ quote: 'árvíztűrő', text: 'Ellenőrizni a helyesírást!' }] });
  assert.ok(/vízjel/.test(r) && /oldalbeállítás/.test(r) && /1 megjegyzés/.test(r), 'a vízjel, oldalbeállítás és megjegyzés mentődik: ' + r.slice(0, 260));
  rec = studios.get('docs', docId);
  assert.strictEqual(rec.doc.watermark, 'Belső használatra', 'a vízjel bekerült a dokumentumba');
  assert.strictEqual(rec.doc.pageSetup.size, 'A4');
  assert.strictEqual(rec.doc.pageSetup.orientation, 'landscape');
  assert.strictEqual(rec.doc.pageSetup.margin, 20);
  assert.strictEqual(rec.doc.comments.length, 1);
  assert.strictEqual(rec.doc.comments[0].text, 'Ellenőrizni a helyesírást!');
  assert.ok(rec.doc.comments[0].quote, 'a megjegyzéshez tartozik idézet');
  assert.ok(/tükörfúró gép/.test(rec.doc.html), 'a csere a mentett HTML-ben is látszik');
  r = await ex.execute('tree_docs_edit', { id: docId });
  assert.ok(/^Hiba:/.test(r), 'üres szerkesztésre érthető hiba: ' + r.slice(0, 140));

  r = await ex.execute('tree_docs_export', { id: docId, format: 'docx', path: 'export/oneletrajz.docx' });
  assert.ok(/^Exportálva:/.test(r) && /DOCX/.test(r), 'a docx export elkészült: ' + r.slice(0, 200));
  assert.ok(fs.existsSync(path.join(ws, 'export', 'oneletrajz.docx')), 'az oneletrajz.docx létezik');
  r = await ex.execute('tree_docs_export', { id: docId, format: 'html' });
  assert.ok(/^Exportálva:/.test(r) && /HTML/.test(r), 'a html export az univerzális konvertálón át: ' + r.slice(0, 200));
  const htmlExport = path.join(ws, 'exports', 'Önéletrajz teszt.html');
  assert.ok(fs.existsSync(htmlExport), 'a html exportfájl a helyén van');
  const docHtml = fs.readFileSync(htmlExport, 'utf8');
  assert.ok(/tükörfúró gép/.test(docHtml) && /árvíztűrő/.test(docHtml), 'a html export tartalmazza a dokumentum szövegét ékezetekkel');
  assert.ok(/Belső használatra/.test(docHtml), 'a vízjel is megjelenik a html exportban');
  r = await ex.execute('tree_docs_export', { id: docId, format: 'md', path: 'export/oneletrajz.md' });
  assert.ok(/^Exportálva:/.test(r), 'a markdown export elkészült: ' + r.slice(0, 200));
  const docMd = fs.readFileSync(path.join(ws, 'export', 'oneletrajz.md'), 'utf8');
  assert.ok(/árvíztűrő/.test(docMd) && /\*\*|#/.test(docMd), 'a markdown export megőrzi az ékezeteket és a formázást');
  r = await ex.execute('tree_docs_export', { id: docId, format: 'xlsx' });
  assert.ok(/^Hiba:/.test(r) && /nem exportálható/.test(r), 'nem támogatott exportformátumra érthető hiba: ' + r.slice(0, 160));

  r = await ex.execute('convert_file', { path: 'export/oneletrajz.docx', target: 'html' });
  assert.ok(/^Kész:/.test(r) && /oneletrajz\.html/.test(r), 'a docx visszaalakítható html-lé a convert_file-lal: ' + r.slice(0, 200));
  const backHtml = fs.readFileSync(path.join(ws, 'export', 'oneletrajz.html'), 'utf8');
  assert.ok(/tükörfúró gép/.test(backHtml) && /árvíztűrő/.test(backHtml), 'a docx → html körben megmaradt a szöveg ékezetekkel');
  console.log('OK TreeDocs eszközök: cv/contract sablon, szerkesztés (csere, vízjel, oldalbeállítás, megjegyzés), export docx/html/md, docx → html');

  /* ---------------- 5. TreeSlides ---------------- */
  const sl = await ex.execute('tree_slides_create', { title: 'Teszt diasor 060', theme: 'ocean', slides: [{ layout: 'title', title: 'Első dia', subtitle: 'Alcím' }, { layout: 'bullets', title: 'Második dia', bullets: ['Egy', 'Kettő', 'Három'] }] });
  assert.ok(/Létrehoztam a „Teszt diasor 060” TreeSlides diasort/.test(sl), 'a diasor létrejött: ' + sl.slice(0, 160));
  const deckId = /\(([a-z0-9-]+)\.treeslides/.exec(sl)[1];
  let deck = studios.get('slides', deckId);
  assert.strictEqual(deck.doc.slides.length, 2, 'két dia van a diasorban');

  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'set_show_numbers', showNumbers: true });
  assert.ok(/diaszámozás bekapcsolva/.test(r), 'a diaszámozás bekapcsolása: ' + r.slice(0, 160));
  assert.strictEqual(studios.get('slides', deckId).doc.showNumbers, true, 'a showNumbers mentődött');
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'set_transition', slideIndex: 1, transition: 'fade' });
  assert.ok(/áttűnése: fade/.test(r), 'áttűnés beállítása: ' + r.slice(0, 160));
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'set_animation', slideIndex: 2, anim: 'zoom' });
  assert.ok(/animációja: zoom/.test(r), 'animáció beállítása: ' + r.slice(0, 160));
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'update_slide', slideIndex: 2, slide: { transition: 'slide', anim: 'up', bg: '#102030', title: 'Módosított dia' } });
  assert.ok(/2\. dia módosítva/.test(r), 'a dia módosítása: ' + r.slice(0, 160));
  deck = studios.get('slides', deckId);
  assert.strictEqual(deck.doc.slides[0].transition, 'fade', 'az 1. dia áttűnése mentődött');
  assert.strictEqual(deck.doc.slides[1].anim, 'up', 'a 2. dia animációja felülíródott');
  assert.strictEqual(deck.doc.slides[1].transition, 'slide', 'a 2. dia áttűnése mentődött');
  assert.strictEqual(deck.doc.slides[1].bg, '#102030', 'a dia háttere mentődött');
  assert.strictEqual(deck.doc.slides[1].title, 'Módosított dia');
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'set_show_numbers', showNumbers: false });
  assert.ok(/kikapcsolva/.test(r));
  assert.strictEqual(studios.get('slides', deckId).doc.showNumbers, false, 'a diaszámozás kikapcsolása is mentődött');
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'set_transition', slideIndex: 9, transition: 'fade' });
  assert.ok(/^Hiba:/.test(r) && /sorszáma/.test(r), 'rossz dia-sorszámra érthető hiba: ' + r.slice(0, 160));
  r = await ex.execute('tree_slides_edit', { id: deckId, op: 'nem_ilyen_op' });
  assert.ok(/^Hiba:/.test(r) && /set_animation/.test(r), 'ismeretlen op-ra a használható op-ok listája: ' + r.slice(0, 200));

  r = await ex.execute('tree_slides_export', { id: deckId, format: 'pptx', path: 'export/diasor.pptx' });
  assert.ok(/^Exportálva:/.test(r) && /PPTX/.test(r) && /2 dia/.test(r), 'a pptx export elkészült: ' + r.slice(0, 200));
  assert.ok(fs.existsSync(path.join(ws, 'export', 'diasor.pptx')), 'a diasor.pptx létezik');
  r = await ex.execute('tree_slides_export', { id: deckId, format: 'html' });
  assert.ok(/^Exportálva:/.test(r) && /HTML/.test(r), 'a html export az univerzális konvertálón át: ' + r.slice(0, 200));
  const deckHtml = fs.readFileSync(path.join(ws, 'exports', 'Teszt diasor 060.html'), 'utf8');
  assert.ok(/Módosított dia/.test(deckHtml) && /Első dia/.test(deckHtml) && /Három/.test(deckHtml), 'a html export tartalmazza mindkét dia módosított tartalmát');
  assert.strictEqual((deckHtml.match(/class="slide"/g) || []).length, 2, 'a html exportban két dia van');
  r = await ex.execute('tree_slides_export', { id: deckId, format: 'treeslides' });
  assert.ok(/^Hiba:/.test(r) && /nem exportálható/.test(r), 'a natív .treeslides nem átalakítási cél (helyes hibaüzenet): ' + r.slice(0, 200));
  r = await ex.execute('tree_slides_export', { id: deckId, format: 'xlsx' });
  assert.ok(/^Hiba:/.test(r), 'ismeretlen exportformátumra hiba');
  console.log('OK TreeSlides eszközök: diaszámozás, áttűnés, animáció, dia módosítása, export pptx/html');

  /* ---------------- 6. getToolsForAgent súgó ---------------- */
  assert.ok(tools.ALL_TOOLS.length >= 171, 'az összes eszköz száma legalább 171: ' + tools.ALL_TOOLS.length);
  assert.ok(byteTools.length >= 140, 'a TreeByte eszközei megvannak: ' + byteTools.length);
  assert.ok(tools.TOOL_NAMES.has('convert_file') && tools.TOOL_NAMES.has('pdf_convert'), 'a TOOL_NAMES tartalmazza az új eszközöket');
  console.log('OK eszközösszegzés: ' + tools.ALL_TOOLS.length + ' eszköz, ebből a TreeByte ' + byteTools.length + '-at lát');
  console.log('Minden 0.6.0-s AI-eszköz önteszt sikeres.');
  process.exit(0);
})().catch((e) => { console.error('0.6.0-s AI-eszköz önteszt HIBA:', e); process.exit(1); });
