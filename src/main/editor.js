'use strict';
/*
 * TreeAI – Szerkesztő („+ File”)
 * ------------------------------
 * A jobb oldali sáv „+ File” gombjával (és a bal oldalsáv „+ File” gombjával) megnyitható
 * szövegszerkesztő dokumentumtára. Nem a Fájltudás és nem a munkaterület: itt a felhasználó
 * bármit írhat, majd a gépre bárhová, bármilyen névvel és kiterjesztéssel elmentheti.
 *
 *   - A dokumentumok a főfolyamatban élnek (id, path, content, saved, undo, redo), így az AI
 *     eszközök (editor_list / editor_read / editor_edit / editor_write / editor_save)
 *     ugyanazt a példányt látják, amit a felhasználó a panelen.
 *   - A visszavonás (undo/redo) közös: a gépelés és az AI szerkesztései is ugyanabba a verembe kerülnek.
 *   - A nyitott dokumentumok a <dataDir>/editor-docs.json fájlba mentődnek, hogy újraindítás után is meglegyenek.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { getPaths } = require('./config');

const MAX_DOC = 4 * 1024 * 1024; // 4 MB szöveg
const MAX_UNDO = 100;
const COALESCE_MS = 1200; // ennyin belüli gépelés egy undo lépésnek számít
const DEFAULT_NAME = 'nincs-nev.txt';

const LANG = [
  ['.js', 'JavaScript'], ['.mjs', 'JavaScript'], ['.cjs', 'JavaScript'], ['.jsx', 'JavaScript (JSX)'],
  ['.ts', 'TypeScript'], ['.tsx', 'TypeScript (TSX)'], ['.json', 'JSON'], ['.jsonc', 'JSON'],
  ['.html', 'HTML'], ['.htm', 'HTML'], ['.css', 'CSS'], ['.scss', 'SCSS'], ['.less', 'Less'],
  ['.md', 'Markdown'], ['.markdown', 'Markdown'], ['.txt', 'Szöveg'], ['.rtf', 'RTF'],
  ['.py', 'Python'], ['.java', 'Java'], ['.cs', 'C#'], ['.cpp', 'C++'], ['.cc', 'C++'], ['.c', 'C'], ['.h', 'C fejléc'],
  ['.go', 'Go'], ['.rs', 'Rust'], ['.php', 'PHP'], ['.rb', 'Ruby'], ['.swift', 'Swift'], ['.kt', 'Kotlin'],
  ['.sh', 'Shell'], ['.bash', 'Shell'], ['.bat', 'Batch'], ['.cmd', 'Batch'], ['.ps1', 'PowerShell'],
  ['.sql', 'SQL'], ['.xml', 'XML'], ['.svg', 'SVG'], ['.yml', 'YAML'], ['.yaml', 'YAML'], ['.ini', 'INI'],
  ['.cfg', 'Konfiguráció'], ['.conf', 'Konfiguráció'], ['.toml', 'TOML'], ['.csv', 'CSV'], ['.tsv', 'TSV'],
  ['.log', 'Napló'], ['.env', 'Környezeti változók'], ['.gitignore', 'Git'], ['.vue', 'Vue'], ['.svelte', 'Svelte']
];

let docs = null;
let persistTimer = null;

function nowIso() { return new Date().toISOString(); }
function newId() { return `doc_${crypto.randomBytes(6).toString('hex')}`; }

function langFor(name) {
  const base = path.basename(String(name || '')).toLowerCase();
  if (base === '.gitignore' || base === '.env') return base === '.env' ? 'Környezeti változók' : 'Git';
  const ext = path.extname(base);
  const hit = LANG.find(([e]) => e === ext);
  if (hit) return hit[1];
  return ext ? ext.slice(1).toUpperCase() : 'Szöveg';
}

function storeFile() { return path.join(getPaths().dataDir, 'editor-docs.json'); }

function normalizeLoaded(d) {
  return {
    id: typeof d.id === 'string' && d.id ? d.id : newId(),
    path: typeof d.path === 'string' && d.path ? d.path : null,
    name: typeof d.name === 'string' && d.name ? d.name : DEFAULT_NAME,
    content: typeof d.content === 'string' ? d.content : '',
    saved: typeof d.saved === 'string' ? d.saved : null,
    rev: Number(d.rev) || 1,
    createdAt: d.createdAt || nowIso(),
    updatedAt: d.updatedAt || nowIso(),
    savedMtimeMs: Number(d.savedMtimeMs) || 0,
    undo: [], redo: [], lastInputAt: 0
  };
}

function ensureLoaded() {
  if (docs) return docs;
  docs = [];
  try {
    if (fs.existsSync(storeFile())) {
      const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
      if (raw && Array.isArray(raw.docs)) docs = raw.docs.filter((d) => d && typeof d.content === 'string').map(normalizeLoaded);
    }
  } catch (_) { docs = []; }
  return docs;
}

function persistNow() {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  if (!docs) return;
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    const out = { version: 1, savedAt: nowIso(), docs: docs.map((d) => ({ id: d.id, path: d.path, name: d.name, content: d.content, saved: d.saved, rev: d.rev, createdAt: d.createdAt, updatedAt: d.updatedAt, savedMtimeMs: d.savedMtimeMs })) };
    fs.writeFileSync(storeFile(), JSON.stringify(out), 'utf8');
  } catch (_) { /* a mentés hibája nem törheti el a szerkesztőt */ }
}
function persist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; persistNow(); }, 300);
  if (persistTimer.unref) persistTimer.unref();
}

