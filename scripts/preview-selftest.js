'use strict';
/* Előnézet-önteszt (0.3.9) – tiszta Node, Electron nélkül.
 * Lefedi: previewFile (HTML/MD/SVG/JSON/CSV/kép/szöveg), a helyi statikus kiszolgáló
 * HTTP-válaszait (200 + content-type), a Markdown-renderert (kóddoboz, táblázat, lista),
 * az élő előnézetet (previewLive), a projekt-előnézetet és a React build hiányzó node_modules
 * esetét, a .jsx oldalt (Babel + React CDN), az útvonal-védelemet és a kiszolgáló lezárását. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-preview-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
config.initPaths(path.join(tmp, 'userData'));
const pv = require('../src/main/preview');

function get(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(new Error('időtúllépés')); });
  });
}
function rawGet(port, rawPath) {
  // Nyers kérés (path traversal teszt): az URL normalizálása nélkül küldjük az utat.
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(new Error('időtúllépés')); });
    req.end();
  });
}

(async () => {
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Helló előnézet</h1><script src="app.js"></script></body></html>');
  fs.writeFileSync(path.join(proj, 'style.css'), 'h1 { color: rgb(12, 34, 56); }');
  fs.writeFileSync(path.join(proj, 'app.js'), 'document.title = "Előnézet működik";');
  fs.writeFileSync(path.join(proj, 'jegyzet.md'), '# Cím\n\nBekezdés **félkövérrel** és `inline kóddal`.\n\n```js\nconst a = 1;\nconsole.log(a);\n```\n\n| Név | Érték |\n| --- | --- |\n| Alfa | 1 |\n| Béta | 2 |\n\n- első\n- második\n  - fészkelt\n\n1. egy\n2. kettő\n\n> Idézet\n\n---\n\n[Link](https://example.com)\n');
  fs.writeFileSync(path.join(proj, 'adat.json'), JSON.stringify({ nev: 'TreeAI', szamok: [1, 2, 3], resz: { ok: true } }));
  fs.writeFileSync(path.join(proj, 'tabla.csv'), 'nev;ar;db\nAlma;120;3\nKörte;90;5\n');
  fs.writeFileSync(path.join(proj, 'kep.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="15" fill="teal"/></svg>');
  fs.writeFileSync(path.join(proj, 'szoveg.txt'), 'Egyszerű szöveges fájl.');
  fs.writeFileSync(path.join(proj, 'App.jsx'), 'function App() {\n  return <h1>React előnézet</h1>;\n}\nwindow.__app = App;\n');
  fs.writeFileSync(path.join(proj, 'salad.txt'), 'TITKOS-TARTALOM');
  fs.writeFileSync(path.join(tmp, 'kivuli-titok.txt'), 'KIVULI-TITOK');
  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(proj, 'pixel.png'), png);
  fs.writeFileSync(path.join(proj, 'dokumentum.bin'), Buffer.from([0, 1, 2, 3, 255]));

  // 1) Fájltípus-felismerés
  assert.strictEqual(pv.kindOfName('index.html'), 'html');
  assert.strictEqual(pv.kindOfName('jegyzet.md'), 'markdown');
  assert.strictEqual(pv.kindOfName('kep.svg'), 'svg');
  assert.strictEqual(pv.kindOfName('adat.json'), 'json');
  assert.strictEqual(pv.kindOfName('tabla.csv'), 'csv');
  assert.strictEqual(pv.kindOfName('pixel.png'), 'image');
  assert.strictEqual(pv.kindOfName('App.jsx'), 'jsx');
  assert.strictEqual(pv.kindOfName('dokumentum.bin'), null, 'ismeretlen típus → nincs előnézet');
  for (const k of ['html', 'markdown', 'svg', 'json', 'csv', 'image', 'pdf', 'text', 'audio', 'video', 'jsx']) assert.ok(pv.previewableKinds().includes(k), 'előnézhető típus: ' + k);
  console.log('OK típusfelismerés és előnézhető típusok');

  // 2) HTML előnézet + relatív fájlok (css, js) a helyi kiszolgálóról
  let r = await pv.previewFile(path.join(proj, 'index.html'));
  assert.ok(r.ok && r.kind === 'html', 'HTML előnézet');
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\//.test(r.url), 'helyi 127.0.0.1 URL: ' + r.url);
  let h = await get(r.url);
  assert.strictEqual(h.status, 200);
  assert.ok(h.type.includes('text/html'), 'content-type html: ' + h.type);
  assert.ok(h.body.includes('Helló előnézet'));
  const base = r.url.replace(/\/[^/]*$/, '');
  const css = await get(`${base}/style.css`);
  assert.strictEqual(css.status, 200);
  assert.ok(css.type.includes('text/css') && css.body.includes('rgb(12, 34, 56)'), 'a relatív CSS betölthető');
  const js = await get(`${base}/app.js`);
  assert.ok(js.status === 200 && js.body.includes('Előnézet működik'), 'a relatív JS betölthető');
  console.log('OK HTML előnézet és relatív fájlok (css, js)');

  // 3) Markdown előnézet: kóddoboz nyelvcímkével, táblázat, listák, idézet, link
  r = await pv.previewFile(path.join(proj, 'jegyzet.md'));
  assert.ok(r.ok && r.kind === 'markdown', 'Markdown előnézet');
  assert.ok(r.url.includes('/__v/'), 'virtuális oldal URL: ' + r.url);
  h = await get(r.url);
  assert.strictEqual(h.status, 200);
  assert.ok(h.type.includes('text/html'));
  assert.ok(/md-code/.test(h.body), 'kóddoboz osztály');
  assert.ok(h.body.includes('const a = 1;'), 'kód tartalma');
  assert.ok(/md-code-lang|lang/.test(h.body) && h.body.includes('js'), 'nyelvcímke a kóddobozon');
  assert.ok(/<table/.test(h.body) && h.body.includes('Alfa') && h.body.includes('Béta'), 'Markdown táblázat');
  assert.ok(/<ul/.test(h.body) && /<ol/.test(h.body), 'fészkelt és számozott lista');
  assert.ok(/<blockquote/.test(h.body), 'idézet');
  assert.ok(/<hr/.test(h.body), 'elválasztó');
  assert.ok(/<strong>félkövérrel<\/strong>/.test(h.body), 'félkövér');
  assert.ok(/<code>inline kóddal<\/code>/.test(h.body), 'inline kód');
  assert.ok(/<a [^>]*href="https:\/\/example\.com"/.test(h.body), 'link');
  const mdDirect = pv.renderMarkdown('# Cím\n\n```python\nprint(1)\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n');
  assert.ok(mdDirect.includes('md-code') && mdDirect.includes('python') && mdDirect.includes('<table'), 'renderMarkdown közvetlenül is');
  console.log('OK Markdown előnézet (kóddoboz, táblázat, listák, idézet, link)');

  // 4) JSON formázva
  r = await pv.previewFile(path.join(proj, 'adat.json'));
  assert.ok(r.ok && r.kind === 'json');
  h = await get(r.url);
  assert.ok(h.status === 200 && h.type.includes('text/html'));
  assert.ok(h.body.includes('TreeAI') && h.body.includes('szamok'), 'JSON tartalom');
  assert.ok(/json-|pre/.test(h.body) && /&quot;nev&quot;|"nev"/.test(h.body), 'JSON formázott megjelenítés');
  const badJson = await pv.previewLive({ name: 'hibas.json', content: '{ ez nem json' });
  assert.ok(badJson.ok, 'hibás JSON is megjeleníthető hibaüzenettel');
  const bj = await get(badJson.url);
  assert.ok(/hiba|Hiba|nem érvényes|invalid/i.test(bj.body), 'hibás JSON jelzése');
  console.log('OK JSON előnézet (formázva, hibás JSON jelzéssel)');

  // 5) CSV táblázat (pontosvesszős)
  r = await pv.previewFile(path.join(proj, 'tabla.csv'));
  assert.ok(r.ok && r.kind === 'csv');
  h = await get(r.url);
  assert.ok(h.status === 200 && h.type.includes('text/html'));
  assert.ok(/<table/.test(h.body) && h.body.includes('Alma') && h.body.includes('Körte') && h.body.includes('120'), 'CSV táblázat sorai');
  assert.ok(/<th[^>]*>nev<\/th>|<th[^>]*>nev</.test(h.body), 'CSV fejléc');
  console.log('OK CSV táblázat előnézet');

  // 6) SVG, kép, szöveg
  r = await pv.previewFile(path.join(proj, 'kep.svg'));
  assert.ok(r.ok && r.kind === 'svg');
  h = await get(r.url);
  assert.ok(h.status === 200 && /image\/svg\+xml/.test(h.type) && h.body.includes('<svg'), 'SVG közvetlenül');
  r = await pv.previewFile(path.join(proj, 'pixel.png'));
  assert.ok(r.ok && r.kind === 'image');
  const pngRes = await new Promise((resolve, reject) => {
    const u = new URL(r.url);
    http.get({ host: u.hostname, port: u.port, path: u.pathname }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], buf: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  assert.ok(pngRes.status === 200 && /image\/png/.test(pngRes.type) && pngRes.buf.equals(png), 'PNG bájtazonos kiszolgálása');
  r = await pv.previewFile(path.join(proj, 'szoveg.txt'));
  assert.ok(r.ok && r.kind === 'text');
  h = await get(r.url);
  assert.ok(h.status === 200 && h.body.includes('Egyszerű szöveges fájl'), 'szöveges fájl');
  r = await pv.previewFile(path.join(proj, 'dokumentum.bin'));
  assert.ok(!r.ok && r.error, 'ismeretlen típusnál egyértelmű hibaüzenet');
  console.log('OK SVG, kép, szöveg és az ismeretlen típus üzenete');

  // 7) Útvonal-védelem: a projekt mappáján kívüli fájl nem érhető el
  const port = Number(new URL(base).port);
  const traversal = await rawGet(port, '/..%2fkivuli-titok.txt');
  const traversal2 = await rawGet(port, '/../kivuli-titok.txt');
  const traversal3 = await rawGet(port, '/..%5ckivuli-titok.txt');
  for (const [label, tr] of [['kódolt', traversal], ['nyers', traversal2], ['backslash', traversal3]]) {
    assert.ok([400, 403, 404].includes(tr.status), `path traversal (${label}) tiltva: ${tr.status}`);
    assert.ok(!String(tr.body || '').includes('KIVULI-TITOK'), `path traversal (${label}) nem szivárogtat`);
  }
  const missing = await get(`${base}/nincs-ilyen.txt`);
  assert.strictEqual(missing.status, 404);
  console.log('OK útvonal-védelem és 404');

  // 8) Élő előnézet: HTML (base href), Markdown, SVG, JSON, CSV, JSX; ismeretlen típus hiba
  let live = await pv.previewLive({ name: 'index.html', content: '<h1>Élő</h1><p>mentés nélkül</p>', dir: proj });
  assert.ok(live.ok && live.kind === 'html', 'élő HTML előnézet');
  h = await get(live.url);
  assert.ok(h.status === 200 && h.body.includes('Élő') && h.body.includes('<base href="/">'), 'élő HTML base href');
  live = await pv.previewLive({ name: 'jegyzet.md', content: '# Élő cím\n\n- elem', dir: proj });
  assert.ok(live.ok && live.kind === 'markdown');
  h = await get(live.url);
  assert.ok(h.status === 200 && h.body.includes('Élő cím') && /<li>elem<\/li>/.test(h.body), 'élő Markdown');
  live = await pv.previewLive({ name: 'kep.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>' });
  assert.ok(live.ok && live.kind === 'svg');
  h = await get(live.url);
  assert.ok(h.status === 200 && h.body.includes('<rect'), 'élő SVG');
  live = await pv.previewLive({ name: 'adat.json', content: '{"a":1}' });
  assert.ok(live.ok && live.kind === 'json');
  live = await pv.previewLive({ name: 'tabla.csv', content: 'a,b\n1,2\n' });
  assert.ok(live.ok && live.kind === 'csv');
  live = await pv.previewLive({ name: 'nem-ismert.bin', content: 'x' });
  assert.ok(!live.ok && live.error, 'élő előnézet ismeretlen típusra hibát ad');
  // Az élő változatok külön virtuális URL-t kapnak (nem keverednek a korábbi tartalommal).
  const live2 = await pv.previewLive({ name: 'index.html', content: '<h1>Második változat</h1>', dir: proj });
  assert.notStrictEqual(live2.url, (await pv.previewLive({ name: 'index.html', content: '<h1>Harmadik</h1>', dir: proj })).url, 'minden élő tartalom új URL');
  console.log('OK élő előnézet (HTML, Markdown, SVG, JSON, CSV)');

  // 9) JSX/TSX oldal: Babel standalone + React CDN
  r = await pv.previewFile(path.join(proj, 'App.jsx'));
  assert.ok(r.ok && r.kind === 'jsx', 'JSX előnézet');
  h = await get(r.url);
  assert.strictEqual(h.status, 200);
  assert.ok(/babel/i.test(h.body) && /@babel\/standalone/.test(h.body), 'Babel standalone CDN');
  assert.ok(/react(\.production)?(\.min)?\.js|react-dom/.test(h.body), 'React CDN');
  assert.ok(h.body.includes('React előnézet'), 'a JSX forrás be van ágyazva');
  assert.ok(/type="text\/babel"/.test(h.body), 'Babel script blokk');
  console.log('OK JSX előnézet (Babel + React CDN)');

  // 10) Projekt-előnézet: statikus index.html relatív fájlokkal
  r = await pv.previewProject(proj);
  assert.ok(r.ok && r.kind === 'project', 'statikus projekt előnézet');
  assert.ok(/\/index\.html$/.test(r.url), 'a projekt index.html-je nyílik: ' + r.url);
  h = await get(r.url);
  assert.ok(h.status === 200 && h.body.includes('Helló előnézet'));
  const subRes = await pv.previewProject(path.join(proj, 'sub'));
  assert.ok(subRes.ok && subRes.url, 'alkönyvtárból is a projekt gyökere (index.html) nyílik');
  assert.strictEqual(subRes.url, r.url, 'ugyanaz a projekt gyökér');
  // Mappa, amiben nincs index.html és package.json: egyértelmű hiba
  const ures = path.join(tmp, 'ures');
  fs.mkdirSync(ures, { recursive: true });
  const emptyRes = await pv.previewProject(ures);
  assert.ok(!emptyRes.ok && emptyRes.error, 'üres mappára egyértelmű üzenet');
  // Egyetlen html fájl a mappában
  const egy = path.join(tmp, 'egy');
  fs.mkdirSync(egy, { recursive: true });
  fs.writeFileSync(path.join(egy, 'oldal.html'), '<h1>Egy oldal</h1>');
  const egyRes = await pv.previewProject(egy);
  assert.ok(egyRes.ok && /oldal\.html$/.test(egyRes.url), 'egyetlen HTML fájl a mappában');
  console.log('OK projekt-előnézet (statikus, mappa, egyetlen HTML, üres mappa)');

  // 11) React projekt: package.json + react + build script, node_modules nélkül → érthető üzenet
  const rea = path.join(tmp, 'react-app');
  fs.mkdirSync(rea, { recursive: true });
  fs.writeFileSync(path.join(rea, 'package.json'), JSON.stringify({ name: 'bemuto', private: true, dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' }, scripts: { build: 'vite build' } }));
  fs.writeFileSync(path.join(rea, 'index.html'), '<div id="root"></div>');
  const reaRes = await pv.previewProject(rea);
  assert.ok(!reaRes.ok && reaRes.needsInstall, 'node_modules nélkül needsInstall');
  assert.ok(/npm install/i.test(reaRes.error), 'az üzenet az npm install-t javasolja: ' + reaRes.error);
  // React függőség build script nélkül, index.html-lel → a mappa index.html-je nyílik, jelzéssel
  fs.writeFileSync(path.join(rea, 'package.json'), JSON.stringify({ name: 'bemuto', dependencies: { react: '^18.2.0' } }));
  const reaRes2 = await pv.previewProject(rea);
  assert.ok(reaRes2.ok && reaRes2.kind === 'project' && reaRes2.note, 'build script nélkül az index.html nyílik, jelzéssel');
  // React függőség build script és index.html nélkül → hiba
  fs.writeFileSync(path.join(rea, 'package.json'), JSON.stringify({ name: 'bemuto', dependencies: { react: '^18.2.0' } }));
  fs.rmSync(path.join(rea, 'index.html'));
  const reaRes3 = await pv.previewProject(rea);
  assert.ok(!reaRes3.ok && /build/i.test(reaRes3.error), 'build script nélkül, index.html nélkül: érthető hiba');
  console.log('OK React projekt felismerés (node_modules nélkül: npm install üzenet)');

  // 12) Ismeretlen fájltípus és nem létező fájl
  r = await pv.previewFile(path.join(proj, 'nincs.txt'));
  assert.ok(!r.ok && /nem található/i.test(r.error));
  console.log('OK nem létező fájl üzenete');

  // 13) A kiszolgáló lezárása
  assert.ok(pv._servers().size >= 1, 'volt élő kiszolgáló');
  pv.closeAll();
  assert.strictEqual(pv._servers().size, 0, 'closeAll lezárja a kiszolgálókat');
  console.log('OK kiszolgáló lezárása');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Előnézet önteszt: minden teszt sikeres.');
  process.exit(0);
})().catch((e) => { console.error('Előnézet önteszt HIBA:', e); process.exit(1); });
