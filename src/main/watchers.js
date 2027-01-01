'use strict';
/* Mappa-figyelők (0.3.0): ha egy mappa változik (új számla, letöltött fájl), az ágens magától feldolgozza.
 *
 * A figyelő néhány másodpercenként végignézi a mappát (nincs szükség külső csomagra), és az
 * új, már nem íródó fájlokra háttérfeladatot indít a megadott ügynökkel. A felvételkor már
 * meglévő fájlok a kiinduló állapotba (seen) kerülnek, így azok nem váltanak ki feladatot.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const MAX_WATCHERS = 30;
const MAX_RUNS = 30;
const MAX_FILES = 2000;
const MAX_TRIGGERS_PER_SCAN = 10;
const SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', '.cache', 'AppData']);
const SKIP_FILE_RE = /(\.tmp$|\.temp$|\.part$|\.crdownload$|\.download$|^~\$|^\.~|^\.DS_Store$|^Thumbs\.db$|\.swp$)/i;

let dataDir = null;
let file = null;
let watchers = [];
let loaded = false;
let emitFn = () => {};
let jobsRef = null;
let notifyFn = () => {};
let timer = null;
let scanning = false;
let intervalMs = 4000;
let stableMs = 1500;

function now() { return new Date().toISOString(); }
function newId() { return `watch_${crypto.randomBytes(5).toString('hex')}`; }

function parsePatterns(p) {
  if (Array.isArray(p)) return p.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 40);
  return String(p || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).slice(0, 40);
}

function normalize(w = {}) {
  return {
    id: w.id || newId(),
    folder: String(w.folder || ''),
    agentId: w.agentId || 'byte',
    instruction: String(w.instruction || '').slice(0, 4000),
    patterns: parsePatterns(w.patterns),
    enabled: w.enabled !== false,
    recursive: !!w.recursive,
    createdAt: w.createdAt || now(),
    updatedAt: w.updatedAt || now(),
    lastScanAt: w.lastScanAt || null,
    lastTriggerAt: w.lastTriggerAt || null,
    lastError: w.lastError || null,
    seen: w.seen && typeof w.seen === 'object' ? w.seen : {},
    pending: w.pending && typeof w.pending === 'object' ? w.pending : {},
    runs: Array.isArray(w.runs) ? w.runs.slice(0, MAX_RUNS) : []
  };
}

function init(opts = {}) {
  dataDir = opts.dataDir;
  emitFn = opts.emit || emitFn;
  jobsRef = opts.jobs || jobsRef;
  notifyFn = opts.notify || notifyFn;
  if (opts.intervalMs !== undefined) intervalMs = Number(opts.intervalMs) || 0;
  if (opts.stableMs !== undefined) stableMs = Number(opts.stableMs) || 0;
  file = path.join(dataDir, 'watchers.json');
  watchers = [];
  loaded = true;
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.watchers) ? raw.watchers : []);
      watchers = list.filter((w) => w && w.folder).map(normalize);
    }
  } catch (err) { console.error('[watchers] betöltési hiba:', err.message || err); }
  if (intervalMs > 0) startTimer();
}

function startTimer() {
  if (timer) clearInterval(timer);
  timer = setInterval(() => { tick().catch(() => {}); }, Math.max(500, intervalMs));
  if (timer.unref) timer.unref();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

function save() {
  if (!file) return;
  try { store.writeJson(file, { version: 1, watchers }); } catch (err) { console.error('[watchers] mentési hiba:', err.message || err); }
}

function changed() {
  try { emitFn('watchers:changed', publicState()); } catch (_) { /* ignore */ }
}

function publicWatcher(w) {
  const seenCount = Object.keys(w.seen || {}).length;
  return {
    id: w.id, folder: w.folder, agentId: w.agentId, instruction: w.instruction, patterns: w.patterns,
    enabled: w.enabled, recursive: w.recursive, createdAt: w.createdAt, updatedAt: w.updatedAt,
    lastScanAt: w.lastScanAt, lastTriggerAt: w.lastTriggerAt, lastError: w.lastError,
    seenCount, runs: w.runs.slice(0, 10)
  };
}

function publicState() {
  return { watchers: watchers.map(publicWatcher), total: watchers.length, active: watchers.filter((w) => w.enabled).length };
}

function list() { return watchers.map(publicWatcher); }
function get(id) { return watchers.find((w) => w.id === id) || null; }

