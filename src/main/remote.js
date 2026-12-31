'use strict';
/*
 * TreeAI 0.3.2 – távoli elérés (laptop-oldal).
 *
 * Egy helyi HTTP-szerver (LAN) és egy Firebase átjáró (relay) szolgálja ki a telefon kéréseit.
 * Mindkét út ugyanazon a `handle()` útválasztón megy át, így a telefon ugyanazt az API-t látja,
 * akár ugyanazon a Wi-Fi-n van, akár az átjárón keresztül éri el a laptopot.
 *
 * Ez a modul nem használ Electron-t, így önteszttel (scripts/remote-selftest.js) közvetlenül próbálható.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const relay = require('./relay');
const phoneCtl = require('./phonecontrol');

const API = '/api/v1';
const CODE_TTL_MS = 5 * 60 * 1000;        // a párosítási kód ennyi ideig él
const MAX_PAIR_ATTEMPTS = 5;              // hibás próbálkozás után új kód készül
const MAX_JSON = 8 * 1024 * 1024;         // JSON kérés (chat, share, jegyzet)
const MAX_UPLOAD = 200 * 1024 * 1024;     // fájlfeltöltés
const MAX_ATTACHMENT = 80 * 1024 * 1024;  // egy melléklet a chatben
const MAX_TEXT = 40000;
const MAX_LOG = 120;
const RELAY_ACTIVE_POLL_MS = 1500;
const RELAY_IDLE_POLL_MS = 6000;
const RELAY_ACTIVE_WINDOW_MS = 90000;
const RELAY_REPLY_TTL_MS = 15 * 60 * 1000;   // a kiosztott válaszok ennyi ideig maradnak a Firestore-ban
const RELAY_REQUEST_TTL_MS = 24 * 3600 * 1000;

const MIME = {
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.exe': 'application/octet-stream'
};

const RELAY_TEXT = {
  ok: 'Az átjáró működik – a treeai-app Firebase Firestore-on át.',
  disabled: 'A Firestore még nincs bekapcsolva a treeai-app Firebase projektben. Egyszeri beállítás a Firebase konzolon (lásd a panelen és a README-ben).',
  rules: 'A Firestore szabályai nem engedik az átjárót. A Firebase konzolon a szabályokhoz másold be a README-ben leírtakat.',
  missing: 'A Firestore (default) adatbázis nem található a treeai-app projektben.',
  auth: 'A Firebase névtelen bejelentkezés nem sikerült.',
  too_large: 'A válasz túl nagy az átjárón át (legfeljebb 4 MB).',
  error: 'Az átjáró most nem érhető el (hálózat vagy Firebase hiba).'
};

const S = {
  ctx: null,
  client: null,
  running: false,
  server: null,
  port: 0,
  startedAt: null,
  lastError: null,
  devices: [],
  pairing: null,
  log: [],
  stats: { requests: 0, chats: 0, shares: 0, uploads: 0, downloads: 0, pairs: 0, relayRequests: 0 },
  relay: { checkedAt: null, available: null, reason: null, message: '', lastPollAt: null, lastError: null, polls: 0, timer: null, ticking: false },
  relayState: new Map(),
  // 0.3.5: telefon → laptop vezérlés (a telefon kérése a laptopon jóváhagyást kér).
  ctl: { pending: new Map(), sessions: new Map(), seq: 0 },
  emitTimer: null,
  tmpSeq: 0
};

/* --------------------------------- alap --------------------------------- */
function init(options = {}) {
  const store = options.store;
  if (!store) throw new Error('remote.init: store szükséges');
  S.ctx = {
    store,
    dataDir: options.dataDir || store.getPaths().dataDir,
    emit: options.emit || (() => {}),
    deliver: options.deliver || (async () => ({ ok: false, error: 'A válaszmotor nem érhető el.' })),
    shareSend: options.shareSend || (async () => ({ ok: false, error: 'A megosztás nem érhető el.' })),
    targets: options.targets || (() => []),
    importFile: options.importFile || null,
    listFiles: options.listFiles || (() => []),
    readAgentFile: options.readAgentFile || (() => null),
    isConversationRunning: options.isConversationRunning || (() => false),
    stopConversation: options.stopConversation || (() => false),
    openExternal: options.openExternal || (() => {}),
    openPath: options.openPath || (async () => ''),
    notify: options.notify || (() => {}),
    workspaces: options.workspaces || (() => []),
    version: options.version || '',
    platform: options.platform || process.platform,
    hostName: options.hostName || os.hostname(),
    // 0.3.5: laptop vezérlése a telefonról (pcinput), képernyőfelvétel (screencap), a gép MAC-je (Wake-on-LAN).
    pc: options.pc || null,
    captureScreen: options.captureScreen || null,
    mac: String(options.mac || '').trim(),
    downloadsDir: options.downloadsDir || path.join(os.homedir(), 'Downloads'),
    now: options.now || (() => Date.now())
  };
  loadDevices();
  S.client = relay.createClient({ authFile: path.join(S.ctx.dataDir, 'remote-relay-auth.json'), ...(options.relayOptions || {}) });
  phoneCtl.init({ client: S.client, devices: () => S.devices, relayState: (id) => relayState(id), emit: S.ctx.emit });
  return module.exports;
}

function settings() {
  const s = (S.ctx && S.ctx.store.getSettings().remote) || {};
  return { enabled: s.enabled === true, port: Number(s.port) || 47800, relay: s.relay !== false, uploadDir: String(s.uploadDir || '') };
}

function deviceName() {
  const s = (S.ctx && S.ctx.store.getSettings().name) || '';
  return String(s || S.ctx.hostName || 'TreeAI').trim().slice(0, 40) || 'TreeAI';
}

/* ----------------------------- eszközök, tárolás ------------------------- */
function devicesFile() { return path.join(S.ctx.dataDir, 'remote-devices.json'); }

function loadDevices() {
  try {
    const j = JSON.parse(fs.readFileSync(devicesFile(), 'utf8'));
    S.devices = Array.isArray(j && j.devices) ? j.devices.filter((d) => d && d.id && d.tokenHash && d.secret) : [];
  } catch (_) { S.devices = []; }
}

