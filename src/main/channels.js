'use strict';
/*
 * TreeAI – Csatornák
 * ------------------
 * Üzenetküldő csatornák, amelyeken a TreeAI ügynökei válaszolnak:
 *   telegram   – Bot API, hosszú lekérdezés (getUpdates) + sendMessage
 *   discord    – Bot REST: csatornák üzeneteinek lekérdezése + üzenetküldés
 *   slack      – Bot token: conversations.history + chat.postMessage
 *   messenger  – Meta Messenger Platform: webhook fogadás + Graph API küldés
 *   whatsapp   – WhatsApp Cloud API: webhook fogadás + Graph API küldés
 *   webhook    – általános bejövő webhook (JSON {text}) – a választ azonnal visszaadja
 * Minden bejövő üzenet a csatornához rendelt ügynök beszélgetésébe kerül, és a
 * választ a csatorna visszaküldi a feladónak.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

let dataFile = null;
let emitFn = () => {};
let storeRef = null;
let runnerRef = null;
let secrets = { get: () => '', set: () => {}, del: () => {} };
let options = {};

const state = { channels: [], webhookPort: 3950 };
const runtime = new Map(); // id -> { status, error, stopped, timer, abort, lastPollAt, lastError, stats }
const queues = new Map(); // conversationId -> promise chain
let webhookServer = null;
let webhookPortActual = 0;

const nowIso = () => new Date().toISOString();
const uid = () => `ch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

/* ------------------------------- típusok -------------------------------- */

const TYPES = {
  telegram: {
    label: 'Telegram', icon: '✈️',
    help: 'Hozz létre egy botot a @BotFatherrel, másold ide a tokenjét, majd írj neki üzenetet Telegramon. A bot csak azoknak válaszol, akiknek a chat-azonosítója szerepel az engedélyezett listán (vagy hagyd üresen: bárki írhat).',
    secretFields: [{ key: 'botToken', label: 'Bot token', required: true, placeholder: '123456:ABC-DEF…', hint: 'A @BotFather üzenetéből' }],
    configFields: [
      { key: 'allowedChatIds', label: 'Engedélyezett chat-azonosítók', placeholder: 'pl. 123456789, 987654321 (üresen: bárki)', optional: true },
      { key: 'baseUrl', label: 'API alap URL (haladó)', placeholder: 'https://api.telegram.org', optional: true },
      { key: 'pollTimeout', label: 'Hosszú lekérdezés másodpercben', placeholder: '25', optional: true }
    ]
  },
  discord: {
    label: 'Discord', icon: '🎮',
    help: 'A Discord Developer Portalon hozz létre egy botot, tedd be a szerveredre (Message Content Intent bekapcsolva), majd add meg a bot tokenjét és a figyelni kívánt csatornák azonosítóit.',
    secretFields: [{ key: 'botToken', label: 'Bot token', required: true, placeholder: 'MTIz…' }],
    configFields: [
      { key: 'channelIds', label: 'Csatorna-azonosítók', required: true, placeholder: 'pl. 123456789012345678, 234567890123456789' },
      { key: 'baseUrl', label: 'API alap URL (haladó)', placeholder: 'https://discord.com/api/v10', optional: true },
      { key: 'pollMs', label: 'Lekérdezés gyakorisága (ms)', placeholder: '5000', optional: true }
    ]
  },
  slack: {
    label: 'Slack', icon: '💬',
    help: 'A Slack app bot tokenje (xoxb-…), channels:history és chat:write jogokkal. A figyelni kívánt csatornák azonosítóit (C…) add meg.',
    secretFields: [{ key: 'botToken', label: 'Bot token', required: true, placeholder: 'xoxb-…' }],
    configFields: [
      { key: 'channelIds', label: 'Csatorna-azonosítók', required: true, placeholder: 'pl. C0123456789' },
      { key: 'baseUrl', label: 'API alap URL (haladó)', placeholder: 'https://slack.com/api', optional: true },
      { key: 'pollMs', label: 'Lekérdezés gyakorisága (ms)', placeholder: '5000', optional: true }
    ]
  },
  messenger: {
    label: 'Messenger', icon: '💙',
    help: 'Meta for Developers → Messenger beállítások: add meg az oldal hozzáférési tokenjét, az app secretet és egy tetszőleges ellenőrző tokent. A webhook URL-t (lent) állítsd be a Meta konzolban, és iratkozz fel a messages eseményre.',
    secretFields: [
      { key: 'pageAccessToken', label: 'Oldal hozzáférési token (Page access token)', required: true },
      { key: 'appSecret', label: 'App secret', required: true, hint: 'Az X-Hub-Signature-256 ellenőrzéséhez' },
      { key: 'verifyToken', label: 'Webhook ellenőrző token', required: true, hint: 'Te választod; ugyanezt írd a Meta konzolba' }
    ],
    configFields: [
      { key: 'pageId', label: 'Oldal azonosító (opcionális)', placeholder: 'pl. 1234567890', optional: true },
      { key: 'graphBase', label: 'Graph API alap URL (haladó)', placeholder: 'https://graph.facebook.com/v20.0', optional: true }
    ],
    webhook: true
  },
  whatsapp: {
    label: 'WhatsApp', icon: '🟢',
    help: 'Meta for Developers → WhatsApp Cloud API: add meg a hozzáférési tokent, a telefonszám-azonosítót (Phone number ID) és egy ellenőrző tokent. A webhook URL-t (lent) állítsd be a Meta konzolban.',
    secretFields: [
      { key: 'accessToken', label: 'Hozzáférési token', required: true },
      { key: 'verifyToken', label: 'Webhook ellenőrző token', required: true }
    ],
    configFields: [
      { key: 'phoneNumberId', label: 'Telefonszám-azonosító (Phone number ID)', required: true },
      { key: 'graphBase', label: 'Graph API alap URL (haladó)', placeholder: 'https://graph.facebook.com/v20.0', optional: true }
    ],
    webhook: true
  },
  webhook: {
    label: 'Webhook', icon: '🔗',
    help: 'Általános bejövő webhook: POST /webhook/<csatorna azonosító> {"text": "…"} – a választ azonnal, JSON-ban adja vissza ({"reply": "…"}), és ha megadsz egy kimenő URL-t, oda is elküldi.',
    secretFields: [{ key: 'sharedSecret', label: 'Közös titok (opcionális)', required: false, hint: 'Ha megadod, az X-TreeAI-Secret fejlécben ugyanezt kell küldeni' }],
    configFields: [
      { key: 'outgoingUrl', label: 'Kimenő URL (opcionális)', placeholder: 'https://pelda.hu/uzenet', optional: true }
    ],
    webhook: true
  }
};

