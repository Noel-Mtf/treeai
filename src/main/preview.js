'use strict';
/*
 * Előnézet: HTML, Markdown, SVG, JSON, CSV, kép, PDF, szöveg, hang, videó és
 * többfájlos projektek megnyitása a TreeAI beépített böngészőjében.
 *  - Helyi statikus HTTP kiszolgáló (csak 127.0.0.1, véletlen port), a projekt
 *    mappájára állítva, hogy a relatív hivatkozások (css, js, kép) működjenek.
 *  - Markdown → HTML saját rendererrel (kóddobozok, táblázatok, listák).
 *  - JSON formázva, CSV táblázatként, JSX/TSX Babel standalone + React CDN-nel.
 *  - React projekt (package.json + react függőség + build script): npm run build,
 *    majd a dist/ vagy build/ kimenet kiszolgálása. Ha nincs node_modules, érthető üzenet.
 *  - Élő előnézet a szerkesztőből (mentés nélkül, virtuális oldalként).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { getPaths } = require('./config');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.m4v': 'video/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.csv': 'text/plain; charset=utf-8', '.tsv': 'text/plain; charset=utf-8', '.ts': 'text/plain; charset=utf-8', '.jsx': 'text/plain; charset=utf-8', '.tsx': 'text/plain; charset=utf-8'
};
const KIND_BY_EXT = {
  html: 'html', htm: 'html',
  md: 'markdown', markdown: 'markdown',
  svg: 'svg',
  json: 'json',
  csv: 'csv', tsv: 'csv',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', ico: 'image', avif: 'image',
  pdf: 'pdf',
  jsx: 'jsx', tsx: 'jsx',
  txt: 'text', log: 'text', xml: 'text', js: 'text', mjs: 'text', cjs: 'text', css: 'text', yaml: 'text', yml: 'text', toml: 'text', ini: 'text',
  ts: 'text', java: 'text', kt: 'text', py: 'text', c: 'text', cpp: 'text', h: 'text', cs: 'text', go: 'text', rs: 'text', php: 'text', rb: 'text', sh: 'text', sql: 'text',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio', aac: 'audio',
  mp4: 'video', webm: 'video', ogv: 'video', m4v: 'video'
};
const PREVIEW_KINDS = ['html', 'markdown', 'svg', 'json', 'csv', 'image', 'pdf', 'jsx', 'text', 'audio', 'video'];

function kindOfName(name) {
  const ext = path.extname(String(name || '')).toLowerCase().replace(/^\./, '');
  return KIND_BY_EXT[ext] || null;
}
function mimeOf(abs) { return MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream'; }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

/* --------------------------- statikus kiszolgáló ------------------------- */
const servers = new Map(); // root -> { server, port, root }
const virtuals = new Map(); // token -> { body, mime, at }
let vseq = 0;

function sweepVirtuals() {
  if (virtuals.size < 60) return;
  const arr = [...virtuals.entries()].sort((a, b) => a[1].at - b[1].at);
  for (const [k] of arr.slice(0, virtuals.size - 40)) virtuals.delete(k);
}

