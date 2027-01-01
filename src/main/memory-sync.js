'use strict';
/* TreeAI 0.4.7 – titkosított memória-szinkron (laptop ↔ Android, közös protokoll).
 *
 * Ugyanaz a szoba és kulcs, mint a jegyzet- és chat-szinkronnál (notes-sync.js / chat-sync.js):
 *   syncId = base64url(sha256('treeai-notes-room|' + kód)).slice(0, 32)
 *   kulcs  = PBKDF2-HMAC-SHA256(kód, 'treeai-notes-salt-v1|' + syncId, 210000)
 * A memóriaelemek a treeaiNotes/{syncId}/memory gyűjteményben, AES-256-GCM borítékban (encVersion 2)
 * utaznak – a Firestore-szabály (treeaiNotes/{syncId}/{doc=**}) így változtatás nélkül engedi.
 * A boríték nyílt tartalma (payload) közös JSON:
 *   { v:2, id, scope:'global'|'agent:<id>', agentId, text, createdAt, updatedAt, source, deleted? }
 * Ütközés: a frissebb updatedAt nyer; azonos időnél a desktop nyer. Törlés: deleted:true tombstone.
 * Az Android oldal (CloudMemory.kt) ugyanezt a formátumot használja.
 */
const fs = require('fs');
const path = require('path');
const relay = require('./relay');
const notesSync = require('./notes-sync');
const memory = require('./memory');

const COLLECTION = notesSync.COLLECTION;
const DIR = 'memory';
const DEVICE = 'desktop';
const ENC_VERSION = 2;
const MAX_CT_CHARS = 850000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 8000;
const AUTO_DEBOUNCE_MS = 4000;
const STATE_FILE = 'memory-sync-state.json';
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null, state: null };

function roomId(code) { return notesSync.roomId(code); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? t : 0;
}
function isoOf(ms) { const t = msOf(ms); return t ? new Date(t).toISOString() : new Date().toISOString(); }
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

function payloadOf(item) {
  const p = {
    v: ENC_VERSION,
    id: String(item.id),
    scope: String(item.scope || 'global'),
    agentId: String(item.agentId || ''),
    text: String(item.text || '').slice(0, 500),
    createdAt: msOf(item.createdAt),
    updatedAt: msOf(item.updatedAt || item.createdAt),
    source: String(item.source || 'user').slice(0, 20)
  };
  if (item.deleted) p.deleted = true;
  return p;
}
function itemFromPayload(p) {
  return {
    id: String(p.id || ''),
    scope: String(p.scope || 'global'),
    agentId: String(p.agentId || ''),
    text: String(p.text || ''),
    createdAt: isoOf(p.createdAt),
    updatedAt: isoOf(p.updatedAt || p.createdAt),
    source: String(p.source || 'user'),
    deleted: p.deleted === true
  };
}

function decodeRemoteDocs(docs, code, syncId) {
  return (docs || []).map((d) => {
    if (!d) return null;
    const id = String(d.id || d._id || '');
    if (!id) return null;
    const encVersion = d.encVersion == null ? 0 : Number(d.encVersion);
    if (encVersion !== ENC_VERSION) throw new Error(`Ismeretlen memória-szinkron encVersion: ${d.encVersion}`);
    if (typeof d.ct !== 'string' || !d.ct) throw new Error(`A memória-szinkron dokumentum (${id}) titkosított tartalma hiányzik.`);
    let payload;
    try { payload = relay.RelayCrypto.openRaw(String(code).trim(), syncId, d.ct); }
    catch (err) { throw new Error(`A memória-szinkron dokumentum (${id}) nem fejthető vissza: ${err.message || err}`); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`A memória-szinkron dokumentum (${id}) tartalma érvénytelen.`);
    return { id, payload, updatedAt: msOf(d.updatedAt), deleted: d.deleted === true || payload.deleted === true, device: String(d.device || ''), ...(d._updateTime ? { _updateTime: d._updateTime } : {}) };
  }).filter(Boolean);
}
function encryptedFields(id, payload, at, deleted, device, code, syncId) {
  return { id: String(id), updatedAt: msOf(at), rev: 1, deleted: !!deleted, device: String(device || DEVICE), encVersion: ENC_VERSION, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId, payload) };
}

