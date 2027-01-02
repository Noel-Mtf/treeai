'use strict';
/* TreeAI 0.5.0 – „több adat” titkosított szinkron (laptop ↔ Android, közös protokoll).
 *
 * Ugyanaz a szoba és kulcs, mint a jegyzet-szinkronnál (notes-sync.js):
 *   syncId = base64url(sha256('treeai-notes-room|' + kód)).slice(0, 32)
 *   kulcs  = PBKDF2-HMAC-SHA256(kód, 'treeai-notes-salt-v1|' + syncId, 210000)
 * A dokumentumok a treeaiNotes/{syncId}/more gyűjteményben, AES-256-GCM borítékban
 * (encVersion 2) utaznak – a Firestore-szabály (treeaiNotes/{syncId}/{doc=**}) így
 * változtatás nélkül engedi.
 *
 * Dokumentum-azonosító:
 *   rekord-típus (pl. agents):  {item}__{rekordId}     → pl. agents__agent_ab12cd
 *   egyedi típus (pl. prefs):   {item}                 → pl. prefs
 * A nyílt tartalom (payload) közös JSON, mindkét platformon ugyanaz:
 *   { v:2, item, id, updatedAt, deleted?, data:{...} }
 * A data a rekord mezői (a két eszköz közös mezőnevei; az ismeretlen mezőket mindkét
 * oldal változtatás nélkül átengedi, hogy egyik platform se veszítsen adatot).
 * Törlés: tombstone dokumentum (deleted:true, data nélkül) + helyi állapotfájl
 * (data-sync-state.json). Ütközés: a frissebb updatedAt nyer; azonos időnél a desktop nyer.
 */
const fs = require('fs');
const path = require('path');
const relay = require('./relay');
const notesSync = require('./notes-sync');

const COLLECTION = notesSync.COLLECTION;
const DIR = 'more';
const DEVICE = 'desktop';
const ENC_VERSION = 2;
const MAX_CT_CHARS = 850000;              // a Firestore dokumentum limit 1 MiB – marad hely a többi mezőnek
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 9000;
const AUTO_DEBOUNCE_MS = 4000;
const STATE_FILE = 'data-sync-state.json';
const DEBUG = process.env.TREEAI_SYNC_DEBUG || '';   // pl. /tmp/treeai-sync-debug.log – csak hibakereséshez
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null, state: null, adapters: [] };

function roomId(code) { return notesSync.roomId(code); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? t : 0;
}
/* Kanonikus JSON (rendezett kulcsok): két eszköz payloadját így lehet összehasonlítani. */
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}
function docIdFor(item, kind, id) { return kind === 'single' ? String(item) : `${item}__${id}`; }
/* A dokumentum-azonosítóból visszaadja a típust és a rekord-azonosítót. */
function parseDocId(docId) {
  const s = String(docId || '');
  const i = s.indexOf('__');
  if (i < 0) return { item: s, id: s };
  return { item: s.slice(0, i), id: s.slice(i + 2) };
}

/* ------------------------------ payload -------------------------------- */
function payloadFor(item, id, data, at, deleted) {
  const p = { v: ENC_VERSION, item: String(item), id: String(id), updatedAt: msOf(at) };
  if (deleted) p.deleted = true;
  else p.data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return p;
}
/* Távoli dokumentumok feloldása. A nem támogatott típusokat (más platform itemjei)
 * egyszerűen kihagyjuk – a felhőben érintetlenül maradnak. */