/* -------------------------------- tárolás ------------------------------- */

function load() {
  state.channels = [];
  state.webhookPort = 3950;
  try {
    if (dataFile && fs.existsSync(dataFile)) {
      const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (Array.isArray(raw.channels)) state.channels = raw.channels.filter((c) => c && c.id && c.type);
      if (Number(raw.webhookPort)) state.webhookPort = Number(raw.webhookPort);
    }
  } catch (err) { console.error('[channels] betöltési hiba:', err.message); }
}

function save() {
  try {
    if (!dataFile) return;
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, JSON.stringify({ version: 1, webhookPort: state.webhookPort, channels: state.channels }, null, 2), 'utf8');
  } catch (err) { console.error('[channels] mentési hiba:', err.message); }
}

function rt(id) {
  if (!runtime.has(id)) runtime.set(id, { status: 'stopped', error: null, stopped: false, timer: null, abort: null, lastPollAt: null, dryRun: false, outbox: [], lastSim: null, stats: { in: 0, out: 0 } });
  return runtime.get(id);
}

function getChannel(id) { return state.channels.find((c) => c.id === id) || null; }

function secretName(id, key) { return `channel:${id}:${key}`; }
function getSecret(ch, key) {
  try { return String(secrets.get(secretName(ch.id, key)) || '').trim(); } catch (_) { return ''; }
}

function publicChannel(c) {
  const r = rt(c.id);
  const type = TYPES[c.type] || {};
  const secretSet = {};
  for (const f of type.secretFields || []) secretSet[f.key] = !!getSecret(c, f.key);
  return {
    id: c.id, type: c.type, name: c.name, agentId: c.agentId, enabled: !!c.enabled,
    config: c.config || {}, secretSet,
    status: r.status, lastError: r.error || c.lastError || null,
    lastMessageAt: c.lastMessageAt || null, lastReplyAt: c.lastReplyAt || null,
    lastPollAt: r.lastPollAt || null,
    lastSimAt: c.lastSimAt || null, lastSimOk: c.lastSimOk === undefined ? null : c.lastSimOk, lastSimReply: c.lastSimReply || '',
    stats: r.stats,
    webhookPath: type.webhook ? `/webhook/${c.id}` : '',
    createdAt: c.createdAt, updatedAt: c.updatedAt
  };
}

function publicState() {
  return {
    channels: state.channels.map(publicChannel),
    types: TYPES,
    webhookPort: webhookPortActual || state.webhookPort,
    webhookBase: webhookServer ? `http://127.0.0.1:${webhookPortActual || state.webhookPort}` : ''
  };
}

function changed() {
  try { emitFn('channels:changed', publicState()); } catch (_) { /* ignore */ }
}

/* ------------------------------ inicializálás --------------------------- */

function init(opts = {}) {
  options = opts || {};
  if (typeof opts.emit === 'function') emitFn = opts.emit;
  storeRef = opts.store || null;
  runnerRef = opts.runner || null;
  if (opts.secrets) secrets = opts.secrets;
  dataFile = path.join(opts.dataDir || '.', 'channels.json');
  load();
  if (!opts.manualStart) setImmediate(() => { startAll().catch(() => {}); });
  return module.exports;
}

/* ------------------------------ szerverkezelés -------------------------- */

function sanitizeConfig(type, config) {
  const out = {};
  const fields = (TYPES[type] && TYPES[type].configFields) || [];
  for (const f of fields) {
    const v = config && config[f.key] !== undefined ? String(config[f.key] || '').trim() : '';
    if (v) out[f.key] = v.slice(0, 500);
  }
  return out;
}

