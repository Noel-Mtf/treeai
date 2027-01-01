'use strict';
/* Projektek (0.3.9): a Fájlok panelen több projekt (gép mappái) kezelhetők, mappafával.
 * A projektek listája a dataDir/projects.json fájlban él; az aktív projektet a fájl-eszközök
 * (list_projects, open_project, list_project_files) és a felület is látja. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

let file = null;
let projects = [];
let activeId = null;
let emitFn = () => {};

const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.cache', '.idea', '.vscode', 'dist', 'build', 'out', 'release', 'target', '.gradle', '.kotlin', '.dart_tool', 'Pods']);
const KIND_BY_EXT = {
  txt: 'text', log: 'text', md: 'markdown', markdown: 'markdown', json: 'json', xml: 'text', yaml: 'text', yml: 'text', toml: 'text', ini: 'text',
  js: 'code', mjs: 'code', cjs: 'code', ts: 'code', jsx: 'code', tsx: 'code', css: 'code', scss: 'code', html: 'code', htm: 'code', vue: 'code', svelte: 'code',
  py: 'code', kt: 'code', java: 'code', c: 'code', cpp: 'code', h: 'code', cs: 'code', go: 'code', rs: 'code', php: 'code', rb: 'code', sh: 'code', bat: 'code', ps1: 'code', sql: 'code',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', ico: 'image', avif: 'image', svg: 'image',
  pdf: 'pdf',
  docx: 'document', doc: 'document', rtf: 'document', odt: 'document',
  xlsx: 'spreadsheet', xls: 'spreadsheet', csv: 'spreadsheet', tsv: 'spreadsheet',
  pptx: 'presentation',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio', aac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', avi: 'video', mkv: 'video', ogv: 'video', m4v: 'video',
  zip: 'archive', rar: 'archive', '7z': 'archive'
};
function kindOfName(name) {
  const ext = path.extname(String(name || '')).toLowerCase().replace(/^\./, '');
  return KIND_BY_EXT[ext] || 'binary';
}
function nowIso() { return new Date().toISOString(); }
function init(opts = {}) {
  if (opts.dataDir) {
    file = path.join(opts.dataDir, 'projects.json');
    try { fs.mkdirSync(opts.dataDir, { recursive: true }); } catch (_) { /* ignore */ }
  }
  if (opts.emit) emitFn = opts.emit;
  projects = []; activeId = null;
  if (file && fs.existsSync(file)) {
    try {
      const raw = store.readJson(file, null) || {};
      const list = Array.isArray(raw.projects) ? raw.projects : [];
      projects = list.filter((p) => p && p.path && p.id).map((p) => ({ id: p.id, name: p.name || path.basename(p.path), path: p.path, addedAt: p.addedAt || nowIso(), updatedAt: p.updatedAt || p.addedAt || nowIso() }));
      if (raw.activeId === null) activeId = null;
      else activeId = raw.activeId && projects.some((p) => p.id === raw.activeId) ? raw.activeId : (projects[0] ? projects[0].id : null);
    } catch (err) { console.error('[projects] betöltési hiba:', err.message || err); }
  }
}
function save() {
  if (!file) return;
  try { store.writeJson(file, { version: 1, projects, activeId }); } catch (err) { console.error('[projects] mentési hiba:', err.message || err); }
}
function changed() { try { emitFn('projects:changed', publicState()); } catch (_) { /* ignore */ } }
function publicProject(p) {
  let exists = false;
  try { exists = fs.existsSync(p.path) && fs.statSync(p.path).isDirectory(); } catch (_) { exists = false; }
  return { id: p.id, name: p.name, path: p.path, addedAt: p.addedAt, updatedAt: p.updatedAt || p.addedAt, exists };
}
function publicState() { return { projects: projects.map(publicProject), activeId: activeId && projects.some((p) => p.id === activeId) ? activeId : null }; }
function list() { return projects.map(publicProject); }
function get(id) { return projects.find((p) => p.id === id) || null; }
function getActive() { const p = activeId ? get(activeId) : null; if (!p) return null; try { if (!fs.existsSync(p.path)) return null; } catch (_) { return null; } return p; }
function normDir(dir) {
  const abs = path.resolve(String(dir || ''));
  let real = abs;
  try { real = fs.realpathSync(abs); } catch (_) { /* marad az abs */ }
  return real;
}
function add(dir, { name = '', activate = true } = {}) {
  const raw = String(dir || '').trim();
  if (!raw) return { ok: false, error: 'Nincs megadva mappa.' };
  let abs; try { abs = normDir(raw); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  let st; try { st = fs.statSync(abs); } catch (_) { return { ok: false, error: `A mappa nem található: ${raw}` }; }
  if (!st.isDirectory()) return { ok: false, error: 'A megadott útvonal nem mappa.' };
  const existing = projects.find((p) => { try { return normDir(p.path) === abs; } catch (_) { return p.path === abs; } });
  if (existing) { if (activate && activeId !== existing.id) { const prev = get(activeId); if (prev) prev.updatedAt = nowIso(); activeId = existing.id; existing.updatedAt = nowIso(); } save(); changed(); return { ok: true, project: publicProject(existing), existed: true }; }
  const p = { id: `proj_${crypto.randomBytes(4).toString('hex')}`, name: String(name || '').trim() || path.basename(abs) || abs, path: abs, addedAt: nowIso(), updatedAt: nowIso() };
  projects.push(p);
  if (activate || !activeId) { const prev = get(activeId); if (prev) prev.updatedAt = nowIso(); activeId = p.id; }
  save(); changed();
  return { ok: true, project: publicProject(p) };
}
function remove(id) {
  const i = projects.findIndex((p) => p.id === id);
  if (i < 0) return { ok: false, error: 'Nincs ilyen projekt.' };
  projects.splice(i, 1);
  if (activeId === id) { activeId = projects[0] ? projects[0].id : null; const next = get(activeId); if (next) next.updatedAt = nowIso(); }
  save(); changed();
  return { ok: true };
}
function rename(id, name) {
  const p = get(id); if (!p) return { ok: false, error: 'Nincs ilyen projekt.' };
  const n = String(name || '').trim(); if (!n) return { ok: false, error: 'A név nem lehet üres.' };
  p.name = n; p.updatedAt = nowIso(); save(); changed();
  return { ok: true, project: publicProject(p) };
}
function setActive(id) {
  if (id === null || id === '' || id === undefined) { activeId = null; save(); changed(); return { ok: true }; }
  const p = get(id); if (!p) return { ok: false, error: 'Nincs ilyen projekt.' };
  if (activeId !== p.id) { const prev = get(activeId); if (prev) prev.updatedAt = nowIso(); activeId = p.id; p.updatedAt = nowIso(); }
  save(); changed();
  return { ok: true, project: publicProject(p) };
}
function safeJoin(root, rel) {
  const raw = String(rel || '');
  // A projekten belüli relatív útvonal kell; abszolút út (pl. /etc/passwd vagy C:\...) nem megengedett.
  if (raw && /^([a-zA-Z]:|[\\/])/.test(raw)) return null;
  const r = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const abs = path.resolve(root, r);
  const rootNorm = path.resolve(root);
  if (abs !== rootNorm && !abs.startsWith(rootNorm + path.sep)) return null;
  return abs;
}
/* Mappafa: mappák és fájlok, mélység- és darabszám-korláttal. */
function tree(id, { rel = '', maxDepth = 6, maxEntries = 1500, includeSkipped = false } = {}) {
  const p = get(id);
  if (!p) return { ok: false, error: 'Nincs ilyen projekt.' };
  const root = p.path;
  if (!fs.existsSync(root)) return { ok: false, error: `A projekt mappája nem található: ${root}` };
  const start = safeJoin(root, rel);
  if (!start) return { ok: false, error: 'Érvénytelen útvonal.' };
  let count = 0; let truncated = false;
  const walk = (dir, depth) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; }
    list.sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name, 'hu'));
    const out = [];
    for (const entry of list) {
      if (count >= maxEntries) { truncated = true; break; }
      if (entry.name.startsWith('.') && !includeSkipped) continue;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name) && !includeSkipped) continue;
      const abs = path.join(dir, entry.name);
      const relPath = path.relative(root, abs).split(path.sep).join('/');
      if (entry.isDirectory()) {
        count++;
        const node = { name: entry.name, rel: relPath, path: abs, dir: true, children: depth < maxDepth ? walk(abs, depth + 1) : [] };
        if (depth >= maxDepth) node.more = true;
        out.push(node);
      } else if (entry.isFile()) {
        let st; try { st = fs.statSync(abs); } catch (_) { continue; }
        count++;
        out.push({ name: entry.name, rel: relPath, path: abs, dir: false, size: st.size, mtime: st.mtimeMs, ext: path.extname(entry.name).toLowerCase(), kind: kindOfName(entry.name) });
      }
    }
    return out;
  };
  const children = walk(start, 0);
  return { ok: true, project: publicProject(p), root, rel: String(rel || '').replace(/\\/g, '/').replace(/^\/+/, ''), children, truncated, count };
}
function resolveInProject(id, rel) {
  const p = id ? get(id) : getActive();
  if (!p) return { ok: false, error: 'Nincs aktív projekt. Adj hozzá egy mappát a Fájlok panelen, vagy használj abszolút útvonalat.' };
  const abs = safeJoin(p.path, rel);
  if (!abs) return { ok: false, error: 'Az útvonal a projekten kívülre mutat.' };
  return { ok: true, abs, project: p };
}