function countLines(text) {
  const s = String(text == null ? '' : text);
  if (!s) return 1;
  return s.split('\n').length;
}
function isDirty(d) { return d.path ? d.content !== d.saved : !!(d.content && d.content.length); }

function summary(d) {
  return {
    id: d.id, name: d.name, path: d.path, dirty: isDirty(d), rev: d.rev,
    lang: langFor(d.name), lines: countLines(d.content), chars: d.content.length,
    updatedAt: d.updatedAt, createdAt: d.createdAt, canUndo: d.undo.length > 0, canRedo: d.redo.length > 0
  };
}
function full(d) {
  return { ...summary(d), content: d.content, saved: d.saved, savedMtimeMs: d.savedMtimeMs };
}
function list() { return ensureLoaded().map(summary); }
function find(id) { return ensureLoaded().find((d) => d.id === id) || null; }
function findByPath(abs) { return ensureLoaded().find((d) => d.path && samePath(d.path, abs)) || null; }
function samePath(a, b) {
  const norm = (p) => { let r = path.resolve(p); if (process.platform === 'win32' || process.platform === 'darwin') r = r.toLowerCase(); return r; };
  return norm(a) === norm(b);
}

function defaultDir() {
  try {
    const home = os.homedir();
    for (const name of ['Documents', 'Dokumentumok', 'Asztal', 'Desktop']) {
      const p = path.join(home, name);
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
    }
    return home;
  } catch (_) { return os.tmpdir(); }
}

function quickDirs() {
  const home = os.homedir();
  const out = [];
  const add = (label, p) => { try { if (fs.existsSync(p) && fs.statSync(p).isDirectory() && !out.some((x) => x.dir === p)) out.push({ label, dir: p }); } catch (_) { /* ignore */ } };
  add('Dokumentumok', path.join(home, 'Documents')); add('Dokumentumok', path.join(home, 'Dokumentumok'));
  add('Asztal', path.join(home, 'Desktop')); add('Asztal', path.join(home, 'Asztal'));
  add('Letöltések', path.join(home, 'Downloads')); add('Letöltések', path.join(home, 'Letöltések'));
  out.push({ label: 'Otthoni mappa', dir: home });
  return out;
}

function expand(target) {
  let p = String(target || '').trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  if (!p) return '';
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
  if (!path.isAbsolute(p)) p = path.join(defaultDir(), p);
  return path.resolve(p);
}

function isBinaryBuffer(buf) {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i++) if (buf[i] === 0) return true;
  return false;
}

function suggestPath(id, name) {
  const d = id ? find(id) : null;
  let nm = String(name || (d && d.name) || DEFAULT_NAME).trim() || DEFAULT_NAME;
  nm = nm.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!/\.[a-z0-9]{1,10}$/i.test(nm) && nm !== '.env') nm += '.txt';
  return path.join(defaultDir(), nm);
}

