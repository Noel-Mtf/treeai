'use strict';
/*
 * Helyi mock áruház-szerverek a bevásárlókosár UI-tesztjéhez (0.2.9).
 * Két külön címen (127.0.0.1 és 127.0.0.2) fut, így két külön „áruház” lesz belőlük:
 *  - az első termékoldal JSON-LD Product adatot ad (tej),
 *  - a második microdata Product adatot (kávé).
 * A 127.0.0.2 a Linux loopback /8 tartományába esik, nem kell hozzá külön hálózat.
 */
const http = require('http');

const TEJ_HTML = `<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Mock Tej 1,5% 1 l | Mock Áruház A</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Mock Tej 1,5% 1 l","brand":{"@type":"Brand","name":"MockTej"},"sku":"MT-1L","description":"Friss tej a mock áruházból.","offers":{"@type":"Offer","price":"429","priceCurrency":"HUF","availability":"https://schema.org/InStock"}}</script>
</head><body><h1>Mock Tej 1,5% 1 l</h1><p class="price">429 Ft</p></body></html>`;

const KAVE_HTML = `<html lang="hu"><head><meta charset="utf-8"><title>Mock Kávé szem 500 g | Mock Bolt B</title></head><body>
<div itemscope itemtype="https://schema.org/Product">
  <h1 itemprop="name">Mock Kávé szem 500 g</h1>
  <span itemprop="brand">MockRoast</span>
  <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
    <meta itemprop="price" content="2990"><meta itemprop="priceCurrency" content="HUF">
    <link itemprop="availability" href="https://schema.org/InStock">
  </div>
</div></body></html>`;

function createShopServer({ host = '127.0.0.1', html = TEJ_HTML } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    hits.push(p);
    if (p === '/termek/tej-1l' || p === '/termek/kave-500g' || p === '/termek/akcios-tej') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    if (p === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<html><body><h1>Mock áruház</h1></body></html>'); }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Nincs ilyen oldal');
  });
  return {
    hits, server,
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => resolve(`http://${host}:${server.address().port}`));
    }),
    stop: () => new Promise((r) => { if (server.closeAllConnections) server.closeAllConnections(); server.close(r); })
  };
}

module.exports = { createShopServer, TEJ_HTML, KAVE_HTML };
