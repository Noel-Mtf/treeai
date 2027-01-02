'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const relay = require('./relay');

const COLLECTION = 'treeaiCollab';
const ENC_VERSION = 1;
const CHUNK_CHARS = 700000;
const MAX_CT_CHARS = 780000;
const MAX_TOTAL_CHARS = CHUNK_CHARS * 14;
const MAX_ITEMS = 40;
const DEVICE = 'desktop';
const KINDS = new Set(['docs', 'slides', 'pdf']);
const REASON_TEXT = {
  disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben.',
  rules: 'A Firestore szabályai nem engedik a TreeBit megosztott dokumentumait.',
  missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.',
  auth: 'A Firebase névtelen bejelentkezés nem sikerült.'
};
const S = { ctx: null };

function normalizeCode(code) {
  const s = String(code == null ? '' : code).trim().toUpperCase().replace(/[\s-]/g, '').replace(/[^A-Z0-9]/g, '');
  return s.length < 6 ? '' : s;
}
function roomId(code) { return crypto.createHash('sha256').update('treeai-collab|' + String(code == null ? '' : code).trim()).digest('base64url').slice(0, 32); }
function generateCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = '';
  for (let i = 0; i < 8; i++) s += a[crypto.randomInt(a.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}
function itemsPath(code) { return `${COLLECTION}/${roomId(code)}/items`; }
function chunksPath(code) { return `${COLLECTION}/${roomId(code)}/chunks`; }
function commentsPath(code) { return `${COLLECTION}/${roomId(code)}/comments`; }
function presencePath(code) { return `${COLLECTION}/${roomId(code)}/presence`; }
function syncId(code) { return roomId(code); }
function nowOf(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : Date.now(); }
function kindOf(k) { return KINDS.has(k) ? k : 'docs'; }
function errorText(err) { if (!err) return 'Ismeretlen hiba.'; return (err.relayReason && REASON_TEXT[err.relayReason]) || String(err.message || err); }
function smallError(err) { return { ok: false, error: errorText(err) }; }
function decode(ct, code) {
  let v = relay.RelayCrypto.openRaw(String(code).trim(), syncId(code), ct);
  if (typeof v === 'string') v = JSON.parse(v);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('A titkosított tartalom érvénytelen.');
  return v;
}
function sealItem({ kind, id, title, payload, rev, updatedAt, author }, code, sid) {
  return relay.RelayCrypto.sealRaw(String(code).trim(), sid || syncId(code), {
    kind: kindOf(kind), id: String(id), title: String(title || ''), payload: String(payload == null ? '' : payload), rev: Math.max(1, Number(rev) || 1), updatedAt: nowOf(updatedAt), author: String(author || '')
  });
}
async function listed(client, p) { return client.listPath(p, { pageSize: 100, maxPages: 10 }); }
async function readRemote(client, code) {
  const docs = await listed(client, itemsPath(code));
  let chunks = [];
  if (docs.some((d) => d && d.chunked === true)) chunks = await listed(client, chunksPath(code));
  return { docs, chunks };
}
function remoteItem(d, chunkDocs, code) {
  if (!d || d.deleted === true) return null;
  const id = String(d.id || d._id || ''); if (!id) return null;
  let ct = typeof d.ct === 'string' ? d.ct : '';
  const n = d.chunked === true ? Number(d.chunks) || 0 : 0;
  if (n) {
    const parts = (chunkDocs || []).filter((x) => String(x.parent || '') === id).sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
    if (parts.length !== n || parts.some((x, i) => Number(x.seq) !== i || !x.ct)) throw new Error(`A(z) ${id} dokumentum darabjai hiányosak (${parts.length}/${n}).`);
    ct = parts.map((x) => x.ct).join('');
  }
  if (Number(d.encVersion) !== ENC_VERSION || !ct) throw new Error(`A(z) ${id} titkosított tartalma hiányos vagy ismeretlen verziójú.`);
  const p = decode(ct, code);
  return { id, kind: kindOf(p.kind), title: String(p.title || ''), payload: String(p.payload == null ? '' : p.payload), rev: Math.max(1, Number(p.rev || d.rev) || 1), updatedAt: nowOf(p.updatedAt || d.updatedAt), author: String(p.author || ''), device: String(d.device || ''), ...(d._updateTime ? { _updateTime: d._updateTime } : {}) };
}
async function putItem({ client, code, item, force }) {
  try {
    const clean = String(code == null ? '' : code).trim();
    const id = String(item && item.id || ''); if (!id) return { ok: false, error: 'Hiányzik a megosztott elem azonosítója.' };
    const got = await readRemote(client, clean); const d = got.docs.find((x) => String(x.id || x._id) === id);
    if (!force && d && Number(d.rev) >= Math.max(1, Number(item.rev) || 1)) {
      return { ok: false, conflict: true, remote: remoteItem(d, got.chunks, clean) };
    }
    const sid = syncId(clean); const ct = sealItem(item, clean, sid);
    if (ct.length > MAX_TOTAL_CHARS) return { ok: false, error: `túl nagy a megosztáshoz (${Math.round(ct.length / 1024)} kB)` };
    const chunked = ct.length > MAX_CT_CHARS; const parts = chunked ? (() => { const a = []; for (let i = 0; i < ct.length; i += CHUNK_CHARS) a.push(ct.slice(i, i + CHUNK_CHARS)); return a; })() : [];
    const fields = { id, updatedAt: nowOf(item.updatedAt), rev: Math.max(1, Number(item.rev) || 1), deleted: false, device: DEVICE, encVersion: ENC_VERSION, kind: kindOf(item.kind), chunked, chunks: parts.length, size: ct.length, ct: chunked ? '' : ct };
    await client.patchDoc(itemsPath(clean), id, fields, d && d._updateTime ? { updateTime: d._updateTime } : { exists: false });
    for (let i = 0; i < parts.length; i++) await client.patchDoc(chunksPath(clean), `${id}~c${i}`, { id: `${id}~c${i}`, parent: id, seq: i, encVersion: ENC_VERSION, updatedAt: fields.updatedAt, ct: parts[i] });
    const oldN = d && d.chunked ? Number(d.chunks) || 0 : 0;
    for (let i = parts.length; i < oldN; i++) { try { await client.deleteDoc(chunksPath(clean), `${id}~c${i}`); } catch (_) {} }
    return { ok: true, rev: fields.rev };
  } catch (err) { return smallError(err); }
}
async function listItems({ client, code }) {
  try { const got = await readRemote(client, code); return { ok: true, items: got.docs.filter((d) => d && d.deleted !== true).map((d) => remoteItem(d, got.chunks, code)).filter(Boolean) }; }
  catch (err) { return smallError(err); }
}
async function getItem({ client, code, id }) { const r = await listItems({ client, code }); if (!r.ok) return r; const item = r.items.find((x) => x.id === String(id)); return item ? { ok: true, item } : { ok: false, error: 'A megosztott elem nem található.' }; }
async function deleteItem({ client, code, id, at }) {
  try {
    const got = await readRemote(client, code); const d = got.docs.find((x) => String(x.id || x._id) === String(id));
    const rev = (Number(d && d.rev) || 0) + 1; const clean = String(code == null ? '' : code).trim();
    const ct = sealItem({ kind: 'docs', id, title: '', payload: '', rev, updatedAt: at, author: '' }, clean, syncId(clean));
    await client.patchDoc(itemsPath(clean), String(id), { id: String(id), updatedAt: nowOf(at), rev, deleted: true, device: DEVICE, encVersion: ENC_VERSION, kind: 'docs', chunked: false, chunks: 0, size: 0, ct }, d && d._updateTime ? { updateTime: d._updateTime } : {});
    const n = d && d.chunked ? Number(d.chunks) || 0 : 0; for (let i = 0; i < n; i++) { try { await client.deleteDoc(chunksPath(clean), `${id}~c${i}`); } catch (_) {} }
    return { ok: true, rev };
  } catch (err) { return smallError(err); }
}
async function addComment({ client, code, kind, id, comment }) { try { const c = { ...comment, id: String(comment.id), author: String(comment.author || ''), text: String(comment.text || ''), at: nowOf(comment.at) }; const did = `${kindOf(kind)}__${id}__${c.id}`; await client.patchDoc(commentsPath(code), did, { id: did, item: String(id), kind: kindOf(kind), updatedAt: c.at, encVersion: ENC_VERSION, device: DEVICE, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId(code), c) }); return { ok: true, comment: c }; } catch (err) { return smallError(err); } }
async function listComments({ client, code, kind, id }) { try { const docs = await listed(client, commentsPath(code)); const out = docs.filter((d) => String(d.item) === String(id) && kindOf(d.kind) === kindOf(kind)).map((d) => decode(d.ct, code)).sort((a, b) => Number(a.at) - Number(b.at)); return { ok: true, comments: out }; } catch (err) { return smallError(err); } }
async function deleteComment({ client, code, kind, id, commentId }) { try { await client.deleteDoc(commentsPath(code), `${kindOf(kind)}__${id}__${commentId}`); return { ok: true }; } catch (err) { return smallError(err); } }
async function setPresence({ client, code, user, item }) { try { const id = String(user.id); const at = Date.now(); await client.patchDoc(presencePath(code), id, { id, updatedAt: at, encVersion: ENC_VERSION, ct: relay.RelayCrypto.sealRaw(String(code).trim(), syncId(code), { id, name: String(user.name || ''), color: String(user.color || ''), kind: kindOf(item.kind), itemId: String(item.id), updatedAt: at }) }); return { ok: true, updatedAt: at }; } catch (err) { return smallError(err); } }
async function listPresence({ client, code }, at = Date.now()) { try { const docs = await listed(client, presencePath(code)); const out = []; for (const d of docs) { if (Number(d.updatedAt) < Number(at) - 60000) continue; const p = decode(d.ct, code); out.push({ id: String(p.id || d.id), name: String(p.name || ''), color: String(p.color || ''), kind: kindOf(p.kind), itemId: String(p.itemId || ''), updatedAt: nowOf(p.updatedAt || d.updatedAt) }); } return { ok: true, users: out }; } catch (err) { return smallError(err); } }