function patternToRe(p) {
  const esc = String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${esc}$`, 'i');
}

function matchPattern(name, patterns) {
  if (!patterns || !patterns.length) return true;
  return patterns.some((p) => patternToRe(p).test(name));
}

function listFiles(folder, recursive) {
  const out = [];
  const walk = (dir, depth) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of ents) {
      if (out.length >= MAX_FILES) return;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth > 0 && !SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) walk(abs, depth - 1);
        continue;
      }
      if (!ent.isFile()) continue;
      if (SKIP_FILE_RE.test(ent.name)) continue;
      out.push(abs);
    }
  };
  walk(folder, recursive ? 4 : 0);
  return out;
}

function fileStat(abs) {
  try { const st = fs.statSync(abs); return { size: st.size, mtimeMs: st.mtimeMs }; } catch (_) { return null; }
}

function buildInstruction(w, abs, st) {
  const name = path.basename(abs);
  const size = st ? st.size : 0;
  const tpl = String(w.instruction || '').trim() || 'Nézd meg az új fájlt, és foglald össze, mi van benne; ha számla, emeld ki a fontos adatokat (összeg, dátum, kibocsátó).';
  return tpl
    .replace(/\{\{\s*file\s*\}\}/gi, abs)
    .replace(/\{\{\s*name\s*\}\}/gi, name)
    .replace(/\{\{\s*folder\s*\}\}/gi, w.folder)
    .replace(/\{\{\s*size\s*\}\}/gi, String(size))
    .replace(/\{\{\s*mtime\s*\}\}/gi, st ? new Date(st.mtimeMs).toISOString() : '');
}

/* Egy figyelő átnézése. Visszaad: {triggered: [{file, jobId}], error?} */
function scanWatcher(w, { baseline = false, force = false } = {}) {
  if (!w) return { triggered: [], error: 'Nincs ilyen figyelő.' };
  if (!fs.existsSync(w.folder)) {
    w.lastError = `A mappa nem található: ${w.folder}`;
    return { triggered: [], error: w.lastError };
  }
  w.lastError = null;
  w.lastScanAt = now();
  const files = listFiles(w.folder, w.recursive).filter((abs) => matchPattern(path.basename(abs), w.patterns));
  const present = new Set(files);
  // Eltűnt fájlok kivétele a nyilvántartásból (ha újra megjelennek, ismét feldolgozásra kerülnek).
  for (const key of Object.keys(w.seen)) if (!present.has(key)) delete w.seen[key];
  for (const key of Object.keys(w.pending)) if (!present.has(key)) delete w.pending[key];

  const fresh = [];
  const nowMs = Date.now();
  for (const abs of files) {
    if (w.seen[abs]) continue;
    const st = fileStat(abs);
    if (!st) continue;
    const age = nowMs - st.mtimeMs;
    const prev = w.pending[abs];
    const stable = force || age >= stableMs || (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs);
    if (!stable) { w.pending[abs] = { size: st.size, mtimeMs: st.mtimeMs, firstSeen: now() }; continue; }
    fresh.push({ abs, st });
  }

  if (baseline) {
    for (const f of fresh) w.seen[f.abs] = { size: f.st.size, mtimeMs: f.st.mtimeMs, at: now() };
    for (const abs of Object.keys(w.pending)) delete w.pending[abs];
    return { triggered: [], baseline: true, count: fresh.length };
  }

  const triggered = [];
  for (const f of fresh) {
    if (triggered.length >= MAX_TRIGGERS_PER_SCAN) break;
    delete w.pending[f.abs];
    w.seen[f.abs] = { size: f.st.size, mtimeMs: f.st.mtimeMs, at: now() };
    if (!w.enabled || !jobsRef) continue;
    const instruction = buildInstruction(w, f.abs, f.st);
    const title = `Új fájl: ${path.basename(f.abs)}`;
    let res = null;
    try { res = jobsRef.startJob({ agentId: w.agentId, title, instruction, origin: null, source: 'watcher', notify: true }); } catch (err) { res = { ok: false, error: err.message || String(err) }; }
    const run = { at: now(), file: f.abs, jobId: res && res.ok ? res.id : null, conversationId: res && res.ok ? res.conversationId : null, error: res && !res.ok ? res.error : null };
    w.runs.unshift(run);
    if (w.runs.length > MAX_RUNS) w.runs.length = MAX_RUNS;
    w.lastTriggerAt = run.at;
    triggered.push(run);
    if (res && res.ok) {
      try { notifyFn({ title: `Mappa-figyelő: új fájl (${path.basename(f.abs)})`, body: `A(z) ${w.agentId} elindította a feldolgozást.`, watcherId: w.id, jobId: res.id, conversationId: res.conversationId }); } catch (_) { /* ignore */ }
    }
  }
  if (triggered.length || baseline) save();
  if (triggered.length) changed();
  return { triggered };
}

async function tick({ force = false } = {}) {
  if (!loaded || scanning) return { triggered: [] };
  scanning = true;
  try {
    const all = [];
    for (const w of watchers) {
      if (!w.enabled && !force) continue;
      try {
        const res = scanWatcher(w, { force });
        for (const t of res.triggered || []) all.push({ ...t, watcherId: w.id });
      } catch (err) { w.lastError = err.message || String(err); }
    }
    if (all.length) save();
    return { triggered: all };
  } finally { scanning = false; }
}

/* Azonnali átnézés (pl. csendes háttérfutásnál vagy a „Most” gombra). wait:true → megvárja a feladatokat. */
async function scanNow({ wait = false, timeoutMs = 20 * 60 * 1000 } = {}) {
  const res = await tick({ force: true });
  if (!wait || !res.triggered.length || !jobsRef) return res;
  const started = Date.now();
  for (;;) {
    const busy = res.triggered.some((t) => { const j = jobsRef.get(t.jobId); return j && jobsRef.ACTIVE_STATES.has(j.status); });
    if (!busy || Date.now() - started > timeoutMs) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return res;
}

function add({ folder, instruction = '', patterns = [], agentId = 'byte', recursive = false, enabled = true, includeExisting = false } = {}) {
  const dir = String(folder || '').trim();
  if (!dir) return { ok: false, error: 'Add meg a figyelni kívánt mappát.' };
  let st = null;
  try { st = fs.statSync(dir); } catch (_) { st = null; }
  if (!st || !st.isDirectory()) return { ok: false, error: `A mappa nem található: ${dir}` };
  const dup = watchers.find((w) => path.resolve(w.folder) === path.resolve(dir) && w.agentId === (agentId || 'byte'));
  if (dup) return { ok: false, error: `Ezt a mappát már figyeli a(z) ${dup.agentId} (${dup.id}).`, watcher: publicWatcher(dup) };
  if (watchers.length >= MAX_WATCHERS) return { ok: false, error: `Legfeljebb ${MAX_WATCHERS} mappa-figyelő lehet.` };
  if (!store.getAgent(agentId || 'byte')) return { ok: false, error: 'Az ügynök nem található.' };
  const w = normalize({ folder: path.resolve(dir), instruction, patterns: parsePatterns(patterns), agentId: agentId || 'byte', recursive, enabled });
  watchers.push(w);
  // Kiinduló állapot: a most meglévő fájlok nem váltanak ki feladatot.
  if (!includeExisting) {
    for (const abs of listFiles(w.folder, w.recursive).filter((a) => matchPattern(path.basename(a), w.patterns))) {
      const s = fileStat(abs);
      if (s) w.seen[abs] = { size: s.size, mtimeMs: s.mtimeMs, at: now() };
    }
    w.lastScanAt = now();
  }
  save(); changed();
  return { ok: true, watcher: publicWatcher(w) };
}

function update(id, patch = {}) {
  const w = get(id);
  if (!w) return { ok: false, error: 'Nincs ilyen mappa-figyelő.' };
  if (patch.folder !== undefined) {
    const dir = String(patch.folder || '').trim();
    let st = null;
    try { st = fs.statSync(dir); } catch (_) { st = null; }
    if (!st || !st.isDirectory()) return { ok: false, error: `A mappa nem található: ${dir}` };
    if (path.resolve(dir) !== path.resolve(w.folder)) { w.folder = path.resolve(dir); w.seen = {}; w.pending = {}; }
  }
  if (patch.instruction !== undefined) w.instruction = String(patch.instruction || '').slice(0, 4000);
  if (patch.patterns !== undefined) w.patterns = parsePatterns(patch.patterns);
  if (patch.agentId !== undefined && store.getAgent(patch.agentId)) w.agentId = patch.agentId;
  if (patch.recursive !== undefined) w.recursive = !!patch.recursive;
  if (patch.enabled !== undefined) w.enabled = !!patch.enabled;
  w.updatedAt = now();
  save(); changed();
  return { ok: true, watcher: publicWatcher(w) };
}

function toggle(id, enabled) {
  const w = get(id);
  if (!w) return { ok: false, error: 'Nincs ilyen mappa-figyelő.' };
  w.enabled = enabled === undefined ? !w.enabled : !!enabled;
  w.updatedAt = now();
  save(); changed();
  return { ok: true, watcher: publicWatcher(w) };
}

function remove(id) {
  const w = get(id);
  if (!w) return { ok: false, error: 'Nincs ilyen mappa-figyelő.' };
  watchers = watchers.filter((x) => x.id !== id);
  save(); changed();
  return { ok: true, folder: w.folder };
}

module.exports = {
  init, list, get, add, update, toggle, remove, tick, scanNow, scanWatcher, stop, publicState, matchPattern, listFiles, parsePatterns,
  _reset: () => { watchers = []; loaded = false; stop(); }
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = watchers.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...watchers[i], ...rec } : { ...rec };
  if (i >= 0) watchers[i] = merged; else watchers.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = watchers.findIndex((x) => x.id === id);
  if (i < 0) return false;
  watchers.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
