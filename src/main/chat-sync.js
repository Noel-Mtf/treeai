'use strict';
/* TreeAI 0.3.8 – titkosított chat-szinkron (laptop ↔ Android, közös protokoll).
 *
 * Ugyanaz a szoba és kulcs, mint a jegyzet-szinkronnál (notes-sync.js):
 *   syncId = base64url(sha256('treeai-notes-room|' + kód)).slice(0, 32)
 *   kulcs  = PBKDF2-HMAC-SHA256(kód, 'treeai-notes-salt-v1|' + syncId, 210000)
 * A beszélgetések a treeaiNotes/{syncId}/chats gyűjteményben, AES-256-GCM borítékban
 * (encVersion 2) utaznak – a Firestore-szabály (treeaiNotes/{syncId}/{doc=**}) így
 * változtatás nélkül engedi. A boríték nyílt tartalma (payload) közös JSON:
 *   { v:2, id, title, titleAuto, model, ownerType, ownerId, createdAt, updatedAt,
 *     messages:[{ id, role, content, createdAt, model, tokensIn, tokensOut, costUsd,
 *                 error, senderName, senderId, attachments:[{name,type,size}] }],
 *     truncated? }
 * Csatolmány-bináris (data URL) soha nem megy felhőbe, csak a metaadat.
 * Ütközés: a frissebb updatedAt nyer; azonos időnél a desktop nyer (mint a jegyzeteknél).
 * Törlés: tombstone dokumentum (deleted:true) + helyi állapotfájl (chat-sync-state.json).
 */
const fs = require('fs');
const path = require('path');
const relay = require('./relay');
const notesSync = require('./notes-sync');

const COLLECTION = notesSync.COLLECTION;
const DIR = 'chats';
const DEVICE = 'desktop';
const ENC_VERSION = 2;
const MAX_CT_CHARS = 850000;              // a Firestore dokumentum limit 1 MiB – marad hely a többi mezőnek
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const AUTO_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_FIRST_MS = 8000;
const AUTO_DEBOUNCE_MS = 4000;
const STATE_FILE = 'chat-sync-state.json';
const S = { ctx: null, busy: null, timer: null, first: null, debounce: null, state: null };