function addChannel(input = {}) {
  const type = TYPES[input.type] ? input.type : null;
  if (!type) throw new Error('Ismeretlen csatornatípus.');
  const name = String(input.name || TYPES[type].label).trim().slice(0, 60) || TYPES[type].label;
  const agent = storeRef && storeRef.getAgent(input.agentId) ? storeRef.getAgent(input.agentId) : (storeRef ? (storeRef.listAgents().find((a) => a.kind === 'bit') || storeRef.listAgents()[0]) : null);
  if (storeRef && !agent) throw new Error('Előbb hozz létre egy ügynököt.');
  const ch = {
    id: input.id && /^[a-zA-Z0-9_-]{4,40}$/.test(input.id) ? input.id : uid(),
    type, name, agentId: agent ? agent.id : (input.agentId || ''),
    enabled: input.enabled !== false,
    config: sanitizeConfig(type, input.config),
    lastError: null, lastMessageAt: null, lastReplyAt: null,
    createdAt: nowIso(), updatedAt: nowIso()
  };
  // titkok a vault-ba
  for (const f of TYPES[type].secretFields || []) {
    const v = input.secrets && input.secrets[f.key] !== undefined ? String(input.secrets[f.key] || '').trim() : '';
    if (v) secrets.set(secretName(ch.id, f.key), v);
  }
  state.channels.push(ch);
  save();
  changed();
  if (ch.enabled) startChannel(ch.id).catch(() => {});
  return publicChannel(ch);
}

function updateChannel(id, patch = {}) {
  const ch = getChannel(id);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  if (patch.name !== undefined) ch.name = String(patch.name || ch.name).trim().slice(0, 60) || ch.name;
  if (patch.agentId !== undefined && storeRef && storeRef.getAgent(patch.agentId)) ch.agentId = patch.agentId;
  if (patch.config && typeof patch.config === 'object') ch.config = sanitizeConfig(ch.type, { ...(ch.config || {}), ...patch.config });
  if (patch.secrets && typeof patch.secrets === 'object') {
    for (const f of TYPES[ch.type].secretFields || []) {
      const v = patch.secrets[f.key];
      if (v !== undefined && String(v).trim() !== '') secrets.set(secretName(ch.id, f.key), String(v).trim());
    }
  }
  if (patch.clearSecrets && Array.isArray(patch.clearSecrets)) {
    for (const key of patch.clearSecrets) secrets.del(secretName(ch.id, key));
  }
  if (patch.enabled !== undefined) ch.enabled = !!patch.enabled;
  ch.updatedAt = nowIso();
  save();
  changed();
  if (ch.enabled) { stopChannel(ch.id); startChannel(ch.id).catch(() => {}); }
  else stopChannel(ch.id);
  return publicChannel(ch);
}

function deleteChannel(id) {
  const ch = getChannel(id);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  stopChannel(id);
  for (const f of (TYPES[ch.type] || {}).secretFields || []) { try { secrets.del(secretName(ch.id, f.key)); } catch (_) { /* ignore */ } }
  state.channels = state.channels.filter((c) => c.id !== id);
  runtime.delete(id);
  save();
  changed();
  return { ok: true };
}

function startAll() {
  return Promise.all(state.channels.filter((c) => c.enabled).map((c) => startChannel(c.id).catch(() => null)));
}

async function startChannel(id) {
  const ch = getChannel(id);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  const r = rt(id);
  if (r.status === 'running' || r.status === 'starting') return publicChannel(ch);
  r.stopped = false;
  r.error = null;
  r.status = 'starting';
  changed();
  try {
    if ((TYPES[ch.type] || {}).webhook) await ensureWebhookServer();
    r.status = 'running';
    changed();
    if (ch.type === 'telegram') pollTelegram(ch, r);
    else if (ch.type === 'discord') pollDiscord(ch, r);
    else if (ch.type === 'slack') pollSlack(ch, r);
    return publicChannel(ch);
  } catch (err) {
    r.status = 'error'; r.error = err.message || String(err);
    ch.lastError = r.error; save();
    changed();
    throw err;
  }
}

function stopChannel(id) {
  const r = runtime.get(id);
  if (!r) return;
  r.stopped = true;
  if (r.timer) { clearTimeout(r.timer); r.timer = null; }
  if (r.abort) { try { r.abort.abort(); } catch (_) { /* ignore */ } r.abort = null; }
  if (r.wake) { try { r.wake(); } catch (_) { /* ignore */ } r.wake = null; }
  if (r.status !== 'error') r.status = 'stopped';
  changed();
}

function stopAll() {
  for (const c of state.channels) stopChannel(c.id);
  if (webhookServer) { try { webhookServer.close(); } catch (_) { /* ignore */ } webhookServer = null; }
}

/* ------------------------------- HTTP segéd ------------------------------ */

function apiBase(ch, key, fallback) {
  const v = (ch.config && ch.config[key]) ? String(ch.config[key]).replace(/\/+$/, '') : '';
  return v || fallback;
}

async function fetchJson(url, init = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
    if (!res.ok) {
      const detail = data && (data.description || data.message || data.error_description || (data.error && (data.error.message || data.error)) || data.raw);
      throw new Error(`HTTP ${res.status}${detail ? ': ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`);
    }
    return data;
  } finally { clearTimeout(timer); }
}

