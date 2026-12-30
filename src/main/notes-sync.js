'use strict';
/* TreeAI 0.3.3 – titkosított notes-sync (Androiddal közös protokoll). */
const crypto = require('crypto');
const path = require('path');
const relay = require('./relay');

const COLLECTION = 'treeaiNotes';
const DIR = 'notes';
const PREFIX = 'treeai-notes-room|';
const DEVICE = 'desktop';
const ENC_VERSION = 1;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const TOMBSTONE_TTL_MS = 60 * 24 * 3600 * 1000;
const TOMBSTONE_MAX = 500;
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 6000;
const AUTO_DEBOUNCE_MS = 4000;
const CODE_BLOB = 'notes_sync_code';
const CODE_MAX = 200;
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null };

function roomId(code) { return crypto.createHash('sha256').update(PREFIX + String(code || '').trim()).digest('base64url').slice(0, 32); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? t : 0;
}
function noteText(note) { return { title: String(note.title == null ? '' : note.title), body: String(note.body == null ? '' : note.body) }; }
function encryptedFields(note, device = DEVICE, code, syncId) {
  if (!code || !syncId) throw new Error('A notes-sync titkosításához kód és syncId szükséges.');
  const text = noteText(note);
  return {
    id: String(note.id), updatedAt: msOf(note.updatedAt), rev: Math.max(1, Math.round(Number(note.rev) || 1)),
    deleted: !!note.deleted, device: String(device || DEVICE), encVersion: ENC_VERSION,
    ct: relay.RelayCrypto.seal(String(code).trim(), syncId, text)
  };
}
function docFields(note, device = DEVICE, code, syncId) { return encryptedFields(note, device, code, syncId); }

/* A beolvasás itt szándékosan teljes és atomikus: hibás/idegen dokumentum esetén
 * még terv sem készül, így sem helyi, sem távoli adat nem módosul. */
function decodeRemoteDocs(docs, code, syncId) {
  return (docs || []).map((d) => {
    if (!d) return null;
    const id = String(d.id || d._id || '');
    if (!id) return null;
    const encVersion = d.encVersion == null ? 0 : Number(d.encVersion);
    if (encVersion !== 0 && encVersion !== ENC_VERSION) throw new Error(`Ismeretlen notes-sync encVersion: ${d.encVersion}`);
    let text; let legacy = false;
    if (encVersion === ENC_VERSION) {
      if (typeof d.ct !== 'string' || !d.ct) throw new Error(`A notes-sync dokumentum (${id}) titkosított tartalma hiányzik.`);
      try { text = relay.RelayCrypto.open(String(code).trim(), syncId, d.ct); }
      catch (err) { throw new Error(`A notes-sync dokumentum (${id}) nem fejthető vissza: ${err.message || err}`); }
    } else {
      legacy = true;
      if (d.title == null || d.body == null) throw new Error(`A notes-sync legacy dokumentum (${id}) hiányos.`);
      text = noteText(d);
    }
    return { id, ...text, updatedAt: msOf(d.updatedAt), rev: Math.max(1, Math.round(Number(d.rev) || 1)), deleted: d.deleted === true, device: String(d.device || ''), legacy, ...(d._updateTime ? { _updateTime: d._updateTime } : {}) };
  }).filter(Boolean);
}
function splitRemote(docs) {
  const live = new Map(); const deleted = new Map();
  for (const d of docs || []) {
    if (!d || !d.id) continue;
    const value = { ...d, id: String(d.id), updatedAt: msOf(d.updatedAt) };
    (value.deleted ? deleted : live).set(value.id, value);
  }
  return { live, deleted };
}

/* plan() tiszta függvény. A pushDoc mindig teljes dokumentumcsere; legacy esetben
 * azonos tartalom/idő esetén is létrejön migrációs írás. */