function decodeRemoteDocs(docs, code, syncId, supported) {
  const out = [];
  for (const d of docs || []) {
    if (!d) continue;
    const docId = String(d.id || d._id || '');
    if (!docId) continue;
    const parsed = parseDocId(docId);
    if (supported && !supported.has(parsed.item)) continue;
    const encVersion = d.encVersion == null ? 0 : Number(d.encVersion);
    if (encVersion !== ENC_VERSION) throw new Error(`Ismeretlen adat-szinkron encVersion: ${d.encVersion}`);
    if (typeof d.ct !== 'string' || !d.ct) throw new Error(`Az adat-szinkron dokumentum (${docId}) titkosított tartalma hiányzik.`);
    let payload;
    try { payload = relay.RelayCrypto.openRaw(String(code).trim(), syncId, d.ct); }
    catch (err) { throw new Error(`Az adat-szinkron dokumentum (${docId}) nem fejthető vissza: ${err.message || err}`); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`Az adat-szinkron dokumentum (${docId}) tartalma érvénytelen.`);
    out.push({
      docId, item: parsed.item, id: String(payload.id || parsed.id || ''), payload,
      updatedAt: msOf(d.updatedAt), deleted: d.deleted === true, device: String(d.device || ''),
      ...(d._updateTime ? { _updateTime: d._updateTime } : {})
    });
  }
  return out;
}
function encryptedFields(docId, payload, at, deleted, device, code, syncId) {
  return { id: String(docId), updatedAt: msOf(at), rev: 1, deleted: !!deleted, device: String(device || DEVICE), encVersion: ENC_VERSION, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId, payload) };
}

/* ------------------------------- terv ---------------------------------- */
/* planItem() tiszta függvény: egy típus helyi rekordjai + szinkron-állapot + távoli
 * dokumentumok → műveletek. Ugyanaz a logika, mint a chat-szinkronnál (chat-sync.js). */
function planItem({ item, kind = 'records', locals = [], state = {}, remoteDocs = [], device = DEVICE, code, syncId, nowMs = Date.now() } = {}) {
  const local = new Map();
  for (const r of locals || []) if (r && r.id != null && r.id !== '') local.set(String(r.id), r);
  const live = new Map(); const dead = new Map();
  for (const d of remoteDocs || []) { if (!d || d.id == null) continue; (d.deleted ? dead : live).set(String(d.id), d); }
  const ops = [];
  const st = (state && typeof state === 'object') ? state : {};
  const push = (id, payload, at, deleted, remote) => {
    const docId = docIdFor(item, kind, id);
    const op = { type: 'pushDoc', docId, fields: encryptedFields(docId, payload, at, deleted, device, code, syncId) };
    if (remote && remote._updateTime) op.expectedRemoteUpdateTime = remote._updateTime; else op.expectRemoteMissing = !remote;
    ops.push(op);
  };
  const setState = (id, syncedAt, deletedAt = 0) => ops.push({ type: 'state', id: String(id), syncedAt: msOf(syncedAt), deletedAt: msOf(deletedAt) });
  const pendingDelete = new Set();

  /* 1) Helyben törölt (a felhőben még élő) rekordok → törlés-jelölő. */
  for (const [id, s] of Object.entries(st)) {
    if (!s || local.has(id) || s.deletedAt) continue;
    const r = live.get(id); const d = dead.get(id);
    if (r && r.updatedAt > msOf(s.syncedAt)) {           // közben a másik eszközön módosult → visszahozzuk
      ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt, device: String(r.device || '') });
      setState(id, r.updatedAt, 0);
      continue;
    }
    const at = Math.max(Math.round(Number(nowMs) || Date.now()), msOf(s.syncedAt) + 1);
    push(id, payloadFor(item, id, null, at, true), at, true, r || d);
    setState(id, at, at);
    pendingDelete.add(id);
  }

  /* 2) Helyi rekordok. */
  for (const [id, rec] of local) {
    const lat = Math.max(1, msOf(rec.updatedAt));
    const payload = payloadFor(item, id, rec.data, lat, false);
    const r = live.get(id); const d = dead.get(id);
    if (d) {
      if (d.updatedAt > lat) { ops.push({ type: 'removeLocal', id }); setState(id, d.updatedAt, d.updatedAt); continue; }
      push(id, payload, lat, false, d); setState(id, lat, 0); continue;
    }
    if (!r) { push(id, payload, lat, false, null); setState(id, lat, 0); continue; }
    if (r.updatedAt > lat) { ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt, device: String(r.device || '') }); setState(id, r.updatedAt, 0); continue; }
    if (r.updatedAt === lat) {
      if (stable(payload) === stable(r.payload)) { setState(id, lat, 0); continue; }
      if (String(device) === 'desktop' && String(r.device) !== 'desktop') { push(id, payload, lat + 1, false, r); setState(id, lat + 1, 0); continue; }
      ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt, device: String(r.device || '') }); setState(id, r.updatedAt, 0); continue;
    }
    push(id, payload, lat, false, r); setState(id, lat, 0);
  }

  /* 3) Távoli, helyben nem létező rekordok. */
  for (const [id, r] of live) {
    if (local.has(id) || pendingDelete.has(id)) continue;
    const s = st[id];
    if (s && s.deletedAt && s.deletedAt >= r.updatedAt) {
      push(id, payloadFor(item, id, null, s.deletedAt, true), s.deletedAt, true, r);
      setState(id, s.deletedAt, s.deletedAt);
      continue;
    }
    ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt, device: String(r.device || '') });
    setState(id, r.updatedAt, 0);
  }
  return { ops };
}