function splitText(text, size = 1900) {
  const out = [];
  let rest = String(text || '').trim();
  if (!rest) return out;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/* ------------------------------ üzenetküldés ----------------------------- */

async function sendReply(ch, chatId, text) {
  // Helyi teszt (dry-run): nem hívjuk a külső szolgáltatást, a kimenő üzenet a helyi kimenőlistába kerül.
  const rr = rt(ch.id);
  if (rr.dryRun) {
    for (const part of splitText(text, 1900)) rr.outbox.push({ to: String(chatId), text: part, at: nowIso(), type: ch.type });
    return;
  }
  if (ch.type === 'telegram') {
    const base = apiBase(ch, 'baseUrl', 'https://api.telegram.org');
    for (const part of splitText(text, 4000)) {
      await fetchJson(`${base}/bot${getSecret(ch, 'botToken')}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text: part }) });
    }
  } else if (ch.type === 'discord') {
    const base = apiBase(ch, 'baseUrl', 'https://discord.com/api/v10');
    for (const part of splitText(text, 1900)) {
      await fetchJson(`${base}/channels/${encodeURIComponent(chatId)}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bot ${getSecret(ch, 'botToken')}` }, body: JSON.stringify({ content: part }) });
    }
  } else if (ch.type === 'slack') {
    const base = apiBase(ch, 'baseUrl', 'https://slack.com/api');
    for (const part of splitText(text, 3500)) {
      const data = await fetchJson(`${base}/chat.postMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getSecret(ch, 'botToken')}` }, body: JSON.stringify({ channel: chatId, text: part }) });
      if (data && data.ok === false) throw new Error(data.error || 'Slack hiba');
    }
  } else if (ch.type === 'messenger') {
    const base = apiBase(ch, 'graphBase', 'https://graph.facebook.com/v20.0');
    for (const part of splitText(text, 1900)) {
      await fetchJson(`${base}/me/messages?access_token=${encodeURIComponent(getSecret(ch, 'pageAccessToken'))}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient: { id: chatId }, messaging_type: 'RESPONSE', message: { text: part } }) });
    }
  } else if (ch.type === 'whatsapp') {
    const base = apiBase(ch, 'graphBase', 'https://graph.facebook.com/v20.0');
    const phoneId = (ch.config && ch.config.phoneNumberId) || '';
    for (const part of splitText(text, 3900)) {
      await fetchJson(`${base}/${encodeURIComponent(phoneId)}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getSecret(ch, 'accessToken')}` }, body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: chatId, type: 'text', text: { body: part } }) });
    }
  } else if (ch.type === 'webhook') {
    if (ch.config && ch.config.outgoingUrl) {
      await fetchJson(ch.config.outgoingUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channelId: ch.id, chatId, text }) });
    }
  }
}

/* --------------------------- bejövő üzenet kezelés ----------------------- */

function finalAnswer(conv) {
  const msgs = (conv.messages || []).filter((m) => m.role === 'assistant' || m.role === 'error');
  if (!msgs.length) return { status: 'error', text: '', error: 'Nem érkezett válasz.' };
  const last = msgs[msgs.length - 1];
  if (last.role === 'error') return { status: 'error', text: '', error: last.content || 'Hiba történt a futtatás közben.' };
  return { status: 'ok', text: String(last.content || '').trim(), error: null };
}

function findConversation(channelId, chatId) {
  const list = storeRef.listAllConversations().filter((c) => c.channel && c.channel.channelId === channelId && String(c.channel.chatId) === String(chatId));
  return list[0] || null;
}

function sleepR(r, ms) {
  return new Promise((res) => {
    r.wake = res;
    r.timer = setTimeout(() => { r.wake = null; res(); }, ms);
  });
}

function enqueue(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(key, next.catch(() => {}));
  return next;
}

/* Egy bejövő üzenet feldolgozása: beszélgetés megkeresése/létrehozása, futtatás, válasz. */
async function processIncoming(channelId, msg = {}) {
  const ch = getChannel(channelId);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  const text = String(msg.text || '').trim();
  if (!text) return { ok: false, error: 'Üres üzenet.' };
  if (!storeRef || !runnerRef) return { ok: false, error: 'A csatornák még nem állnak kész.' };
  const agent = storeRef.getAgent(ch.agentId) || storeRef.listAgents()[0];
  if (!agent) return { ok: false, error: 'Nincs ügynök a csatornához.' };
  const chatId = String(msg.chatId || 'ismeretlen');
  const conv = await enqueue(`${channelId}:${chatId}`, async () => {
    let c = findConversation(channelId, chatId);
    if (!c) {
      c = storeRef.createConversation({ ownerType: 'agent', ownerId: agent.id, title: `${ch.name}: ${text.replace(/\s+/g, ' ').slice(0, 40)}` });
      c.channel = { channelId: ch.id, chatId, type: ch.type, name: ch.name };
      storeRef.saveConversation(c);
    }
    if (c.ownerId !== agent.id) { c.ownerId = agent.id; }
    // ha éppen fut egy válasz ebben a beszélgetésben, megvárjuk
    const runningHere = () => [...runnerRef.activeRuns.values()].some((i) => i.conversationId === c.id);
    const waitIdle = async () => { const dl = Date.now() + 15 * 60 * 1000; while (runningHere() && Date.now() < dl) await new Promise((r) => setTimeout(r, 400)); };
    await waitIdle();
    const userMsg = { id: storeRef.uid('msg'), role: 'user', content: text, attachments: [], createdAt: nowIso(), meta: { channel: ch.type, channelName: ch.name, chatId, sender: msg.senderName || '' } };
    c.messages.push(userMsg);
    storeRef.saveConversation(c);
    try { emitFn('message:added', { conversationId: c.id, message: userMsg }); } catch (_) { /* ignore */ }
    const started = runnerRef.startTurn(c.id);
    if (!started || !started.ok) return { conv: c, error: (started && started.error) || 'A futtatás nem indult el.' };
    const deadline = Date.now() + 15 * 60 * 1000;
    while (runnerRef.activeRuns.has(started.runId) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300));
    const fresh = storeRef.getConversation(c.id) || c;
    return { conv: fresh, outcome: finalAnswer(fresh) };
  });
  const r = rt(ch.id);
  r.stats.in = (r.stats.in || 0) + 1;
  ch.lastMessageAt = nowIso();
  if (conv.error) { ch.lastError = conv.error; save(); return { ok: false, error: conv.error }; }
  const outcome = conv.outcome || { status: 'error', text: '', error: 'Nem érkezett válasz.' };
  let reply = outcome.text;
  if (outcome.status !== 'ok' || !reply) reply = `Hiba történt a válasz közben: ${outcome.error || 'ismeretlen hiba'}`;
  try {
    await sendReply(ch, chatId, reply);
    r.stats.out = (r.stats.out || 0) + 1;
    ch.lastReplyAt = nowIso();
    ch.lastError = null;
    save();
    changed();
    return { ok: true, reply, conversationId: conv.conv.id };
  } catch (err) {
    ch.lastError = `A válasz elküldése nem sikerült: ${err.message || err}`;
    save();
    changed();
    return { ok: false, error: ch.lastError, reply, conversationId: conv.conv.id };
  }
}