/* --------------- 0.5.1 szinkron: a projektek nyilvántartása (eszközönként) ---------------
 * A mappa útvonala csak az adott gépen értelmezhető, ezért a szinkronban a projekt neve,
 * útvonala és az aktív jelölő megy át; a másik eszköz rekordját a szinkronmotor a
 * „Más eszközről” tárolóba teszi (nem lesz helyi projekt). */
function msOfIso(v) { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; }
function syncList() {
  return projects.map((p) => ({
    id: p.id,
    updatedAt: msOfIso(p.updatedAt || p.addedAt) || Date.now(),
    data: { name: p.name, path: p.path, addedAt: p.addedAt || '', device: 'desktop', active: p.id === activeId }
  }));
}
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const id = String(rec.id);
  const at = Number(rec.updatedAt) > 0 ? new Date(Number(rec.updatedAt)).toISOString() : nowIso();
  const name = String(rec.name || '').trim().slice(0, 200);
  const p = projects.find((x) => x.id === id);
  if (p) {
    if (name) p.name = name;
    if (typeof rec.path === 'string' && rec.path && p.path !== rec.path) p.path = rec.path;
    p.updatedAt = at;
  } else {
    const added = String(rec.path || '').trim();
    if (!added) return false;
    projects.push({ id, name: name || path.basename(added) || added, path: added, addedAt: rec.addedAt || at, updatedAt: at });
  }
  if (rec.active === true && activeId !== id && projects.some((x) => x.id === id)) activeId = id;
  save(); changed();
  return true;
}
function syncDel(id) {
  const i = projects.findIndex((p) => p.id === String(id));
  if (i < 0) return false;
  projects.splice(i, 1);
  if (activeId === String(id)) activeId = projects[0] ? projects[0].id : null;
  save(); changed();
  return true;
}
module.exports = { init, list, get, getActive, add, remove, rename, setActive, publicState, tree, safeJoin, resolveInProject, kindOfName, kindOfExt: kindOfName, syncList, syncPut, syncDel };
