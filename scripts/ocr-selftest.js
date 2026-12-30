'use strict';
/* Helyi OCR önteszt: generált szöveges PNG és minimál PDF kiolvasása tesseract.js-szel (hálózat nélkül). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-ocr-test-'));
process.env.TREEAI_OCR_CACHE = path.join(tmp, 'lang');
const ocr = require('../src/main/ocr');
const tools = require('../src/main/tools');

function makePng(file) {
  const { createCanvas } = require('@napi-rs/canvas');
  const c = createCanvas(1000, 260);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1000, 260);
  ctx.fillStyle = '#000000';
  ctx.font = '52px DejaVu Sans, sans-serif';
  ctx.fillText('Invoice number 4711 ready', 30, 100);
  ctx.fillText('Local OCR works fine', 30, 190);
  fs.writeFileSync(file, c.toBuffer('image/png'));
}

function makePdf(file, text) {
  const content = `BT /F1 28 Tf 50 750 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, pdf);
}

(async () => {
  // Segédfüggvények
  assert.deepStrictEqual(ocr.normalizeLangs('hun+eng'), ['hun', 'eng']);
  assert.deepStrictEqual(ocr.normalizeLangs('ENG, hun'), ['eng', 'hun']);
  assert.deepStrictEqual(ocr.normalizeLangs('en, hu'), ['eng']);
  assert.deepStrictEqual(ocr.normalizeLangs(''), ['eng']);
  assert.deepStrictEqual(ocr.normalizeLangs('hun+hun+xxx'), ['hun']);
  assert.strictEqual(ocr.cleanText('  sok szó \n\n\n újsor '), 'sok szó\n\n újsor');
  assert.ok(ocr.isImage('/x/kep.PNG')); assert.ok(ocr.isImage('/x/a.jpg')); assert.ok(!ocr.isImage('/x/a.pdf'));
  assert.ok(ocr.isPdf('/x/a.PDF')); assert.ok(!ocr.isPdf('/x/a.png'));
  assert.ok(ocr.LANGS.some((l) => l.id === 'hun') && ocr.LANGS.some((l) => l.id === 'eng'), 'magyar és angol nyelv a listában');

  // PNG
  const png = path.join(tmp, 'sample.png');
  makePng(png);
  let progressSeen = false;
  const img = await ocr.recognizeImage(png, { lang: 'eng', onProgress: (p) => { if (p && typeof p.progress === 'number') progressSeen = true; } });
  assert.ok(/invoice/i.test(img.text), `PNG OCR tartalmazza az "Invoice" szót: ${img.text}`);
  assert.ok(/4711/.test(img.text), `PNG OCR tartalmazza a számot: ${img.text}`);
  assert.ok(/ready/i.test(img.text), `PNG OCR tartalmazza a "ready" szót: ${img.text}`);
  assert.strictEqual(img.pages, 1);
  assert.ok(img.confidence > 50, `PNG OCR bizonyosság > 50 (${img.confidence})`);
  assert.strictEqual(img.lang, 'eng');

  // PDF (vektoros, egy oldalas – a szkennelt PDF is ugyanígy oldalankénti képként megy át az OCR-en)
  const pdf = path.join(tmp, 'sample.pdf');
  makePdf(pdf, 'Scanned page says hello from TreeAI');
  const p = await ocr.recognizePdf(pdf, { lang: 'eng', maxPages: 3 });
  assert.ok(/scanned/i.test(p.text) && /hello/i.test(p.text), `PDF OCR szöveg: ${p.text}`);
  assert.strictEqual(p.pages, 1);
  assert.ok(p.confidence > 50, `PDF OCR bizonyosság > 50 (${p.confidence})`);

  // Fájl szerinti belépési pont + méretkorlát
  const viaFile = await ocr.recognizeFile(png, { lang: 'eng' });
  assert.ok(/4711/.test(viaFile.text));
  await assert.rejects(() => ocr.recognizeFile(path.join(tmp, 'nincs.png')), /nincs ilyen fájl/i);

  // Eszköz: ocr_file a fájlos képességhez tartozik, a leírása magyar
  const tool = tools.ALL_TOOLS.find((t) => t.function.name === 'ocr_file');
  assert.ok(tool, 'ocr_file eszköz létezik');
  assert.ok(/OCR/.test(tool.function.description));
  const byte = { kind: 'byte', capabilities: { files: true, memory: true, notes: true, web: true, knowledge: true, browser: true, shell: true, secrets: true, collaboration: true, screen: true } };
  const bit = { kind: 'bit', capabilities: { files: false, memory: true, notes: false, web: true, knowledge: true, browser: false, shell: false, secrets: false, collaboration: false, screen: true } };
  assert.ok(tools.getToolsForAgent(byte).some((t) => t.function.name === 'ocr_file'), 'Byte kap ocr_file-t');
  assert.ok(!tools.getToolsForAgent(bit).some((t) => t.function.name === 'ocr_file'), 'Bit (fájlok nélkül) nem kap ocr_file-t');

  console.log(`OK OCR önteszt – PNG: ${JSON.stringify(img.text)} (${Math.round(img.confidence)}%), PDF: ${JSON.stringify(p.text)} (${p.pages} oldal, ${Math.round(p.confidence)}%)`);
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.error('HIBA OCR önteszt:', e); process.exit(1); });