/* ------------------------------ Telegram poll --------------------------- */

async function pollTelegram(ch, r) {
  const base = apiBase(ch, 'baseUrl', 'https://api.telegram.org');
  const token = getSecret(ch, 'botToken');
  const allowed = String((ch.config && ch.config.allowedChatIds) || '').split(/[,\s]+/).filter(Boolean);
  const pollTimeout = Math.min(50, Math.max(0, Number(ch.config && ch.config.pollTimeout) || 25));
  let offset = 0;
  while (!r.stopped && getChannel(ch.id)) {
    try {
      r.abort = new AbortController();
      const url = `${base}/bot${token}/getUpdates?timeout=${pollTimeout}&offset=${offset}&allowed_updates=${encodeURIComponent('["message"]')}`;
      const data = await fetchJson(url, { signal: r.abort.signal }, (pollTimeout + 15) * 1000);
      r.lastPollAt = nowIso();
      if (data && data.ok === false) throw new Error(data.description || 'Telegram hiba');
      for (const upd of (data && data.result) || []) {
        offset = Math.max(offset, Number(upd.update_id) + 1);
        const m = upd.message || upd.edited_message;
        if (!m || !m.chat) continue;
        const chatId = String(m.chat.id);
        if (allowed.length && !allowed.includes(chatId)) continue;
        const text = m.text || m.caption || '';
        if (!text.trim()) continue;
        const senderName = [m.from && m.from.first_name, m.from && m.from.last_name].filter(Boolean).join(' ');
        processIncoming(ch.id, { chatId, text, senderName }).catch(() => {});
      }
      if (r.error) { r.error = null; changed(); }
    } catch (err) {
      if (r.stopped) break;
      r.error = `Telegram: ${err.message || err}`;
      ch.lastError = r.error; save(); changed();
      await sleepR(r, 4000);
    }
  }
}

/* ------------------------------- Discord poll --------------------------- */

async function pollDiscord(ch, r) {
  const base = apiBase(ch, 'baseUrl', 'https://discord.com/api/v10');
  const token = getSecret(ch, 'botToken');
  const channelIds = String((ch.config && ch.config.channelIds) || '').split(/[,\s]+/).filter(Boolean);
  const pollMs = Math.max(200, Number(ch.config && ch.config.pollMs) || 5000);
  const cursors = new Map();
  const headers = { Authorization: `Bot ${token}` };
  while (!r.stopped && getChannel(ch.id)) {
    try {
      for (const cid of channelIds) {
        const after = cursors.get(cid);
        const url = `${base}/channels/${encodeURIComponent(cid)}/messages?limit=10${after ? `&after=${encodeURIComponent(after)}` : ''}`;
        let msgs = await fetchJson(url, { headers });
        if (!Array.isArray(msgs)) msgs = [];
        // a Discord a legújabbakat adja vissza elöl; időrendbe rakjuk
        msgs = msgs.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
        if (!after) {
          // első lekérdezés: csak a legutóbbi azonosítót jegyezzük meg, régi üzenetekre nem válaszolunk
          if (msgs.length) cursors.set(cid, msgs[msgs.length - 1].id);
          else cursors.set(cid, '0');
          continue;
        }
        for (const m of msgs) {
          if (String(m.id) <= String(after)) continue;
          cursors.set(cid, m.id);
          if (!m.author || m.author.bot) continue;
          const text = String(m.content || '').trim();
          if (!text) continue;
          processIncoming(ch.id, { chatId: cid, text, senderName: m.author.username || '' }).catch(() => {});
        }
      }
      r.lastPollAt = nowIso();
      if (r.error) { r.error = null; changed(); }
    } catch (err) {
      if (r.stopped) break;
      r.error = `Discord: ${err.message || err}`;
      ch.lastError = r.error; save(); changed();
    }
    await sleepR(r, pollMs);
  }
}

/* -------------------------------- Slack poll ---------------------------- */

