'use strict';
/*
 * TreeAI 0.4.2 – TreeDocs (.treedocs) + TreeSlides (.treeslides) önteszt.
 *
 * Végigpróbálja Electron nélkül:
 *   - a natív ZIP+JSON+kép csomagot (létrehozás, mentés data URI → assets/, visszaolvasás,
 *     átnevezés, másolás, törlés törlés-jelölővel, import/export),
 *   - a diák normalizálását, a HTML-renderjét (dokumentum, diasor, diagram SVG),
 *   - a sablonokat (beépített + felhasználói + AI-sablon mentése, létrehozás sablonból),
 *   - az exportot: DOCX képpel (word/media + drawing), PPTX (pptxgenjs), PDF nyomtatási beállítások,
 *   - az AI-segédeket demó módban (írás, folytatás, átfogalmazás, rövidítés, fordítás, táblázat,
 *     vázlat, diasor, dia átírása, jegyzet, képleírás, Markdown→HTML),
 *   - a titkosított dokumentum-szinkront helyi Firestore utánzattal: feltöltés, letöltés,
 *     törlés átvezetése, hibás kód, szabályhiba, túl nagy dokumentum kihagyása.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const AdmZip = require('adm-zip');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-studios-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const pages = require('../src/main/pages');
const studios = require('../src/main/studios');
const exporter = require('../src/main/studio-export');
const ai = require('../src/main/studio-ai');
const notesSync = require('../src/main/notes-sync');
const docsSync = require('../src/main/docs-sync');
const { createMock } = require('./relay-mock');

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PNG_DATA = 'data:image/png;base64,' + PNG_1X1.toString('base64');
const events = [];

function zipOf(file) { return new AdmZip(fs.readFileSync(file)); }
function names(z) { return z.getEntries().map((e) => e.entryName).sort(); }

(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    vault.initVault();
    pages.init({ dataDir: paths.dataDir, emit: () => {}, relayOptions: { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl } });
    studios.init({ dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }) });
    console.log('OK előkészítés: adatkönyvtár, tár, WebPages háttér (közzétételhez)');

    /* ---------------- 1. TreeDocs: létrehozás, mentés, kép, zip szerkezet ---------------- */
    const created = studios.create('docs', { title: 'Kerti napló 2027' });
    assert.ok(/^doc-kerti-naplo-2027-[0-9a-f]{4}$/.test(created.id), 'a dokumentum azonosítója slug-4hex: ' + created.id);
    assert.ok(fs.existsSync(path.join(paths.dataDir, 'studios', 'docs', created.id, created.id + '.treedocs')), 'a .treedocs fájl a helyén van');
    const z0 = zipOf(path.join(paths.dataDir, 'studios', 'docs', created.id, created.id + '.treedocs'));
    assert.deepStrictEqual(names(z0), ['document.json'], 'üres dokumentumnál csak document.json van a ZIP-ben');
    const j0 = JSON.parse(z0.readAsText('document.json'));
    assert.strictEqual(j0.format, 'treedocs'); assert.strictEqual(j0.version, 1); assert.strictEqual(j0.title, 'Kerti napló 2027');
    assert.ok(/<h1>/.test(j0.html), 'a kezdő dokumentum címsorral indul');

    const docHtml = `<h1>Kerti napló 2027</h1><p>Az <strong>első</strong> bejegyzés: <em>palántázás</em>.</p><h2>Öntözés</h2><ul><li>Reggel</li><li>Este</li></ul><table><tbody><tr><th>Növény</th><th>Hely</th></tr><tr><td>Paradicsom</td><td>Üvegház</td></tr></tbody></table><p><img src="${PNG_DATA}" alt="palánta"></p><blockquote>Jól indul az év.</blockquote>`;
    const saved = studios.save('docs', created.id, { ...created.doc, title: 'Kerti napló 2027', html: docHtml, header: 'Kerti napló', footer: 'TreeAI', theme: { accent: '#2f6b4f', font: 'serif' } });
    assert.ok(saved.doc.html.includes(PNG_DATA), 'betöltéskor a kép újra data URI');
    assert.strictEqual(saved.assets.length, 1, 'egy kép került az assets/ mappába');
    assert.ok(/^img-[0-9a-f]{12}\.png$/.test(saved.assets[0]), 'a kép neve img-<sha1 első 12>-png: ' + saved.assets[0]);
    const z1 = zipOf(path.join(paths.dataDir, 'studios', 'docs', created.id, created.id + '.treedocs'));
    assert.deepStrictEqual(names(z1), ['assets/' + saved.assets[0], 'document.json'], 'a ZIP: document.json + assets/kép');
    const j1 = JSON.parse(z1.readAsText('document.json'));
    assert.ok(!j1.html.includes('data:image'), 'a document.json-ban a kép nem data URI, hanem asset: hivatkozás');
    assert.ok(j1.html.includes('asset:' + saved.assets[0]), 'a kép helyén asset:<név> áll');
    assert.deepStrictEqual(z1.getEntry('assets/' + saved.assets[0]).getData(), PNG_1X1, 'a kép binárisan, változatlanul van a ZIP-ben');
    assert.ok(j1.assets && j1.assets[saved.assets[0]], 'a document.json tartalmazza a kép metaadatait');
    assert.ok(events.some((e) => e.ch === 'studios:changed' && e.p.kind === 'docs'), 'mentéskor studios:changed esemény jön');
    console.log('OK TreeDocs: ZIP+JSON+kép csomag, asset: hivatkozás, kép binárisan az assets/-ben');

    /* ---------------- 2. lista, átnevezés, másolás, törlés ---------------- */
    const lst = studios.list('docs');
    assert.strictEqual(lst.length, 1, 'egy dokumentum a listában');
    assert.ok(lst[0].excerpt.includes('Kerti napló 2027') && lst[0].words > 5, 'a lista kivonatot és szószámot ad');
    assert.strictEqual(lst[0].published, false, 'új dokumentum piszkozat');
    const renamed = studios.rename('docs', created.id, 'Kerti napló – 2027 tavasz');
    assert.strictEqual(renamed.doc.title, 'Kerti napló – 2027 tavasz');
    const copy = studios.duplicate('docs', created.id);
    assert.notStrictEqual(copy.id, created.id); assert.strictEqual(copy.doc.title, 'Kerti napló – 2027 tavasz (másolat)');
    assert.ok(copy.doc.html.includes(PNG_DATA) && copy.assets.length === 1, 'a másolat viszi a képet is');
    assert.strictEqual(studios.list('docs').length, 2);
    const rm = studios.remove('docs', copy.id);
    assert.ok(rm.ok && studios.get('docs', copy.id) === null, 'a törölt dokumentum eltűnik');
    assert.ok(studios.syncList().tombstones.some((t) => t.id === copy.id && t.kind === 'docs'), 'törléskor törlés-jelölő keletkezik a szinkronhoz');
    studios.dropTombstone(copy.id);
    assert.ok(!studios.syncList().tombstones.some((t) => t.id === copy.id), 'a törlés-jelölő eldobható');
    console.log('OK lista, átnevezés, másolás képpel, törlés törlés-jelölővel');

    /* ---------------- 3. import / export natív fájl ---------------- */
    const nativeOut = path.join(tmp, 'kert.treedocs');
    studios.exportNative('docs', created.id, nativeOut);
    assert.ok(fs.existsSync(nativeOut), 'a natív .treedocs export létrejön');
    const imported = studios.importFile(nativeOut);
    assert.notStrictEqual(imported.id, created.id, 'az import új azonosítót kap');
    assert.ok(imported.doc.html.includes(PNG_DATA) && imported.assets.length === 1, 'az import viszi a tartalmat és a képet');
    assert.throws(() => studios.importFile(path.join(tmp, 'valami.txt')), /Csak \.treedocs vagy \.treeslides/);
    studios.remove('docs', imported.id, { tombstone: false });
    console.log('OK natív export és import (körben, képpel)');

    /* ---------------- 4. TreeSlides: diák, témák, render ---------------- */
    const deck = studios.create('slides', { title: 'Kertészeti terv', theme: 'ocean' });
    assert.ok(/^deck-kerteszeti-terv-[0-9a-f]{4}$/.test(deck.id), 'a diasor azonosítója: ' + deck.id);
    assert.strictEqual(deck.doc.format, 'treeslides');
    assert.ok(Array.isArray(deck.doc.slides) && deck.doc.slides.length >= 2, 'a kezdő diasor legalább 2 diás');
    assert.strictEqual(deck.doc.theme.id, 'ocean', 'a kért téma bekerült');
    assert.strictEqual(deck.doc.size.w, 1280); assert.strictEqual(deck.doc.size.h, 720);
    const layouts = ['title', 'section', 'bullets', 'image', 'two-col', 'quote', 'code', 'table', 'chart', 'blank'];
    const slides = [
      { id: 's1', layout: 'title', title: 'Kertészeti terv 2027', subtitle: 'TreeSlides bemutató' },
      { layout: 'bullets', title: 'Célok', bullets: ['Palántázás', 'Öntözés', 'Betakarítás'] },
      { layout: 'image', title: 'A kert', image: { src: PNG_DATA, caption: '1×1-es kép' } },
      { layout: 'two-col', title: 'Két oszlop', left: { title: 'Bal', bullets: ['a', 'b'] }, right: { title: 'Jobb', text: 'Szöveg' } },
      { layout: 'quote', quote: { text: 'Aki kertet művel, bízni tanul.', by: 'Kertész' } },
      { layout: 'code', title: 'Kód', code: { lang: 'js', text: 'console.log("kert");' } },
      { layout: 'table', title: 'Táblázat', table: { rows: [['Növény', 'Hely'], ['Paradicsom', 'Üvegház']] } },
      { layout: 'chart', title: 'Termés', chart: { type: 'bar', title: 'Kg', labels: ['2025', '2026', '2027'], values: [12, 18, 25] } },
      { layout: 'chart', title: 'Megoszlás', chart: { type: 'pie', labels: ['A', 'B'], values: [3, 7] } },
      { layout: 'chart', title: 'Vonal', chart: { type: 'line', labels: ['1', '2', '3'], values: [1, 3, 2] } },
      { layout: 'section', title: 'Köszönöm!', subtitle: 'Kérdések?', notes: 'Előadói jegyzet: köszönet.' }
    ];
    const savedDeck = studios.save('slides', deck.id, { ...deck.doc, slides });
    assert.strictEqual(savedDeck.doc.slides.length, slides.length);
    assert.strictEqual(savedDeck.doc.slides[0].id, 's1', 'a megadott dia-azonosító megmarad');
    assert.ok(/^s2-[0-9a-f]{4}$/.test(savedDeck.doc.slides[1].id), 'az azonosító nélküli dia új azonosítót kap: ' + savedDeck.doc.slides[1].id);
    assert.ok(savedDeck.doc.slides.every((s) => layouts.includes(s.layout)), 'minden elrendezés megmarad');
    assert.ok(savedDeck.doc.slides[2].image.src.startsWith('data:image/png'), 'a diakép data URI-ként olvasható vissza');
    assert.strictEqual(savedDeck.assets.length, 1, 'a diakép az assets/-be került');
    const bad = studios.save('slides', deck.id, { ...savedDeck.doc, slides: Array.from({ length: 130 }, (_, i) => ({ layout: 'blank', title: 'D' + i })) });
    assert.ok(bad.doc.slides.length <= 120, 'legfeljebb 120 dia marad');
    studios.save('slides', deck.id, savedDeck.doc);
    const deckHtml = studios.renderDeckHtml(studios.get('slides', deck.id).doc);
    for (const frag of ['Kertészeti terv 2027', 'Célok', 'Palántázás', 'Két oszlop', 'Aki kertet művel', 'console.log', 'Paradicsom', '<svg', 's-num']) assert.ok(deckHtml.includes(frag), 'a diasor HTML tartalmazza: ' + frag);
    assert.ok(/<svg[\s\S]*<rect/.test(deckHtml), 'a diagram SVG-ként jelenik meg');
    assert.ok(!deckHtml.includes('Előadói jegyzet'), 'az előadói jegyzet nem látszik a dián');
    const docHtmlOut = studios.renderDocHtml(studios.get('docs', created.id).doc);
    assert.ok(docHtmlOut.includes('Kerti napló') && docHtmlOut.includes(PNG_DATA), 'a dokumentum HTML a képpel együtt önálló');
    assert.ok(docHtmlOut.includes('Kerti napló') && /@page/.test(docHtmlOut), 'a nyomtatási stílus (A4) benne van');
    console.log('OK TreeSlides: 10 elrendezés, témák, kép, diagram SVG, max 120 dia, dokumentum HTML');

    /* ---------------- 5. sablonok ---------------- */
    const tdocs = studios.templates('docs'); const tsl = studios.templates('slides');
    assert.ok(tdocs.length >= 6 && tdocs.some((t) => t.id === 'meeting' && t.builtin), 'beépített dokumentum-sablonok');
    assert.ok(tsl.length >= 5 && tsl.every((t) => t.builtin), 'beépített diasor-sablonok');
    assert.ok(studios.templateDoc('slides', 'pitch').slides.length >= 5 && studios.templateDoc('docs', 'meeting').html.includes('Napirend'), 'a sablonok tartalma lekérdezhető');
    const myTpl = studios.saveTemplate('docs', { name: 'Kerti sablon', description: 'Saját', html: '<h1>Kerti sablon</h1><p>Minta</p>' });
    assert.ok(myTpl && myTpl.id, 'a felhasználói sablon elmentődik');
    assert.ok(studios.templates('docs').some((t) => t.id === myTpl.id && !t.builtin), 'a saját sablon a listában');
    const fromTpl = studios.createFromTemplate('docs', myTpl.id, { title: 'Idei kert' });
    assert.ok(fromTpl && fromTpl.doc.html.includes('Kerti sablon') && fromTpl.doc.title === 'Idei kert', 'sablonból létrehozott dokumentum');
    assert.notStrictEqual(fromTpl.id, created.id);
    assert.ok(studios.removeTemplate('docs', myTpl.id), 'a saját sablon törölhető');
    const aiDeck = await ai.deckAssist({ prompt: 'Kertészeti terv', count: 6 });
    assert.ok(aiDeck.ok && aiDeck.source === 'demo' && aiDeck.slides.length >= 5, 'demó diasor a leírásból');
    const aiTpl = studios.saveTemplate('slides', { name: 'AI sablon', description: 'AI-val készült', slides: aiDeck.slides, theme: 'sunrise' });
    const fromAi = studios.createFromTemplate('slides', aiTpl.id, { title: 'AI diasor' });
    assert.ok(fromAi && fromAi.doc.slides.length === aiDeck.slides.length && fromAi.doc.theme.id === 'sunrise', 'AI-sablonból készült diasor megőrzi a diákat és a témát');
    studios.remove('slides', fromAi.id, { tombstone: false });
    studios.remove('docs', fromTpl.id, { tombstone: false });
    studios.removeTemplate('slides', aiTpl.id);
    console.log('OK sablonok: beépített, felhasználói, AI-val készült sablon és létrehozás belőlük');

    /* ---------------- 6. export: DOCX, PPTX, PDF beállítások ---------------- */
    const docxBuf = exporter.docxFromHtml(docHtml);
    assert.ok(Buffer.isBuffer(docxBuf) && docxBuf.length > 2000, 'DOCX készült');
    const dz = new AdmZip(docxBuf);
    const dnames = dz.getEntries().map((e) => e.entryName);
    assert.ok(dnames.includes('word/document.xml') && dnames.includes('[Content_Types].xml'), 'DOCX szerkezet');
    assert.ok(dnames.some((n) => /^word\/media\/image1\.png$/.test(n)), 'a kép bekerült a DOCX-be (word/media)');
    const dXml = dz.readAsText('word/document.xml');
    assert.ok(/<w:drawing>/.test(dXml) && !/@@TREEAI_IMG_0@@/.test(dXml), 'a kép helyén valódi rajzolat áll, nem jelölő');
    assert.ok(/Paradicsom/.test(dXml) && /Kerti napló/.test(dXml), 'a szöveg és a táblázat a DOCX-ben');
    assert.ok(/Extension="png"/.test(dz.readAsText('[Content_Types].xml')), 'a PNG content type bekerült');
    const noImg = exporter.docxFromHtml('<h1>Cím</h1><p>Szöveg</p>');
    assert.ok(new AdmZip(noImg).getEntries().some((e) => e.entryName === 'word/document.xml'), 'kép nélküli DOCX is jó');
    const pptxBuf = await exporter.pptxFromDeck(studios.get('slides', deck.id).doc);
    assert.ok(Buffer.isBuffer(pptxBuf) && pptxBuf.length > 5000, 'PPTX készült: ' + (pptxBuf && pptxBuf.length) + ' bájt');
    const pz = new AdmZip(pptxBuf);
    const pnames = pz.getEntries().map((e) => e.entryName);
    const slideXmls = pnames.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    assert.strictEqual(slideXmls.length, slides.length, 'minden dia külön PPTX-diába került: ' + slideXmls.length);
    assert.ok(pnames.some((n) => /^ppt\/media\//.test(n)), 'a diakép a PPTX-be került');
    assert.ok(pnames.some((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)), 'a diagram valódi PowerPoint-diagram lett');
    assert.ok(pnames.some((n) => /^ppt\/notesSlides\//.test(n)), 'az előadói jegyzet a notesSlide-ba került');
    assert.ok(pnames.includes('ppt/presentation.xml') && pnames.includes('[Content_Types].xml'), 'PPTX szerkezet');
    const pXml = pz.readAsText('ppt/presentation.xml');
    assert.ok(/cx="12192000"|cx="1219\d{4}"/.test(pXml) || /13\.333/.test(JSON.stringify(pXml)), '16:9-es lapméret');
    const emptyDeck = await exporter.pptxFromDeck({ title: 'Üres', slides: [] });
    assert.ok(new AdmZip(emptyDeck).getEntries().some((e) => e.entryName === 'ppt/slides/slide1.xml'), 'üres diasorhoz is készül egy címdia');
    const po = exporter.docPrintOptions({ header: 'Fejléc', footer: 'Lábléc' });
    assert.strictEqual(po.pageSize, 'A4'); assert.ok(po.displayHeaderFooter && /Fejléc/.test(po.headerTemplate) && /Lábléc/.test(po.footerTemplate) && /pageNumber/.test(po.footerTemplate), 'PDF nyomtatási beállítások: A4, fejléc/lábléc, oldalszám');
    assert.deepStrictEqual(exporter.imgDims(PNG_1X1), { w: 1, h: 1 }, 'a PNG méretének olvasása');
    assert.ok(typeof exporter.docPdf === 'function' && typeof exporter.deckPdf === 'function' && typeof exporter.pdfFromHtml === 'function', 'a PDF exportáló függvények léteznek (Electron BrowserWindow kell hozzá)');
    console.log('OK export: DOCX kép-rajzolattal, PPTX diák+diagram+jegyzet, PDF nyomtatási beállítások');

    /* ---------------- 7. AI-segédek (demó mód) ---------------- */
    for (const task of ['write', 'continue', 'rewrite', 'shorten', 'translate', 'table', 'outline']) {
      const r = await ai.docAssist({ task, instruction: 'tavaszi munkák', text: '<p>Első mondat. Második mondat.</p>', context: '<p>Korábbi szöveg</p>', title: 'Kerti napló', targetLang: 'angol' });
      assert.ok(r.ok && r.source === 'demo' && /<[a-z]/.test(r.html), 'docAssist ' + task + ' demóban is HTML-t ad');
      assert.ok(r.notice, 'demó módban jelzés is van');
    }
    assert.ok(/<table>/.test((await ai.docAssist({ task: 'table', instruction: 'teendők' })).html), 'a táblázat-kérés valódi <table>-t ad');
    assert.ok(/<h1>/.test((await ai.docAssist({ task: 'outline', instruction: 'kert' })).html), 'a vázlat h1-gyel indul');
    assert.strictEqual((await ai.docAssist({ task: 'nincs-ilyen' })).ok, false, 'ismeretlen művelet: hiba');
    const s1 = await ai.slideAssist({ slide: { layout: 'bullets', title: 'Régi cím', bullets: ['a'] }, instruction: 'Legyen a tavaszi teendőkről' });
    assert.ok(s1.ok && s1.slide.layout === 'bullets' && s1.slide.bullets.length >= 2 && s1.source === 'demo', 'dia átírása megőrzi az elrendezést');
    const n1 = await ai.notesAssist({ slide: { title: 'Célok', bullets: ['a', 'b'] } });
    assert.ok(n1.ok && n1.notes.length > 20 && n1.source === 'demo', 'előadói jegyzet demóban');
    const ip = await ai.imagePromptAssist({ slide: { title: 'Kert', bullets: ['öntözés'] } });
    assert.ok(ip.ok && /Kert/.test(ip.prompt), 'képleírás demóban');
    assert.strictEqual(ai.coerceSlide({ layout: 'chart', bullets: 'a\n- b\n2. c', chart: { type: 'radar', values: ['3', 'x'] } }).chart.type, 'bar', 'ismeretlen diagramtípus → oszlop');
    assert.deepStrictEqual(ai.coerceSlide({ bullets: 'a\n- b\n2. c' }).bullets, ['a', 'b', 'c'], 'soros felsorolás darabolása');
    const md = ai.mdToHtml('# Cím\n\nBekezdés **félkövér** és *dőlt* meg `kód`.\n\n- egy\n- kettő\n\n1. első\n2. második\n\n> idézet\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n[link](https://example.com)');
    for (const frag of ['<h1>Cím</h1>', '<strong>félkövér</strong>', '<em>dőlt</em>', '<code>kód</code>', '<ul><li>egy</li><li>kettő</li></ul>', '<ol><li>első</li><li>második</li></ol>', '<blockquote>idézet</blockquote>', '<table>', '<a href="https://example.com">link</a>']) assert.ok(md.includes(frag), 'Markdown→HTML: ' + frag);
    assert.ok(ai.htmlToText('<h1>Cím</h1><p>Egy <b>kettő</b></p>').includes('Cím\n'), 'HTML→szöveg');
    console.log('OK AI-segédek demóban: 7 dokumentum-művelet, dia, jegyzet, képleírás, Markdown→HTML');

    /* ---------------- 8. titkosított szinkron (helyi Firestore utánzat) ---------------- */
    const relayOpts = { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl };
    const CODE = 'KERT-2027-SZINKRON';
    notesSync.init({ store, vault, dataDir: paths.dataDir, emit: () => {}, relayOptions: relayOpts });
    notesSync.configure({ enabled: true, code: CODE });
    docsSync.init({ store, vault, dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }), relayOptions: relayOpts });
    const st0 = docsSync.status();
    assert.strictEqual(st0.hasCode, true); assert.strictEqual(st0.enabled, true, 'a szinkron bekapcsolt állapotban');
    const syncPath = docsSync.pathFor(CODE);
    assert.ok(syncPath.startsWith('treeaiNotes/') && syncPath.endsWith('/docs'), 'a gyűjtemény útvonala: treeaiNotes/<syncId>/docs – ' + syncPath);
    const first = await docsSync.syncNow();
    assert.ok(first.ok, 'első szinkron sikeres: ' + JSON.stringify(first.error || ''));
    assert.ok(first.pushed >= 2, 'a helyi dokumentumok és a diasor felkerültek: ' + first.pushed);
    const remote = mock.docs().filter((d) => d.key.startsWith(syncPath + '/'));
    assert.ok(remote.length >= 2, 'a Firestore utánzatban ott vannak a dokumentumok');
    const fields = remote[0].fields;
    assert.deepStrictEqual(Object.keys(fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'kind', 'rev', 'updatedAt'], 'a Firestore dokumentum csak boríték-mezőket tartalmaz');
    assert.ok(!JSON.stringify(fields).includes('Kerti') && !JSON.stringify(fields).includes('Paradicsom'), 'a cím és a tartalom nem olvasható a Firestore-ban');
    const syncDocKey = remote.find((d) => d.fields.id.stringValue === created.id).key;
    const ct = mock.state.docs.get(syncDocKey).fields.ct.stringValue;
    assert.ok(ct.length > 100, 'a titkosított csomag nem üres');
    assert.strictEqual(mock.state.docs.get(syncDocKey).fields.kind.stringValue, 'docs');
    const again = await docsSync.syncNow();
    assert.ok(again.ok && again.pushed === 0 && again.pulled === 0, 'változatlan állapotban nincs felesleges írás/olvasás');
    assert.ok(docsSync.status().lastSyncAt > 0 && docsSync.status().lastError === '', 'a szinkron állapota frissült');
    assert.ok(events.some((e) => e.ch === 'docs:sync' && e.p.lastSyncAt > 0), 'docs:sync esemény jött');

    // második eszköz: a helyi másolat törlése után a felhőből visszajön a dokumentum
    const savedHtml = studios.get('docs', created.id).doc.html;
    studios.remove('docs', created.id, { remote: false, tombstone: false });
    assert.strictEqual(studios.get('docs', created.id), null);
    const pull = await docsSync.syncNow();
    assert.ok(pull.ok && pull.pulled >= 1, 'a másik eszközről letöltötte: ' + pull.pulled);
    const back = studios.get('docs', created.id);
    assert.ok(back && back.doc.html.includes('Paradicsom') && back.doc.html.includes(PNG_DATA), 'a dokumentum a képpel együtt épen visszajött');
    assert.strictEqual(back.doc.title, 'Kerti napló – 2027 tavasz');
    assert.ok(savedHtml.includes('Paradicsom'));

    // törlés átvezetése a felhőbe
    const tmpDoc = studios.create('docs', { title: 'Ideiglenes jegyzet' });
    await docsSync.syncNow();
    studios.remove('docs', tmpDoc.id);
    const delSync = await docsSync.syncNow();
    assert.ok(delSync.ok && delSync.pushed >= 1, 'a törlés feltolva');
    const delRemote = mock.docs().find((d) => d.key === `${syncPath}/${tmpDoc.id}`);
    assert.strictEqual(delRemote.fields.deleted.booleanValue, true, 'a felhőben töröltnek jelölve');
    assert.ok(!studios.syncList().tombstones.some((t) => t.id === tmpDoc.id), 'a törlés-jelölő a feltöltés után eltűnik');

    // rossz szinkronkóddal a távoli tartalom nem fejthető vissza
    const remoteDocs = await docsSync.clientFor().listPath(syncPath);
    assert.ok(remoteDocs.length >= 1 && remoteDocs[0].id, 'a távoli dokumentumok listázhatók a klienssel');
    assert.throws(() => docsSync.decodeRemoteDocs(remoteDocs, 'MÁSIK-KÓD', docsSync.roomId('MÁSIK-KÓD')), /nem fejthető vissza/, 'idegen kóddal nem fejthető vissza');
    assert.ok(docsSync.decodeRemoteDocs(remoteDocs, CODE, docsSync.roomId(CODE)).length >= 1, 'a saját kóddal visszafejthető');

    // terv: ütközés (frissebb nyer), azonos időnél a desktop tartalma, túl nagy dokumentum kihagyása
    const realDoc = studios.create('docs', { title: 'Terv teszt' });
    const sid = docsSync.roomId(CODE);
    studios.rawZip = ((orig) => (kind, id) => (id === 'nagy-doc' ? Buffer.alloc(600 * 1024, 65) : (id === 'orias-doc' ? Buffer.alloc(6 * 1024 * 1024, 66) : orig(kind, id))))(studios.rawZip);
    const p = docsSync.plan({ items: [{ id: 'orias-doc', kind: 'docs', title: 'Óriás', updatedAt: Date.now() }, { id: 'nagy-doc', kind: 'docs', title: 'Nagy', updatedAt: Date.now() }, { id: realDoc.id, kind: 'docs', title: realDoc.doc.title, updatedAt: Date.now() }], tombstones: [], remoteDocs: [], code: CODE, syncId: sid });
    assert.ok(p.skipped.some((x) => x.id === 'orias-doc' && /túl nagy/.test(x.reason)), 'a szinkronhatárt meghaladó dokumentum kihagyva, jelzéssel');
    const chunkedOp = p.ops.find((o) => o.type === 'pushDoc' && o.id === 'nagy-doc');
    assert.ok(chunkedOp && Array.isArray(chunkedOp.chunks) && chunkedOp.chunks.length === 2, 'a nagy (de a határ alatti) dokumentum darabokra bontva megy fel');
    assert.ok(chunkedOp.fields.chunked === true && chunkedOp.fields.ct === '' && chunkedOp.fields.chunks === 2, 'a fő dokumentum csak a boríték (chunked, chunks, üres ct)');
    assert.ok(chunkedOp.chunks.every((c) => c.length <= docsSync.CHUNK_CHARS), 'egyik darab sem haladja meg a darab-méretet');
    assert.strictEqual(chunkedOp.chunks.join('').length, chunkedOp.fields.size, 'a darabok együtt kiadják a teljes titkosított tartalmat (a méret egyezik)');
    assert.ok(p.ops.some((o) => o.type === 'pushDoc' && o.id === realDoc.id && !o.chunks), 'a kicsi változatlanul egyetlen dokumentumban megy fel');
    // a darabolt dokumentum kör- és visszaútja: a darabokból visszafejtve ugyanaz a cím és csomag
    const fakeRemote = [{ id: 'nagy-doc', encVersion: 1, updatedAt: chunkedOp.fields.updatedAt, deleted: false, device: 'desktop', rev: 1, kind: 'docs', chunked: true, chunks: 2, ct: '' }];
    const fakeChunks = chunkedOp.chunks.map((c, i) => ({ id: docsSync.chunkDocId('nagy-doc', i), parent: 'nagy-doc', seq: i, encVersion: 1, updatedAt: chunkedOp.fields.updatedAt, ct: c }));
    const decNagy = docsSync.decodeRemoteDocs(fakeRemote, CODE, sid, fakeChunks);
    assert.ok(decNagy.length === 1 && decNagy[0].title === 'Nagy' && decNagy[0].chunkCount === 2 && Buffer.from(decNagy[0].zipBase64, 'base64').length === 600 * 1024, 'a darabokból visszafejtett dokumentum ép');
    assert.throws(() => docsSync.decodeRemoteDocs(fakeRemote, CODE, sid, fakeChunks.slice(0, 1)), /darabjai hiányosak/, 'hiányzó darabnál érthető hiba');
    // a darabolt dokumentum frissítése (kevesebb darab) → a felesleges darabok törlését kéri a terv
    // (0.6.1: azonos tartalomnál nincs feltöltés – ezért itt a helyi változat tényleg más, de még mindig nagy)
    const origRawNagy = studios.rawZip;
    studios.rawZip = (kind, id) => (id === 'nagy-doc' ? Buffer.alloc(600 * 1024, 67) : origRawNagy(kind, id));
    const shrink = docsSync.plan({ items: [{ id: 'nagy-doc', kind: 'docs', title: 'Nagy', updatedAt: chunkedOp.fields.updatedAt + 10 }], tombstones: [], remoteDocs: decNagy, code: CODE, syncId: sid });
    studios.rawZip = origRawNagy;
    assert.ok(shrink.ops[0] && shrink.ops[0].type === 'pushDoc', 'a módosult nagy dokumentum újra feltöltődik');
    assert.strictEqual(shrink.ops[0].staleChunks, 2, 'a régi darabok számát átadja a takarításhoz');
    const shrinkSame = docsSync.plan({ items: [{ id: 'nagy-doc', kind: 'docs', title: 'Nagy', updatedAt: chunkedOp.fields.updatedAt + 10 }], tombstones: [], remoteDocs: decNagy, code: CODE, syncId: sid });
    assert.strictEqual(shrinkSame.ops.length, 0, 'azonos tartalomnál nincs felesleges feltöltés');
    const T = Date.now();
    const same = docsSync.plan({ items: [{ id: realDoc.id, kind: 'docs', title: realDoc.doc.title, updatedAt: T }], tombstones: [], remoteDocs: [{ id: realDoc.id, kind: 'docs', title: 'más', updatedAt: T, zipBase64: Buffer.from('más csomag').toString('base64'), device: 'desktop', rev: 1, deleted: false }], code: CODE, syncId: sid });
    assert.strictEqual(same.ops[0].type, 'pushDoc', 'azonos időben, eltérő tartalomnál a desktop tartalma nyer');
    const p3 = docsSync.plan({ items: [], tombstones: [], remoteDocs: [{ id: 'csak-tavol', kind: 'slides', title: 'Távoli', updatedAt: Date.now(), zipBase64: '', device: 'android', rev: 1, deleted: false }], code: CODE, syncId: sid });
    assert.strictEqual(p3.ops[0].type, 'applyRemote', 'csak távoli elem → letöltés');
    studios.remove('docs', realDoc.id, { remote: false, tombstone: false });

    // szabályhiba érthető magyar üzenete
    mock.setFailWrites(true);
    studios.save('docs', created.id, { ...studios.get('docs', created.id).doc, title: 'Kerti napló – 2027 tavasz' });
    const failRes = await docsSync.syncNow();
    assert.strictEqual(failRes.ok, false, 'szabályhibánál a szinkron nem sikerül');
    assert.ok(/szabályai nem engedik/.test(failRes.error), 'érthető magyar hibaüzenet: ' + failRes.error);
    assert.ok(docsSync.status().lastError.length > 0, 'a hiba bekerül az állapotba');
    mock.setFailWrites(false);
    const okAgain = await docsSync.syncNow();
    assert.ok(okAgain.ok && docsSync.status().lastError === '', 'a következő szinkron már sikeres');
    /* 0.6.1: TreeDocs ütközés – MINDKÉT változat megmarad (ütközési másolat) */
    const crypto2 = require('crypto');
    const h1 = (b) => crypto2.createHash('sha1').update(b || Buffer.alloc(0)).digest('hex');
    const locZip = studios.rawZip('docs', created.id);
    const locH = h1(locZip);
    const fakeRemoteZip = Buffer.from('a másik gép változata').toString('base64');
    const fakeRemoteH = h1(Buffer.from(fakeRemoteZip, 'base64'));
    const remoteItem = (at) => ({ id: created.id, kind: 'docs', title: 'Kerti napló – 2027 tavasz', updatedAt: at, zipBase64: fakeRemoteZip, device: 'android', rev: 1, deleted: false });
    const localItem = (at) => ({ id: created.id, kind: 'docs', title: 'Kerti napló – 2027 tavasz', updatedAt: at });
    // mindkét oldal módosult az alapvonal óta → ütközési másolat + a távoli alkalmazása
    const both = docsSync.plan({ items: [localItem(2000)], tombstones: [], remoteDocs: [remoteItem(3000)], code: CODE, syncId: sid, base: { [created.id]: { at: 1000, h: 'még régebbi' } } });
    assert.strictEqual(both.ops[0].type, 'conflictCopy', 'ütközésnél előbb a helyi változat ütközési másolata');
    assert.strictEqual(both.ops[1].type, 'applyRemote', 'majd a távoli változat az eredetire');
    assert.strictEqual(both.base[created.id].h, fakeRemoteH, 'az alapvonal a távoli változatra áll');
    // csak a helyi módosult → feltöltés (nincs másolat)
    const onlyLocal = docsSync.plan({ items: [localItem(2000)], tombstones: [], remoteDocs: [remoteItem(3000)], code: CODE, syncId: sid, base: { [created.id]: { at: 1000, h: fakeRemoteH } } });
    assert.strictEqual(onlyLocal.ops.length, 1); assert.strictEqual(onlyLocal.ops[0].type, 'pushDoc', 'csak a helyi módosult → feltöltés');
    // csak a távoli módosult → letöltés (nincs másolat), akkor is, ha a távoli órája szerint régebbi időt mutat
    const onlyRemote = docsSync.plan({ items: [localItem(9000)], tombstones: [], remoteDocs: [remoteItem(3000)], code: CODE, syncId: sid, base: { [created.id]: { at: 1000, h: locH } } });
    assert.strictEqual(onlyRemote.ops.length, 1); assert.strictEqual(onlyRemote.ops[0].type, 'applyRemote', 'csak a távoli módosult → letöltés');
    // TreeSlides: marad a „legfrissebb nyer” (nincs ütközési másolat)
    const origRawDia = studios.rawZip;
    studios.rawZip = (kind, id) => (id === 'dia-1' ? Buffer.from('saját diasor') : origRawDia(kind, id));
    const sl = docsSync.plan({ items: [{ id: 'dia-1', kind: 'slides', title: 'Diasor', updatedAt: 4000 }], tombstones: [], remoteDocs: [{ id: 'dia-1', kind: 'slides', title: 'Diasor', updatedAt: 3000, zipBase64: fakeRemoteZip, device: 'android', rev: 1, deleted: false }], code: CODE, syncId: sid, base: { 'dia-1': { at: 1000, h: 'régi' } } });
    const slOld = docsSync.plan({ items: [{ id: 'dia-1', kind: 'slides', title: 'Diasor', updatedAt: 2000 }], tombstones: [], remoteDocs: [{ id: 'dia-1', kind: 'slides', title: 'Diasor', updatedAt: 3000, zipBase64: fakeRemoteZip, device: 'android', rev: 1, deleted: false }], code: CODE, syncId: sid, base: { 'dia-1': { at: 1000, h: 'régi' } } });
    studios.rawZip = origRawDia;
    assert.ok(sl.ops.length === 1 && sl.ops[0].type === 'pushDoc', 'a TreeSlides-nál a frissebb helyi nyer, ütközési másolat nélkül');
    assert.ok(slOld.ops.length === 1 && slOld.ops[0].type === 'applyRemote', 'a TreeSlides-nál a frissebb távoli nyer, ütközési másolat nélkül');
    // a távoli törlés + helyi módosítás: az eredeti törlődik, a helyi változat másolatként megmarad
    const delMod = docsSync.plan({ items: [localItem(2000)], tombstones: [], remoteDocs: [{ id: created.id, kind: 'docs', title: 'x', updatedAt: 3000, deleted: true, zipBase64: '', device: 'android', rev: 1 }], code: CODE, syncId: sid, base: { [created.id]: { at: 1000, h: 'régi' } } });
    assert.strictEqual(delMod.ops[0].type, 'conflictCopy', 'távoli törlés + helyi módosítás → a helyi változat megmarad másolatként');
    assert.strictEqual(delMod.ops[1].type, 'removeLocal');
    // éles (mock) szinkron: helyi módosítás + egy másik eszköz módosítása → mindkettő megmarad
    const curDoc = studios.get('docs', created.id);
    studios.save('docs', created.id, { ...curDoc.doc, html: curDoc.doc.html + '<p>Helyi módosítás az ütközés előtt</p>' });
    const localEdit = studios.get('docs', created.id);
    // a „másik gép” változata: ugyanaz a dokumentum (saját id-val), más tartalommal – a csomagját elkészítjük, majd visszaállítjuk a helyi változatot
    studios.save('docs', created.id, { ...localEdit.doc, html: '<h1>A másik gép változata</h1><p>Ezt a másik eszközön írták.</p>' });
    const otherZip = studios.rawZip('docs', created.id).toString('base64');
    const otherAt = Number(JSON.parse(studios.readZip(studios.rawZip('docs', created.id)).jsonText).updatedAt);
    studios.save('docs', created.id, { ...localEdit.doc, html: localEdit.doc.html });
    await docsSync.clientFor().patchDoc(syncPath, created.id, docsSync.sealDoc({ id: created.id, kind: 'docs', title: 'Kerti napló – 2027 tavasz', updatedAt: otherAt, deleted: false, zipBase64: otherZip }, CODE, sid));
    const cRes = await docsSync.syncNow();
    assert.ok(cRes.ok && cRes.conflicts === 1, 'ütközésnél egy ütközési másolat készül: ' + JSON.stringify({ ok: cRes.ok, conflicts: cRes.conflicts, err: cRes.error }));
    const afterConflict = studios.get('docs', created.id);
    assert.ok(afterConflict && afterConflict.doc.html.includes('A másik gép változata'), 'az eredetin a távoli (másik gép) változata van');
    const copies = studios.list('docs').filter((d) => d.title === 'Kerti napló – 2027 tavasz (ütközés – másik eszköz)');
    assert.strictEqual(copies.length, 1, 'a helyi változat „(ütközés – másik eszköz)” néven megmarad');
    const copyDoc = studios.get('docs', copies[0].id);
    assert.ok(copyDoc && copyDoc.doc.html.includes('Helyi módosítás az ütközés előtt'), 'az ütközési másolat a helyi változatot tartalmazza');
    assert.ok(mock.docs().some((d) => d.key === `${syncPath}/${copies[0].id}`), 'az ütközési másolat felkerül a felhőbe is');
    const cRes2 = await docsSync.syncNow();
    assert.ok(cRes2.ok && cRes2.conflicts === 0 && cRes2.pushed === 0 && cRes2.pulled === 0, 'a következő szinkron már békés: ' + JSON.stringify({ p: cRes2.pushed, pl: cRes2.pulled, c: cRes2.conflicts, err: cRes2.error }));
    // a következő tesztek (közzététel) az eredeti tartalommal számolnak: visszaállítjuk a helyi változatot
    studios.save('docs', created.id, { ...localEdit.doc, html: localEdit.doc.html });
    console.log('OK TreeDocs ütközés: mindkét változat megmarad (ütközési másolat, felhőbe is felkerül), a TreeSlides-nál a frissebb nyer');
    docsSync.stop(); notesSync.stop();
    console.log('OK titkosított szinkron: feltöltés, visszatöltés képpel, törlés, ütközés, túl nagy kihagyása, szabályhiba');

    /* ---------------- 9. közzététel webre (WebPages mechanizmus) ---------------- */
    const pub = await studios.publish('docs', created.id);
    assert.ok(pub.url && /\/pages\//.test(pub.url), 'a közzétett dokumentum URL-t kap: ' + pub.url);
    assert.strictEqual(pub.meta.published, true);
    assert.ok(pub.pageId && pages.getPage(pub.pageId), 'a WebPages oldal létrejött');
    const pageHtml = fs.readFileSync(path.join(pages.getPage(pub.pageId).dir, 'index.html'), 'utf8');
    assert.ok(pageHtml.includes('Paradicsom') && pageHtml.includes('data:image/png'), 'a közzétett oldal önálló HTML a képpel');
    const pubDeck = await studios.publish('slides', deck.id);
    assert.ok(pubDeck.url && /\/pages\//.test(pubDeck.url), 'a diasor is közzétehető: ' + pubDeck.url);
    const deckPage = fs.readFileSync(path.join(pages.getPage(pubDeck.pageId).dir, 'index.html'), 'utf8');
    assert.ok(deckPage.includes('Kertészeti terv 2027') && /<section class="slide"/.test(deckPage), 'a közzétett diasor dia-nézet HTML');
    const state = studios.getState();
    assert.ok(state.ok && state.themes.length === 6 && state.docs.some((d) => d.published) && state.slides.some((d) => d.published), 'getState: témák, közzétételi állapot');
    assert.ok(state.templates.docs.length >= 6 && state.templates.slides.length >= 3, 'getState: sablonok');
    const unpub = await studios.unpublish('docs', created.id);
    assert.strictEqual(unpub.meta.published, false); assert.strictEqual(unpub.meta.url, '');
    console.log('OK közzététel: dokumentum és diasor a WebPages mechanizmusával, visszavonás');

    console.log('studios-selftest: minden TreeDocs/TreeSlides teszt rendben');
  } finally {
    await mock.stop();
  }
})().catch((err) => { console.error('studios-selftest HIBA:', err.stack || err); process.exit(1); });