/* ------------------------------- szinkron ------------------------------- */
function loadState() {
  if (S.state) return S.state;
  S.state = {};
  try {
    const f = S.ctx && S.ctx.dataDir ? path.join(S.ctx.dataDir, STATE_FILE) : '';
    if (f && fs.existsSync(f)) {
      const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (raw && typeof raw.items === 'object' && raw.items) S.state = raw.items;
    }
  } catch (_) { S.state = {}; }
  return S.state;
}
function saveState() {
  try {
    if (!S.ctx || !S.ctx.dataDir || !S.state) return;
    fs.mkdirSync(S.ctx.dataDir, { recursive: true });
    fs.writeFileSync(path.join(S.ctx.dataDir, STATE_FILE), JSON.stringify({ version: 1, items: S.state }), 'utf8');
  } catch (_) { /* ignore */ }
}
function singleLocal(adapter) {
  let got = null;
  try { got = adapter.get(); } catch (_) { got = null; }
  if (!got || typeof got !== 'object') return [];
  const id = String(adapter.id);
  return [{ id, updatedAt: msOf(got.updatedAt), data: got.data && typeof got.data === 'object' ? got.data : {} }];
}
async function syncWith({ client, code, state, adapters = [], enabled = null, device = DEVICE, nowMs } = {}) {
  const at = Date.now(); const clean = String(code || '').trim();
  const fail = (error, extra = {}) => ({ ok: false, error, at, pushed: 0, pulled: 0, removed: 0, skipped: 0, skippedItems: [], changedItems: [], ...extra });
  if (!clean) return fail('Nincs megadva szinkronkód.');
  const syncId = roomId(clean);
  const list = (adapters || []).filter((a) => a && a.id && (!enabled || enabled(a.id) !== false));
  if (!list.length) return { ok: true, at, pushed: 0, pulled: 0, removed: 0, skipped: 0, skippedItems: [], changedItems: [] };
  let docs;
  try { docs = await client.listPath(pathFor(clean), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
  catch (err) { return fail(notesSync.errorText(err)); }
  let remote;
  try { remote = decodeRemoteDocs(docs, clean, syncId, new Set(list.map((a) => String(a.id)))); }
  catch (err) { return fail(String(err.message || err)); }
  const st = state || {};
  let pushed = 0; let pulled = 0; let removed = 0; let skipped = 0; const skippedItems = []; const changedItems = []; const debugLog = [];
  const partial = () => ({ ok: false, at, pushed, pulled, removed, skipped, skippedItems, changedItems });
  for (const a of list) {
    const item = String(a.id);
    const ist = st[item] && typeof st[item] === 'object' ? st[item] : (st[item] = {});
    let locals = [];
    try { locals = a.kind === 'single' ? singleLocal(a) : (a.list() || []); } catch (_) { locals = []; }
    let ops = [];
    try { ops = planItem({ item, kind: a.kind || 'records', locals, state: ist, remoteDocs: remote.filter((d) => d.item === item), device, code: clean, syncId, nowMs }).ops; }
    catch (_) { continue; }
    for (const op of ops) {
      if (op.type === 'pushDoc') {
        if (op.fields.ct.length > MAX_CT_CHARS && !op.fields.deleted) { skipped++; if (skippedItems.length < 12) skippedItems.push(`${item}/${op.docId.slice(item.length + 2)}`); continue; }
        try {
          await client.patchDoc(pathFor(clean), op.docId, op.fields,
            op.expectedRemoteUpdateTime ? { updateTime: op.expectedRemoteUpdateTime } : (op.expectRemoteMissing ? { exists: false } : {}));
        } catch (err) { return { ...partial(), error: notesSync.errorText(err) }; }
        pushed++;
      } else if (op.type === 'state') {
        ist[op.id] = { syncedAt: op.syncedAt, deletedAt: op.deletedAt || 0 };
      } else if (op.type === 'applyLocal') {
        let changed = false;
        try {
          /* 0.5.1: a második argumentum a küldő eszköz (device) – az eszközönkénti típusok így tudják
           * eldönteni, hogy a saját rekordjuk vagy a másik eszközé (a régi adapterek figyelmen kívül hagyják). */
          if (a.kind === 'single') changed = a.apply(op.payload.data && typeof op.payload.data === 'object' ? op.payload.data : {}, op.updatedAt, op.device || '') === true;
          else changed = a.apply({ ...(op.payload.data && typeof op.payload.data === 'object' ? op.payload.data : {}), id: op.id, updatedAt: op.updatedAt }, op.device || '') === true;
        } catch (_) { changed = false; }
        if (changed) { pulled++; if (!changedItems.includes(item)) changedItems.push(item); }
        if (DEBUG) debugLog.push(`${item}/${op.id}:${changed ? 'changed' : 'unchanged'}`);
      } else if (op.type === 'removeLocal') {
        let changed = false;
        try { changed = a.remove(op.id) === true; } catch (_) { changed = false; }
        if (changed) { removed++; if (!changedItems.includes(item)) changedItems.push(item); }
      }
    }
  }
  if (DEBUG) { try { fs.appendFileSync(DEBUG, `${new Date(at).toISOString()} pushed=${pushed} pulled=${pulled} removed=${removed} changed=[${changedItems.join(',')}] applied=[${debugLog.join(' ')}]\n`); } catch (_) { /* ignore */ } }
  return { ok: true, at, pushed, pulled, removed, skipped, skippedItems, changedItems };
}

/* ------------------------------ életciklus ------------------------------ */
function init(options = {}) {
  stop();
  S.ctx = { store: options.store, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  S.adapters = Array.isArray(options.adapters) ? options.adapters : [];
  S.busy = null; S.state = null;
  loadState();
  return module.exports;
}
function clientFor(overrides = {}) {
  if (!S.ctx) throw new Error('Az adat-szinkron nincs inicializálva.');
  return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides });
}
function getCode() { try { return notesSync.getCode(); } catch (_) { return ''; } }
function hasCode() { return !!getCode(); }
function syncSettings() { try { return (S.ctx && S.ctx.store.getSettings().sync) || {}; } catch (_) { return {}; } }
function itemEnabled(id) { const st = syncSettings(); const map = st.moreItems && typeof st.moreItems === 'object' ? st.moreItems : {}; return map[id] !== false; }
function items() {
  const st = syncSettings();
  const map = st.moreItems && typeof st.moreItems === 'object' ? st.moreItems : {};
  return (S.adapters || []).map((a) => ({ id: String(a.id), title: String(a.title || a.id), group: String(a.group || ''), kind: a.kind === 'single' ? 'single' : 'records', enabled: map[a.id] !== false }));
}
function status() {
  const st = syncSettings();
  return {
    enabled: st.more === true, hasCode: hasCode(), items: items(),
    lastSyncAt: Number(st.dataLastSyncAt) || 0, lastPushed: Number(st.dataLastPushed) || 0,
    lastPulled: Number(st.dataLastPulled) || 0, lastRemoved: Number(st.dataLastRemoved) || 0,
    lastSkipped: Number(st.dataLastSkipped) || 0, lastError: String(st.dataLastError || ''), syncing: !!S.busy
  };
}
function emitStatus() { try { S.ctx.emit('moredatasync:status', status()); } catch (_) {} }
function configure(payload = {}) {
  if (!S.ctx) throw new Error('Az adat-szinkron nincs inicializálva.');
  const patch = {};
  if (payload.enabled !== undefined) patch.more = payload.enabled === true;
  if (payload.items && typeof payload.items === 'object') {
    const cur = { ...(syncSettings().moreItems || {}) };
    for (const a of S.adapters || []) {
      if (payload.items[a.id] === undefined) continue;
      if (payload.items[a.id] === false) cur[a.id] = false; else delete cur[a.id];
    }
    patch.moreItems = cur;
  }
  if (payload.all === true) patch.moreItems = {};
  if (Object.keys(patch).length) S.ctx.store.updateSettings({ sync: patch });
  const st = status(); emitStatus();
  if (st.enabled && st.hasCode && payload.sync !== false) touch(0);
  return st;
}
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.dataLastSyncAt = res.at || Date.now(); patch.dataLastPushed = res.pushed || 0; patch.dataLastPulled = res.pulled || 0; patch.dataLastRemoved = res.removed || 0; patch.dataLastSkipped = res.skipped || 0; patch.dataLastError = ''; }
  else patch.dataLastError = String(res.error || 'Az adat-szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ sync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'Az adat-szinkron nincs inicializálva.' };
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } } return syncNow(); }
  S.busy = (async () => {
    let res;
    try {
      const st = syncSettings();
      const code = getCode();
      if (st.more !== true) res = { ok: false, error: 'Az adat-szinkron nincs bekapcsolva.', at: Date.now() };
      else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() };
      else res = await syncWith({ client: clientFor(), code, state: loadState(), adapters: S.adapters, enabled: itemEnabled, device: DEVICE });
    } catch (err) { res = { ok: false, error: notesSync.errorText(err), at: Date.now() }; }
    saveState();
    recordResult(res);
    if (res.ok && res.changedItems && res.changedItems.length) {
      try { S.ctx.emit('moredata:changed', { items: res.changedItems, action: 'sync' }); } catch (_) { /* ignore */ }
    }
    return res;
  })();
  let out = null;
  try { const res = await S.busy; S.busy = null; emitStatus(); out = { ...res, status: status() }; return out; }
  finally { if (S.busy) { S.busy = null; emitStatus(); } }
}
function touch(delayMs = AUTO_DEBOUNCE_MS) {
  if (!S.ctx || S.busy) return;
  const st = syncSettings();
  if (st.more !== true || !hasCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, Math.max(0, Number(delayMs) || 0));
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return;
  stop();
  S.first = setTimeout(() => {
    S.first = null;
    try { const st = syncSettings(); if (st.more === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => {
    try { const st = syncSettings(); if (!S.busy && st.more === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_INTERVAL_MS);
  if (S.timer.unref) S.timer.unref();
}
function stop() {
  if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; }
  if (S.first) { clearTimeout(S.first); S.first = null; }
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
}

module.exports = {
  COLLECTION, DIR, DEVICE, ENC_VERSION, MAX_CT_CHARS, AUTO_INTERVAL_MS, AUTO_FIRST_MS, AUTO_DEBOUNCE_MS, STATE_FILE,
  roomId, pathFor, msOf, stable, docIdFor, parseDocId, payloadFor, decodeRemoteDocs, encryptedFields, planItem, syncWith,
  init, clientFor, getCode, hasCode, items, status, configure, syncNow, touch, startAuto, stop, loadState, saveState
};