function ensureServer(rootDir) {
  const root = path.resolve(rootDir);
  const existing = servers.get(root);
  if (existing && existing.server.listening) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try { serve(req, res, root); } catch (err) { send(res, 500, 'text/plain; charset=utf-8', 'Előnézeti hiba: ' + (err.message || err)); }
    });
    server.on('error', (err) => reject(err));
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const entry = { server, port, root };
      servers.set(root, entry);
      // legfeljebb 6 kiszolgáló maradjon életben (a legrégebbiek záródnak)
      if (servers.size > 6) {
        const first = servers.keys().next().value;
        if (first !== root) { try { servers.get(first).server.close(); } catch (_) { /* ignore */ } servers.delete(first); }
      }
      resolve(entry);
    });
  });
}
function send(res, code, mime, body) {
  res.writeHead(code, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}
function serve(req, res, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'Csak GET kérés támogatott.');
  const u = new URL(req.url, 'http://127.0.0.1');
  let p;
  try { p = decodeURIComponent(u.pathname); } catch (_) { return send(res, 400, 'text/plain; charset=utf-8', 'Hibás cím.'); }
  if (p.startsWith('/__v/')) {
    const v = virtuals.get(p.slice(5));
    if (!v) return send(res, 404, 'text/html; charset=utf-8', page('Az előnézet lejárt', '<p>Ez az előnézeti oldal már nem él. Nyisd meg újra az előnézetet.</p>'));
    return send(res, 200, v.mime || 'text/html; charset=utf-8', v.body);
  }
  const rel = p.replace(/^\/+/, '');
  let abs = path.resolve(root, rel || 'index.html');
  if (abs !== root && !abs.startsWith(root + path.sep)) return send(res, 403, 'text/plain; charset=utf-8', 'Tiltott útvonal.');
  let st = null;
  try { st = fs.statSync(abs); } catch (_) { st = null; }
  if (!st) {
    // SPA-útvonalak: kiterjesztés nélküli cím → index.html
    if (!path.extname(p) && fs.existsSync(path.join(root, 'index.html'))) abs = path.join(root, 'index.html');
    else return send(res, 404, 'text/html; charset=utf-8', page('Nem található', `<p>A fájl nem található: <code>${esc(p)}</code></p><p>Gyökér: <code>${esc(root)}</code></p>`));
  } else if (st.isDirectory()) {
    const idx = path.join(abs, 'index.html');
    if (fs.existsSync(idx)) abs = idx;
    else {
      const items = fs.readdirSync(abs).map((f) => `<li><a href="${esc(path.posix.join(p, f))}">${esc(f)}</a></li>`).join('');
      return send(res, 200, 'text/html; charset=utf-8', page('Mappa: ' + p, `<ul>${items}</ul>`));
    }
  }
  let stat; try { stat = fs.statSync(abs); } catch (_) { return send(res, 404, 'text/plain; charset=utf-8', 'Nem található.'); }
  const mime = mimeOf(abs);
  const range = req.headers.range;
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [s0, e0] = range.replace('bytes=', '').split('-');
    let start = s0 === '' ? Math.max(0, stat.size - Number(e0)) : Number(s0);
    let end = s0 === '' || e0 === '' ? stat.size - 1 : Math.min(Number(e0), stat.size - 1);
    if (isNaN(start) || isNaN(end) || start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    res.writeHead(206, { 'Content-Type': mime, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(abs, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(abs).pipe(res);
}
function putVirtual(body, mime = 'text/html; charset=utf-8') {
  vseq += 1;
  const token = `v${vseq}_${crypto.randomBytes(4).toString('hex')}`;
  virtuals.set(token, { body, mime, at: Date.now() });
  sweepVirtuals();
  return token;
}
function closeAll() { for (const s of servers.values()) { try { s.server.close(); } catch (_) { /* ignore */ } } servers.clear(); }

/* ------------------------------ Markdown → HTML -------------------------- */
function inlineMd(src) {
  let s = esc(src);
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000C${codes.length - 1}\u0000`; });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) => `<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ''}>`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, text, url, title) => `<a href="${url}"${title ? ` title="${title}"` : ''} target="_blank" rel="noopener">${text}</a>`);
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>');
  s = s.replace(/(^|[^*])\*(?=\S)([^*\n]*?\S)\*/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^_\w])_(?=\S)([^_\n]*?\S)_(?=[^_\w]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  return s;
}
function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  while (i < lines.length) {
    const line = lines[i];
    // fenced code
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)\s*$/);
    if (fence) {
      const marker = fence[1][0].repeat(3);
      const lang = fence[2] || '';
      const buf = [];
      i += 1;
      while (i < lines.length && !new RegExp('^\\s*' + marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '+\\s*$').test(lines[i])) { buf.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<div class="md-code"><div class="md-code-lang">${esc(lang || 'kód')}</div><pre><code${lang ? ` class="lang-${esc(lang)}"` : ''}>${esc(buf.join('\n'))}</code></pre></div>`);
      continue;
    }
    if (/^\s*$/.test(line)) { i += 1; continue; }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); i += 1; continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { out.push('<hr>'); i += 1; continue; }
    // táblázat
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : ''));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i += 1; }
      const al = (k) => (aligns[k] ? ` style="text-align:${aligns[k]}"` : '');
      out.push(`<div class="md-table-wrap"><table><thead><tr>${head.map((c, k) => `<th${al(k)}>${inlineMd(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td${al(k)}>${inlineMd(r[k] === undefined ? '' : r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    // blokkidézet
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      out.push(`<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`);
      continue;
    }
    // lista (fészkelt)
    if (listRe.test(line)) {
      const build = (indent, ordered) => {
        const items = [];
        while (i < lines.length) {
          const m = lines[i].match(listRe);
          if (!m) {
            if (/^\s*$/.test(lines[i])) { i += 1; continue; }
            if (/^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1] += ' ' + lines[i].trim(); i += 1; continue; }
            break;
          }
          const ind = m[1].replace(/\t/g, '  ').length;
          if (ind < indent) break;
          if (ind > indent) { items.push(build(ind, /\d/.test(m[2]))); continue; }
          const isOrdered = /\d/.test(m[2]);
          if (isOrdered !== ordered) break;
          items.push(inlineMd(m[3])); i += 1;
        }
        const tag = ordered ? 'ol' : 'ul';
        return `<${tag}>${items.map((it) => `<li>${it}</li>`).join('')}</${tag}>`;
      };
      const m0 = line.match(listRe);
      out.push(build(m0[1].replace(/\t/g, '  ').length, /\d/.test(m0[2])));
      continue;
    }
    // bekezdés
    const buf = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6})\s/.test(lines[i]) && !/^\s*(```|~~~)/.test(lines[i]) && !/^\s*>\s?/.test(lines[i]) && !listRe.test(lines[i])) { buf.push(lines[i]); i += 1; }
    out.push(`<p>${inlineMd(buf.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}
const BASE_CSS = `
*{box-sizing:border-box}
body{margin:0;padding:26px 30px 60px;font-family:"Inter","Segoe UI",system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.65;color:#1c1f24;background:#fff;max-width:1000px}
h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.2em 0 .5em;font-weight:650}
h1{font-size:1.75em;border-bottom:1px solid #e3e6ea;padding-bottom:.25em}
h2{font-size:1.4em;border-bottom:1px solid #eceef1;padding-bottom:.2em}
h3{font-size:1.18em}
a{color:#1a62c4}
code{font-family:Consolas,ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em;background:#f1f3f5;border-radius:4px;padding:1px 5px}
pre{margin:0;padding:12px 14px;overflow:auto;background:#f6f8fa;border-radius:0 0 8px 8px}
pre code{background:none;padding:0;font-size:13px;line-height:1.5}
.md-code{margin:.8em 0;border:1px solid #e1e4e8;border-radius:8px;overflow:hidden;background:#f6f8fa}
.md-code-lang{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#5a6270;background:#eef1f4;padding:4px 12px;border-bottom:1px solid #e1e4e8;font-family:"Inter",sans-serif}
blockquote{margin:.8em 0;padding:.2em 1em;border-left:3px solid #c9ced6;color:#4a5058;background:#fafbfc}
table{border-collapse:collapse;width:100%;margin:.8em 0;font-size:14px}
th,td{border:1px solid #d5d9df;padding:6px 10px;text-align:left;vertical-align:top}
th{background:#f3f5f7;font-weight:650}
tr:nth-child(even) td{background:#fafbfc}
.md-table-wrap{overflow-x:auto}
img{max-width:100%;height:auto}
hr{border:0;border-top:1px solid #e1e4e8;margin:1.5em 0}
ul,ol{padding-left:1.6em;margin:.5em 0}
li{margin:.2em 0}
.banner{font-size:12.5px;color:#5a6270;background:#f5f7f9;border:1px solid #e1e5ea;border-radius:8px;padding:8px 12px;margin-bottom:16px;display:flex;gap:8px;align-items:center}
.banner b{color:#2a3038}
`;

function page(title, bodyHtml, { css = '', base = null, banner = '', head = '' } = {}) {
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${base ? `<base href="${esc(base)}">` : ''}<title>${esc(title)}</title><style>${BASE_CSS}${css}</style>${head}</head><body>${banner ? `<div class="banner">${banner}</div>` : ''}${bodyHtml}</body></html>`;
}

/* --------------------------- típusonkénti oldalak ------------------------ */
function markdownPage(md, name, { base = '/', banner = '' } = {}) {
  return page(name, `<article class="markdown">${renderMarkdown(md)}</article>`, { base, banner });
}
function jsonPage(raw, name, { banner = '' } = {}) {
  let pretty = raw;
  let ok = true;
  try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch (_) { ok = false; }
  const html = `<pre class="json">${esc(pretty)}</pre>`;
  return page(name, html, {
    banner: banner || (ok ? '' : 'A JSON nem érvényes – a nyers tartalom látszik.'),
    css: `body{max-width:1100px}.json{font-family:Consolas,ui-monospace,Menlo,monospace;font-size:13px;line-height:1.55;background:#f6f8fa;border:1px solid #e1e4e8;border-radius:8px;padding:14px 16px;white-space:pre;overflow:auto}`
  });
}
function parseCsv(text, sep) {
  const rows = [];
  let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i += 1; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c === '\r') { /* skip */ }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
function csvPage(text, name, { banner = '' } = {}) {
  const firstLine = String(text).split(/\r?\n/)[0] || '';
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows = parseCsv(String(text || ''), sep).filter((r) => r.length > 1 || (r[0] || '').trim() !== '');
  const head = rows[0] || [];
  const body = rows.slice(1);
  const table = `<div class="md-table-wrap"><table><thead><tr><th class="rn">#</th>${head.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r, ri) => `<tr><td class="rn">${ri + 1}</td>${head.map((_, ci) => `<td>${esc(r[ci] === undefined ? '' : r[ci])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  return page(name, table, { banner: banner || `${body.length} sor · ${head.length} oszlop · elválasztó: ${sep === '\t' ? 'tabulátor' : sep === ';' ? 'pontosvessző' : 'vessző'}`, css: `body{max-width:none}table{font-size:13.5px}.rn{color:#7b8492;background:#f7f8fa;width:44px;text-align:right;font-variant-numeric:tabular-nums}` });
}
function jsxPage(code, name, { banner = '' } = {}) {
  // Egyszerű egyfájlos JSX/TSX előnézet: Babel standalone + React/ReactDOM CDN-ről.
  let src = String(code || '');
  src = src.replace(/^\s*import\s+[^;\n]*\s+from\s+['"](react|react-dom|react-dom\/client)['"]\s*;?\s*$/gm, '');
  src = src.replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '');
  let defaultName = null;
  const dm = src.match(/export\s+default\s+(?:function\s+)?([A-Za-z_$][\w$]*)/);
  if (dm) defaultName = dm[1];
  src = src.replace(/export\s+default\s+/g, '');
  src = src.replace(/^\s*export\s+(?=(function|class|const|let|var)\b)/gm, '');
  const auto = defaultName ? `\ntry{ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(${defaultName}));}catch(e){showErr(e);}` : '';
  const errFn = `window.showErr=function(e){var d=document.getElementById('err');d.style.display='block';d.textContent=String(e&&e.stack||e);};window.addEventListener('error',function(ev){showErr(ev.error||ev.message);});`;
  const body = `<div id="err" style="display:none;margin:12px;padding:12px;border-radius:8px;background:#fdecec;color:#8a1c1c;font:13px Consolas,monospace;white-space:pre-wrap"></div><div id="root"></div>
<script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<script src="https://unpkg.com/@babel/standalone@7/babel.min.js"></script>
<script>${errFn}</script>
<script type="text/babel" data-presets="react">${src.replace(/<\/script>/gi, '<\\/script>')}${auto}</script>`;
  const bannerHtml = banner || 'Egyfájlos JSX/TSX előnézet: a kód a böngészőben fordul (Babel) és a React/ReactDOM a CDN-ről töltődik – internet kell hozzá. Ha a fájl több modult használ, készíts belőle projektet (package.json + build), és a „Projekt előnézet” lefordítja.';
  return page(name, body, { banner: bannerHtml, head: '<script>window.addEventListener("unhandledrejection",function(e){if(window.showErr)showErr(e.reason);});</script>' });
}

/* ------------------------------- előnézetek ------------------------------ */
function normAbs(p) { return path.resolve(String(p || '')); }

async function previewFile(filePath) {
  const abs = normAbs(filePath);
  let st; try { st = fs.statSync(abs); } catch (_) { return { ok: false, error: `A fájl nem található: ${abs}` }; }
  if (st.isDirectory()) return previewProject(abs);
  const name = path.basename(abs);
  const kind = kindOfName(name);
  if (!kind) return { ok: false, error: `A(z) „${name}” típusa (${path.extname(name) || 'nincs kiterjesztés'}) nem nézhető elő a böngészőben.` };
  const dir = path.dirname(abs);
  let entry;
  try { entry = await ensureServer(dir); } catch (err) { return { ok: false, error: 'A helyi előnézeti kiszolgáló nem indult el: ' + (err.message || err) }; }
  const base = `http://127.0.0.1:${entry.port}`;
  const banner = `<b>Előnézet</b> · ${esc(name)} · ${esc(dir)}`;
  if (kind === 'markdown') {
    const md = fs.readFileSync(abs, 'utf8');
    return { ok: true, kind, url: `${base}/__v/${putVirtual(markdownPage(md, name, { base: '/', banner }))}`, title: name, dir, file: abs };
  }
  if (kind === 'json') return { ok: true, kind, url: `${base}/__v/${putVirtual(jsonPage(fs.readFileSync(abs, 'utf8'), name, { banner }))}`, title: name, dir, file: abs };
  if (kind === 'csv') return { ok: true, kind, url: `${base}/__v/${putVirtual(csvPage(fs.readFileSync(abs, 'utf8'), name, { banner }))}`, title: name, dir, file: abs };
  if (kind === 'jsx') return { ok: true, kind, url: `${base}/__v/${putVirtual(jsxPage(fs.readFileSync(abs, 'utf8'), name))}`, title: name, dir, file: abs };
  return { ok: true, kind, url: `${base}/${encodeURIComponent(name)}`, title: name, dir, file: abs };
}

/* Élő előnézet a szerkesztőből: a fájl még nincs lemezre mentve, virtuális oldalt szolgálunk ki. */
async function previewLive({ name, content, dir } = {}) {
  const fname = String(name || 'nincsnev.html');
  const kind = kindOfName(fname);
  if (!kind) return { ok: false, error: 'Ez a fájltípus nem nézhető elő élőben.' };
  const text = content == null ? '' : String(content);
  let root = dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? path.resolve(dir) : path.join(getPaths().dataDir, 'live-preview');
  try { fs.mkdirSync(root, { recursive: true }); } catch (_) { /* ignore */ }
  let entry;
  try { entry = await ensureServer(root); } catch (err) { return { ok: false, error: 'A helyi előnézeti kiszolgáló nem indult el: ' + (err.message || err) }; }
  const base = `http://127.0.0.1:${entry.port}`;
  const banner = `<b>Élő előnézet</b> · ${esc(fname)} · mentés nélkül, gépelés közben frissül`;
  let body = '';
  if (kind === 'html') {
    body = /<base\b/i.test(text) ? text : text.replace(/<head([^>]*)>/i, '<head$1><base href="/">');
    if (!/<base\b/i.test(body)) body = '<base href="/">' + body;
    return { ok: true, kind, url: `${base}/__v/${putVirtual(body)}`, title: fname };
  }
  if (kind === 'markdown') body = markdownPage(text, fname, { base: '/', banner });
  else if (kind === 'svg') body = page(fname, `<div class="svg-host">${text}</div>`, { banner, base: '/', css: 'body{padding:16px;max-width:none}.svg-host svg{max-width:100%;height:auto}' });
  else if (kind === 'json') body = jsonPage(text, fname, { banner });
  else if (kind === 'csv') body = csvPage(text, fname, { banner });
  else if (kind === 'jsx') body = jsxPage(text, fname);
  else return { ok: false, error: 'Élő előnézet HTML, Markdown, SVG, JSON, CSV és JSX/TSX fájlokhoz érhető el.' };
  return { ok: true, kind, url: `${base}/__v/${putVirtual(body)}`, title: fname };
}

/* ---------------------------- React / projekt ---------------------------- */
function runNpmBuild(root) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'npm.cmd run build' : 'npm run build';
    let out = ''; let done = false; let child;
    try {
      child = spawn(cmd, { cwd: root, shell: true, windowsHide: true, env: { ...process.env, CI: '1', BROWSER: 'none', NO_COLOR: '1' } });
    } catch (err) { return resolve({ ok: false, error: err.message || String(err), log: '' }); }
    const finish = (ok, error) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok, error, log: out }); };
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* ignore */ } finish(false, 'A build 5 perc alatt nem fejeződött be.'); }, 300000);
    child.stdout.on('data', (d) => { out += d.toString(); if (out.length > 300000) out = out.slice(-150000); });
    child.stderr.on('data', (d) => { out += d.toString(); if (out.length > 300000) out = out.slice(-150000); });
    child.on('error', (e) => finish(false, e.message || String(e)));
    child.on('close', (code) => finish(code === 0, code === 0 ? '' : `a build hibával állt le (kilépési kód: ${code})`));
  });
}
function findProjectRoot(startDir) {
  // A megadott mappától felfelé legfeljebb 3 szinten keresünk package.json-t vagy index.html-t.
  let dir = path.resolve(startDir);
  for (let depth = 0; depth < 4; depth++) {
    if (fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, 'index.html'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.resolve(startDir);
}
async function previewProject(target) {
  const abs = normAbs(target);
  let st; try { st = fs.statSync(abs); } catch (_) { return { ok: false, error: `A fájl vagy mappa nem található: ${abs}` }; }
  const root = findProjectRoot(st.isDirectory() ? abs : path.dirname(abs));
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch (err) { return { ok: false, error: 'A package.json hibás: ' + (err.message || err) }; }
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const hasReact = !!(deps.react || deps['react-dom'] || deps.next || deps.preact || deps.vue || deps.svelte || deps['@angular/core']);
    const buildScript = pkg.scripts && pkg.scripts.build;
    if (hasReact && buildScript) {
      if (!fs.existsSync(path.join(root, 'node_modules'))) {
        return { ok: false, needsInstall: true, error: `A(z) „${path.basename(root)}” projekt keretrendszert használ és van build scriptje („${buildScript}”), de hiányzik a node_modules mappa. Előbb futtasd a projekt mappájában: npm install – utána ismét „Projekt előnézet”.` };
      }
      const b = await runNpmBuild(root);
      if (!b.ok) return { ok: false, error: `A build nem sikerült: ${b.error}.`, log: (b.log || '').slice(-1500) };
      const outDir = ['dist', 'build', 'out'].map((d) => path.join(root, d)).find((d) => fs.existsSync(path.join(d, 'index.html')));
      if (!outDir) return { ok: false, error: 'A build lefutott, de nem találtam a kimenetet (dist/index.html vagy build/index.html).', log: (b.log || '').slice(-1500) };
      const entry = await ensureServer(outDir);
      return { ok: true, kind: 'react', url: `http://127.0.0.1:${entry.port}/`, root: outDir, projectRoot: root, built: true, log: (b.log || '').slice(-800) };
    }
    if (hasReact && !buildScript) {
      if (fs.existsSync(path.join(root, 'index.html'))) {
        const entry = await ensureServer(root);
        return { ok: true, kind: 'project', url: `http://127.0.0.1:${entry.port}/index.html`, root, projectRoot: root, note: 'A package.json-ban nincs build script, ezért a mappa index.html fájlja nyílik meg (CDN-es React).' };
      }
      return { ok: false, error: 'A package.json-ban van keretrendszer, de nincs build script és index.html sem. Vegyél fel egy „build” scriptet (pl. vite build), vagy nyiss meg egy .jsx fájlt.' };
    }
  }
  if (fs.existsSync(path.join(root, 'index.html'))) {
    const entry = await ensureServer(root);
    return { ok: true, kind: 'project', url: `http://127.0.0.1:${entry.port}/index.html`, root, projectRoot: root };
  }
  let files = [];
  try { files = fs.readdirSync(root); } catch (_) { files = []; }
  const htmls = files.filter((f) => /\.html?$/i.test(f));
  if (htmls.length === 1) {
    const entry = await ensureServer(root);
    return { ok: true, kind: 'project', url: `http://127.0.0.1:${entry.port}/${encodeURIComponent(htmls[0])}`, root, projectRoot: root };
  }
  return { ok: false, error: `A(z) „${root}” mappában nincs index.html, és package.json sincs – nincs mit előnézetben megnyitni.` };
}

module.exports = { kindOfName, previewFile, previewProject, previewLive, previewableKinds: () => PREVIEW_KINDS.slice(), ensureServer, closeAll, renderMarkdown, markdownPage, csvPage, jsonPage, _servers: () => servers };