function roomId(code) { return notesSync.roomId(code); }
function pathFor(code) { return `${COLLECTION}/${roomId(String(code || '').trim())}/${DIR}`; }
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? t : 0;
}
function isoOf(ms) { const t = msOf(ms); return t ? new Date(t).toISOString() : new Date().toISOString(); }
/* Kanonikus JSON (rendezett kulcsok): két eszköz payloadját így lehet összehasonlítani. */
function stable(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

/* ------------------------------ payload -------------------------------- */
function attachmentMeta(a) {
  if (!a) return null;
  const out = { name: String(a.name || '').slice(0, 200), type: String(a.type || '').slice(0, 120), size: Math.max(0, Math.round(Number(a.size) || 0)) };
  if (a.kind) out.kind = String(a.kind).slice(0, 40);
  return out;
}
function messagePayload(m) {
  const out = { id: String(m.id || ''), role: String(m.role || 'user'), content: String(m.content == null ? '' : m.content), createdAt: msOf(m.createdAt) };
  if (m.model) out.model = String(m.model).slice(0, 120);
  if (m.reasoning) out.reasoning = String(m.reasoning).slice(0, 30000);
  if (m.tokensIn != null) out.tokensIn = Number(m.tokensIn) || 0;
  if (m.tokensOut != null) out.tokensOut = Number(m.tokensOut) || 0;
  if (m.costUsd != null) out.costUsd = Number(m.costUsd) || 0;
  if (m.error) out.error = String(m.error).slice(0, 400);
  if (m.senderName) out.senderName = String(m.senderName).slice(0, 120);
  if (m.senderId) out.senderId = String(m.senderId).slice(0, 120);
  const att = (Array.isArray(m.attachments) ? m.attachments : []).map(attachmentMeta).filter(Boolean);
  out.attachments = att;
  return out;
}
function payloadOf(conv) {
  const p = {
    v: ENC_VERSION,
    id: String(conv.id),
    title: String(conv.title == null ? '' : conv.title).slice(0, 300),
    titleAuto: conv.titleAuto === true,
    model: String(conv.model || '').slice(0, 120),
    reasoning: ['off', 'low', 'medium', 'high'].includes(String(conv.reasoning || '')) ? String(conv.reasoning) : '',
    ownerType: conv.ownerType === 'group' ? 'group' : 'agent',
    ownerId: String(conv.ownerId || ''),
    createdAt: msOf(conv.createdAt),
    updatedAt: msOf(conv.updatedAt),
    kind: 'local',
    messages: (Array.isArray(conv.messages) ? conv.messages : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant' || m.role === 'system' || m.role === 'tool')).map(messagePayload)
  };
  if (conv.branchedFrom) p.branchedFrom = String(conv.branchedFrom);
  if (conv.pinned) p.pinned = true;
  if (conv.planMode && conv.planMode !== 'off') p.planMode = String(conv.planMode);
  if (conv.approvedPlan) p.approvedPlan = true;
  if (conv.compareAgents && conv.compareAgents.length) p.compareAgents = conv.compareAgents.map(String);
  return p;
}
/* Méretkorlát: a legrégebbi üzenetek elhagyása (a legutolsó legalább megmarad). Idempotens:
 * ugyanarra a payloadra újra alkalmazva ugyanazt adja – így a két eszköz össze tudja hasonlítani. */
function trimPayload(p) {
  const out = { ...p, messages: Array.isArray(p.messages) ? p.messages.slice() : [] };
  const size = (x) => Buffer.byteLength(JSON.stringify(x), 'utf8');
  if (size(out) <= MAX_CT_CHARS) return out;
  out.truncated = true;
  while (out.messages.length > 1 && size(out) > MAX_CT_CHARS) out.messages.shift();
  if (size(out) > MAX_CT_CHARS) {
    out.messages = out.messages.map((m) => ({ ...m, content: String(m.content || '').slice(0, 60000), attachments: [] }));
  }
  return out;
}
function convFromPayload(p) {
  const conv = {
    id: String(p.id),
    ownerType: p.ownerType === 'group' ? 'group' : 'agent',
    ownerId: String(p.ownerId || ''),
    title: String(p.title == null ? '' : p.title),
    titleAuto: p.titleAuto === true,
    model: String(p.model || ''),
    messages: (Array.isArray(p.messages) ? p.messages : []).map((m) => {
      const out = { id: String(m.id || ''), role: String(m.role || 'user'), content: String(m.content == null ? '' : m.content), createdAt: msOf(m.createdAt) ? new Date(msOf(m.createdAt)).toISOString() : '' };
      if (m.model) out.model = String(m.model);
      if (m.reasoning) out.reasoning = String(m.reasoning).slice(0, 30000);
      if (m.tokensIn != null) out.tokensIn = Number(m.tokensIn) || 0;
      if (m.tokensOut != null) out.tokensOut = Number(m.tokensOut) || 0;
      if (m.costUsd != null) out.costUsd = Number(m.costUsd) || 0;
      if (m.error) out.error = String(m.error);
      if (m.senderName) out.senderName = String(m.senderName);
      if (m.senderId) out.senderId = String(m.senderId);
      if (Array.isArray(m.attachments) && m.attachments.length) out.attachments = m.attachments.map((a) => ({ name: String((a && a.name) || ''), type: String((a && a.type) || ''), size: Number((a && a.size) || 0), ...(a && a.kind ? { kind: String(a.kind) } : {}) }));
      return out;
    }),
    createdAt: isoOf(p.createdAt),
    updatedAt: isoOf(p.updatedAt)
  };
  if (['off', 'low', 'medium', 'high'].includes(String(p.reasoning || ''))) conv.reasoning = String(p.reasoning);
  if (p.branchedFrom) conv.branchedFrom = String(p.branchedFrom);
  if (p.pinned) conv.pinned = true;
  if (p.planMode) conv.planMode = String(p.planMode);
  if (p.approvedPlan) conv.approvedPlan = true;
  if (Array.isArray(p.compareAgents) && p.compareAgents.length) conv.compareAgents = p.compareAgents.map(String);
  return conv;
}

/* --------------------------- távoli dokumentumok ------------------------ */
function decodeRemoteDocs(docs, code, syncId) {
  return (docs || []).map((d) => {
    if (!d) return null;
    const id = String(d.id || d._id || '');
    if (!id) return null;
    const encVersion = d.encVersion == null ? 0 : Number(d.encVersion);
    if (encVersion !== ENC_VERSION) throw new Error(`Ismeretlen chat-sync encVersion: ${d.encVersion}`);
    if (typeof d.ct !== 'string' || !d.ct) throw new Error(`A chat-sync dokumentum (${id}) titkosított tartalma hiányzik.`);
    let payload;
    try { payload = relay.RelayCrypto.openRaw(String(code).trim(), syncId, d.ct); }
    catch (err) { throw new Error(`A chat-sync dokumentum (${id}) nem fejthető vissza: ${err.message || err}`); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(`A chat-sync dokumentum (${id}) tartalma érvénytelen.`);
    return { id, payload, updatedAt: msOf(d.updatedAt), deleted: d.deleted === true, device: String(d.device || ''), ...(d._updateTime ? { _updateTime: d._updateTime } : {}) };
  }).filter(Boolean);
}
function encryptedFields(id, payload, at, deleted, device, code, syncId) {
  return { id: String(id), updatedAt: msOf(at), rev: 1, deleted: !!deleted, device: String(device || DEVICE), encVersion: ENC_VERSION, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId, payload) };
}

/* ------------------------------- terv ---------------------------------- */
/* plan() tiszta függvény: helyi beszélgetések + szinkron-állapot + távoli dokumentumok → műveletek. */
function plan({ convs = [], state = {}, remoteDocs = [], device = DEVICE, code, syncId, nowMs = Date.now() } = {}) {
  const local = new Map();
  for (const c of convs || []) if (c && c.id && c.kind !== 'group' && c.ownerType !== 'group') local.set(String(c.id), c);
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
  const pendingDelete = new Set();   // most küldött törlés-jelölők: a 3. lépés ne hozza vissza őket

  /* 1) Helyben törölt (a felhőben még élő) beszélgetések → törlés-jelölő. */
  for (const [id, s] of Object.entries(st)) {
    if (!s || local.has(id) || s.deletedAt) continue;
    const r = live.get(id); const d = dead.get(id);
    if (r && r.updatedAt > msOf(s.syncedAt)) {           // közben a másik eszközön módosult → visszahozzuk
      ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt });
      setState(id, r.updatedAt, 0);
      continue;
    }
    const at = Math.max(Math.round(Number(nowMs) || Date.now()), msOf(s.syncedAt) + 1);
    push(id, { v: ENC_VERSION, id, deleted: true, updatedAt: at }, at, true, r || d);
    setState(id, at, at);
    pendingDelete.add(id);
  }

  /* 2) Helyi beszélgetések. */
  for (const [id, conv] of local) {
    const lat = msOf(conv.updatedAt);
    const payload = trimPayload(payloadOf(conv));
    const r = live.get(id); const d = dead.get(id);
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

  /* 3) Távoli, helyben nem létező beszélgetések. */
  for (const [id, r] of live) {
    if (local.has(id) || pendingDelete.has(id)) continue;
    const s = st[id];
    if (s && s.deletedAt && s.deletedAt >= r.updatedAt) {
      push(id, { v: ENC_VERSION, id, deleted: true, updatedAt: s.deletedAt }, s.deletedAt, true, r);
      setState(id, s.deletedAt, s.deletedAt);
      continue;
    }
    ops.push({ type: 'applyLocal', id, payload: r.payload, updatedAt: r.updatedAt });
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
  const { ops } = plan({ convs: store.listAllConversations(), state: st, remoteDocs, device, code: clean, syncId, nowMs });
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
      const conv = convFromPayload({ ...op.payload, id: op.id, updatedAt: op.updatedAt });
      if (store.applyCloudConversation(conv)) { pulled++; if (!changedIds.includes(op.id)) changedIds.push(op.id); }
    } else if (op.type === 'removeLocal') {
      if (store.removeConversationLocal(op.id)) { removed++; if (!changedIds.includes(op.id)) changedIds.push(op.id); }
    }
  }
  return { ok: true, pushed, pulled, removed, changedIds, at };
}

