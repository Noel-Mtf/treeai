'use strict';
/*
 * TreeAI – WebPages (0.4.1)
 *
 * Az AI által épített weboldalak helyi munkamappája és közzététele a
 * https://treeai-app.web.app/pages/<pageId> címre.
 *
 * Felépítés
 *   - Minden oldal saját mappa: <dataDir>/pages/<pageId>/  (index.html + css/js/kép fájlok)
 *   - A mappák nyilvántartása: <dataDir>/pages/index.json  ({ pages: [...] })
 *   - Közzétételkor a mappa egyetlen önálló HTML-csomaggá áll össze (buildBundle):
 *     a css, a scriptek, a képek, a betűtípusok beágyazva (data URI), több lap esetén
 *     egy kis útvonalválasztóval, ami a helyi .html linkekre lapot vált.
 *   - A csomag a Firestore-ba kerül: treeaiPages/<pageId> (leíró dokumentum) és
 *     treeaiPages/<pageId>/chunks/<i> (legfeljebb ~650 kB-os darabok).
 *   - A https://treeai-app.web.app/pages/<pageId> címen egy statikus betöltő oldal áll
 *     (release/pages/index.html, a scripts/publish-update.js generálja), ami a Firestore-ból
 *     letölti a csomagot, és egy <iframe srcdoc>-ba teszi. Így nincs szükség Hosting REST API-ra
 *     és külön OAuth-jogosultságra: a már meglévő anonim Firebase-bejelentkezés és a webes
 *     API-kulcs elég, a Hosting pedig ingyenes (Spark) csomagon is kiszolgálja.
 *
 * A modul nem függ az Electrontól: a tesztek helyi (mock) Firestore-ral futtatják.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const relay = require('./relay');

const SITE_BASE = 'https://treeai-app.web.app';
const PAGES_ROUTE = '/pages/';
const COLLECTION = 'treeaiPages';
const CHUNK_BYTES = 650000;                    // egy darab (Firestore-dokumentum) legfeljebb ekkora
const MAX_BUNDLE_BYTES = 9 * 1024 * 1024;      // egy oldal csomagja legfeljebb ekkora
const MAX_SITE_BYTES = 5 * 1024 * 1024;        // ennél nagyobb több lapos oldalnál csak a fő lap megy fel
const MAX_FILES = 400;
const MAX_FILE_BYTES = 6 * 1024 * 1024;        // egyetlen beágyazandó fájl legfeljebb ekkora

const state = {
  dataDir: '',
  relayOptions: {},
  emit: () => {},
  client: null
};

/* ------------------------------ alap segédek ------------------------------ */
function init(opts = {}) {
  state.dataDir = opts.dataDir || state.dataDir || '';
  state.relayOptions = opts.relayOptions || {};
  state.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
  state.client = null;
}
function pagesRoot() {
  if (!state.dataDir) throw new Error('A WebPages tár nincs beállítva (nincs adatkönyvtár).');
  return path.join(state.dataDir, 'pages');
}
function indexFile() { return path.join(pagesRoot(), 'index.json'); }
function nowMs() { return Date.now(); }
function emitChanged() { try { state.emit('pages:changed'); } catch (_) { /* ignore */ } }

