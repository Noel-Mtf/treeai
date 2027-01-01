'use strict';
/*
 * TreeAI 0.6.1 – PDF fájlok titkosított, darabonkénti felhőszinkronja (Androiddal közös).
 *
 * Ugyanaz a szinkronkód és szoba, mint a jegyzeteknél (notes-sync.js):
 *   syncId = base64url(sha256("treeai-notes-room|" + kód)).slice(0, 32)
 * Gyűjtemények:
 *   treeaiNotes/<syncId>/files/<fájl-id>          – a boríték: { id, updatedAt, rev, deleted, device, encVersion, kind:'pdf', chunked, chunks, size, ct }
 *   treeaiNotes/<syncId>/filechunks/<id>~c<i>     – az i. tartalomdarab: { id, parent, seq, encVersion, updatedAt, h, ct }
 * A boríték ct-je a fájl nevét és méretét tartalmazza (titkosítva, kis méret), a tartalom külön darabokban
 * utazik. Minden darabot a syncId-ból származtatott kulccsal titkosítunk (RelayCrypto.sealRaw/openRaw –
 * PBKDF2 + AES-256-GCM). Egy darab legfeljebb CHUNK_BYTES nyers bájt (base64 ~480 000 karakter, a Firestore
 * 1 MiB-os korlát alatt).
 *
 * Csak a változott darabok mennek fel: a darab dokumentumában lévő h = sha256(ct) alapján a szinkron
 * kihagyja azokat a darabokat, amelyek tartalma nem változott (megszakítás után is onnan folytatja, ahol
 * abbamaradt). A boríték csak a darabok után íródik, így a távoli oldal sosem lát hiányos fájlt.
 * Offline: a helyi változások „függőben” jelölődnek, és a következő sikeres szinkron viszi fel őket.
 * Ütközés: a frissebb updatedAt nyer; azonos időnél a laptop tartalma nyer, ha eltér.
 * Törlés / kitakarás után a régi szerverpéldány törlődik (a felesleges darabok is), illetve a
 * deleteRemote(id) a szerverpéldányt azonnal törli.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const relay = require('./relay');

const COLLECTION = 'treeaiNotes';
const DIR = 'files';
const CHUNK_DIR = 'filechunks';
const DEVICE = 'desktop';
const ENC_VERSION = 1;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const CHUNK_BYTES = 360000;              // nyers bájt egy darabban (base64 ~480 000 karakter)
const MAX_CHUNKS = 200;                  // legfeljebb ~72 MB-os PDF szinkronizálható
const MAX_CT_CHARS = 780000;             // egy Firestore dokumentum (1 MiB) alatt marad
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 9000;
const AUTO_DEBOUNCE_MS = 5000;
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null, st: null };

function notesSync() { return require('./notes-sync'); }
function roomId(code) { return notesSync().roomId(code); }
function filesPath(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function chunksPath(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${CHUNK_DIR}`; }
function chunkDocId(id, i) { return `${id}~c${i}`; }
function msOf(v) { const t = Number(v); return Number.isFinite(t) && t > 0 ? Math.round(t) : 0; }
function hashCt(ct) { return crypto.createHash('sha256').update(String(ct || '')).digest('hex').slice(0, 24); }
function idFor(filePath) { return 'pdf_' + crypto.createHash('sha1').update(String(path.resolve(String(filePath || '')))).digest('hex').slice(0, 16); }

/* ------------------------------- állapot (lemez) ------------------------------- */
function stateFile() { return path.join(S.ctx.dataDir, 'pdf-sync-state.json'); }
function defaultState() { return { files: {}, tombstones: [], pending: {} }; }
function loadState() {
  try { const raw = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); if (raw && typeof raw === 'object') { S.st = { files: raw.files && typeof raw.files === 'object' ? raw.files : {}, tombstones: Array.isArray(raw.tombstones) ? raw.tombstones : [], pending: raw.pending && typeof raw.pending === 'object' ? raw.pending : {} }; return S.st; } } catch (_) { /* nincs még állapot */ }
  S.st = defaultState(); return S.st;
}
function saveState() {
  if (!S.ctx) return;
  try { fs.mkdirSync(S.ctx.dataDir, { recursive: true }); const tmp = stateFile() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(S.st)); fs.renameSync(tmp, stateFile()); } catch (_) { /* ignore */ }
}