/* ------------------------------- műveletek ------------------------------- */

function create({ name, content = '', path: target = null } = {}) {
  ensureLoaded();
  let nm = String(name || '').trim() || DEFAULT_NAME;
  let abs = null;
  if (target) { abs = expand(target); nm = path.basename(abs); }
  nm = nm.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!/\.[a-z0-9]{1,10}$/i.test(nm) && nm !== '.env' && !abs) nm += '.txt';
  const text = String(content == null ? '' : content).slice(0, MAX_DOC);
  const d = normalizeLoaded({ id: newId(), path: abs, name: nm, content: text, saved: abs ? '' : null, rev: 1 });
  d.createdAt = d.updatedAt = nowIso();
  docs.unshift(d);
  persist();
  return full(d);
}

function open(target) {
  ensureLoaded();
  const abs = expand(target);
  if (!abs) throw new Error('Adj meg egy fájlútvonalat.');
  const existing = findByPath(abs);
  if (existing) return { doc: full(existing), alreadyOpen: true };
  let stat;
  try { stat = fs.statSync(abs); } catch (_) { throw new Error(`A fájl nem található: ${abs}`); }
  if (stat.isDirectory()) throw new Error('Ez egy mappa, nem fájl. Adj meg egy fájlnevet is.');
  if (stat.size > MAX_DOC) throw new Error(`A fájl túl nagy a szerkesztőhöz (${(stat.size / 1024 / 1024).toFixed(1)} MB). A legnagyobb megengedett méret 4 MB.`);
  const buf = fs.readFileSync(abs);
  if (isBinaryBuffer(buf)) throw new Error('Ez egy bináris fájl (pl. kép vagy dokumentum), a szövegszerkesztő nem tudja megnyitni.');
  const text = buf.toString('utf8');
  const d = normalizeLoaded({ id: newId(), path: abs, name: path.basename(abs), content: text, saved: text, savedMtimeMs: stat.mtimeMs });
  d.createdAt = d.updatedAt = nowIso();
  docs.unshift(d);
  persist();
  return { doc: full(d), alreadyOpen: false };
}

function pushUndo(d, label) {
  d.undo.push({ content: d.content, label: label || 'Módosítás' });
  if (d.undo.length > MAX_UNDO) d.undo.shift();
  d.redo = [];
}

function setContent(id, content, { label = 'Gépelés', coalesce = true } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  const text = String(content == null ? '' : content);
  if (text.length > MAX_DOC) throw new Error('A dokumentum túl nagy (max. 4 MB).');
  if (text === d.content) return { changed: false, doc: full(d) };
  const now = Date.now();
  const canCoalesce = coalesce && d.lastInputAt && (now - d.lastInputAt) < COALESCE_MS && d.undo.length && d.undo[d.undo.length - 1].label === label;
  if (!canCoalesce) pushUndo(d, label);
  d.content = text;
  d.rev += 1;
  d.updatedAt = nowIso();
  d.lastInputAt = now;
  persist();
  return { changed: true, doc: full(d) };
}

function undo(id) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  if (!d.undo.length) return { changed: false, doc: full(d) };
  const prev = d.undo.pop();
  d.redo.push({ content: d.content, label: prev.label });
  d.content = prev.content;
  d.rev += 1; d.updatedAt = nowIso(); d.lastInputAt = 0;
  persist();
  return { changed: true, doc: full(d), label: prev.label };
}

function redo(id) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  if (!d.redo.length) return { changed: false, doc: full(d) };
  const next = d.redo.pop();
  d.undo.push({ content: d.content, label: next.label });
  d.content = next.content;
  d.rev += 1; d.updatedAt = nowIso(); d.lastInputAt = 0;
  persist();
  return { changed: true, doc: full(d), label: next.label };
}

function writeToDisk(abs, content) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return fs.statSync(abs).mtimeMs;
}