function saveDevices() {
  try {
    fs.mkdirSync(path.dirname(devicesFile()), { recursive: true });
    fs.writeFileSync(devicesFile(), JSON.stringify({ version: 1, devices: S.devices, updatedAt: new Date().toISOString() }, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (_) { /* ignore */ }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(`treeai-device-token|${token}`).digest('hex');
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb) && String(a || '').length === String(b || '').length;
}

function publicDevice(d) {
  return { id: d.id, name: d.name, platform: d.platform || '', createdAt: d.createdAt || null, lastSeenAt: d.lastSeenAt || null, relay: d.relay !== false, mac: d.mac || '' };
}

/* 0.3.5: MAC-cím normalizálás (AA:BB:CC:DD:EE:FF) – a telefon MAC-jét a párosításkor / a /me hívásnál
 * küldi el, hogy a laptop ébreszteni (Wake-on-LAN) tudja, ha alszik. */
function normMac(v) {
  const h = String(v || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (h.length !== 12) return '';
  return h.match(/../g).join(':');
}

function deviceFromToken(token) {
  if (!token) return null;
  const h = hashToken(String(token));
  const d = S.devices.find((x) => safeEqual(x.tokenHash, h));
  return d || null;
}

function touchDevice(d) {
  if (!d) return;
  const now = new Date().toISOString();
  if (!d.lastSeenAt || Date.now() - Date.parse(d.lastSeenAt || 0) > 30000) { d.lastSeenAt = now; saveDevices(); }
}

function revoke(deviceId) {
  const i = S.devices.findIndex((d) => d.id === deviceId);
  if (i < 0) return false;
  S.devices.splice(i, 1);
  saveDevices();
  S.relayState.delete(deviceId);
  pushLog(null, 'DELETE', '/api/v1/devices', 200, 'Eszköz visszavonva.');
  emitChange(true);
  return true;
}

function revokeAll() {
  const n = S.devices.length;
  S.devices = [];
  S.relayState.clear();
  saveDevices();
  if (n) pushLog(null, 'DELETE', '/api/v1/devices', 200, 'Minden eszköz visszavonva.');
  emitChange(true);
  return n;
}

/* ------------------------------- párosítás ------------------------------- */
function newPairingSession() {
  return {
    code: String(crypto.randomInt(0, 1000000)).padStart(6, '0'),
    secret: crypto.randomBytes(32).toString('base64url'),
    createdAt: Date.now(),
    expiresAt: Date.now() + CODE_TTL_MS,
    attempts: 0
  };
}

function ensurePairing() {
  if (!S.pairing || Date.now() > S.pairing.expiresAt || S.pairing.attempts >= MAX_PAIR_ATTEMPTS) S.pairing = newPairingSession();
  return S.pairing;
}

function newCode() {
  S.pairing = newPairingSession();
  emitChange(true);
  return status();
}

function addresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const [name, arr] of Object.entries(ifs || {})) {
    for (const a of arr || []) {
      if (a && (a.family === 'IPv4' || a.family === 4) && !a.internal) out.push({ name, address: a.address });
    }
  }
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  out.sort((x, y) => rank(x.address) - rank(y.address));
  return out;
}

function urls() {
  if (!S.running || !S.port) return [];
  return addresses().map((a) => `http://${a.address}:${S.port}`);
}

function qrPayload() {
  const st = settings();
  const p = ensurePairing();
  const q = new URLSearchParams();
  q.set('v', '1');
  const u = urls()[0] || '';
  if (u) q.set('u', u);
  q.set('c', p.code);
  q.set('s', p.secret);
  q.set('n', deviceName());
  q.set('r', st.relay && S.relay.available ? '1' : '0');
  return `treeai://pair?${q.toString()}`;
}

function pairingView() {
  const p = ensurePairing();
  return { code: p.code, expiresAt: p.expiresAt, ttlMs: Math.max(0, p.expiresAt - Date.now()), qr: qrPayload(), urls: urls(), attempts: p.attempts || 0 };
}

function relayPublic() {
  const st = settings();
  const r = S.relay;
  return {
    enabled: !!st.relay,
    state: !st.relay ? 'off' : r.available === true ? 'ok' : r.available === false ? (r.reason || 'error') : 'unknown',
    available: r.available,
    reason: r.reason || null,
    message: r.available === true ? RELAY_TEXT.ok : (r.reason && RELAY_TEXT[r.reason]) || (r.available === false ? RELAY_TEXT.error : 'Az átjáró állapota még nincs ellenőrizve.'),
    detail: r.lastError || '',
    checkedAt: r.checkedAt || null,
    lastPollAt: r.lastPollAt || null,
    polls: r.polls || 0,
    projectId: S.client ? S.client.options.projectId : 'treeai-app'
  };
}

/* --------------------------------- napló --------------------------------- */
function pushLog(device, method, p, status, note) {
  S.log.push({ at: Date.now(), deviceId: device ? device.id : null, deviceName: device ? device.name : '', method: String(method || ''), path: String(p || ''), status: Number(status) || 0, note: String(note || '').slice(0, 160) });
  if (S.log.length > MAX_LOG) S.log.splice(0, S.log.length - MAX_LOG);
  emitChange();
}

function clearLog() {
  S.log = [];
  emitChange(true);
  return status();
}

function emitChange(immediate = false) {
  if (!S.ctx || !S.ctx.emit) return;
  const fire = () => {
    S.emitTimer = null;
    try { S.ctx.emit('remote:changed', { ok: true, status: status() }); } catch (_) { /* ignore */ }
  };
  if (immediate) { if (S.emitTimer) { clearTimeout(S.emitTimer); S.emitTimer = null; } fire(); return; }
  if (S.emitTimer) return;
  S.emitTimer = setTimeout(fire, 350);
  if (S.emitTimer.unref) S.emitTimer.unref();
}

/* -------------------------------- fájlok --------------------------------- */
function filesRoot() {
  const st = settings();
  if (st.uploadDir) return st.uploadDir;
  return path.join(S.ctx.dataDir, 'remote-files');
}

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  return dir;
}

function inboxDir() { return ensureDir(path.join(filesRoot(), 'inbox')); }
function outboxDir() { return ensureDir(path.join(filesRoot(), 'outbox')); }
function tmpDir() { return ensureDir(path.join(filesRoot(), 'tmp')); }

function fileId(rel) { return crypto.createHash('sha256').update(`treeai-remote-file|${rel}`).digest('hex').slice(0, 24); }

function safeFileName(name) {
  let n = String(name || '').replace(/\\/g, '/').split('/').pop() || 'fajl';
  n = n.replace(/[\u0000-\u001f<>:"|?*]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return n || 'fajl';
}

function uniquePath(dir, name) {
  const safe = safeFileName(name);
  let dest = path.join(dir, safe);
  if (!fs.existsSync(dest)) return dest;
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length);
  for (let i = 2; i < 10000; i++) {
    dest = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(dest)) return dest;
  }
  return path.join(dir, `${Date.now()}-${safe}`);
}

function listDirFiles(dir, direction) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { names = []; }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const abs = path.join(dir, name);
    let st = null;
    try { st = fs.statSync(abs); } catch (_) { continue; }
    if (!st.isFile()) continue;
    const rel = `${direction}/${name}`;
    out.push({ id: fileId(rel), name, direction, size: st.size, modified: st.mtime.toISOString(), kind: kindOf(name) });
  }
  out.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
  return out;
}

function kindOf(name) {
  const ext = path.extname(String(name || '')).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'].includes(ext)) return 'image';
  if (['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(ext)) return 'audio';
  if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) return 'video';
  if (['.pdf'].includes(ext)) return 'pdf';
  if (['.txt', '.md', '.json', '.csv', '.log', '.html', '.htm', '.js', '.ts', '.py', '.css', '.xml', '.yml', '.yaml'].includes(ext)) return 'text';
  return 'file';
}

function allFiles() {
  return [...listDirFiles(inboxDir(), 'inbox'), ...listDirFiles(outboxDir(), 'outbox')];
}

function findFile(id) {
  const want = String(id || '');
  if (!want) return null;
  for (const direction of ['inbox', 'outbox']) {
    const dir = direction === 'inbox' ? inboxDir() : outboxDir();
    let names = [];
    try { names = fs.readdirSync(dir); } catch (_) { names = []; }
    for (const name of names) {
      const rel = `${direction}/${name}`;
      if (fileId(rel) !== want) continue;
      const abs = path.join(dir, name);
      try { if (!fs.statSync(abs).isFile()) continue; } catch (_) { continue; }
      return { id: want, name, direction, abs, rel };
    }
  }
  return null;
}

function saveInbox(name, buffer) {
  const dest = uniquePath(inboxDir(), name);
  fs.writeFileSync(dest, buffer);
  const st = fs.statSync(dest);
  const base = path.basename(dest);
  return { id: fileId(`inbox/${base}`), name: base, direction: 'inbox', size: st.size, modified: st.mtime.toISOString(), kind: kindOf(base) };
}

function addOutboxFiles(paths) {
  const added = [];
  for (const p of Array.isArray(paths) ? paths : []) {
    try {
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > MAX_UPLOAD) continue;
      const dest = uniquePath(outboxDir(), path.basename(p));
      fs.copyFileSync(p, dest);
      const base = path.basename(dest);
      added.push({ id: fileId(`outbox/${base}`), name: base, direction: 'outbox', size: st.size, modified: new Date().toISOString(), kind: kindOf(base) });
    } catch (_) { /* ignore */ }
  }
  if (added.length) {
    pushLog(null, 'POST', '/api/v1/outbox', 200, `${added.length} fájl az outboxba: ${added.map((f) => f.name).join(', ')}`);
    emitChange(true);
  }
  return added;
}

function removeFile(id) {
  const f = findFile(id);
  if (!f) return false;
  try { fs.unlinkSync(f.abs); } catch (_) { return false; }
  pushLog(null, 'DELETE', '/api/v1/files', 200, `Törölve: ${f.name}`);
  emitChange(true);
  return true;
}