/* --------------------------- titkosított darabok és boríték --------------------------- */
function sealMeta({ name, size, updatedAt }, code, syncId) {
  return relay.RelayCrypto.sealRaw(String(code).trim(), syncId, { kind: 'pdf', name: String(name || 'dokumentum.pdf'), size: Math.max(0, Number(size) || 0), updatedAt: msOf(updatedAt) });
}
function openMeta(ct, code, syncId) {
  let p = relay.RelayCrypto.openRaw(String(code).trim(), syncId, ct);
  if (typeof p === 'string') p = JSON.parse(p);
  if (!p || typeof p !== 'object') throw new Error('A boríték tartalma érvénytelen.');
  return { name: String(p.name || 'dokumentum.pdf'), size: Math.max(0, Number(p.size) || 0), updatedAt: msOf(p.updatedAt) };
}
function sealChunk(b64, seq, code, syncId) {
  // Determinisztikus IV a tartalom hash-éből: azonos tartalmú darab mindig azonos titkosított alakot ad,
  // így a változatlan darabok hash-összevetéssel kimaradnak (és a két eszköz ugyanazt a darabot látja).
  const iv = crypto.createHash('sha256').update(String(syncId) + '|c|' + (Number(seq) || 0) + '|' + String(b64 || '')).digest().subarray(0, 12);
  return relay.RelayCrypto.sealRaw(String(code).trim(), syncId, { seq: Number(seq) || 0, data: String(b64 || '') }, iv);
}
function openChunk(ct, code, syncId) {
  let p = relay.RelayCrypto.openRaw(String(code).trim(), syncId, ct);
  if (typeof p === 'string') p = JSON.parse(p);
  if (!p || typeof p !== 'object' || typeof p.data !== 'string') throw new Error('A darab tartalma érvénytelen.');
  return p.data;
}
function splitBytes(bytes) { const out = []; for (let i = 0; i < bytes.length; i += CHUNK_BYTES) out.push(bytes.slice(i, i + CHUNK_BYTES).toString('base64')); return out.length ? out : [Buffer.alloc(0).toString('base64')]; }

/* ------------------------------ távoli dokumentumok ------------------------------ */
function decodeRemoteFiles(docs, code, syncId) {
  const out = [];
  for (const d of docs || []) {
    if (!d) continue;
    const id = String(d.id || d._id || ''); if (!id) continue;
    const deleted = d.deleted === true;
    let meta = { name: '', size: 0, updatedAt: 0 };
    if (typeof d.ct === 'string' && d.ct) {
      try { meta = openMeta(d.ct, code, syncId); } catch (_) { if (!deleted) throw new Error(`A(z) ${id} PDF borítéka nem fejthető vissza ezzel a szinkronkóddal.`); }
    }
    out.push({
      id, name: String(d.name || meta.name || ''), size: Math.max(0, Number(d.size) || meta.size || 0), updatedAt: msOf(d.updatedAt) || meta.updatedAt,
      deleted, device: String(d.device || ''), rev: Math.max(1, Number(d.rev) || 1), chunked: d.chunked === true, chunks: Math.max(0, Number(d.chunks) || 0),
      ...(d._updateTime ? { _updateTime: d._updateTime } : {})
    });
  }
  return out;
}