function checkConflict(d, abs, force) {
  if (force) return null;
  if (!d.path || !samePath(d.path, abs)) return null; // új útvonal: nincs ütközés
  if (!fs.existsSync(abs)) return null;
  try {
    const stat = fs.statSync(abs);
    if (stat.size > MAX_DOC) return null;
    const buf = fs.readFileSync(abs);
    if (isBinaryBuffer(buf)) return null;
    const disk = buf.toString('utf8');
    if (d.saved !== null && disk !== d.saved && disk !== d.content) {
      return 'A fájl időközben módosult a lemezen (más programban). Ha felülírod, elvesznek az ottani változások. Válaszd a „Felülírás” lehetőséget, ha ezt szeretnéd, vagy mentsd más néven.';
    }
  } catch (_) { /* nem olvasható: nincs ütközés-ellenőrzés */ }
  return null;
}

function save(id, { force = false } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  if (!d.path) return { ok: false, needPath: true, error: 'A dokumentumnak még nincs útvonala. Válaszd a „Mentés másként” lehetőséget.' };
  const conflict = checkConflict(d, d.path, force);
  if (conflict) return { ok: false, conflict: true, error: conflict };
  const mtime = writeToDisk(d.path, d.content);
  d.saved = d.content;
  d.savedMtimeMs = mtime;
  d.rev += 1; d.updatedAt = nowIso(); d.lastInputAt = 0;
  persist();
  return { ok: true, doc: full(d) };
}