async function pollSlack(ch, r) {
  const base = apiBase(ch, 'baseUrl', 'https://slack.com/api');
  const token = getSecret(ch, 'botToken');
  const channelIds = String((ch.config && ch.config.channelIds) || '').split(/[,\s]+/).filter(Boolean);
  const pollMs = Math.max(200, Number(ch.config && ch.config.pollMs) || 5000);
  const cursors = new Map();
  const headers = { Authorization: `Bearer ${token}` };
  while (!r.stopped && getChannel(ch.id)) {
    try {
      for (const cid of channelIds) {
        const oldest = cursors.get(cid);
        const url = `${base}/conversations.history?channel=${encodeURIComponent(cid)}&limit=10${oldest ? `&oldest=${encodeURIComponent(oldest)}` : ''}`;
        const data = await fetchJson(url, { headers });
        if (data && data.ok === false) throw new Error(data.error || 'Slack hiba');
        const msgs = ((data && data.messages) || []).slice().sort((a, b) => Number(a.ts) - Number(b.ts));
        if (!oldest) {
          if (msgs.length) cursors.set(cid, msgs[msgs.length - 1].ts);
          else cursors.set(cid, '0');
          continue;
        }
        for (const m of msgs) {
          if (Number(m.ts) <= Number(oldest)) continue;
          cursors.set(cid, m.ts);
          if (m.bot_id || m.subtype) continue;
          const text = String(m.text || '').trim();
          if (!text) continue;
          processIncoming(ch.id, { chatId: cid, text, senderName: m.user || '' }).catch(() => {});
        }
      }
      r.lastPollAt = nowIso();
      if (r.error) { r.error = null; changed(); }
    } catch (err) {
      if (r.stopped) break;
      r.error = `Slack: ${err.message || err}`;
      ch.lastError = r.error; save(); changed();
    }
    await sleepR(r, pollMs);
  }
}

/* ------------------------------ webhook szerver -------------------------- */

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Túl nagy kérés.')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function verifyMetaSignature(ch, rawBody, signatureHeader) {
  const appSecret = getSecret(ch, 'appSecret');
  if (!appSecret) return true;
  if (!signatureHeader) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signatureHeader))); } catch (_) { return false; }
}

async function handleWebhookRequest(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const text = (code, body) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(body); };
  if (!url.pathname.startsWith('/webhook/')) return json(404, { ok: false, error: 'Ismeretlen útvonal.' });
  const id = decodeURIComponent(url.pathname.slice('/webhook/'.length).split('/')[0]);
  const ch = getChannel(id);
  if (!ch || !(TYPES[ch.type] || {}).webhook) return json(404, { ok: false, error: 'Nincs ilyen webhook csatorna.' });
  if (ch.type === 'messenger' || ch.type === 'whatsapp') {
    // Meta webhook ellenőrzés (GET) és események (POST)
    if (req.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge') || '';
      if (mode === 'subscribe' && token === getSecret(ch, 'verifyToken')) return text(200, challenge);
      return text(403, 'Forbidden');
    }
    if (req.method !== 'POST') return json(405, { ok: false });
    const raw = await readBody(req);
    if (ch.type === 'messenger' && !verifyMetaSignature(ch, raw, req.headers['x-hub-signature-256'])) return json(401, { ok: false, error: 'Érvénytelen aláírás.' });
    let body = {};
    try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (_) { return json(400, { ok: false }); }
    json(200, { ok: true });
    // feldolgozás a válasz után (a Meta gyors 200-at vár)
    try {
      if (ch.type === 'messenger') {
        for (const entry of body.entry || []) {
          for (const ev of entry.messaging || []) {
            const textVal = (ev.message && ev.message.text) || ev.postback?.title || '';
            if (!textVal || !ev.sender || !ev.sender.id) continue;
            if (ev.message && ev.message.is_echo) continue;
            processIncoming(ch.id, { chatId: String(ev.sender.id), text: textVal, senderName: '' }).catch(() => {});
          }
        }
      } else {
        for (const entry of body.entry || []) {
          for (const change of entry.changes || []) {
            const value = change.value || {};
            for (const m of value.messages || []) {
              const textVal = (m.text && m.text.body) || m.button?.text || '';
              if (!textVal || !m.from) continue;
              processIncoming(ch.id, { chatId: String(m.from), text: textVal, senderName: (value.contacts && value.contacts[0] && value.contacts[0].profile && value.contacts[0].profile.name) || '' }).catch(() => {});
            }
          }
        }
      }
    } catch (_) { /* ignore */ }
    return;
  }
  if (ch.type === 'webhook') {
    if (req.method !== 'POST') return json(405, { ok: false });
    const shared = getSecret(ch, 'sharedSecret');
    if (shared && req.headers['x-treeai-secret'] !== shared) return json(401, { ok: false, error: 'Érvénytelen titok.' });
    let body = {};
    try { body = JSON.parse((await readBody(req)).toString('utf8') || '{}'); } catch (_) { return json(400, { ok: false, error: 'Nem érvényes JSON.' }); }
    const textVal = String(body.text || body.message || body.content || '').trim();
    if (!textVal) return json(400, { ok: false, error: 'Hiányzik a text mező.' });
    try {
      const out = await processIncoming(ch.id, { chatId: String(body.chatId || body.from || 'webhook'), text: textVal, senderName: String(body.sender || '') });
      return json(200, { ok: !!out.ok, reply: out.reply || '', error: out.error || null, conversationId: out.conversationId || null });
    } catch (err) { return json(500, { ok: false, error: err.message || String(err) }); }
  }
  return json(404, { ok: false });
}