function plan({ notes = [], tombstones = [], remoteDocs = [], device = DEVICE, code, syncId } = {}) {
  const local = new Map((notes || []).filter((n) => n && n.id).map((n) => [String(n.id), n]));
  const { live, deleted } = splitRemote(remoteDocs); const ops = [];
  const push = (n, deletedFlag = false, at = n.updatedAt) => ({ type: 'pushDoc', id: String(n.id), fields: encryptedFields({ ...n, updatedAt: at, deleted: deletedFlag }, device, code, syncId) });
  for (const t of tombstones || []) {
    if (!t || !t.id) continue;
    const id = String(t.id); const at = msOf(t.updatedAt); const r = live.get(id); const d = deleted.get(id);
    if (r && r.updatedAt > at) { ops.push({ type: 'dropTombstone', id }); continue; }
    if (d && d.updatedAt >= at) { ops.push({ type: 'dropTombstone', id }); continue; }
    const existing = r || d;
    const tomb = { ...push({ id, title: '', body: '', rev: 1 }, true, at), expectedTombstoneAt: at };
    if (existing && existing._updateTime) tomb.expectedRemoteUpdateTime = existing._updateTime;
    else if (!existing) tomb.expectRemoteMissing = true;
    ops.push(tomb);
    ops.push({ type: 'dropTombstone', id }); live.delete(id);
  }
  for (const [id, d] of deleted) {
    const l = local.get(id);
    const pushWithPrecondition = (op) => { if (d._updateTime) op.expectedRemoteUpdateTime = d._updateTime; ops.push(op); };
    if (!l) { if (d.legacy) pushWithPrecondition(push(d, true, d.updatedAt)); continue; }
    if (msOf(l.updatedAt) > d.updatedAt) { pushWithPrecondition(push({ ...l, id }, false, msOf(l.updatedAt))); continue; }
    ops.push({ type: 'removeLocal', id, expectedLocalUpdatedAt: msOf(l.updatedAt) });
    local.delete(id);
    if (d.legacy) pushWithPrecondition(push(d, true, d.updatedAt));
  }
  for (const [id, l] of local) {
    const r = live.get(id); const lat = msOf(l.updatedAt); const text = noteText(l); let at = lat;
    if (r) {
      if (lat < r.updatedAt) {
        ops.push({ type: 'setLocal', id, ...r, reason: 'pull', expectedLocalUpdatedAt: lat });
        if (r.legacy) { const op = push(r, false, r.updatedAt); if (r._updateTime) op.expectedRemoteUpdateTime = r._updateTime; ops.push(op); }
        continue;
      }
      if (lat === r.updatedAt && (text.title !== r.title || text.body !== r.body)) {
        // Azonos időnél a desktop nyer az Androiddal szemben; nincs +1 ms.
        if (String(device) !== 'desktop' || !['android', 'phone'].includes(String(r.device))) continue;
      } else if (lat === r.updatedAt && !r.legacy) continue;
      else if (lat < r.updatedAt) continue;
    }
    if (at !== lat) ops.push({ type: 'setLocal', id, ...text, updatedAt: at, reason: 'bump', expectedLocalUpdatedAt: lat });
    ops.push({ ...push({ ...l, ...text, id }, false, at), expectedLocalUpdatedAt: lat, expectedRemoteUpdateTime: r && r._updateTime, expectRemoteMissing: !r });
  }
  for (const [id, r] of live) {
    if (local.has(id)) continue;
    ops.push({ type: 'setLocal', id, ...r, reason: 'pull', created: true, expectedLocalUpdatedAt: null });
    if (r.legacy) { const op = push(r, false, r.updatedAt); if (r._updateTime) op.expectedRemoteUpdateTime = r._updateTime; ops.push(op); }
  }
  return { ops };
}

