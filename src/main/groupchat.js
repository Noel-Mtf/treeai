'use strict';
/* TreeAI 0.3.5 – csoportos chat meghívókóddal (több ember + az AI ugyanabban a chatben).
 *
 * Protokoll (a /workspace/treeai-035-spec.md 3. szakasza, az Android sync/GroupChat.kt ugyanezt használja):
 *   - kódábécé: ABCDEFGHJKMNPQRSTUVWXYZ23456789, a kód 10 jegyű, kijelzés: XXXXX-XXXXX
 *   - groupId = base64url(sha256("treeai-group-room|" + kód)).slice(0, 32)
 *   - kulcs   = PBKDF2-HMAC-SHA256(kód, "treeai-group-salt-v1|" + groupId, 210000, 32 bájt)
 *   - titkosítás: AES-256-GCM, base64url(iv12 || tag16 || ct)
 *   - Firestore (treeai-app projekt, anonim bejelentkezés):
 *       treeaiGroups/{groupId}                    {v:1, createdAt, updatedAt}
 *       treeaiGroups/{groupId}/meta/info          {enc: seal({name, createdAt, ownerMemberId}), at}
 *       treeaiGroups/{groupId}/members/{memberId} {enc: seal({name, joinedAt}), joinedAt, role}
 *       treeaiGroups/{groupId}/messages/{msgId}   {seq: ms*1000+n, at, from, enc: seal({text, name, kind})}
 *   - a kódból származtatott kulcs soha nem kerül felhőbe; a Firestore-ban csak titkosított név és szöveg van.
 */
const crypto = require('crypto');
const relay = require('./relay');

const COLLECTION = 'treeaiGroups';
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 10;
const ROOM_PREFIX = 'treeai-group-room|';
const KEY_SALT = 'treeai-group-salt-v1|';
const KEY_ITER = 210000;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_TEXT = 16000;
const MAX_MEMBERS = 100;
const MAX_MESSAGES = 400;          // egyszerre letöltött legutóbbi üzenet
const MAX_COPY_ON_ROTATE = 150;    // kód újragenerálásakor átvitt legutóbbi üzenetek
const VISIBLE_MS = 3000;           // megnyitott csoport szinkronja
const HIDDEN_MS = 20000;           // háttérben lévő csoport szinkronja
const INVALID_CODE = 'Érvénytelen vagy visszavont meghívókód.';
const REASON_TEXT = {
  disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben.',
  rules: 'A Firestore szabályai még nem engedik a csoportos chatet. A szabályokban a treeaiGroups/{groupId}/{doc=**} olvasása és írása engedélyezve legyen bejelentkezett felhasználóknak.',
  missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.',
  auth: 'A Firebase névtelen bejelentkezés nem sikerült.'
};

/* ------------------------------ tiszta segédfüggvények ------------------------------ */
function normalizeCode(input) {
  const raw = String(input == null ? '' : input).toUpperCase();
  let out = '';
  for (const ch of raw) if (CODE_ALPHABET.includes(ch)) out += ch;
  return out.slice(0, CODE_LEN);
}
function formatCode(code) {
  const c = normalizeCode(code);
  return c.length === CODE_LEN ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}