function ensureWebhookServer() {
  if (webhookServer) return Promise.resolve(webhookServer);
  return new Promise((resolve, reject) => {
    const port = options.webhookPort !== undefined ? Number(options.webhookPort) : (state.webhookPort || 3950);
    const server = http.createServer((req, res) => {
      handleWebhookRequest(req, res).catch((err) => {
        try { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: err.message })); } catch (_) { /* ignore */ }
      });
    });
    server.on('error', (err) => { webhookServer = null; reject(new Error('A webhook szerver nem indult el: ' + err.message)); });
    server.listen(port, '127.0.0.1', () => {
      webhookServer = server;
      webhookPortActual = server.address().port;
      if (webhookPortActual !== state.webhookPort && port !== 0) { state.webhookPort = webhookPortActual; save(); }
      changed();
      resolve(server);
    });
  });
}

/* ------------------------------ csatorna teszt --------------------------- */

async function testChannel(id) {
  const ch = getChannel(id);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  try {
    if (ch.type === 'telegram') {
      const base = apiBase(ch, 'baseUrl', 'https://api.telegram.org');
      const data = await fetchJson(`${base}/bot${getSecret(ch, 'botToken')}/getMe`);
      if (data && data.ok === false) throw new Error(data.description || 'Telegram hiba');
      return { ok: true, message: `A bot működik: @${(data && data.result && data.result.username) || 'ismeretlen'}` };
    }
    if (ch.type === 'discord') {
      const base = apiBase(ch, 'baseUrl', 'https://discord.com/api/v10');
      const data = await fetchJson(`${base}/users/@me`, { headers: { Authorization: `Bot ${getSecret(ch, 'botToken')}` } });
      return { ok: true, message: `A bot működik: ${data && data.username ? data.username : 'OK'}` };
    }
    if (ch.type === 'slack') {
      const base = apiBase(ch, 'baseUrl', 'https://slack.com/api');
      const data = await fetchJson(`${base}/auth.test`, { headers: { Authorization: `Bearer ${getSecret(ch, 'botToken')}` } });
      if (data && data.ok === false) throw new Error(data.error || 'Slack hiba');
      return { ok: true, message: `A bot működik: ${(data && data.user) || 'OK'}` };
    }
    if (ch.type === 'messenger') {
      const base = apiBase(ch, 'graphBase', 'https://graph.facebook.com/v20.0');
      const data = await fetchJson(`${base}/me?fields=id,name&access_token=${encodeURIComponent(getSecret(ch, 'pageAccessToken'))}`);
      return { ok: true, message: `Az oldal elérhető: ${(data && data.name) || (data && data.id) || 'OK'}` };
    }
    if (ch.type === 'whatsapp') {
      const base = apiBase(ch, 'graphBase', 'https://graph.facebook.com/v20.0');
      const data = await fetchJson(`${base}/${encodeURIComponent((ch.config && ch.config.phoneNumberId) || '')}?access_token=${encodeURIComponent(getSecret(ch, 'accessToken'))}`);
      return { ok: true, message: `A telefonszám elérhető: ${(data && (data.display_phone_number || data.id)) || 'OK'}` };
    }
    return { ok: true, message: 'A webhook csatorna készen áll.' };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

/* ------------------------------ helyi teszt ------------------------------ */

function sleepMs(ms) { return new Promise((r) => setTimeout(r, ms)); }

function postWebhookLocal(pathname, bodyText, headers = {}) {
  const port = webhookPortActual || state.webhookPort;
  return fetch(`http://127.0.0.1:${port}${pathname}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: bodyText });
}

/**
 * Helyi teszt (dry-run) – valódi külső fiók / Meta app nélkül.
 * A bejövő üzenet a csatorna saját protokollján érkezik (Messenger: aláírt webhook kérés,
 * WhatsApp: Cloud API webhook, webhook: HTTP POST, Telegram/Discord/Slack: közvetlen feldolgozás),
 * a választ az app készíti, de a külső szolgáltatásnak NEM küldi el: a kimenőlista rögzíti.
 */
async function simulate(id, { text, chatId, senderName } = {}) {
  const ch = getChannel(id);
  if (!ch) throw new Error('Nincs ilyen csatorna.');
  if (!storeRef || !runnerRef) throw new Error('A csatornák még nem állnak kész.');
  const msgText = String(text || '').trim() || 'Helyi teszt üzenet: kérlek válaszolj röviden.';
  const r = rt(ch.id);
  const type = ch.type;
  const user = String(chatId || 'helyi-teszt-felhasznalo');
  const steps = [];
  const prevDry = r.dryRun;
  const beforeError = ch.lastError;
  r.outbox = [];
  r.dryRun = true;
  let conversationId = null;
  let directReply = '';
  let transport = '';
  try {
    if (type === 'messenger') {
      await ensureWebhookServer();
      const pageId = (ch.config && ch.config.pageId) || 'helyi-oldal';
      const payload = JSON.stringify({ object: 'page', entry: [{ id: pageId, time: Date.now(), messaging: [{ sender: { id: user }, recipient: { id: pageId }, timestamp: Date.now(), message: { mid: `mid.local.${Date.now()}`, text: msgText } }] }] });
      const secret = getSecret(ch, 'appSecret');
      const headers = {};
      if (secret) headers['X-Hub-Signature-256'] = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');
      const res = await postWebhookLocal(`/webhook/${ch.id}`, payload, headers);
      steps.push({ step: 'Meta stílusú webhook kérés a helyi szerverre', ok: res.status === 200, detail: `HTTP ${res.status}${secret ? ' – X-Hub-Signature-256 aláírással' : ' – aláírás nélkül (nincs app secret)'}` });
      if (res.status !== 200) { const t = await res.text().catch(() => ''); throw new Error(`A webhook ${res.status} választ adott: ${t.slice(0, 200)}`); }
      transport = 'webhook';
    } else if (type === 'whatsapp') {
      await ensureWebhookServer();
      const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'helyi-waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: 'helyi', phone_number_id: (ch.config && ch.config.phoneNumberId) || 'helyi' }, contacts: [{ profile: { name: senderName || 'Helyi teszt' }, wa_id: user }], messages: [{ from: user, id: `wamid.local.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: msgText } }] } }] }] });
      const res = await postWebhookLocal(`/webhook/${ch.id}`, payload);
      steps.push({ step: 'WhatsApp Cloud API stílusú webhook kérés a helyi szerverre', ok: res.status === 200, detail: `HTTP ${res.status}` });
      if (res.status !== 200) throw new Error(`A webhook ${res.status} választ adott.`);
      transport = 'webhook';
    } else if (type === 'webhook') {
      await ensureWebhookServer();
      const payload = JSON.stringify({ text: msgText, chatId: user, sender: senderName || 'Helyi teszt' });
      const headers = {};
      const shared = getSecret(ch, 'sharedSecret');
      if (shared) headers['X-TreeAI-Secret'] = shared;
      const res = await postWebhookLocal(`/webhook/${ch.id}`, payload, headers);
      const data = await res.json().catch(() => null);
      steps.push({ step: 'Valódi HTTP POST a helyi webhook végpontra', ok: res.status === 200 && !!(data && data.ok), detail: `HTTP ${res.status}${shared ? ' – X-TreeAI-Secret fejléccel' : ''}` });
      if (!res.ok || !data) throw new Error(`A webhook ${res.status} választ adott.`);
      if (data.error) throw new Error(data.error);
      directReply = String(data.reply || '');
      conversationId = data.conversationId || null;
      transport = 'http';
    } else {
      // Telegram / Discord / Slack: nincs bejövő webhook, ezért a poll által talált üzenetet utánozzuk közvetlenül.
      const out = await processIncoming(ch.id, { chatId: user, text: msgText, senderName: senderName || 'Helyi teszt' });
      steps.push({ step: 'Bejövő üzenet átadása a feldolgozónak (a poll helyett)', ok: !!out.ok, detail: out.ok ? 'feldolgozva' : (out.error || 'hiba') });
      conversationId = out.conversationId || null;
      directReply = String(out.reply || '');
      transport = 'direct';
    }
    // A webhook után a feldolgozás aszinkron fut, ezért kivárjuk a választ.
    const deadline = Date.now() + 120000;
    let reply = directReply;
    while (!reply && Date.now() < deadline) {
      if (r.outbox.length) { reply = r.outbox.map((x) => x.text).join('\n'); break; }
      if (ch.lastError && ch.lastError !== beforeError) break;
      await sleepMs(250);
    }
    if (!reply && r.outbox.length) reply = r.outbox.map((x) => x.text).join('\n');
    if (!reply) {
      const err = ch.lastError && ch.lastError !== beforeError ? ch.lastError : 'Nem érkezett válasz a helyi tesztben (időtúllépés).';
      ch.lastSimAt = nowIso(); ch.lastSimOk = false; ch.lastSimReply = ''; save(); changed();
      return { ok: false, error: err, steps, outbox: [], dryRun: true, transport };
    }
    const outbox = r.outbox.slice();
    steps.push({ step: 'A válasz elkészült, a kimenőlista rögzítette (külső szolgáltatás hívása nélkül)', ok: true, detail: `${outbox.length || 1} kimenő üzenet` });
    ch.lastSimAt = nowIso(); ch.lastSimOk = true; ch.lastSimReply = reply.slice(0, 500); save(); changed();
    return { ok: true, reply, steps, outbox, conversationId, dryRun: true, transport, note: 'Helyi teszt: a bejövő üzenet a csatorna saját protokollján érkezett, a választ az app készítette, de a külső szolgáltatásnak nem lett elküldve.' };
  } finally {
    r.dryRun = prevDry;
    r.outbox = [];
  }
}

module.exports = {
  init, TYPES, list: () => state.channels.map(publicChannel), publicState, getChannel,
  addChannel, updateChannel, deleteChannel, toggleChannel: (id, enabled) => updateChannel(id, { enabled }),
  startChannel, stopChannel, startAll, stopAll, testChannel, simulate, processIncoming, sendReply,
  ensureWebhookServer, handleWebhookRequest, getWebhookPort: () => webhookPortActual || state.webhookPort,
  _runtime: runtime
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = state.channels.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...state.channels[i], ...rec } : { ...rec };
  if (i >= 0) state.channels[i] = merged; else state.channels.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = state.channels.findIndex((x) => x.id === id);
  if (i < 0) return false;
  state.channels.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
