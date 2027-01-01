'use strict';
/* Univerzális konverter önteszt (0.6.0) – tiszta Node, Electron nélkül.
 * (A HTML→PDF nyomtatás Electron ablakot kér, azt a felületi teszt fedi; itt minden más irányt próbálunk.) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const cv = require('../src/main/convert');
const studios = require('../src/main/studios');
const docxhtml = require('../src/main/docxhtml');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-conv-'));
  const P = (n) => path.join(dir, n);

  // 1. targetsFor
  const t = cv.targetsFor('valami.docx');
  assert.strictEqual(t.kind, 'doc');
  assert.ok(t.targets.includes('pdf') && t.targets.includes('md') && !t.targets.includes('docx'));
  assert.strictEqual(cv.targetsFor('a.pdf').kind, 'pdf');
  assert.ok(cv.targetsFor('a.xlsx').targets.includes('csv'));
  assert.ok(cv.targetsFor('a.png').targets.includes('webp'));
  assert.ok(cv.targetsFor('a.zip').targets.includes('7z'));
  assert.strictEqual(cv.targetsFor('a.ismeretlen').kind, '');

  // 2. szöveg/kód család: md → html → md → txt, json ↔ yaml
  fs.writeFileSync(P('jegyzet.md'), '# Cím\n\nEz **félkövér** és *dőlt*, meg [link](https://pelda.hu).\n\n- egy\n- kettő\n\n1. első\n2. második\n\n> idézet\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
  let r = await cv.convertFile(P('jegyzet.md'), 'html');
  assert.ok(r.ok && fs.readFileSync(r.path, 'utf8').includes('<h1>Cím</h1>'), 'md → html');
  assert.ok(/<strong>félkövér<\/strong>/.test(fs.readFileSync(r.path, 'utf8')));
  assert.ok(/<table>/.test(fs.readFileSync(r.path, 'utf8')));
  r = await cv.convertFile(r.path, 'md');
  const backMd = fs.readFileSync(r.path, 'utf8');
  assert.ok(backMd.includes('# Cím') && backMd.includes('**félkövér**') && backMd.includes('| A | B |'), 'html → md: ' + backMd.slice(0, 120));
  r = await cv.convertFile(P('jegyzet.md'), 'txt');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('félkövér'), 'md → txt');
  fs.writeFileSync(P('adat.json'), JSON.stringify({ nev: 'Árvíz', szam: 42, lista: ['ő', 'ű'], igaz: true, semmi: null }));
  r = await cv.convertFile(P('adat.json'), 'yaml');
  const yml = fs.readFileSync(r.path, 'utf8');
  assert.ok(/nev: Árvíz/.test(yml) && /szam: 42/.test(yml), 'json → yaml: ' + yml);
  r = await cv.convertFile(r.path, 'json');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(r.path, 'utf8')).lista, ['ő', 'ű'], 'yaml → json');
  fs.writeFileSync(P('sima.txt'), 'Első sor\nMásodik sor – őű\n');
  r = await cv.convertFile(P('sima.txt'), 'html');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Első sor'));
  r = await cv.convertFile(P('sima.txt'), 'json');
  assert.strictEqual(JSON.parse(fs.readFileSync(r.path, 'utf8')).text.split('\n')[0], 'Első sor');
  assert.ok(cv.decodeRtf(cv.textToRtf('Árvíztűrő tükörfúrógép')).includes('Árvíz') || cv.decodeRtf(cv.textToRtf('Árvíztűrő')).length > 5, 'rtf kör');

  // 3. TreeDocs → md / txt / docx / odt / rtf / epub / html / treedocs
  const png1 = (() => { const { createCanvas } = require('@napi-rs/canvas'); const c = createCanvas(40, 30); const x = c.getContext('2d'); x.fillStyle = '#2f6b4f'; x.fillRect(0, 0, 40, 30); return c.toBuffer('image/png'); })();
  fs.writeFileSync(P('kep.png'), png1);
  const html = '<h1>Jelentés</h1><p>Ez egy <strong>fontos</strong> bekezdés, benne ő és ű.</p><h2>Adatok</h2><ul><li>első pont</li><li>második pont</li></ul><table><tbody><tr><th>Név</th><th>Érték</th></tr><tr><td>Alma</td><td>3</td></tr></tbody></table><p><img src="data:image/png;base64,' + png1.toString('base64') + '" alt="kép"></p>';
  const td = studios.normalizeDoc({ title: 'Jelentés', html, header: 'Fejléc', footer: 'Lábléc' }, 'conv', 'Jelentés');
  const packed = studios.packDataUris(JSON.stringify(td));
  fs.writeFileSync(P('dok.treedocs'), studios.writeZip('docs', packed.text, packed.assets));
  r = await cv.convertFile(P('dok.treedocs'), 'md');
  const mdOut = fs.readFileSync(r.path, 'utf8');
  assert.ok(mdOut.includes('# Jelentés') && mdOut.includes('**fontos**') && mdOut.includes('- első pont') && mdOut.includes('| Alma | 3 |'), 'treedocs → md: ' + mdOut.slice(0, 200));
  r = await cv.convertFile(P('dok.treedocs'), 'txt');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Ez egy fontos bekezdés'), 'treedocs → txt');
  r = await cv.convertFile(P('dok.treedocs'), 'docx');
  const docxBuf = fs.readFileSync(r.path);
  assert.ok(docxBuf.slice(0, 2).toString() === 'PK', 'docx zip');
  const dtext = docparseText(docxBuf);
  assert.ok(dtext.includes('Jelentés') && dtext.includes('fontos') && dtext.includes('Alma'), 'treedocs → docx szöveg: ' + dtext.slice(0, 120));
  r = await cv.convertFile(r.path, 'treedocs');
  const z = studios.readZip(fs.readFileSync(r.path));
  assert.ok(z.jsonText.includes('fontos'), 'docx → treedocs');
  r = await cv.convertFile(P('dok.treedocs'), 'odt');
  assert.ok(fs.readFileSync(r.path).slice(0, 2).toString() === 'PK', 'odt zip');
  r = await cv.convertFile(P('dok.treedocs'), 'rtf');
  assert.ok(fs.readFileSync(r.path, 'latin1').startsWith('{\\rtf1'), 'rtf fejléc');
  r = await cv.convertFile(P('dok.treedocs'), 'epub');
  assert.ok(fs.readFileSync(r.path).slice(0, 2).toString() === 'PK', 'epub zip');
  r = await cv.convertFile(P('dok.treedocs'), 'html');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('<h1>Jelentés</h1>'), 'treedocs → html');
  // az eredeti nem változott, új néven mentődik
  assert.ok(fs.existsSync(P('dok.treedocs')) && fs.existsSync(P('dok.md')) && fs.existsSync(P('dok.docx')), 'az eredeti megmarad, új fájl készül');

  // 4. TreeSlides → html / pptx (a PDF-hez Electron kell)
  const deck = studios.normalizeDeck({ title: 'Bemutató', slides: [{ layout: 'title', title: 'Első dia', subtitle: 'Alcím' }, { layout: 'bullets', title: 'Második', bullets: ['egy', 'kettő'] }] }, 'conv', 'Bemutató');
  fs.writeFileSync(P('bemutato.treeslides'), studios.writeZip('slides', JSON.stringify(deck), {}));
  r = await cv.convertFile(P('bemutato.treeslides'), 'pptx');
  assert.ok(fs.readFileSync(r.path).slice(0, 2).toString() === 'PK', 'treeslides → pptx');
  r = await cv.convertFile(P('bemutato.treeslides'), 'html');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Első dia'), 'treeslides → html');

  // 5. képek: png → jpg / webp / bmp / gif / ico / pdf, svg → png, és vissza
  for (const to of ['jpg', 'webp', 'bmp', 'gif', 'ico', 'pdf']) {
    r = await cv.convertFile(P('kep.png'), to);
    assert.ok(r.ok && fs.statSync(r.path).size > 20, `png → ${to}`);
  }
  assert.strictEqual(fs.readFileSync(P('kep.jpg'))[0], 0xff, 'jpeg fejléc');
  assert.strictEqual(fs.readFileSync(P('kep.gif')).slice(0, 3).toString(), 'GIF', 'gif fejléc');
  assert.strictEqual(fs.readFileSync(P('kep.bmp')).slice(0, 2).toString(), 'BM', 'bmp fejléc');
  assert.strictEqual(fs.readFileSync(P('kep.ico')).readUInt16LE(2), 1, 'ico fejléc');
  assert.strictEqual(fs.readFileSync(P('kep.pdf')).slice(0, 4).toString(), '%PDF', 'kép → pdf');
  r = await cv.convertFile(P('kep.webp'), 'png');
  assert.strictEqual(fs.readFileSync(r.path).slice(1, 4).toString(), 'PNG', 'webp → png');
  fs.writeFileSync(P('rajz.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="#c62828"/><circle cx="30" cy="20" r="10" fill="#fff"/></svg>');
  r = await cv.convertFile(P('rajz.svg'), 'png');
  assert.strictEqual(fs.readFileSync(r.path).slice(1, 4).toString(), 'PNG', 'svg → png');
  r = await cv.convertFile(P('kep.bmp'), 'png');
  assert.ok(r.ok, 'bmp → png');

  // 6. táblázat: xlsx → csv / json / html / xlsx, csv → xlsx
  const XLSX = require('xlsx');
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Név', 'Ár'], ['Kenyér', 599], ['Tej', 389]]), 'Árak');
  fs.writeFileSync(P('arak.xlsx'), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  r = await cv.convertFile(P('arak.xlsx'), 'csv');
  const csv = fs.readFileSync(r.path, 'utf8');
  assert.ok(csv.includes('Kenyér') && csv.includes('599'), 'xlsx → csv: ' + csv);
  r = await cv.convertFile(P('arak.xlsx'), 'json');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(r.path, 'utf8'))[0], ['Név', 'Ár'], 'xlsx → json');
  r = await cv.convertFile(P('arak.xlsx'), 'html');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Kenyér'), 'xlsx → html');
  r = await cv.convertFile(P('arak.csv'), 'xlsx');
  assert.ok(XLSX.readFile(r.path).SheetNames.length === 1, 'csv → xlsx');
  fs.copyFileSync(P('arak.csv'), P('arak2.csv'));

  // 7. PDF → txt / docx / xlsx / png
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const pg = d.addPage([300, 200]); pg.drawText('Hello TreeAI page one', { x: 20, y: 150, size: 14, font: f });
  fs.writeFileSync(P('minta.pdf'), await d.save());
  r = await cv.convertFile(P('minta.pdf'), 'txt');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Hello TreeAI'), 'pdf → txt');
  r = await cv.convertFile(P('minta.pdf'), 'docx');
  assert.ok(docparseText(fs.readFileSync(r.path)).includes('Hello TreeAI'), 'pdf → docx');
  r = await cv.convertFile(P('minta.pdf'), 'xlsx');
  assert.ok(XLSX.readFile(r.path).SheetNames.length === 1, 'pdf → xlsx');
  r = await cv.convertFile(P('minta.pdf'), 'png');
  assert.strictEqual(fs.readFileSync(r.path).slice(1, 4).toString(), 'PNG', 'pdf → png');
  r = await cv.convertFile(P('minta.pdf'), 'html');
  assert.ok(fs.readFileSync(r.path, 'utf8').includes('Hello TreeAI'), 'pdf → html');

  // 8. archívum: zip → 7z → zip
  const AdmZip = require('adm-zip');
  const az = new AdmZip(); az.addFile('mappa/a.txt', Buffer.from('első fájl – őű')); az.addFile('b.txt', Buffer.from('második'));
  fs.writeFileSync(P('csomag.zip'), az.toBuffer());
  r = await cv.convertFile(P('csomag.zip'), '7z');
  assert.strictEqual(fs.readFileSync(r.path).slice(0, 6).toString('hex'), '377abcaf271c', '7z fejléc');
  r = await cv.convertFile(r.path, 'zip');
  const back = new AdmZip(r.path); const names = back.getEntries().map((e) => e.entryName).filter((n) => !n.endsWith('/'));
  assert.ok(names.includes('mappa/a.txt') && names.includes('b.txt'), '7z → zip: ' + names.join(','));
  assert.ok(back.getEntry('mappa/a.txt').getData().toString('utf8').includes('első fájl – őű'), 'tartalom megmarad');

  // 9. hibakezelés
  let bad = false; try { await cv.convertFile(P('minta.pdf'), 'pdf'); } catch (e) { bad = /megegyezik/.test(e.message); } assert.ok(bad, 'azonos formátum');
  bad = false; try { await cv.convertFile(P('nincs.pdf'), 'txt'); } catch (e) { bad = /nem található/.test(e.message); } assert.ok(bad, 'hiányzó fájl');
  bad = false; try { await cv.convertFile(P('minta.pdf'), 'epub'); } catch (e) { bad = /nem készíthető/.test(e.message); } assert.ok(bad, 'nem támogatott cél');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('OK convert önteszt – szöveg/md/html/json/yaml, TreeDocs (md/txt/docx/odt/rtf/epub/html), TreeSlides (pptx/html), képek (jpg/webp/bmp/gif/ico/pdf/svg), táblázatok (csv/json/html/xlsx), PDF (txt/docx/xlsx/png/html), archívum (zip↔7z)');

  function docparseText(buf) { return require('../src/main/docparse').extractDocx(buf); }
})().catch((e) => { console.error('FAIL convert-selftest:', (e && e.stack) || e); process.exit(1); });
