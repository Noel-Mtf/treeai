'use strict';
/* TreeAI 0.4.9 – a beépített böngésző adatainak titkosított szinkronja (laptop ↔ Android).
 *
 * Ugyanaz a szoba és kulcs, mint a jegyzet-, chat- és beállítás-szinkronnál:
 *   treeaiNotes/{syncId}/browser/{item},  encVersion 2, ct = AES-256-GCM(JSON)
 * Négy elem:
 *   history    – előzmények (url, cím, időpont; legfeljebb 2000)
 *   bookmarks  – könyvjelzők
 *   settings   – böngésző-beállítások (kezdőlap, keresőmotor, letöltések helye, …)
 *   passwords  – mentett jelszavak (a boríték BELÜL nyílt, kívül titkosított; a szerver nem látja)
 *
 * A szinkronkód soha nem hagyja el az eszközt. Az AI-eszközök ettől függetlenül sem látnak jelszót.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const relay = require('./relay');
const notesSync = require('./notes-sync');
const chatSync = require('./chat-sync');

const COLLECTION = notesSync.COLLECTION;
const DIR = 'browser';
const DEVICE = 'desktop';
const ENC_VERSION = 2;
const ITEMS = ['history', 'bookmarks', 'settings', 'passwords'];
const PAGE_SIZE = 50;
const MAX_PAGES = 4;
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 12000;
const AUTO_DEBOUNCE_MS = 5000;
const STATE_FILE = 'browser-sync-state.json';
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null, state: null };

function roomId(code) { return notesSync.roomId(code); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function msOf(v) { if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v); const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; }
function sigOf(obj) { return crypto.createHash('sha256').update(chatSync.stable(obj)).digest('hex').slice(0, 32); }

function build(item) {
  if (!S.ctx || !S.ctx.browser) return { v: 1 };
  return S.ctx.browser.buildSyncItem(item) || { v: 1 };
}
function apply(item, payload) {
  if (!S.ctx || !S.ctx.browser) return 0;
  return S.ctx.browser.applySyncItem(item, payload) || 0;
}

function loadState() {
  if (S.state) return S.state;
  S.state = {};
  try {
    const f = S.ctx && S.ctx.dataDir ? path.join(S.ctx.dataDir, STATE_FILE) : '';
    if (f && fs.existsSync(f)) { const raw = JSON.parse(fs.readFileSync(f, 'utf8')); if (raw && raw.items && typeof raw.items === 'object') S.state = raw.items; }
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
function decodeRemoteDocs(docs, code, syncId) {
  return (docs || []).map((d) => {
    if (!d) return null;
    const id = String(d.id || d._id || '');
    if (!id || !ITEMS.includes(id)) return null;
    const encVersion = d.encVersion == null ? 0 : Number(d.encVersion);
    if (encVersion !== ENC_VERSION) throw new Error(`Ismeretlen browser-sync encVersion: ${d.encVersion}`);
    if (typeof d.ct !== 'string' || !d.ct) throw new Error(`A böngésző-szinkron dokumentum (${id}) titkosított tartalma hiányzik.`);
    let payload;
    try { payload = relay.RelayCrypto.openRaw(String(code).trim(), syncId, d.ct); } catch (err) { throw new Error(`A böngésző-szinkron dokumentum (${id}) nem fejthető vissza: ${err.message || err}`); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`A böngésző-szinkron dokumentum (${id}) tartalma érvénytelen.`);
    return { id, payload, updatedAt: msOf(d.updatedAt), device: String(d.device || ''), ...(d._updateTime ? { _updateTime: d._updateTime } : {}) };
  }).filter(Boolean);
}

/* Tiszta terv egy elemre: helyi payload + szinkron-állapot + távoli dokumentum → művelet. */
function planItem({ item, local, state, remote, nowMs = Date.now(), device = DEVICE, code, syncId } = {}) {
  const localSig = sigOf(local);
  const st = state || {};
  const mk = (payload, at) => ({ id: item, updatedAt: msOf(at), rev: 1, deleted: false, device, encVersion: ENC_VERSION, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId, payload) });
  if (!remote) return { type: 'push', fields: mk(local, nowMs), sig: localSig, at: msOf(nowMs) };
  const remoteSig = sigOf(remote.payload);
  if (localSig === st.sig) {
    if (remoteSig === localSig) return { type: 'none', sig: localSig, at: remote.updatedAt };
    return { type: 'pull', payload: remote.payload, sig: remoteSig, at: remote.updatedAt };
  }
  if (remote.updatedAt > msOf(st.at)) return { type: 'pull', payload: remote.payload, sig: remoteSig, at: remote.updatedAt };
  return { type: 'push', fields: mk(local, Math.max(Math.round(Number(nowMs) || Date.now()), remote.updatedAt + 1)), sig: localSig, at: Math.max(Math.round(Number(nowMs) || Date.now()), remote.updatedAt + 1) };
}

