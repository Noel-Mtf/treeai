'use strict';
/*
 * TreeAI 0.4.2 – TreeDocs / TreeSlides titkosított felhőszinkron (Androiddal közös).
 *
 * Ugyanaz a szinkronkód és levezetés, mint a jegyzeteknél (notes-sync.js):
 *   syncId = base64url(sha256("treeai-notes-room|" + kód)).slice(0, 32)
 *   gyűjtemény: treeaiNotes/<syncId>/docs/<dokumentum-id>
 * A tartalom a teljes natív csomag (a .treedocs / .treeslides ZIP base64-ben), a
 * syncId-ból származtatott kulccsal titkosítva (RelayCrypto.sealRaw/openRaw – PBKDF2 + AES-256-GCM,
 * ugyanaz a boríték és kulcs, mint a jegyzeteknél, csak alak-ellenőrzés nélkül).
 * A Firestore dokumentum csak boríték: { id, updatedAt, rev, deleted, device, encVersion, kind, ct }.
 *
 * A Firestore egy dokumentuma legfeljebb 1 MiB; a titkosított + base64 tartalom miatt
 * egy csomag legfeljebb ~550 kB lehet, ennél nagyobb (sok képes) dokumentumot a szinkron
 * kihagy és a felületen jelez (a helyi fájl és az export változatlanul működik).
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const relay = require('./relay');
const studios = require('./studios');

const COLLECTION = 'treeaiNotes';
const DIR = 'docs';
const DEVICE = 'desktop';
const ENC_VERSION = 1;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const MAX_CT_CHARS = 780000;       // a Firestore 1 MiB-os dokumentumkorlát alatt marad (egy dokumentum)
// 0.4.2: a képet is tartalmazó nagy dokumentumok (a .treedocs / .treeslides csomag több száz kB–több MB)
// nem férnek el egyetlen Firestore dokumentumban. Ezért a titkosított tartalmat darabokra (chunk) bontjuk:
//   treeaiNotes/{syncId}/docs/{id}         – a boríték: { …, chunked: true, chunks: N, size, ct: '' }
//   treeaiNotes/{syncId}/docchunks/{id}~c{i} – az i. darab: { id, parent, seq, encVersion, updatedAt, ct }
// A kicsi dokumentumok (és a törlés-jelölők) továbbra is egyetlen dokumentumban, változatlan formában mennek fel.
const CHUNK_CHARS = 700000;        // egy darab karakterben (a Firestore 1 MiB-os korlát alatt, bőven)
const MAX_TOTAL_CHARS = CHUNK_CHARS * 14; // ~9,8 millió karakter (~7 MB-os csomag) a legnagyobb szinkronizált dokumentum
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 8000;
const AUTO_DEBOUNCE_MS = 4000;
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null };

function notesSync() { return require('./notes-sync'); }
function roomId(code) { return notesSync().roomId(code); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function chunkPathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/docchunks`; }
function chunkDocId(id, i) { return `${id}~c${i}`; }
function msOf(v) { const t = Number(v); return Number.isFinite(t) && t > 0 ? Math.round(t) : 0; }

function sealDoc({ id, kind, title, updatedAt, deleted, zipBase64 }, code, syncId) {
  // A sealRaw maga JSON-kódolja az objektumot (mint a chat- és beállítás-szinkronnál), és az Android
  // CloudDocs.kt is így (egyszeres kódolással) pecsétel – a payload ezért objektum, nem szöveg.
  const payload = { kind: kind === 'slides' ? 'slides' : 'docs', title: String(title || ''), updatedAt: msOf(updatedAt), zip: deleted ? '' : String(zipBase64 || '') };
  const ct = relay.RelayCrypto.sealRaw(String(code).trim(), syncId, payload);
  return { id: String(id), updatedAt: msOf(updatedAt), rev: 1, deleted: !!deleted, device: DEVICE, encVersion: ENC_VERSION, kind: kind === 'slides' ? 'slides' : 'docs', ct };
}
function decodeRemoteDocs(docs, code, syncId, chunkDocs = []) {
  // A nagy (darabolt) dokumentumok darabjai külön gyűjteményben vannak: parent → [{ seq, ct }]
  const chunkMap = new Map();
  for (const c of chunkDocs || []) {
    if (!c) continue; const parent = String(c.parent || ''); if (!parent) continue;
    if (!chunkMap.has(parent)) chunkMap.set(parent, []);
    chunkMap.get(parent).push({ seq: Number(c.seq) || 0, ct: String(c.ct || '') });
  }
  const out = [];
  for (const d of docs || []) {
    if (!d) continue;
    const id = String(d.id || d._id || '');
    if (!id) continue;
    const chunkCount = d.chunked === true ? Math.max(0, Number(d.chunks) || 0) : 0;
    let ct = typeof d.ct === 'string' ? d.ct : '';
    if (chunkCount > 0) {
      const parts = (chunkMap.get(id) || []).slice().sort((a, b) => a.seq - b.seq);
      if (parts.length !== chunkCount || parts.some((p, i) => p.seq !== i || !p.ct)) throw new Error(`A(z) ${id} dokumentum darabjai hiányosak (${parts.length}/${chunkCount}).`);
      ct = parts.map((p) => p.ct).join('');
    }
    if (Number(d.encVersion) !== ENC_VERSION || !ct) throw new Error(`A(z) ${id} dokumentum titkosított tartalma hiányos vagy ismeretlen verziójú.`);
    let payload;
    try { payload = relay.RelayCrypto.openRaw(String(code).trim(), syncId, ct); }
    catch (err) { throw new Error(`A(z) ${id} dokumentum nem fejthető vissza ezzel a szinkronkóddal.`); }
    // Régebbi (dupla kódolású) boríték is elfogadható: ha a visszafejtett érték szöveg, még egyszer értelmezzük.
    if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (_) { throw new Error(`A(z) ${id} dokumentum tartalma sérült.`); } }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`A(z) ${id} dokumentum tartalma érvénytelen.`);
    out.push({
      id, kind: payload.kind === 'slides' ? 'slides' : 'docs', title: String(payload.title || ''), updatedAt: msOf(d.updatedAt) || msOf(payload.updatedAt),
      deleted: d.deleted === true, zipBase64: String(payload.zip || ''), device: String(d.device || ''), rev: Math.max(1, Number(d.rev) || 1), chunkCount,
      ...(d._updateTime ? { _updateTime: d._updateTime } : {})
    });
  }
  return out;
}

/* Tiszta terv: helyi elemek + törlés-jelölők + távoli dokumentumok → műveletek.
 * 0.6.1: a TreeDocs (kind 'docs') háromutas összevetést használ az alapvonallal (base: { id: { at, h } } – az
 * utolsó szinkronizált változat ideje és a ZIP sha1-je). Ha mindkét eszköz módosított ugyanazon a dokumentumon,
 * MINDKÉT változat megmarad: a távoli lesz az eredeti (applyRemote), a helyi „(ütközés – másik eszköz)” néven
 * új dokumentumként kerül fel (conflictCopy, a feltöltését a syncWith végzi). A TreeSlides-nál (és alapvonal
 * nélkül, pl. az első szinkronnál) a frissebb nyer, azonos időnél a desktop tartalma.
 * A visszaadott base a következő alapvonal, amit a syncWith a sikeres szinkron után ment el. */