function stateFile() { return path.join(S.ctx.dataDir, 'collab-state.json'); }
function readState() { try { const x = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); return x && x.shares ? x : { shares: {} }; } catch (_) { return { shares: {} }; } }
function saveState(x) { fs.mkdirSync(S.ctx.dataDir, { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(x), 'utf8'); }
function clientFor(overrides = {}) { if (!S.ctx) throw new Error('A megosztott dokumentumok nincsenek inicializálva.'); return relay.createClient({ collection: COLLECTION, authFile: path.join(S.ctx.dataDir, 'notes-sync-auth.json'), ...(S.ctx.relayOptions || {}), ...overrides }); }
function init(options = {}) { S.ctx = { dataDir: options.dataDir, emit: typeof options.emit === 'function' ? options.emit : () => {}, relayOptions: options.relayOptions || {}, store: options.store }; return module.exports; }
function shareList() { const s = readState(); return Object.values(s.shares).map((x) => ({ code: x.code, roomId: x.roomId, createdAt: x.createdAt, items: Object.values(x.items || {}).map((i) => ({ id: i.id, kind: i.kind, title: i.title, rev: i.rev, updatedAt: i.updatedAt })) })); }
async function createShare({ kind, id, title, payload, author }) { const code = generateCode(); const s = readState(); const at = Date.now(); s.shares[code] = { code, roomId: roomId(code), createdAt: at, items: { [id]: { kind: kindOf(kind), id: String(id), title: String(title || ''), rev: 1, updatedAt: at, payload: String(payload || ''), author: String(author || ''), pending: true } } }; saveState(s); return { ok: true, code, roomId: s.shares[code].roomId }; }
async function joinShare({ code, author }) { const clean = normalizeCode(code); if (!clean) return { ok: false, error: 'A megosztási kód érvénytelen.' }; try { const r = await listItems({ client: clientFor(), code: clean }); if (!r.ok) return r; if (r.items.length > MAX_ITEMS) return { ok: false, error: 'A megosztás túl sok elemet tartalmaz.' }; const s = readState(); const sh = s.shares[clean] || { code: clean, roomId: roomId(clean), createdAt: Date.now(), items: {} }; for (const i of r.items) sh.items[i.id] = { ...i, pending: false, author: author || i.author }; s.shares[clean] = sh; saveState(s); return { ok: true, items: r.items }; } catch (err) { return smallError(err); } }
async function pushShare({ code, kind, id, title, payload, author, force }) { const clean = normalizeCode(code); const s = readState(); const sh = s.shares[clean]; if (!sh) return { ok: false, error: 'A megosztási szoba nincs csatlakoztatva.' }; const old = sh.items[String(id)] || { rev: 0 }; const item = { kind: kindOf(kind), id: String(id), title: String(title || ''), payload: String(payload || ''), author: String(author || ''), rev: Math.max(Number(old.rev || 0), Number(old.conflict && old.conflict.rev) || 0) + 1, updatedAt: Date.now() }; const r = await putItem({ client: clientFor(), code: clean, item, force: !!force }); if (r.ok) { sh.items[item.id] = { ...item, pending: false }; saveState(s); } else if (r.conflict) { sh.items[item.id] = { ...old, conflictPayload: r.remote && r.remote.payload, conflict: r.remote }; saveState(s); } return r; }
async function pullShare({ code }) { const clean = normalizeCode(code); const s = readState(); const sh = s.shares[clean]; if (!sh) return { ok: false, error: 'A megosztási szoba nincs csatlakoztatva.' }; const r = await listItems({ client: clientFor(), code: clean }); if (!r.ok) return r; for (const x of r.items) { const old = sh.items[x.id]; if (!old || x.rev > Number(old.rev || 0)) { if (old && (old.pending || old.payload !== x.payload)) x.conflictPayload = old.payload; sh.items[x.id] = { ...x, ...(x.conflictPayload ? { conflictPayload: x.conflictPayload } : {}), pending: false }; } } saveState(s); return { ok: true, items: r.items }; }

function localShare(code) { const clean = normalizeCode(code); const s = readState(); const sh = s.shares[clean]; if (!sh) return { ok: false, error: 'A megosztási szoba nincs csatlakoztatva.' }; return { ok: true, code: clean, roomId: sh.roomId, createdAt: sh.createdAt, items: Object.values(sh.items || {}) }; }
function leaveShare(code) { const clean = normalizeCode(code); const s = readState(); if (s.shares[clean]) { delete s.shares[clean]; saveState(s); } return { ok: true }; }
module.exports = { COLLECTION, ENC_VERSION, CHUNK_CHARS, MAX_CT_CHARS, MAX_TOTAL_CHARS, MAX_ITEMS, roomId, normalizeCode, generateCode, itemsPath, chunksPath, commentsPath, presencePath, sealItem, putItem, listItems, getItem, deleteItem, addComment, listComments, deleteComment, setPresence, listPresence, errorText, init, clientFor, createShare, joinShare, shareList, pushShare, pullShare, localShare, leaveShare };