function saveAs(id, target, { force = false } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  const raw = String(target || '').trim();
  if (!raw) return { ok: false, error: 'Adj meg egy fájlnevet vagy útvonalat.' };
  let abs = expand(raw);
  try {
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return { ok: false, error: 'Ez egy mappa. Adj meg fájlnevet is (pl. mappa\\jegyzet.md).' };
  } catch (_) { /* ignore */ }
  if (path.basename(abs).replace(/[<>:"|?*]/g, '') === '') return { ok: false, error: 'Érvénytelen fájlnév.' };
  if (fs.existsSync(abs) && !(d.path && samePath(d.path, abs))) {
    // más meglévő fájl felülírása: kérjünk megerősítést
    if (!force) return { ok: false, exists: true, path: abs, error: `A(z) „${path.basename(abs)}” fájl már létezik ezen a helyen: ${path.dirname(abs)}. Felülírod?` };
  } else {
    const conflict = checkConflict(d, abs, force);
    if (conflict) return { ok: false, conflict: true, error: conflict };
  }
  let mtime;
  try { mtime = writeToDisk(abs, d.content); } catch (err) { return { ok: false, error: `Nem sikerült írni: ${err.message}` }; }
  d.path = abs;
  d.name = path.basename(abs);
  d.saved = d.content;
  d.savedMtimeMs = mtime;
  d.rev += 1; d.updatedAt = nowIso(); d.lastInputAt = 0;
  persist();
  return { ok: true, doc: full(d) };
}

function reload(id) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  if (!d.path) return { ok: false, error: 'A dokumentumnak nincs lemezen lévő példánya.' };
  try {
    const stat = fs.statSync(d.path);
    const buf = fs.readFileSync(d.path);
    if (isBinaryBuffer(buf)) return { ok: false, error: 'A fájl bináris, nem szerkeszthető szövegként.' };
    d.saved = buf.toString('utf8');
    d.savedMtimeMs = stat.mtimeMs;
    d.content = d.saved;
    d.undo = []; d.redo = []; d.lastInputAt = 0;
    d.rev += 1; d.updatedAt = nowIso();
    persist();
    return { ok: true, doc: full(d) };
  } catch (err) { return { ok: false, error: `Nem sikerült beolvasni: ${err.message}` }; }
}

function close(id) {
  ensureLoaded();
  const i = docs.findIndex((d) => d.id === id);
  if (i < 0) return { ok: false, error: 'Nincs ilyen nyitott dokumentum.' };
  docs.splice(i, 1);
  persist();
  return { ok: true };
}

/* --------------------------- célzott AI-szerkesztés --------------------- */

function lineOfIndex(text, index) {
  return text.slice(0, index).split('\n').length;
}

/** Célzott csere: `find` első (vagy minden / adott sorszámú) előfordulásának cseréje. */
function editFind(id, { find: needle, replace = '', all = false, occurrence = 0, label = 'AI szerkesztés' } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  const f = String(needle == null ? '' : needle);
  if (!f) return { ok: false, error: 'A „find” nem lehet üres. Adj meg egy pontos szövegrészt, amit le akarsz cserélni.' };
  const r = String(replace == null ? '' : replace);
  const parts = d.content.split(f);
  const count = parts.length - 1;
  if (!count) return { ok: false, error: `A keresett szöveg nem található a(z) „${d.name}” dokumentumban. Olvasd el újra (editor_read), és pontosan add meg a cserélendő részt.` };
  let next;
  let replaced = 0;
  let firstLine = 1;
  if (all) {
    replaced = count;
    firstLine = lineOfIndex(d.content, d.content.indexOf(f));
    next = parts.join(r);
  } else {
    let idx = -1;
    let from = 0;
    const want = Number(occurrence) > 0 ? Number(occurrence) : 1;
    if (want > count) return { ok: false, error: `Csak ${count} előfordulás van, a(z) ${want}. nem létezik.` };
    for (let i = 0; i < want; i++) { idx = d.content.indexOf(f, from); from = idx + f.length; }
    firstLine = lineOfIndex(d.content, idx);
    next = d.content.slice(0, idx) + r + d.content.slice(idx + f.length);
    replaced = 1;
    if (count > 1 && !Number(occurrence)) {
      return { ok: false, ambiguous: true, count, error: `A keresett szöveg ${count}-ször szerepel a dokumentumban. Adj meg hosszabb, egyedi szövegrészt, vagy „all: true” mindet, vagy „occurrence” sorszámot (1–${count}).` };
    }
  }
  const res = setContent(id, next, { label, coalesce: false });
  return { ok: true, mode: 'find', replacements: replaced, occurrences: count, line: firstLine, added: countLines(r) - 1, removed: countLines(f) - 1, rev: res.doc.rev, doc: res.doc };
}

/** Sorszám szerinti csere: a start_line..end_line sorok helyére new_text kerül (1-től számozva). */
function editLines(id, { start_line: start, end_line: end, new_text: newText = '', label = 'AI szerkesztés' } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  const lines = d.content.split('\n');
  let s = Number(start);
  let e = end === undefined || end === null || end === '' ? s : Number(end);
  if (!Number.isInteger(s) || s < 1) return { ok: false, error: 'A „start_line” 1-től számozott sorszám legyen.' };
  if (s > lines.length + 1) return { ok: false, error: `A dokumentumnak csak ${lines.length} sora van, a(z) ${s}. sor nem létezik.` };
  if (!Number.isInteger(e) || e < s - 1) return { ok: false, error: 'Az „end_line” nem lehet kisebb, mint a „start_line” (a beszúráshoz end_line = start_line − 1).' };
  if (e > lines.length) e = lines.length;
  const insert = String(newText == null ? '' : newText);
  const insLines = insert === '' ? [] : insert.replace(/\n$/, '').split('\n');
  const before = lines.slice(0, s - 1);
  const removed = lines.slice(s - 1, e);
  const after = lines.slice(e);
  const next = [...before, ...insLines, ...after].join('\n');
  const res = setContent(id, next, { label, coalesce: false });
  return { ok: true, mode: 'lines', start: s, end: e, removed: removed.length, added: insLines.length, rev: res.doc.rev, doc: res.doc };
}

/** Teljes újraírás – csak akkor, ha a felhasználó kifejezetten kéri. */
function writeAll(id, content, { label = 'AI újraírás' } = {}) {
  const d = find(id);
  if (!d) throw new Error('Nincs ilyen nyitott dokumentum a szerkesztőben.');
  const res = setContent(id, String(content == null ? '' : content), { label, coalesce: false });
  return { ok: true, changed: res.changed, rev: res.doc.rev, doc: res.doc };
}

/* -------------------------------- diff ---------------------------------- */

/** Soronkénti diff (LCS): [{type:'same'|'add'|'del', text, a, b}] a → b. */
function diffLines(aText, bText) {
  // Az üres szövegnek nincs sora: ne jelenjen meg „törölt üres sor” csereként.
  const a = aText == null || aText === '' ? [] : String(aText).split('\n');
  const b = bText == null || bText === '' ? [] : String(bText).split('\n');
  const n = a.length; const m = b.length;
  // LCS hosszok (a tábla legfeljebb 1500×1500, afölött egyszerű előtag/utótag-összehasonlítás)
  if (n * m > 2250000) {
    const out = [];
    const max = Math.max(n, m);
    for (let i = 0; i < max; i++) {
      if (i < n && i < m && a[i] === b[i]) out.push({ type: 'same', text: a[i], a: i + 1, b: i + 1 });
      else { if (i < n) out.push({ type: 'del', text: a[i], a: i + 1, b: null }); if (i < m) out.push({ type: 'add', text: b[i], a: null, b: i + 1 }); }
    }
    return out;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i], a: i + 1, b: j + 1 }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i], a: i + 1, b: null }); i++; }
    else { out.push({ type: 'add', text: b[j], a: null, b: j + 1 }); j++; }
  }
  while (i < n) { out.push({ type: 'del', text: a[i], a: i + 1, b: null }); i++; }
  while (j < m) { out.push({ type: 'add', text: b[j], a: null, b: j + 1 }); j++; }
  return out;
}