function plan({ items = [], tombstones = [], remoteDocs = [], code, syncId, base = {} } = {}) {
  const local = new Map((items || []).filter((x) => x && x.id).map((x) => [String(x.id), x]));
  const remote = new Map((remoteDocs || []).filter((x) => x && x.id).map((x) => [String(x.id), x]));
  const ops = []; const skipped = [];
  const nextBase = {};
  for (const [id, b] of Object.entries(base || {})) { if (b && typeof b === 'object') nextBase[id] = { at: msOf(b.at), h: String(b.h || '') }; }
  const setBase = (id, at, h) => { nextBase[id] = { at: msOf(at), h: String(h || '') }; };
  const dropBase = (id) => { delete nextBase[id]; };
  const zips = new Map();
  const zipOf = (l) => { const k = String(l.id); if (!zips.has(k)) zips.set(k, studios.rawZip(l.kind, k)); return zips.get(k); };
  const hashOf = (buf) => crypto.createHash('sha1').update(buf && buf.length ? buf : Buffer.alloc(0)).digest('hex');
  const remoteHashOf = (r) => hashOf(Buffer.from(String(r.zipBase64 || ''), 'base64'));
  const pushDoc = (id, kind, title, at, deleted, zipBase64, extra = {}) => {
    const fields = sealDoc({ id, kind, title, updatedAt: at, deleted, zipBase64 }, code, syncId);
    const staleChunks = Math.max(0, Number(extra.staleChunks) || 0); delete extra.staleChunks;
    const hash = hashOf(Buffer.from(String(zipBase64 || ''), 'base64'));
    let chunks = null;
    if (!deleted && fields.ct.length > MAX_CT_CHARS) {
      if (fields.ct.length > MAX_TOTAL_CHARS) { skipped.push({ id, title, reason: `túl nagy a felhőszinkronhoz (${Math.round(fields.ct.length / 1024)} kB)` }); return null; }
      chunks = []; for (let i = 0; i < fields.ct.length; i += CHUNK_CHARS) chunks.push(fields.ct.slice(i, i + CHUNK_CHARS));
      fields.chunked = true; fields.chunks = chunks.length; fields.size = fields.ct.length; fields.ct = '';
    }
    return { type: 'pushDoc', id, fields, chunks, staleChunks, hash, ...extra };
  };
  const pushLocal = (l, zip, extra = {}) => {
    if (!zip) return null;
    const at = msOf(l.updatedAt);
    const op = pushDoc(l.id, l.kind, l.title, at, false, zip.toString('base64'), extra);
    if (op) { ops.push(op); setBase(op.id, at, op.hash); }
    return op;
  };
  const applyRemote = (r) => {
    const rh = remoteHashOf(r);
    ops.push({ type: 'applyRemote', id: r.id, kind: r.kind, title: r.title, updatedAt: r.updatedAt, zipBase64: r.zipBase64, zipHash: rh });
    setBase(r.id, r.updatedAt, rh);
  };
  const conflictCopy = (l) => { ops.push({ type: 'conflictCopy', id: l.id, kind: l.kind, title: l.title }); };
  const extraOf = (r) => ({ ...(r._updateTime ? { expectedRemoteUpdateTime: r._updateTime } : {}), staleChunks: r.chunkCount || 0 });
  // 1) törlés-jelölők
  for (const t of tombstones || []) {
    if (!t || !t.id) continue;
    const id = String(t.id); const at = msOf(t.updatedAt); const r = remote.get(id);
    if (!r) { ops.push({ type: 'dropTombstone', id }); continue; }
    if (r.updatedAt > at) { ops.push({ type: 'dropTombstone', id }); continue; }      // közben máshol módosult: a távoli nyer
    if (r.deleted && r.updatedAt >= at) { ops.push({ type: 'dropTombstone', id }); dropBase(id); continue; }
    const op = pushDoc(id, t.kind || r.kind, '', at, true, '', { ...(r._updateTime ? { expectedRemoteUpdateTime: r._updateTime } : {}), staleChunks: r.chunkCount || 0 });
    if (op) { ops.push(op); dropBase(id); }
    ops.push({ type: 'dropTombstone', id });
  }
  // 2) helyi elemek
  for (const [id, l] of local) {
    const r = remote.get(id); const lat = msOf(l.updatedAt);
    const zip = zipOf(l); const lh = hashOf(zip);
    const b = nextBase[id] && nextBase[id].h ? nextBase[id] : null;
    if (r) {
      const rh = remoteHashOf(r);
      if (r.deleted) {
        if (b) {
          if (lh === b.h) { ops.push({ type: 'removeLocal', id, kind: l.kind }); dropBase(id); continue; }   // a helyi változat nem módosult: a törlés érvényes
          // a helyi változat módosult, miután a másik eszköz törölte: az eredeti törlődik, a helyi változat ütközési másolatként megmarad
          conflictCopy(l); ops.push({ type: 'removeLocal', id, kind: l.kind }); dropBase(id); continue;
        }
        if (lat > r.updatedAt) { pushLocal(l, zip, extraOf(r)); continue; }
        ops.push({ type: 'removeLocal', id, kind: l.kind }); dropBase(id); continue;
      }
      if (lh === rh) { setBase(id, Math.max(lat, r.updatedAt), lh); continue; }   // mindkét oldalon ugyanaz a tartalom
      if (b && String(l.kind) !== 'slides') {
        const localChanged = lh !== b.h; const remoteChanged = rh !== b.h;
        if (!localChanged && remoteChanged) { applyRemote(r); continue; }
        if (localChanged && !remoteChanged) { pushLocal(l, zip, extraOf(r)); continue; }
        if (localChanged && remoteChanged) {
          // valódi ütközés: a távoli változat lesz az eredeti, a helyi ütközési másolatként marad meg
          conflictCopy(l); applyRemote(r); continue;
        }
      }
      // TreeSlides (legfrissebb nyer) vagy nincs alapvonal: a frissebb győz, azonos időnél a desktop tartalma
      if (lat > r.updatedAt) { pushLocal(l, zip, extraOf(r)); continue; }
      if (r.updatedAt > lat) { applyRemote(r); continue; }
      if (r.device !== 'android') { pushLocal(l, zip, extraOf(r)); continue; }
      setBase(id, r.updatedAt, rh); continue;
    }
    if (zip) pushLocal(l, zip, { expectRemoteMissing: true });
  }
  // 3) csak távoli elemek
  for (const [id, r] of remote) {
    if (local.has(id) || r.deleted) continue;
    applyRemote(r);
  }
  return { ops, skipped, base: nextBase };
}