/* ------------------------------ életciklus ------------------------------ */
function init(options = {}) {
  stop();
  S.ctx = { store: options.store, vault: options.vault, dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {} };
  S.busy = null; S.state = null;
  loadState();
  return module.exports;
}
function clientFor(overrides = {}) {
  if (!S.ctx) throw new Error('A chat-szinkron nincs inicializálva.');
  return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides });
}
function getCode() { try { return notesSync.getCode(); } catch (_) { return ''; } }
function hasCode() { return !!getCode(); }
function status() {
  const st = (S.ctx && S.ctx.store.getSettings().sync) || {};
  return { enabled: st.chats === true, hasCode: hasCode(), lastSyncAt: Number(st.chatLastSyncAt) || 0, lastPushed: Number(st.chatLastPushed) || 0, lastPulled: Number(st.chatLastPulled) || 0, lastRemoved: Number(st.chatLastRemoved) || 0, lastError: String(st.chatLastError || ''), syncing: !!S.busy };
}
function emitStatus() { try { S.ctx.emit('chatsync:status', status()); } catch (_) {} }
function configure(payload = {}) {
  if (!S.ctx) throw new Error('A chat-szinkron nincs inicializálva.');
  if (payload.enabled !== undefined) S.ctx.store.updateSettings({ sync: { chats: payload.enabled === true } });
  const st = status(); emitStatus();
  if (st.enabled && st.hasCode) touch(0);
  return st;
}
function recordResult(res) {
  const patch = {};
  if (res.ok) { patch.chatLastSyncAt = res.at || Date.now(); patch.chatLastPushed = res.pushed || 0; patch.chatLastPulled = res.pulled || 0; patch.chatLastRemoved = res.removed || 0; patch.chatLastError = ''; }
  else patch.chatLastError = String(res.error || 'A chat-szinkron nem sikerült.').slice(0, 300);
  try { S.ctx.store.updateSettings({ sync: patch }); } catch (_) { /* ignore */ }
}
async function syncNow() {
  if (!S.ctx) return { ok: false, error: 'A chat-szinkron nincs inicializálva.' };
  // Ha épp szinkron fut, megvárjuk, majd újra lefutunk, hogy a kérés ne vesszen el.
  if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } if (S.busy) { try { await S.busy; } catch (_) { /* ignore */ } } return syncNow(); }
  S.busy = (async () => {
    let res;
    try {
      const st = S.ctx.store.getSettings().sync || {};
      const code = getCode();
      if (st.chats !== true) res = { ok: false, error: 'A chat-szinkron nincs bekapcsolva.', at: Date.now() };
      else if (!code) res = { ok: false, error: 'Nincs megadva szinkronkód.', at: Date.now() };
      else res = await syncWith({ store: S.ctx.store, client: clientFor(), code, state: loadState(), device: DEVICE });
    } catch (err) { res = { ok: false, error: notesSync.errorText(err), at: Date.now() }; }
    saveState();
    recordResult(res);
    if (res.ok && res.changedIds && res.changedIds.length) {
      try { S.ctx.emit('conversations:changed', { action: 'sync' }); } catch (_) { /* ignore */ }
      for (const id of res.changedIds) { try { S.ctx.emit('conversation:reload', { conversationId: id }); } catch (_) { /* ignore */ } }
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
  if (st.chats !== true || !hasCode()) return;
  if (S.debounce) clearTimeout(S.debounce);
  S.debounce = setTimeout(() => { S.debounce = null; try { syncNow().catch(() => {}); } catch (_) { /* ignore */ } }, Math.max(0, Number(delayMs) || 0));
  if (S.debounce.unref) S.debounce.unref();
}
function startAuto() {
  if (!S.ctx) return;
  stop();
  S.first = setTimeout(() => {
    S.first = null;
    try { const st = S.ctx.store.getSettings().sync || {}; if (st.chats === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
  }, AUTO_FIRST_MS);
  if (S.first.unref) S.first.unref();
  S.timer = setInterval(() => {
    try { const st = S.ctx.store.getSettings().sync || {}; if (!S.busy && st.chats === true && hasCode()) syncNow().catch(() => {}); } catch (_) { /* ignore */ }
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
  roomId, pathFor, msOf, stable, payloadOf, trimPayload, convFromPayload, decodeRemoteDocs, encryptedFields, plan, syncWith,
  init, clientFor, getCode, hasCode, status, configure, syncNow, touch, startAuto, stop, loadState, saveState
};
