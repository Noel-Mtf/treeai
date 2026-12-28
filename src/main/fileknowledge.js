'use strict';
/*
 * TreeAI – Fájltudás (File Knowledge)
 * -----------------------------------
 * Közös, minden TreeBit és TreeByte chat számára elérhető fájltár. Nem azonos
 * az ügynökök saját memóriájával, a munkaterületükkel és a tudásbázissal (RAG):
 *   - a felhasználó fájlokat tölt fel ide (vagy a panelen szerkeszti őket),
 *   - az AI az fk_list / fk_read / fk_write eszközökkel olvashatja és szerkesztheti,
 *   - a fájlok a <dataDir>/file-knowledge mappában élnek.
 */
const fs = require('fs');
const path = require('path');
const { getPaths } = require('./config');
const store = require('./store');

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.py', '.csv', '.log', '.xml', '.yml', '.yaml', '.ini', '.cfg', '.toml', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.gitignore', '.env', '.tsv', '.srt', '.vtt', '.rtf']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
const MAX_IMPORT = 80 * 1024 * 1024;
const MAX_TEXT = 2 * 1024 * 1024;

function dir() {
  const d = path.join(getPaths().dataDir, 'file-knowledge');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function kindFor(name) {
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'other';
}

function sanitize(name) {
  return String(name || 'fajl').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'fajl';
}

function uniqueDest(d, name) {
  const safe = sanitize(name);
  const ext = path.extname(safe);
  const base = path.basename(safe, ext);
  let candidate = safe;
  let i = 1;
  while (fs.existsSync(path.join(d, candidate))) candidate = `${base}-${i++}${ext}`;
  return path.join(d, candidate);
}

/* Útvonal feloldása a Fájltudás mappán belül (alkönyvtár is lehet). */
function resolve(rel) {
  const root = dir();
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean) throw new Error('Adj meg egy fájlnevet.');
  const abs = path.resolve(root, clean);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('Érvénytelen útvonal.');
  if (abs === root) throw new Error('Érvénytelen útvonal.');
  return { root, abs, rel: path.relative(root, abs).split(path.sep).join('/') };
}

function meta(abs, rel) {
  const stat = fs.statSync(abs);
  const name = path.basename(abs);
  return {
    path: rel, name, size: stat.size, modified: stat.mtime.toISOString(),
    kind: kindFor(name), ext: path.extname(name).toLowerCase()
  };
}

function isBinaryFile(abs) {
  try {
    const fd = fs.openSync(abs, 'r');
    const buf = Buffer.alloc(2048);
    const n = fs.readSync(fd, buf, 0, 2048, 0);
    fs.closeSync(fd);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
    return false;
  } catch (_) { return true; }
}

function walk(d, base, out, depth) {
  let entries;
  try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
  entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= 800) return;
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const full = path.join(d, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (depth < 4) walk(full, base, out, depth + 1);
    } else if (entry.isFile()) {
      try { out.push(meta(full, rel)); } catch (_) { /* ignore */ }
    }
  }
}

function list() {
  const out = [];
  walk(dir(), dir(), out, 0);
  return out;
}

function read(rel) {
  const { abs, rel: clean } = resolve(rel);
  if (!fs.existsSync(abs)) throw new Error('A fájl nem található a Fájltudásban.');
  const stat = fs.statSync(abs);
  if (!stat.isFile()) throw new Error('Ez egy mappa.');
  const m = meta(abs, clean);
  if (m.kind === 'image' && stat.size <= 10 * 1024 * 1024) {
    const ext = m.ext;
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.svg' ? 'image/svg+xml' : ext === '.bmp' ? 'image/bmp' : 'image/jpeg';
    return { ...m, mime, dataUrl: `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`, text: '' };
  }
  if (m.kind === 'pdf') {
    return { ...m, mime: 'application/pdf', text: '', note: 'PDF – szövegként nem szerkeszthető, az AI az ocr_file eszközzel olvashatja.' };
  }
  if (!isBinaryFile(abs) && stat.size <= MAX_TEXT * 2) {
    return { ...m, mime: 'text/plain', text: fs.readFileSync(abs, 'utf8') };
  }
  return { ...m, text: '', note: 'Bináris fájl – szövegként nem szerkeszthető.' };
}