const REASON_TEXT = {
  disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben.',
  rules: 'A Firestore szabályai nem engedik a dokumentum-szinkront (treeaiNotes/{syncId}/{doc=**}).',
  missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.',
  auth: 'A Firebase névtelen bejelentkezés nem sikerült.'
};
function errorText(err) { if (!err) return 'Ismeretlen hiba.'; return (err.relayReason && REASON_TEXT[err.relayReason]) || String(err.message || err); }

/* Az alapvonal (az utolsó szinkronizált változatok) tárolása: <dataDir>/docs-sync-base.json */
function baseFile() { return S.ctx && S.ctx.dataDir ? path.join(S.ctx.dataDir, 'docs-sync-base.json') : ''; }
function loadBase() { try { const f = baseFile(); if (!f || !fs.existsSync(f)) return {}; const o = JSON.parse(fs.readFileSync(f, 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; } }
function saveBase(b) { try { const f = baseFile(); if (!f) return; const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(b || {})); fs.renameSync(tmp, f); } catch (_) { /* az alapvonal mentése nem akadályozhatja a szinkront */ } }
function sha1hex(buf) { return crypto.createHash('sha1').update(buf && buf.length ? buf : Buffer.alloc(0)).digest('hex'); }

/* Egy boríték feltöltése a darabjaival együtt, és a felesleges régi darabok törlése. */
async function pushEnvelope(client, code, id, fields, precondition, chunks, staleChunks) {
  await client.patchDoc(pathFor(code), id, fields, precondition || {});
  if (chunks) {
    for (let i = 0; i < chunks.length; i++) {
      await client.patchDoc(chunkPathFor(code), chunkDocId(id, i), {
        id: chunkDocId(id, i), parent: id, seq: i, encVersion: ENC_VERSION, updatedAt: fields.updatedAt, ct: chunks[i]
      });
    }
  }
  const newN = chunks ? chunks.length : 0; const oldN = Math.max(0, Number(staleChunks) || 0);
  for (let i = newN; i < oldN; i++) { try { await client.deleteDoc(chunkPathFor(code), chunkDocId(id, i)); } catch (_) { /* a darab már nincs meg */ } }
}

/* 0.6.1: ütközési másolat feltöltése – a helyi változat új dokumentumként kerül fel a felhőbe. */
function conflictFields({ id, kind, title, updatedAt, zipBase64 }, code, syncId) {
  const fields = sealDoc({ id, kind, title, updatedAt, deleted: false, zipBase64 }, code, syncId);
  let chunks = null;
  if (fields.ct.length > MAX_CT_CHARS) {
    if (fields.ct.length > MAX_TOTAL_CHARS) return { skipped: true, size: fields.ct.length };
    chunks = []; for (let i = 0; i < fields.ct.length; i += CHUNK_CHARS) chunks.push(fields.ct.slice(i, i + CHUNK_CHARS));
    fields.chunked = true; fields.chunks = chunks.length; fields.size = fields.ct.length; fields.ct = '';
  }
  return { fields, chunks };
}

async function syncWith({ client, code, device = DEVICE } = {}) {
  const at = Date.now(); const cleanCode = String(code || '').trim();
  if (!cleanCode) return { ok: false, error: 'Nincs megadva szinkronkód.', at, pushed: 0, pulled: 0, removed: 0, skipped: [] };
  const syncId = roomId(cleanCode);
  let docs;
  try { docs = await client.listPath(pathFor(cleanCode), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, skipped: [] }; }
  // 0.4.2: ha van darabolt (nagy) távoli dokumentum, a darabjait is letöltjük és összefűzzük.
  let chunkDocs = [];
  if (docs.some((d) => d && d.chunked === true)) {
    try { chunkDocs = await client.listPath(chunkPathFor(cleanCode), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
    catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, skipped: [] }; }
  }
  let decoded;
  try { decoded = decodeRemoteDocs(docs, cleanCode, syncId, chunkDocs); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0, skipped: [] }; }
  const { items, tombstones } = studios.syncList();
  const base = loadBase();
  const planned = plan({ items, tombstones, remoteDocs: decoded, code: cleanCode, syncId, device, base });
  const { ops, skipped } = planned;
  const nextBase = planned.base || {};
  let pushed = 0; let pulled = 0; let removed = 0; const conflictList = [];
  const restoreBase = (id) => { if (base[id]) nextBase[id] = { at: msOf(base[id].at), h: String(base[id].h || '') }; else delete nextBase[id]; };
  for (const op of ops) {
    if (op.type === 'pushDoc') {
      try { await pushEnvelope(client, cleanCode, op.id, op.fields, op.expectedRemoteUpdateTime ? { updateTime: op.expectedRemoteUpdateTime } : (op.expectRemoteMissing ? { exists: false } : {}), op.chunks, op.staleChunks); }
      catch (err) { saveBase(nextBase); return { ok: false, error: errorText(err), at, pushed, pulled, removed, skipped, conflicts: conflictList.length, conflictList }; }
      pushed++;
      if (op.fields.deleted) delete nextBase[op.id]; else nextBase[op.id] = { at: op.fields.updatedAt, h: op.hash };
    } else if (op.type === 'dropTombstone') { studios.dropTombstone(op.id); }
    else if (op.type === 'removeLocal') { studios.remove(op.kind, op.id, { remote: false, tombstone: false }); removed++; delete nextBase[op.id]; }
    else if (op.type === 'conflictCopy') {
      // 0.6.1: a helyi változat megőrzése új dokumentumként, majd feltöltése a felhőbe
      let copy = null;
      try { copy = studios.saveConflictCopy(op.kind, op.id); } catch (_) { copy = null; }
      if (copy) {
        try {
          const zip = studios.rawZip(op.kind, copy.id);
          const cf = conflictFields({ id: copy.id, kind: op.kind, title: copy.title, updatedAt: copy.updatedAt, zipBase64: zip ? zip.toString('base64') : '' }, cleanCode, syncId);
          if (cf.skipped) { skipped.push({ id: copy.id, title: copy.title, reason: `túl nagy a felhőszinkronhoz (${Math.round(cf.size / 1024)} kB)` }); }
          else {
            await pushEnvelope(client, cleanCode, copy.id, cf.fields, { exists: false }, cf.chunks, 0);
            pushed++; conflictList.push({ id: op.id, copyId: copy.id, title: copy.title });
            nextBase[copy.id] = { at: copy.updatedAt, h: sha1hex(zip || Buffer.alloc(0)) };
          }
        } catch (err) { saveBase(nextBase); return { ok: false, error: errorText(err), at, pushed, pulled, removed, skipped, conflicts: conflictList.length, conflictList }; }
      }
    }
    else if (op.type === 'applyRemote') {
      let ok = false; try { ok = studios.applyCloudDoc(op); } catch (_) { ok = false; }
      if (ok) { pulled++; if (op.zipHash) nextBase[op.id] = { at: op.updatedAt, h: op.zipHash }; } else restoreBase(op.id);
    }
  }
  saveBase(nextBase);
  return { ok: true, pushed, pulled, removed, skipped, conflicts: conflictList.length, conflictList, at };
}