const REASON_TEXT = { disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben.', rules: 'A Firestore szabályai nem engedik a jegyzet-felhőszinkront. A szabályokban a treeaiNotes/{syncId}/{doc=**} olvasása és írása engedélyezve legyen bejelentkezett felhasználóknak.', missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.', auth: 'A Firebase névtelen bejelentkezés nem sikerült.' };
function errorText(err) { if (!err) return 'Ismeretlen hiba.'; return (err.relayReason && REASON_TEXT[err.relayReason]) || String(err.message || err); }
function currentNote(store, id) { return (store.getNotesState().notes || []).find((n) => String(n.id) === String(id)) || null; }
function sameLocal(store, op) {
  const n = currentNote(store, op.id); const at = n ? msOf(n.updatedAt) : null;
  return op.expectedLocalUpdatedAt === undefined || at === op.expectedLocalUpdatedAt;
}
async function syncWith({ store, client, code, device = DEVICE } = {}) {
  const at = Date.now(); const cleanCode = String(code || '').trim();
  if (!cleanCode) return { ok: false, error: 'Nincs megadva szinkronkód.', at, pushed: 0, pulled: 0, removed: 0 };
  const syncId = roomId(cleanCode); let docs;
  try { docs = await client.listPath(pathFor(cleanCode), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0 }; }
  let decoded;
  try { decoded = decodeRemoteDocs(docs, cleanCode, syncId); }
  catch (err) { return { ok: false, error: errorText(err), at, pushed: 0, pulled: 0, removed: 0 }; }
  const state = store.getNotesState(); const { ops } = plan({ notes: state.notes || [], tombstones: state.tombstones || [], remoteDocs: decoded, device, code: cleanCode, syncId });
  let pushed = 0; let pulled = 0; let removed = 0;
  for (const op of ops) {
    if (op.type === 'pushDoc') {
      try {
        await client.patchDoc(pathFor(cleanCode), op.id, op.fields,
          op.expectedRemoteUpdateTime ? { updateTime: op.expectedRemoteUpdateTime } : (op.expectRemoteMissing ? { exists: false } : {}));
      } catch (err) { return { ok: false, error: errorText(err), at, pushed, pulled, removed }; }
      pushed++;
    } else if (op.type === 'dropTombstone') { store.removeNoteTombstone(op.id); }
    else if (op.type === 'removeLocal') { if (sameLocal(store, op) && store.removeNoteLocal(op.id)) removed++; }
    else if (op.type === 'setLocal') {
      if (!sameLocal(store, op)) continue; // közben helyben szerkesztették: nem írjuk felül
      store.applyCloudNote({ id: op.id, title: op.title, body: op.body, updatedAt: op.updatedAt }); if (op.reason === 'pull') pulled++;
    }
  }
  return { ok: true, pushed, pulled, removed, at };
}
function init(options = {}) { stop(); S.ctx = { store: options.store, vault: options.vault, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} }; S.busy = null; return module.exports; }
function clientFor(overrides = {}) { if (!S.ctx) throw new Error('A jegyzet-szinkron nincs inicializálva.'); return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides }); }
function getCode() { if (!S.ctx || !S.ctx.vault) return ''; try { return String(S.ctx.vault.getBlob(CODE_BLOB) || '').trim(); } catch (_) { return ''; } }
function hasCode() { return !!getCode(); }
function status() { const st = (S.ctx && S.ctx.store.getSettings().sync) || {}; return { enabled: st.enabled === true, hasCode: hasCode(), lastSyncAt: Number(st.lastSyncAt) || 0, lastPushed: Number(st.lastPushed) || 0, lastPulled: Number(st.lastPulled) || 0, lastRemoved: Number(st.lastRemoved) || 0, lastError: String(st.lastError || ''), syncing: !!S.busy }; }
function emitStatus() { try { S.ctx.emit('notes:sync', status()); } catch (_) {} }
function configure(payload = {}) { if (!S.ctx) throw new Error('A jegyzet-szinkron nincs inicializálva.'); const patch = {}; if (payload.enabled !== undefined) patch.enabled = payload.enabled === true; const code = typeof payload.code === 'string' ? payload.code.trim().slice(0, CODE_MAX) : ''; if (payload.clearCode) S.ctx.vault.deleteBlob(CODE_BLOB); else if (code) S.ctx.vault.setBlob(CODE_BLOB, code); if (payload.enabled !== undefined) S.ctx.store.updateSettings({ sync: patch }); const st = status(); emitStatus(); if (st.enabled && st.hasCode) touch(0); return st; }
function recordResult(res) { const patch = {}; if (res.ok) { patch.lastSyncAt = res.at || Date.now(); patch.lastPushed = res.pushed || 0; patch.lastPulled = res.pulled || 0; patch.lastRemoved = res.removed || 0; patch.lastError = ''; } else patch.lastError = String(res.error || 'A szinkron nem sikerült.').slice(0, 300); try { S.ctx.store.updateSettings({ sync: patch }); } catch (_) {} }
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A jegyzet-szinkron nincs inicializálva.' };
  // Ha épp szinkron fut (pl. automatikus), a „Szinkron most” nem veszik el: megvárjuk a futót, majd újra lefutunk,
  // így a közben keletkezett változás (pl. új jegyzet) is felkerül.
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } } return syncNow(); }
  S.busy = (async () => { let res; try { const st = S.ctx.store.getSettings().sync || {}; const code = getCode(); if (!st.enabled) res = { ok: false, error: 'A felhőszinkron nincs bekapcsolva.', at: Date.now() }; else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() }; else res = await syncWith({ store: S.ctx.store, client: clientFor(), code, device: DEVICE }); } catch (err) { res = { ok: false, error: errorText(err), at: Date.now() }; } recordResult(res); if (res.ok && (res.pushed || res.pulled || res.removed)) { try { S.ctx.emit('notes:changed', { action: 'sync' }); } catch (_) {} } return res; })(); let out = null; try { const res = await S.busy; S.busy = null; emitStatus(); out = { ...res, status: status() }; return out; } finally { if (S.busy) { S.busy = null; emitStatus(); } } }
function touch(delayMs = AUTO_DEBOUNCE_MS) { if (!S.ctx || S.busy) return; const st = S.ctx.store.getSettings().sync || {}; if (!st.enabled || !hasCode()) return; if (S.debounce) clearTimeout(S.debounce); S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) {} }, Math.max(0, Number(delayMs) || 0)); if (S.debounce.unref) S.debounce.unref(); }
function startAuto() { if (!S.ctx) return; stop(); S.first = setTimeout(() => { S.first = null; try { const st = S.ctx.store.getSettings().sync || {}; if (st.enabled && hasCode()) syncNow().catch(() => {}); } catch (_) {} }, AUTO_FIRST_MS); if (S.first.unref) S.first.unref(); S.timer = setInterval(() => { try { const st = S.ctx.store.getSettings().sync || {}; if (!S.busy && st.enabled && hasCode()) syncNow().catch(() => {}); } catch (_) {} }, AUTO_INTERVAL_MS); if (S.timer.unref) S.timer.unref(); }
function stop() { if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; } if (S.first) { clearTimeout(S.first); S.first = null; } if (S.timer) { clearInterval(S.timer); S.timer = null; } }
module.exports = { COLLECTION, DIR, PREFIX, DEVICE, ENC_VERSION, CODE_BLOB, TOMBSTONE_TTL_MS, TOMBSTONE_MAX, AUTO_INTERVAL_MS, AUTO_DEBOUNCE_MS, roomId, pathFor, msOf, docFields, decodeRemoteDocs, splitRemote, plan, errorText, syncWith, init, clientFor, getCode, hasCode, status, configure, syncNow, touch, startAuto, stop };
