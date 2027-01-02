'use strict';
/* Web önteszt: oldalolvasás helyi HTTP szerverrel, keresés SearXNG mockkal és élő beépített kereséssel. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-web-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const web = require('../src/main/web');

function listen(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();

  const site = await listen((req, res) => {
    if (req.url === '/cikk') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Teszt cikk &amp; címe</title><style>.x{color:red}</style><script>window.secret = "NE_LATSSZIK";</script></head>
        <body><nav>Menü pontok</nav><article><h1>Főcím</h1><p>Ez az oldal szövege, magyar ékezetekkel: árvíztűrő tükörfúrógép.</p><p>Második bekezdés a &lt;TreeAI&gt; olvasójához.</p></article><script>console.log("rejtett")</script></body></html>`);
    } else if (req.url === '/sima.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Egyszerű szöveges válasz.\nMásodik sor.');
    } else if (req.url === '/nagy') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><head><title>Hosszú</title></head><body><p>${'szöveg '.repeat(4000)}</p></body></html>`);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>Nincs ilyen oldal</h1>');
    }
  });
  const searx = await listen((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/search' && u.searchParams.get('format') === 'json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { title: 'Első találat', url: 'https://pelda.hu/egy', content: 'Az első találat leírása.' },
        { title: 'Második találat', url: 'https://pelda.hu/kettő', content: 'A második találat leírása.' }
      ] }));
    } else { res.writeHead(400); res.end('{}'); }
  });

  // 1) HTML oldal olvasása: cím, szöveg, script/style eltávolítva
  let r = await web.webFetch(`${site.url}/cikk`);
  assert.ok(r.ok, 'az oldal letöltése sikerült');
  assert.strictEqual(r.title, 'Teszt cikk & címe', 'a cím kiolvasva és a HTML entitás feloldva');
  assert.ok(r.text.includes('árvíztűrő tükörfúrógép'), 'a magyar szöveg megvan');
  assert.ok(r.text.includes('<TreeAI>'), 'a szövegbeli entitás visszaalakul');
  assert.ok(!r.text.includes('NE_LATSSZIK'), 'a script tartalma kimarad');
  assert.ok(!r.text.includes('color:red'), 'a style tartalma kimarad');
  const fmt = web.formatFetchResult(r);
  assert.ok(fmt.startsWith('Oldal: Teszt cikk & címe\nURL: '), 'az űrlapozott eredmény fejléce rendben');
  console.log('OK webFetch HTML: cím, szöveg, script/style nélkül');

  // 2) Egyszerű szöveg
  r = await web.webFetch(`${site.url}/sima.txt`);
  assert.ok(r.ok && r.text.includes('Egyszerű szöveges válasz.'), 'sima szöveg olvasása');
  console.log('OK webFetch text/plain');

  // 3) Csonkítás
  r = await web.webFetch(`${site.url}/nagy`, { maxChars: 500 });
  assert.ok(r.ok && r.truncated && r.chars <= 501, 'a hosszú oldal rövidítve');
  assert.ok(web.formatFetchResult(r).includes('[Rövidítve]'), 'a rövidítés jelzése');
  console.log('OK webFetch rövidítés');

  // 4) Hibák: érvénytelen cím, 404, letöltési hiba
  r = await web.webFetch('nem-url');
  assert.ok(!r.ok && /Érvénytelen webcím/.test(r.error), 'érvénytelen cím hibaüzenet');
  r = await web.webFetch(`${site.url}/nincs`);
  assert.ok(!r.ok && r.status === 404 && /HTTP 404/.test(r.error), '404 hibaüzenet');
  r = await web.webFetch('http://127.0.0.1:1/nincs');
  assert.ok(!r.ok && /nem sikerült/.test(r.error), 'letöltési hiba hibaüzenet');
  console.log('OK webFetch hibakezelés');

  // 5) SearXNG szolgáltató helyi mockkal
  store.updateSettings({ webSearch: { provider: 'searxng', baseUrl: searx.url } });
  let s = await web.webSearch('teszt kérdés', { maxResults: 5 });
  assert.ok(s.ok && s.provider === 'searxng', 'a SearXNG válaszát használja');
  assert.strictEqual(s.results.length, 2, 'két találat');
  assert.ok(s.results[0].url === 'https://pelda.hu/egy', 'a találat címe megvan');
  assert.ok(web.formatSearchResult(s).includes('Keresés: „teszt kérdés” (searxng)'), 'a formázott keresés fejléce');
  console.log('OK webSearch SearXNG mock');

  // 6) Kulcs nélküli szolgáltató: visszaesés a beépített keresésre, jelzéssel
  store.updateSettings({ webSearch: { provider: 'tavily' } });
  vault.setSearchKey('');
  s = await web.webSearch('Electron software framework', { maxResults: 3 });
  assert.ok(s.ok, 'beépített keresés kulcs nélkül is ad találatot');
  assert.ok(s.provider === 'builtin', 'beépített módra esett vissza');
  assert.ok(/nincs API kulcs/.test(s.note || ''), 'jelzi, hogy nincs kulcs');
  assert.ok(s.results.length >= 1 && /^https?:\/\//.test(s.results[0].url), 'van találat URL-lel');
  console.log('OK webSearch kulcs nélküli visszaesés:', s.results.length, 'találat');

  // 7) Keresőkulcs tárolása a vaultban
  vault.setSearchKey('tvly-test-key-123');
  assert.ok(vault.hasSearchKey() && vault.getSearchKey() === 'tvly-test-key-123', 'a keresőkulcs a vaultban tárolódik');
  const rawVault = fs.readFileSync(config.getPaths().files.vault, 'utf8');
  assert.ok(!rawVault.includes('tvly-test-key-123'), 'a kulcs titkosítva van a lemezen');
  vault.setSearchKey('');
  assert.ok(!vault.hasSearchKey(), 'a kulcs törölhető');
  console.log('OK keresőkulcs vault-tárolás');

  // 8) Élő beépített keresés magyar kérdésre (ha van hálózat)
  store.updateSettings({ webSearch: { provider: 'builtin' } });
  s = await web.webSearch('Budapest népesség', { maxResults: 5 });
  if (s.ok) {
    assert.ok(s.results.length >= 1 && /^https?:\/\//.test(s.results[0].url), 'magyar kérdésre is van találat');
    console.log('OK webSearch beépített (élő):', s.results.length, 'találat –', s.results[0].title);
  } else {
    console.log('FIGYELEM: élő beépített keresés most nem érhető el:', s.error);
  }

  site.srv.close(); searx.srv.close();
  console.log('Web önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