function init(options = {}) {
  stop();
  S.ctx = { store: options.store, vault: options.vault, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  S.busy = null; return module.exports;
}
function clientFor(overrides = {}) { if (!S.ctx) throw new Error('A dokumentum-szinkron nincs inicializálva.'); return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides }); }
function getCode() { try { return String(notesSync().getCode() || '').trim(); } catch (_) { return ''; } }
function enabled() { try { return (S.ctx.store.getSettings().sync || {}).enabled === true; } catch (_) { return false; } }
function status() {
  const st = (S.ctx && S.ctx.store.getSettings().docsSync) || {};
  return { enabled: enabled(), hasCode: !!getCode(), lastSyncAt: Number(st.lastSyncAt) || 0, lastPushed: Number(st.lastPushed) || 0, lastPulled: Number(st.lastPulled) || 0, lastRemoved: Number(st.lastRemoved) || 0, lastConflicts: Number(st.lastConflicts) || 0, lastError: String(st.lastError || ''), lastSkipped: Array.isArray(st.lastSkipped) ? st.lastSkipped : [], syncing: !!S.busy };
}
function emitStatus() { try { S.ctx.emit('docs:sync', status()); } catch (_) { /* ignore */ } }
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.lastSyncAt = res.at || Date.now(); patch.lastPushed = res.pushed || 0; patch.lastPulled = res.pulled || 0; patch.lastRemoved = res.removed || 0; patch.lastConflicts = res.conflicts || 0; patch.lastError = ''; patch.lastSkipped = (res.skipped || []).map((x) => ({ title: x.title || x.id, reason: x.reason || '' })); }
  else patch.lastError = String(res.error || 'A szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ docsSync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A dokumentum-szinkron nincs inicializálva.' };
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
    if (res.ok && (res.pushed || res.pulled || res.removed)) { try { S.ctx.emit('studios:changed', { action: 'sync' }); } catch (_) { /* ignore */ } }
    return res;
  })();
  try { const res = await S.busy; S.busy = null; emitStatus(); return { ...res, status: status() }; }
  finally { if (S.busy) { S.busy = null; emitStatus(); } }
}
function touch(delayMs = AUTO_DEBOUNCE_MS) {
  if (!S.ctx || S.busy) return;
  if (!enabled() || !getCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, Math.max(0, Number(delayMs) || 0));
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return; stop();
  S.first = setTimeout(() => { S.first = null; try { if (enabled() && getCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => { try { if (!S.busy && enabled() && getCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, AUTO_INTERVAL_MS);
  if (S.timer.unref) S.timer.unref();
}
function stop() { if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; } if (S.first) { clearTimeout(S.first); S.first = null; } if (S.timer) { clearInterval(S.timer); S.timer = null; } }

module.exports = { COLLECTION, DIR, DEVICE, ENC_VERSION, MAX_CT_CHARS, CHUNK_CHARS, MAX_TOTAL_CHARS, chunkPathFor, chunkDocId, AUTO_INTERVAL_MS, AUTO_DEBOUNCE_MS, roomId, pathFor, sealDoc, decodeRemoteDocs, plan, errorText, syncWith, init, clientFor, getCode, status, syncNow, touch, startAuto, stop, loadBase, saveBase, baseFile };