/* -------------------------------- terv (tiszta) -------------------------------- */
/* Helyi fájlok + törlés-jelölők + távoli borítékok + távoli darabok → műveletek. */
function plan({ files = [], tombstones = [], remote = [], chunkDocs = [], code, syncId, readFile } = {}) {
  const rd = typeof readFile === 'function' ? readFile : (p) => fs.readFileSync(p);
  const local = new Map(); for (const f of files || []) if (f && f.id) local.set(String(f.id), f);
  const rmap = new Map(); for (const r of remote || []) if (r && r.id) rmap.set(String(r.id), r);
  const chMap = new Map();
  for (const c of chunkDocs || []) { if (!c || !c.parent) continue; const k = String(c.parent); if (!chMap.has(k)) chMap.set(k, new Map()); chMap.get(k).set(Number(c.seq) || 0, c); }
  const ops = []; const skipped = [];

  const localChunks = (f) => {
    // a helyi fájl titkosított darabjai (a még hiányzókat is kiszámolja) + a ct-hash lista
    let bytes; try { bytes = rd(f.path); } catch (_) { return null; }
    const parts = splitBytes(bytes); const cts = []; const hs = [];
    for (let i = 0; i < parts.length; i++) { const ct = sealChunk(parts[i], i, code, syncId); cts.push(ct); hs.push(hashCt(ct)); }
    return { cts, hs, size: bytes.length };
  };
  const pushFile = (id, f, lat, remoteEntry) => {
    const lc = localChunks(f);
    if (!lc) return null;
    if (lc.cts.length > MAX_CHUNKS) { skipped.push({ id, title: f.name || id, reason: `túl nagy a felhőszinkronhoz (${Math.round(lc.size / 1048576)} MB)` }); return null; }
    const remoteChunks = remoteEntry && remoteEntry.chunked ? (chMap.get(id) || new Map()) : new Map();
    const upload = [];
    for (let i = 0; i < lc.cts.length; i++) { const rc = remoteChunks.get(i); if (!rc || rc.h !== lc.hs[i] || rc.ct !== lc.cts[i]) upload.push({ seq: i, ct: lc.cts[i], h: lc.hs[i] }); }
    const oldN = remoteEntry ? (remoteEntry.chunks || 0) : 0;
    const fields = { id, updatedAt: msOf(lat), rev: Math.max(1, Number(remoteEntry && remoteEntry.rev) || 0) + 1, deleted: false, device: DEVICE, encVersion: ENC_VERSION, kind: 'pdf', chunked: true, chunks: lc.cts.length, size: lc.size, ct: sealMeta({ name: f.name || path.basename(f.path || 'dokumentum.pdf'), size: lc.size, updatedAt: lat }, code, syncId) };
    return { type: 'pushFile', id, fields, upload, staleFrom: lc.cts.length, staleTo: oldN, ...(remoteEntry && remoteEntry._updateTime ? { expectedRemoteUpdateTime: remoteEntry._updateTime } : (remoteEntry ? {} : { expectRemoteMissing: true })) };
  };

  // 1) törlés-jelölők (helyi törlés / szerverpéldány törlése)
  for (const t of tombstones || []) {
    if (!t || !t.id) continue; const id = String(t.id); const at = msOf(t.updatedAt); const r = rmap.get(id);
    if (!r) { ops.push({ type: 'dropTombstone', id }); continue; }
    if (r.updatedAt > at && t.force !== true) { ops.push({ type: 'dropTombstone', id }); continue; }   // közben máshol frissebb lett: a távoli nyer
    if (r.deleted && r.updatedAt >= at && t.force !== true) { ops.push({ type: 'dropTombstone', id }); continue; }
    const fields = { id, updatedAt: at, rev: Math.max(1, r.rev || 1) + 1, deleted: true, device: DEVICE, encVersion: ENC_VERSION, kind: 'pdf', chunked: false, chunks: 0, size: 0, ct: sealMeta({ name: '', size: 0, updatedAt: at }, code, syncId) };
    ops.push({ type: 'pushFile', id, fields, upload: [], staleFrom: 0, staleTo: r.chunks || 0, ...(r._updateTime ? { expectedRemoteUpdateTime: r._updateTime } : {}) });
    ops.push({ type: 'dropTombstone', id });
  }
  // 2) helyi fájlok
  for (const [id, f] of local) {
    const r = rmap.get(id);
    let mtime = 0; try { mtime = Math.round(fs.statSync(f.path).mtimeMs); } catch (_) { mtime = 0; }
    if (!mtime && !f.remote) continue;                      // a helyi fájl eltűnt: kihagyjuk (a törlést a felület jelzi)
    const lat = Math.max(msOf(f.updatedAt), mtime);
    if (r) {
      if (r.deleted) {
        if (lat > r.updatedAt) { const op = pushFile(id, f, lat, r); if (op) ops.push(op); }
        else ops.push({ type: 'removeLocal', id });
        continue;
      }
      if (r.updatedAt > lat) { ops.push({ type: 'applyRemote', id, name: r.name, updatedAt: r.updatedAt, chunks: r.chunks }); continue; }
      const op = pushFile(id, f, lat, r);                   // lat >= r.updatedAt: csak a változott darabok
      if (op) { if (op.upload.length || op.fields.updatedAt > r.updatedAt) ops.push(op); }
      continue;
    }
    const op = pushFile(id, f, lat, null);
    if (op) ops.push(op);
  }
  // 3) csak távoli fájlok
  for (const [id, r] of rmap) {
    if (local.has(id) || r.deleted) continue;
    ops.push({ type: 'applyRemote', id, name: r.name, updatedAt: r.updatedAt, chunks: r.chunks });
  }
  return { ops, skipped };
}