function diffStats(aText, bText) {
  let added = 0; let removed = 0;
  for (const l of diffLines(aText, bText)) { if (l.type === 'add') added++; else if (l.type === 'del') removed++; }
  return { added, removed };
}

/** Egyszerű szöveges összefoglaló az AI válaszához: mi változott a mentett/eredeti állapothoz képest. */
function changeSummary(id) {
  const d = find(id);
  if (!d) return null;
  const base = d.saved === null ? '' : d.saved;
  const st = diffStats(base, d.content);
  return { ...st, dirty: isDirty(d), lines: countLines(d.content) };
}

/* --------------- 0.5.1 szinkron: szerkesztő-dokumentumok (eszközönként) ---------------
 * A dokumentum tartalma a titkosított borítékban utazik (a gép útvonala nem). A másik eszköz
 * dokumentumai a szinkronmotor „Más eszközről” tárolójába kerülnek (nem lesznek itteni
 * nyitott dokumentumok), saját dokumentum visszaállítása azonos azonosítóval történik.
 * A nagyon nagy dokumentumot (a titkosított csomag mérethatára felett) a motor kihagyja. */
function syncIso(ms) { const t = Number(ms); return Number.isFinite(t) && t > 0 ? new Date(Math.round(t)).toISOString() : nowIso(); }
function syncList() {
  return ensureLoaded().map((d) => ({
    id: d.id,
    updatedAt: Date.parse(d.updatedAt) || Date.now(),
    data: { name: d.name, content: d.content, lang: langFor(d.name), device: 'desktop' }
  }));
}
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  ensureLoaded();
  const id = String(rec.id);
  const name = String(rec.name || DEFAULT_NAME).slice(0, 200);
  const content = String(rec.content == null ? '' : rec.content).slice(0, MAX_DOC);
  const at = syncIso(rec.updatedAt);
  let d = find(id);
  if (d) {
    let changed = false;
    if (rec.name && d.name !== name) { d.name = name; changed = true; }
    if (d.content !== content) { d.content = content; d.rev += 1; d.lastInputAt = 0; changed = true; }
    if (changed) { d.updatedAt = at; persistNow(); }
    return true;
  }
  d = normalizeLoaded({ id, path: null, name, content, saved: null, rev: 1 });
  d.createdAt = at; d.updatedAt = at;
  docs.unshift(d);
  persistNow();
  return true;
}
function syncDel(id) {
  ensureLoaded();
  const i = docs.findIndex((d) => d.id === String(id));
  if (i < 0) return false;
  docs.splice(i, 1);
  persistNow();
  return true;
}
module.exports = {
  MAX_DOC, langFor, defaultDir, quickDirs, expand, countLines, isDirty, summary, list, get: (id) => { const d = find(id); return d ? full(d) : null; },
  syncList, syncPut, syncDel,
  create, open, setContent, undo, redo, save, saveAs, reload, close, editFind, editLines, writeAll,
  diffLines, diffStats, changeSummary, suggestPath, persistNow,
  _find: find, _reset: () => { docs = null; }
};