async function syncWith({ client, code, state, device = DEVICE, nowMs } = {}) {
  const at = Date.now(); const clean = String(code || '').trim();
  const fail = (error, extra = {}) => ({ ok: false, error, at, pushed: 0, pulled: 0, changedIds: [], ...extra });
  if (!clean) return fail('Nincs megadva szinkronkód.');
  const syncId = roomId(clean);
  let docs;
  try { docs = await client.listPath(pathFor(clean), { pageSize: PAGE_SIZE, maxPages: MAX_PAGES }); } catch (err) { return fail(notesSync.errorText(err)); }
  let remoteDocs;
  try { remoteDocs = decodeRemoteDocs(docs, clean, syncId); } catch (err) { return fail(String(err.message || err)); }
  const remoteMap = new Map(remoteDocs.map((d) => [d.id, d]));
  const st = state || {};
  let pushed = 0; let pulled = 0; const changedIds = [];
  for (const item of ITEMS) {
    const local = build(item);
    const op = planItem({ item, local, state: st[item] || {}, remote: remoteMap.get(item) || null, nowMs, device, code: clean, syncId });
    if (op.type === 'none') { st[item] = { sig: op.sig, at: op.at }; continue; }
    if (op.type === 'push') {
      const remote = remoteMap.get(item);
      try { await client.patchDoc(pathFor(clean), item, op.fields, remote && remote._updateTime ? { updateTime: remote._updateTime } : (remote ? {} : { exists: false })); }
      catch (err) { return { ok: false, error: notesSync.errorText(err), at, pushed, pulled, changedIds }; }
      st[item] = { sig: op.sig, at: op.at }; pushed++;
    } else if (op.type === 'pull') {
      try { apply(item, op.payload); } catch (_) { /* hibás tartalom: nem borítjuk fel a helyi adatot */ }
      st[item] = { sig: op.sig, at: op.at }; pulled++; changedIds.push(item);
    }
  }
  return { ok: true, pushed, pulled, changedIds, at };
}

function init(options = {}) {
  stop();
  S.ctx = { store: options.store, browser: options.browser, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  S.busy = null; S.state = null;
  loadState();
  return module.exports;
}
function clientFor(overrides = {}) {
  if (!S.ctx) throw new Error('A böngésző-szinkron nincs inicializálva.');
  return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides });
}
function getCode() { try { return notesSync.getCode(); } catch (_) { return ''; } }
function hasCode() { return !!getCode(); }
function status() {
  const st = (S.ctx && S.ctx.store.getSettings().sync) || {};
  return { enabled: st.browser === true, hasCode: hasCode(), lastSyncAt: Number(st.browserLastSyncAt) || 0, lastError: String(st.browserLastError || ''), syncing: !!S.busy };
}
function emitStatus() { try { S.ctx.emit('browsersync:status', status()); } catch (_) { /* ignore */ } }
function configure(payload = {}) {
  if (!S.ctx) throw new Error('A böngésző-szinkron nincs inicializálva.');
  if (payload.enabled !== undefined) S.ctx.store.updateSettings({ sync: { browser: payload.enabled === true } });
  const st = status(); emitStatus();
  if (st.enabled && st.hasCode) touch(0);
  return st;
}
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.browserLastSyncAt = res.at || Date.now(); patch.browserLastError = ''; }
  else patch.browserLastError = String(res.error || 'A böngésző-szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ sync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A böngésző-szinkron nincs inicializálva.' };
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } return syncNow(); }
  S.busy = (async () => {
    let res;
    try {
      const st = S.ctx.store.getSettings().sync || {};
      const code = getCode();
      if (st.browser !== true) res = { ok: false, error: 'A böngésző-szinkron nincs bekapcsolva.', at: Date.now() };
      else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() };
      else res = await syncWith({ client: clientFor(), code, state: loadState(), device: DEVICE });
    } catch (err) { res = { ok: false, error: notesSync.errorText(err), at: Date.now() }; }
    saveState();
    recordResult(res);
    if (res.ok && res.changedIds && res.changedIds.length) { try { S.ctx.emit('bdata:changed', { what: 'sync', items: res.changedIds }); } catch (_) { /* ignore */ } }
    return res;
  })();
  try { const res = await S.busy; S.busy = null; emitStatus(); return { ...res, status: status() }; }
  finally { if (S.busy) { S.busy = null; emitStatus(); } }
}
function touch(delayMs = AUTO_DEBOUNCE_MS) {
  if (!S.ctx || S.busy) return;
  const st = S.ctx.store.getSettings().sync || {};
  if (st.browser !== true || !hasCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, Math.max(0, Number(delayMs) || 0));
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return;
  stop();
  S.first = setTimeout(() => {
    S.first = null;
    try { const st = S.ctx.store.getSettings().sync || {}; if (st.browser === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => {
    try { const st = S.ctx.store.getSettings().sync || {}; if (!S.busy && st.browser === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_INTERVAL_MS);
  if (S.timer.unref) S.timer.unref();
}
function stop() {
  if (S.debounce) { clearTimeout(S.debounce); S.debounce = null; }
  if (S.first) { clearTimeout(S.first); S.first = null; }
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
}

module.exports = {
  COLLECTION, DIR, DEVICE, ENC_VERSION, ITEMS, AUTO_INTERVAL_MS, AUTO_DEBOUNCE_MS, STATE_FILE,
  roomId, pathFor, msOf, sigOf, build, apply, decodeRemoteDocs, planItem, syncWith,
  init, clientFor, getCode, hasCode, status, configure, syncNow, touch, startAuto, stop, loadState, saveState
};