const REASON_TEXT = {
  disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben.',
  rules: 'A Firestore szabályai nem engedik a PDF-szinkront (treeaiNotes/{syncId}/{doc=**}).',
  missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.',
  auth: 'A Firebase névtelen bejelentkezés nem sikerült.'
};
function errorText(err) { if (!err) return 'Ismeretlen hiba.'; return (err.relayReason && REASON_TEXT[err.relayReason]) || String(err.message || err); }

/* --------------------------------- szinkron futás --------------------------------- */
async function syncWith({ client, code, device = DEVICE } = {}) {
  const at = Date.now(); const cleanCode = String(code || '').trim();
  if (!cleanCode) return { ok: false, error: 'Nincs megadva szinkronkód.', at, pushed: 0, pulled: 0, removed: 0, uploaded: 0, skipped: [] };
  const syncId = roomId(cleanCode);
  const st = S.st || defaultState();
  let docs; let chunkDocs = [];
  try { docs = await client.listPath(filesPath(cleanCode), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, uploaded: 0, skipped: [] }; }
  if ((docs || []).some((d) => d && d.chunked === true && d.deleted !== true)) {
    try { chunkDocs = await client.listPath(chunksPath(cleanCode), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
    catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, uploaded: 0, skipped: [] }; }
  }
  let remote;
  try { remote = decodeRemoteFiles(docs, cleanCode, syncId); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, uploaded: 0, skipped: [] }; }
  const files = Object.values(st.files || {});
  const { ops, skipped } = plan({ files, tombstones: st.tombstones || [], remote, chunkDocs, code: cleanCode, syncId });
  const chunkMap = new Map(); for (const c of chunkDocs || []) { if (!c || !c.parent) continue; const k = String(c.parent); if (!chunkMap.has(k)) chunkMap.set(k, new Map()); chunkMap.get(k).set(Number(c.seq) || 0, c); }
  let pushed = 0, pulled = 0, removed = 0, uploaded = 0;
  for (const op of ops) {
    if (op.type === 'pushFile') {
      try {
        for (const u of op.upload || []) {
          await client.patchDoc(chunksPath(cleanCode), chunkDocId(op.id, u.seq), { id: chunkDocId(op.id, u.seq), parent: op.id, seq: u.seq, encVersion: ENC_VERSION, updatedAt: op.fields.updatedAt, h: u.h, ct: u.ct });
          uploaded++;
        }
        // a most már felesleges régi darabok törlése (kisebb lett a fájl, vagy törölték)
        for (let i = op.staleFrom; i < op.staleTo; i++) { try { await client.deleteDoc(chunksPath(cleanCode), chunkDocId(op.id, i)); } catch (_) { /* a darab már nincs meg */ } }
        const pre = op.expectedRemoteUpdateTime ? { updateTime: op.expectedRemoteUpdateTime } : (op.expectRemoteMissing ? { exists: false } : {});
        await client.patchDoc(filesPath(cleanCode), op.id, op.fields, pre);
      } catch (err) { return { ok: false, error: errorText(err), at, pushed, pulled, removed, uploaded, skipped }; }
      pushed++;
      const ent = st.files[op.id];
      if (ent) { ent.updatedAt = op.fields.updatedAt; ent.rev = op.fields.rev; if (!op.fields.deleted) { ent.size = op.fields.size; ent.name = ent.name || ''; } }
      if (st.pending) delete st.pending[op.id];
    } else if (op.type === 'dropTombstone') {
      st.tombstones = (st.tombstones || []).filter((t) => String(t.id) !== String(op.id));
    } else if (op.type === 'removeLocal') {
      // a távoli törlés a frissebb: a helyi fájl törlődik a szinkronból (a lemezen lévő fájlhoz nem nyúlunk)
      if (st.files[op.id]) { delete st.files[op.id]; removed++; }
      if (st.pending) delete st.pending[op.id];
    } else if (op.type === 'applyRemote') {
      try {
        const parts = chunkMap.get(op.id) || new Map(); const n = Math.max(0, Number(op.chunks) || 0);
        if (!n) throw new Error('nincs tartalom');
        const bufs = [];
        for (let i = 0; i < n; i++) { const c = parts.get(i); if (!c || !c.ct) throw new Error(`hiányzó darab (${i + 1}/${n})`); bufs.push(Buffer.from(openChunk(c.ct, cleanCode, syncId), 'base64')); }
        const bytes = Buffer.concat(bufs);
        const ent = st.files[op.id];
        const safe = String(op.name || 'dokumentum.pdf').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'dokumentum.pdf';
        const dest = (ent && ent.path && !ent.remote) ? ent.path : path.join(S.ctx.syncDir, `${op.id}-${safe}`);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = dest + '.part'; fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, dest);
        try { const t = new Date(msOf(op.updatedAt) || Date.now()); fs.utimesSync(dest, t, t); } catch (_) { /* ignore */ }
        st.files[op.id] = { id: op.id, name: op.name || safe, path: dest, size: bytes.length, updatedAt: msOf(op.updatedAt), rev: 1, remote: !(ent && ent.path && !ent.remote) };
        if (st.pending) delete st.pending[op.id];
        pulled++;
      } catch (_) { /* hiányos vagy sérült távoli fájl: kihagyjuk, a következő szinkron újrapróbálja */ }
    }
  }
  saveState();
  return { ok: true, pushed, pulled, removed, uploaded, skipped, at };
}