/* Szöveges fájl létrehozása vagy felülírása. */
function write(rel, content) {
  const { abs, rel: clean } = resolve(rel);
  const text = content === undefined || content === null ? '' : String(content);
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT) throw new Error('A fájl tartalma túl nagy (max 2 MB szöveg).');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
  return meta(abs, clean);
}

function create(name, content = '') {
  const root = dir();
  const dest = uniqueDest(root, name || 'jegyzet.md');
  fs.writeFileSync(dest, String(content || ''), 'utf8');
  return meta(dest, path.relative(root, dest).split(path.sep).join('/'));
}

function remove(rel) {
  const { abs } = resolve(rel);
  if (!fs.existsSync(abs)) throw new Error('A fájl nem található.');
  fs.rmSync(abs, { recursive: true, force: true });
  return true;
}

function importBuffer(name, data) {
  const root = dir();
  const buf = Buffer.from(data || []);
  if (buf.length > MAX_IMPORT) throw new Error('A fájl túl nagy (max 80 MB).');
  const dest = uniqueDest(root, name || 'fajl');
  fs.writeFileSync(dest, buf);
  return meta(dest, path.relative(root, dest).split(path.sep).join('/'));
}

function importPaths(srcPaths) {
  const root = dir();
  const out = [];
  for (const src of Array.isArray(srcPaths) ? srcPaths : []) {
    try {
      const stat = fs.statSync(src);
      if (!stat.isFile()) continue;
      if (stat.size > MAX_IMPORT) continue;
      const dest = uniqueDest(root, path.basename(src));
      fs.copyFileSync(src, dest);
      out.push(meta(dest, path.relative(root, dest).split(path.sep).join('/')));
    } catch (_) { /* kihagyjuk */ }
  }
  return out;
}

/* Egyszerű keresés név és (szöveges fájloknál) tartalom szerint. */
function search(query, limit = 20) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const hits = [];
  for (const f of list()) {
    let where = '';
    let snippet = '';
    if (f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) { where = 'name'; snippet = f.path; }
    else if (f.kind === 'text' && f.size <= MAX_TEXT * 2) {
      try {
        const text = fs.readFileSync(resolve(f.path).abs, 'utf8');
        const idx = text.toLowerCase().indexOf(q);
        if (idx >= 0) {
          where = 'content';
          snippet = text.slice(Math.max(0, idx - 40), idx + q.length + 60).replace(/\s+/g, ' ').trim();
        }
      } catch (_) { /* ignore */ }
    }
    if (where) hits.push({ ...f, where, snippet });
    if (hits.length >= limit) break;
  }
  return hits;
}

function humanSize(n) {
  if (n === null || n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/* A rendszerpromptba kerülő rövid összefoglaló a közös Fájltudásról. */
function contextSummary(maxFiles = 40) {
  const files = list();
  if (!files.length) return 'A közös Fájltudás jelenleg üres. Ha a felhasználó fájlt kér ide, az fk_write eszközzel hozható létre.';
  const lines = files.slice(0, maxFiles).map((f) => `- ${f.path} (${humanSize(f.size)}${f.kind === 'text' ? ', szöveg' : f.kind === 'image' ? ', kép' : f.kind === 'pdf' ? ', PDF' : ''})`);
  if (files.length > maxFiles) lines.push(`- … és még ${files.length - maxFiles} fájl`);
  return lines.join('\n');
}

/* A teljes szöveges tartalom az fk_read számára (korlátozott hosszal). */
function readForTool(rel, maxChars = 60000) {
  const f = read(rel);
  if (f.kind === 'text') {
    const text = String(f.text || '');
    return { ...f, text: text.length > maxChars ? `${text.slice(0, maxChars)}\n… (a fájl hosszabb, a megjelenített rész ${maxChars} karakter)` : text };
  }
  return f;
}

module.exports = {
  dir, list, read, write, create, remove, importBuffer, importPaths, search, resolve,
  contextSummary, readForTool, humanSize, kindFor
};