function generateCode() {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}
function groupIdOf(code) {
  return crypto.createHash('sha256').update(ROOM_PREFIX + normalizeCode(code)).digest('base64url').slice(0, 32);
}
const keyCache = new Map();
function keyOf(code, groupId) {
  const c = normalizeCode(code);
  const id = String(groupId || groupIdOf(c));
  const cacheKey = `${id}|${c}`;
  if (keyCache.has(cacheKey)) return keyCache.get(cacheKey);
  const key = crypto.pbkdf2Sync(Buffer.from(c, 'utf8'), Buffer.from(KEY_SALT + id, 'utf8'), KEY_ITER, KEY_BYTES, 'sha256');
  if (keyCache.size > 24) keyCache.clear();
  keyCache.set(cacheKey, key);
  return key;
}
function sealWith(key, obj) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
}
function openWith(key, packed) {
  const buf = Buffer.from(String(packed || ''), 'base64url');
  if (buf.length < IV_BYTES + TAG_BYTES + 1) throw new Error('Sérült titkosított tartalom.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, IV_BYTES));
  decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const plain = Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}
function newMemberId() { return crypto.randomBytes(12).toString('base64url'); }
function msgIdOf(at) { return `${at}-${crypto.randomBytes(3).toString('hex')}`; }
function triggerOf(text) {
  const t = String(text || '');
  if (/^\s*\/(ai|bit|byte)\b/i.test(t)) return true;
  return /(^|[\s([{,;:!?])@(ai|bit|byte)\b/i.test(t);
}
function errorText(err) {
  if (!err) return 'Ismeretlen hiba.';
  if (err.relayReason && REASON_TEXT[err.relayReason]) return REASON_TEXT[err.relayReason];
  const m = String(err.message || err);
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|fetch failed|network/i.test(m)) return 'Nincs internetkapcsolat, a csoport szinkronja később újrapróbál.';
  return m;
}

/* ------------------------------ állapot ------------------------------ */
const S = { ctx: null, client: null, timer: null, busy: new Set(), visible: null, lastSeq: 0 };

function init(ctx) {
  S.ctx = ctx || {};
  S.client = relay.createClient({
    collection: COLLECTION,
    authFile: require('path').join(S.ctx.dataDir || '.', 'group-auth.json'),
    ...(S.ctx.relayOptions || {})
  });
  if (S.timer) clearInterval(S.timer);
  S.timer = setInterval(() => { tick().catch(() => { /* ignore */ }); }, 1000);
  if (S.timer.unref) S.timer.unref();
  return S;
}
function shutdown() { if (S.timer) { clearInterval(S.timer); S.timer = null; } }

function isGroupConv(conv) { return !!(conv && conv.kind === 'group' && conv.groupChat && conv.groupChat.groupId); }
function publicGroup(conv) {
  const g = (conv && conv.groupChat) || {};
  return {
    code: formatCode(g.code || ''), groupId: g.groupId || '', memberId: g.memberId || '', owner: !!g.owner,
    name: g.name || conv.title || 'Csoport', members: Array.isArray(g.members) ? g.members : [],
    joinedAt: g.joinedAt || 0, lastSyncAt: g.lastSyncAt || 0, error: g.error || '',
    removed: !!g.removed, left: !!g.left
  };
}
function emitChanged(conv, extra = {}) {
  try { S.ctx.emit('group:changed', { conversationId: conv.id, ok: true, group: publicGroup(conv), ...extra }); } catch (_) { /* ignore */ }
}

/* ------------------------------ Firestore műveletek ------------------------------ */
function paths(groupId) {
  return {
    group: COLLECTION,
    meta: `${COLLECTION}/${groupId}/meta`,
    members: `${COLLECTION}/${groupId}/members`,
    messages: `${COLLECTION}/${groupId}/messages`
  };
}
async function writeMeta(groupId, key, info) {
  await S.client.patchDoc(paths(groupId).meta, 'info', { enc: sealWith(key, info), at: Date.now() });
}
async function writeMember(groupId, memberId, key, member, extra = {}) {
  await S.client.patchDoc(paths(groupId).members, memberId, {
    enc: sealWith(key, { name: member.name, joinedAt: member.joinedAt }),
    joinedAt: member.joinedAt, role: member.role === 'owner' ? 'owner' : 'member', ...extra
  });
}
async function readMeta(groupId, key) {
  const docs = await S.client.listPath(paths(groupId).meta, { pageSize: 5, maxPages: 1 });
  const info = docs.find((d) => d._id === 'info');
  if (!info || !info.enc) return null;
  return openWith(key, info.enc);
}
async function readMembers(groupId, key) {
  const docs = await S.client.listPath(paths(groupId).members, { pageSize: 100, maxPages: 2 });
  const out = [];
  for (const d of docs) {
    if (!d || !d._id || !d.enc) continue;
    try {
      const v = openWith(key, d.enc);
      out.push({ id: d._id, name: String(v.name || 'Tag'), joinedAt: Number(v.joinedAt) || Number(d.joinedAt) || 0, role: d.role === 'owner' ? 'owner' : 'member', next: d.next || '' });
    } catch (_) { /* idegen kulccsal írt tag: kihagyjuk */ }
  }
  out.sort((a, b) => (a.role === b.role ? a.joinedAt - b.joinedAt : a.role === 'owner' ? -1 : 1));
  return out.slice(0, MAX_MEMBERS);
}
async function readMessages(groupId, key) {
  const docs = await S.client.listPath(paths(groupId).messages, { pageSize: 100, maxPages: 6 });
  const out = [];
  for (const d of docs) {
    if (!d || !d._id || !d.enc) continue;
    try {
      const v = openWith(key, d.enc);
      out.push({ id: d._id, at: Number(d.at) || 0, seq: Number(d.seq) || 0, from: String(d.from || ''), text: String(v.text || ''), name: String(v.name || 'Tag'), kind: v.kind === 'ai' ? 'ai' : 'user' });
    } catch (_) { /* sérült vagy idegen üzenet */ }
  }
  out.sort((a, b) => (a.at - b.at) || (a.seq - b.seq) || a.id.localeCompare(b.id));
  return out.slice(-MAX_MESSAGES);
}
function nextSeq(at) {
  let seq = at * 1000;
  if (seq <= S.lastSeq) seq = S.lastSeq + 1;
  S.lastSeq = seq;
  return seq;
}

/* ------------------------------ csoport létrehozása / csatlakozás ------------------------------ */
function agentFor(agentId) {
  const agents = S.ctx.store.listAgents ? S.ctx.store.listAgents() : [];
  const a = agents.find((x) => x.id === agentId) || agents.find((x) => x.kind === 'bit') || agents[0];
  if (!a) throw new Error('Nincs használható ügynök (TreeBit/TreeByte) a csoporthoz.');
  return a;
}
function attachConversation({ agentId, name, code, groupId, memberId, owner, members, joinedAt, myName }) {
  const conv = S.ctx.store.createConversation({ ownerType: 'agent', ownerId: agentId, title: name || 'Csoport' });
  conv.kind = 'group';
  conv.titleAuto = false;
  conv.groupChat = {
    code, groupId, memberId, owner: !!owner, name: name || 'Csoport', members: members || [], myName: String(myName || '').trim().slice(0, 40),
    joinedAt, lastSyncAt: 0, error: '', removed: false, left: false
  };
  S.ctx.store.saveConversation(conv);
  return conv;
}
async function createGroup({ name, ownerName, agentId }) {
  const store = S.ctx.store;
  const cleanName = String(name || '').trim().slice(0, 80) || 'Csoport';
  const me = String(ownerName || '').trim().slice(0, 40) || 'Tulajdonos';
  const agent = agentFor(agentId);
  const code = generateCode();
  const groupId = groupIdOf(code);
  const key = keyOf(code, groupId);
  const memberId = newMemberId();
  const at = Date.now();
  try {
    await S.client.patchDoc(COLLECTION, groupId, { v: 1, createdAt: at, updatedAt: at });
    await writeMeta(groupId, key, { name: cleanName, createdAt: at, ownerMemberId: memberId });
    await writeMember(groupId, memberId, key, { name: me, joinedAt: at, role: 'owner' });
  } catch (err) { throw new Error(errorText(err)); }
  const members = [{ id: memberId, name: me, joinedAt: at, role: 'owner' }];
  const conv = attachConversation({ agentId: agent.id, name: cleanName, code, groupId, memberId, owner: true, members, joinedAt: at, myName: me });
  conv.groupChat.lastSyncAt = at;
  store.saveConversation(conv);
  emitChanged(conv);
  try { S.ctx.emit('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
  return { ok: true, conversation: conv, group: publicGroup(conv) };
}

async function joinGroup({ code: rawCode, name, agentId }) {
  const store = S.ctx.store;
  const code = normalizeCode(rawCode);
  if (code.length !== CODE_LEN) throw new Error(INVALID_CODE);
  const me = String(name || '').trim().slice(0, 40) || 'Tag';
  const agent = agentFor(agentId);
  const groupId = groupIdOf(code);
  const key = keyOf(code, groupId);
  let info = null;
  try { info = await readMeta(groupId, key); } catch (err) {
    if (err && (err.relayReason || /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(String(err.message || err)))) throw new Error(errorText(err));
    info = null; // rossz kulcs → érvénytelen kód
  }
  if (!info || !info.name) throw new Error(INVALID_CODE);
  const memberId = newMemberId();
  const at = Date.now();
  try { await writeMember(groupId, memberId, key, { name: me, joinedAt: at, role: 'member' }); } catch (err) { throw new Error(errorText(err)); }
  const conv = attachConversation({ agentId: agent.id, name: String(info.name), code, groupId, memberId, owner: false, members: [{ id: memberId, name: me, joinedAt: at, role: 'member' }], joinedAt: at, myName: me });
  emitChanged(conv);
  try { S.ctx.emit('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
  await sync(conv.id, { force: true });
  return { ok: true, conversation: store.getConversation(conv.id) || conv, group: publicGroup(store.getConversation(conv.id) || conv) };
}

/* ------------------------------ üzenetküldés ------------------------------ */
function localMessage(conv, { text, kind, name, from, at, msgId }) {
  return {
    id: S.ctx.store.uid('msg'), role: kind === 'ai' ? 'assistant' : 'user', content: text,
    createdAt: new Date(at).toISOString(), senderId: from, senderName: name, groupMsgId: msgId, groupKind: kind
  };
}
async function publish(conv, text, { kind = 'user', name, attachTo = null } = {}) {
  const g = conv.groupChat;
  if (!g) throw new Error('Ez nem csoportos beszélgetés.');
  if (g.removed) throw new Error('Eltávolítottak a csoportból.');
  if (g.left) throw new Error('Kiléptél a csoportból.');
  const body = String(text == null ? '' : text).trim().slice(0, MAX_TEXT);
  if (!body) throw new Error('Az üzenet nem lehet üres.');
  const senderName = String(name || g.myName || (S.ctx.store.getSettings().profile && S.ctx.store.getSettings().profile.name) || 'Én').trim().slice(0, 40) || 'Én';
  const at = Date.now();
  const msgId = msgIdOf(at);
  const key = keyOf(g.code, g.groupId);
  const seq = nextSeq(at);
  try {
    await S.client.patchDoc(paths(g.groupId).messages, msgId, { seq, at, from: g.memberId, enc: sealWith(key, { text: body, name: senderName, kind }) });
  } catch (err) { throw new Error(errorText(err)); }
  let msg = null;
  if (attachTo) {
    const existing = (conv.messages || []).find((m) => m.id === attachTo);
    if (existing) { existing.groupMsgId = msgId; existing.groupKind = kind; existing.senderId = g.memberId; existing.senderName = senderName; msg = existing; }
  }
  if (!msg) {
    msg = localMessage(conv, { text: body, kind, name: senderName, from: g.memberId, at, msgId });
    (conv.messages || (conv.messages = [])).push(msg);
    S.ctx.store.saveConversation(conv);
    try { S.ctx.emit('message:added', { conversationId: conv.id, message: msg }); } catch (_) { /* ignore */ }
  } else {
    S.ctx.store.saveConversation(conv);
  }
  return msg;
}
/* Saját üzenet a csoportba. Visszaadja, hogy kell-e AI-válasz (a küldő appja válaszol). */
async function post(convId, text, { name } = {}) {
  const conv = S.ctx.store.getConversation(convId);
  if (!isGroupConv(conv)) throw new Error('Ez nem csoportos beszélgetés.');
  const msg = await publish(conv, text, { kind: 'user', name });
  return { ok: true, message: msg, trigger: triggerOf(msg.content), group: publicGroup(conv) };
}
/* Az AI válasza a csoportba (a küldő appja készítette, kind: "ai"). */
async function postAi(convId, text, { name, attachTo = null } = {}) {
  const conv = S.ctx.store.getConversation(convId);
  if (!isGroupConv(conv)) return null;
  const g = conv.groupChat;
  if (g.removed || g.left) return null;
  const agent = S.ctx.store.getAgent(conv.ownerId);
  const msg = await publish(conv, text, { kind: 'ai', name: name || (agent && agent.name) || 'AI', attachTo });
  emitChanged(conv, { added: 1 });
  return msg;
}
/* A futás vége (chat:end): a csoportos chatben az AI válasza felkerül a csoportba. */
function onChatEnd(payload) {
  try {
    if (!payload || !payload.conversationId) return;
    const conv = S.ctx.store.getConversation(payload.conversationId);
    if (!isGroupConv(conv)) return;
    const g = conv.groupChat;
    if (g.removed || g.left) return;
    const last = [...(conv.messages || [])].reverse().find((m) => m.role === 'assistant' && !m.groupMsgId && String(m.content || '').trim());
    if (!last) return;
    const agent = S.ctx.store.getAgent(conv.ownerId);
    postAi(conv.id, last.content, { name: (agent && agent.name) || 'AI', attachTo: last.id }).catch(() => { /* ignore */ });
  } catch (_) { /* ignore */ }
}

/* ------------------------------ szinkron ------------------------------ */
async function followRotation(conv, newCode) {
  const g = conv.groupChat;
  const clean = normalizeCode(newCode);
  if (clean.length !== CODE_LEN) return false;
  g.code = clean; g.groupId = groupIdOf(clean); g.owner = false; g.removed = false;
  g.error = '';
  S.ctx.store.saveConversation(conv);
  emitChanged(conv, { rotated: true });
  return true;
}
function appendRemote(conv, incoming) {
  const msgs = conv.messages || (conv.messages = []);
  const have = new Set(msgs.map((m) => m.groupMsgId).filter(Boolean));
  let added = 0;
  for (const r of incoming) {
    if (have.has(r.id)) continue;
    msgs.push(localMessage(conv, { text: r.text, kind: r.kind, name: r.name, from: r.from, at: r.at || Date.now(), msgId: r.id }));
    have.add(r.id);
    added++;
  }
  if (added) {
    msgs.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    conv.updatedAt = S.ctx.store.now();
    S.ctx.store.saveConversation(conv);
  }
  return added;
}
async function sync(convId, { force = false } = {}) {
  const store = S.ctx.store;
  const conv = store.getConversation(convId);
  if (!isGroupConv(conv)) return { ok: false, error: 'Ez nem csoportos beszélgetés.' };
  const g = conv.groupChat;
  if (g.left) return { ok: false, left: true };
  if (S.busy.has(convId)) return { ok: true, busy: true };
  S.busy.add(convId);
  try {
    let key = keyOf(g.code, g.groupId);
    let members = await readMembers(g.groupId, key);
    const mine = members.find((m) => m.id === g.memberId);
    // Kód újragenerálás: a tulajdonos a régi szobában, a saját tagdokumentumunkban hagyott
    // titkosított "next" mezőben adja át az új kódot a régi kulccsal (csak a régi kód birtokosai olvassák).
    if (mine && mine.next) {
      try {
        const nx = openWith(key, mine.next);
        if (nx && nx.code && (await followRotation(conv, nx.code))) {
          key = keyOf(g.code, g.groupId);
          members = await readMembers(g.groupId, key);
        }
      } catch (_) { /* nem olvasható: marad a régi */ }
    }
    const stillThere = members.some((m) => m.id === g.memberId);
    if (members.length && !stillThere) {
      g.removed = true; g.error = 'Eltávolítottak a csoportból.'; g.lastSyncAt = Date.now();
      store.saveConversation(conv);
      emitChanged(conv);
      return { ok: false, removed: true, error: g.error };
    }
    g.members = members.map((m) => ({ id: m.id, name: m.name, joinedAt: m.joinedAt, role: m.role }));
    const me = g.members.find((m) => m.id === g.memberId);
    g.owner = !!(me && me.role === 'owner');
    g.myName = me ? me.name : g.myName;
    try {
      const info = await readMeta(g.groupId, key);
      if (info && info.name) { g.name = String(info.name); if (conv.title !== g.name) { conv.title = g.name; } }
    } catch (_) { /* a meta nem olvasható, a név marad */ }
    const incoming = await readMessages(g.groupId, key);
    const added = appendRemote(conv, incoming);
    g.lastSyncAt = Date.now(); g.error = ''; g.removed = false;
    store.saveConversation(conv);
    emitChanged(conv, { added });
    if (added) { try { S.ctx.emit('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ } }
    return { ok: true, added, group: publicGroup(conv) };
  } catch (err) {
    g.error = errorText(err); g.lastSyncAt = Date.now();
    store.saveConversation(conv);
    emitChanged(conv);
    return { ok: false, error: g.error };
  } finally {
    S.busy.delete(convId);
  }
}
async function tick() {
  if (!S.ctx || !S.ctx.store || !S.client) return;
  const now = Date.now();
  let list = [];
  try { list = S.ctx.store.listAllConversations(); } catch (_) { return; }
  for (const conv of list) {
    if (!isGroupConv(conv)) continue;
    const g = conv.groupChat;
    if (g.left || g.removed) continue;
    const every = S.visible === conv.id ? VISIBLE_MS : HIDDEN_MS;
    if (now - (g.lastSyncAt || 0) < every) continue;
    if (S.busy.has(conv.id)) continue;
    await sync(conv.id);
  }
}
function setVisible(convId) { S.visible = convId || null; }
function status(convId) {
  const conv = S.ctx && S.ctx.store.getConversation(convId);
  if (!isGroupConv(conv)) return null;
  return { ok: true, conversationId: convId, group: publicGroup(conv), visible: S.visible === convId };
}

/* ------------------------------ tagkezelés ------------------------------ */
async function removeMember(convId, memberId) {
  const store = S.ctx.store;
  const conv = store.getConversation(convId);
  if (!isGroupConv(conv)) throw new Error('Ez nem csoportos beszélgetés.');
  const g = conv.groupChat;
  if (!g.owner) throw new Error('Csak a csoport tulajdonosa távolíthat el tagot.');
  if (!memberId || memberId === g.memberId) throw new Error('Saját magadat nem távolíthatod el; használd a Kilépés gombot.');
  try { await S.client.deleteDoc(paths(g.groupId).members, memberId); } catch (err) { throw new Error(errorText(err)); }
  g.members = (g.members || []).filter((m) => m.id !== memberId);
  store.saveConversation(conv);
  emitChanged(conv);
  return { ok: true, group: publicGroup(conv) };
}
async function leave(convId) {
  const store = S.ctx.store;
  const conv = store.getConversation(convId);
  if (!isGroupConv(conv)) throw new Error('Ez nem csoportos beszélgetés.');
  const g = conv.groupChat;
  try { await S.client.deleteDoc(paths(g.groupId).members, g.memberId); } catch (_) { /* best effort */ }
  g.left = true; g.error = 'Kiléptél a csoportból.';
  store.saveConversation(conv);
  emitChanged(conv);
  try { S.ctx.emit('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
  return { ok: true, group: publicGroup(conv) };
}
/* Új meghívókód: új kód → új groupId → új kulcs. A legutóbbi üzeneteket és a tagokat átírjuk az új
 * szobába; a régi szobában csak a meta és a tagdokumentumok maradnak (a "next" mezővel), hogy a
 * meglévő tagok automatikusan átálljanak az új kódra. A régi kód új belépésre nem használható. */
async function rotate(convId) {
  const store = S.ctx.store;
  const conv = store.getConversation(convId);
  if (!isGroupConv(conv)) throw new Error('Ez nem csoportos beszélgetés.');
  const g = conv.groupChat;
  if (!g.owner) throw new Error('Csak a csoport tulajdonosa generálhat új kódot.');
  const oldKey = keyOf(g.code, g.groupId);
  const oldMembers = await readMembers(g.groupId, oldKey);
  const oldMessages = await readMessages(g.groupId, oldKey);
  const newCode = generateCode();
  const newGroupId = groupIdOf(newCode);
  const newKey = keyOf(newCode, newGroupId);
  const at = Date.now();
  try {
    await S.client.patchDoc(COLLECTION, newGroupId, { v: 1, createdAt: g.joinedAt || at, updatedAt: at });
    await writeMeta(newGroupId, newKey, { name: g.name || conv.title || 'Csoport', createdAt: g.joinedAt || at, ownerMemberId: g.memberId });
    for (const m of oldMembers) await writeMember(newGroupId, m.id, newKey, { name: m.name, joinedAt: m.joinedAt, role: m.role });
    if (!oldMembers.some((m) => m.id === g.memberId)) await writeMember(newGroupId, g.memberId, newKey, { name: g.myName || 'Tulajdonos', joinedAt: g.joinedAt || at, role: 'owner' });
    for (const msg of oldMessages.slice(-MAX_COPY_ON_ROTATE)) {
      // Az eredeti üzenet-azonosítót tartjuk meg, hogy a tagoknál a helyi másolat ne duplázódjon.
      const docId = msg.id;
      await S.client.patchDoc(paths(newGroupId).messages, docId, { seq: nextSeq(at), at: msg.at, from: msg.from, enc: sealWith(newKey, { text: msg.text, name: msg.name, kind: msg.kind }) });
    }
  } catch (err) { throw new Error(errorText(err)); }
  // A régi tagok értesítése: a régi tagdokumentumukba titkosított "next" mező (a régi kulccsal).
  try {
    const oldDocs = await S.client.listPath(paths(g.groupId).members, { pageSize: 100, maxPages: 2 });
    for (const d of oldDocs) {
      if (!d || !d._id || !d.enc) continue;
      await S.client.patchDoc(paths(g.groupId).members, d._id, { enc: d.enc, joinedAt: Number(d.joinedAt) || 0, role: d.role === 'owner' ? 'owner' : 'member', next: sealWith(oldKey, { code: newCode, at }) });
    }
  } catch (_) { /* best effort */ }
  // A régi szoba metaadatának törlése: a régi kód többé nem használható új belépésre (a régi tagok
  // a saját tagdokumentumukban lévő "next" mezőből állnak át az új kódra, azt a meta nem érinti).
  try { await S.client.deleteDoc(paths(g.groupId).meta, 'info'); } catch (_) { /* best effort */ }
  // Régi üzenetek törlése (best effort).
  try {
    const oldDocs = await S.client.listPath(paths(g.groupId).messages, { pageSize: 100, maxPages: 6 });
    for (const d of oldDocs) { if (d && d._id) await S.client.deleteDoc(paths(g.groupId).messages, d._id).catch(() => {}); }
  } catch (_) { /* best effort */ }
  g.code = newCode; g.groupId = newGroupId; g.lastSyncAt = at; g.error = '';
  store.saveConversation(conv);
  emitChanged(conv, { rotated: true });
  return { ok: true, group: publicGroup(conv) };
}
function info(convId) {
  const conv = S.ctx && S.ctx.store.getConversation(convId);
  if (!isGroupConv(conv)) return null;
  return { ok: true, conversationId: convId, group: publicGroup(conv) };
}

module.exports = {
  COLLECTION, CODE_ALPHABET, CODE_LEN, MAX_TEXT, VISIBLE_MS, HIDDEN_MS,
  normalizeCode, formatCode, generateCode, groupIdOf, keyOf, sealWith, openWith, newMemberId, msgIdOf, triggerOf, errorText,
  init, shutdown, isGroupConv, publicGroup, createGroup, joinGroup, post, postAi, onChatEnd, publish,
  sync, tick, setVisible, status, removeMember, leave, rotate, info,
  _state: S
};