/* ------------------------------------ kezelés ------------------------------------ */
function init(options = {}) {
  stop();
  S.ctx = { store: options.store, vault: options.vault, dataDir: options.dataDir, syncDir: path.join(options.dataDir, 'pdf-sync'), emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  try { fs.mkdirSync(S.ctx.syncDir, { recursive: true }); } catch (_) { /* ignore */ }
  S.busy = null; loadState(); return module.exports;
}
function clientFor(overrides = {}) { if (!S.ctx) throw new Error('A PDF-szinkron nincs inicializálva.'); return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides }); }
function getCode() { try { return String(notesSync().getCode() || '').trim(); } catch (_) { return ''; } }
function enabled() { try { return (S.ctx.store.getSettings().sync || {}).enabled === true; } catch (_) { return false; } }
function pendingCount() { return Object.keys((S.st && S.st.pending) || {}).length; }
function status() {
  const st = (S.ctx && S.ctx.store.getSettings().pdfSync) || {};
  return { enabled: enabled(), hasCode: !!getCode(), lastSyncAt: Number(st.lastSyncAt) || 0, lastPushed: Number(st.lastPushed) || 0, lastPulled: Number(st.lastPulled) || 0, lastUploaded: Number(st.lastUploaded) || 0, lastError: String(st.lastError || ''), lastSkipped: Array.isArray(st.lastSkipped) ? st.lastSkipped : [], pending: pendingCount(), files: Object.keys((S.st && S.st.files) || {}).length, syncing: !!S.busy };
}
function emitStatus() { try { S.ctx.emit('pdfsync:status', status()); } catch (_) { /* ignore */ } }
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.lastSyncAt = res.at || Date.now(); patch.lastPushed = res.pushed || 0; patch.lastPulled = res.pulled || 0; patch.lastUploaded = res.uploaded || 0; patch.lastError = ''; patch.lastSkipped = (res.skipped || []).map((x) => ({ title: x.title || x.id, reason: x.reason || '' })); }
  else patch.lastError = String(res.error || 'A szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ pdfSync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A PDF-szinkron nincs inicializálva.' };
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } return syncNow(); }
  S.busy = (async () => {
    let res;
    try {
      const code = getCode();
      if (!enabled()) res = { ok: false, error: 'A felhőszinkron nincs bekapcsolva.', at: Date.now() };
      else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() };
      else res = await syncWith({ client: clientFor(), code, device: DEVICE });
    } catch (err) { res = { ok: false, error: errorText(err), at: Date.now() }; }
    recordResult(res);
    if (res.ok && (res.pushed || res.pulled || res.removed)) { try { S.ctx.emit('pdfsync:changed', { action: 'sync' }); } catch (_) { /* ignore */ } }
    return res;
  })();
  try { const res = await S.busy; S.busy = null; emitStatus(); return { ...res, status: status() }; }
  finally { if (S.busy) { S.busy = null; emitStatus(); } }
}
function touch(id) {
  if (!S.ctx) return;
  loadState();
  if (id) { S.st.pending[String(id)] = Date.now(); saveState(); }
  if (S.busy) return;
  if (!enabled() || !getCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, AUTO_DEBOUNCE_MS);
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return; stop();
  S.first = setTimeout(() => { S.first = null; try { if (enabled() && getCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => { try { if (!S.busy && enabled() && getCode() && (pendingCount() > 0 || true)) syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, AUTO_INTERVAL_MS);
  if (S.timer.unref) S.timer.unref();
}
function stop() { if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; } if (S.first) { clearTimeout(S.first); S.first = null; } if (S.timer) { clearInterval(S.timer); S.timer = null; } }

/* --------------------------- helyi fájlok a szinkronban --------------------------- */
function list() {
  const st = S.st || defaultState();
  return Object.values(st.files || {}).map((f) => ({ id: f.id, name: f.name || path.basename(f.path || ''), path: f.path, size: Number(f.size) || 0, updatedAt: msOf(f.updatedAt), remote: !!f.remote, pending: !!(st.pending && st.pending[f.id]) }));
}
function addFile(filePath, opts = {}) {
  if (!S.ctx) throw new Error('A PDF-szinkron nincs inicializálva.');
  loadState();
  const abs = path.resolve(String(filePath || ''));
  const stt = fs.statSync(abs);
  if (!stt.isFile()) throw new Error('Nem fájl: ' + abs);
  const id = opts.id || idFor(abs);
  const prev = S.st.files[id];
  const updatedAt = Math.max(msOf(opts.updatedAt), Math.round(stt.mtimeMs));
  S.st.files[id] = { id, name: path.basename(abs), path: abs, size: stt.size, updatedAt, rev: prev ? prev.rev || 1 : 1, remote: false };
  S.st.tombstones = (S.st.tombstones || []).filter((t) => String(t.id) !== id);
  S.st.pending[id] = Date.now();
  saveState(); touch(id);
  return S.st.files[id];
}
function removeFile(id, opts = {}) {
  loadState(); const k = String(id || ''); const ent = S.st.files[k];
  if (!ent) return { ok: false, error: 'Nincs ilyen fájl a szinkronban.' };
  delete S.st.files[k]; delete S.st.pending[k];
  S.st.tombstones = (S.st.tombstones || []).filter((t) => String(t.id) !== k);
  S.st.tombstones.push({ id: k, updatedAt: Date.now(), kind: 'pdf', ...(opts.force ? { force: true } : {}) });
  saveState(); touch(k);
  return { ok: true, id: k };
}
/** A szerverpéldány azonnali törlése (pl. kitakarás után) – a helyi fájl megmarad, de kikerül a szinkronból. */
function deleteRemote(id) { return removeFile(id, { force: true }); }
/** A távoli fájl letöltése kérésre (ha még nincs a helyi listában) – a syncNow automatikusan letölti. */
module.exports = { COLLECTION, DIR, CHUNK_DIR, DEVICE, ENC_VERSION, CHUNK_BYTES, MAX_CHUNKS, MAX_CT_CHARS, AUTO_INTERVAL_MS, AUTO_DEBOUNCE_MS, roomId, filesPath, chunksPath, chunkDocId, idFor, hashCt, sealMeta, openMeta, sealChunk, openChunk, splitBytes, decodeRemoteFiles, plan, errorText, syncWith, init, clientFor, getCode, status, syncNow, touch, startAuto, stop, list, addFile, removeFile, deleteRemote, pendingCount };
