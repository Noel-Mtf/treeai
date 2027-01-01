'use strict';
/* PDF/DOCX szövegkinyerés önteszt: valódi ZIP (DOCX) és PDF előállítása a memóriában, majd kinyerés ellenőrzése. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const docparse = require('../src/main/docparse');

function crc32(buf) {
  let c; const table = crc32.table || (crc32.table = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(files) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function makeDocx(paragraphs) {
  const body = paragraphs.map((p) => `<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:r><w:t xml:space="preserve">${p.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`).join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'word/document.xml': doc
  });
}

function makePdf(contentStream, { compress = false } = {}) {
  const content = Buffer.from(contentStream, 'latin1');
  const data = compress ? zlib.deflateSync(content) : content;
  const head = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n4 0 obj\n<< /Length ${data.length}${compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, 'latin1');
  const tail = Buffer.from(`\nendstream\nendobj\n5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
  return Buffer.concat([head, data, tail]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-docparse-test-'));

/* DOCX */
const docxPath = path.join(tmp, 'jelentes.docx');
fs.writeFileSync(docxPath, makeDocx(['Éves jelentés', 'A bevétel 12%-kal nőtt & a költségek csökkentek.', 'Köszönjük a figyelmet!']));
const dx = docparse.extractText(docxPath);
assert.strictEqual(dx.kind, 'docx');
assert.ok(dx.text.includes('Éves jelentés'), 'a cím megvan');
assert.ok(dx.text.includes('12%-kal nőtt & a költségek'), 'az entitások helyesen dekódolva');
assert.ok(dx.text.includes('Köszönjük a figyelmet!'));
assert.strictEqual(dx.text.split('\n').length, 3, 'bekezdésenkénti tagolás');
console.log('OK DOCX kinyerés:', JSON.stringify(dx.text.slice(0, 60)) + '…');

/* PDF – tömörítetlen, ékezetekkel */
const pdf1 = path.join(tmp, 'egyszeru.pdf');
fs.writeFileSync(pdf1, makePdf('BT /F1 12 Tf 72 720 Td (Szia világ, ez egy próba!) Tj T* (Második sor: 2026.) Tj ET'));
const p1 = docparse.extractText(pdf1);
assert.strictEqual(p1.kind, 'pdf');
assert.ok(p1.text.includes('Szia világ, ez egy próba!'), 'ékezetes szöveg: ' + p1.text);
assert.ok(p1.text.includes('Második sor: 2026.'), 'második sor');
console.log('OK PDF kinyerés (tömörítetlen):', JSON.stringify(p1.text));

/* PDF – FlateDecode tömörített + TJ tömb */
const pdf2 = path.join(tmp, 'tomoritett.pdf');
fs.writeFileSync(pdf2, makePdf('BT /F1 11 Tf 72 700 Td [(Hello) -260 (world)] TJ 0 -14 Td [(Tree) -300 (AI)] TJ ET', { compress: true }));
const p2 = docparse.extractText(pdf2);
assert.ok(/Hello world/.test(p2.text), 'TJ tömb szóközzel: ' + p2.text);
assert.ok(/Tree AI/.test(p2.text));
console.log('OK PDF kinyerés (FlateDecode + TJ):', JSON.stringify(p2.text));

/* PDF – hex string + ToUnicode CMap (2 bájtos kódok) */
const cmapStream = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n2 beginbfchar <0001> <0041> <0002> <00E9> endbfchar\n1 beginbfrange <0010> <0012> <0061> endbfrange\nendcmap end end';
const pdf3 = path.join(tmp, 'cmap.pdf');
{
  const content = 'BT /F1 12 Tf 72 720 Td <00010002001000110012> Tj ET';
  const c = zlib.deflateSync(Buffer.from(content, 'latin1'));
  const m = zlib.deflateSync(Buffer.from(cmapStream, 'latin1'));
  const parts = [
    Buffer.from('%PDF-1.4\n', 'latin1'),
    Buffer.from(`1 0 obj\n<< /Length ${m.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), m, Buffer.from('\nendstream\nendobj\n', 'latin1'),
    Buffer.from(`2 0 obj\n<< /Length ${c.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), c, Buffer.from('\nendstream\nendobj\ntrailer\n<< >>\n%%EOF\n', 'latin1')
  ];
  fs.writeFileSync(pdf3, Buffer.concat(parts));
}
const p3 = docparse.extractText(pdf3);
assert.ok(p3.text.includes('Aéabc'), 'ToUnicode leképezés (bfchar + bfrange): ' + JSON.stringify(p3.text));
console.log('OK PDF kinyerés (ToUnicode CMap):', JSON.stringify(p3.text));

/* PDF – üres / képes: érthető hiba */
const pdfEmpty = path.join(tmp, 'ures.pdf');
fs.writeFileSync(pdfEmpty, makePdf('BT /F1 12 Tf 10 10 Td ET'));
assert.throws(() => docparse.extractText(pdfEmpty), /nem sikerült szöveget kinyerni/);
const notZip = path.join(tmp, 'hibas.docx');
fs.writeFileSync(notZip, 'ez nem zip');
assert.throws(() => docparse.extractText(notZip), /nem érvényes ZIP/);
console.log('OK hibás/üres fájlok érthető hibaüzenete');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('MINDEN DOKUMENTUM-KINYERÉS TESZT ZÖLD');
process.exit(0);