/* ------------------------------ kéréskezelés ----------------------------- */
function jsonRes(status, obj, note) {
  const r = { status, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: Buffer.from(JSON.stringify(obj), 'utf8') };
  if (note) r.note = note;
  return r;
}

function errRes(status, error, extra, note) { return jsonRes(status, { ok: false, error, ...(extra || {}) }, note); }

function parseJsonBody(body) {
  if (!body || !body.length) return {};
  try {
    const j = JSON.parse(body.toString('utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch (_) { return null; }
}

function publicMessage(m) {
  const out = { id: m.id || '', role: m.role || 'assistant', createdAt: m.createdAt || null, content: typeof m.content === 'string' ? m.content : '' };
  if (m.sender && typeof m.sender === 'object') out.sender = { type: m.sender.type || 'agent', id: m.sender.id || '', name: m.sender.name || '', emoji: m.sender.emoji || '' };
  if (Array.isArray(m.attachments) && m.attachments.length) out.attachments = m.attachments.slice(0, 10).map((a) => ({ name: a.name || '', size: a.size || 0, kind: a.kind || 'file' }));
  if (Array.isArray(m.files) && m.files.length) out.files = m.files.slice(0, 10).map((f) => ({ name: f.name || '', kind: f.kind || 'file', size: f.size || 0 }));
  if (Array.isArray(m.cards) && m.cards.length) out.cards = m.cards.slice(0, 8).map((c) => ({ type: c.type || 'card', title: c.title || '', summary: c.summary || '' }));
  if (m.plan && typeof m.plan === 'object') out.plan = { id: m.plan.id || '', title: m.plan.title || '', status: m.plan.status || '', steps: (Array.isArray(m.plan.steps) ? m.plan.steps : []).slice(0, 30).map((s) => ({ title: s.title || s.text || '', status: s.status || '' })) };
  if (m.error) out.error = String(m.error).slice(0, 300);
  if (m.shared && typeof m.shared === 'object') out.shared = { source: m.shared.source || '' };
  return out;
}

function convMeta(c) {
  const msgs = Array.isArray(c.messages) ? c.messages : [];
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  return {
    id: c.id, ownerType: c.ownerType, ownerId: c.ownerId, title: c.title || 'Új beszélgetés', createdAt: c.createdAt || null, updatedAt: c.updatedAt || null,
    messageCount: msgs.length, preview: last && typeof last.content === 'string' ? last.content.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
    running: !!S.ctx.isConversationRunning(c.id)
  };
}

function autoTitle(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'Megosztott tartalom';
  return t.length > 48 ? `${t.slice(0, 48).trim()}…` : t;
}

function isInside(abs, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(abs));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/* ------------------------------- végpontok ------------------------------- */
async function handle(req) {
  const method = String(req.method || 'GET').toUpperCase();
  let full = String(req.path || '/');
  const query = { ...(req.query || {}) };
  // Ha a lekérdezés az útvonalba van ágyazva (pl. az átjárón át érkező kérésnél), itt bontjuk szét.
  const qi = full.indexOf('?');
  if (qi >= 0) {
    for (const [k, v] of new URLSearchParams(full.slice(qi + 1)).entries()) if (!(k in query)) query[k] = v;
    full = full.slice(0, qi);
  }
  const headers = req.headers || {};
  const body = req.body || Buffer.alloc(0);
  let device = req.device || null;
  if (!device) {
    const auth = String(headers.authorization || headers.Authorization || '');
    const token = /^Bearer\s+(.+)$/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : String(headers['x-treeai-token'] || '');
    if (token) device = deviceFromToken(token);
  }
  const route = full.replace(/^\/api\/v1/, '') || '/';
  const c = { method, route, query, headers, body, device, req };
  let res;
  try {
    res = await routeIt(c);
  } catch (err) {
    res = errRes(500, `Belső hiba: ${(err && err.message) || err}`);
  }
  if (device) touchDevice(device);
  if (route !== '/ping' && route !== '/me' && (method !== 'GET' || res.status >= 400)) {
    pushLog(device, method, full, res.status, res.note || (res.status >= 400 ? (JSON.parse(res.body.toString('utf8') || '{}').error || '') : ''));
  }
  return res;
}

async function routeIt(c) {
  const { method, route, query, body, device } = c;
  let m;

  if (method === 'GET' && route === '/ping') {
    return jsonRes(200, { ok: true, app: 'TreeAI', version: S.ctx.version, name: deviceName(), time: new Date().toISOString(), pairing: !!(S.pairing && Date.now() < S.pairing.expiresAt), relay: relayPublic().state, mac: S.ctx.mac || '', ctl: true });
  }
  if (method === 'POST' && route === '/pair') return hPair(c);

  /* innentől párosított eszköz kell */
  if (!device) return errRes(401, 'Párosítás szükséges. Olvasd be a laptopon látható QR-kódot, vagy írd be a kódot.', { code: 'unauthorized' });

  if (method === 'GET' && route === '/me') {
    if (query.mac) { const m = normMac(query.mac); if (m && m !== device.mac) { device.mac = m; saveDevices(); emitChange(true); } }
    return jsonRes(200, { ok: true, device: publicDevice(device), host: { name: deviceName(), version: S.ctx.version, platform: S.ctx.platform, urls: urls(), relay: relayPublic().state, files: filesRoot(), mac: S.ctx.mac || '' }, features: { chat: true, share: true, files: true, agents: true, notes: true, actions: true, relay: true, ctl: true } });
  }
  if (method === 'GET' && route === '/targets') {
    let targets = [];
    try { targets = S.ctx.targets() || []; } catch (_) { targets = []; }
    return jsonRes(200, { ok: true, targets });
  }
  if (method === 'GET' && route === '/conversations') {
    const ownerType = query.ownerType === 'group' ? 'group' : 'agent';
    const ownerId = String(query.ownerId || '');
    if (!ownerId) return errRes(400, 'Hiányzik az ownerId.');
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 40));
    const list = S.ctx.store.listConversations(ownerType, ownerId).slice(0, limit).map(convMeta);
    return jsonRes(200, { ok: true, ownerType, ownerId, conversations: list });
  }
  if (method === 'POST' && route === '/conversations') {
    const d = parseJsonBody(body);
    if (!d) return errRes(400, 'Hibás JSON.');
    const ownerType = d.ownerType === 'group' ? 'group' : 'agent';
    const ownerId = String(d.ownerId || '');
    if (ownerType === 'agent' && !S.ctx.store.getAgent(ownerId)) return errRes(404, 'Az ügynök nem található.');
    if (ownerType === 'group' && !S.ctx.store.getGroup(ownerId)) return errRes(404, 'A csoport nem található.');
    const conv = S.ctx.store.createConversation({ ownerType, ownerId, title: String(d.title || '').trim().slice(0, 80) || 'Új beszélgetés' });
    try { S.ctx.emit('conversations:changed', { action: 'created', conversationId: conv.id }); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true, conversation: convMeta(conv) }, `Új beszélgetés: ${conv.title}`);
  }
  if ((m = route.match(/^\/conversations\/([A-Za-z0-9_\-]+)$/))) {
    const id = m[1];
    const conv = S.ctx.store.getConversation(id);
    if (!conv) return errRes(404, 'A beszélgetés nem található.');
    if (method === 'GET') {
      const msgs = Array.isArray(conv.messages) ? conv.messages : [];
      const after = Math.min(msgs.length, Math.max(0, Number(query.after) || 0));
      const limit = Math.min(200, Math.max(1, Number(query.limit) || 100));
      const slice = msgs.slice(after, after + limit).map(publicMessage);
      return jsonRes(200, { ok: true, conversation: convMeta(conv), total: msgs.length, after, next: after + slice.length, running: !!S.ctx.isConversationRunning(id), messages: slice });
    }
    if (method === 'DELETE') {
      const ok = S.ctx.store.deleteConversation(id);
      try { S.ctx.emit('conversations:changed', { action: 'deleted', conversationId: id }); } catch (_) { /* ignore */ }
      return ok ? jsonRes(200, { ok: true, deleted: id }, `Beszélgetés törölve: ${conv.title}`) : errRes(404, 'A beszélgetés nem törölhető.');
    }
  }
  if (method === 'POST' && route === '/chat') return hChat(c);
  if (method === 'POST' && route === '/stop') {
    const d = parseJsonBody(body) || {};
    const id = String(d.conversationId || '');
    if (!id) return errRes(400, 'Hiányzik a conversationId.');
    const stopped = !!S.ctx.stopConversation(id);
    return jsonRes(200, { ok: true, stopped }, stopped ? 'Válasz megszakítva.' : 'Nem futott válasz.');
  }
  if (method === 'POST' && route === '/share') return hShare(c);

  if (method === 'POST' && route === '/upload') {
    if (!body.length) return errRes(400, 'Üres fájl.');
    let name = String(query.name || '');
    if (!name && c.headers['x-treeai-name']) { try { name = Buffer.from(String(c.headers['x-treeai-name']), 'base64url').toString('utf8'); } catch (_) { name = ''; } }
    const file = saveInbox(name || `feltoltes-${Date.now()}.bin`, body);
    S.stats.uploads++;
    return jsonRes(200, { ok: true, file }, `Feltöltve: ${file.name} (${file.size} B)`);
  }
  if (method === 'GET' && route === '/files') {
    const dir = String(query.direction || '');
    const files = dir === 'inbox' || dir === 'outbox' ? listDirFiles(dir === 'inbox' ? inboxDir() : outboxDir(), dir) : allFiles();
    return jsonRes(200, { ok: true, files, root: filesRoot() });
  }
  if ((m = route.match(/^\/files\/([A-Za-z0-9_\-]+)$/))) {
    const f = findFile(m[1]);
    if (!f) return errRes(404, 'A fájl nem található.');
    if (method === 'GET') {
      let buf = null;
      try { buf = fs.readFileSync(f.abs); } catch (_) { return errRes(404, 'A fájl nem olvasható.'); }
      S.stats.downloads++;
      return { status: 200, headers: { 'Content-Type': MIME[path.extname(f.name).toLowerCase()] || 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-TreeAI-File-Id': f.id }, body: buf, note: `Letöltve: ${f.name} (${buf.length} B)` };
    }
    if (method === 'DELETE') return removeFile(f.id) ? jsonRes(200, { ok: true }) : errRes(500, 'A fájl nem törölhető.');
  }
  if ((m = route.match(/^\/agents\/([A-Za-z0-9_\-]+)\/files$/)) && method === 'GET') {
    const agentId = m[1];
    if (!S.ctx.store.getAgent(agentId)) return errRes(404, 'Az ügynök nem található.');
    let files = [];
    try { files = S.ctx.listFiles(agentId) || []; } catch (_) { files = []; }
    return jsonRes(200, { ok: true, agentId, files });
  }
  if ((m = route.match(/^\/agents\/([A-Za-z0-9_\-]+)\/file$/)) && method === 'GET') {
    const agentId = m[1];
    if (!S.ctx.store.getAgent(agentId)) return errRes(404, 'Az ügynök nem található.');
    let found = null;
    try { found = S.ctx.readAgentFile(agentId, String(query.path || '')); } catch (_) { found = null; }
    if (!found || !found.abs) return errRes(404, 'A fájl nem található az ügynök munkaterületén.');
    let buf = null;
    try { buf = fs.readFileSync(found.abs); } catch (_) { return errRes(404, 'A fájl nem olvasható.'); }
    S.stats.downloads++;
    const nm = found.name || path.basename(found.abs);
    return { status: 200, headers: { 'Content-Type': MIME[path.extname(nm).toLowerCase()] || 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nm)}` }, body: buf, note: `Ügynökfájl: ${nm}` };
  }
  if (route === '/notes' && method === 'GET') {
    const st = S.ctx.store.getNotesState();
    return jsonRes(200, { ok: true, notes: st.notes || [], folders: st.folders || [] });
  }
  if (route === '/notes' && method === 'POST') {
    const d = parseJsonBody(body);
    if (!d) return errRes(400, 'Hibás JSON.');
    const patch = {};
    if (typeof d.title === 'string') patch.title = d.title.slice(0, 200);
    if (typeof d.body === 'string') patch.body = d.body.slice(0, 400000);
    if (typeof d.folderId === 'string' || d.folderId === null) patch.folderId = d.folderId || null;
    if (d.id) {
      const note = S.ctx.store.updateNote(String(d.id), patch);
      if (!note) return errRes(404, 'A jegyzet nem található.');
      try { S.ctx.emit('notes:changed', { action: 'remote-updated', noteId: note.id, silent: true }); } catch (_) { /* ignore */ }
      return jsonRes(200, { ok: true, note }, `Jegyzet mentve: ${note.title || 'Cím nélkül'}`);
    }
    if (typeof d.body !== 'string' && typeof d.title !== 'string') return errRes(400, 'Adj meg címet vagy szöveget.');
    const note = S.ctx.store.createNote({ title: patch.title || autoTitle(patch.body || ''), body: patch.body || '', folderId: patch.folderId || null });
    try { S.ctx.emit('notes:changed', { action: 'remote-created', noteId: note.id }); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true, note }, `Új jegyzet: ${note.title || 'Cím nélkül'}`);
  }
  if ((m = route.match(/^\/notes\/([A-Za-z0-9_\-]+)$/)) && method === 'DELETE') {
    const ok = S.ctx.store.deleteNote(m[1]);
    if (!ok) return errRes(404, 'A jegyzet nem található.');
    try { S.ctx.emit('notes:changed', { action: 'remote-deleted', noteId: m[1], silent: true }); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true, deleted: m[1] }, 'Jegyzet törölve.');
  }
  if (route === '/action' && method === 'POST') return hAction(c);
  if (route === '/relay' && method === 'GET') {
    return jsonRes(200, { ok: true, relay: relayPublic(), devices: S.devices.filter((d) => d.relay !== false).length });
  }
  /* 0.3.5 – a laptop vezérlése a telefonról (a telefon kéri, a laptopon a felhasználó hagyja jóvá). */
  if (route === '/ctl/request' && method === 'POST') return hCtlRequest(c);
  if (route === '/ctl/status' && method === 'GET') return hCtlStatus(c);
  if (route === '/ctl/cmd' && method === 'POST') return hCtlCmd(c);
  if (route === '/ctl/frame' && method === 'GET') return hCtlFrame(c);
  if (route === '/ctl/stop' && method === 'POST') return hCtlStop(c);
  return errRes(404, 'Ismeretlen végpont.', { code: 'not_found' });
}

async function hPair(c) {
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  const code = String(d.code || '').trim();
  const name = String(d.name || 'Telefon').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || 'Telefon';
  const platform = String(d.platform || 'unknown').replace(/[^a-zA-Z0-9 ._\-]/g, '').slice(0, 24) || 'unknown';
  if (!/^\d{6}$/.test(code)) return errRes(400, 'A kód 6 számjegy.');
  if (!S.pairing || Date.now() > S.pairing.expiresAt) return errRes(410, 'A párosítási kód lejárt. Kérj újat a laptopon.', { code: 'expired' });
  const sess = S.pairing;
  if (!safeEqual(code, sess.code)) {
    sess.attempts = (sess.attempts || 0) + 1;
    const left = MAX_PAIR_ATTEMPTS - sess.attempts;
    if (left <= 0) { S.pairing = null; emitChange(true); return errRes(429, 'Túl sok hibás próbálkozás – új kód készült a laptopon.', { code: 'locked' }); }
    emitChange(true);
    return errRes(403, `Hibás párosítási kód. Még ${left} próbálkozás.`, { code: 'bad-code', attemptsLeft: left });
  }
  if (d.secret && !safeEqual(String(d.secret), sess.secret)) return errRes(403, 'A QR-kód titka nem egyezik. Olvasd be újra a friss kódot.', { code: 'bad-secret' });
  const token = crypto.randomBytes(32).toString('base64url');
  const pairMac = normMac(d.mac);
  let dev = S.devices.find((x) => x.name === name && x.platform === platform);
  if (dev) {
    dev.tokenHash = hashToken(token);
    dev.secret = sess.secret;
    dev.lastSeenAt = new Date().toISOString();
    dev.relay = true;
    if (pairMac) dev.mac = pairMac;
  } else {
    dev = { id: `dev_${crypto.randomBytes(8).toString('hex')}`, name, platform, tokenHash: hashToken(token), secret: sess.secret, createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), relay: true, mac: pairMac || '' };
    S.devices.push(dev);
  }
  saveDevices();
  S.pairing = null;
  S.stats.pairs++;
  const r = jsonRes(200, { ok: true, deviceId: dev.id, deviceName: dev.name, token, secret: dev.secret, host: { name: deviceName(), version: S.ctx.version, urls: urls(), mac: S.ctx.mac || '' }, relay: relayPublic(), targets: (() => { try { return S.ctx.targets() || []; } catch (_) { return []; } })() }, `Új eszköz párosítva: ${dev.name}`);
  emitChange(true);
  return r;
}

async function hChat(c) {
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  let conv = null;
  if (d.conversationId) {
    conv = S.ctx.store.getConversation(String(d.conversationId));
    if (!conv) return errRes(404, 'A beszélgetés nem található.');
  } else {
    const ownerType = d.ownerType === 'group' ? 'group' : 'agent';
    const ownerId = String(d.ownerId || '');
    if (ownerType === 'agent' && !S.ctx.store.getAgent(ownerId)) return errRes(404, 'Az ügynök nem található.');
    if (ownerType === 'group' && !S.ctx.store.getGroup(ownerId)) return errRes(404, 'A csoport nem található.');
    const text = String(d.text || '').trim();
    if (!text && !(Array.isArray(d.attachments) && d.attachments.length)) return errRes(400, 'Üres üzenet.');
    conv = S.ctx.store.createConversation({ ownerType, ownerId, title: String(d.title || '').trim().slice(0, 80) || autoTitle(text) });
    try { S.ctx.emit('conversations:changed', { action: 'created', conversationId: conv.id }); } catch (_) { /* ignore */ }
  }
  const wsAgentId = conv.ownerType === 'group' ? groupWsAgent(conv.ownerId) : conv.ownerId;
  const attachments = [];
  const list = Array.isArray(d.attachments) ? d.attachments.slice(0, 10) : [];
  for (const a of list) {
    if (!a || typeof a !== 'object') continue;
    let buf = null;
    let name = String(a.name || '').slice(0, 160);
    if (a.fileId) {
      const f = findFile(String(a.fileId));
      if (!f) return errRes(404, `A melléklet nem található: ${name || a.fileId}`);
      try { buf = fs.readFileSync(f.abs); } catch (_) { buf = null; }
      if (!name) name = f.name;
    } else if (typeof a.contentBase64 === 'string' && a.contentBase64) {
      buf = Buffer.from(a.contentBase64, 'base64');
    }
    if (!buf || !buf.length) continue;
    if (buf.length > MAX_ATTACHMENT) return errRes(413, `A melléklet túl nagy (legfeljebb ${Math.round(MAX_ATTACHMENT / 1048576)} MB): ${name || 'névtelen'}`);
    if (!S.ctx.importFile) return errRes(500, 'A fájlmentés nem érhető el.');
    let meta = null;
    try { meta = S.ctx.importFile(wsAgentId, name || 'melleklet', buf); } catch (err) { return errRes(500, `A melléklet mentése nem sikerült: ${(err && err.message) || err}`); }
    if (!meta) return errRes(500, 'A melléklet mentése nem sikerült.');
    attachments.push({ name: meta.name, path: meta.path, size: meta.size, kind: meta.kind });
  }
  const text = String(d.text || '').slice(0, MAX_TEXT);
  if (!text.trim() && !attachments.length) return errRes(400, 'Üres üzenet.');
  let res = null;
  try { res = await S.ctx.deliver(conv, { text, attachments }); } catch (err) { return errRes(500, `Hiba az üzenet küldésekor: ${(err && err.message) || err}`); }
  if (!res || !res.ok) return errRes(409, (res && res.error) || 'Az üzenetet most nem sikerült elküldeni.', { code: 'busy' });
  S.stats.chats++;
  const fresh = S.ctx.store.getConversation(conv.id);
  return jsonRes(200, { ok: true, conversationId: conv.id, runId: res.runId || null, messageId: res.messageId || (res.message && res.message.id) || null, total: fresh && Array.isArray(fresh.messages) ? fresh.messages.length : 0 }, `Üzenet → ${conv.title || 'beszélgetés'}${attachments.length ? ` (+${attachments.length} melléklet)` : ''}`);
}

function groupWsAgent(groupId) {
  try {
    const g = S.ctx.store.getGroup(groupId);
    const members = (g && (g.members || g.agentIds)) || [];
    const first = Array.isArray(members) ? members.map((x) => (typeof x === 'string' ? x : x && x.id)).find(Boolean) : null;
    return first || 'bit';
  } catch (_) { return 'bit'; }
}

async function hShare(c) {
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  const targets = Array.isArray(d.targets) ? d.targets.slice(0, 12).map((t) => ({ type: t && t.type === 'group' ? 'group' : 'agent', id: String((t && t.id) || ''), conversationId: (t && t.conversationId) || null })).filter((t) => t.id) : [];
  if (!targets.length) return errRes(400, 'Válassz legalább egy címzettet (Bit vagy Byte).');
  const files = [];
  const temps = [];
  for (const f of Array.isArray(d.files) ? d.files.slice(0, 10) : []) {
    if (!f || typeof f !== 'object') continue;
    const name = safeFileName(f.name || 'megosztott-fajl');
    if (f.fileId) {
      const ff = findFile(String(f.fileId));
      if (ff) files.push({ name, path: ff.abs });
      else return errRes(404, `A fájl nem található: ${name}`);
    } else if (typeof f.contentBase64 === 'string' && f.contentBase64) {
      const buf = Buffer.from(f.contentBase64, 'base64');
      if (buf.length > 50 * 1024 * 1024) return errRes(413, `A fájl túl nagy (legfeljebb 50 MB): ${name}`);
      const dest = uniquePath(tmpDir(), name);
      fs.writeFileSync(dest, buf);
      temps.push(dest);
      files.push({ name, path: dest });
    } else if (typeof f.text === 'string') {
      files.push({ name: /\.[a-z0-9]{1,6}$/i.test(name) ? name : `${name}.md`, content: f.text });
    }
  }
  let res = null;
  try { res = await S.ctx.shareSend({ targets, text: String(d.text || '').slice(0, MAX_TEXT), url: d.url ? String(d.url).slice(0, 2000) : '', files, source: 'remote' }); } catch (err) { res = { ok: false, error: (err && err.message) || String(err) }; }
  for (const t of temps) { try { fs.unlinkSync(t); } catch (_) { /* ignore */ } }
  if (!res || !res.ok) return errRes(400, (res && res.error) || 'A megosztás nem sikerült.', { results: (res && res.results) || [] });
  S.stats.shares++;
  const names = (res.results || []).filter((r) => r.ok).map((r) => r.targetName || r.targetId).join(', ');
  return jsonRes(200, { ok: true, results: res.results }, `Megosztva: ${names || 'címzett'}${files.length ? ` (+${files.length} fájl)` : ''}`);
}

async function hAction(c) {
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  const type = String(d.type || '');
  if (type === 'notify') {
    const title = String(d.title || 'TreeAI').slice(0, 80);
    const text = String(d.body || d.text || '').slice(0, 400);
    try { S.ctx.notify({ title, body: text, silent: false }); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true }, `Értesítés: ${title}`);
  }
  if (type === 'open_url') {
    const url = String(d.url || '');
    if (!/^https?:\/\//i.test(url)) return errRes(400, 'Csak http(s) cím nyitható meg.');
    try { await S.ctx.openExternal(url); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true }, `Megnyitva: ${url.slice(0, 80)}`);
  }
  if (type === 'open_path') {
    const raw = String(d.path || '').trim();
    if (!raw) return errRes(400, 'Hiányzik az útvonal.');
    const abs = path.resolve(raw);
    const roots = [S.ctx.dataDir, filesRoot(), ...(S.ctx.workspaces() || [])].filter(Boolean).map((x) => path.resolve(x));
    if (!roots.some((root) => isInside(abs, root) || path.resolve(root) === abs)) return errRes(403, 'Ez az útvonal nem engedélyezett (csak a TreeAI mappái nyithatók meg).');
    if (!fs.existsSync(abs)) return errRes(404, 'Az útvonal nem létezik.');
    try { await S.ctx.openPath(abs); } catch (_) { /* ignore */ }
    return jsonRes(200, { ok: true }, `Megnyitva: ${path.basename(abs)}`);
  }
  return errRes(400, 'Ismeretlen művelet (notify, open_url, open_path).');
}

/* ------------- 0.3.5: a laptop vezérlése a telefonról (HTTP /ctl/*) ------------- */
const CTL_PENDING_TTL_MS = 2 * 60 * 1000;   // ennyi ideig vár a laptopon a jóváhagyásra
const CTL_IDLE_MS = 30 * 60 * 1000;         // ennyi tétlenség után a munkamenet lejár
const CTL_MAX_PUSH = 6 * 1024 * 1024;       // egy feltöltött fájl legfeljebb ~4,5 MB (az átjárón is átfér)
const CTL_MAX_PULL = 12 * 1024 * 1024;      // egy letöltött fájl legfeljebb ~9 MB

function publicCtl(s) {
  return { rid: s.rid, sid: s.sid || '', deviceId: s.deviceId, deviceName: s.deviceName || '', from: s.from || '', want: s.want || 'screen', state: s.state, createdAt: s.createdAt, grantedAt: s.grantedAt || 0, lastAt: s.lastAt || 0, error: s.error || '' };
}

function ctlExpire() {
  const now = Date.now();
  for (const s of [...S.ctl.pending.values()]) {
    if (now - s.createdAt > CTL_PENDING_TTL_MS) {
      s.state = 'denied';
      s.error = 'A kérés lejárt (a laptopon nem hagytad jóvá 2 percen belül).';
      S.ctl.pending.delete(s.rid);
    }
  }
  for (const s of [...S.ctl.sessions.values()]) {
    if (now - (s.lastAt || s.grantedAt || 0) > CTL_IDLE_MS) {
      S.ctl.sessions.delete(s.sid);
      try { S.ctx.emit('remote:ctl', { ok: true, type: 'ended', sid: s.sid, deviceId: s.deviceId, deviceName: s.deviceName, reason: 'idle' }); } catch (_) { /* ignore */ }
    }
  }
}

function ctlDownloadsDir() { return ensureDir(path.join(S.ctx.downloadsDir || path.join(os.homedir(), 'Downloads'), 'TreeAI')); }

function ctlPullRoots() {
  return [ctlDownloadsDir(), filesRoot(), path.join(S.ctx.dataDir || '', 'remote-files'), ...(S.ctx.workspaces() || [])].filter(Boolean).map((x) => path.resolve(x));
}

async function hCtlRequest(c) {
  ctlExpire();
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  const from = String(d.from || (c.device && c.device.name) || 'Telefon').slice(0, 60);
  const rid = `q${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
  const sess = { rid, sid: '', deviceId: c.device.id, deviceName: c.device.name || from, from, want: 'screen', state: 'pending', createdAt: Date.now(), grantedAt: 0, lastAt: Date.now(), error: '' };
  S.ctl.pending.set(rid, sess);
  try { S.ctx.emit('remote:ctl-request', { rid, deviceId: sess.deviceId, deviceName: sess.deviceName, want: 'screen', from, createdAt: sess.createdAt }); } catch (_) { /* ignore */ }
  try { S.ctx.notify({ title: 'TreeAI – vezérlési kérés', body: `${from} vezérelni szeretné a laptopot. Nyisd meg a Távoli elérést az engedélyezéshez.`, silent: false }); } catch (_) { /* ignore */ }
  emitChange(true);
  return jsonRes(200, { ok: true, rid, state: 'pending' }, `Vezérlési kérés: ${from}`);
}

function hCtlStatus(c) {
  ctlExpire();
  const rid = String(c.query.rid || '');
  const s = S.ctl.pending.get(rid) || [...S.ctl.sessions.values()].find((x) => x.rid === rid);
  if (!s) {
    const gone = (S.ctl.denied || {})[rid];
    return jsonRes(200, { ok: true, rid, state: gone ? 'denied' : 'unknown', ...(gone ? { error: gone } : {}) });
  }
  return jsonRes(200, { ok: true, rid, state: s.state, ...(s.sid ? { sid: s.sid } : {}), ...(s.error ? { error: s.error } : {}) });
}

function ctlSession(c, sid) {
  ctlExpire();
  const s = S.ctl.sessions.get(String(sid || ''));
  if (!s) throw Object.assign(new Error('A vezérlés nincs engedélyezve, vagy lejárt. Kérj új engedélyt a laptopon.'), { http: 403 });
  if (s.deviceId !== c.device.id) throw Object.assign(new Error('Ez a munkamenet másik eszközhöz tartozik.'), { http: 403 });
  s.lastAt = Date.now();
  return s;
}

async function runPcCmd(cmd) {
  const t = String(cmd.t || '');
  if (t === 'frame') {
    if (!S.ctx.captureScreen) throw new Error('A képernyőfelvétel ezen a gépen nem érhető el.');
    const f = await S.ctx.captureScreen({ quality: Number(cmd.q) || 55, maxWidth: Number(cmd.max) || 1280 });
    return { w: f.w, h: f.h, sw: f.screenW, sh: f.screenH };
  }
  if (t === 'stop') return { stopped: true };
  const pc = S.ctx.pc;
  if (!pc) throw new Error('A laptop vezérlése ezen a gépen nem érhető el (pcinput modul hiányzik).');
  if (t === 'tap') return pc.click(Number(cmd.x), Number(cmd.y), { button: 'left' });
  if (t === 'move') return pc.move(Number(cmd.x), Number(cmd.y));
  if (t === 'right') return pc.click(Number(cmd.x), Number(cmd.y), { button: 'right' });
  if (t === 'scroll') return pc.scroll(Number(cmd.x) || 0, Number(cmd.y) || 0, Number(cmd.dy) || 0, Number(cmd.dx) || 0);
  if (t === 'type') return pc.type(String(cmd.text || ''));
  if (t === 'key') return pc.key(String(cmd.key || 'enter'));
  if (t === 'apps') return { apps: await pc.listApps() };
  if (t === 'app') return pc.openApp(String(cmd.name || ''));
  if (t === 'push') {
    const buf = Buffer.from(String(cmd.data || ''), 'base64');
    if (!buf.length) throw new Error('Üres fájl.');
    if (buf.length > CTL_MAX_PUSH) throw new Error('A fájl túl nagy (legfeljebb kb. 4,5 MB küldhető a vezérlésen át).');
    const dest = uniquePath(ctlDownloadsDir(), cmd.name || 'fajl');
    fs.writeFileSync(dest, buf);
    S.stats.uploads++;
    return { savedAs: path.basename(dest), path: dest, size: buf.length };
  }
  if (t === 'pull') {
    const raw = String(cmd.path || '').trim();
    if (!raw) throw new Error('Hiányzik az útvonal.');
    const abs = path.resolve(raw);
    const roots = ctlPullRoots();
    if (!roots.some((root) => abs === root || isInside(abs, root))) throw new Error('Ez az útvonal nem engedélyezett (csak a TreeAI mappái és a Letöltések/TreeAI olvasható).');
    let st;
    try { st = fs.statSync(abs); } catch (_) { throw new Error('A fájl nem található.'); }
    if (!st.isFile()) throw new Error('Csak fájl tölthető le.');
    if (st.size > CTL_MAX_PULL) throw new Error('A fájl túl nagy a vezérlésen át való letöltéshez (legfeljebb kb. 9 MB).');
    const buf = fs.readFileSync(abs);
    S.stats.downloads++;
    return { name: path.basename(abs), data: buf.toString('base64'), size: buf.length };
  }
  throw new Error(`Ismeretlen vezérlő parancs: ${t || '(üres)'}`);
}

async function hCtlCmd(c) {
  const d = parseJsonBody(c.body);
  if (!d) return errRes(400, 'Hibás JSON.');
  let s;
  try { s = ctlSession(c, d.sid); } catch (err) { return errRes(err.http || 403, err.message); }
  const cmd = d.cmd && typeof d.cmd === 'object' ? d.cmd : {};
  try {
    const result = await runPcCmd(cmd);
    if (String(cmd.t) === 'stop') ctlStopSession(s, 'telefonról leállítva');
    return jsonRes(200, { ok: true, result: result === undefined ? null : result });
  } catch (err) {
    return errRes(400, (err && err.message) || String(err));
  }
}

async function hCtlFrame(c) {
  let s;
  try { s = ctlSession(c, c.query.sid); } catch (err) { return errRes(err.http || 403, err.message); }
  if (!S.ctx.captureScreen) return errRes(500, 'A képernyőfelvétel ezen a gépen nem érhető el.');
  try {
    const f = await S.ctx.captureScreen({ quality: Math.min(90, Math.max(20, Number(c.query.q) || 55)), maxWidth: Math.min(2560, Math.max(320, Number(c.query.max) || 1280)) });
    return { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Screen-W': String(f.screenW), 'X-Screen-H': String(f.screenH), 'X-Image-W': String(f.w), 'X-Image-H': String(f.h) }, body: f.jpeg };
  } catch (err) {
    return errRes(500, (err && err.message) || 'A képernyőfelvétel nem sikerült.');
  }
}

function ctlStopSession(s, reason) {
  if (!s) return;
  S.ctl.sessions.delete(s.sid);
  try { S.ctx.emit('remote:ctl', { ok: true, type: 'ended', sid: s.sid, deviceId: s.deviceId, deviceName: s.deviceName, reason: reason || '' }); } catch (_) { /* ignore */ }
  emitChange(true);
}

function hCtlStop(c) {
  const d = parseJsonBody(c.body) || {};
  const s = S.ctl.sessions.get(String(d.sid || ''));
  if (!s) return jsonRes(200, { ok: true, stopped: false }, 'A vezérlés már nem aktív.');
  ctlStopSession(s, 'telefonról leállítva');
  return jsonRes(200, { ok: true, stopped: true }, 'Vezérlés leállítva');
}

/** A laptopon a felhasználó jóváhagyja vagy elutasítja a beérkező vezérlési kérést. */
function respondCtl(rid, allow) {
  ctlExpire();
  const s = S.ctl.pending.get(String(rid || ''));
  if (!s) return { ok: false, error: 'A kérés lejárt vagy már elbírálva.' };
  S.ctl.pending.delete(s.rid);
  if (!allow) {
    s.state = 'denied';
    s.error = 'A laptopon elutasítva.';
    S.ctl.denied = S.ctl.denied || {};
    S.ctl.denied[s.rid] = s.error;
    if (Object.keys(S.ctl.denied).length > 40) { const k = Object.keys(S.ctl.denied)[0]; delete S.ctl.denied[k]; }
    emitChange(true);
    return { ok: true, state: 'denied' };
  }
  s.sid = `c${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
  s.state = 'granted';
  s.grantedAt = Date.now();
  s.lastAt = Date.now();
  S.ctl.sessions.set(s.sid, s);
  try { S.ctx.emit('remote:ctl', { ok: true, type: 'incoming-granted', sid: s.sid, deviceId: s.deviceId, deviceName: s.deviceName }); } catch (_) { /* ignore */ }
  emitChange(true);
  return { ok: true, state: 'granted', sid: s.sid };
}

function ctlView() {
  ctlExpire();
  return { pending: [...S.ctl.pending.values()].map(publicCtl), sessions: [...S.ctl.sessions.values()].map(publicCtl) };
}

/** A laptopon a felhasználó leállítja a telefonról érkező vezérlést (a telefon a következő paranccsal 403-at kap). */
function ctlStopBySid(sid) {
  ctlExpire();
  const s = S.ctl.sessions.get(String(sid || ''));
  if (!s) return { ok: false, error: 'A vezérlés már nem aktív.' };
  ctlStopSession(s, 'a laptopon leállítva');
  return { ok: true, stopped: true };
}

/* ------------------------------ HTTP szerver ----------------------------- */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(Object.assign(new Error('Túl nagy kérés.'), { tooLarge: true }));
        try { req.destroy(); } catch (_) { /* ignore */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) resolve(Buffer.concat(chunks)); });
    req.on('error', (err) => { if (!done) reject(err); });
  });
}

function sendResult(res, r) {
  const headers = { 'Cache-Control': 'no-store', ...(r.headers || {}) };
  let body = r.body;
  if (body == null) body = Buffer.alloc(0);
  if (!Buffer.isBuffer(body)) body = Buffer.from(String(body), 'utf8');
  headers['Content-Length'] = String(body.length);
  try { res.writeHead(r.status || 200, headers); res.end(body); } catch (_) { /* ignore */ }
}

async function onRequest(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const method = String(req.method || 'GET').toUpperCase();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-TreeAI-Token, X-TreeAI-Name');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const limit = url.pathname === `${API}/upload` ? MAX_UPLOAD : MAX_JSON;
  let body = Buffer.alloc(0);
  try {
    body = await readBody(req, limit);
  } catch (err) {
    const status = err && err.tooLarge ? 413 : 400;
    sendResult(res, errRes(status, err && err.tooLarge ? 'Túl nagy kérés.' : 'A kérés nem olvasható.'));
    return;
  }
  const query = {};
  for (const [k, v] of url.searchParams.entries()) query[k] = v;
  S.stats.requests++;
  const r = await handle({ method, path: url.pathname, query, headers: req.headers, body });
  sendResult(res, r);
}

function start() {
  return new Promise((resolve) => {
    if (S.running && S.server) return resolve(status());
    const st = settings();
    let port = Number(st.port) || 47800;
    let attempts = 0;
    const tryListen = (p) => {
      const srv = http.createServer((req, res) => {
        onRequest(req, res).catch(() => {
          try { res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ ok: false, error: 'Belső hiba.' })); } catch (_) { /* ignore */ }
        });
      });
      srv.on('error', (err) => {
        try { srv.close(); } catch (_) { /* ignore */ }
        if (err && err.code === 'EADDRINUSE' && attempts < 5) { attempts++; tryListen(p + 1); return; }
        S.lastError = (err && err.message) || 'A szerver nem indult el.';
        S.running = false;
        S.server = null;
        emitChange(true);
        resolve(status());
      });
      srv.listen(p, '0.0.0.0', () => {
        S.server = srv;
        S.running = true;
        S.port = srv.address().port;
        S.startedAt = new Date().toISOString();
        S.lastError = null;
        emitChange(true);
        resolve(status());
      });
    };
    tryListen(port);
  });
}

function stopServer() {
  return new Promise((resolve) => {
    const srv = S.server;
    S.server = null;
    S.running = false;
    S.port = 0;
    if (!srv) return resolve();
    try { srv.close(() => resolve()); } catch (_) { resolve(); }
    setTimeout(resolve, 500);
  });
}

/* ------------------------------ átjáró hurok ----------------------------- */
function relayState(deviceId) {
  if (!S.relayState.has(deviceId)) S.relayState.set(deviceId, { seqRef: null, nextAt: 0, busy: false, fails: 0, lastTrafficAt: 0, lastCleanup: 0, lastPollAt: null, lastError: null });
  return S.relayState.get(deviceId);
}

async function checkRelay(force = false) {
  if (!S.client) return relayPublic();
  const r = S.relay;
  if (!force && r.checkedAt && Date.now() - r.checkedAt < 60000) return relayPublic();
  const res = await S.client.probe();
  r.checkedAt = Date.now();
  r.available = !!res.ok;
  r.reason = res.ok ? null : (res.reason || 'error');
  r.lastError = res.ok ? '' : (res.message || '');
  emitChange(true);
  return relayPublic();
}

function startRelayLoop() {
  if (S.relay.timer) return;
  S.relay.timer = setInterval(() => { relayTick().catch(() => {}); }, 500);
  if (S.relay.timer.unref) S.relay.timer.unref();
}

function stopRelayLoop() {
  if (S.relay.timer) { clearInterval(S.relay.timer); S.relay.timer = null; }
}

async function relayTick() {
  if (S.relay.ticking || !S.ctx || !S.client) return;
  const st = settings();
  if (!S.running || !st.relay) return;
  if (!S.devices.some((d) => d.relay !== false)) return;
  S.relay.ticking = true;
  try {
    if (!S.relay.checkedAt || Date.now() - S.relay.checkedAt > 5 * 60 * 1000) { try { await checkRelay(true); } catch (_) { /* ignore */ } }
    if (S.relay.available === false) return;
    const now = Date.now();
    for (const dev of S.devices) {
      if (dev.relay === false) continue;
      const rs = relayState(dev.id);
      if (rs.busy || rs.nextAt > now) continue;
      rs.busy = true;
      try {
        await pollDevice(dev, rs);
        rs.fails = 0;
        rs.lastError = null;
      } catch (err) {
        rs.fails = (rs.fails || 0) + 1;
        rs.lastError = (err && err.message) || String(err);
        S.relay.lastError = rs.lastError;
        if (err && err.relayReason && err.relayReason !== 'too_large') {
          S.relay.available = false;
          S.relay.reason = err.relayReason;
          S.relay.checkedAt = Date.now();
          emitChange(true);
        }
      } finally {
        rs.busy = false;
        rs.lastPollAt = Date.now();
        S.relay.lastPollAt = rs.lastPollAt;
        S.relay.polls++;
        const active = Date.now() - (rs.lastTrafficAt || 0) < RELAY_ACTIVE_WINDOW_MS;
        const base = active ? RELAY_ACTIVE_POLL_MS : RELAY_IDLE_POLL_MS;
        rs.nextAt = Date.now() + (rs.fails ? Math.min(30000, base * Math.pow(2, Math.min(4, rs.fails))) : base);
      }
    }
  } finally {
    S.relay.ticking = false;
  }
}

async function deleteDocs(room, dir, ids) {
  for (const id of ids || []) {
    try { await S.client.remove(room, dir, id); } catch (_) { /* ignore */ }
  }
}

async function pollDevice(dev, rs) {
  const room = relay.roomOf(dev.secret);
  const docs = await S.client.list(room, 'p', { orderBy: 'seq', pageSize: 20 });
  const now = Date.now();
  if (docs.length) {
    const { envelopes, incomplete } = relay.collectEnvelopes(docs, dev.secret);
    for (const inc of incomplete) {
      // Félkész boríték: ha nagyon régi, takarítjuk, különben a következő körre várunk.
      if (now - Number(inc.at || now) > 10 * 60 * 1000) await deleteDocs(room, 'p', inc.docs);
    }
    for (const env of envelopes) {
      if (env.error) {
        await deleteDocs(room, 'p', env.docs);
        pushLog(dev, '?', '/relay', 400, env.error);
        continue;
      }
      const reqObj = env.obj || {};
      let res;
      try {
        res = await handle({ method: reqObj.m || 'GET', path: reqObj.p || '/', query: reqObj.q || {}, headers: reqObj.h || {}, body: Buffer.from(String(reqObj.b || ''), 'base64'), device: dev });
      } catch (err) {
        res = errRes(500, `Belső hiba: ${(err && err.message) || err}`);
      }
      let outBody = Buffer.isBuffer(res.body) ? res.body : Buffer.from(String(res.body || ''), 'utf8');
      let out = { s: res.status || 200, h: res.headers || {}, b: outBody.toString('base64') };
      if (outBody.length > relay.MAX_ENVELOPE_BYTES) {
        const msg = Buffer.from(JSON.stringify({ ok: false, error: `A válasz túl nagy az átjárón át (${Math.round(outBody.length / 1048576)} MB, legfeljebb 4 MB). Használd a helyi hálózatot, vagy töltsd le a fájlt a fájllistából.` }), 'utf8');
        out = { s: 413, h: { 'Content-Type': 'application/json; charset=utf-8' }, b: msg.toString('base64') };
      }
      if (!rs.seqRef) rs.seqRef = { value: now * 1000 };
      try {
        await relay.writeEnvelope(S.client, room, dev.secret, 'l', rs.seqRef, out);
      } catch (err) {
        pushLog(dev, 'POST', '/relay', 502, `A válasz nem ment ki az átjárón: ${(err && err.message) || err}`);
        continue; // a kérés a Firestore-ban marad, a következő kör újrapróbálja
      }
      await deleteDocs(room, 'p', env.docs);
      rs.lastTrafficAt = Date.now();
      S.stats.relayRequests++;
    }
    if (envelopes.length) emitChange(true);
  }
  // 0.3.5: a laptop → telefon vezérlés (kérés/kocka/parancs) az átjárón.
  try { await phoneCtl.pollDevice(dev, rs); } catch (_) { /* a vezérlés hibája ne állítsa meg a relay kört */ }
  if (now - (rs.lastCleanup || 0) > 60000) {
    rs.lastCleanup = now;
    await cleanupRoom(dev, room, rs);
  }
}

async function cleanupRoom(dev, room, rs) {
  const now = Date.now();
  try {
    const replies = await S.client.list(room, 'l', { orderBy: 'at', pageSize: 50 });
    const old = replies.filter((d) => Number(d.at || 0) < now - RELAY_REPLY_TTL_MS).map((d) => d._id);
    if (old.length) await deleteDocs(room, 'l', old);
  } catch (_) { /* ignore */ }
  try {
    const reqs = await S.client.list(room, 'p', { orderBy: 'at', pageSize: 50 });
    const old = reqs.filter((d) => Number(d.at || 0) < now - RELAY_REQUEST_TTL_MS).map((d) => d._id);
    if (old.length) await deleteDocs(room, 'p', old);
  } catch (_) { /* ignore */ }
}

/* -------------------------------- állapot -------------------------------- */
function status() {
  const st = settings();
  return {
    ok: true,
    enabled: !!st.enabled,
    running: S.running,
    port: S.port || st.port,
    configuredPort: st.port,
    urls: S.running ? urls() : [],
    addresses: addresses(),
    name: deviceName(),
    version: S.ctx ? S.ctx.version : '',
    platform: S.ctx ? S.ctx.platform : process.platform,
    startedAt: S.startedAt,
    lastError: S.lastError,
    uploadDir: filesRoot(),
    relaySetting: !!st.relay,
    devices: S.devices.map(publicDevice),
    pairing: st.enabled ? pairingView() : { code: '', expiresAt: 0, ttlMs: 0, qr: '', urls: [], attempts: 0 },
    relay: relayPublic(),
    log: S.log.slice(-40).reverse(),
    files: { inbox: listDirFiles(inboxDir(), 'inbox').slice(0, 60), outbox: listDirFiles(outboxDir(), 'outbox').slice(0, 60) },
    ctl: ctlView(),
    phone: phoneCtl.status(),
    mac: S.ctx ? S.ctx.mac || '' : '',
    stats: { ...S.stats }
  };
}

async function applySettings() {
  if (!S.ctx) return status();
  const st = settings();
  if (st.enabled) {
    if (!S.running) await start();
    else if (S.port !== st.port && S.port !== 0) {
      // A port megváltozott: újraindítás.
      await stopServer();
      await start();
    }
    startRelayLoop();
    if (st.relay && S.relay.available === null) { checkRelay(true).catch(() => {}); }
  } else {
    await stopServer();
    stopRelayLoop();
  }
  emitChange(true);
  return status();
}

async function shutdown() {
  stopRelayLoop();
  await stopServer();
  if (S.emitTimer) { clearTimeout(S.emitTimer); S.emitTimer = null; }
}

module.exports = {
  API, CODE_TTL_MS, MAX_PAIR_ATTEMPTS,
  init, settings, applySettings, shutdown, start, stopServer, status, handle, startRelayLoop, stopRelayLoop, relayTick,
  newCode, pairingView, qrPayload, urls, addresses, revoke, revokeAll, devices: () => S.devices.map(publicDevice),
  checkRelay, relayPublic, filesRoot, allFiles, findFile, saveInbox, addOutboxFiles, removeFile, clearLog, pushLog, emitChange,
  respondCtl, ctlStopSession, ctlStopBySid, ctlView, phoneCtl, runPcCmd,
  _state: S
};