function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    return { pages: Array.isArray(j && j.pages) ? j.pages : [] };
  } catch (_) { return { pages: [] }; }
}
function writeIndex(idx) {
  const root = pagesRoot();
  fs.mkdirSync(root, { recursive: true });
  const tmp = indexFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ pages: idx.pages || [] }, null, 1), 'utf8');
  fs.renameSync(tmp, indexFile());
}
function slugify(text) {
  const s = String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 22)
    .replace(/-+$/g, '');
  return s || 'oldal';
}
function newId(title) {
  const idx = readIndex();
  const used = new Set(idx.pages.map((p) => p.id));
  for (let i = 0; i < 40; i++) {
    const id = `${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!used.has(id) && !fs.existsSync(path.join(pagesRoot(), id))) return id;
  }
  return `${slugify(title)}-${crypto.randomBytes(4).toString('hex')}`;
}
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function publicUrl(id) { return `${SITE_BASE}${PAGES_ROUTE}${id}`; }

/* ------------------------------ oldalak tárolása ------------------------------ */
function starterHtml(title, description) {
  const t = escHtml(title || 'Az új oldalam');
  const d = escHtml(description || '');
  return `<!doctype html>
<html lang="hu">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.6; background: #f7f8f6; color: #1d2a24; }
  main { max-width: 760px; margin: 0 auto; padding: 56px 22px 80px; }
  h1 { font-size: clamp(28px, 6vw, 44px); line-height: 1.15; margin: 0 0 12px; letter-spacing: -0.02em; }
  p.lead { font-size: 18px; color: #4a5a52; margin: 0 0 28px; }
  .hint { border: 1px dashed #9bb5a7; border-radius: 14px; padding: 16px 18px; background: #fff; color: #3c4c44; }
  @media (prefers-color-scheme: dark) { body { background: #141917; color: #e7efe9; } p.lead { color: #a7b8ae; } .hint { background: #1c2420; border-color: #3c5548; color: #c4d3c9; } }
</style>
</head>
<body>
<main>
  <h1>${t}</h1>
  ${d ? `<p class="lead">${d}</p>` : ''}
  <div class="hint">Ez az oldal még csak vázlat. Kérd meg a TreeBit/TreeByte-ot a chatben, hogy építse fel az oldalt (a WebPages stúdió „Új létrehozás” gombjával a kérés egyenesen a chatbe kerül), majd közzététel után itt jelenik meg.</div>
</main>
</body>
</html>
`;
}

function normalizeRecord(r) {
  return {
    id: String(r.id || ''),
    title: String(r.title || 'Névtelen oldal'),
    description: String(r.description || ''),
    createdAt: Number(r.createdAt) || 0,
    updatedAt: Number(r.updatedAt) || 0,
    published: !!r.published,
    publishedAt: Number(r.publishedAt) || 0,
    version: Number(r.version) || 0,
    url: String(r.url || ''),
    size: Number(r.size) || 0,
    chunks: Number(r.chunks) || 0,
    sha: String(r.sha || ''),
    uid: String(r.uid || ''),
    files: Number(r.files) || 0,
    // 0.4.3: a Játékok stúdió által közzétett oldalak jelölése (a mezők üresek maradnak a sima oldalaknál)
    kind: String(r.kind || ''),
    genre: String(r.genre || ''),
    mode: String(r.mode || ''),
    emoji: String(r.emoji || ''),
    accent: String(r.accent || ''),
    accent2: String(r.accent2 || ''),
    gameId: String(r.gameId || '')
  };
}

function createPage({ title, description, html } = {}) {
  const idx = readIndex();
  const t = String(title || '').trim() || 'Névtelen oldal';
  const d = String(description || '').trim();
  const id = newId(t);
  const dir = path.join(pagesRoot(), id);
  fs.mkdirSync(dir, { recursive: true });
  const indexHtml = path.join(dir, 'index.html');
  if (typeof html === 'string' && html.trim()) fs.writeFileSync(indexHtml, html, 'utf8');
  else if (!fs.existsSync(indexHtml)) fs.writeFileSync(indexHtml, starterHtml(t, d), 'utf8');
  const now = nowMs();
  const rec = normalizeRecord({ id, title: t, description: d, createdAt: now, updatedAt: now, published: false, version: 0, url: '' });
  idx.pages.push(rec);
  writeIndex(idx);
  emitChanged();
  return { ...rec, dir, indexHtml, url: '' };
}

function listPages() {
  const idx = readIndex();
  return idx.pages.map((p) => {
    const dir = path.join(pagesRoot(), p.id);
    return { ...normalizeRecord(p), dir, exists: fs.existsSync(dir), url: p.published ? (p.url || publicUrl(p.id)) : '' };
  }).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function getPage(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const rec = readIndex().pages.find((p) => p.id === key);
  if (!rec) return null;
  const dir = path.join(pagesRoot(), rec.id);
  return { ...normalizeRecord(rec), dir, exists: fs.existsSync(dir), url: rec.published ? (rec.url || publicUrl(rec.id)) : '' };
}

/* Egy oldal megkeresése név, azonosító, cím vagy mappaút alapján (az AI eszközeihez). */
function findPage(ref) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const direct = getPage(raw);
  if (direct) return direct;
  const list = listPages();
  const low = raw.toLowerCase();
  const clean = low.replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?pages\//i, '').replace(/\/+$/, '');
  let hit = list.find((p) => p.id.toLowerCase() === clean);
  if (hit) return hit;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  hit = list.find((p) => norm(p.title) === norm(raw));
  if (hit) return hit;
  hit = list.find((p) => norm(p.title).includes(norm(raw)) || norm(raw).includes(norm(p.title)));
  if (hit) return hit;
  hit = list.find((p) => path.resolve(p.dir) === path.resolve(raw) || raw.replace(/\\/g, '/').endsWith('/' + p.id));
  return hit || null;
}

function updatePageMeta(id, { title, description } = {}) {
  const idx = readIndex();
  const rec = idx.pages.find((p) => p.id === String(id || ''));
  if (!rec) return null;
  if (title != null && String(title).trim()) rec.title = String(title).trim().slice(0, 120);
  if (description != null) rec.description = String(description).trim().slice(0, 300);
  rec.updatedAt = nowMs();
  writeIndex(idx);
  emitChanged();
  return getPage(rec.id);
}

function removePageLocal(id) {
  const idx = readIndex();
  const i = idx.pages.findIndex((p) => p.id === String(id || ''));
  if (i < 0) return null;
  const [rec] = idx.pages.splice(i, 1);
  writeIndex(idx);
  const dir = path.join(pagesRoot(), rec.id);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  emitChanged();
  return normalizeRecord(rec);
}

/* ------------------------------ fájlok a mappában ------------------------------ */
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '__pycache__', '.cache']);
function listFiles(dir, { max = MAX_FILES } = {}) {
  const out = [];
  const walk = (d, rel) => {
    if (out.length >= max) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= max) return;
      if (e.name.startsWith('.') || e.name === 'Thumbs.db' || e.name === 'desktop.ini') continue;
      const abs = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(abs, r); }
      else if (e.isFile()) out.push({ rel: r, abs, size: safeSize(abs) });
    }
  };
  walk(dir, '');
  return out;
}
function safeSize(abs) { try { return fs.statSync(abs).size; } catch (_) { return 0; } }

/* ------------------------------ csomag összeállítása ------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json'
};
function mimeOf(file) { return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'; }
function isInside(root, abs) {
  const rel = path.relative(root, abs);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function dataUri(abs) {
  const buf = fs.readFileSync(abs);
  return `data:${mimeOf(abs)};base64,${buf.toString('base64')}`;
}

/* Egy hivatkozott helyi fájl feloldása a megadott mappából. Külső URL, data:, #, mailto: → null. */
function resolveLocal(ref, fromDir, rootDir) {
  let r = String(ref || '').trim();
  if (!r || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(r)) return null;
  r = r.split('#')[0].split('?')[0];
  if (!r) return null;
  try { r = decodeURIComponent(r); } catch (_) { /* nyers */ }
  let abs;
  if (r.startsWith('/')) abs = path.resolve(rootDir, '.' + r);
  else abs = path.resolve(fromDir, r);
  if (!isInside(rootDir, abs)) return null;
  try { const st = fs.statSync(abs); if (!st.isFile() || st.size > MAX_FILE_BYTES) return null; } catch (_) { return null; }
  return abs;
}

function inlineCss(css, fromDir, rootDir, depth = 0) {
  let out = String(css || '');
  if (depth < 3) {
    out = out.replace(/@import\s+(?:url\(\s*)?["']([^"')]+)["']\s*\)?\s*;?/gi, (m, href) => {
      const abs = resolveLocal(href, fromDir, rootDir);
      if (!abs || !/\.css$/i.test(abs)) return m;
      return `\n/* @import ${href} */\n` + inlineCss(fs.readFileSync(abs, 'utf8'), path.dirname(abs), rootDir, depth + 1) + '\n';
    });
  }
  out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (m, q, href) => {
    const abs = resolveLocal(href, fromDir, rootDir);
    if (!abs) return m;
    try { return `url("${dataUri(abs)}")`; } catch (_) { return m; }
  });
  return out;
}

/* Egy HTML lap beágyazása: css, script, kép, ikon, betűtípus, videó-poszter. */
function inlinePage(dir, relFile, rootDir) {
  const abs = path.join(dir, relFile);
  const baseDir = path.dirname(abs);
  let html = fs.readFileSync(abs, 'utf8');

  // 1) <link rel="stylesheet" href="..."> → <style>
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) return tag;
    const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    if (!m) return tag;
    const href = m[1] || m[2] || m[3] || '';
    const f = resolveLocal(href, baseDir, rootDir);
    if (!f) return tag;
    const media = (/\bmedia\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag) || [])[1] || (/\bmedia\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag) || [])[2] || '';
    const css = inlineCss(fs.readFileSync(f, 'utf8'), path.dirname(f), rootDir);
    const block = `<style data-from="${escHtml(path.basename(f))}">\n${css}\n</style>`;
    return media && media.trim() && !/^all$/i.test(media.trim()) ? `<style media="${escHtml(media.trim())}">\n${css}\n</style>` : block;
  });

  // 2) <script src="..."></script> → beágyazott script
  html = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>\s*<\/script>/gi, (tag, pre, d1, d2, d3, post) => {
    const src = d1 || d2 || d3 || '';
    const f = resolveLocal(src, baseDir, rootDir);
    if (!f) return tag;
    const attrs = `${pre || ''} ${post || ''}`.replace(/\s+/g, ' ').trim();
    const code = fs.readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script');
    return `<script${attrs ? ' ' + attrs : ''} data-from="${escHtml(path.basename(f))}">\n${code}\n</script>`;
  });

  // 3) <style> blokkok url() beágyazása
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => `${a}${inlineCss(css, baseDir, rootDir)}${b}`);

  // 4) kép, forrás, videó-poszter, favicon, beágyazott objektumok
  html = html.replace(/<(img|source|video|audio|input|embed|link)\b[^>]*>/gi, (tag, name) => {
    const nm = name.toLowerCase();
    if (nm === 'link' && /\brel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) return tag;
    return tag.replace(/\b(src|poster|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (attr, key, a, b, c) => {
      const k = key.toLowerCase();
      if (nm === 'link' && k !== 'href') return attr;
      if (nm === 'input' && k === 'href') return attr;
      const val = a || b || c || '';
      const f = resolveLocal(val, baseDir, rootDir);
      if (!f) return attr;
      try { return `${key}="${dataUri(f)}"`; } catch (_) { return attr; }
    });
  });

  // 5) inline style="" url() beágyazás
  html = html.replace(/\bstyle\s*=\s*"([^"]*)"/gi, (m, css) => `style="${inlineCss(css, baseDir, rootDir).replace(/"/g, '&quot;')}"`);
  html = html.replace(/\bstyle\s*=\s*'([^']*)'/gi, (m, css) => `style='${inlineCss(css, baseDir, rootDir).replace(/'/g, '&#39;')}'`);

  return html;
}

/*
 * Több lapos oldal útvonalválasztója: a helyi .html linkekre lapot vált az iframe-en belül.
 * Két blokk kerül a lap végére:
 *   1) <script type="application/json" data-treeai-pages> – a többi lap (mind beágyazva, tiszta HTML),
 *   2) <script data-treeai-router> – a kis útvonalválasztó. Ez a saját forrását (document.currentScript)
 *      és az adatblokkot is átírja a következő lapba, így a lapváltás után is működik a továbblépés
 *      (akárhányszor, körben is). A router forrása nem tartalmazza a lapokat, ezért nincs körkörösség.
 */
function routerBlocks(map) {
  const json = JSON.stringify(map).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const data = `<script type="application/json" data-treeai-pages="1">${json}<\/script>`;
  const router = `<script data-treeai-router="1">(function(){var ME=document.currentScript;if(!ME)return;var SRC=ME.textContent||'';var PREV=ME.previousElementSibling;var DATA=(PREV&&PREV.textContent)||'{}';var MAP;try{MAP=JSON.parse(DATA);}catch(e){return;}var CL='<'+'/script>';var TAIL='<script type="application/json" data-treeai-pages="1">'+DATA+CL+'<script data-treeai-router="1">'+SRC+CL;function go(f){var h=MAP[f];if(!h)return;try{document.open();document.write(h+TAIL);document.close();if(window.scrollTo)window.scrollTo(0,0);}catch(e){}}document.addEventListener('click',function(e){var t=e.target;var a=t&&t.closest?t.closest('a'):null;if(!a)return;var h=a.getAttribute('href')||'';if(!h||/^(?:[a-z][a-z0-9+.-]*:|\\/\\/|#)/i.test(h))return;var f=h.replace(/^\\.?\\//,'').split('#')[0].split('?')[0];if(!f)f='index.html';if(Object.prototype.hasOwnProperty.call(MAP,f)){e.preventDefault();go(f);}},true);})();<\/script>`;
  return { data, router };
}
function appendToBody(html, snippet) {
  const i = html.toLowerCase().lastIndexOf('</body>');
  if (i >= 0) return html.slice(0, i) + snippet + html.slice(i);
  return html + snippet;
}
/*
 * A közzétett oldalak a treeai-app.web.app címen, egy iframe-ben futnak, így a localStorage-juk
 * közös lenne (minden oldal ugyanazt a tárhelyet látná). Ezzel a kis résszel minden oldal
 * saját névteret kap (ta:<pageId>:), tehát két oldal „napló” kulcsa nem írja felül egymást.
 */
function storageShim(pageId) {
  const id = String(pageId || '').replace(/[^a-z0-9-]/gi, '');
  return `<script data-treeai-storage="1">(function(){try{var P='ta:${id}:';var L=window.localStorage;if(!L)return;var g=L.getItem.bind(L),s=L.setItem.bind(L),r=L.removeItem.bind(L),k=L.key.bind(L);function keys(){var o=[];for(var i=0;i<L.length;i++){var x=k(i);if(x&&x.indexOf(P)===0)o.push(x.slice(P.length));}return o;}var shim={getItem:function(n){return g(P+n);},setItem:function(n,v){s(P+n,String(v));},removeItem:function(n){r(P+n);},clear:function(){keys().forEach(function(n){r(P+n);});},key:function(i){var a=keys();return i>=0&&i<a.length?a[i]:null;}};Object.defineProperty(shim,'length',{get:function(){return keys().length;}});Object.defineProperty(window,'localStorage',{value:shim,configurable:true});}catch(e){}})();<\/script>`;
}
function withShim(html, pageId) {
  const shim = storageShim(pageId);
  const m = /<head\b[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + shim + html.slice(m.index + m[0].length);
  return shim + html;
}

/*
 * buildBundle(dir) → { html, size, sha, pages, files, missing }
 * Egyetlen önálló HTML (minden erőforrás beágyazva), több lappal ha van.
 */
function buildBundle(dir, pageId = '') {
  const root = path.resolve(dir);
  const indexHtml = path.join(root, 'index.html');
  if (!fs.existsSync(indexHtml)) throw new Error('Az oldal mappájában nincs index.html – előbb létre kell hozni a fő lapot.');
  const files = listFiles(root);
  const htmlFiles = files.filter((f) => !f.rel.includes('/') && /\.html?$/i.test(f.rel)).map((f) => f.rel);
  const main = withShim(inlinePage(root, 'index.html', root), pageId);
  const mainBytes = Buffer.byteLength(main, 'utf8');
  if (mainBytes > MAX_BUNDLE_BYTES) {
    throw new Error(`Az oldal túl nagy a közzétételhez (${(mainBytes / 1048576).toFixed(1)} MB, a határ ${(MAX_BUNDLE_BYTES / 1048576).toFixed(0)} MB). Csökkentsd a beágyazott képek/videók méretét.`);
  }
  const others = htmlFiles.filter((f) => f.toLowerCase() !== 'index.html');
  let html = main;
  let pageCount = 1;
  if (others.length) {
    const map = { 'index.html': main };
    let total = mainBytes;
    for (const f of others.slice(0, 24)) {
      try {
        const h = withShim(inlinePage(root, f, root), pageId);
        const b = Buffer.byteLength(h, 'utf8');
        if (total + b > MAX_SITE_BYTES) break;
        map[f] = h; total += b;
      } catch (_) { /* kihagyjuk a hibás lapot */ }
    }
    if (Object.keys(map).length > 1) {
      const blocks = routerBlocks(map);
      html = appendToBody(map['index.html'], blocks.data + blocks.router);
      pageCount = Object.keys(map).length;
    }
  }
  const size = Buffer.byteLength(html, 'utf8');
  return { html, size, sha: sha256(html).slice(0, 24), pages: pageCount, files: files.length, fileList: files.map((f) => f.rel) };
}

/* ------------------------------ darabolás ------------------------------ */
function chunkText(str, maxBytes = CHUNK_BYTES) {
  const s = String(str || '');
  const out = [];
  let pos = 0;
  while (pos < s.length) {
    let end = Math.min(s.length, pos + maxBytes);
    if (Buffer.byteLength(s.slice(pos, end), 'utf8') > maxBytes) {
      let lo = pos + 1; let hi = end;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (Buffer.byteLength(s.slice(pos, mid), 'utf8') <= maxBytes) lo = mid; else hi = mid - 1;
      }
      end = lo;
    }
    if (end < s.length && end > pos + 1 && /[\uD800-\uDBFF]/.test(s[end - 1])) end -= 1;
    out.push(s.slice(pos, end));
    pos = end;
  }
  return out.length ? out : [''];
}
function joinChunks(chunks) { return (chunks || []).slice().sort((a, b) => (Number(a.i) || 0) - (Number(b.i) || 0)).map((c) => String(c.data || '')).join(''); }

/* ------------------------------ Firestore kliens ------------------------------ */
function ensureClient() {
  if (state.client) return state.client;
  if (!state.dataDir) throw new Error('A WebPages tár nincs beállítva.');
  state.client = relay.createClient({
    ...state.relayOptions,
    collection: COLLECTION,
    authFile: path.join(pagesRoot(), '.auth.json')
  });
  return state.client;
}

function friendlyError(err) {
  const msg = String((err && err.message) || err || '');
  if (/PERMISSION_DENIED|permission|403/i.test(msg)) {
    return new Error('A közzétételt a Firestore-szabályok elutasították. A treeaiPages gyűjtemény szabályainak engedniük kell a bejelentkezett (anonim) felhasználónak a saját oldala írását – lásd a README „WebPages” szakaszát.');
  }
  if (/auth|Firebase bejelentkezés|401|400/i.test(msg) && /identitytoolkit|token|bejelentkez/i.test(msg)) {
    return new Error('Nem sikerült a névtelen Firebase-bejelentkezés a közzétételhez: ' + msg);
  }
  if (/Hálózati hiba|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|időtúllépés/i.test(msg)) {
    return new Error('A közzétételhez nincs internetkapcsolat (vagy a Firestore nem érhető el): ' + msg);
  }
  return err instanceof Error ? err : new Error(msg);
}

/* A közzétett oldal tulajdonosjelölője a szinkronkódból (ha van): ezzel az Android app
 * ugyanazokat az oldalakat látja „sajátként”, amelyeket a laptopon közzétettek.
 * A kód maga soha nem kerül fel a szerverre, csak a hash első 24 hex karaktere. */
function ownerTag() {
  try {
    const code = String(require('./notes-sync').getCode() || '').trim();
    if (!code) return '';
    return crypto.createHash('sha256').update('treeai-pages|' + code, 'utf8').digest('hex').slice(0, 24);
  } catch (_) { return ''; }
}
function remoteFields(rec, extra = {}) {
  return {
    id: rec.id,
    title: rec.title,
    description: rec.description || '',
    url: publicUrl(rec.id),
    published: rec.published ? true : false,
    version: Number(rec.version) || 0,
    chunks: Number(rec.chunks) || 0,
    size: Number(rec.size) || 0,
    sha: rec.sha || '',
    uid: rec.uid || '',
    owner: rec.owner || ownerTag(),
    updatedAt: Number(rec.updatedAt) || nowMs(),
    publishedAt: Number(rec.publishedAt) || 0,
    ...extra
  };
}

/*
 * publishPage(id) → a frissen épített csomag feltöltése a Firestore-ba.
 * A darabokat előbb írjuk, utána a leíró dokumentumot (így a betöltő soha nem lát félkész oldalt).
 */
async function publishPage(id, extra = {}) {
  const rec = getPage(id);
  if (!rec) throw new Error('Nincs ilyen oldal: ' + id);
  if (!rec.exists) throw new Error('Az oldal mappája hiányzik: ' + rec.dir);
  const bundle = buildBundle(rec.dir, rec.id);
  const chunks = chunkText(bundle.html, CHUNK_BYTES);
  const client = ensureClient();
  // 0.4.3: kiegészítő mezők (pl. a Játékok stúdió jelölései: kind:'game', genre, mode, emoji, accent…)
  const ex = (extra && typeof extra === 'object') ? { ...extra } : {};
  for (const k of Object.keys(ex)) { if (ex[k] == null) delete ex[k]; else if (typeof ex[k] === 'string') ex[k] = ex[k].slice(0, 200); }
  try {
    await client.ensureToken();
    const uid = (typeof client.uid === 'function' && client.uid()) || '';
    const prevChunks = Number(rec.chunks) || 0;
    for (let i = 0; i < chunks.length; i++) {
      await client.patchDoc(`${COLLECTION}/${rec.id}/chunks`, String(i), { i, data: chunks[i], page: rec.id });
    }
    for (let i = chunks.length; i < prevChunks; i++) {
      try { await client.deleteDoc(`${COLLECTION}/${rec.id}/chunks`, String(i)); } catch (_) { /* ignore */ }
    }
    const now = nowMs();
    const version = (Number(rec.version) || 0) + 1;
    const doc = { ...ex, ...remoteFields({ ...rec, ...ex, published: true, version, chunks: chunks.length, size: bundle.size, sha: bundle.sha, updatedAt: now, publishedAt: rec.publishedAt || now, uid }) };
    await client.patchDoc(COLLECTION, rec.id, doc);
    const idx = readIndex();
    const target = idx.pages.find((p) => p.id === rec.id);
    if (target) {
      Object.assign(target, ex, { published: true, publishedAt: rec.publishedAt || now, version, url: publicUrl(rec.id), size: bundle.size, chunks: chunks.length, sha: bundle.sha, files: bundle.files, uid, updatedAt: now });
      writeIndex(idx);
    }
    emitChanged();
    return { ...getPage(rec.id), ...ex, version, chunks: chunks.length, size: bundle.size, bundlePages: bundle.pages, bundleFiles: bundle.files };
  } catch (err) {
    throw friendlyError(err);
  }
}

async function unpublishPage(id) {
  const rec = getPage(id);
  if (!rec) throw new Error('Nincs ilyen oldal: ' + id);
  const client = ensureClient();
  try {
    await client.ensureToken();
    const uid = (typeof client.uid === 'function' && client.uid()) || rec.uid || '';
    const n = Number(rec.chunks) || 0;
    for (let i = 0; i < n; i++) {
      try { await client.deleteDoc(`${COLLECTION}/${rec.id}/chunks`, String(i)); } catch (_) { /* ignore */ }
    }
    const now = nowMs();
    // a kiegészítő jelölések (pl. kind:'game', gameId, mode…) megmaradnak a visszavonás után is
    const keep = {};
    for (const k of ['kind', 'genre', 'mode', 'emoji', 'accent', 'accent2', 'gameId', 'tdType', 'treedId', 'triangles', 'docId', 'slidesId', 'templateId']) if (rec[k] != null && rec[k] !== '') keep[k] = rec[k];
    await client.patchDoc(COLLECTION, rec.id, remoteFields({ ...rec, published: false, chunks: 0, updatedAt: now, uid }, { published: false, chunks: 0, ...keep }));
    const idx = readIndex();
    const target = idx.pages.find((p) => p.id === rec.id);
    if (target) { target.published = false; target.chunks = 0; target.updatedAt = now; writeIndex(idx); }
    emitChanged();
    return { ...getPage(rec.id), published: false };
  } catch (err) {
    throw friendlyError(err);
  }
}

async function deletePage(id, { remote = true } = {}) {
  const rec = getPage(id);
  if (!rec) throw new Error('Nincs ilyen oldal: ' + id);
  let remoteOk = false; let remoteError = '';
  if (remote && (rec.published || rec.version > 0)) {
    try {
      const client = ensureClient();
      await client.ensureToken();
      const n = Number(rec.chunks) || 0;
      for (let i = 0; i < n; i++) { try { await client.deleteDoc(`${COLLECTION}/${rec.id}/chunks`, String(i)); } catch (_) { /* ignore */ } }
      await client.deleteDoc(COLLECTION, rec.id);
      remoteOk = true;
    } catch (err) { remoteError = (friendlyError(err) || err).message || String(err); }
  }
  removePageLocal(rec.id);
  return { id: rec.id, removed: true, remoteOk, remoteError };
}

/* A közzétett oldal tartalma a Firestore-ból (ellenőrzéshez, teszthez, tartalék előnézethez). */
async function fetchPublished(id) {
  const client = ensureClient();
  await client.ensureToken();
  const res = await client.fsFetch('GET', client.pathUrl(COLLECTION) + '/' + encodeURIComponent(id));
  if (res.status === 404) return null;
  if (res.status !== 200) throw friendlyError(new Error(`Firestore hiba (${res.status}): ${String(res.text || '').slice(0, 200)}`));
  const doc = JSON.parse(res.text || '{}');
  const fields = doc.fields || {};
  const meta = {};
  for (const [k, v] of Object.entries(fields)) meta[k] = relay.fromFsValue ? relay.fromFsValue(v) : (v.stringValue != null ? v.stringValue : v.integerValue != null ? Number(v.integerValue) : v.booleanValue != null ? v.booleanValue : null);
  const chunks = [];
  const listRes = await client.listPath(`${COLLECTION}/${id}/chunks`, { pageSize: 100, maxPages: 10 });
  for (const c of listRes || []) chunks.push({ i: Number(c.i) || 0, data: String(c.data || '') });
  return { meta, html: joinChunks(chunks), chunks: chunks.length };
}

/* Az oldal teljes állapota a felületnek. */
function getState() {
  return {
    ok: true,
    root: state.dataDir ? pagesRoot() : '',
    siteBase: SITE_BASE,
    pagesRoute: PAGES_ROUTE,
    pages: listPages().map((p) => ({ ...p, url: p.published ? (p.url || publicUrl(p.id)) : '', draftUrl: '' }))
  };
}

/* --------------- 0.5.1 szinkron: az oldalak nyilvántartása (a munkamappa nélkül) ---------------
 * Csak a metaadatok utaznak (cím, leírás, állapot, URL, verzió); a HTML/CSS/JS fájlok nem.
 * A közzétett oldal tartalma a tárhelyen van, ezért a másik eszközről felvett oldal
 * „nincs helyben” jelöléssel, de a közzétett URL-jével jelenik meg. */
const SYNC_FIELDS = ['id', 'title', 'description', 'createdAt', 'published', 'publishedAt', 'version', 'url', 'size', 'chunks', 'sha', 'uid', 'files', 'kind', 'genre', 'mode', 'emoji', 'accent', 'accent2', 'gameId'];
function syncList() {
  return readIndex().pages.map((p) => {
    const n = normalizeRecord(p);
    const data = {};
    for (const k of SYNC_FIELDS) data[k] = n[k];
    return { id: n.id, updatedAt: Number(n.updatedAt) || Number(n.createdAt) || 0, data };
  }).filter((r) => !!r.id);
}
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const id = String(rec.id);
  const idx = readIndex();
  const i = idx.pages.findIndex((p) => p.id === id);
  const incoming = {};
  for (const k of SYNC_FIELDS) if (rec[k] !== undefined) incoming[k] = rec[k];
  const merged = normalizeRecord({ ...(i >= 0 ? idx.pages[i] : {}), ...incoming, id });
  if (Number(rec.updatedAt) > 0) merged.updatedAt = Math.max(Number(merged.updatedAt) || 0, Number(rec.updatedAt));
  if (i >= 0) idx.pages[i] = merged; else idx.pages.push(merged);
  writeIndex(idx);
  emitChanged();
  return true;
}
function syncDel(id) {
  const idx = readIndex();
  const i = idx.pages.findIndex((p) => p.id === String(id));
  if (i < 0) return false;
  idx.pages.splice(i, 1);
  writeIndex(idx);
  emitChanged();
  return true;
}
module.exports = {
  init, createPage, listPages, getPage, findPage, updatePageMeta, removePageLocal,
  buildBundle, chunkText, joinChunks, publishPage, unpublishPage, deletePage, fetchPublished, getState,
  publicUrl, slugify, starterHtml, pagesRoot, syncList, syncPut, syncDel, _build: { inlinePage, inlineCss, routerBlocks, dataUri, listFiles, storageShim, withShim }
};