/* plan(): tiszta függvény – helyi memóriaelemek + állapot + távoli dokumentumok → műveletek. */
function plan({ items = [], state = {}, remoteDocs = [], device = DEVICE, code, syncId, nowMs = Date.now() } = {}) {
  const local = new Map();
  for (const it of items || []) if (it && it.id) local.set(String(it.id), it);
  const live = new Map(); const dead = new Map();
  for (const d of remoteDocs || []) { if (!d || !d.id) continue; (d.deleted ? dead : live).set(String(d.id), d); }
  const ops = [];
  const st = (state && typeof state === 'object') ? state : {};
  const push = (id, payload, at, deleted, remote) => {
    const op = { type: 'pushDoc', id: String(id), fields: encryptedFields(id, payload, at, deleted, device, code, syncId) };
    if (remote && remote._updateTime) op.expectedRemoteUpdateTime = remote._updateTime; else op.expectRemoteMissing = !remote;
    ops.push(op);
  };
  const setState = (id, syncedAt, deletedAt = 0) => ops.push({ type: 'state', id: String(id), syncedAt: msOf(syncedAt), deletedAt: msOf(deletedAt) });
  const pendingDelete = new Set();

  for (const [id, it] of local) {
    const lat = msOf(it.updatedAt || it.createdAt);
    const r = live.get(id); const d = dead.get(id);
    const payload = payloadOf(it);
    if (it.deleted) {
      if (r && r.updatedAt > lat) { ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt }); setState(id, r.updatedAt, 0); continue; }
      if (r && r.updatedAt === lat && stable(payload) === stable(r.payload)) { setState(id, lat, lat); continue; }
      push(id, payload, Math.max(lat, nowMs), true, r || d);
      setState(id, Math.max(lat, nowMs), Math.max(lat, nowMs));
      pendingDelete.add(id);
      continue;
    }
    if (d) {
      if (d.updatedAt > lat) { ops.push({ type: 'removeLocal', id }); setState(id, d.updatedAt, d.updatedAt); continue; }
      push(id, payload, lat, false, d); setState(id, lat, 0); continue;
    }
    if (!r) { push(id, payload, lat, false, null); setState(id, lat, 0); continue; }
    if (r.updatedAt > lat) { ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt }); setState(id, r.updatedAt, 0); continue; }
    if (r.updatedAt === lat) {
      if (stable(payload) === stable(r.payload)) { setState(id, lat, 0); continue; }
      if (String(device) === 'desktop' && String(r.device) !== 'desktop') { push(id, payload, lat + 1, false, r); setState(id, lat + 1, 0); continue; }
      ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt }); setState(id, r.updatedAt, 0); continue;
    }
    push(id, payload, lat, false, r); setState(id, lat, 0);
  }
  for (const [id, r] of live) {
    if (local.has(id) || pendingDelete.has(id)) continue;
    const s = st[id];
    if (s && s.deletedAt && s.deletedAt >= r.updatedAt) {
      push(id, { v: ENC_VERSION, id, scope: String(r.payload.scope || 'global'), agentId: String(r.payload.agentId || ''), text: '', createdAt: r.updatedAt, updatedAt: s.deletedAt, source: 'user', deleted: true }, s.deletedAt, true, r);
      setState(id, s.deletedAt, s.deletedAt);
      continue;
    }
    ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt });
    setState(id, r.updatedAt, 0);
  }
  return { ops };
}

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
async function syncWith({ store, client, code, state, device = DEVICE, nowMs } = {}) {
  const at = Date.now(); const clean = String(code || '').trim();
  const fail = (error, extra = {}) => ({ ok: false, error, at, pushed: 0, pulled: 0, removed: 0, changedIds: [], ...extra });
  if (!clean) return fail('Nincs megadva szinkronkód.');
  const syncId = roomId(clean);
  let docs;
  try { docs = await client.listPath(pathFor(clean), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
  catch (err) { return fail(notesSync.errorText(err)); }
  let remoteDocs;
  try { remoteDocs = decodeRemoteDocs(docs, clean, syncId); }
  catch (err) { return fail(String(err.message || err)); }
  const st = state || {};
  const { ops } = plan({ items: memory.listRaw(), state: st, remoteDocs, device, code: clean, syncId, nowMs });
  let pushed = 0; let pulled = 0; let removed = 0; const changedIds = [];
  for (const op of ops) {
    if (op.type === 'pushDoc') {
      try {
        await client.patchDoc(pathFor(clean), op.id, op.fields,
          op.expectedRemoteUpdateTime ? { updateTime: op.expectedRemoteUpdateTime } : (op.expectRemoteMissing ? { exists: false } : {}));
      } catch (err) { return { ok: false, error: notesSync.errorText(err), at, pushed, pulled, removed, changedIds }; }
      pushed++;
    } else if (op.type === 'state') {
      st[op.id] = { syncedAt: op.syncedAt, deletedAt: op.deletedAt || 0 };
    } else if (op.type === 'applyLocal') {
      const it = itemFromPayload({ ...op.payload, id: op.id, updatedAt: op.updatedAt });
      if (memory.applyRemote(it)) { pulled++; if (!changedIds.includes(op.id)) changedIds.push(op.id); }
    } else if (op.type === 'removeLocal') {
      if (memory.removeLocal(op.id)) { removed++; if (!changedIds.includes(op.id)) changedIds.push(op.id); }
    }
  }
  return { ok: true, pushed, pulled, removed, changedIds, at };
}

function init(options = {}) {
  stop();
  S.ctx = { store: options.store, vault: options.vault, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  S.busy = null; S.state = null;
  loadState();
  return module.exports;
}
function clientFor(overrides = {}) {
  if (!S.ctx) throw new Error('A memória-szinkron nincs inicializálva.');
  return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides });
}
function getCode() { try { return notesSync.getCode(); } catch (_) { return ''; } }
function hasCode() { return !!getCode(); }
function status() {
  const st = (S.ctx && S.ctx.store.getSettings().sync) || {};
  return { enabled: st.memory === true, hasCode: hasCode(), lastSyncAt: Number(st.memoryLastSyncAt) || 0, lastPushed: Number(st.memoryLastPushed) || 0, lastPulled: Number(st.memoryLastPulled) || 0, lastRemoved: Number(st.memoryLastRemoved) || 0, lastError: String(st.memoryLastError || ''), syncing: !!S.busy };
}
function emitStatus() { try { S.ctx.emit('memorysync:status', status()); } catch (_) {} }
function configure(payload = {}) {
  if (!S.ctx) throw new Error('A memória-szinkron nincs inicializálva.');
  if (payload.enabled !== undefined) S.ctx.store.updateSettings({ sync: { memory: payload.enabled === true } });
  const st = status(); emitStatus();
  if (st.enabled && st.hasCode) touch(0);
  return st;
}
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.memoryLastSyncAt = res.at || Date.now(); patch.memoryLastPushed = res.pushed || 0; patch.memoryLastPulled = res.pulled || 0; patch.memoryLastRemoved = res.removed || 0; patch.memoryLastError = ''; }
  else patch.memoryLastError = String(res.error || 'A memória-szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ sync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A memória-szinkron nincs inicializálva.' };
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } } return syncNow(); }
  S.busy = (async () => {
    let res;
    try {
      const st = S.ctx.store.getSettings().sync || {};
      const code = getCode();
      if (st.memory !== true) res = { ok: false, error: 'A memória-szinkron nincs bekapcsolva.', at: Date.now() };
      else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() };
      else res = await syncWith({ store: S.ctx.store, client: clientFor(), code, state: loadState(), device: DEVICE });
    } catch (err) { res = { ok: false, error: notesSync.errorText(err), at: Date.now() }; }
    saveState();
    recordResult(res);
    if (res.ok && res.changedIds && res.changedIds.length) {
      try { S.ctx.emit('memory:changed', { action: 'sync', changedIds: res.changedIds }); } catch (_) { /* ignore */ }
    }
    return res;
  })();
  let out = null;
  try { const res = await S.busy; S.busy = null; emitStatus(); out = { ...res, status: status() }; return out; }
  finally { if (S.busy) { S.busy = null; emitStatus(); } }
}
function touch(delayMs = AUTO_DEBOUNCE_MS) {
  if (!S.ctx || S.busy) return;
  const st = S.ctx.store.getSettings().sync || {};
  if (st.memory !== true || !hasCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, Math.max(0, Number(delayMs) || 0));
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return;
  stop();
  S.first = setTimeout(() => {
    S.first = null;
    try { const st = S.ctx.store.getSettings().sync || {}; if (st.memory === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => {
    try { const st = S.ctx.store.getSettings().sync || {}; if (!S.busy && st.memory === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_INTERVAL_MS);
  if (S.timer.unref) S.timer.unref();
}
function stop() {
  if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; }
  if (S.first) { clearTimeout(S.first); S.first = null; }
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
}

module.exports = {
  COLLECTION, DIR, DEVICE, ENC_VERSION, MAX_CT_CHARS, AUTO_INTERVAL_MS, AUTO_DEBOUNCE_MS, STATE_FILE,
  roomId, pathFor, msOf, stable, payloadOf, itemFromPayload, decodeRemoteDocs, encryptedFields, plan, syncWith,
  init, clientFor, getCode, hasCode, status, configure, syncNow, touch, startAuto, stop, loadState, saveState
};
