'use strict';
/* Helyi, memóriabeli mock WebDAV szerver az öntesztekhez és a UI-teszthez. */
const http = require('http');

function parentOf(rel) { const i = rel.lastIndexOf('/'); return i < 0 ? '' : rel.slice(0, i); }

function createDavServer({ user = 'noel', pass = 'app-pass', prefix = '/dav' } = {}) {
  const files = new Map();
  const dirs = new Set(['']);
  const log = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      log.push({ method: req.method, path: p });
      const expected = 'Basic ' + Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');
      if (req.headers.authorization !== expected) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"' }); return res.end('Unauthorized'); }
      if (!p.startsWith(prefix)) { res.writeHead(404); return res.end(); }
      const rel = p.slice(prefix.length).replace(/^\/+|\/+$/g, '');
      if (req.method === 'OPTIONS') { res.writeHead(200, { DAV: '1,2', Allow: 'OPTIONS,PROPFIND,MKCOL,PUT,GET' }); return res.end(); }
      if (req.method === 'MKCOL') {
        if (dirs.has(rel)) { res.writeHead(405); return res.end(); }
        if (!dirs.has(parentOf(rel))) { res.writeHead(409); return res.end(); }
        dirs.add(rel); res.writeHead(201); return res.end();
      }
      if (req.method === 'PUT') {
        if (!dirs.has(parentOf(rel))) { res.writeHead(409); return res.end(); }
        const existed = files.has(rel);
        files.set(rel, { buf: body, mtime: new Date().toUTCString() });
        res.writeHead(existed ? 204 : 201); return res.end();
      }
      if (req.method === 'GET') {
        const f = files.get(rel);
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': f.buf.length }); return res.end(f.buf);
      }
      if (req.method === 'PROPFIND') {
        const depth = String(req.headers.depth || 'infinity');
        const items = [];
        if (files.has(rel)) items.push({ rel, isDir: false });
        else if (dirs.has(rel)) {
          items.push({ rel, isDir: true });
          if (depth !== '0') {
            for (const d of dirs) if (d && parentOf(d) === rel) items.push({ rel: d, isDir: true });
            for (const f of files.keys()) if (parentOf(f) === rel) items.push({ rel: f, isDir: false });
          }
        } else { res.writeHead(404); return res.end(); }
        const xml = '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' + items.map((it) => {
          const href = prefix + '/' + (it.rel ? it.rel.split('/').map(encodeURIComponent).join('/') : '') + (it.isDir && it.rel ? '/' : '');
          const f = files.get(it.rel);
          return `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype>${it.isDir ? '<d:collection/>' : ''}</d:resourcetype>${it.isDir ? '' : `<d:getcontentlength>${f.buf.length}</d:getcontentlength><d:getlastmodified>${f.mtime}</d:getlastmodified>`}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
        }).join('') + '</d:multistatus>';
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' }); return res.end(xml);
      }
      res.writeHead(405); res.end();
    });
  });
  return {
    files, dirs, log, server,
    start: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}${prefix}`))),
    stop: () => new Promise((r) => { if (server.closeAllConnections) server.closeAllConnections(); server.close(r); })
  };
}

module.exports = { createDavServer };
