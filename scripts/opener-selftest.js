'use strict';
/*
 * Fájlmegnyitó önteszt (0.3.4): szöveg/kód (a szerkesztőbe kerül), kép és SVG, PDF,
 * dokumentum (docx/odt/rtf), táblázat (xlsx/xls/csv), prezentáció (pptx), hang/videó,
 * archívum (zip/7z) mappákkal és kibontással, archívumbeli fájl megnyitása,
 * AI olvasás/szerkesztés (editor_* eszközök háttérmodulja), mentés és újranyitás,
 * valamint a megnyitott fájlok mentése és visszaállítása.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const AdmZip = require('adm-zip');
const XLSX = require('xlsx');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-opener-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const editor = require('../src/main/editor');
const fo = require('../src/main/fileopen');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64');
const w = (name, data) => { const p = path.join(tmp, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };

function makePdf(text) {
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  const stream = `BT /F1 12 Tf 20 100 Td (${text}) Tj ET`;
  objs[4] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let out = '%PDF-1.4\n'; const offs = [0];
  for (let i = 1; i < objs.length; i++) { offs[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const x = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
function makeDocx(text1, text2) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'));
  zip.addFile('word/styles.xml', Buffer.from('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Normal"/></w:styles>'));
  const doc = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + `<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t xml:space="preserve">${text1}</w:t></w:r></w:p>`
    + `<w:p><w:r><w:t>${text2}</w:t></w:r></w:p>`
    + `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
  zip.addFile('word/document.xml', Buffer.from(doc));
  return zip.toBuffer();
}
function makeOdt(text1, text2) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/vnd.oasis.opendocument.text'));
  const xml = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>${text1}</text:p><text:p>${text2}</text:p></office:text></office:body></office:document-content>`;
  zip.addFile('content.xml', Buffer.from(xml));
  zip.addFile('styles.xml', Buffer.from('<?xml version="1.0"?><office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>'));
  return zip.toBuffer();
}
function makePptx() {
  const zip = new AdmZip();
  const slide = (lines) => `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:lstStyle/>${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  zip.addFile('ppt/slides/slide1.xml', Buffer.from(slide(['Első dia', 'Alcím'])));
  zip.addFile('ppt/slides/slide2.xml', Buffer.from(slide(['Második dia'])));
  return zip.toBuffer();
}
function makeZip() {
  const zip = new AdmZip();
  zip.addFile('projekt/olvas.txt', Buffer.from('Helló a ZIP-ből!'));
  zip.addFile('projekt/kepek/pont.png', PNG);
  zip.addFile('projekt/kepek/mely/adata.json', Buffer.from('{"szam":7}'));
  zip.addFile('gyoker.md', Buffer.from('# Gyökér\nSzöveg'));
  return zip.toBuffer();
}
async function make7z() {
  const mod = require('7z-wasm');
  const inst = await mod({ print: () => {}, printErr: () => {} });
  try { inst.FS.mkdir('/w'); } catch (_) { /* ignore */ }
  try { inst.FS.mkdir('/w/mappa'); } catch (_) { /* ignore */ }
  inst.FS.writeFile('/w/elso.txt', '7z első fájl');
  inst.FS.writeFile('/w/mappa/masodik.txt', '7z második fájl');
  const code = inst.callMain(['a', '-t7z', '/w/csomag.7z', '/w/elso.txt', '/w/mappa/masodik.txt']);
  assert.strictEqual(code, 0, 'a próba 7z archívum elkészült');
  return Buffer.from(inst.FS.readFile('/w/csomag.7z'));
}

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  fo._reset();
  let events = [];
  fo.init({ emit: (ev, payload) => events.push({ ev, payload }) });
  assert.deepStrictEqual(fo.list(), [], 'kezdetben nincs megnyitott fájl');

  /* 1. Típusfelismerés a kért kiterjesztésekre */
  const kinds = {
    '.txt': 'text', '.html': 'text', '.json': 'text', '.xml': 'text', '.yaml': 'text', '.js': 'text', '.css': 'text', '.kt': 'text',
    '.png': 'image', '.jpeg': 'image', '.jpg': 'image', '.gif': 'image', '.svg': 'image', '.webp': 'image', '.heic': 'image', '.ico': 'image',
    '.pdf': 'pdf', '.docx': 'document', '.doc': 'document', '.rtf': 'document', '.odt': 'document',
    '.xlsx': 'spreadsheet', '.xls': 'spreadsheet', '.csv': 'spreadsheet', '.pptx': 'presentation',
    '.mp3': 'audio', '.wav': 'audio', '.mp4': 'video', '.mov': 'video', '.avi': 'video', '.mkv': 'video',
    '.zip': 'archive', '.rar': 'archive', '.7z': 'archive'
  };
  for (const [ext, kind] of Object.entries(kinds)) assert.strictEqual(fo.kindOf('pelda' + ext), kind, `${ext} típusa ${kind}`);
  console.log('OK típusfelismerés (34 kiterjesztés)');

  /* 2. Szöveg/kód: a „+ File” szerkesztőbe kerül, nem a fájlmegnyitó listájába */
  const txtPath = w('munkanaplo.txt', 'Első sor\nKávé és tea\nHarmadik sor');
  let r = await fo.openPath(txtPath);
  assert.ok(r.ok && r.kind === 'text' && r.editor, 'a txt a szerkesztőbe nyílik');
  assert.ok(r.doc && r.doc.id && r.doc.content.includes('Kávé'), 'a szerkesztő dokumentum megkapta a tartalmat');
  assert.strictEqual(fo.list().length, 0, 'a szövegfájl nem jelenik meg a formátum-nézetek listájában');
  editor.close(r.doc.id);
  const jsPath = w('app.js', 'const a = 1;\nconsole.log(a);\n');
  r = await fo.openPath(jsPath);
  assert.ok(r.ok && r.editor && r.doc.lang === 'JavaScript', 'a .js kód a szerkesztőbe kerül');
  editor.close(r.doc.id);
  console.log('OK szöveg/kód a szerkesztőbe');

  /* 3. Kép és SVG */
  const pngPath = w('kep.png', PNG);
  r = await fo.openPath(pngPath);
  assert.ok(r.ok && r.doc.kind === 'image' && r.doc.dataUrl.startsWith('data:image/png;base64,'), 'a PNG dataUrl-lel nyílik');
  assert.strictEqual(r.doc.editable, false, 'a kép nem szerkeszthető szövegként');
  assert.ok(!r.doc.svg, 'a PNG nem SVG');
  assert.strictEqual((await fo.save(r.doc.id)).ok, false, 'a kép nem menthető szerkesztve');
  assert.strictEqual(fo.saveAs(r.doc.id, path.join(tmp, 'kep-masolat.png')).ok, false, 'a kép „Mentés másként” nélkül nem írható felül');
  fo.close(r.doc.id);
  const svgPath = w('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="15" fill="#4f7c64"/></svg>');
  r = await fo.openPath(svgPath);
  assert.ok(r.ok && r.doc.kind === 'image' && r.doc.svg === true, 'az SVG képként, szövegesen szerkeszthetően nyílik');
  assert.ok(r.doc.editableText && r.doc.text.includes('<svg'), 'az SVG szövege elérhető');
  assert.ok(r.doc.dataUrl.startsWith('data:image/svg+xml'), 'az SVG dataUrl-lel jelenik meg');
  fo.close(r.doc.id);
  console.log('OK kép és SVG');

  /* 4. PDF: beépített néző + szövegkiolvasás */
  const pdfPath = w('jegyzet.pdf', makePdf('Hello TreeAI PDF'));
  r = await fo.openPath(pdfPath);
  assert.ok(r.ok && r.doc.kind === 'pdf' && r.doc.dataUrl.startsWith('data:application/pdf;base64,'), 'a PDF dataUrl-lel nyílik');
  assert.strictEqual(r.doc.scanned, false);
  assert.ok(r.doc.text.includes('Hello TreeAI PDF'), 'a PDF szövege kiolvasva');
  assert.strictEqual(r.doc.editable, true, 'a PDF oldalanként szerkeszthető (0.3.9)');
  assert.ok(r.doc.pdf && r.doc.pdf.pages === 1 && r.doc.pdf.texts[0].includes('Hello TreeAI PDF'), 'a PDF oldalankénti szövege elérhető');
  const aiPdf = fo.aiRead(fo.findDoc(r.doc.id));
  assert.ok(aiPdf.includes('Hello TreeAI PDF'), 'az AI látja a PDF szövegét');
  /* 4b. PDF szerkesztő (0.3.9): oldal szövegének cseréje, forgatás, kép beszúrása, vízjel, mentés, visszavonás */
  let pid = r.doc.id;
  let pr = await fo.pdfOp(pid, 'set_text', { page: 1, text: 'Átírt PDF szöveg\nmásodik sor' });
  assert.ok(pr.ok && pr.doc.pdf.texts[0].includes('Átírt PDF szöveg'), 'az oldal szövege beírva a PDF-be: ' + (pr.error || ''));
  assert.ok(pr.doc.dirty, 'a PDF-szerkesztés után mentetlen');
  assert.ok(fo.aiRead(fo.findDoc(pid)).includes('Átírt PDF szöveg'), 'az AI a szerkesztett oldalszöveget látja');
  pr = await fo.pdfOp(pid, 'rotate', { page: 1, degrees: 90 });
  assert.ok(pr.ok, 'az oldal forgatható');
  pr = await fo.pdfOp(pid, 'insert_image', { image: pngPath });
  assert.ok(pr.ok && pr.doc.pdf.pages === 2, 'kép beszúrva új oldalként: ' + (pr.error || ''));
  pr = await fo.pdfOp(pid, 'move', { page: 2, dir: -1 });
  assert.ok(pr.ok, 'az oldal átrendezhető');
  pr = await fo.pdfOp(pid, 'watermark', { text: 'Piszkozat', opacity: 0.3 });
  assert.ok(pr.ok, 'vízjel ráírható');
  pr = await fo.pdfOp(pid, 'delete', { page: 1 });
  assert.ok(pr.ok && pr.doc.pdf.pages === 1, 'az oldal törölhető');
  const psv = fo.save(pid);
  assert.ok(psv.ok && psv.doc.dirty === false, 'a szerkesztett PDF menthető: ' + (psv.error || ''));
  fo.close(pid);
  r = await fo.openPath(pdfPath, { forceReload: true });
  assert.ok(r.doc.pdf.texts[0].includes('Átírt PDF szöveg'), 'a mentett PDF újranyitva tartalmazza a módosítást');
  assert.ok(r.doc.pdf.texts[0].includes('Piszkozat'), 'a vízjel is benne van');
  pid = r.doc.id;
  pr = await fo.pdfOp(pid, 'set_text', { page: 1, text: 'Ideiglenes szöveg' });
  assert.ok(pr.ok && pr.doc.pdf.texts[0].includes('Ideiglenes'), 'újabb oldalszöveg beírható');
  pr = await fo.pdfOp(pid, 'reset', {});
  assert.ok(pr.ok && pr.doc.pdf.texts[0].includes('Átírt PDF szöveg') && !pr.doc.pdf.texts[0].includes('Ideiglenes'), 'a változások visszavonhatók a megnyitott állapotra');
  fo.close(pid);
  console.log('OK PDF néző és szövegkiolvasás');

  /* 5. DOCX: nézet, szerkesztés, mentés, újranyitás; az egyéb ZIP-bejegyzések megmaradnak */
  const docxPath = w('dokumentum.docx', makeDocx('Első bekezdés', 'Második bekezdés'));
  r = await fo.openPath(docxPath);
  assert.ok(r.ok && r.doc.kind === 'document' && r.doc.editable === true, 'a DOCX szerkeszthetően nyílik');
  assert.strictEqual(r.doc.text, 'Első bekezdés\nMásodik bekezdés');
  let id = r.doc.id;
  assert.ok(fo.aiRead(fo.findDoc(id)).includes('Első bekezdés'), 'az AI olvassa a DOCX-et');
  let ai = fo.aiEdit(fo.findDoc(id), { find: 'Első', replace: 'Módosított' });
  assert.ok(/^Kész:/.test(ai), 'az AI célzottan szerkeszti a DOCX-et');
  assert.ok(fo.get(id).dirty, 'a szerkesztés után mentetlen');
  let sv = fo.save(id);
  assert.ok(sv.ok && sv.doc.dirty === false, 'a DOCX menthető');
  fo.close(id);
  r = await fo.openPath(docxPath, { forceReload: true });
  assert.ok(r.doc.text.includes('Módosított bekezdés'), 'a mentett DOCX újranyitva tartalmazza a módosítást');
  assert.ok(r.doc.text.includes('Második bekezdés'), 'a többi bekezdés megmaradt');
  id = r.doc.id;
  ai = fo.aiWrite(fo.findDoc(id), { content: 'Teljesen új szöveg\nMásodik sor' });
  assert.ok(/^Kész:/.test(ai));
  assert.ok(fo.save(id).ok, 'az AI teljes átírás is menthető');
  fo.close(id);
  r = await fo.openPath(docxPath, { forceReload: true });
  assert.strictEqual(r.doc.text, 'Teljesen új szöveg\nMásodik sor');
  const dzip = new AdmZip(docxPath);
  assert.ok(dzip.getEntry('word/styles.xml'), 'a DOCX egyéb bejegyzései megmaradtak');
  fo.close(r.doc.id);
  console.log('OK DOCX olvasás/szerkesztés/mentés/újranyitás');

  /* 5b. DOCX WYSIWYG: formázott HTML szerkesztése (cím, félkövér, lista, táblázat), mentés, újranyitás */
  r = await fo.openPath(docxPath, { forceReload: true });
  id = r.doc.id;
  assert.ok(typeof r.doc.html === 'string' && r.doc.html.includes('<p>'), 'a DOCX-hez formázott HTML nézet készül');
  assert.strictEqual(r.doc.wysiwyg, true, 'a DOCX WYSIWYG módban nyílik');
  let sr = fo.setDocHtml(id, '<h1>Cím</h1><p>Szia <b>világ</b> és <i>dőlt</i></p><ul><li>első</li><li>második</li></ul><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
  assert.ok(sr.ok && sr.dirty, 'a formázott HTML menthető a dokumentumba');
  assert.ok(fo.findDoc(id).text.includes('Szia világ és dőlt') && fo.findDoc(id).text.includes('• első'), 'a HTML-ből egyszerű szöveg is készül az AI-nak');
  sv = fo.save(id);
  assert.ok(sv.ok, 'a WYSIWYG szerkesztés menthető');
  fo.close(id);
  r = await fo.openPath(docxPath, { forceReload: true });
  assert.ok(r.doc.html.includes('<h1>Cím</h1>'), 'a címsor formázottan megmarad a mentett DOCX-ben');
  assert.ok(/<(strong|b)>világ<\/(strong|b)>/.test(r.doc.html), 'a félkövér megmarad');
  assert.ok(/<(em|i)>dőlt<\/(em|i)>/.test(r.doc.html), 'a dőlt megmarad');
  assert.ok(r.doc.html.includes('• első') && r.doc.html.includes('• második'), 'a lista megmarad (Word-beli bekezdésként, • jellel)');
  assert.ok(r.doc.html.includes('<table>') && r.doc.html.includes('>2<'), 'a táblázat megmarad');
  const wx = new AdmZip(docxPath).getEntry('word/document.xml').getData().toString('utf8');
  assert.ok(wx.includes('<w:sectPr>'), 'az oldalbeállítás (sectPr) megmarad');
  assert.ok(wx.includes('Heading1') && wx.includes('<w:b/>'), 'a WordprocessingML tartalmazza a címsor stílust és a félkövéret');
  assert.ok(wx.includes('<w:tbl>') && wx.includes('<w:tblBorders>'), 'a táblázat WordprocessingML-ként íródik');
  id = r.doc.id;
  ai = fo.aiEdit(fo.findDoc(id), { find: 'világ', replace: 'föld' });
  assert.ok(/^Kész:/.test(ai) && fo.findDoc(id).text.includes('Szia föld'), 'az AI a WYSIWYG dokumentumot is célzottan szerkeszti');
  fo.close(id);
  const dx = require('../src/main/docxhtml');
  const nd = dx.newDocx('<p>Új <b>docx</b></p>');
  const nres = await dx.docxToHtml(nd);
  assert.ok(nres.html && nres.html.includes('<strong>docx</strong>'), 'a régi .doc szövegéből készülő új DOCX csomag olvasható');
  console.log('OK DOCX WYSIWYG (cím, félkövér, dőlt, lista, táblázat, mentés, újranyitás, AI szerkesztés, új DOCX csomag)');
  /* 6. ODT és RTF */
  const odtPath = w('szoveg.odt', makeOdt('ODT első', 'ODT második'));
  r = await fo.openPath(odtPath);
  assert.ok(r.ok && r.doc.kind === 'document' && r.doc.editable, 'az ODT szerkeszthetően nyílik');
  assert.strictEqual(r.doc.text, 'ODT első\nODT második');
  id = r.doc.id;
  assert.ok(fo.setText(id, 'ODT módosított\nÚj bekezdés').ok);
  assert.ok(fo.save(id).ok, 'az ODT menthető');
  fo.close(id);
  r = await fo.openPath(odtPath, { forceReload: true });
  assert.ok(r.doc.text.includes('ODT módosított') && r.doc.text.includes('Új bekezdés'), 'a mentett ODT visszaolvasható');
  fo.close(r.doc.id);
  const rtfPath = w('jegyzet.rtf', fo.encodeRtf('RTF első sor\nRTF második sor'));
  r = await fo.openPath(rtfPath);
  assert.ok(r.ok && r.doc.kind === 'document' && r.doc.editable, 'az RTF szerkeszthetően nyílik');
  assert.ok(r.doc.text.includes('RTF első sor'));
  id = r.doc.id;
  assert.ok(fo.setText(id, 'RTF átírva\nMásodik sor').ok);
  assert.ok(fo.save(id).ok, 'az RTF menthető');
  fo.close(id);
  r = await fo.openPath(rtfPath, { forceReload: true });
  assert.ok(r.doc.text.includes('RTF átírva'), 'a mentett RTF visszaolvasható');
  fo.close(r.doc.id);
  console.log('OK ODT és RTF');

  /* 7. Táblázat: XLSX, CSV, XLS */
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([['Név', 'Összeg'], ['Alma', 10], ['Körte', 20]]);
  const ws2 = XLSX.utils.aoa_to_sheet([['Fejléc'], ['Érték']]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Árak');
  XLSX.utils.book_append_sheet(wb, ws2, 'Második');
  const xlsxPath = w('arak.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  r = await fo.openPath(xlsxPath);
  assert.ok(r.ok && r.doc.kind === 'spreadsheet' && r.doc.editable, 'az XLSX szerkeszthetően nyílik');
  assert.strictEqual(r.doc.view.sheets.length, 2, 'mindkét munkalap látszik');
  assert.strictEqual(r.doc.view.sheets[0].name, 'Árak');
  id = r.doc.id;
  assert.ok(fo.setCell(id, { sheet: 0, r: 1, c: 1, value: '99' }).ok, 'cella szerkeszthető');
  assert.ok(fo.setSheetText(id, { sheet: 1, text: 'Fejléc\tÉrték\nA\t1\nB\t2' }).ok, 'munkalap szövegként szerkeszthető');
  assert.ok(fo.get(id).dirty, 'a táblázat mentetlen');
  assert.ok(fo.aiRead(fo.findDoc(id)).includes('Árak'), 'az AI olvassa a táblázatot');
  assert.ok(/^Kész:/.test(fo.aiEdit(fo.findDoc(id), { find: 'Körte', replace: 'Szőlő' })), 'az AI célzottan szerkeszti a táblázatot');
  assert.ok(fo.save(id).ok, 'az XLSX menthető');
  fo.close(id);
  r = await fo.openPath(xlsxPath, { forceReload: true });
  const rb = XLSX.readFile(xlsxPath);
  assert.strictEqual(rb.Sheets['Árak'].B2.v, 99, 'a cellamódosítás a fájlba került');
  assert.strictEqual(rb.Sheets['Árak'].A3.v, 'Szőlő', 'az AI cseréje a fájlba került');
  assert.strictEqual(rb.Sheets['Második'].B2.v, 1, 'a munkalap-szöveg visszaírása megmaradt');
  assert.strictEqual(rb.Sheets['Második'].B3.v, 2, 'a munkalap-szöveg minden sora visszakerült');
  fo.close(r.doc.id);
  const csvPath = w('lista.csv', 'Név;Ár\nAlma;10\nKörte;20\n');
  const csvPath2 = w('lista2.csv', 'Név,Ár\nAlma,10\nKörte,20\n');
  r = await fo.openPath(csvPath2);
  assert.ok(r.ok && r.doc.kind === 'spreadsheet' && r.doc.editable, 'a CSV táblázatként nyílik');
  id = r.doc.id;
  assert.ok(fo.setCell(id, { sheet: 0, r: 1, c: 1, value: '12' }).ok);
  assert.ok(fo.save(id).ok, 'a CSV menthető');
  assert.ok(fs.readFileSync(csvPath2, 'utf8').includes('Alma,12'), 'a CSV módosítása a fájlba került');
  fo.close(id);
  const xlsBook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(xlsBook, XLSX.utils.aoa_to_sheet([['A', 'B'], [1, 2]]), 'Lap1');
  const xlsPath = w('regi.xls', XLSX.write(xlsBook, { type: 'buffer', bookType: 'biff8' }));
  r = await fo.openPath(xlsPath);
  assert.ok(r.ok && r.doc.kind === 'spreadsheet' && r.doc.editable, 'a régi XLS is szerkeszthetően nyílik');
  id = r.doc.id;
  assert.ok(fo.setCell(id, { sheet: 0, r: 1, c: 0, value: '7' }).ok);
  assert.ok(fo.save(id).ok, 'az XLS menthető');
  fo.close(id);
  const rx = XLSX.readFile(xlsPath);
  assert.strictEqual(rx.Sheets['Lap1'].A2.v, 7, 'az XLS módosítása megmaradt');
  void csvPath;
  console.log('OK XLSX, CSV, XLS szerkesztés és mentés');

  /* 8. Prezentáció: diák, szövegmezők szerkesztése, mentés */
  const pptxPath = w('eloadas.pptx', makePptx());
  r = await fo.openPath(pptxPath);
  assert.ok(r.ok && r.doc.kind === 'presentation' && r.doc.editable, 'a PPTX szerkeszthetően nyílik');
  assert.strictEqual(r.doc.slides.length, 2, 'két dia');
  assert.deepStrictEqual(r.doc.slides[0].bodies[0].paragraphs, ['Első dia', 'Alcím']);
  id = r.doc.id;
  assert.ok(fo.updateSlideBody(id, { slide: 0, body: 0, paragraphs: ['Átdolgozott dia', 'Új alcím'] }).ok, 'a dia szövegmezője szerkeszthető');
  assert.ok(/^Kész:/.test(fo.aiEdit(fo.findDoc(id), { find: 'Második dia', replace: 'AI által írt dia' })), 'az AI szerkeszti a prezentációt');
  assert.ok(fo.save(id).ok, 'a PPTX menthető');
  fo.close(id);
  r = await fo.openPath(pptxPath, { forceReload: true });
  assert.deepStrictEqual(r.doc.slides[0].bodies[0].paragraphs, ['Átdolgozott dia', 'Új alcím'], 'a dia módosítása a fájlba került');
  assert.deepStrictEqual(r.doc.slides[1].bodies[0].paragraphs, ['AI által írt dia'], 'az AI cseréje a fájlba került');
  fo.close(r.doc.id);
  console.log('OK PPTX diák és szerkesztés');

  /* 9. Hang és videó */
  const mp3Path = w('hang.mp3', Buffer.from([0xFF, 0xFB, 0x90, 0x00, 0x00, 0x00]));
  r = await fo.openPath(mp3Path);
  assert.ok(r.ok && r.doc.kind === 'audio' && r.doc.url.startsWith('file://') && r.doc.mime === 'audio/mpeg', 'az MP3 lejátszóként nyílik');
  assert.ok(!r.doc.editable, 'a hang nem szerkeszthető szövegként');
  assert.ok(fo.aiRead(fo.findDoc(r.doc.id)).includes('media_transcribe'), 'az AI tudja, hogy átírható');
  fo.close(r.doc.id);
  const mp4Path = w('film.mp4', Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6D, 0x70, 0x34, 0x32]));
  r = await fo.openPath(mp4Path);
  assert.ok(r.ok && r.doc.kind === 'video' && r.doc.mime === 'video/mp4', 'az MP4 lejátszóként nyílik');
  fo.close(r.doc.id);
  console.log('OK hang és videó');

  /* 10. ZIP: tartalomjegyzék, kibontás mappákkal, részleges kibontás, bejegyzés megnyitása */
  const zipPath = w('csomag.zip', makeZip());
  r = await fo.openPath(zipPath);
  assert.ok(r.ok && r.doc.kind === 'archive' && r.doc.archiveFormat === 'zip', 'a ZIP archívumként nyílik');
  id = r.doc.id;
  const paths = r.doc.entries.map((e) => e.path);
  assert.ok(paths.includes('projekt/olvas.txt') && paths.includes('projekt/kepek/mely/adata.json'), 'a bejegyzések útvonalai megvannak');
  const destAll = path.join(tmp, 'kibontas-mind');
  const ex1 = await fo.extract(id, destAll);
  assert.ok(ex1.ok && ex1.count === 4, 'minden fájl kibomlik');
  assert.strictEqual(fs.readFileSync(path.join(destAll, 'projekt', 'kepek', 'mely', 'adata.json'), 'utf8'), '{"szam":7}', 'a mappaszerkezet megmarad');
  assert.ok(fs.existsSync(path.join(destAll, 'projekt', 'kepek', 'pont.png')), 'a bináris kép is kibomlik');
  const destPart = path.join(tmp, 'kibontas-resz');
  const ex2 = await fo.extract(id, destPart, ['projekt/kepek']);
  assert.ok(ex2.ok && ex2.count === 2, 'a kijelölt mappa fájljai bomlanak ki');
  assert.ok(fs.existsSync(path.join(destPart, 'projekt', 'kepek', 'pont.png')) && fs.existsSync(path.join(destPart, 'projekt', 'kepek', 'mely', 'adata.json')), 'a mappa alatti fájlok is kibomlanak');
  assert.ok(!fs.existsSync(path.join(destPart, 'projekt', 'olvas.txt')), 'a ki nem jelölt fájl nem bomlik ki');
  assert.throws(() => fo.safeJoin(destAll, '../kivul.txt'), /Biztonsági hiba/, 'az útvonal nem lóghat ki a célmappából');
  assert.strictEqual(fo.safeEntryName('../../etc/passwd'), 'etc/passwd', 'a bejegyzés neve megtisztul');
  let oe = await fo.openEntry(id, 'projekt/olvas.txt');
  assert.ok(oe.ok && oe.editor && oe.doc.content.includes('Helló a ZIP-ből'), 'az archívumbeli szöveg a szerkesztőben nyílik');
  editor.close(oe.doc.id);
  oe = await fo.openEntry(id, 'projekt/kepek/pont.png');
  assert.ok(oe.ok && oe.doc.kind === 'image' && oe.doc.fromArchive && oe.doc.fromArchive.archive === 'csomag.zip', 'az archívumbeli kép megnyílik, jelölve az archívum eredetét');
  assert.strictEqual(oe.doc.name, 'pont.png');
  fo.close(oe.doc.id);
  fo.close(id);
  console.log('OK ZIP lista, kibontás mappákkal és bejegyzés megnyitása');

  /* 11. 7Z: lista, kibontás, bejegyzés megnyitása */
  const sevenPath = w('csomag.7z', await make7z());
  r = await fo.openPath(sevenPath);
  assert.ok(r.ok && r.doc.kind === 'archive' && r.doc.archiveFormat === '7z', 'a 7Z archívumként nyílik');
  id = r.doc.id;
  const sevenPaths = r.doc.entries.map((e) => e.path);
  assert.ok(sevenPaths.some((p) => p.endsWith('elso.txt')) && sevenPaths.some((p) => p.endsWith('masodik.txt')), 'a 7Z bejegyzései listázódnak');
  const dest7 = path.join(tmp, 'kibontas-7z');
  const ex7 = await fo.extract(id, dest7);
  assert.ok(ex7.ok && ex7.count === 2, 'a 7Z kibomlik');
  const findFile = (dir, name) => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); if (fs.statSync(p).isDirectory()) { const hit = findFile(p, name); if (hit) return hit; } else if (n === name) return p; } return null; };
  const f7 = findFile(dest7, 'masodik.txt');
  assert.ok(f7 && fs.readFileSync(f7, 'utf8').includes('7z második'), 'a 7Z fájl tartalma megvan');
  const entry7 = sevenPaths.find((p) => p.endsWith('elso.txt'));
  oe = await fo.openEntry(id, entry7);
  assert.ok(oe.ok && oe.editor && oe.doc.content.includes('7z első'), 'a 7Z-beli fájl a szerkesztőben nyílik');
  editor.close(oe.doc.id);
  fo.close(id);
  console.log('OK 7Z lista, kibontás és bejegyzés megnyitása');

  /* 12. Események és a megnyitott fájlok mentése */
  assert.ok(events.some((e) => e.ev === 'opener:changed' && e.payload.reason === 'open'), 'nyitáskor esemény megy a felületnek');
  await fo.openPath(pngPath);
  await fo.openPath(docxPath);
  await fo.openPath(zipPath);
  const storePath = path.join(tmp, 'data', 'opened-files.json');
  assert.ok(fs.existsSync(storePath), 'a megnyitott fájlok listája mentődik');
  const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  assert.ok(saved.paths.includes(pngPath) && saved.paths.includes(docxPath) && saved.paths.includes(zipPath), 'a nem szöveges megnyitott fájlok útvonalai elmentve');
  console.log('OK események és tartós megnyitott lista');

  /* 12b. Archívum-szerkesztés: új fájl, mappa, bejegyzés szerkesztése és visszaírása, átnevezés, törlés */
  {
    const arcPath = w('szerkeszto.zip', new AdmZip().toBuffer());
    const ra = await fo.openPath(arcPath, { silent: true });
    assert.ok(ra.ok && ra.doc.kind === 'archive', 'a ZIP megnyílik archívumként');
    const aid = ra.doc.id;
    assert.ok((await fo.arcOp(aid, 'addfile', { entry: 'mappa/uj.txt', content: 'alma' })).ok, 'új fájl az archívumban');
    const odtMini = new AdmZip();
    odtMini.addFile('mimetype', Buffer.from('application/vnd.oasis.opendocument.text'));
    odtMini.addFile('content.xml', Buffer.from('<?xml version="1.0"?><office:document-content xmlns:office="o" xmlns:text="t"><office:body><office:text><text:p>alma</text:p></office:text></office:body></office:document-content>'));
    assert.ok((await fo.arcOp(aid, 'addfile', { entry: 'mappa/uj.odt', content: odtMini.toBuffer() })).ok, 'dokumentum az archívumban');
    assert.ok((await fo.arcOp(aid, 'mkdir', { entry: 'ures-mappa' })).ok, 'új mappa az archívumban');
    const ent = await fo.openEntry(aid, 'mappa/uj.odt');
    assert.ok(ent.ok && ent.doc && ent.doc.editable, 'az archívumból nyitott dokumentum szerkeszthető: ' + JSON.stringify(ent).slice(0, 200));
    assert.ok(fo.setText(ent.doc.id, 'körte').ok, 'az archívumból nyitott dokumentum szövege szerkeszthető');
    const sv = fo.save(ent.doc.id);
    assert.ok(sv.ok, 'mentés visszaírja az archívumba: ' + JSON.stringify(sv));
    const inner = new AdmZip(new AdmZip(arcPath).readFile('mappa/uj.odt')).readAsText('content.xml');
    assert.ok(/körte/.test(inner), 'a módosított tartalom a ZIP-ben lévő dokumentumban van');
    assert.ok((await fo.arcOp(aid, 'rename', { entry: 'mappa/uj.txt', to: 'mappa/ketto.txt' })).ok, 'átnevezés az archívumban');
    assert.ok((await fo.arcOp(aid, 'delete', { entry: 'mappa' })).ok, 'mappa törlése az archívumból');
    assert.ok(!new AdmZip(arcPath).getEntries().some((e) => e.entryName.startsWith('mappa')), 'a törölt mappa eltűnt');
    console.log('OK archívum-szerkesztés (új fájl/mappa, szerkesztés és visszaírás, átnevezés, törlés)');
  }
  /* 13. Visszaállítás új modulpéldánnyal (mintha újraindulna az app) */
  fs.writeFileSync(storePath, JSON.stringify({ version: 1, paths: [pngPath, docxPath, zipPath] }));
  delete require.cache[require.resolve('../src/main/fileopen')];
  const fo2 = require('../src/main/fileopen');
  fo2.init({ emit: () => {} });
  let restored = [];
  for (let i = 0; i < 60; i++) {
    await new Promise((res) => setTimeout(res, 100));
    restored = fo2.list();
    if (restored.length >= 3) break;
  }
  assert.ok(restored.some((d) => d.kind === 'image') && restored.some((d) => d.kind === 'document') && restored.some((d) => d.kind === 'archive'), 'a megnyitott fájlok visszaállnak indításkor');
  fo2._reset();
  // A PDF-néző a helyi előnézeti kiszolgálót használja; a teszt végén bezárjuk, különben a folyamat nem lép ki.
  try { require('../src/main/preview').closeAll(); } catch (_) { /* ignore */ }
  console.log('OK visszaállítás indításkor');

  console.log('OK fájlmegnyitó önteszt – típusok, szöveg/kód a szerkesztőbe, kép/SVG, PDF, DOCX/ODT/RTF, XLSX/CSV/XLS, PPTX, hang/videó, ZIP/7Z lista+kibontás+megnyitás, AI olvasás/szerkesztés, mentés és újranyitás, tartós megnyitott lista és visszaállítás rendben.');
})().catch((e) => { console.error('Fájlmegnyitó önteszt HIBA:', e && e.stack ? e.stack : e); process.exit(1); });
