'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, webContents, nativeImage, Notification, globalShortcut, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const config = require('./config');
const store = require('./store');
const vault = require('./vault');
const llm = require('./llm');
const { createRunner } = require('./agent-runner');
const { isInside } = require('./tools');
const secretFlow = require('./secret-flow');
const mcp = require('./mcp');
const scheduler = require('./scheduler');
const imagegen = require('./imagegen');
const providers = require('./providers');
const kb = require('./kb');
const web = require('./web');
const translate = require('./translate');
const webdav = require('./webdav');
const docparse = require('./docparse');
const account = require('./account');
const channels = require('./channels');
const mcpCatalog = require('./mcp-catalog');
const connectors = require('./connectors');
const platform = require('./platform');
const ocr = require('./ocr');
const speech = require('./speech');
const stats = require('./stats');
const place = require('./place');
const updater = require('./updater');
const fk = require('./fileknowledge');
const editor = require('./editor');
const fileopen = require('./fileopen');
const preview = require('./preview');
const projects = require('./projects');
const pages = require('./pages');
const studios = require('./studios');
const pdfstudio = require('./pdfstudio');
const pdfbatch = require('./pdfbatch');
const convert = require('./convert');
const games = require('./games');
const treed = require('./treed');
const apps = require('./apps');
const ios = require('./ios');
const studioExport = require('./studio-export');
const studioAi = require('./studio-ai');
const docsSync = require('./docs-sync');
const pdfSync = require('./pdf-sync');   // 0.6.1: PDF fájlszinkron (darabonként, titkosítva)
const spell = require('./spell');       // 0.6.1: magyar/angol helyesírás és elválasztás (beépített szótár)
const collabDocs = require('./collab-docs');
const slideRemote = require('./slideremote'); // 0.6.1: megosztott dokumentum-szobák (közös szerkesztés, megjegyzések)
const petbrain = require('./petbrain');
const petplatform = require('./petplatform');
const jobs = require('./jobs');
const undo = require('./undo');
const macros = require('./macros');
const watchers = require('./watchers');
const share = require('./share');
const winshare = require('./winshare');
const autostart = require('./autostart');
const background = require('./background');
const planner = require('./planner');
const budget = require('./budget');
const globalsearch = require('./globalsearch');
const branch = require('./branch');
const remote = require('./remote');
const mcpServer = require('./mcp-server');
const mcpClients = require('./mcp-clients');
const extServer = require('./ext-server');
const extPack = require('./ext-pack');
const notesSync = require('./notes-sync');
const chatSync = require('./chat-sync');
const settingsSync = require('./settings-sync');
const browserdata = require('./browserdata');
const browserSync = require('./browser-sync');
const moredata = require('./moredata');
const memory = require('./memory');
const memorySync = require('./memory-sync');
const team = require('./team');
const groupChat = require('./groupchat');
const pcinput = require('./pcinput');
const screencap = require('./screencap');

let mainWindow = null;
let quickWindow = null;
let petWindow = null;
const hookedDownloadSessions = new WeakSet();
let quickShortcutRegistered = false;
let quickState = { agentId: null, conversationId: null };
let quickPending = [];
let quickAttachSeq = 0;
let petDrag = null;
let programmaticMove = false;
let paths = null;
let runner = null;
let lastActiveConversationId = null;
const pendingRpc = new Map();
let rpcSeq = 0;
const approvalQueue = [];
let currentApproval = null;
const avatarCache = new Map();

const ICON_PATH = path.join(__dirname, '..', '..', 'build', 'icon.png');

/* ------------------------------- segédfüggvények ------------------------ */

function sendTo(win, channel, payload) {
  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) win.webContents.send(channel, payload);
  } catch (_) { /* ignore */ }
}

function send(channel, payload) {
  sendTo(mainWindow, channel, payload);
  // A Quick Chat és a TreeAI Bot is megkapja az élő eseményeket (streamelt válasz, üzenetek).
  if (quickWindow && quickWindow !== mainWindow) sendTo(quickWindow, channel, payload);
  if (petWindow && petWindow !== mainWindow) sendTo(petWindow, channel, payload);
}

function avatarData(agent) {
  if (!agent || !agent.avatar) return null;
  const file = path.join(paths.dirs.avatars, path.basename(agent.avatar));
  try {
    const stat = fs.statSync(file);
    const key = `${file}:${stat.mtimeMs}`;
    if (avatarCache.has(key)) return avatarCache.get(key);
    const data = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
    avatarCache.set(key, data);
    return data;
  } catch (_) { return null; }
}

function publicAgent(agent) {
  if (!agent) return null;
  return { ...agent, avatarData: avatarData(agent) };
}

function publicAgents() { return store.listAgents().map(publicAgent); }

function publicSettings() {
  const s = store.getSettings();
  return {
    ...s,
    provider: { ...s.provider, preset: providers.presetOf(s.provider), hasApiKey: vault.hasProviderKey(), hasKeyForPreset: vault.hasProviderKey(providers.presetOf(s.provider)), providerKeys: vault.providerKeyPresets() },
    webSearch: { ...(s.webSearch || { provider: 'builtin', baseUrl: '' }), hasSearchKey: vault.hasSearchKey() },
    webdav: { ...(s.webdav || { baseUrl: '', username: '', dir: 'TreeAI' }), hasPassword: vault.hasWebdavPassword() },
    bot: { enabled: false, x: null, y: null, size:120, defaultAgentId: '', alwaysOnTop: true, ...(s.bot || {}) },
    // Csak a felhasználó saját felülírásai mennek át a felületre; a beépített Firebase konfig,
    // a beépített Google kliens-azonosító és a kliens-titok nem (a titok a főfolyamatban marad).
    account: store.publicAccount(s.account),
    // 0.3.3: a szinkronkód soha nem megy át a felületre – csak az állapot és hogy van-e kód.
    // 0.3.8: chat- és beállítás-szinkron állapota (a szinkronkód továbbra sem megy át a felületre).
    sync: { ...(s.sync || {}), ...notesSync.status(), chat: chatSync.status(), settingsSync: settingsSync.status(), browserSync: browserSync.status(), moreData: moredata.status(), memory: memorySync.status() }
  };
}

function conversationMeta() {
  return store.listAllConversations().map((c) => {
    const last = [...(c.messages || [])].reverse().find((m) => m.role === 'user' || m.role === 'assistant');
    return {
      id: c.id, ownerType: c.ownerType, ownerId: c.ownerId, title: c.title,
      titleAuto: c.titleAuto !== false,
      createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: (c.messages || []).length,
      preview: last ? String(last.content || '').replace(/\s+/g, ' ').slice(0, 90) : '',
      compareAgents: Array.isArray(c.compareAgents) ? c.compareAgents : [],
      // 0.3.1: a beszélgetés saját terv mód kapcsolója (null = a Beállítások szerinti alapérték) és az ág eredete.
      planMode: c.planMode === true ? true : (c.planMode === false ? false : null),
      branchedFrom: c.branchedFrom || null,
      // 0.3.5: a beszélgetés saját AI-modellje (üres = globális/ügynök modell) és a csoportos chat jellege.
      model: c.model || '',
      kind: c.kind || 'local'
    };
  });
}

function safeTeamBoard() { try { return team.board(); } catch (_) { return { tasks: [], stats: {}, members: [], leadId: '' }; } }

function publicState() {
  const browserStates = {};
  for (const a of store.listAgents()) {
    if (a.kind === 'byte') browserStates[a.id] = store.getBrowserState(a.id);
  }
  return {
    settings: publicSettings(),
    agents: publicAgents(),
    groups: store.listGroups(),
    notes: store.getNotesState(),
    collab: store.getCollab(),
    conversations: conversationMeta(),
    browserStates,
    vaultInfo: vault.describe(),
    dataDir: paths.dataDir,
    protection: paths.protection,
    version: app.getVersion(),
    platform: process.platform,
    encryptionAvailable: vault.canEncrypt(),
    mcp: mcp.publicState(),
    schedule: scheduler.publicState(),
    team: safeTeamBoard(),
    kb: { bases: kb.listBases() },
    fk: { files: safeFkList() },
    editor: editorPublicState(),
    snippets: store.listSnippets(),
    account: account.status(),
    channels: channels.publicState(),
    activeRuns: [...runner.activeRuns.entries()].map(([runId, info]) => ({ runId, conversationId: info.conversationId })),
    jobs: jobs.publicState(),
    macros: macros.publicState(),
    watchers: watchers.publicState(),
    undo: undo.publicState(),
    background: background.snapshot(),
    budget: budget.status(),
    remote: remote.status()
  };
}

function enrich(channel, payload) {
  switch (channel) {
    case 'agents:changed': return { agents: publicAgents() };
    case 'groups:changed': return { groups: store.listGroups() };
    case 'notes:changed': return { notes: store.getNotesState(), ...(payload || {}) };
    case 'collab:changed': return { collab: store.getCollab() };
    case 'settings:changed': return { settings: publicSettings(), vaultInfo: vault.describe() };
    case 'kb:changed': return { kb: { bases: kb.listBases() }, ...(payload || {}) };
    case 'fk:changed': return { fk: { files: safeFkList() }, ...(payload || {}) };
    case 'editor:changed': return { editor: editorPublicState(), ...(payload || {}) };
    case 'conversations:changed': return { conversations: conversationMeta(), ...(payload || {}) };
    case 'account:changed': return payload || account.status();
    case 'channels:changed': return payload || channels.publicState();
    case 'jobs:changed': return { ...(payload || {}), jobs: jobs.publicState() };
    case 'macros:changed': return { ...(payload || {}), macros: macros.publicState() };
    case 'watchers:changed': return { ...(payload || {}), watchers: watchers.publicState() };
    case 'undo:changed': return { ...(payload || {}), undo: undo.publicState() };
    case 'background:changed': return { ...(payload || {}), background: background.snapshot() };
    case 'budget:changed': return { ...(payload || {}), budget: budget.status() };
    default: return payload;
  }
}

/*
 * Fájl írása atomikusan: előbb egy ideiglenes névbe, aztán átnevezés. Így az exportfájl soha nem
 * látszik félig késznek (sem a felhasználónak, sem egy másik folyamatnak, ami épp olvassa).
 */
function writeFileAtomic(dest, buf) {
  const tmp = `${dest}.${process.pid}.${Date.now().toString(36)}.part`;
  try {
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    throw err;
  }
  return dest;
}

function emit(channel, payload) {
  const data = enrich(channel, payload);
  send(channel, data);
  // Minden böngésző-műveletről élő kis képet küldünk a lépéskártyához (a chatben és a Quick Chatben is).
  try { watchActivityForThumbs(channel, data); } catch (_) { /* ignore */ }
  // 0.3.1: minden lezárt válasz után ellenőrizzük a havi költségkeretet (80% / 100% jelzés).
  if (channel === 'chat:end') {
    try { setTimeout(() => { try { budget.check(); } catch (_) { /* ignore */ } }, 30); } catch (_) { /* ignore */ }
    // 0.3.5: csoportos chat – az AI válasza felkerül a csoportba (a többi tag is látja).
    try { groupChat.onChatEnd(payload); } catch (_) { /* ignore */ }
  }
  // 0.3.3: bármely jegyzet-változás (felület, ügynök eszköz) után rövid késleltetéssel szinkron,
  // ha a felhőszinkron be van kapcsolva. A szinkron saját változása nem indít újat (busy).
  if (channel === 'notes:changed') {
    try { notesSync.touch(); } catch (_) { /* ignore */ }
  }
  // 0.3.8: beszélgetés- és beállítás-változás után rövid késleltetéssel chat-, illetve beállítás-szinkron.
  if (channel === 'conversations:changed' || channel === 'conversation:reload') {
    try { chatSync.touch(); } catch (_) { /* ignore */ }
  }
  if (channel === 'settings:changed' || channel === 'mcp:changed') {
    try { settingsSync.touch(); } catch (_) { /* ignore */ }
  }
  // 0.4.7: memória-változás (felület, ügynök eszköz, automatikus kinyerés) után memória-szinkron.
  if (channel === 'memory:changed') {
    try { memorySync.touch(); } catch (_) { /* ignore */ }
  }
  // 0.4.7: a havi költségkeret figyelmeztetése a legutóbb használt beszélgetésbe is bekerül.
  if (channel === 'chat:started' && payload && payload.conversationId) {
    try { lastActiveConversationId = payload.conversationId; } catch (_) { /* ignore */ }
  }
  // 0.4.2: TreeDocs / TreeSlides változás után rövid késleltetéssel dokumentum-szinkron.
  if (channel === 'studios:changed') {
    try { docsSync.touch(); } catch (_) { /* ignore */ }
  }
}

/* Rendszerszintű értesítés (ütemezett feladatok, mappa-figyelők, háttérfeladatok, havi keret).
 * 0.3.1: a Beállításokban ki-/bekapcsolható (értesítés és hang). Kattintásra előhozza az appot,
 * és ha a feladat beszélgetése ismert, megnyitja azt (a felület a 'notification:open' eseményre ugrik oda). */
function desktopNotify(payload = {}) {
  try {
    const nset = (store.getSettings().notifications) || {};
    if (nset.enabled === false) return false;
    if (!Notification || !Notification.isSupported()) return false;
    const n = new Notification({ title: payload.title || 'TreeAI', body: payload.body || '', silent: nset.sound === false });
    n.on('click', () => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
          send('notification:open', { jobId: payload.jobId || null, conversationId: payload.conversationId || null, kind: payload.kind || 'job', title: payload.title || '' });
        }
      } catch (_) { /* ignore */ }
    });
    n.show();
    return true;
  } catch (_) { return false; }
}

/* 0.4.7: a havi költségkeret figyelmeztetése (80% / 100%) a chatbe is bekerül, a legutóbb használt
 * beszélgetésbe, hogy a felhasználó ott is lássa – nem csak rendszerértesítésben. */
function chatBudgetWarning(w) {
  if (!w) return;
  try {
    let conv = lastActiveConversationId ? store.getConversation(lastActiveConversationId) : null;
    if (!conv) {
      const all = (store.listAllConversations && store.listAllConversations()) || [];
      conv = all.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
    }
    if (!conv) return;
    const msg = {
      id: store.uid('msg'), role: 'info', createdAt: store.now(),
      content: `${w.level === 'over' ? '⛔' : '⚠️'} ${w.title} – ${w.body}`,
      meta: { budget: true, level: w.level || 'warn' }
    };
    conv.messages.push(msg);
    store.saveConversation(conv);
    emit('message:added', { conversationId: conv.id, message: msg });
  } catch (_) { /* ignore */ }
}
function editorPublicState() { return { docs: editor.list(), defaultDir: editor.defaultDir(), quickDirs: editor.quickDirs(), sep: path.sep }; }
/* 0.4.0: a böngésző-kiterjesztésből érkező megnyitott oldal vagy kijelölt szöveg átadása a felületnek
 * (a TreeBit chatjének beírómezőjébe kerül, hogy a felhasználó azonnal kérdezhessen róla). */
function deliverExtContent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: 'A TreeAI ablaka nem érhető el.' };
  try {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } catch (_) { /* ignore */ }
  send('ext:received', payload);
  return { ok: true };
}
function safeAgentInput(data = {}) {
  const input = {};
  for (const key of ['kind', 'name', 'emoji', 'tagline', 'description', 'systemPrompt', 'accent', 'model', 'temperature', 'capabilities', 'access', 'memory', 'autoApproveCommands']) {
    if (data[key] !== undefined) input[key] = data[key];
  }
  if (input.name !== undefined) input.name = String(input.name).trim().slice(0, 60);
  if (input.model !== undefined) input.model = String(input.model).trim().slice(0, 120);
  if (input.temperature === '' || input.temperature === undefined) input.temperature = null;
  if (input.temperature !== null) {
    const t = Number(input.temperature);
    input.temperature = Number.isFinite(t) ? Math.min(2, Math.max(0, t)) : null;
  }
  return input;
}

function saveAvatar(agentId, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
  if (!m) throw new Error('Érvénytelen profilkép.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 6 * 1024 * 1024) throw new Error('A profilkép túl nagy.');
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) throw new Error('A profilkép nem olvasható.');
  const png = img.resize({ width: 256, height: 256, quality: 'best' }).toPNG();
  const filename = `${agentId}.png`;
  fs.mkdirSync(paths.dirs.avatars, { recursive: true });
  fs.writeFileSync(path.join(paths.dirs.avatars, filename), png);
  avatarCache.clear();
  return filename;
}

/* ---------------------------------- RPC --------------------------------- */

function rpc(method, params) {
  return new Promise((resolve, reject) => {
    if (!mainWindow || mainWindow.isDestroyed()) return reject(new Error('Az alkalmazás ablaka nem elérhető.'));
    const requestId = `rpc_${++rpcSeq}_${Date.now()}`;
    const timer = setTimeout(() => {
      pendingRpc.delete(requestId);
      reject(new Error('A felület nem válaszolt időben a böngészőműveletre.'));
    }, 90000);
    pendingRpc.set(requestId, { resolve, reject, timer });
    send('rpc:request', { requestId, method, params });
  });
}

/* ---------------- Élő böngészőkép a chat lépéskártyáihoz ------------------ */
// Amíg egy böngésző-művelet fut, másodpercenként néhányszor lekérdezzük a webview képét,
// és kicsinyített JPEG-ként elküldjük a felületnek (activity:thumb). A kártyára kattintva a
// felhasználó a Böngésző panelt nyitja meg, a kártyán pedig élőben látszik, mit tesz az ügynök.
const thumbWatchers = new Map(); // toolCallId -> { agentId, timer, busy, wcId, done }
const THUMB_INTERVAL_MS = 800;

async function captureActivityThumb(w, toolCallId) {
  if (w.busy || w.done) return;
  w.busy = true;
  try {
    if (!w.wcId) {
      try {
        const res = await rpc('browser:getTarget', { agentId: w.agentId });
        w.wcId = res && res.wcId ? res.wcId : null;
      } catch (_) { w.wcId = null; }
    }
    if (!w.wcId) return;
    const wc = webContents.fromId(w.wcId);
    if (!wc || wc.isDestroyed()) { w.wcId = null; return; }
    const img = await wc.capturePage();
    if (!img || img.isEmpty()) return;
    const size = img.getSize();
    const width = Math.min(320, Math.max(120, size.width || 320));
    const jpeg = img.resize({ width }).toJPEG(72);
    if (jpeg && jpeg.length) send('activity:thumb', { toolCallId, dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` });
  } catch (_) { /* az élő kép nem kötelező */ } finally { w.busy = false; }
}

function stopThumbWatcher(toolCallId, finalShot = false) {
  const w = thumbWatchers.get(toolCallId);
  if (!w) return;
  if (w.timer) { clearInterval(w.timer); w.timer = null; }
  if (!finalShot) { w.done = true; thumbWatchers.delete(toolCallId); return; }
  if (w.done) return;
  w.finishing = true;
  // Egy utolsó kép a befejezés utáni állapotról (ha épp folyik egy kép, megvárjuk), majd törlés.
  const tryFinal = () => {
    if (w.busy) { setTimeout(tryFinal, 150); return; }
    captureActivityThumb(w, toolCallId).finally(() => { w.done = true; thumbWatchers.delete(toolCallId); });
  };
  setTimeout(tryFinal, 120);
}

function watchActivityForThumbs(channel, payload) {
  if (channel !== 'message:added' && channel !== 'message:updated') return;
  const msg = payload && payload.message;
  if (!msg || msg.role !== 'activity') return;
  const t = msg.tool || {};
  if (t.name !== 'browser' || !t.toolCallId) return;
  const id = t.toolCallId;
  if (t.status === 'running') {
    if (thumbWatchers.has(id)) return;
    const w = { agentId: msg.senderId || t.agentId || null, timer: null, busy: false, wcId: null, done: false };
    thumbWatchers.set(id, w);
    w.timer = setInterval(() => { if (!w.done) captureActivityThumb(w, id); }, THUMB_INTERVAL_MS);
    setTimeout(() => { if (!w.done) captureActivityThumb(w, id); }, 350);
  } else {
    stopThumbWatcher(id, true);
  }
}

function stopAllThumbWatchers() {
  for (const id of [...thumbWatchers.keys()]) stopThumbWatcher(id, false);
}

/* ------------------------------ jóváhagyások ---------------------------- */

/* 0.4.7: „ne kérdezz, csak csináld” mód – az automatikusan jóváhagyható kérések (fájl, parancs, képernyő,
 * megnyitás, delegálás) kérdés nélkül mennek tovább. A fizetés és a bizalmas adatok kivétel: azokat a
 * felhasználó mindig jóváhagyja. */
function isSensitiveApproval(req) {
  if (!req) return false;
  const kind = String(req.kind || req.type || '').toLowerCase();
  if (['payment', 'secret', 'card', 'shop', 'address', 'purchase', 'checkout', 'bank'].includes(kind)) return true;
  const cmd = String(req.command || req.action || req.tool || '').toLowerCase();
  return /(^|[^a-z])(shop|checkout|pay|payment|purchase|secret|card|bank|basket)([^a-z]|$)/.test(cmd);
}
function requestApproval(request) {
  try {
    if (store.getSettings().justDo === true && request && !isSensitiveApproval(request)) {
      return Promise.resolve({ approved: true, justDo: true });
    }
  } catch (_) { /* ignore */ }
  return new Promise((resolve) => {
    const id = `appr_${crypto.randomBytes(6).toString('hex')}`;
    approvalQueue.push({ id, request, resolve });
    processApprovalQueue();
  });
}

function processApprovalQueue() {
  if (currentApproval || !approvalQueue.length) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    const item = approvalQueue.shift();
    item.resolve({ approved: false });
    setImmediate(processApprovalQueue);
    return;
  }
  currentApproval = approvalQueue.shift();
  const req = currentApproval.request;
  const agent = store.getAgent(req.agentId);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  send('approval:request', {
    ...req,
    id: currentApproval.id,
    // 0.4.0: külső MCP-kliens kérése esetén a kártyán a kérő fél neve/ikonja jelenik meg.
    agentName: req.requesterName || agent?.name || 'Ügynök',
    agentEmoji: req.requesterEmoji || agent?.emoji || '🤖',
    agentAvatarData: avatarData(agent)
  });
}

function finishApproval(payload) {
  if (!currentApproval || payload.id !== currentApproval.id) return false;
  const item = currentApproval;
  currentApproval = null;
  send('approval:resolved', { id: item.id, approved: !!payload.approved });
  item.resolve({ approved: !!payload.approved, remember: !!payload.remember, rememberFolder: !!payload.rememberFolder, rememberLocation: !!payload.rememberLocation });
  setImmediate(processApprovalQueue);
  return true;
}

function rejectAllApprovals() {
  if (currentApproval) { currentApproval.resolve({ approved: false }); currentApproval = null; }
  while (approvalQueue.length) approvalQueue.shift().resolve({ approved: false });
}

/* ---------------------------- munkaterület fájlok ----------------------- */

function workspaceOf(agentId) {
  const agent = store.getAgent(agentId);
  if (!agent) throw new Error('Az ügynök nem található.');
  return store.workspaceDir(agentId);
}

function safeRel(agentId, rel) {
  const ws = workspaceOf(agentId);
  const abs = path.resolve(ws, String(rel || ''));
  if (!isInside(abs, ws)) throw new Error('Érvénytelen útvonal.');
  return { ws, abs, rel: path.relative(ws, abs).split(path.sep).join('/') };
}

function sanitizeFilename(name) {
  return String(name || 'fajl').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'fajl';
}

function uniqueDest(dir, name) {
  const safe = sanitizeFilename(name);
  const ext = path.extname(safe);
  const base = path.basename(safe, ext);
  let candidate = safe;
  let i = 1;
  while (fs.existsSync(path.join(dir, candidate))) candidate = `${base}-${i++}${ext}`;
  return path.join(dir, candidate);
}

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.py', '.csv', '.log', '.xml', '.yml', '.yaml', '.ini', '.cfg', '.toml', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.gitignore', '.env']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);

function kindForName(name) {
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'other';
}

function fileMeta(abs, rel) {
  const stat = fs.statSync(abs);
  return {
    path: rel,
    name: path.basename(abs),
    size: stat.size,
    modified: stat.mtime.toISOString(),
    kind: kindForName(abs),
    ext: path.extname(abs).toLowerCase()
  };
}

function listWorkspaceFiles(agentId) {
  const ws = workspaceOf(agentId);
  const entries = [];
  const walk = (dir, depth) => {
    if (entries.length >= 600) return;
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    list.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of list) {
      if (entries.length >= 600) return;
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(ws, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        entries.push({ path: rel, name: entry.name, kind: 'dir', size: null, modified: null, ext: '' });
        if (depth < 5) walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const meta = fileMeta(full, rel);
          entries.push(meta);
        } catch (_) { /* ignore */ }
      }
    }
  };
  walk(ws, 0);
  return entries;
}

function importBufferToUploads(agentId, name, data) {
  const ws = workspaceOf(agentId);
  const uploads = path.join(ws, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const dest = uniqueDest(uploads, name);
  const buf = Buffer.from(data);
  if (buf.length > 80 * 1024 * 1024) throw new Error('A fájl túl nagy (max 80 MB).');
  fs.writeFileSync(dest, buf);
  const rel = path.relative(ws, dest).split(path.sep).join('/');
  return fileMeta(dest, rel);
}

function copyFileToUploads(agentId, src, name) {
  const ws = workspaceOf(agentId);
  const uploads = path.join(ws, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  const dest = uniqueDest(uploads, name || path.basename(src));
  fs.copyFileSync(src, dest);
  const rel = path.relative(ws, dest).split(path.sep).join('/');
  return fileMeta(dest, rel);
}

/* ---------------------------- Fájltudás (közös) ------------------------- */

function safeFkList() {
  try { return fk.list(); } catch (_) { return []; }
}

/*
 * Beszélgetés- és üzenetkeresés a bal oldali keresőhöz. A találatok az aktuális
 * fül szerint szűrve jönnek: TreeBit fülön csak TreeBit beszélgetések, TreeByte
 * fülön csak TreeByte beszélgetések és csapatok.
 */
function searchConversations({ query, kind, limit = 40 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const mode = kind === 'bit' ? 'bit' : 'byte';
  const max = Math.min(80, Math.max(1, Number(limit) || 40));
  if (!q) return { ok: true, kind: mode, hits: [] };
  const agentsById = new Map(store.listAgents().map((a) => [a.id, a]));
  const hits = [];
  for (const conv of store.listAllConversations()) {
    let ownerName = '';
    let convKind = '';
    if (conv.ownerType === 'group') {
      const g = store.getGroup(conv.ownerId);
      if (!g) continue;
      ownerName = g.name;
      convKind = 'byte';
    } else {
      const a = agentsById.get(conv.ownerId);
      if (!a) continue;
      ownerName = a.name;
      convKind = a.kind === 'bit' ? 'bit' : 'byte';
    }
    if (convKind !== mode) continue;
    const title = String(conv.title || '');
    const msgs = Array.isArray(conv.messages) ? conv.messages : [];
    let best = null;
    if (title.toLowerCase().includes(q)) {
      best = { where: 'title', snippet: title, at: conv.updatedAt };
    } else {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
        const text = String(m.content || '');
        const idx = text.toLowerCase().indexOf(q);
        if (idx >= 0) {
          best = {
            where: m.role === 'user' ? 'user' : 'assistant',
            snippet: text.slice(Math.max(0, idx - 50), idx + q.length + 70).replace(/\s+/g, ' ').trim(),
            at: m.createdAt || conv.updatedAt
          };
          break;
        }
      }
    }
    if (!best) continue;
    hits.push({
      conversationId: conv.id, ownerType: conv.ownerType, ownerId: conv.ownerId, ownerName,
      kind: convKind, title: title || 'Új beszélgetés', where: best.where, snippet: best.snippet,
      at: best.at || conv.updatedAt, messageCount: msgs.length
    });
    if (hits.length >= max) break;
  }
  hits.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return { ok: true, kind: mode, hits };
}

/* --------------------------------- ablak -------------------------------- */

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#f5f3ee',
    title: 'TreeAI',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      plugins: true,
      spellcheck: true
    }
  });
  Menu.setApplicationMenu(null);
  mainWindow.once('ready-to-show', () => { mainWindow.show(); });
  mainWindow.on('closed', () => {
    if (quickWindow && !quickWindow.isDestroyed()) quickWindow.destroy();
    rejectAllApprovals();
    for (const p of pendingRpc.values()) { clearTimeout(p.timer); p.reject(new Error('Az ablak bezárult.')); }
    pendingRpc.clear();
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') mainWindow.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') mainWindow.webContents.toggleDevTools();
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

/* ---------------------------------- IPC --------------------------------- */

/* --------------------------- TreeAI Bot (kisállat) ---------------------- */
/*
 * Élő viselkedés: a döntéseket a petbrain.js állapotgépe hozza (tiszta logika),
 * a rendszerfüggő részeket (kurzor, tétlenség, tálca, képernyőn lévő szövegek
 * és ikonok) a petplatform.js adja. Ez a blokk 30 Hz-en lépteti az állapotgépet,
 * mozgatja az ablakot (repülés ívben, zuhanás, célpont követése) és elküldi a
 * pózt a rajznak (pet:anim esemény). A „Close TreeAI Pet” menüpontnál a madár
 * egy kalitkába repül (cage.html), majd a kisállat eltűnik.
 */
const PET_TICK_MS = 33;
let petRun = null;      // { brain, timer, flight, fall, targets, targetsAt, targetsBusy, cursor, cursorMovedAt, animAt, caging }
let cageWindow = null;
let petCage = null;     // { active: true } a kalitka animáció idejére

function botSettings() { return publicSettings().bot; }
function petClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function petSleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function petDefaultPosition(size) {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - size - 28, y: wa.y + wa.height - size - 6 };
}
function createPetWindow() {
  if (petWindow && !petWindow.isDestroyed()) return petWindow;
  const bot = botSettings();
  const size = bot.size;
  const pos = (bot.x !== null && bot.y !== null) ? { x: bot.x, y: bot.y } : petDefaultPosition(size);
  petWindow = new BrowserWindow({
    ...platform.petWindowOptions({ size, x: pos.x, y: pos.y, icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined }),
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false
    }
  });
  try { petWindow.setAlwaysOnTop(true, platform.alwaysOnTopLevel()); } catch (_) { /* ignore */ }
  if (platform.useAllWorkspaces()) { try { petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false }); } catch (_) { /* ignore */ } }
  petWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'));
  petWindow.once('ready-to-show', () => { try { if (store.getSettings().bot?.enabled) petWindow.showInactive(); } catch (_) { /* ignore */ } });
  petWindow.on('closed', () => { petWindow = null; stopPetRun(); });
  return petWindow;
}
/* A beállítások alapján megjeleníti, elrejti, áthelyezi és átméretezi a kisállatot. */
function applyBotSettings() {
  const bot = botSettings();
  if (!bot.enabled) {
    stopPetRun();
    if (petWindow && !petWindow.isDestroyed()) { try { petWindow.destroy(); } catch (_) { /* ignore */ } }
    petWindow = null;
    return;
  }
  const w = createPetWindow();
  const b = w.getBounds();
  const pos = (bot.x !== null && bot.y !== null) ? { x: bot.x, y: bot.y } : { x: b.x, y: b.y };
  programmaticMove = true;
  try { w.setBounds({ x: Math.round(pos.x), y: Math.round(pos.y), width: bot.size, height: bot.size }); } catch (_) { /* ignore */ }
  programmaticMove = false;
  try { w.setAlwaysOnTop(!!bot.alwaysOnTop, platform.alwaysOnTopLevel()); } catch (_) { /* ignore */ }
  try { if (w.webContents && !w.webContents.isDestroyed()) w.showInactive(); } catch (_) { /* ignore */ }
  if (petRun && petRun.brain) {
    const wasCaging = !!petRun.caging;
    petRun.caging = false;
    petRun.flight = null; petRun.fall = null;
    const info = petDisplayInfo(w);
    petRun.brain.configure({ config: petBrainConfig(), size: bot.size, workArea: info.workArea, display: info.display });
    // a kalitka után (vagy húzás közben) a madár újra a tálcáról indul
    if (wasCaging || petRun.brain.state === 'drag' || petRun.brain.state === 'taskbar') {
      petRun.brain.enterTaskbar(Date.now(), { x: Math.round(pos.x), y: Math.round(pos.y) });
    }
  }
  startPetRun();
}
/* A kisállat levitele a tálcára: a munkaterület alsó széléhez igazítva „ráül” a tálcára. */
function settlePet() {
  if (!petWindow || petWindow.isDestroyed()) return null;
  const b = petWindow.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const { x, y } = platform.settlePetBounds({ bounds: b, workArea: wa });
  programmaticMove = true;
  try { petWindow.setPosition(x, y); } catch (_) { /* ignore */ }
  programmaticMove = false;
  store.updateSettings({ bot: { x, y } });
  return { x, y };
}
/* ---------------------------- a kisállat motorja ------------------------- */
function petDisplayInfo(win) {
  try {
    const b = win && !win.isDestroyed() ? win.getBounds() : null;
    const disp = b ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay();
    return petplatform.displayInfo(disp);
  } catch (_) { return petplatform.displayInfo(null); }
}
function petBrainConfig() {
  const bot = botSettings();
  const mode = bot.liveMode || 'full';
  const roamAllowed = mode === 'full' && bot.roam !== false && process.env.TREEAI_PET_ROAM !== '0';
  return { live: mode !== 'drag', roam: roamAllowed, bored: mode === 'full' && process.env.TREEAI_PET_BORED !== '0' };
}
function petMoveTo(x, y) {
  const w = petWindow;
  if (!w || w.isDestroyed()) return;
  try { w.setPosition(Math.round(x), Math.round(y)); } catch (_) { /* ignore */ }
}
function petAnim(msg) { sendTo(petWindow, 'pet:anim', msg); }

function ensurePetBrain() {
  const win = petWindow;
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  const info = petDisplayInfo(win);
  if (!petRun) petRun = { brain: null, timer: null, flight: null, fall: null, targets: [], targetsAt: 0, targetsBusy: false, cursor: null, cursorMovedAt: 0, animAt: 0, caging: false, targetKind: '' };
  const cfg = petBrainConfig();
  if (!petRun.brain) {
    petRun.brain = new petbrain.PetBrain({ config: cfg, size: b.width, workArea: info.workArea, display: info.display, x: b.x, y: b.y });
    petRun.brain.enterTaskbar(Date.now(), { x: b.x, y: b.y });
  } else {
    petRun.brain.configure({ config: cfg, size: b.width, workArea: info.workArea, display: info.display });
  }
  return petRun;
}
function startPetRun() {
  const run = ensurePetBrain();
  if (!run || run.timer) return;
  run.timer = setInterval(() => { try { petTick(); } catch (err) { console.error('[pet]', err); } }, PET_TICK_MS);
}
function stopPetRun() {
  if (petRun && petRun.timer) { clearInterval(petRun.timer); petRun.timer = null; }
  if (petRun) { petRun.flight = null; petRun.fall = null; }
}
function petStartFlight(now, cmd) {
  const w = petWindow;
  if (!w || w.isDestroyed()) return;
  const b = w.getBounds();
  const to = { x: Math.round(cmd.x), y: Math.round(cmd.y) };
  const dist = Math.hypot(to.x - b.x, to.y - b.y);
  const dur = cmd.kind === 'hop' ? 430 : Math.round(petClamp(300 + dist * 0.8, 380, 1500));
  petRun.flight = { from: { x: b.x, y: b.y }, to, t0: now, dur, arc: Number(cmd.arc) || 0, kind: cmd.kind, vx: 0, vy: 0, lastX: b.x, lastY: b.y, lastT: now };
}
function petTickFlight(now) {
  const f = petRun && petRun.flight;
  if (!f) return false;
  const t = Math.min(1, Math.max(0, (now - f.t0) / f.dur));
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const x = f.from.x + (f.to.x - f.from.x) * e;
  const y = f.from.y + (f.to.y - f.from.y) * e - Math.sin(Math.PI * t) * f.arc;
  petMoveTo(x, y);
  const dt = Math.max(8, now - f.lastT) / 1000;
  f.vx = (x - f.lastX) / dt; f.vy = (y - f.lastY) / dt; f.lastX = x; f.lastY = y; f.lastT = now;
  if (t >= 1) { petMoveTo(f.to.x, f.to.y); petRun.flight = null; return true; }
  return false;
}
function petStartFall(now, cmd) {
  const w = petWindow;
  if (!w || w.isDestroyed()) return;
  const b = w.getBounds();
  petRun.fall = { x: Math.round(cmd.x), fromY: b.y, lastY: b.y, toY: Math.round(cmd.y), vy: 0, t0: now, onTaskbar: !!cmd.toTaskbar };
}
function petTickFall(now) {
  const f = petRun && petRun.fall;
  if (!f) return false;
  const dt = Math.min(0.05, Math.max(0.008, (now - f.t0) / 1000));
  f.t0 = now;
  f.vy += 2600 * dt;
  let y = f.lastY + f.vy * dt;
  if (y >= f.toY) { y = f.toY; f.lastY = y; petMoveTo(f.x, y); return true; }
  f.lastY = y; petMoveTo(f.x, y); return false;
}
function applyPetCommand(now, cmd) {
  if (!cmd || !petRun) return;
  switch (cmd.type) {
    case 'flyTo': petStartFlight(now, cmd); break;
    case 'fallTo': petStartFall(now, cmd); break;
    case 'followTo': petMoveTo(cmd.x, cmd.y); break;
    case 'pose': petAnim({ pose: cmd.pose }); break;
    case 'bump': petAnim({ pose: 'bump', effect: 'bump' }); break;
    case 'scared': petAnim({ pose: 'scared', effect: 'scared' }); break;
    case 'landed': petAnim({ effect: 'land' }); break;
    default: break;
  }
}
function petSendGaze(now) {
  const run = petRun;
  const w = petWindow;
  if (!run || !run.brain || !w || w.isDestroyed()) return;
  if (now - run.animAt < 50) return;
  run.animAt = now;
  const b = w.getBounds();
  const info = petDisplayInfo(w);
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height * 0.48;
  let gx = 0; let gy = 0;
  if (run.cursor) {
    const span = Math.max(140, Math.min(info.display.width, info.display.height) * 0.3);
    gx = petClamp((run.cursor.x - cx) / span, -1, 1);
    gy = petClamp((run.cursor.y - cy) / span, -1, 1);
  }
  const f = run.flight; const fa = run.fall;
  let pose = run.brain.pose;
  if (run.preview) {
    if (now < run.preview.until) pose = run.preview.pose; else run.preview = null;
  }
  // Az egér a madáron van-e? (a valódi kurzor a madár ablakának területén belül) – ebből lesz az elpirulás.
  const over = !!run.cursor && run.cursor.x >= b.x - 2 && run.cursor.x <= b.x + b.width + 2 && run.cursor.y >= b.y - 2 && run.cursor.y <= b.y + b.height + 2;
  sendTo(petWindow, 'pet:anim', { pose, gaze: { x: gx, y: gy }, vx: f ? f.vx : 0, vy: f ? f.vy : (fa ? fa.vy : 0), over });
}
/* A képernyőn lévő szövegek / ikonok / gombok beolvasása (csak ha kell). */
function petMaybeReadTargets(now, idleSec) {
  const run = petRun;
  if (!run || !run.brain) return;
  const cfg = petBrainConfig();
  if (!cfg.roam) { if (run.targets.length) run.targets = []; return; }
  if (run.targetsBusy) return;
  const st = run.brain.state;
  if (st !== 'taskbar' && st !== 'roam' && st !== 'fly') return;
  const due = st === 'roam' ? 650 : 1200;
  if (now - run.targetsAt < due) return;
  if (idleSec < 20 && st !== 'roam') return;
  const w = petWindow;
  if (!w || w.isDestroyed()) return;
  let disp = null; let dispIndex = 0;
  try {
    disp = screen.getDisplayMatching(w.getBounds());
    dispIndex = Math.max(0, screen.getAllDisplays().findIndex((d) => d.id === disp.id));
  } catch (_) { disp = screen.getPrimaryDisplay(); }
  run.targetsBusy = true;
  petplatform.readTargets({ display: disp, displayIndex: dispIndex }).then((res) => {
    run.targetsAt = Date.now();
    run.targetsBusy = false;
    if (res && res.ok && Array.isArray(res.targets)) { run.targets = res.targets; run.targetKind = res.kind; }
    else run.targets = [];
  }).catch(() => { run.targetsAt = Date.now(); run.targetsBusy = false; });
}
function petTick() {
  const w = petWindow;
  if (!w || w.isDestroyed() || !w.isVisible()) return;
  const run = ensurePetBrain();
  if (!run || run.caging) return;
  const now = Date.now();
  const b = w.getBounds();
  const info = petDisplayInfo(w);
  const cur = petplatform.cursorPoint();
  if (cur) {
    if (!run.cursor || cur.x !== run.cursor.x || cur.y !== run.cursor.y) run.cursorMovedAt = now;
    run.cursor = cur;
  }
  const idleSec = petplatform.idleSeconds();
  petMaybeReadTargets(now, idleSec);
  let cmds = [];
  if (run.flight) {
    if (petTickFlight(now)) cmds = cmds.concat(run.brain.arrived(now));
  } else if (run.fall) {
    const onTaskbar = !!run.fall.onTaskbar;
    if (petTickFall(now)) { run.fall = null; cmds = cmds.concat(run.brain.landed(now, { onTaskbar })); }
  }
  cmds = cmds.concat(run.brain.tick(now, {
    pos: { x: b.x, y: b.y }, workArea: info.workArea, display: info.display,
    cursor: run.cursor, cursorMovedAt: run.cursorMovedAt, idleSec, targets: run.targets
  }));
  for (const c of cmds) applyPetCommand(now, c);
  petSendGaze(now);
}
/* A húzás vége: a tálcán marad, különben visszarepül oda (élő módban). */
function petDragEnded() {
  petDrag = null;
  const now = Date.now();
  if (!petWindow || petWindow.isDestroyed()) return { ok: true };
  const s = settlePet();
  if (!petRun || !petRun.brain || !s) return { ok: true, ...(s || {}) };
  const b = petWindow.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const ledgeY = petplatform.taskbarLedge({ workArea: wa, size: b.height }).y;
  const onTaskbar = Math.abs(s.y - ledgeY) <= 1;
  petRun.flight = null; petRun.fall = null;
  const cmds = petRun.brain.dragEnd(now, { pos: s, onTaskbar });
  for (const c of cmds) applyPetCommand(now, c);
  petSendGaze(now);
  return { ok: true, ...s, onTaskbar };
}
/* ------------------------- Close TreeAI Pet: kalitka --------------------- */
const CAGE_W = 300;
const CAGE_H = 380;
const CAGE_DOOR = { x: 96, y: 232 }; // a kalitka ajtajának közepe a cage.html koordinátáiban
function petSlideWindow(win, fromX, toX, y, ms) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (!win || win.isDestroyed()) { clearInterval(timer); resolve(false); return; }
      const t = Math.min(1, (Date.now() - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      try { win.setPosition(Math.round(fromX + (toX - fromX) * e), Math.round(y)); } catch (_) { /* ignore */ }
      if (t >= 1) { clearInterval(timer); resolve(true); }
    }, 16);
  });
}
function petFlyWindowTo(win, from, to, ms) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const arc = petClamp(dist * 0.16, 26, 110);
    const timer = setInterval(() => {
      if (!win || win.isDestroyed()) { clearInterval(timer); resolve(false); return; }
      const t = Math.min(1, (Date.now() - t0) / ms);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const x = from.x + (to.x - from.x) * e;
      const y = from.y + (to.y - from.y) * e - Math.sin(Math.PI * t) * arc;
      try { win.setPosition(Math.round(x), Math.round(y)); } catch (_) { /* ignore */ }
      if (t >= 1) { clearInterval(timer); resolve(true); }
    }, 16);
  });
}
/* A „Close TreeAI Pet” menüpont: a kalitka beúszik jobbról, kinyílik az ajtaja,
 * a madár berepül, a helyére (a fadarabra) száll, az ajtó bezárul, a madár
 * kifelé integet, majd a kalitka visszacsúszik, és a kisállat eltűnik. */
async function runPetCageClose() {
  if (petCage && petCage.active) return { ok: false, error: 'A kalitka animáció már fut.' };
  const w = petWindow;
  if (!w || w.isDestroyed()) {
    store.updateSettings({ bot: { enabled: false } });
    try { applyBotSettings(); } catch (_) { /* ignore */ }
    emit('settings:changed');
    return { ok: true, caged: false };
  }
  petCage = { active: true };
  const now0 = Date.now();
  if (petRun) {
    petRun.caging = true;
    petRun.flight = null; petRun.fall = null;
    if (petRun.brain) petRun.brain.dragStart(now0);
  }
  try {
    let disp = screen.getPrimaryDisplay();
    try { disp = screen.getDisplayMatching(w.getBounds()); } catch (_) { /* ignore */ }
    const wa = disp.workArea;
    const xIn = Math.round(wa.x + wa.width - CAGE_W - 18);
    const xOut = Math.round(wa.x + wa.width + 26);
    const yC = Math.round(wa.y + Math.max(0, (wa.height - CAGE_H) / 2));
    cageWindow = new BrowserWindow({
      width: CAGE_W, height: CAGE_H, x: xOut, y: yC,
      frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, focusable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, show: false,
      backgroundColor: '#00000000', title: 'TreeAI kalitka', icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
      webPreferences: { preload: path.join(__dirname, '..', 'renderer', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false }
    });
    try { cageWindow.setAlwaysOnTop(true, 'floating'); } catch (_) { /* ignore */ }
    try { cageWindow.setIgnoreMouseEvents(true); } catch (_) { /* ignore */ }
    if (platform.useAllWorkspaces()) { try { cageWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false }); } catch (_) { /* ignore */ } }
    await new Promise((resolve) => {
      cageWindow.once('ready-to-show', resolve);
      cageWindow.loadFile(path.join(__dirname, '..', 'renderer', 'cage.html'));
      setTimeout(resolve, 3000);
    });
    if (!cageWindow || cageWindow.isDestroyed()) throw new Error('A kalitka ablaka nem jött létre.');
    try { cageWindow.showInactive(); } catch (_) { /* ignore */ }
    await petSleep(80);
    await petSlideWindow(cageWindow, xOut, xIn, yC, 480);
    sendTo(cageWindow, 'cage:phase', { phase: 'door-open' });
    await petSleep(420);
    if (w.isDestroyed()) throw new Error('A kisállat ablaka bezárult.');
    const b = w.getBounds();
    const door = { x: Math.round(xIn + CAGE_DOOR.x - b.width / 2), y: Math.round(yC + CAGE_DOOR.y - b.height / 2) };
    petAnim({ pose: 'fly', effect: 'say', text: 'Szia!', ms: 900 });
    await petFlyWindowTo(w, { x: b.x, y: b.y }, door, 820);
    await petSleep(120);
    try { w.hide(); } catch (_) { /* ignore */ }
    sendTo(cageWindow, 'cage:phase', { phase: 'bird-in' });
    await petSleep(700);
    sendTo(cageWindow, 'cage:phase', { phase: 'door-close' });
    await petSleep(420);
    sendTo(cageWindow, 'cage:phase', { phase: 'wave' });
    await petSleep(1500);
    await petSlideWindow(cageWindow, xIn, xOut, yC, 480);
    try { cageWindow.destroy(); } catch (_) { /* ignore */ }
    cageWindow = null;
    store.updateSettings({ bot: { enabled: false } });
    petCage = { active: false };
    try { applyBotSettings(); } catch (_) { /* ignore */ }
    emit('settings:changed');
    return { ok: true, caged: true };
  } catch (err) {
    try { if (cageWindow && !cageWindow.isDestroyed()) cageWindow.destroy(); } catch (_) { /* ignore */ }
    cageWindow = null;
    petCage = { active: false };
    if (petRun) petRun.caging = false;
    store.updateSettings({ bot: { enabled: false } });
    try { applyBotSettings(); } catch (_) { /* ignore */ }
    emit('settings:changed');
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/* ------------------------------ Quick Chat ablak ------------------------ */
function createQuickWindow() {
  if (quickWindow && !quickWindow.isDestroyed()) return quickWindow;
  quickWindow = new BrowserWindow({
    ...platform.quickWindowOptions({ icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined }),
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false
    }
  });
  quickWindow.loadFile(path.join(__dirname, '..', 'renderer', 'petchat.html'));
  quickWindow.on('closed', () => { quickWindow = null; });
  quickWindow.on('moved', () => { if (!programmaticMove) snapQuickToTaskbar(); });
  quickWindow.on('restore', () => { try { if (quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible()) quickWindow.setSkipTaskbar(true); } catch (_) { /* ignore */ } });
  return quickWindow;
}

function positionQuickWindow(w) {
  const b = w.getBounds();
  const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const wa = disp.workArea;
  let x; let y;
  if (petWindow && !petWindow.isDestroyed() && petWindow.isVisible()) {
    const pb = petWindow.getBounds();
    x = pb.x - b.width - 12;
    y = pb.y + pb.height - b.height;
    if (x < wa.x + 8) { x = Math.max(wa.x + 8, pb.x + pb.width - b.width); y = pb.y - b.height - 10; }
  } else {
    x = Math.round(wa.x + (wa.width - b.width) / 2);
    y = Math.round(wa.y + (wa.height - b.height) / 2);
  }
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - b.width - 8));
  y = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - b.height - 8));
  programmaticMove = true;
  try { w.setPosition(Math.round(x), Math.round(y)); } catch (_) { /* ignore */ }
  programmaticMove = false;
}

function showQuickWindow(opts = {}) {
  hideQuickBubble();
  const w = createQuickWindow();
  const reveal = () => {
    if (opts.reposition !== false) positionQuickWindow(w);
    try { if (w.isMinimized()) w.restore(); } catch (_) { /* ignore */ }
    try { w.setSkipTaskbar(true); } catch (_) { /* ignore */ }
    if (!w.isVisible()) w.show();
    w.focus();
  };
  if (w.webContents.isLoading()) w.once('ready-to-show', reveal);
  else reveal();
}

function toggleQuickWindow() {
  const w = createQuickWindow();
  if (w.isVisible() && !w.isMinimized()) { w.hide(); return; }
  showQuickWindow();
}

function snapQuickToTaskbar() {
  const w = quickWindow;
  if (!w || w.isDestroyed() || w.isMinimized()) return;
  const b = w.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  if (platform.taskbarSnap({ bounds: b, workArea: wa }).snap) minimizeQuickToTaskbar();
}

/* A kis ablak a Windows tálcájára húzva összecsuklik: a tálcán marad, onnan visszahozható. */
function minimizeQuickToTaskbar() {
  const w = quickWindow;
  if (!w || w.isDestroyed()) return { ok: false };
  const plan = platform.quickMinimizePlan();
  try { if (plan.showInTaskbar) w.setSkipTaskbar(false); if (plan.minimize) w.minimize(); } catch (_) { /* ignore */ }
  return { ok: true };
}

/* A Quick Chat nagyítása: a főablak normál chatjén nyílik meg ugyanaz a beszélgetés. */
function openConversationInMain(conversationId, agentId) {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  const conv = store.getConversation(conversationId);
  const owner = conv ? (conv.ownerType === 'group' ? null : conv.ownerId) : agentId;
  const open = () => {
    try {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
      mainWindow.webContents.send('quick:open', { conversationId, agentId: owner || agentId || '', text: '' });
    } catch (_) { /* ignore */ }
  };
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', () => setTimeout(open, 300));
  else open();
}

/* Fájlok csatolása a Quick Chathez: a munkaterület uploads mappájába másoljuk őket. */
function attachPathsToAgent(agentId, paths = []) {
  const agent = store.getAgent(agentId) || store.listAgents().find((a) => a.kind === 'bit') || store.listAgents()[0];
  if (!agent) return { ok: false, error: 'Még nincs ügynök.', files: [] };
  const files = [];
  const errors = [];
  for (const p of (Array.isArray(paths) ? paths : []).slice(0, 10)) {
    try {
      if (!p || !fs.existsSync(p)) { errors.push(`Nincs ilyen fájl: ${p}`); continue; }
      const stat = fs.statSync(p);
      if (!stat.isFile()) { errors.push(`${path.basename(p)}: csak fájlt lehet csatolni.`); continue; }
      if (stat.size > 80 * 1024 * 1024) { errors.push(`${path.basename(p)}: túl nagy (max 80 MB).`); continue; }
      const meta = copyFileToUploads(agent.id, p, path.basename(p));
      files.push({ name: meta.name, path: meta.path, size: meta.size, kind: meta.kind });
    } catch (err) { errors.push(`${path.basename(String(p))}: ${err.message || err}`); }
  }
  if (files.length) { try { emit('files:changed', { agentId: agent.id }); } catch (_) { /* ignore */ } }
  return { ok: files.length > 0, files, errors, agentId: agent.id, error: files.length ? null : (errors[0] || 'Nem sikerült fájlt csatolni.') };
}

function defaultQuickAgentId() {
  const s = store.getSettings();
  const preferred = s.bot?.defaultAgentId && store.getAgent(s.bot.defaultAgentId) ? s.bot.defaultAgentId : null;
  if (preferred) return preferred;
  const bit = store.listAgents().find((a) => a.kind === 'bit');
  return (bit || store.listAgents()[0] || {}).id || null;
}

/* ------------------- 0.4.9: Quick Chat összecsukása (lebegő kör) -------------------
 * A „–” gombra a Quick Chat elrejtőzik, és helyette egy kis kör alakú AI logó marad a képernyőn
 * (a tálca fölött, mindig felül). Rákattintva ugyanúgy megnyílik, mint előtte; húzható, és a
 * helyét megjegyzi. A Beállításokban állítható (bekapcsolva, mindig felül, átlátszóság, méret). */
let quickBubbleWindow = null;
let quickBubbleDrag = null;
function quickBubbleSettings() {
  const q = store.getSettings().quickBubble || {};
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) ? null : Math.round(Number(v));
  return {
    enabled: q.enabled !== false,
    x: num(q.x),
    y: num(q.y),
    opacity: Math.min(1, Math.max(0.25, Number(q.opacity) || 0.92)),
    alwaysOnTop: q.alwaysOnTop !== false,
    size: Math.min(96, Math.max(40, Math.round(Number(q.size) || 56)))
  };
}
function createQuickBubbleWindow() {
  if (quickBubbleWindow && !quickBubbleWindow.isDestroyed()) return quickBubbleWindow;
  const q = quickBubbleSettings();
  quickBubbleWindow = new BrowserWindow({
    width: q.size, height: q.size, frame: false, transparent: true, resizable: false, movable: true,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: q.alwaysOnTop,
    hasShadow: false, show: false, icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: { preload: path.join(__dirname, '..', 'renderer', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  try { quickBubbleWindow.setAlwaysOnTop(q.alwaysOnTop, 'floating'); } catch (_) { /* ignore */ }
  quickBubbleWindow.loadFile(path.join(__dirname, '..', 'renderer', 'quickbubble.html'));
  /* Az első megjelenítéskor a quickbubble:state üzenet még a lap betöltése előtt mehetne el,
     ezért betöltés után is elküldjük az átlátszóságot és a méretet. */
  quickBubbleWindow.webContents.on('did-finish-load', () => {
    try { const s = quickBubbleSettings(); quickBubbleWindow.webContents.send('quickbubble:state', { opacity: s.opacity, size: s.size }); } catch (_) { /* ignore */ }
  });
  quickBubbleWindow.on('closed', () => { quickBubbleWindow = null; });
  return quickBubbleWindow;
}
function positionQuickBubble(w) {
  const q = quickBubbleSettings();
  const b = w.getBounds();
  let x = q.x; let y = q.y;
  if (x === null || y === null) {
    const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const wa = disp.workArea;
    x = wa.x + wa.width - b.width - 24; y = wa.y + wa.height - b.height - 24;
  }
  let wa;
  try { wa = screen.getDisplayNearestPoint({ x: Math.round(x + b.width / 2), y: Math.round(y + b.height / 2) }).workArea; } catch (_) { wa = screen.getPrimaryDisplay().workArea; }
  x = Math.max(wa.x, Math.min(Math.round(x), wa.x + wa.width - b.width));
  y = Math.max(wa.y, Math.min(Math.round(y), wa.y + wa.height - b.height));
  programmaticMove = true;
  try { w.setPosition(x, y); } catch (_) { /* ignore */ }
  programmaticMove = false;
}
function showQuickBubble() {
  const q = quickBubbleSettings();
  if (!q.enabled) return null;
  const w = createQuickBubbleWindow();
  try { w.setSize(q.size, q.size); } catch (_) { /* ignore */ }
  try { w.setAlwaysOnTop(q.alwaysOnTop, 'floating'); } catch (_) { /* ignore */ }
  positionQuickBubble(w);
  try { if (!w.isVisible()) w.showInactive(); } catch (_) { /* ignore */ }
  try { w.webContents.send('quickbubble:state', { opacity: q.opacity, size: q.size }); } catch (_) { /* ignore */ }
  return w;
}
function hideQuickBubble() {
  if (quickBubbleWindow && !quickBubbleWindow.isDestroyed()) { try { quickBubbleWindow.hide(); } catch (_) { /* ignore */ } }
}
function collapseQuickToBubble() {
  if (quickWindow && !quickWindow.isDestroyed()) { try { quickWindow.hide(); } catch (_) { /* ignore */ } }
  const q = quickBubbleSettings();
  if (!q.enabled) return { ok: true, bubble: false };
  showQuickBubble();
  return { ok: true, bubble: true };
}
function expandFromBubble() {
  hideQuickBubble();
  showQuickWindow({ reposition: false });
  return { ok: true };
}

function quickInitPayload() {
  const conv = quickState.conversationId ? store.getConversation(quickState.conversationId) : null;
  const agent = (conv && store.getAgent(conv.ownerId)) || store.getAgent(quickState.agentId) || null;
  const pending = quickPending;
  quickPending = [];
  return {
    agents: publicAgents(),
    conversations: conversationMeta(),
    state: { agentId: agent ? agent.id : defaultQuickAgentId(), conversationId: conv ? conv.id : null },
    defaultAgentId: defaultQuickAgentId(),
    attachments: pending,
    attachSeq: quickAttachSeq,
    settings: { userName: store.getSettings().userName || '', theme: store.getSettings().theme || 'light', model: (store.getSettings().provider && store.getSettings().provider.model) || '' }
  };
}

/* A Quick Chatből induló üzenet: beszélgetés létrehozása (ha kell), majd küldés. */
async function quickSend(payload = {}) {
  const agent = store.getAgent(payload.agentId) || store.getAgent(defaultQuickAgentId());
  if (!agent) return { ok: false, error: 'Még nincs ügynök.' };
  const text = String(payload.text || '').trim();
  let conv = payload.conversationId ? store.getConversation(payload.conversationId) : null;
  if (conv && conv.ownerType !== 'agent') conv = null;
  if (conv && conv.ownerId !== agent.id) conv = null;
  if (!conv && !text && !(payload.attachments || []).length) return { ok: false, error: 'Írj be egy kérdést.' };
  if (!conv) {
    conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: (text || 'Melléklet').replace(/\s+/g, ' ').slice(0, 60) });
    emit('conversations:changed', { action: 'created', conversationId: conv.id });
  }
  quickState = { agentId: agent.id, conversationId: conv.id };
  const res = await deliverMessage(conv, { text, attachments: payload.attachments || [] });
  if (!res.ok) return res;
  return { ok: true, conversationId: conv.id, agentId: agent.id, runId: res.runId, message: res.message };
}

/* Egy üzenet kézbesítése egy beszélgetésbe: mellékletek ellenőrzése, mentés, futtatás. */
async function deliverMessage(conv, payload = {}) {
  const text = String(payload.text || '').trim();
  let wsAgentId = conv.ownerId;
  if (conv.ownerType === 'group') {
    const group = store.getGroup(conv.ownerId);
    const lead = group ? (store.getAgent(group.leadId) || store.getAgent(group.memberIds[0])) : null;
    if (!lead) return { ok: false, error: 'A csoportnak nincs érvényes tagja.' };
    wsAgentId = lead.id;
  }
  const ws = workspaceOf(wsAgentId);
  const attachments = [];
  if (Array.isArray(payload.attachments)) {
    for (const att of payload.attachments.slice(0, 10)) {
      if (!att || !att.path) continue;
      const abs = path.isAbsolute(att.path) ? path.normalize(att.path) : path.resolve(ws, att.path);
      if (!isInside(abs, ws) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
      const meta = fileMeta(abs, path.relative(ws, abs).split(path.sep).join('/'));
      attachments.push({ name: att.name || meta.name, path: meta.path, size: meta.size, kind: meta.kind });
    }
  }
  if (!text && !attachments.length) return { ok: false, error: 'Írj valamit, vagy csatolj fájlt.' };
  const userMsg = {
    id: store.uid('msg'), role: 'user', content: text, attachments, createdAt: store.now()
  };
  // 0.7.0: TreeAI Live hívásból érkező üzenet – a chatben „TreeAI Live” jelölést kap.
  const viaLive = payload.via === 'live';
  if (viaLive) userMsg.via = 'live';
  // 0.3.9 – közbeszólás (steering): ha épp fut a válasz ebben a beszélgetésben, az üzenet nem
  // hibával tér vissza, hanem azonnal megjelenik a chatben, és a futó válasz ehhez igazodik
  // (nem válaszol külön a korábbi üzenetre). Több üzenet sorrendben kerül be.
  for (const info of runner.activeRuns.values()) {
    if (info.conversationId !== conv.id) continue;
    conv.messages.push(userMsg);
    store.saveConversation(conv);
    emit('message:added', { conversationId: conv.id, message: userMsg });
    const st = runner.steer(conv.id, userMsg);
    return { ok: true, runId: (st && st.runId) || info.runId, message: userMsg, steered: true };
  }
  conv.messages.push(userMsg);
  store.saveConversation(conv);
  emit('message:added', { conversationId: conv.id, message: userMsg });
  // 0.7.0: hívásban nincs tervkártya (nem áll meg jóváhagyásra), a válasz „TreeAI Live” jelöléssel készül.
  const started = runner.startTurn(conv.id, viaLive ? { plan: false, via: 'live' } : {});
  if (!started.ok) {
    // visszavonjuk a hozzáadott üzenetet, ha mégsem indult el
    const idx = conv.messages.findIndex((m) => m.id === userMsg.id);
    if (idx >= 0) conv.messages.splice(idx, 1);
    store.saveConversation(conv);
    emit('conversation:reload', { conversationId: conv.id });
    return started;
  }
  return { ok: true, runId: started.runId, message: userMsg };
}

/* 0.3.1 – Megosztás: a Windows megosztási felületről (jobb klikk, SendTo) érkező fájlok/linkek várólistája.
 * A felület a megnyitáskor vagy a 'share:incoming' eseményre kéri le őket, és kitöltve nyitja a megosztás ablakot. */
const pendingShare = [];
function queueShareIncoming(items) {
  if (!Array.isArray(items) || !items.length) return;
  for (const it of items) pendingShare.push(it);
  while (pendingShare.length > 20) pendingShare.shift();
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    send('share:incoming', { items: items.slice(0, 20) });
  }
}
/* 0.3.4 – Fájlmegnyitó: ha a TreeAI-t egy fájllal indítják (Windows „Megnyitás ezzel”, fájltársítás,
 * parancssor), a fájl a saját nézetében nyílik meg. A megosztás külön kapcsolóval (`--share`) megy,
 * hogy a jobb klikkes „Megosztás a TreeAI-nak” továbbra is a megosztás ablakot nyissa. */
function filePathsFromArgv(argv, { workingDirectory = '', exePath = process.execPath, appPath = path.resolve(__dirname, '..', '..') } = {}) {
  const out = [];
  const list = Array.isArray(argv) ? argv.slice(1) : [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'string') continue;
    if (raw.startsWith('-') || raw.startsWith('--')) continue;
    let p = raw.trim().replace(/^"|"$/g, '');
    if (!p || p === '.' || p === './') continue;
    if (/^[a-z]+:\/\//i.test(p)) continue;
    let abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(workingDirectory || process.cwd(), p);
    if (exePath && abs === path.resolve(exePath)) continue;
    if (appPath && abs === path.resolve(appPath)) continue;
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) out.push(abs);
    } catch (_) { /* nem fájl */ }
  }
  return out;
}
async function openFileForUser(abs) {
  const res = await fileopen.openPath(abs);
  if (res && res.editor && res.doc) emit('editor:changed', { reason: 'open', docId: res.doc.id, doc: res.doc });
  // 0.4.2: .treedocs / .treeslides – a stúdió importálta, a TreeDocs / TreeSlides panel nyílik meg.
  if (res && res.ok && res.kind === 'studio') {
    send('panel:open', { tab: res.studioKind === 'slides' ? 'slides' : 'docs', id: res.studioId });
    return res;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } catch (_) { /* ignore */ }
    send('opener:open', res);
  }
  return res;
}
function queueOpenFiles(paths) {
  for (const p of paths || []) openFileForUser(p).catch((err) => logMainError('fileopen', err));
}

/* ------------------------------ 0.3.5: csoportos chat és távoli vezérlés ------------------------------ */
/** A gép MAC-címe az első nem-belső IPv4 interfészről (ezt küldi a telefon a laptop ébresztéséhez). */
function primaryMac() {
  try {
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      for (const a of ifs[name] || []) {
        if (a && !a.internal && a.family === 'IPv4' && a.mac && a.mac !== '00:00:00:00:00:00') return String(a.mac).toUpperCase();
      }
    }
  } catch (_) { /* ignore */ }
  return '';
}

/** Wake-on-LAN varázscsomag (6×0xFF + 16×MAC) UDP broadcast a 9-es portra. */
function sendWol(mac) {
  const clean = String(mac || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (clean.length !== 12) return Promise.resolve({ ok: false, error: 'Érvénytelen MAC-cím (pl. AA:BB:CC:DD:EE:FF).' });
  const bytes = Buffer.from(clean, 'hex');
  const packet = Buffer.alloc(102);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) bytes.copy(packet, 6 + i * 6);
  return new Promise((resolve) => {
    let dgram;
    try { dgram = require('dgram'); } catch (err) { resolve({ ok: false, error: 'A hálózati modul nem érhető el.' }); return; }
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let done = false;
    const finish = (r) => { if (done) return; done = true; try { sock.close(); } catch (_) { /* ignore */ } resolve(r); };
    sock.once('error', (err) => finish({ ok: false, error: `Nem sikerült elküldeni az ébresztő csomagot: ${(err && err.message) || err}` }));
    try {
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch (_) { /* ignore */ }
        sock.send(packet, 0, packet.length, 9, '255.255.255.255', (err) => {
          if (err) finish({ ok: false, error: `Nem sikerült elküldeni az ébresztő csomagot: ${(err && err.message) || err}` });
          else finish({ ok: true, mac: clean.match(/../g).join(':') });
        });
      });
    } catch (err) { finish({ ok: false, error: `Nem sikerült elküldeni az ébresztő csomagot: ${(err && err.message) || err}` }); }
    const to = setTimeout(() => finish({ ok: false, error: 'Időtúllépés az ébresztő csomag küldésekor.' }), 4000);
    if (to.unref) to.unref();
  });
}

/** Csoportos chat: üzenet a csoportba, és ha @ai / @bit / @byte / /ai szól, az AI válaszol. */
async function groupPost(payload = {}) {
  const conversationId = String(payload.conversationId || '');
  const conv = store.getConversation(conversationId);
  if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
  if (!groupChat.isGroupConv(conv)) return { ok: false, error: 'Ez nem csoportos beszélgetés.' };
  let res;
  try { res = await groupChat.post(conversationId, payload.text, { name: payload.name }); }
  catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  let runId = null;
  if (res.trigger) {
    const started = runner.startTurn(conversationId, { plan: false });
    if (started && started.ok) runId = started.runId;
    else if (started && started.error) res.triggerNote = started.error;
  }
  return { ok: true, message: res.message, group: res.group, trigger: !!res.trigger, runId, note: res.triggerNote || '' };
}

function registerIpc() {
  ipcMain.handle('app:getState', () => publicState());

  ipcMain.handle('settings:update', (event, payload = {}) => {
    const patch = {};
    if (payload.patch && typeof payload.patch === 'object') {
      for (const key of ['theme', 'autoOpenPanel', 'sidebarWidth', 'panelWidth', 'userName', 'onboardingDone']) {
        if (payload.patch[key] !== undefined) patch[key] = payload.patch[key];
      }
      // 0.3.1: értesítés (be/ki, hang), havi költségkeret, terv mód alapértéke.
      if (payload.patch.notifications && typeof payload.patch.notifications === 'object') {
        const n = payload.patch.notifications; const notifications = {};
        if (n.enabled !== undefined) notifications.enabled = n.enabled !== false;
        if (n.sound !== undefined) notifications.sound = n.sound !== false;
        patch.notifications = notifications;
      }
      if (payload.patch.budget && typeof payload.patch.budget === 'object') {
        const b = payload.patch.budget; const bd = {};
        if (b.monthlyLimitUsd !== undefined) bd.monthlyLimitUsd = b.monthlyLimitUsd;
        patch.budget = bd;
      }
      if (payload.patch.planMode !== undefined) patch.planMode = payload.patch.planMode;
      // 0.4.7: „ne kérdezz, csak csináld” mód és automatikus memória-kinyerés.
      if (payload.patch.justDo !== undefined) patch.justDo = payload.patch.justDo === true;
      if (payload.patch.memoryAuto !== undefined) patch.memoryAuto = payload.patch.memoryAuto !== false;
      if (payload.patch.provider && typeof payload.patch.provider === 'object') {
        const p = payload.patch.provider;
        const provider = {};
        for (const key of ['type', 'baseUrl', 'model', 'temperature', 'vision', 'imageModel', 'imagePreset', 'imageBaseUrl', 'preset', 'topP', 'maxTokens', 'priceIn', 'priceOut']) {
          if (p[key] !== undefined) provider[key] = p[key];
        }
        patch.provider = provider;
      }
      if (payload.patch.bot && typeof payload.patch.bot === 'object') {
        const b = payload.patch.bot;
        const bot = {};
        for (const key of ['enabled', 'x', 'y', 'size', 'defaultAgentId', 'alwaysOnTop', 'liveMode', 'roam']) {
          if (b[key] !== undefined) bot[key] = b[key];
        }
        patch.bot = bot;
      }
      // 0.4.9: a Quick Chat összecsukva lebegő kör beállításai (be/ki, hely, átlátszóság, méret).
      if (payload.patch.quickBubble && typeof payload.patch.quickBubble === 'object') {
        const q = payload.patch.quickBubble; const qb = {};
        if (q.enabled !== undefined) qb.enabled = q.enabled !== false;
        if (q.alwaysOnTop !== undefined) qb.alwaysOnTop = q.alwaysOnTop !== false;
        if (q.opacity !== undefined) qb.opacity = Number(q.opacity);
        if (q.size !== undefined) qb.size = Number(q.size);
        if (q.x !== undefined) qb.x = (q.x === null || q.x === '') ? null : Number(q.x);
        if (q.y !== undefined) qb.y = (q.y === null || q.y === '') ? null : Number(q.y);
        patch.quickBubble = qb;
      }
      if (payload.patch.account && typeof payload.patch.account === 'object') {
        const a = payload.patch.account;
        const acc = {};
        // Firebase-zár (0.3.5): a Firebase-mezőket (apiKey, authDomain, projectId, appId,
        // googleClientId) a főfolyamat nem fogadja el, azok mindig a beépített treeai-app
        // értékek (a store.normalizeAccount is felülírja őket). Csak a Google OAuth
        // kliens-titok adható meg újra; az üres mező itt „nincs változás”.
        const secret = a.googleClientSecret === undefined ? '' : String(a.googleClientSecret || '').trim().slice(0, 300);
        if (secret) acc.googleClientSecret = secret;
        patch.account = acc;
      }
      if (payload.patch.webSearch && typeof payload.patch.webSearch === 'object') {
        const w = payload.patch.webSearch;
        const webSearch = {};
        if (w.provider !== undefined) webSearch.provider = ['builtin', 'tavily', 'brave', 'serper', 'searxng'].includes(w.provider) ? w.provider : 'builtin';
        if (w.baseUrl !== undefined) webSearch.baseUrl = String(w.baseUrl || '').trim().slice(0, 300);
        patch.webSearch = webSearch;
      }
      if (payload.patch.ocr && typeof payload.patch.ocr === 'object') {
        const o = payload.patch.ocr;
        const ocr = {};
        if (o.languages !== undefined) ocr.languages = String(o.languages || '');
        if (o.maxPages !== undefined) ocr.maxPages = o.maxPages;
        patch.ocr = ocr;
      }
      if (payload.patch.speech && typeof payload.patch.speech === 'object') {
        const sp = payload.patch.speech;
        const speech = {};
        for (const key of ['sttModel', 'sttBaseUrl', 'ttsRate', 'ttsLang']) if (sp[key] !== undefined) speech[key] = sp[key];
        patch.speech = speech;
      }
      // 0.7.0: a TreeAI Live hívás beállításai (nyelv, felolvasó hang, csend utáni lerakás, kamera, kihangosítás).
      if (payload.patch.live && typeof payload.patch.live === 'object') {
        const lv = payload.patch.live;
        const live = {};
        if (lv.lang !== undefined) live.lang = String(lv.lang || 'auto').trim().slice(0, 12) || 'auto';
        if (lv.voice !== undefined) live.voice = String(lv.voice || '').trim().slice(0, 160);
        if (lv.autoHangupSec !== undefined) live.autoHangupSec = Math.max(60, Math.min(120, Math.round(Number(lv.autoHangupSec) || 75)));
        if (lv.cameraDefault !== undefined) live.cameraDefault = lv.cameraDefault === true;
        if (lv.speakerDefault !== undefined) live.speakerDefault = lv.speakerDefault !== false;
        patch.live = live;
      }
      if (payload.patch.update && typeof payload.patch.update === 'object') {
        const u = payload.patch.update;
        const update = {};
        if (u.auto !== undefined) update.auto = !!u.auto;
        if (u.autoDownload !== undefined) update.autoDownload = !!u.autoDownload;
        if (u.feedUrl !== undefined) update.feedUrl = String(u.feedUrl || '');
        patch.update = update;
      }
    }
    // 0.3.6: szolgáltatói előbeállítás – ha a felület preset azonosítót küld, a végpont és a protokoll
    // a presethez igazodik (az „egyéni” presetnél a felhasználó saját base URL-je marad).
    if (patch.provider && patch.provider.preset) {
      const preset = providers.get(patch.provider.preset);
      if (preset) {
        patch.provider.type = preset.type;
        if (preset.id !== 'custom') patch.provider.baseUrl = preset.baseUrl;
        if (!patch.provider.model && preset.models && preset.models[0]) patch.provider.model = preset.models[0];
        // szolgáltatáshoz váltáskor a képmodell is a szolgáltatóhoz illő legyen, ha a felhasználó nem adott meg másikat
        if (preset.id !== 'custom') {
          const cur = store.getSettings().provider || {};
          if (!cur.imagePreset && patch.provider.imageModel === undefined) {
            const allowed = new Set(providers.allImageModels().map((m) => m.model));
            if (cur.imageModel && !allowed.has(cur.imageModel)) patch.provider.imageModel = preset.imageModels[0] || '';
          }
        }
      }
    }
    // 0.3.6: szolgáltatónkénti API kulcs – a megadott kulcs a kiválasztott szolgáltatóhoz mentődik,
    // és (mint aktív szolgáltató kulcsa) a régi egykulcsos helyre is, hogy minden meglévő út működjön.
    const keyPreset = (patch.provider && patch.provider.preset) || (payload.keyPreset && String(payload.keyPreset).trim()) || '';
    if (typeof payload.apiKey === 'string' && payload.apiKey.trim()) {
      const k = payload.apiKey.trim();
      if (keyPreset) vault.setProviderKey(k, keyPreset);
      vault.setProviderKey(k);
    }
    if (payload.clearApiKey) {
      if (keyPreset) vault.setProviderKey('', keyPreset);
      vault.setProviderKey('');
    }
    if (typeof payload.searchApiKey === 'string' && payload.searchApiKey.trim()) vault.setSearchKey(payload.searchApiKey.trim());
    if (payload.clearSearchKey) vault.setSearchKey('');
    const beforeBot = JSON.stringify(store.getSettings().bot || {});
    store.updateSettings(patch);
    if (patch.bot && JSON.stringify(store.getSettings().bot) !== beforeBot) { try { applyBotSettings(); } catch (err) { console.error('[bot]', err.message); } }
    emit('settings:changed');
    // 0.3.1: ha a havi keret változott, azonnal újraszámolunk és jelzünk, ha kell.
    if (patch.budget) { try { const r = budget.check(); emit('budget:changed', { budget: r.status }); } catch (_) { /* ignore */ } }
    return { ok: true, settings: publicSettings(), account: account.status(), budget: budget.status() };
  });

  ipcMain.handle('settings:test', async (event, payload = {}) => {
    const saved = store.getSettings().provider;
    const provider = { ...saved, ...(payload.provider || {}) };
    const presetId = payload.provider && payload.provider.preset ? payload.provider.preset : providers.presetOf(provider);
    if (payload.provider && payload.provider.preset) { const p = providers.get(presetId); if (p) { provider.type = p.type; if (p.id !== 'custom') provider.baseUrl = p.baseUrl; } }
    const key = (payload.apiKey && payload.apiKey.trim()) || vault.getProviderKey(presetId) || vault.getProviderKey();
    try {
      const res = await llm.testConnection(provider, key);
      return res;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('models:list', async (event, payload = {}) => {
    const saved = store.getSettings().provider;
    const provider = { ...saved, ...(payload.provider || {}) };
    const presetId = payload.provider && payload.provider.preset ? payload.provider.preset : providers.presetOf(provider);
    if (payload.provider && payload.provider.preset) { const p = providers.get(presetId); if (p) { provider.type = p.type; if (p.id !== 'custom') provider.baseUrl = p.baseUrl; } }
    const key = (payload.apiKey && payload.apiKey.trim()) || vault.getProviderKey(presetId) || vault.getProviderKey();
    try {
      let models = [];
      try {
        models = await llm.listModels(provider, key);
      } catch (err) {
        // ha a /models lekérdezés nem megy (pl. helyi szerver vagy saját végpont), a preset kész listája marad
        const p = providers.get(presetId);
        if (p && p.models && p.models.length) return { ok: true, models: p.models, fallback: true, warning: err.message || String(err) };
        throw err;
      }
      return { ok: true, models };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('vault:deleteSecret', (event, id) => {
    const ok = vault.deleteSecret(id);
    emit('settings:changed');
    return { ok };
  });

  ipcMain.handle('agents:create', (event, data = {}) => {
    try {
      const input = safeAgentInput(data);
      if (!input.name) return { ok: false, error: 'Adj nevet az ügynöknek.' };
      if (!['bit', 'byte'].includes(input.kind)) input.kind = 'byte';
      const agent = store.createAgent(input);
      if (data.avatarDataUrl) {
        const file = saveAvatar(agent.id, data.avatarDataUrl);
        store.updateAgent(agent.id, { avatar: file });
      }
      emit('agents:changed');
      return { ok: true, agent: publicAgent(store.getAgent(agent.id)) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('agents:update', (event, { id, data = {} } = {}) => {
    try {
      const current = store.getAgent(id);
      if (!current) return { ok: false, error: 'Az ügynök nem található.' };
      const patch = safeAgentInput(data);
      if (patch.name !== undefined && !patch.name) return { ok: false, error: 'A név nem lehet üres.' };
      if (data.avatarDataUrl !== undefined) {
        if (data.avatarDataUrl === null || data.avatarDataUrl === '') {
          patch.avatar = null;
          if (current.avatar) { try { fs.unlinkSync(path.join(paths.dirs.avatars, path.basename(current.avatar))); } catch (_) { /* ignore */ } }
          avatarCache.clear();
        } else {
          patch.avatar = saveAvatar(id, data.avatarDataUrl);
        }
      }
      const agent = store.updateAgent(id, patch);
      emit('agents:changed');
      return { ok: true, agent: publicAgent(agent) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('agents:delete', (event, id) => {
    const agent = store.getAgent(id);
    if (!agent) return { ok: false, error: 'Az ügynök nem található.' };
    for (const group of store.listGroups()) {
      if (group.memberIds.includes(id)) {
        store.updateGroup(group.id, { memberIds: group.memberIds.filter((m) => m !== id) });
      }
    }
    store.deleteAgent(id);
    emit('groups:changed');
    emit('agents:changed');
    return { ok: true };
  });

  ipcMain.handle('groups:create', (event, data = {}) => {
    const group = store.createGroup(data);
    emit('groups:changed');
    return { ok: true, group };
  });
  ipcMain.handle('groups:update', (event, { id, data = {} } = {}) => {
    const group = store.updateGroup(id, data);
    if (!group) return { ok: false, error: 'A csoport nem található.' };
    emit('groups:changed');
    return { ok: true, group };
  });
  ipcMain.handle('groups:delete', (event, id) => {
    const ok = store.deleteGroup(id);
    emit('groups:changed');
    return { ok };
  });

  ipcMain.handle('conversation:create', (event, { ownerType, ownerId } = {}) => {
    if (ownerType === 'group') {
      const g = store.getGroup(ownerId);
      if (!g) return { ok: false, error: 'A csoport nem található.' };
      if (!g.memberIds.length) return { ok: false, error: 'A csoportnak még nincs tagja.' };
    } else {
      if (!store.getAgent(ownerId)) return { ok: false, error: 'Az ügynök nem található.' };
      ownerType = 'agent';
    }
    const conv = store.createConversation({ ownerType, ownerId });
    // Az összehasonlítás (több ügynök egy válaszban) csak arra a beszélgetésre érvényes, amelyikben
    // bekapcsolták – az új beszélgetés nem örökli, különben minden válasz többször futna le.
    emit('conversations:changed', { conversationId: conv.id });
    return { ok: true, conversation: conv };
  });

  /* A felület a csoport adatait kijelzésre kész alakban kapja (kötőjeles meghívókód, taglista, hibajelzés);
     a titkosítási kulcs és a nyers kód nem megy át a rendererbe. */
  function rendererConversation(conv) {
    if (!conv) return conv;
    try { if (groupChat.isGroupConv(conv)) return Object.assign({}, conv, { groupChat: groupChat.publicGroup(conv) }); } catch (_) { /* ignore */ }
    return conv;
  }
  ipcMain.handle('conversation:get', (event, id) => {
    const conv = store.getConversation(id);
    return conv ? { ok: true, conversation: rendererConversation(conv) } : { ok: false, error: 'A beszélgetés nem található.' };
  });

  ipcMain.handle('conversation:rename', (event, { id, title } = {}) => {
    const conv = store.getConversation(id);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    conv.title = String(title || '').trim().slice(0, 120) || 'Új beszélgetés';
    conv.titleAuto = false; // kézzel átnevezve: az automatikus cím nem írja felül
    store.saveConversation(conv);
    emit('conversations:changed', { conversationId: id });
    return { ok: true };
  });
  // 0.3.5: chatenkénti AI-modell. Üres modell = a globális (illetve az ügynök) modell él.
  ipcMain.handle('chat:setModel', (event, { conversationId, model } = {}) => {
    const conv = store.getConversation(conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    const value = String(model == null ? '' : model).trim().slice(0, 120);
    store.setConversationModel(conversationId, value);
    emit('conversations:changed', { conversationId });
    emit('conversation:reload', { conversationId });
    return { ok: true, conversationId, model: value };
  });

  // 0.3.9: chatenkénti gondolkodási szint. Üres érték = alap (a modell döntése).
  ipcMain.handle('chat:setReasoning', (event, { conversationId, reasoning } = {}) => {
    const conv = store.getConversation(conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    const v = String(reasoning == null ? '' : reasoning).trim().toLowerCase();
    const value = ['off', 'low', 'medium', 'high'].includes(v) ? v : '';
    store.setConversationReasoning(conversationId, value);
    emit('conversations:changed', { conversationId });
    emit('conversation:reload', { conversationId });
    return { ok: true, conversationId, reasoning: value };
  });
  ipcMain.handle('conversation:delete', (event, id) => {
    const ok = store.deleteConversation(id);
    emit('conversations:changed');
    return { ok };
  });

  /* ---------------------------- 0.3.1: elágazás --------------------------- */
  // Egy üzenettől új beszélgetés ág: az addigi rész átkerül az új ágba (másolatként), az eredeti megmarad.
  ipcMain.handle('conversation:branch', (event, { conversationId, messageId } = {}) => {
    try {
      const src = store.getConversation(conversationId);
      if (!src) return { ok: false, error: 'A beszélgetés nem található.' };
      const res = branch.branchConversation(src, messageId);
      if (res.ok) emit('conversations:changed', { conversationId: res.conversationId });
      return res;
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ------------------------- 0.3.1: terv mód IPC -------------------------- */
  ipcMain.handle('conversation:setPlanMode', (event, { conversationId, planMode } = {}) => {
    const conv = store.getConversation(conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    if (planMode === null || planMode === undefined) delete conv.planMode;
    else conv.planMode = planMode === true || planMode === 'on' || planMode === 'always' || planMode === 'true';
    store.saveConversation(conv);
    emit('conversations:changed', { conversationId: conv.id });
    return { ok: true, planMode: conv.planMode === true ? true : (conv.planMode === false ? false : null), effective: planner.planModeFor(conv, store.getSettings()) };
  });

  // 0.4.7: „ne kérdezz, csak csináld” mód beállítása egy beszélgetésre (null = a Beállítások szerinti alap).
  ipcMain.handle('conversation:setJustDo', (event, { conversationId, value } = {}) => {
    const conv = store.getConversation(conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    if (value === null || value === undefined) delete conv.justDo;
    else conv.justDo = value === true || value === 'on' || value === 'true';
    store.saveConversation(conv);
    emit('conversations:changed', { conversationId: conv.id });
    return { ok: true, justDo: conv.justDo === true ? true : (conv.justDo === false ? false : null), effective: planner.justDoFor(conv, store.getSettings()) };
  });

  ipcMain.handle('plan:approve', async (event, { conversationId, messageId, steps } = {}) => {
    try {
      const conv = store.getConversation(conversationId);
      if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
      for (const info of runner.activeRuns.values()) {
        if (info.conversationId === conv.id) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz. Várd meg, vagy állítsd le.' };
      }
      const msg = (conv.messages || []).find((m) => m.id === messageId && m.role === 'plan');
      if (!msg || !msg.plan) return { ok: false, error: 'A terv nem található.' };
      if (msg.plan.status === 'approved') return { ok: false, error: 'Ezt a tervet már jóváhagytad.' };
      if (msg.plan.status === 'cancelled') return { ok: false, error: 'Ezt a tervet már elvetetted.' };
      if (msg.plan.status === 'superseded') return { ok: false, error: 'Ez a terv már nem érvényes – egy újabb terv váltotta fel.' };
      const edited = Array.isArray(steps) ? steps.map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 20) : null;
      if (edited && edited.length) { msg.plan.steps = edited; msg.plan.edited = true; }
      msg.plan.status = 'approved';
      msg.plan.approvedAt = store.now();
      // 0.4.7: a lépések becsült eszközei és a pipák (a végrehajtás közben töltődnek ki).
      const planTools = (Array.isArray(msg.plan.tools) ? msg.plan.tools : msg.plan.steps.map(() => [])).slice(0, msg.plan.steps.length);
      while (planTools.length < msg.plan.steps.length) planTools.push([]);
      msg.plan.tools = planTools.map((x) => Array.isArray(x) ? x.slice() : []);
      msg.plan.progress = msg.plan.steps.map(() => false);
      msg.plan.current = 0;
      msg.plan.completedAt = null;
      conv.approvedPlan = { id: msg.plan.id, messageId: msg.id, title: msg.plan.title || '', steps: msg.plan.steps.slice(), tools: msg.plan.tools.map((x) => x.slice()), approvedAt: msg.plan.approvedAt };
      store.saveConversation(conv);
      emit('message:updated', { conversationId: conv.id, message: msg });
      const started = runner.startTurn(conv.id, { planApproved: true });
      if (!started.ok) return started;
      return { ok: true, runId: started.runId, steps: msg.plan.steps };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('plan:cancel', (event, { conversationId, messageId } = {}) => {
    try {
      const conv = store.getConversation(conversationId);
      if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
      const msg = (conv.messages || []).find((m) => m.id === messageId && m.role === 'plan');
      if (!msg || !msg.plan) return { ok: false, error: 'A terv nem található.' };
      if (msg.plan.status !== 'pending') return { ok: false, error: 'Ez a terv már nem jóváhagyásra vár.' };
      msg.plan.status = 'cancelled';
      msg.plan.cancelledAt = store.now();
      if (conv.approvedPlan && conv.approvedPlan.messageId === msg.id) delete conv.approvedPlan;
      store.saveConversation(conv);
      emit('message:updated', { conversationId: conv.id, message: msg });
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  // Új terv kérése a felhasználó módosítási javaslatával (a régi terv elavulttá válik).
  ipcMain.handle('plan:revise', async (event, { conversationId, messageId, note } = {}) => {
    try {
      const conv = store.getConversation(conversationId);
      if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
      for (const info of runner.activeRuns.values()) {
        if (info.conversationId === conv.id) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz.' };
      }
      const old = messageId ? (conv.messages || []).find((m) => m.id === messageId && m.role === 'plan') : [...(conv.messages || [])].reverse().find((m) => m.role === 'plan');
      const out = await runner.createPlanForLastUser(conv, { revision: String(note || '').slice(0, 2000), reason: 'a felhasználó módosította a tervet' });
      return { ok: true, conversationId: conv.id, message: out.message, plan: out.plan, replacedMessageId: old ? old.id : null };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* --------------------- 0.3.1: költségkeret és keresés -------------------- */
  ipcMain.handle('budget:status', () => ({ ok: true, budget: budget.status() }));
  ipcMain.handle('budget:check', () => { const r = budget.check(); return { ok: true, budget: r.status, warnings: r.warnings }; });
  ipcMain.handle('search:global', (event, payload = {}) => {
    try { return globalsearch.search(payload); }
    catch (err) { return { ok: false, error: err.message || String(err), results: [], counts: { message: 0, note: 0, fk: 0, file: 0, studio: 0, total: 0 } }; }
  });

  // Beszélgetés (vagy egy üzenet) exportja PNG képként: a renderer canvas-szel rajzolja ki, itt mentjük a gépre.
  ipcMain.handle('export:savePng', async (event, { dataUrl, defaultName } = {}) => {
    try {
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
      if (!m) return { ok: false, error: 'Hibás kép adat.' };
      const buf = Buffer.from(m[1], 'base64');
      if (!buf.length) return { ok: false, error: 'Üres kép.' };
      if (buf.length > 80 * 1024 * 1024) return { ok: false, error: 'A kép túl nagy (80 MB felett).' };
      const safe = String(defaultName || 'treeai-beszelgetes').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'treeai-beszelgetes';
      const name = /\.png$/i.test(safe) ? safe : `${safe}.png`;
      let file = '';
      // Teszt mód: a felületi teszt a megadott mappába ment, mentési ablak nélkül.
      const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
      if (testDir && fs.existsSync(testDir)) {
        file = path.join(testDir, name);
      } else {
        let dir = '';
        try { dir = app.getPath('pictures'); } catch (_) { dir = ''; }
        if (!dir) { try { dir = app.getPath('documents'); } catch (_) { dir = app.getPath('home'); } }
        const res = await dialog.showSaveDialog(mainWindow, {
          title: 'Beszélgetés mentése képként', defaultPath: path.join(dir, name),
          filters: [{ name: 'PNG kép', extensions: ['png'] }]
        });
        if (res.canceled || !res.filePath) return { ok: false, canceled: true };
        file = /\.png$/i.test(res.filePath) ? res.filePath : `${res.filePath}.png`;
      }
      fs.writeFileSync(file, buf);
      return { ok: true, path: file, bytes: buf.length };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* 0.4.0 – Beszélgetés (csoportos chat is) mentése PDF-be: a felület A4-arányú képoldalakat
   * rajzol a vászonra (1000×1414), itt ezekből pdf-lib-bel egyetlen PDF lesz, oldalanként egy képpel. */
  ipcMain.handle('export:savePdf', async (event, { pages, defaultName } = {}) => {
    try {
      if (!Array.isArray(pages) || !pages.length) return { ok: false, error: 'Nincs menthető oldal.' };
      if (pages.length > 60) return { ok: false, error: 'A beszélgetés túl hosszú egy PDF-hez (legfeljebb 60 oldal).' };
      const { PDFDocument } = require('pdf-lib');
      const doc = await PDFDocument.create();
      doc.setTitle(String(defaultName || 'TreeAI beszélgetés').slice(0, 120));
      doc.setCreator('TreeAI');
      doc.setProducer('TreeAI');
      const A4 = { w: 595.28, h: 841.89 };
      for (const page of pages) {
        const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(page || ''));
        if (!m) return { ok: false, error: 'Hibás oldalkép adat.' };
        const buf = Buffer.from(m[1], 'base64');
        if (!buf.length) return { ok: false, error: 'Üres oldalkép.' };
        const img = await doc.embedPng(buf);
        const p = doc.addPage([A4.w, A4.h]);
        const scale = Math.min(A4.w / img.width, A4.h / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        p.drawImage(img, { x: (A4.w - w) / 2, y: A4.h - h, width: w, height: h });
      }
      const bytes = await doc.save();
      const safe = String(defaultName || 'treeai-beszelgetes').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'treeai-beszelgetes';
      const name = /\.pdf$/i.test(safe) ? safe : `${safe}.pdf`;
      let file = '';
      // Teszt mód: a felületi teszt a megadott mappába ment, mentési ablak nélkül.
      const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
      if (testDir && fs.existsSync(testDir)) {
        file = path.join(testDir, name);
      } else {
        let dir = '';
        try { dir = app.getPath('documents'); } catch (_) { dir = ''; }
        if (!dir) { try { dir = app.getPath('home'); } catch (_) { dir = ''; } }
        const res = await dialog.showSaveDialog(mainWindow, {
          title: 'Beszélgetés mentése PDF-be', defaultPath: path.join(dir, name),
          filters: [{ name: 'PDF dokumentum', extensions: ['pdf'] }]
        });
        if (res.canceled || !res.filePath) return { ok: false, canceled: true };
        file = /\.pdf$/i.test(res.filePath) ? res.filePath : `${res.filePath}.pdf`;
      }
      fs.writeFileSync(file, bytes);
      return { ok: true, path: file, bytes: bytes.length, pages: pages.length };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('chat:send', async (event, payload = {}) => {
    const conv = store.getConversation(payload.conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    // 0.3.5: csoportos chatben az üzenet a csoportba megy (a többi tag is látja), és @ai esetén az AI válaszol.
    if (groupChat.isGroupConv(conv)) {
      const r = await groupPost({ conversationId: conv.id, text: payload.text });
      return r.ok ? { ok: true, message: r.message, runId: r.runId || null, group: r.group, note: r.note || '' } : r;
    }
    return deliverMessage(conv, payload);
  });

  /* 0.3.1 – Megosztás és továbbítás: a címzettek („személyek”) között a Bit és minden Byte ügynök ott van. */
  ipcMain.handle('share:targets', () => ({ ok: true, targets: share.targets() }));
  ipcMain.handle('share:send', async (event, payload = {}) => share.send(payload, { emit, runner }));
  ipcMain.handle('share:incoming', () => ({ ok: true, items: pendingShare.splice(0, pendingShare.length), windows: process.platform === 'win32' ? winshare.isInstalled() : false }));
  /* 0.3.2 – Távoli elérés (telefon): LAN szerver, párosítás kóddal/QR-rel, fájlmegosztás, Firebase átjáró. */
  ipcMain.handle('remote:status', () => remote.status());
  ipcMain.handle('remote:set', async (event, payload = {}) => {
    const cur = store.getSettings().remote || {};
    const patch = { ...cur };
    if (payload.enabled !== undefined) patch.enabled = !!payload.enabled;
    if (payload.relay !== undefined) patch.relay = !!payload.relay;
    if (payload.port !== undefined) patch.port = Number(payload.port) || 47800;
    if (payload.uploadDir !== undefined) patch.uploadDir = String(payload.uploadDir || '');
    store.updateSettings({ remote: patch });
    return remote.applySettings();
  });
  ipcMain.handle('remote:newCode', () => remote.newCode());
  ipcMain.handle('remote:revoke', (event, deviceId) => { remote.revoke(String(deviceId || '')); return remote.status(); });
  ipcMain.handle('remote:revokeAll', () => { remote.revokeAll(); return remote.status(); });
  ipcMain.handle('remote:relayCheck', async () => { try { await remote.checkRelay(true); } catch (_) { /* ignore */ } return remote.status(); });
  ipcMain.handle('remote:clearLog', () => remote.clearLog());
  ipcMain.handle('remote:addOutbox', async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(win, { title: 'Fájlok a telefonra (outbox)', properties: ['openFile', 'multiSelections'] });
    if (!res || res.canceled || !res.filePaths.length) return { ok: true, canceled: true, added: [], status: remote.status() };
    const added = remote.addOutboxFiles(res.filePaths);
    return { ok: true, added, status: remote.status() };
  });
  ipcMain.handle('remote:openFolder', async (event, which) => {
    const root = remote.filesRoot();
    const dir = which === 'inbox' ? path.join(root, 'inbox') : which === 'outbox' ? path.join(root, 'outbox') : root;
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
    const err = await shell.openPath(dir);
    return { ok: !err, error: err || null };
  });
  ipcMain.handle('remote:removeFile', (event, id) => ({ ok: remote.removeFile(String(id || '')), status: remote.status() }));
  /* 0.4.0 – MCP-szerver mód (a TreeAI eszközei külső MCP-kliensből) és böngésző-kiterjesztés végpont. */
  ipcMain.handle('mcpsrv:status', () => mcpServer.status());
  ipcMain.handle('mcpsrv:set', async (event, payload = {}) => {
    const cur = store.getSettings().mcpServer || {};
    const patch = { enabled: cur.enabled === true, port: Number(cur.port) || mcpServer.DEFAULT_PORT };
    if (payload.enabled !== undefined) patch.enabled = !!payload.enabled;
    if (payload.port !== undefined) {
      const p = Number(payload.port);
      if (!Number.isFinite(p) || p < 1024 || p > 65535) return { ok: false, error: 'A port 1024 és 65535 közötti szám legyen.' };
      patch.port = Math.round(p);
    }
    store.updateSettings({ mcpServer: patch });
    return mcpServer.applySettings();
  });
  ipcMain.handle('mcpsrv:newToken', () => { mcpServer.newToken(); return mcpServer.status(); });
  /* 0.4.1 – egykattintásos csatlakozás ismert MCP-kliensekhez (Claude Desktop, Claude Code, Cursor). */
  ipcMain.handle('mcpsrv:clients', () => ({ ok: true, clients: mcpClients.clients() }));
  ipcMain.handle('mcpsrv:connect', (event, payload = {}) => {
    const res = mcpClients.connect(String(payload.client || 'claude-desktop'), payload.configPath ? { configPath: String(payload.configPath) } : {});
    return { ...res, clients: mcpClients.clients() };
  });
  ipcMain.handle('extsrv:status', () => extServer.status());
  ipcMain.handle('extsrv:set', async (event, payload = {}) => {
    const cur = store.getSettings().extension || {};
    const patch = { enabled: cur.enabled !== false, port: Number(cur.port) || extServer.DEFAULT_PORT };
    if (payload.enabled !== undefined) patch.enabled = !!payload.enabled;
    if (payload.port !== undefined) {
      const p = Number(payload.port);
      if (!Number.isFinite(p) || p < 1024 || p > 65535) return { ok: false, error: 'A port 1024 és 65535 közötti szám legyen.' };
      patch.port = Math.round(p);
    }
    store.updateSettings({ extension: patch });
    return extServer.applySettings();
  });
  ipcMain.handle('extsrv:newToken', () => { extServer.newToken(); return extServer.status(); });
  /* 0.4.1 – a bővítmény egy kattintással: mappa előkészítése, megnyitása, zip letöltése. */
  ipcMain.handle('extsrv:prepare', () => {
    const prep = extPack.ensureDir(paths.dataDir);
    const zip = extPack.defaultZip(paths.dataDir);
    return { ok: !!prep.ok, dir: prep.dir, version: prep.version, error: prep.error || zip.error || null, zip: zip.ok ? zip.path : '', zipSize: zip.size || 0 };
  });
  ipcMain.handle('extsrv:openFolder', async () => {
    const prep = extPack.ensureDir(paths.dataDir);
    if (!prep.ok) return prep;
    const err = await shell.openPath(prep.dir);
    return { ok: !err, dir: prep.dir, error: err || null };
  });
  ipcMain.handle('extsrv:downloadZip', async (event) => {
    const ver = extPack.version();
    let downloads = '';
    try { downloads = app.getPath('downloads'); } catch (_) { downloads = paths.dataDir; }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Bővítmény mentése',
      defaultPath: path.join(downloads, `treeai-browser-${ver}.zip`),
      filters: [{ name: 'Chrome/Edge kiterjesztés', extensions: ['zip'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    return extPack.packZip(res.filePath, paths.dataDir);
  });
  /* 0.4.1 – WebPages: oldalak létrehozása, közzététele, visszavonása, megnyitása. */
  {
    const pageIdOf = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.page || args.pageId))) || '').trim();
    ipcMain.handle('pages:state', () => { try { return pages.getState(); } catch (err) { return { ok: false, error: err.message || String(err) }; } });
    ipcMain.handle('pages:create', async (event, args = {}) => {
      try {
        const title = String((args && args.title) || '').trim();
        if (!title) return { ok: false, error: 'Adj nevet az oldalnak.' };
        const rec = pages.createPage({ title, description: String((args && args.description) || ''), html: args && typeof args.html === 'string' && args.html.trim() ? args.html : undefined });
        emit('pages:changed');
        return { ok: true, page: rec };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:update', async (event, args = {}) => {
      try {
        const rec = pages.updatePageMeta(pageIdOf(args), { title: args && args.title, description: args && args.description });
        if (!rec) return { ok: false, error: 'Nincs ilyen oldal.' };
        emit('pages:changed');
        return { ok: true, page: rec };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:publish', async (event, args = {}) => {
      try {
        const rec = await pages.publishPage(pageIdOf(args));
        return { ok: true, page: rec, url: pages.publicUrl(rec.id) };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:unpublish', async (event, args = {}) => {
      try {
        const rec = await pages.unpublishPage(pageIdOf(args));
        return { ok: true, page: rec };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:delete', async (event, args = {}) => {
      try {
        const r = await pages.deletePage(pageIdOf(args), { remote: true });
        return { ok: true, ...r };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:preview', async (event, args = {}) => {
      try {
        const rec = pages.getPage(pageIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen oldal.' };
        const file = path.join(rec.dir, 'index.html');
        if (!fs.existsSync(file)) return { ok: false, error: 'Az oldal mappájában nincs index.html.' };
        return await preview.previewFile(file);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:openUrl', async (event, args = {}) => {
      try {
        const rec = pages.getPage(pageIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen oldal.' };
        if (!rec.published) return { ok: false, error: 'Az oldal még nincs közzétéve – előbb tedd közzé.' };
        const url = pages.publicUrl(rec.id);
        if (!/^https:\/\/treeai-app\.web\.app\/pages\//.test(url)) return { ok: false, error: 'Érvénytelen oldalcím.' };
        await shell.openExternal(url);
        return { ok: true, url };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:openFolder', async (event, args = {}) => {
      try {
        const rec = pages.getPage(pageIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen oldal.' };
        const err = await shell.openPath(rec.dir);
        if (err) return { ok: false, error: err };
        return { ok: true, dir: rec.dir };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
    ipcMain.handle('pages:reveal', async (event, args = {}) => {
      try {
        const rec = pages.getPage(pageIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen oldal.' };
        const file = path.join(rec.dir, 'index.html');
        if (fs.existsSync(file)) shell.showItemInFolder(file); else await shell.openPath(rec.dir);
        return { ok: true };
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    });
  }
  /* 0.4.3 – Játékok (játékstúdió): HTML5 játékok készítése, előnézete, újraépítése és közzététele
   * a WebPages alá (a játék mappája a pages.buildBundle + pages.publishPage útján lesz oldal,
   * kind:'game' jelöléssel – így az Android app a Játékok listába teszi). */
  {
    const gameIdOf = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.game || args.gameId))) || '').trim();
    const errText = (err) => (err && err.message) || String(err);
    ipcMain.handle('games:state', () => { try { return games.getState(); } catch (err) { return { ok: false, error: errText(err) }; } });
    ipcMain.handle('games:create', async (event, args = {}) => {
      try {
        const title = String((args && args.title) || '').trim();
        if (!title) return { ok: false, error: 'Adj nevet a játéknak.' };
        const rec = games.createGame({
          title, description: args && args.description, prompt: args && args.prompt, template: args && args.template,
          html: args && typeof args.html === 'string' && args.html.trim() ? args.html : undefined,
          mode: args && args.mode, genre: args && args.genre
        });
        emit('games:changed');
        return { ok: true, game: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:update', async (event, args = {}) => {
      try {
        const rec = games.updateGame(gameIdOf(args), {
          html: args && typeof args.html === 'string' && args.html.trim() ? args.html : undefined,
          title: args && args.title, description: args && args.description, prompt: args && args.prompt,
          genre: args && args.genre, emoji: args && args.emoji, accent: args && args.accent, accent2: args && args.accent2
        });
        emit('games:changed');
        return { ok: true, game: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:rebuild', async (event, args = {}) => {
      try {
        const rec = games.findGame(gameIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
        let html = args && typeof args.html === 'string' && args.html.trim() ? args.html : '';
        let aiNotice = '';
        // AI-val írt játéknál (vagy ha a felület AI-újraépítést kér) az ötletből új változat készül
        const wantAi = (args && args.ai) || (!html && (rec.source === 'ai' || !rec.template));
        if (!html && wantAi && (rec.prompt || rec.source === 'ai')) {
          try {
            const ai = await studioAi.gameAssist({ prompt: rec.prompt || rec.title, title: rec.title, mode: rec.mode, model: (args && args.model) || '' });
            if (ai && ai.ok && ai.html) { html = ai.html; aiNotice = ai.notice || ''; }
            else if (ai && ai.error) aiNotice = ai.error;
          } catch (err) { aiNotice = errText(err); }
        }
        const out = await games.rebuildGame(rec.id, html ? { html } : {});
        emit('games:changed');
        return { ok: true, game: out, republished: !!out.republished, republishError: out.republishError || '', notice: aiNotice || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* AI-s módosítás: a felületről vagy a chatből érkező utasításra a meglévő játékot írja át. */
    ipcMain.handle('games:aiEdit', async (event, args = {}) => {
      try {
        const rec = games.findGame(gameIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
        const instruction = String((args && (args.instruction || args.prompt)) || '').trim();
        if (!instruction) return { ok: false, error: 'Írd le, mit változtasson az AI a játékon.' };
        const currentHtml = fs.existsSync(path.join(rec.dir, 'index.html')) ? fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8') : '';
        const ai = await studioAi.gameAssist({ currentHtml, instruction, title: rec.title, mode: rec.mode, model: (args && args.model) || '' });
        if (!ai || !ai.ok || !ai.html) return { ok: false, error: (ai && ai.error) || 'Az AI nem tudta módosítani a játékot.', demo: !!(ai && ai.demo) };
        const out = await games.rebuildGame(rec.id, { html: ai.html });
        emit('games:changed');
        return { ok: true, game: out, republished: !!out.republished, republishError: out.republishError || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:preview', async (event, args = {}) => {
      try {
        const rec = games.findGame(gameIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
        const res = await games.previewGame(rec.id);
        if (res && res.ok) { try { games.playGame(rec.id); } catch (_) { /* ignore */ } }
        return res;
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:publish', async (event, args = {}) => {
      try {
        const rec = await games.publishGame(gameIdOf(args));
        return { ok: true, game: rec, url: rec.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:unpublish', async (event, args = {}) => {
      try {
        const rec = await games.unpublishGame(gameIdOf(args));
        return { ok: true, game: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:delete', async (event, args = {}) => {
      try {
        const r = await games.deleteGame(gameIdOf(args), { remote: true });
        return { ok: true, ...r };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:openUrl', async (event, args = {}) => {
      try {
        const rec = games.findGame(gameIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
        if (!rec.published || !rec.url) return { ok: false, error: 'A játék még nincs közzétéve – előbb tedd közzé.' };
        if (!/^https:\/\/treeai-app\.web\.app\/pages\//.test(rec.url)) return { ok: false, error: 'Érvénytelen játékcím.' };
        await shell.openExternal(rec.url);
        return { ok: true, url: rec.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('games:openFolder', async (event, args = {}) => {
      try {
        const rec = games.findGame(gameIdOf(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
        const err = await shell.openPath(rec.dir);
        if (err) return { ok: false, error: err };
        return { ok: true, dir: rec.dir };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
  }
  /* 0.4.4 – TreeD (3D stúdió): Three.js-szel épülő modellek, forgatható néző, AI-segéd, exportok (GLB/STL/3MF/OBJ/.treed), közzététel. */
  {
    const argId = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.treedId || args.model))) || '').trim();
    const errText = (err) => (err && err.message) || String(err);
    const refPayload = (reference) => {
      if (!reference || typeof reference !== 'object') return null;
      const data = reference.data || reference.base64 || reference.buffer;
      if (!data) return null;
      let buf;
      if (Buffer.isBuffer(data)) buf = data;
      else buf = Buffer.from(String(data).replace(/^data:[^,]+,/, ''), 'base64');
      if (!buf || !buf.length) return null;
      return { name: reference.name || 'referencia.png', data: buf, mime: reference.mime || 'image/png', description: String(reference.description || '') };
    };
    ipcMain.handle('treed:state', () => { try { return treed.getState(); } catch (err) { return { ok: false, error: errText(err) }; } });
    ipcMain.handle('treed:create', async (event, args = {}) => {
      try {
        const title = String(args.title || '').trim() || 'Névtelen 3D modell';
        const prompt = String(args.prompt || '').trim();
        const template = String(args.template || '').trim();
        const codeIn = typeof args.code === 'string' && args.code.trim() ? args.code : '';
        const type = ['web', 'model', 'print'].includes(String(args.type || '')) ? String(args.type) : '';
        let code = codeIn; let source = code ? 'ai' : ''; let notice = '';
        const ref = refPayload(args.reference);
        let refDesc = ref ? String(ref.description || '') : '';
        if (ref && !refDesc) {
          try { refDesc = await studioAi.describeReference(store.getSettings(), ref.data, ref.mime); } catch (_) { refDesc = ''; }
          if (refDesc) ref.description = refDesc;
          else notice = 'A referenciaképet elmentettem a projekthez, de látóképes modell nincs beállítva (Beállítások → AI), ezért a kép leírása nélkül, a szöveges kérésből készült a modell.';
        }
        const wantsAi = !code && !template && (prompt || refDesc);
        if (wantsAi) {
          const ai = await studioAi.treedAssist({ prompt: prompt || title, title, type: type || undefined, referenceDescription: refDesc });
          if (ai && ai.ok && ai.code) {
            code = ai.code; source = ai.source === 'llm' ? 'ai' : 'demo';
            if (ai.notice) notice = notice ? `${notice} ${ai.notice}` : ai.notice;
          } else if (ai && ai.error) notice = notice ? `${notice} ${ai.error}` : ai.error;
        }
        const rec = treed.createTreed({
          title, description: args.description || '', prompt, type: type || undefined, template: template || undefined,
          code: code || undefined, source: source || undefined, emoji: args.emoji || undefined, reference: ref || undefined
        });
        emit('treed:changed');
        return { ok: true, treed: rec, notice };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:update', (event, args = {}) => {
      try {
        const rec = treed.updateTreed(argId(args), {
          title: args.title, description: args.description, prompt: args.prompt, type: args.type,
          emoji: args.emoji, accent: args.accent, accent2: args.accent2
        });
        emit('treed:changed');
        return { ok: true, treed: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:aiEdit', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const instruction = String((args && (args.instruction || args.prompt)) || '').trim();
        if (!instruction) return { ok: false, error: 'Írd le, mit változtasson az AI a 3D modellen.' };
        const sceneFile = path.join(rec.dir, 'scene.js');
        const currentScene = fs.existsSync(sceneFile) ? fs.readFileSync(sceneFile, 'utf8') : '';
        const ai = await studioAi.treedAssist({ currentScene, instruction, title: rec.title, type: rec.type });
        if (!ai || !ai.ok || !ai.code) return { ok: false, error: (ai && ai.error) || 'Az AI nem tudta módosítani a 3D modellt.', demo: !!(ai && ai.demo) };
        const out = await treed.rebuildTreed(rec.id, { code: ai.code, instruction });
        emit('treed:changed');
        return { ok: true, treed: out, republished: !!out.republished, republishError: out.republishError || '', notice: ai.notice || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:rebuild', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const code = typeof (args && args.code) === 'string' && args.code.trim() ? args.code : undefined;
        const instruction = String((args && args.instruction) || '').trim();
        const out = await treed.rebuildTreed(rec.id, code ? { code, instruction } : { instruction });
        emit('treed:changed');
        return { ok: true, treed: out, republished: !!out.republished, republishError: out.republishError || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:preview', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const res = await treed.previewTreed(rec.id);
        return res || { ok: false, error: 'Az előnézet nem indult el.' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:export', (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const fmt = String((args && args.format) || 'glb').toLowerCase();
        const r = treed.exportTreed(rec.id, fmt);
        emit('treed:changed');
        return { ok: true, ...r };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* Export fájl mentése a felhasználó által választott helyre (mentési ablakkal; teszt módban a megadott mappába). */
    ipcMain.handle('treed:exportNative', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const fmt = String((args && args.format) || 'glb').toLowerCase();
        if (!['glb', 'stl', '3mf', 'obj', 'treed'].includes(fmt)) return { ok: false, error: 'Ismeretlen exportformátum.' };
        const r = treed.exportTreed(rec.id, fmt);
        const safe = String(rec.title || 'modell').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'modell';
        const labels = { glb: 'GLB 3D modell', stl: 'STL 3D nyomtatás', '3mf': '3MF 3D nyomtatás', obj: 'OBJ 3D modell', treed: 'TreeD projekt' };
        let dest = args && args.path ? String(args.path) : '';
        if (!dest) {
          // Teszt mód: a felületi teszt a megadott mappába ment, mentési ablak nélkül.
          const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
          if (testDir && fs.existsSync(testDir)) dest = path.join(testDir, `${safe}.${fmt}`);
          else {
            const res = await dialog.showSaveDialog(mainWindow, { title: 'Exportálás', defaultPath: `${safe}.${fmt}`, filters: [{ name: labels[fmt], extensions: [fmt] }] });
            if (res.canceled || !res.filePath) return { ok: false, canceled: true };
            dest = res.filePath;
          }
        }
        writeFileAtomic(dest, fs.readFileSync(r.file));
        /* OBJ mellé az anyagfájl is kerüljön oda, a mentett OBJ-val egyező néven (az OBJ mtllib
           sora is erre a névre mutat, különben a 3D program nem találná meg az anyagot). */
        if (fmt === 'obj') {
          const exDir = path.dirname(r.file);
          const base = path.basename(dest, path.extname(dest));
          for (const f of fs.readdirSync(exDir)) {
            if (!/\.mtl$/i.test(f)) continue;
            try {
              writeFileAtomic(path.join(path.dirname(dest), `${base}.mtl`), fs.readFileSync(path.join(exDir, f)));
              const objTxt = fs.readFileSync(dest, 'utf8').replace(/^mtllib\s+.*$/m, `mtllib ${base}.mtl`);
              writeFileAtomic(dest, objTxt);
            } catch (_) { /* ignore */ }
          }
        }
        return { ok: true, path: dest, format: fmt, size: fs.statSync(dest).size };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:publish', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        if (args && (args.title || args.description)) treed.updateTreed(rec.id, { title: args.title, description: args.description });
        const out = await treed.publishTreed(rec.id);
        emit('treed:changed');
        return { ok: true, treed: out, url: out.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:unpublish', async (event, args = {}) => {
      try {
        const out = await treed.unpublishTreed(argId(args));
        emit('treed:changed');
        return { ok: true, treed: out };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:delete', async (event, args = {}) => {
      try {
        const r = await treed.deleteTreed(argId(args), { remote: true });
        emit('treed:changed');
        return { ok: true, ...r };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:check', (event, args = {}) => {
      try {
        const r = treed.checkTreed(argId(args));
        return { ok: true, check: r };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:openUrl', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        if (!rec.published || !rec.url) return { ok: false, error: 'A modell nincs közzétéve.' };
        await shell.openExternal(rec.url);
        return { ok: true, url: rec.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('treed:openFolder', async (event, args = {}) => {
      try {
        const rec = treed.findTreed(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen 3D projekt.' };
        const err = await shell.openPath(rec.dir);
        if (err) return { ok: false, error: err };
        return { ok: true, dir: rec.dir };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* .treed projektfájl megnyitása (a fájlválasztóban vagy a megadott útvonalról). */
    ipcMain.handle('treed:import', async (event, args = {}) => {
      try {
        let file = String((args && (args.path || args.file)) || '').trim();
        if (!file) {
          const res = await dialog.showOpenDialog(mainWindow, { title: '.treed projekt megnyitása', properties: ['openFile'], filters: [{ name: 'TreeD projekt', extensions: ['treed'] }] });
          if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
          file = res.filePaths[0];
        }
        const rec = treed.importTreed(file);
        emit('treed:changed');
        return { ok: true, treed: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
  }
  /* 0.4.6 – TreeApps (app-stúdió): ötlet -> terv -> kód (Android/Windows/iOS) -> fordítás -> telepítés, közzététel. */
  {
    const argId = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.appId))) || '').trim();
    const errText = (err) => (err && err.message) || String(err);
    const platOf = (args) => String((args && (args.platform || args.plat)) || 'android').toLowerCase();
    ipcMain.handle('apps:state', () => { try { return apps.getState(); } catch (err) { return { ok: false, error: errText(err) }; } });
    ipcMain.handle('apps:create', async (event, args = {}) => {
      try {
        const res = await apps.createAppAI({
          name: args.name, title: args.title, prompt: args.prompt, emoji: args.emoji, accent: args.accent,
          template: args.template, spec: args.spec, useAI: !!args.useAI, model: args.model || ''
        });
        emit('apps:changed');
        return { ok: true, app: res.app, notice: res.notice || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:update', (event, args = {}) => {
      try {
        const rec = apps.updateApp(argId(args), { name: args.name, tagline: args.tagline, emoji: args.emoji, accent: args.accent, spec: args.spec, prompt: args.prompt, note: args.note });
        emit('apps:changed');
        return { ok: true, app: rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:aiEdit', async (event, args = {}) => {
      try {
        const res = await apps.aiEditApp(argId(args), String(args.instruction || args.prompt || ''), { model: args.model || '' });
        emit('apps:changed');
        return { ok: true, app: res.app, notice: res.notice || '' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:build', async (event, args = {}) => {
      try {
        const res = await apps.buildApp(argId(args), platOf(args), { autoFix: args.autoFix !== false, profile: args.profile });
        emit('apps:changed');
        return { ok: !!res.ok, build: res, app: res.app, needs: res.needs || '', message: res.message || '', error: res.ok ? '' : (res.message || 'A fordítás nem sikerült.') };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:install', async (event, args = {}) => {
      try {
        const res = apps.installApp(argId(args), platOf(args), { toRemote: args.toRemote !== false });
        emit('apps:changed');
        if (res.ok && res.method === 'folder' && res.path) { try { shell.showItemInFolder(res.path); } catch (_) { /* ignore */ } }
        return res;
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:preview', async (event, args = {}) => {
      try {
        const rec = apps.findApp(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen app.' };
        const res = await apps.previewApp(rec.id);
        return res || { ok: false, error: 'Az előnézet nem indult el.' };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:export', (event, args = {}) => {
      try {
        const rec = apps.findApp(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen app.' };
        const out = apps.exportZip(rec.id, platOf(args));
        return { ok: true, ...out };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:publish', async (event, args = {}) => {
      try {
        const out = await apps.publishApp(argId(args));
        emit('apps:changed');
        return { ok: true, app: out, url: out.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:unpublish', async (event, args = {}) => {
      try {
        const out = await apps.unpublishApp(argId(args));
        emit('apps:changed');
        return { ok: true, app: out };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:delete', async (event, args = {}) => {
      try {
        const out = await apps.deleteApp(argId(args), { remote: args.remote !== false });
        emit('apps:changed');
        return { ok: true, ...out };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:openUrl', async (event, args = {}) => {
      try {
        const rec = apps.findApp(argId(args));
        const url = String(args.url || (rec && rec.url) || '').trim();
        if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Nincs megnyitható cím.' };
        await shell.openExternal(url);
        return { ok: true };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:openFolder', async (event, args = {}) => {
      try {
        const rec = apps.findApp(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen app.' };
        const dir = args.platform ? path.join(rec.dir, String(args.platform)) : rec.dir;
        if (!fs.existsSync(dir)) return { ok: false, error: 'A mappa még nem létezik.' };
        const r = await shell.openPath(dir);
        return r ? { ok: false, error: r } : { ok: true };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('apps:openArtifact', async (event, args = {}) => {
      try {
        const rec = apps.findApp(argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen app.' };
        const art = apps._build.artifactOf(rec.dir, platOf(args));
        if (!art.artifactPath) return { ok: false, error: 'Még nincs kész fordítás.' };
        try { shell.showItemInFolder(art.artifactPath); } catch (_) { /* ignore */ }
        return { ok: true, revealed: true, path: art.artifactPath };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
  }
  /* 0.4.8 – iOS ingyenes útjai: Expo/EAS bejelentkezés a felületről, felhőbeli build követése,
   * .ipa letöltés, xtool (ingyenes Apple ID, 7 nap), Codemagic (GitHub fiók), GitHub Actions workflow. */
  {
    const iid = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.appId))) || '').trim();
    const itok = (args) => String((typeof args === 'string' ? args : (args && args.token)) || '');
    ipcMain.handle('ios:state', async () => {
      try {
        const st = ios.status();
        if (st && st.codemagic && st.codemagic.hasToken) { try { st.codemagic = await ios.codemagicStatus(); } catch (_) { /* a token tárolva marad */ } }
        return st;
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('ios:expoLogin', async () => {
      try { const r = await ios.expoLogin(); emit('ios:changed'); return r; } catch (err) { return { ok: false, message: errText(err) }; }
    });
    ipcMain.handle('ios:expoLogout', async () => {
      try { const r = await ios.expoLogout(); emit('ios:changed'); return r; } catch (err) { return { ok: false, message: errText(err) }; }
    });
    ipcMain.handle('ios:expoToken', async (event, args = {}) => {
      try { const r = await ios.expoSetToken(itok(args)); emit('ios:changed'); return r; } catch (err) { return { ok: false, message: errText(err) }; }
    });
    ipcMain.handle('ios:codemagicConnect', async (event, args = {}) => {
      try { const r = await ios.codemagicConnect(itok(args)); emit('ios:changed'); return r; } catch (err) { return { ok: false, message: errText(err) }; }
    });
    ipcMain.handle('ios:xtoolSetup', () => {
      try { return ios.xtoolSetup(); } catch (err) { return { ok: false, message: errText(err) }; }
    });
    ipcMain.handle('apps:iosStatus', async (event, args = {}) => {
      try { const r = await apps.iosRefresh(iid(args)); emit('apps:changed'); return r; } catch (err) { return { ok: false, error: errText(err), message: errText(err) }; }
    });
    ipcMain.handle('apps:iosDownload', async (event, args = {}) => {
      try { const r = await apps.iosDownload(iid(args), { profile: args && args.profile }); emit('apps:changed'); return r; } catch (err) { return { ok: false, error: errText(err), message: errText(err) }; }
    });
    ipcMain.handle('apps:iosXtool', async (event, args = {}) => {
      try { const r = await apps.iosXtool(iid(args)); emit('apps:changed'); return r; } catch (err) { return { ok: false, error: errText(err), message: errText(err) }; }
    });
    ipcMain.handle('apps:iosGithub', async (event, args = {}) => {
      try { const r = apps.iosGithub(iid(args)); emit('apps:changed'); return r; } catch (err) { return { ok: false, error: errText(err), message: errText(err) }; }
    });
  }
  /* 0.4.2 – TreeDocs (.treedocs) és TreeSlides (.treeslides): stúdió, AI-segédek, export, közzététel. */
  {
    const kindOf = (v) => (String(v || '') === 'slides' ? 'slides' : 'docs');
    const argId = (args) => String((typeof args === 'string' ? args : (args && (args.id || args.docId || args.slideId))) || '').trim();
    const errText = (err) => (err && err.message) || String(err);
    ipcMain.handle('studios:state', () => { try { return studios.getState(); } catch (err) { return { ok: false, error: errText(err) }; } });
    ipcMain.handle('studios:get', (event, args = {}) => {
      try {
        const rec = studios.get(kindOf(args && args.kind), argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        return { ok: true, ...rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:create', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const title = String((args && args.title) || '').trim();
        let rec;
        if (args && args.templateId) rec = studios.createFromTemplate(kind, String(args.templateId), { title });
        else rec = studios.create(kind, { title, ...(kind === 'slides' ? (args.slides ? { slides: args.slides } : {}) : (args.html ? { html: args.html } : {})) });
        emit('studios:changed', { kind });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:save', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const id = argId(args);
        if (!id) return { ok: false, error: 'Hiányzik a dokumentum azonosítója.' };
        const rec = studios.save(kind, id, (args && args.doc) || {});
        emit('studios:changed', { kind, id });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:rename', (event, args = {}) => {
      try {
        const rec = studios.rename(kindOf(args && args.kind), argId(args), args && args.title);
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        emit('studios:changed', { kind: kindOf(args && args.kind) });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:duplicate', (event, args = {}) => {
      try {
        const rec = studios.duplicate(kindOf(args && args.kind), argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        emit('studios:changed', { kind: kindOf(args && args.kind) });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:delete', async (event, args = {}) => {
      try {
        const r = studios.remove(kindOf(args && args.kind), argId(args), { remote: true });
        emit('studios:changed', { kind: kindOf(args && args.kind) });
        return r;
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:import', async (event, args = {}) => {
      try {
        let file = args && args.path ? String(args.path) : '';
        if (!file) {
          const res = await dialog.showOpenDialog(mainWindow, { title: 'TreeDocs / TreeSlides megnyitása', properties: ['openFile'], filters: [{ name: 'TreeAI dokumentum', extensions: ['treedocs', 'treeslides'] }] });
          if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
          file = res.filePaths[0];
        }
        const rec = studios.importFile(file);
        emit('studios:changed', { kind: rec.kind });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:exportNative', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = studios.get(kind, argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        const ext = kind === 'slides' ? 'treeslides' : 'treedocs';
        let dest = args && args.path ? String(args.path) : '';
        if (!dest) {
          const safe = String(rec.doc.title || 'dokumentum').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'dokumentum';
          // Teszt mód: a felületi teszt a megadott mappába ment, mentési ablak nélkül.
          const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
          if (testDir && fs.existsSync(testDir)) {
            dest = path.join(testDir, `${safe}.${ext}`);
          } else {
            const res = await dialog.showSaveDialog(mainWindow, { title: 'Mentés máshová', defaultPath: `${safe}.${ext}`, filters: [{ name: kind === 'slides' ? 'TreeSlides diasor' : 'TreeDocs dokumentum', extensions: [ext] }] });
            if (res.canceled || !res.filePath) return { ok: false, canceled: true };
            dest = res.filePath;
          }
        }
        studios.exportNative(kind, rec.id, dest);
        return { ok: true, path: dest };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:export', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = studios.get(kind, argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        const fmt = String((args && args.format) || 'pdf').toLowerCase();
        let buf; let ext; let label;
        if (kind === 'docs') {
          if (fmt === 'docx') { buf = studioExport.docxFromHtml(rec.doc.html); ext = 'docx'; label = 'Word dokumentum'; }
          else if (fmt === 'pdf') { buf = await studioExport.docPdf(studios.renderDocHtml, rec.doc); ext = 'pdf'; label = 'PDF dokumentum'; }
          else if (fmt === 'html') { buf = Buffer.from(studios.renderDocHtml(rec.doc), 'utf8'); ext = 'html'; label = 'HTML dokumentum'; }
          else return { ok: false, error: 'A TreeDocs csak PDF, DOCX és HTML formátumba exportálható.' };
        } else {
          if (fmt === 'pptx') { buf = await studioExport.pptxFromDeck(rec.doc); ext = 'pptx'; label = 'PowerPoint bemutató'; }
          else if (fmt === 'pdf') { buf = await studioExport.deckPdf(studios.renderDeckHtml, rec.doc); ext = 'pdf'; label = 'PDF bemutató'; }
          else if (fmt === 'html') { buf = Buffer.from(studios.renderDeckHtml(rec.doc), 'utf8'); ext = 'html'; label = 'HTML bemutató'; }
          else return { ok: false, error: 'A TreeSlides csak PDF, PPTX és HTML formátumba exportálható.' };
        }
        let dest = args && args.path ? String(args.path) : '';
        if (!dest) {
          const safe = String(rec.doc.title || 'dokumentum').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'dokumentum';
          // Teszt mód: a felületi teszt a megadott mappába ment, mentési ablak nélkül.
          const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
          if (testDir && fs.existsSync(testDir)) {
            dest = path.join(testDir, `${safe}.${ext}`);
          } else {
            const res = await dialog.showSaveDialog(mainWindow, { title: 'Exportálás', defaultPath: `${safe}.${ext}`, filters: [{ name: label, extensions: [ext] }] });
            if (res.canceled || !res.filePath) return { ok: false, canceled: true };
            dest = res.filePath;
          }
        }
        writeFileAtomic(dest, buf);
        return { ok: true, path: dest, format: ext, size: buf.length };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* 0.6.0 – korábbi verziók, diák PNG-ként, átalakítás más formátumba. */
    ipcMain.handle('studios:versions', (event, args = {}) => {
      try { return { ok: true, versions: studios.versions(kindOf(args && args.kind), argId(args)) }; }
      catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* 0.6.1: egy korábbi verzió tartalma (dokumentum-összehasonlításhoz). */
    ipcMain.handle('studios:versionDoc', (event, args = {}) => {
      try { const kind = kindOf(args && args.kind); return { ok: true, doc: studios.versionDoc(kind, argId(args), String((args && args.name) || '')) }; }
      catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:restoreVersion', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = studios.restoreVersion(kind, argId(args), String((args && args.name) || ''));
        emit('studios:changed', { kind, id: rec.id });
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    // Bináris adat (pl. videó export) mentése a gépre: { name, dataUrl | base64 }
    ipcMain.handle('studios:saveBinary', async (event, args = {}) => {
      try {
        const raw = String(args.base64 || args.dataUrl || '');
        const b64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
        const buf = Buffer.from(b64, 'base64');
        if (!buf.length) return { ok: false, error: 'Üres fájl, nincs mit menteni.' };
        const name = String(args.name || 'export.bin').replace(/[\\/:*?"<>|]+/g, '_');
        const res = await dialog.showSaveDialog(mainWindow, { title: 'Mentés a gépre', defaultPath: path.join(app.getPath('documents'), name) });
        if (res.canceled || !res.filePath) return { ok: true, canceled: true };
        fs.writeFileSync(res.filePath, buf);
        return { ok: true, savedPath: res.filePath, size: buf.length };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:exportImages', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        if (kind !== 'slides') return { ok: false, error: 'Képekbe csak a TreeSlides diasor exportálható.' };
        const rec = studios.get('slides', argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen diasor.' };
        let dir = args && args.path ? String(args.path) : '';
        if (!dir) {
          const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
          if (testDir && fs.existsSync(testDir)) dir = testDir;
          else {
            const res = await dialog.showOpenDialog(mainWindow, { title: 'Mappa a diák képeihez', properties: ['openDirectory', 'createDirectory'] });
            if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
            dir = res.filePaths[0];
          }
        }
        const files = await studioExport.slidePngs(studios.renderDeckHtml, rec.doc, dir);
        return { ok: true, files, dir, count: files.length };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:convertPick', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = studios.get(kind, argId(args));
        if (!rec) return { ok: false, error: 'Nincs ilyen dokumentum.' };
        const ext = kind === 'slides' ? 'treeslides' : 'treedocs';
        const safe = String(rec.doc.title || 'dokumentum').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'dokumentum';
        const tmp = path.join(os.tmpdir(), `treeai-conv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
        studios.exportNative(kind, rec.id, tmp);
        try {
          const tg = convert.targetsFor(tmp);
          if (!tg.targets.length) return { ok: false, error: 'Ez a formátum nem alakítható át.' };
          let dest = args && args.path ? String(args.path) : '';
          let target = String((args && args.target) || '').toLowerCase();
          if (!dest) {
            const testDir = process.env.TREEAI_UITEST_EXPORT_DIR;
            if (testDir && fs.existsSync(testDir)) {
              target = target || tg.targets[0];
              dest = path.join(testDir, `${safe}.${target}`);
            } else {
              const res = await dialog.showSaveDialog(mainWindow, { title: 'Átalakítás – új fájl mentése', defaultPath: path.join(app.getPath('documents'), `${safe}.${target || tg.targets[0]}`), filters: tg.targets.map((x) => ({ name: x.toUpperCase(), extensions: [x] })) });
              if (res.canceled || !res.filePath) return { ok: false, canceled: true };
              dest = res.filePath;
            }
          }
          target = target || (dest.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || tg.targets[0];
          const out = await convert.convertFile(tmp, target, dest);
          return out;
        } finally { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:publish', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = await studios.publish(kind, argId(args));
        return { ok: true, rec, url: rec.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:unpublish', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const rec = await studios.unpublish(kind, argId(args));
        return { ok: true, rec };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:openUrl', async (event, args = {}) => {
      try {
        const rec = studios.get(kindOf(args && args.kind), argId(args));
        if (!rec || !rec.meta.published || !rec.meta.url) return { ok: false, error: 'A dokumentum nincs közzétéve.' };
        if (!/^https:\/\/treeai-app\.web\.app\/pages\//.test(rec.meta.url)) return { ok: false, error: 'Érvénytelen cím.' };
        await shell.openExternal(rec.meta.url);
        return { ok: true, url: rec.meta.url };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:openFolder', async (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const id = argId(args);
        const dir = path.join(studios.root(), kind, id);
        if (!fs.existsSync(dir)) return { ok: false, error: 'Nincs ilyen mappa.' };
        const err = await shell.openPath(dir);
        if (err) return { ok: false, error: err };
        return { ok: true, dir };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:reveal', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const id = argId(args);
        const ext = kind === 'slides' ? '.treeslides' : '.treedocs';
        const file = path.join(studios.root(), kind, id, `${id}${ext}`);
        if (fs.existsSync(file)) shell.showItemInFolder(file); else shell.openPath(path.join(studios.root(), kind, id));
        return { ok: true };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:templates', (event, args = {}) => {
      try { return { ok: true, templates: studios.templates(kindOf(args && args.kind)) }; }
      catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:saveTemplate', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const tpl = studios.saveTemplate(kind, args || {});
        return { ok: true, template: tpl, templates: studios.templates(kind) };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('studios:deleteTemplate', (event, args = {}) => {
      try {
        const kind = kindOf(args && args.kind);
        const r = studios.removeTemplate(kind, String((args && args.id) || ''));
        return { ...r, templates: studios.templates(kind) };
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    /* AI-segédek: a főfolyamatban futnak (a modell és a kulcs ott van). */
    ipcMain.handle('studios:ai', async (event, args = {}) => {
      try {
        const op = String((args && args.op) || '');
        let res;
        if (op === 'doc') res = await studioAi.docAssist(args || {});
        else if (op === 'deck') res = await studioAi.deckAssist(args || {});
        else if (op === 'slide') res = await studioAi.slideAssist(args || {});
        else if (op === 'notes') res = await studioAi.notesAssist(args || {});
        else if (op === 'imagePrompt') res = await studioAi.imagePromptAssist(args || {});
        else return { ok: false, error: 'Ismeretlen AI-művelet.' };
        return res;
      } catch (err) { return { ok: false, error: errText(err) }; }
    });
    ipcMain.handle('docsSync:status', () => ({ ok: true, status: docsSync.status() }));
    ipcMain.handle('docsSync:now', async () => {
      try { return await docsSync.syncNow(); }
      catch (err) { return { ok: false, error: errText(err), status: docsSync.status() }; }
    });
  }
  /* 0.6.1 – PDF fájlszinkron (treeaiNotes/{syncId}/files + filechunks): állapot, szinkron, lista, hozzáadás, eltávolítás. */
  {
    ipcMain.handle('pdfsync:status', () => ({ ok: true, status: pdfSync.status(), files: pdfSync.list() }));
    ipcMain.handle('pdfsync:now', async () => {
      try { return await pdfSync.syncNow(); }
      catch (err) { return { ok: false, error: (err && err.message) || String(err), status: pdfSync.status() }; }
    });
    ipcMain.handle('pdfsync:list', () => ({ ok: true, files: pdfSync.list(), status: pdfSync.status() }));
    ipcMain.handle('pdfsync:add', async (event, args = {}) => {
      try {
        let files = Array.isArray(args.files) ? args.files.map(String) : (args.path ? [String(args.path)] : []);
        if (!files.length) {
          const r = await dialog.showOpenDialog(mainWindow, { title: 'PDF-ek a felhőszinkronba', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
          if (r.canceled || !r.filePaths.length) return { ok: true, canceled: true };
          files = r.filePaths;
        }
        const added = []; const errors = [];
        for (const f of files) { try { added.push(pdfSync.addFile(f)); } catch (err) { errors.push({ file: f, error: (err && err.message) || String(err) }); } }
        return { ok: true, added, errors, files: pdfSync.list(), status: pdfSync.status() };
      } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
    ipcMain.handle('pdfsync:remove', (event, args = {}) => {
      try { return { ok: true, ...(pdfSync.deleteRemote(args.id)), files: pdfSync.list(), status: pdfSync.status() }; }
      catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
  }
  /* 0.6.1 – Helyesírás és elválasztás (beépített magyar/angol szótár, ingyenes, kereskedelmi használatra is). */
  {
    ipcMain.handle('spell:check', (event, args = {}) => {
      try {
        const lang = args.lang === 'en' ? 'en' : 'hu';
        const text = String(args.text == null ? '' : args.text).slice(0, 200000);
        return { ok: true, lang, errors: spell.spellCheckText(text, lang).errors };
      } catch (err) { return { ok: false, error: (err && err.message) || String(err), errors: [] }; }
    });
    ipcMain.handle('spell:suggest', (event, args = {}) => {
      try { const lang = args.lang === 'en' ? 'en' : 'hu'; return { ok: true, suggestions: spell.suggest(String(args.word || ''), lang, 8) }; }
      catch (err) { return { ok: false, error: (err && err.message) || String(err), suggestions: [] }; }
    });
    ipcMain.handle('spell:hyphenate', (event, args = {}) => {
      try { const lang = args.lang === 'en' ? 'en' : 'hu'; return { ok: true, parts: spell.hyphenate(String(args.word || ''), lang) }; }
      catch (err) { return { ok: false, error: (err && err.message) || String(err), parts: [] }; }
    });
    ipcMain.handle('spell:addWord', (event, args = {}) => {
      try { const lang = args.lang === 'en' ? 'en' : 'hu'; spell.addWord(String(args.word || ''), lang); return { ok: true }; }
      catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
    });
    ipcMain.handle('spell:info', () => { try { return { ok: true, ...spell.info() }; } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; } });
  }
  /* 0.6.1 – Megosztott dokumentum-szobák: közös szerkesztés és megjegyzések több TreeAI-felhasználóval
   * (titkosított elemek a Firebase treeaiCollab gyűjteményében, a megosztási kódból származó kulccsal). */
  {
    /* 0.6.1 – TreeSlides telefonos távvezérlő (LAN HTTP + token) */
    ipcMain.handle('slideremote:start', async (event, args = {}) => { try { return await slideRemote.start(args || {}); } catch (err) { return { ok: false, error: 'A távvezérlő nem indítható: ' + (err && err.message ? err.message : 'hiba') }; } });
    ipcMain.handle('slideremote:sync', async (event, args = {}) => { try { return slideRemote.sync(args || {}); } catch (err) { return { ok: false, error: String(err && err.message || err) }; } });
    ipcMain.handle('slideremote:poll', async () => { try { return slideRemote.poll(); } catch (err) { return { ok: false, cmd: null, error: String(err && err.message || err) }; } });
    ipcMain.handle('slideremote:stop', async () => { try { return slideRemote.stop(); } catch (err) { return { ok: false, error: String(err && err.message || err) }; } });
    ipcMain.handle('slideremote:info', async () => { try { return slideRemote.info(); } catch (err) { return { ok: false, running: false, error: String(err && err.message || err) }; } });
    ipcMain.handle('collab:list', () => { try { return { ok: true, shares: collabDocs.shareList() }; } catch (err) { return { ok: false, error: collabDocs.errorText(err), shares: [] }; } });
    ipcMain.handle('collab:create', async (event, args = {}) => {
      try {
        const r = await collabDocs.createShare({ kind: args.kind, id: args.id, title: args.title, payload: args.payload, author: args.author });
        if (!r || !r.ok) return r || { ok: false, error: 'Nem sikerült megosztást létrehozni.' };
        const p = await collabDocs.pushShare({ code: r.code, kind: args.kind, id: args.id, title: args.title, payload: args.payload, author: args.author });
        return { ok: true, code: r.code, roomId: r.roomId, pushed: !!(p && p.ok), error: p && p.ok ? '' : (collabDocs.errorText(p) || (p && p.error) || 'A feltöltés nem sikerült.') };
      } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; }
    });
    ipcMain.handle('collab:join', async (event, args = {}) => { try { return await collabDocs.joinShare({ code: args.code, author: args.author }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:push', async (event, args = {}) => {
      try {
        const r = await collabDocs.pushShare({ code: args.code, kind: args.kind, id: args.id, title: args.title, payload: args.payload, author: args.author, force: !!args.force });
        if (r && r.ok) return r;
        return { ok: false, conflict: !!(r && r.conflict), error: collabDocs.errorText(r) || (r && r.error) || 'A feltöltés nem sikerült.', remote: r && r.remote ? { rev: r.remote.rev, updatedAt: r.remote.updatedAt, author: r.remote.author } : null };
      } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; }
    });
    ipcMain.handle('collab:pull', async (event, args = {}) => { try { return await collabDocs.pullShare({ code: args.code }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:local', (event, args = {}) => { try { return collabDocs.localShare(args.code); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:leave', (event, args = {}) => { try { return collabDocs.leaveShare(args.code); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:comments:list', async (event, args = {}) => { try { return await collabDocs.listComments({ client: collabDocs.clientFor(), code: args.code, kind: args.kind, id: args.id }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:comments:add', async (event, args = {}) => { try { return await collabDocs.addComment({ client: collabDocs.clientFor(), code: args.code, kind: args.kind, id: args.id, comment: args.comment || {} }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:comments:delete', async (event, args = {}) => { try { return await collabDocs.deleteComment({ client: collabDocs.clientFor(), code: args.code, kind: args.kind, id: args.id, commentId: args.commentId }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:presence:set', async (event, args = {}) => { try { return await collabDocs.setPresence({ client: collabDocs.clientFor(), code: args.code, user: args.user || {}, item: args.item || {} }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
    ipcMain.handle('collab:presence:list', async (event, args = {}) => { try { return await collabDocs.listPresence({ client: collabDocs.clientFor(), code: args.code }); } catch (err) { return { ok: false, error: collabDocs.errorText(err) }; } });
  }
  /* 0.6.0 – PDF Szerkesztő (pdfstudio motor) és univerzális fájlkonvertáló. */
  {
    const e2 = (err) => (err && err.message) || String(err);
    // 0.6.1: ha a felhőszinkron be van kapcsolva és van szinkronkód, a megnyitott/mentett PDF bekerül a PDF-szinkronba
    const autoSyncPdf = (filePath) => { try { if (filePath && pdfSync.getCode() && pdfSync.status().enabled) pdfSync.addFile(filePath); } catch (_) { /* ignore */ } };
    const imgMime = (p) => { const x = String(p || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || ''; return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml' }[x]) || 'image/png'; };
    const pickPdf = async (title) => {
      const res = await dialog.showOpenDialog(mainWindow, { title: title || 'PDF megnyitása', properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return '';
      return res.filePaths[0];
    };
    const savePdfAs = async (defaultName) => {
      const res = await dialog.showSaveDialog(mainWindow, { title: 'PDF mentése', defaultPath: defaultName || 'dokumentum.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (res.canceled || !res.filePath) return '';
      return /\.pdf$/i.test(res.filePath) ? res.filePath : res.filePath + '.pdf';
    };
    ipcMain.handle('pdf:open', async (event, args = {}) => {
      try {
        let p = String((args && args.path) || '').trim();
        if (!p) p = await pickPdf();
        if (!p) return { ok: true, canceled: true };
        const opened = await pdfstudio.open(p);
        if (opened && opened.ok !== false) autoSyncPdf(opened.path || opened.srcPath || p);
        return opened;
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:close', (event, { id } = {}) => { try { return { ok: true, ...pdfstudio.close(id) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:apply', async (event, { id, op } = {}) => { try { return { ok: true, ...(await pdfstudio.apply(id, op || {})) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:undo', async (event, { id } = {}) => { try { return { ok: true, ...(await pdfstudio.undo(id)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:redo', async (event, { id } = {}) => { try { return { ok: true, ...(await pdfstudio.redo(id)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:reset', async (event, { id } = {}) => { try { return { ok: true, ...(await pdfstudio.reset(id)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:render', async (event, { id, page, scale } = {}) => { try { return { ok: true, ...(await pdfstudio.render(id, page, scale)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:texts', async (event, { id, maxPages } = {}) => { try { return { ok: true, ...(await pdfstudio.texts(id, maxPages)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:search', async (event, { id, query } = {}) => { try { return { ok: true, ...(await pdfstudio.search(id, query)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:ocr', async (event, { id, lang, page, maxPages } = {}) => { try { return { ok: true, ...(await pdfstudio.ocr(id, { lang, page, maxPages })) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    // 0.6.1: szöveg átírása a helyén – az oldal szövegdarabjai a helyükkel
    ipcMain.handle('pdf:textItems', async (event, { id, page } = {}) => { try { return { ok: true, ...(await pdfstudio.textItems(id, page || 1)) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    // 0.6.1: kötegelt PDF-feldolgozás (tömörítés, vízjel, OCR, konvertálás, jelszó, metaadat, forgatás, oldalszám)
    ipcMain.handle('pdf:batch', async (event, { files, action, outDir, options } = {}) => {
      try {
        const r = await pdfbatch.run({ files: Array.isArray(files) ? files : [], action, outDir, options: options || {} });
        try { if (mainWindow && mainWindow.webContents) mainWindow.webContents.send('pdf:batchDone', { action: r.action, done: r.done, failed: r.failed, outDir: r.outDir }); } catch (_) { /* ignore */ }
        return r;
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:batchPick', async () => {
      try {
        const res = await dialog.showOpenDialog(mainWindow, { title: 'PDF-ek kijelölése a kötegelt feldolgozáshoz', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true, files: [] };
        return { ok: true, canceled: false, files: res.filePaths };
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:save', async (event, { id, saveAs, path: given } = {}) => {
      try {
        let out = String(given || '').trim();
        if (!out && saveAs) { const s = await pdfstudio.describe(id); out = await savePdfAs(s.name || 'dokumentum.pdf'); if (!out) return { ok: true, canceled: true }; }
        const r = await pdfstudio.save(id, out || undefined);
        if (r && r.ok) { emit('pdf:changed', { id, path: r.path, saved: true }); autoSyncPdf(r.path); }
        return { ok: true, ...r };
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:info', async (event, { id } = {}) => {
      try { return { ok: true, sessionId: id, ...(await pdfstudio.describe(id)) }; } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:bytes', async (event, { id, maxBytes } = {}) => { try { return await pdfstudio.bytesOf(id, maxBytes || 4000000); } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('pdf:openShared', async (event, { name, base64 } = {}) => {
      try {
        const safe = String(name || 'megosztott.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'megosztott.pdf';
        const dir = path.join(paths.dataDir, 'pdf-share'); fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, safe);
        fs.writeFileSync(file, Buffer.from(String(base64 || ''), 'base64'));
        return await pdfstudio.open(file);
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:extract', async (event, { id, pages, removeAfter } = {}) => {
      try {
        const s = await pdfstudio.describe(id);
        const res = await dialog.showSaveDialog(mainWindow, { title: 'Oldalak kinyerése', defaultPath: `${String(s.name || 'dokumentum').replace(/\.pdf$/i, '')} (kinyert).pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (res.canceled || !res.filePath) return { ok: true, canceled: true };
        const out = /\.pdf$/i.test(res.filePath) ? res.filePath : res.filePath + '.pdf';
        return await pdfstudio.extractToFile(id, pages || [], out, !!removeAfter);
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:merge', async (event, { id, files } = {}) => {
      try {
        let list = Array.isArray(files) ? files : [];
        if (!list.length) {
          const res = await dialog.showOpenDialog(mainWindow, { title: 'Egyesítés PDF fájlokkal', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
          if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
          list = res.filePaths;
        }
        const s = await pdfstudio.describe(id);
        const res2 = await dialog.showSaveDialog(mainWindow, { title: 'Egyesített PDF mentése', defaultPath: `${String(s.name || 'dokumentum').replace(/\.pdf$/i, '')} (egyesítve).pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (res2.canceled || !res2.filePath) return { ok: true, canceled: true };
        const out = /\.pdf$/i.test(res2.filePath) ? res2.filePath : res2.filePath + '.pdf';
        const tmpMerge = path.join(os.tmpdir(), `treeai-pdfmerge-${Date.now()}.pdf`);
        const cur = await pdfstudio.save(id, tmpMerge, { copy: true });
        try { return await pdfstudio.mergeFiles([(cur && cur.path) || s.path, ...list], out); }
        finally { try { fs.unlinkSync(tmpMerge); } catch (_) { /* ignore */ } }
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:split', async (event, { id, groups } = {}) => {
      try {
        const s = await pdfstudio.describe(id);
        const res = await dialog.showOpenDialog(mainWindow, { title: 'Szétvágás – célmappa kiválasztása', properties: ['openDirectory', 'createDirectory'] });
        if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
        const tmpSplit = path.join(os.tmpdir(), `treeai-split-${Date.now()}.pdf`);
        const cur = await pdfstudio.save(id, tmpSplit, { copy: true });
        try { return await pdfstudio.splitFile((cur && cur.path) || s.path, res.filePaths[0], { groups }); }
        finally { try { fs.unlinkSync(tmpSplit); } catch (_) { /* ignore */ } }
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:pickImage', async () => {
      try {
        const res = await dialog.showOpenDialog(mainWindow, { title: 'Kép kiválasztása', properties: ['openFile'], filters: [{ name: 'Kép', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] });
        if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
        const p = res.filePaths[0]; const buf = fs.readFileSync(p);
        return { ok: true, canceled: false, path: p, name: path.basename(p), dataUrl: `data:${imgMime(p)};base64,${buf.toString('base64')}` };
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('pdf:convert', async (event, { id, target } = {}) => {
      try {
        const s = await pdfstudio.describe(id);
        const tmp = path.join(os.tmpdir(), `treeai-pdfconv-${Date.now()}.pdf`);
        const sv = await pdfstudio.save(id, tmp, { copy: true });
        const out = convert.uniqueOut(s.path || path.join(os.homedir(), 'dokumentum.pdf'), String(target || ''));
        try { return await convert.convertFile((sv && sv.path) || tmp, String(target || ''), out); }
        finally { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('file:convert', async (event, { path: p, target, outPath } = {}) => {
      try { return await convert.convertFile(String(p || ''), String(target || ''), outPath || undefined); }
      catch (err) { return { ok: false, error: e2(err) }; }
    });
    ipcMain.handle('file:convertTargets', (event, { path: p } = {}) => { try { return { ok: true, ...convert.targetsFor(String(p || '')) }; } catch (err) { return { ok: false, error: e2(err) }; } });
    ipcMain.handle('file:convertPick', async (event, { path: p } = {}) => {
      try {
        const t = convert.targetsFor(String(p || ''));
        if (!t.targets.length) return { ok: false, error: 'Ez a fájltípus nem alakítható át.' };
        const res = await dialog.showSaveDialog(mainWindow, { title: 'Átalakítás – új fájl mentése', defaultPath: path.join(path.dirname(p), path.basename(p, path.extname(p)) + '.' + t.targets[0]), filters: t.targets.map((x) => ({ name: x.toUpperCase(), extensions: [x] })) });
        if (res.canceled || !res.filePath) return { ok: true, canceled: true };
        const out = res.filePath;
        const target = (out.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || t.targets[0];
        return await convert.convertFile(String(p), target, out);
      } catch (err) { return { ok: false, error: e2(err) }; }
    });
  }
  /* 0.3.5 – Csoportos chat: meghívókóddal, titkosítva a Firebase treeaiGroups gyűjteményében (ugyanaz, mint Androidon). */
  ipcMain.handle('group:create', async (event, { name, ownerName, agentId } = {}) => {
    try {
      const prof = (store.getSettings().profile || {}).name || '';
      const r = await groupChat.createGroup({ name, ownerName: ownerName || prof || 'Tulajdonos', agentId });
      return { ok: true, conversationId: r.conversation.id, group: r.group };
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:join', async (event, { code, name, agentId } = {}) => {
    try {
      const prof = (store.getSettings().profile || {}).name || '';
      const r = await groupChat.joinGroup({ code, name: name || prof || 'Tag', agentId });
      return { ok: true, conversationId: r.conversation.id, group: r.group };
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:info', (event, conversationId) => groupChat.info(String(conversationId || '')) || { ok: false, error: 'Ez nem csoportos beszélgetés.' });
  ipcMain.handle('group:sync', async (event, conversationId) => {
    try { return await groupChat.sync(String(conversationId || ''), { force: true }); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:post', (event, payload = {}) => groupPost(payload));
  ipcMain.handle('group:removeMember', async (event, { conversationId, memberId } = {}) => {
    try { return await groupChat.removeMember(String(conversationId || ''), String(memberId || '')); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:rotate', async (event, conversationId) => {
    try { return await groupChat.rotate(String(conversationId || '')); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:leave', async (event, conversationId) => {
    try { return await groupChat.leave(String(conversationId || '')); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('group:visible', (event, conversationId) => { groupChat.setVisible(conversationId || null); return { ok: true }; });

  /* 0.3.5 – Kétirányú távoli vezérlés. Laptop → telefon (az átjárón, a telefon jóváhagyásával): */
  ipcMain.handle('remote:ctlStart', async (event, { deviceId } = {}) => {
    try { return await remote.phoneCtl.request(String(deviceId || ''), { want: 'screen' }); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('remote:ctlStop', async (event, { deviceId } = {}) => {
    try { const r = await remote.phoneCtl.stop(String(deviceId || '')); return { ok: true, ...r, status: remote.status() }; }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('remote:ctlFrame', (event, { deviceId } = {}) => {
    try { return remote.phoneCtl.frame(String(deviceId || '')); }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('remote:ctlCmd', async (event, { deviceId, sid, cmd } = {}) => {
    try {
      const t = cmd && cmd.t;
      const timeout = t === 'pull' ? 45000 : t === 'apps' || t === 'push' ? 30000 : 20000;
      return await remote.phoneCtl.sendCmd(String(deviceId || ''), String(sid || ''), cmd || {}, { timeout });
    } catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('remote:ctlStatus', (event, { deviceId } = {}) => ({ ok: true, phone: remote.phoneCtl.status(deviceId ? String(deviceId) : undefined), ctl: remote.ctlView() }));
  ipcMain.handle('remote:ctlPending', () => ({ ok: true, ctl: remote.ctlView() }));
  ipcMain.handle('remote:ctlRespond', (event, { rid, allow } = {}) => remote.respondCtl(String(rid || ''), !!allow));
  ipcMain.handle('remote:ctlStopIncoming', (event, { sid } = {}) => remote.ctlStopBySid(String(sid || '')));
  ipcMain.handle('remote:ctlWake', async (event, { deviceId, mac } = {}) => {
    let m = String(mac || '').trim();
    if (!m && deviceId) {
      const d = remote.devices().find((x) => x.id === deviceId || x.name === deviceId);
      m = (d && d.mac) || '';
    }
    const r = await sendWol(m);
    if (r.ok) remote.pushLog(null, 'POST', '/wol', 200, `Ébresztő csomag elküldve: ${r.mac}`);
    return r;
  });
  /* Laptop → telefon fájlküldéshez a fájl kiválasztása (legfeljebb ~4,5 MB, hogy átférjen az átjárón). */
  ipcMain.handle('remote:ctlPickFile', async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showOpenDialog(win, { title: 'Fájl küldése a telefonnak', properties: ['openFile'] });
    if (!res || res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const abs = res.filePaths[0];
    let st;
    try { st = fs.statSync(abs); } catch (_) { return { ok: false, error: 'A fájl nem olvasható.' }; }
    if (st.size > 6 * 1024 * 1024) return { ok: false, error: 'A fájl túl nagy a vezérlésen át való küldéshez (legfeljebb kb. 4,5 MB).' };
    try { return { ok: true, name: path.basename(abs), data: fs.readFileSync(abs).toString('base64'), size: st.size }; }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  /* Telefon → laptop fájl mentése (a telefonról lekért fájl a számítógépre). */
  ipcMain.handle('remote:ctlSaveFile', async (event, { name, data } = {}) => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const res = await dialog.showSaveDialog(win, { title: 'Fájl mentése a számítógépre', defaultPath: path.join(app.getPath('downloads'), String(name || 'fajl')) });
    if (!res || res.canceled || !res.filePath) return { ok: false, canceled: true };
    try { fs.writeFileSync(res.filePath, Buffer.from(String(data || ''), 'base64')); return { ok: true, path: res.filePath }; }
    catch (err) { return { ok: false, error: (err && err.message) || String(err) }; }
  });
  ipcMain.handle('share:windows', (event, payload = {}) => {
    // A Windows megosztási felület (jobb klikk, SendTo) be- vagy kikapcsolása.
    const want = payload && payload.enabled !== false;
    if (process.platform !== 'win32') return { ok: false, error: 'A Windows megosztási felület csak Windowson érhető el.' };
    if (want && !app.isPackaged) return { ok: false, error: 'A Windows megosztási felület csak a telepített appban működik.' };
    const res = want ? winshare.install({ exePath: process.execPath, packaged: app.isPackaged }) : winshare.uninstall();
    try { store.updateSettings({ windowsShare: want }); } catch (_) { /* ignore */ }
    return { ok: !!res.ok, state: winshare.isInstalled(), error: res.error || null };
  });
  ipcMain.handle('share:pick', async () => {
    // Fájlok kiválasztása a megosztáshoz (nem kell a munkaterületen lenniük – a megosztás másolatot készít).
    try {
      const res = await dialog.showOpenDialog(mainWindow, { title: 'Fájlok kiválasztása a megosztáshoz', properties: ['openFile', 'multiSelections'] });
      if (res.canceled || !res.filePaths.length) return { ok: true, files: [] };
      const files = res.filePaths.slice(0, 10).map((fp) => { let size = 0; try { size = fs.statSync(fp).size; } catch (_) { /* ignore */ } return { name: path.basename(fp), path: fp, size }; });
      return { ok: true, files };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('chat:stop', (event, runId) => ({ ok: runner.stopRun(runId) }));
  ipcMain.handle('chat:regenerate', async (event, payload = {}) => {
    const conv = store.getConversation(payload.conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    for (const info of runner.activeRuns.values()) {
      if (info.conversationId === conv.id) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz.' };
    }
    let lastUser = -1;
    for (let i = conv.messages.length - 1; i >= 0; i--) { if (conv.messages[i].role === 'user') { lastUser = i; break; } }
    if (lastUser < 0) return { ok: false, error: 'Nincs mit újragenerálni.' };
    conv.messages = conv.messages.slice(0, lastUser + 1);
    store.saveConversation(conv);
    const started = runner.startTurn(conv.id);
    if (!started.ok) return started;
    emit('conversation:reload', { conversationId: conv.id });
    return { ok: true, runId: started.runId };
  });

  ipcMain.handle('conversation:export', async (event, { conversationId } = {}) => {
    try {
      const conv = store.getConversation(conversationId);
      if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
      const owner = conv.ownerType === 'group' ? store.getGroup(conv.ownerId) : store.getAgent(conv.ownerId);
      const ownerName = owner ? owner.name : 'Ismeretlen';
      const fmtDate = (iso) => { try { return new Intl.DateTimeFormat('hu-HU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)); } catch (_) { return iso || ''; } };
      const lines = [];
      lines.push(`# ${conv.title || 'Beszélgetés'}`);
      lines.push('');
      lines.push(`- Ügynök: **${ownerName}**${conv.ownerType === 'group' ? ' (csapat)' : owner && owner.kind ? ` (${owner.kind === 'bit' ? 'TreeBit' : 'TreeByte'})` : ''}`);
      if (Array.isArray(conv.compareAgents) && conv.compareAgents.length) {
        const names = conv.compareAgents.map((id) => store.getAgent(id)?.name).filter(Boolean);
        lines.push(`- Összehasonlítás: ${names.join(', ')}`);
      }
      lines.push(`- Létrehozva: ${fmtDate(conv.createdAt)}`);
      lines.push(`- Exportálva: ${fmtDate(store.now())}`);
      lines.push('');
      lines.push('---');
      for (const m of conv.messages || []) {
        if (m.role === 'user') {
          lines.push('', `## Te · ${fmtDate(m.createdAt)}`, '', String(m.content || '').trim() || '_(csatolmány)_');
          for (const att of (m.attachments || [])) lines.push('', `> Csatolmány: ${att.name || att.path}`);
        } else if (m.role === 'assistant') {
          const who = m.senderName || ownerName;
          lines.push('', `## ${who} · ${fmtDate(m.createdAt)}`, '', String(m.content || '').trim());
        } else if (m.role === 'activity' && m.tool) {
          lines.push('', `> Eszköz (${m.senderName || ownerName}): ${m.tool.label || m.tool.name}${m.tool.detail ? ' – ' + m.tool.detail : ''} [${m.tool.status === 'error' ? 'hiba' : m.tool.status === 'done' ? 'kész' : m.tool.status}]`);
        } else if (m.role === 'error') {
          lines.push('', `> **Hiba:** ${String(m.content || '').replace(/\n/g, ' ')}`);
        }
      }
      lines.push('');
      const md = lines.join('\n');
      const safeTitle = String(conv.title || 'beszelgetes').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'beszelgetes';
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const dir = path.join(paths.dataDir, 'exports');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${safeTitle}-${stamp}.md`);
      fs.writeFileSync(file, md, 'utf8');
      return { ok: true, path: file, chars: md.length };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('app:revealPath', async (event, target) => {
    try {
      const abs = path.resolve(String(target || ''));
      if (!isInside(abs, paths.dataDir) || !fs.existsSync(abs)) return { ok: false, error: 'Az útvonal nem nyitható meg.' };
      shell.showItemInFolder(abs);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('chat:edit', async (event, payload = {}) => {
    const conv = store.getConversation(payload.conversationId);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    for (const info of runner.activeRuns.values()) {
      if (info.conversationId === conv.id) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz.' };
    }
    const idx = conv.messages.findIndex((m) => m.id === payload.messageId && m.role === 'user');
    if (idx < 0) return { ok: false, error: 'A szerkesztendő üzenet nem található.' };
    const text = String(payload.text || '').trim();
    const existing = conv.messages[idx];
    if (!text && !(existing.attachments && existing.attachments.length)) return { ok: false, error: 'Az üzenet nem lehet üres.' };
    conv.messages[idx] = { ...existing, content: text, editedAt: store.now() };
    conv.messages = conv.messages.slice(0, idx + 1);
    store.saveConversation(conv);
    emit('conversation:reload', { conversationId: conv.id });
    const started = runner.startTurn(conv.id);
    if (!started.ok) return started;
    return { ok: true, runId: started.runId };
  });

  ipcMain.handle('conversation:setCompare', (event, { id, agentIds } = {}) => {
    const conv = store.getConversation(id);
    if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
    const ids = Array.isArray(agentIds) ? agentIds.filter((a) => typeof a === 'string' && store.getAgent(a)).slice(0, 4) : [];
    conv.compareAgents = ids;
    store.saveConversation(conv);
    emit('conversations:changed', { conversationId: conv.id });
    return { ok: true, compareAgents: ids };
  });

  /* ------------------------------ tudásbázis ----------------------------- */
  ipcMain.handle('kb:list', () => ({ ok: true, bases: kb.listBases() }));
  ipcMain.handle('kb:docs', (event, baseId) => ({ ok: true, docs: kb.listDocuments(baseId) }));
  ipcMain.handle('kb:create', (event, data = {}) => {
    try { const base = kb.createBase(data); emit('kb:changed'); return { ok: true, base, bases: kb.listBases() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('kb:update', (event, { id, patch = {} } = {}) => {
    try { const base = kb.updateBase(id, patch); emit('kb:changed'); return { ok: true, base, bases: kb.listBases() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('kb:delete', (event, id) => {
    const ok = kb.deleteBase(id);
    if (ok) emit('kb:changed');
    return { ok, bases: kb.listBases() };
  });
  ipcMain.handle('kb:addDoc', (event, data = {}) => {
    try {
      const doc = kb.addDocument({ baseId: data.baseId, title: data.title, text: data.text, source: data.source || 'beillesztett szöveg' });
      emit('kb:changed', { baseId: data.baseId });
      return { ok: true, doc, docs: kb.listDocuments(data.baseId) };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('kb:addFile', async (event, { baseId } = {}) => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Dokumentum hozzáadása a tudásbázishoz',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'Dokumentum', extensions: ['txt', 'md', 'markdown', 'json', 'csv', 'html', 'htm', 'xml', 'log', 'js', 'ts', 'py', 'yml', 'yaml', 'pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'] },
          { name: 'Szöveges fájl', extensions: ['txt', 'md', 'markdown', 'json', 'csv', 'html', 'htm', 'xml', 'log', 'js', 'ts', 'py', 'yml', 'yaml'] },
          { name: 'PDF (szkennelt is, helyi OCR-rel)', extensions: ['pdf'] },
          { name: 'Word (DOCX)', extensions: ['docx'] },
          { name: 'Kép (helyi OCR-rel)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'] }
        ]
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      const added = [];
      const ocrCfg = store.getSettings().ocr || { languages: 'eng+hun', maxPages: 8 };
      for (const fp of res.filePaths.slice(0, 20)) {
        try {
          const stat = fs.statSync(fp);
          const ext = path.extname(fp).toLowerCase();
          const image = ocr.isImage(fp);
          const rich = ext === '.pdf' || ext === '.docx' || image;
          const limit = rich ? 15_000_000 : 2_000_000;
          if (!stat.isFile() || stat.size > limit) { added.push({ name: path.basename(fp), error: `túl nagy (max ${rich ? '15' : '2'} MB)` }); continue; }
          let text;
          let ocrInfo = null;
          if (image) {
            ocrInfo = await ocr.recognizeFile(fp, { lang: ocrCfg.languages, onProgress: (p) => emit('kb:ocrProgress', { name: path.basename(fp), progress: p && p.progress }) });
            text = ocrInfo.text;
          } else if (rich) {
            text = docparse.extractText(fp).text;
            if (ext === '.pdf' && String(text || '').replace(/\s+/g, '').length < 40) {
              try {
                ocrInfo = await ocr.recognizeFile(fp, { lang: ocrCfg.languages, maxPages: ocrCfg.maxPages, onProgress: (p) => emit('kb:ocrProgress', { name: path.basename(fp), progress: p && p.progress }) });
                if (ocrInfo && ocrInfo.text) text = ocrInfo.text;
              } catch (err) { added.push({ name: path.basename(fp), error: `a PDF-ből nem sikerült szöveget kiolvasni, és az OCR sem működött: ${err.message || err}` }); continue; }
            }
          } else {
            text = fs.readFileSync(fp, 'utf8');
            if (/\.html?$/i.test(fp)) text = web.htmlToText(text);
          }
          if (!String(text || '').trim()) { added.push({ name: path.basename(fp), error: 'nem található kiolvasható szöveg (üres dokumentum vagy sikertelen OCR)' }); continue; }
          const doc = kb.addDocument({ baseId, title: path.basename(fp).replace(/\.[^.]+$/, ''), text, source: fp });
          added.push({ name: path.basename(fp), ok: true, id: doc.id, chunks: doc.chunks, ocr: ocrInfo ? { pages: ocrInfo.pages, confidence: Math.round(ocrInfo.confidence || 0), lang: ocrInfo.lang } : null });
        } catch (err) { added.push({ name: path.basename(fp), error: err.message || String(err) }); }
      }
      emit('kb:changed', { baseId });
      return { ok: true, added, docs: kb.listDocuments(baseId) };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('kb:deleteDoc', (event, { baseId, docId } = {}) => {
    const ok = kb.deleteDocument(baseId, docId);
    if (ok) emit('kb:changed', { baseId });
    return { ok, docs: kb.listDocuments(baseId) };
  });
  ipcMain.handle('kb:search', (event, payload = {}) => {
    const res = kb.search({ query: payload.query, baseIds: payload.baseIds, limit: payload.limit });
    return { ...res, formatted: kb.formatSearchResult(res) };
  });

  /* ------------------------------- fordítás ------------------------------ */
  ipcMain.handle('translate:run', async (event, payload = {}) => {
    try {
      const settings = store.getSettings();
      const provider = { ...settings.provider };
      if (payload.model && String(payload.model).trim()) provider.model = String(payload.model).trim();
      const apiKey = provider.type === 'demo' ? '' : vault.getProviderKey();
      const res = await translate.translate({ text: payload.text, targetLang: payload.targetLang, sourceLang: payload.sourceLang || 'auto', provider, apiKey, streamChat: llm.streamChat });
      return { ...res, provider: provider.type, model: res.model || provider.model || '' };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('translate:languages', () => ({ ok: true, languages: translate.LANGUAGES }));

  /* ------------------------------ WebDAV mentés -------------------------- */
  const webdavConfig = () => {
    const w = store.getSettings().webdav || {};
    return { baseUrl: w.baseUrl || '', username: w.username || '', dir: w.dir || 'TreeAI', hasPassword: vault.hasWebdavPassword() };
  };
  ipcMain.handle('webdav:get', () => ({ ok: true, config: webdavConfig() }));
  ipcMain.handle('webdav:save', (event, payload = {}) => {
    try {
      const cur = webdavConfig();
      store.updateSettings({ webdav: {
        baseUrl: String(payload.baseUrl ?? cur.baseUrl ?? '').trim(),
        username: String(payload.username ?? cur.username ?? '').trim(),
        dir: String(payload.dir ?? cur.dir ?? 'TreeAI').trim() || 'TreeAI'
      } });
      if (payload.clearPassword) vault.setWebdavPassword('');
      else if (typeof payload.password === 'string' && payload.password) vault.setWebdavPassword(payload.password);
      return { ok: true, config: webdavConfig() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('webdav:test', async (event, payload = {}) => {
    const c = webdavConfig();
    const baseUrl = String(payload.baseUrl ?? c.baseUrl ?? '').trim();
    const username = payload.username !== undefined ? String(payload.username) : c.username;
    const password = typeof payload.password === 'string' && payload.password ? payload.password : vault.getWebdavPassword();
    if (!baseUrl) return { ok: false, error: 'Add meg a WebDAV szerver címét.' };
    return webdav.testConnection({ baseUrl, username, password });
  });
  ipcMain.handle('webdav:upload', async () => {
    const c = webdavConfig();
    if (!c.baseUrl) return { ok: false, error: 'Előbb add meg és mentsd a WebDAV beállításokat.' };
    try {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const name = `treeai-mentes-${stamp}.json`;
      const bundle = webdav.createBundle(paths.dataDir, { appVersion: app.getVersion() });
      const res = await webdav.upload({ baseUrl: c.baseUrl, username: c.username, password: vault.getWebdavPassword(), dir: c.dir, name, content: JSON.stringify(bundle) });
      if (!res.ok) return res;
      return { ok: true, name, path: res.path, bytes: res.bytes, files: Object.keys(bundle.files).length, skipped: bundle.skipped };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('webdav:list', async () => {
    const c = webdavConfig();
    if (!c.baseUrl) return { ok: false, error: 'Előbb add meg a WebDAV beállításokat.', entries: [] };
    const res = await webdav.list({ baseUrl: c.baseUrl, username: c.username, password: vault.getWebdavPassword(), dir: c.dir });
    if (!res.ok) return { ...res, entries: [] };
    const entries = res.entries.filter((e) => /^treeai-mentes-.*\.json$/i.test(e.name)).sort((a, b) => String(b.modified || b.name).localeCompare(String(a.modified || a.name)));
    return { ok: true, entries };
  });
  ipcMain.handle('webdav:restore', async (event, { name } = {}) => {
    const c = webdavConfig();
    if (!c.baseUrl) return { ok: false, error: 'Előbb add meg a WebDAV beállításokat.' };
    if (!name) return { ok: false, error: 'Válassz egy mentést.' };
    const dl = await webdav.download({ baseUrl: c.baseUrl, username: c.username, password: vault.getWebdavPassword(), dir: c.dir, name });
    if (!dl.ok) return dl;
    let bundle;
    try { bundle = JSON.parse(dl.content); } catch (_) { return { ok: false, error: 'A letöltött mentés sérült (nem érvényes JSON).' }; }
    try {
      const res = webdav.restoreBundle(paths.dataDir, bundle);
      return { ok: true, ...res, createdAt: bundle.createdAt || '', name };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('app:relaunch', () => {
    setImmediate(() => { app.relaunch(); app.exit(0); });
    return { ok: true };
  });
  /* ------------------------------ Quick Chat ----------------------------- */
  ipcMain.handle('quick:init', () => quickInitPayload());
  ipcMain.handle('quick:send', async (event, payload = {}) => {
    try { return await quickSend(payload || {}); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('quick:hide', () => { if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide(); return { ok: true }; });
  ipcMain.handle('quick:show', () => { showQuickWindow(); return { ok: true }; });
  ipcMain.handle('quick:new', (event, { agentId } = {}) => {
    const agent = store.getAgent(agentId) || store.getAgent(defaultQuickAgentId());
    if (!agent) return { ok: false, error: 'Még nincs ügynök.' };
    const conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: 'Új beszélgetés' });
    quickState = { agentId: agent.id, conversationId: conv.id };
    emit('conversations:changed', { action: 'created', conversationId: conv.id });
    return { ok: true, conversationId: conv.id, agentId: agent.id };
  });
  ipcMain.handle('quick:useConversation', (event, { conversationId } = {}) => {
    const conv = store.getConversation(conversationId);
    if (!conv || conv.ownerType !== 'agent') return { ok: false, error: 'A beszélgetés nem található.' };
    quickState = { agentId: conv.ownerId, conversationId: conv.id };
    return { ok: true, state: { ...quickState } };
  });
  ipcMain.handle('quick:attach', (event, { agentId, paths } = {}) => attachPathsToAgent(agentId || quickState.agentId || defaultQuickAgentId(), paths || []));
  ipcMain.handle('quick:pick', async (event, { agentId } = {}) => {
    const owner = quickWindow && !quickWindow.isDestroyed() ? quickWindow : mainWindow;
    const res = await dialog.showOpenDialog(owner, { title: 'Fájlok csatolása', properties: ['openFile', 'multiSelections'] });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true, files: [] };
    return attachPathsToAgent(agentId || quickState.agentId || defaultQuickAgentId(), res.filePaths);
  });
  ipcMain.handle('quick:maximize', (event, { conversationId, agentId } = {}) => {
    const cid = conversationId || quickState.conversationId;
    const aid = agentId || quickState.agentId;
    if (quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible()) quickWindow.hide();
    if (cid) openConversationInMain(cid, aid);
    else if (mainWindow) {
      try { mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('quick:open', { conversationId: null, agentId: aid || '', text: '' }); } catch (_) { /* ignore */ }
    }
    return { ok: true };
  });
  ipcMain.handle('quick:minimize', () => minimizeQuickToTaskbar());
  ipcMain.handle('quick:status', () => ({ ok: true, visible: !!(quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible()), shortcut: quickShortcutRegistered }));
  /* 0.4.9: Quick Chat összecsukása – „–” gomb → lebegő kör; a körre kattintva újra megnyílik. */
  ipcMain.handle('quick:collapse', () => { try { return collapseQuickToBubble(); } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('quick:expand', () => { try { return expandFromBubble(); } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('quickbubble:down', () => {
    const w = quickBubbleWindow;
    if (!w || w.isDestroyed()) return { ok: false };
    const start = screen.getCursorScreenPoint(); const b = w.getBounds();
    if (quickBubbleDrag && quickBubbleDrag.timer) clearInterval(quickBubbleDrag.timer);
    quickBubbleDrag = { start, bx: b.x, by: b.y, moved: false, timer: null };
    quickBubbleDrag.timer = setInterval(() => {
      try {
        if (!quickBubbleDrag) return;
        const p = screen.getCursorScreenPoint();
        const dx = p.x - quickBubbleDrag.start.x; const dy = p.y - quickBubbleDrag.start.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) quickBubbleDrag.moved = true;
        if (quickBubbleDrag.moved && quickBubbleWindow && !quickBubbleWindow.isDestroyed()) quickBubbleWindow.setPosition(Math.round(quickBubbleDrag.bx + dx), Math.round(quickBubbleDrag.by + dy));
      } catch (_) { /* ignore */ }
    }, 16);
    if (quickBubbleDrag.timer.unref) quickBubbleDrag.timer.unref();
    return { ok: true };
  });
  ipcMain.handle('quickbubble:up', () => {
    const d = quickBubbleDrag; quickBubbleDrag = null;
    if (!d) return { ok: true, moved: false };
    if (d.timer) clearInterval(d.timer);
    if (d.moved) {
      try { const b = quickBubbleWindow && !quickBubbleWindow.isDestroyed() ? quickBubbleWindow.getBounds() : null; if (b) store.updateSettings({ quickBubble: { x: b.x, y: b.y } }); } catch (_) { /* ignore */ }
      return { ok: true, moved: true };
    }
    expandFromBubble();
    return { ok: true, moved: false };
  });
  ipcMain.handle('quickbubble:status', () => ({ ok: true, visible: !!(quickBubbleWindow && !quickBubbleWindow.isDestroyed() && quickBubbleWindow.isVisible()) }));
  ipcMain.handle('quickbubble:apply', () => {
    const q = quickBubbleSettings();
    if (quickBubbleWindow && !quickBubbleWindow.isDestroyed()) {
      try { quickBubbleWindow.setSize(q.size, q.size); quickBubbleWindow.setAlwaysOnTop(q.alwaysOnTop, 'floating'); positionQuickBubble(quickBubbleWindow); } catch (_) { /* ignore */ }
      try { quickBubbleWindow.webContents.send('quickbubble:state', { opacity: q.opacity, size: q.size }); } catch (_) { /* ignore */ }
    }
    return { ok: true, bubble: q };
  });

  /* ----------------------------- TreeAI Bot ------------------------------ */
  ipcMain.handle('pet:state', () => ({ ok: true, visible: !!(petWindow && !petWindow.isDestroyed() && petWindow.isVisible()), settings: botSettings() }));
  ipcMain.handle('pet:dragStart', (event, { dx, dy } = {}) => {
    if (!petWindow || petWindow.isDestroyed()) return { ok: false };
    petDrag = { dx: Math.round(Number(dx) || 0), dy: Math.round(Number(dy) || 0) };
    if (petRun) {
      petRun.flight = null; petRun.fall = null;
      if (petRun.brain) petRun.brain.dragStart(Date.now());
    }
    return { ok: true };
  });
  ipcMain.handle('pet:dragMove', (event, { screenX, screenY } = {}) => {
    if (!petWindow || petWindow.isDestroyed() || !petDrag) return { ok: false };
    const x = Math.round(Number(screenX) - petDrag.dx);
    const y = Math.round(Number(screenY) - petDrag.dy);
    if (Number.isFinite(x) && Number.isFinite(y)) { try { petWindow.setPosition(x, y); } catch (_) { /* ignore */ } }
    return { ok: true };
  });
  ipcMain.handle('pet:dragEnd', () => petDragEnded());
  ipcMain.handle('pet:toggle', () => { toggleQuickWindow(); return { ok: true }; });
  ipcMain.handle('pet:open', () => { showQuickWindow(); return { ok: true }; });
  ipcMain.handle('pet:close', () => runPetCageClose());
  /* Póz-előnézet (hibakereséshez, teszthez): ideiglenesen egy adott pózt mutat. */
  ipcMain.handle('pet:preview', (event, { pose, ms } = {}) => {
    const ok = ['stand', 'fly', 'happy', 'look', 'bump', 'scared', 'fall', 'surprised', 'blush', 'cry', 'bored'].includes(pose);
    if (!ok || !petRun || !petRun.brain) return { ok: false };
    petRun.preview = { pose, until: Date.now() + Math.max(300, Math.min(6000, Number(ms) || 1500)) };
    if (pose === 'bump') petAnim({ pose, effect: 'bump' });
    else if (pose === 'scared') petAnim({ pose, effect: 'scared' });
    else petAnim({ pose });
    return { ok: true };
  });
  ipcMain.handle('pet:status', () => {
    const st = petplatform.status();
    const brain = petRun && petRun.brain ? { state: petRun.brain.state, pose: petRun.brain.pose, targets: petRun.targets.length, targetKind: petRun.targetKind || '' } : null;
    return { ...st, brain, mode: botSettings().liveMode || 'full' };
  });
  ipcMain.handle('pet:drop', (event, { paths } = {}) => {
    const agentId = quickState.agentId || defaultQuickAgentId();
    const res = attachPathsToAgent(agentId, paths || []);
    if (res.ok) {
      quickAttachSeq += 1;
      quickPending = res.files;
      showQuickWindow();
      sendTo(quickWindow, 'quick:attachments', { files: res.files, seq: quickAttachSeq });
    }
    return res;
  });
  ipcMain.handle('pet:hide', () => {
    store.updateSettings({ bot: { enabled: false } });
    try { applyBotSettings(); } catch (_) { /* ignore */ }
    emit('settings:changed');
    return { ok: true };
  });
  ipcMain.handle('pet:menu', () => {
    if (!petWindow || petWindow.isDestroyed()) return { ok: false };
    const menu = Menu.buildFromTemplate([
      { label: 'Open TreeAI app', click: () => { try { if (!mainWindow || mainWindow.isDestroyed()) createWindow(); if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } catch (_) { /* ignore */ } } },
      { label: 'Close TreeAI Pet', click: () => { runPetCageClose().catch(() => { /* ignore */ }); } },
      { type: 'separator' },
      { label: 'Quick Chat megnyitása', click: () => toggleQuickWindow() },
      { label: 'Új beszélgetés', click: () => { quickState = { agentId: defaultQuickAgentId(), conversationId: null }; showQuickWindow(); sendTo(quickWindow, 'quick:reset', { agentId: defaultQuickAgentId() }); } },
      { type: 'separator' },
      { label: 'Beállítások…', click: () => { if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('settings:open', { tab: 'bot' }); } } }
    ]);
    menu.popup({ window: petWindow });
    return { ok: true };
  });

  /* ---------------------------- prompt-snippetek ------------------------- */
  ipcMain.handle('snippet:list', () => ({ ok: true, snippets: store.listSnippets() }));
  ipcMain.handle('snippet:create', (event, data = {}) => {
    try { return { ok: true, snippet: store.createSnippet(data), snippets: store.listSnippets() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('snippet:update', (event, { id, patch = {} } = {}) => {
    try { return { ok: true, snippet: store.updateSnippet(id, patch), snippets: store.listSnippets() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('snippet:delete', (event, id) => ({ ok: store.deleteSnippet(id), snippets: store.listSnippets() }));

  ipcMain.handle('notes:create', (event, data = {}) => {
    const note = store.createNote({ title: data.title || 'Névtelen jegyzet', body: data.body || '', folderId: data.folderId || null });
    emit('notes:changed', { action: 'created', noteId: note.id });
    return { ok: true, note };
  });
  ipcMain.handle('notes:update', (event, { id, patch = {} } = {}) => {
    const note = store.updateNote(id, patch);
    if (!note) return { ok: false, error: 'A jegyzet nem található.' };
    emit('notes:changed', { action: 'updated', noteId: id, silent: true });
    return { ok: true, note };
  });
  ipcMain.handle('notes:delete', (event, id) => {
    const ok = store.deleteNote(id);
    emit('notes:changed', { action: 'deleted' });
    return { ok };
  });
  ipcMain.handle('notes:folder:create', (event, name) => {
    const folder = store.createNoteFolder(name);
    emit('notes:changed', { action: 'folder-created' });
    return { ok: true, folder };
  });
  ipcMain.handle('notes:folder:update', (event, { id, patch } = {}) => {
    const folder = store.updateNoteFolder(id, patch);
    emit('notes:changed', { action: 'folder-updated' });
    return { ok: !!folder, folder };
  });
  ipcMain.handle('notes:folder:delete', (event, id) => {
    const ok = store.deleteNoteFolder(id);
    emit('notes:changed', { action: 'folder-deleted' });
    return { ok };
  });
  ipcMain.handle('notes:preferences', (event, patch = {}) => {
    const preferences = store.updateNotesPreferences(patch);
    emit('notes:changed', { action: 'preferences', silent: true });
    return { ok: true, preferences };
  });
  /* --------------------- Jegyzet-felhőszinkron (0.3.3) -------------------- */
  ipcMain.handle('notesSync:status', () => ({ ok: true, status: notesSync.status() }));
  ipcMain.handle('notesSync:save', (event, payload = {}) => {
    try { return { ok: true, status: notesSync.configure(payload || {}) }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: notesSync.status() }; }
  });
  ipcMain.handle('notesSync:now', async () => {
    try { return await notesSync.syncNow(); }
    catch (err) { return { ok: false, error: err.message || String(err), status: notesSync.status() }; }
  });
  /* ------------------- Chat- és beállítás-szinkron (0.3.8) ------------------- */
  ipcMain.handle('chatSync:status', () => ({ ok: true, status: chatSync.status() }));
  ipcMain.handle('chatSync:save', (event, payload = {}) => {
    try { return { ok: true, status: chatSync.configure(payload || {}) }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: chatSync.status() }; }
  });
  ipcMain.handle('chatSync:now', async () => {
    try { return await chatSync.syncNow(); }
    catch (err) { return { ok: false, error: err.message || String(err), status: chatSync.status() }; }
  });
  /* ---------------------- 0.4.7: memória-szinkron IPC --------------------- */
  ipcMain.handle('memorySync:status', () => ({ ok: true, status: memorySync.status() }));
  ipcMain.handle('memorySync:configure', (event, payload = {}) => {
    try { return { ok: true, status: memorySync.configure(payload || {}) }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: memorySync.status() }; }
  });
  ipcMain.handle('memorySync:sync', async () => {
    try { const r = await memorySync.syncNow(); return { ok: true, ...r, status: memorySync.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: memorySync.status() }; }
  });
  /* ------------------------ 0.4.7: memória IPC ---------------------------- */
  ipcMain.handle('memory:list', () => {
    try {
      const s = store.getSettings();
      return { ok: true, items: memory.listAll(), global: (s.globalMemory || []).filter((m) => m && !m.deleted), memoryAuto: s.memoryAuto !== false };
    } catch (err) { return { ok: false, error: err.message || String(err), items: [] }; }
  });
  ipcMain.handle('memory:add', (event, { scope, text, agentId } = {}) => {
    try {
      const sc = scope === 'global' ? 'global' : `agent:${agentId || (store.getAgent('bit') || {}).id || 'bit'}`;
      const item = memory.add({ scope: sc, text: String(text || ''), source: 'user' });
      if (!item) return { ok: false, error: 'A megjegyzés üres vagy megtelt a memória.' };
      emit('agents:changed'); emit('memory:changed', { action: 'added', id: item.id });
      return { ok: true, item, duplicate: !!item.duplicate };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('memory:update', (event, { id, text, scope } = {}) => {
    try {
      const item = memory.update(String(id || ''), String(text || ''), scope ? (scope === 'global' ? 'global' : (String(scope).startsWith('agent:') ? scope : `agent:${scope}`)) : '');
      if (!item) return { ok: false, error: 'Nincs ilyen memóriaelem.' };
      emit('agents:changed'); emit('memory:changed', { action: 'updated', id: item.id });
      return { ok: true, item };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('memory:remove', (event, { id, scope } = {}) => {
    try {
      const ok = memory.remove(String(id || ''), scope ? (scope === 'global' ? 'global' : (String(scope).startsWith('agent:') ? scope : `agent:${scope}`)) : '');
      if (!ok) return { ok: false, error: 'Nincs ilyen memóriaelem.' };
      emit('agents:changed'); emit('memory:changed', { action: 'removed', id });
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ----------------------- 0.4.7: Byte-csapat IPC ------------------------- */
  ipcMain.handle('team:board', () => { try { return { ok: true, board: team.board() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('team:add', (event, { title, brief, assignee } = {}) => {
    try {
      const t = String(title || '').trim();
      if (!t) return { ok: false, error: 'A feladat címe üres.' };
      const task = team.addTask({ title: t, brief: String(brief || t), assignee: String(assignee || ''), createdBy: 'user' });
      return { ok: true, task, board: team.board() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('team:assign', (event, { id, agentId } = {}) => {
    try { const t = team.assignTask(String(id || ''), String(agentId || '')); return t ? { ok: true, task: t, board: team.board() } : { ok: false, error: 'A feladat vagy a TreeByte nem található.' }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('team:run', async (event, { ids, parallel, wait } = {}) => {
    try {
      const r = await team.runBoard({ parallel: Number(parallel) || 3, ids: Array.isArray(ids) && ids.length ? ids : null, wait: wait !== false, manual: true });
      return { ok: true, ...r, board: team.board() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('team:runTask', async (event, { id } = {}) => {
    try { const r = await team.runTask(String(id || ''), { manual: true }); return { ok: !!(r && r.ok), ...r, board: team.board() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('team:remove', (event, { id } = {}) => { try { team.removeTask(String(id || '')); return { ok: true, board: team.board() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('team:clearDone', () => { try { team.clearDone(); return { ok: true, board: team.board() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });

  ipcMain.handle('settingsSync:status', () => ({ ok: true, status: settingsSync.status() }));
  ipcMain.handle('settingsSync:save', (event, payload = {}) => {
    try { return { ok: true, status: settingsSync.configure(payload || {}) }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: settingsSync.status() }; }
  });
  ipcMain.handle('settingsSync:now', async () => {
    try { return await settingsSync.syncNow(); }
    catch (err) { return { ok: false, error: err.message || String(err), status: settingsSync.status() }; }
  });
  /* ------------------- 0.4.9: beépített böngésző adattára ------------------ */
  const bdataWindow = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
  const saveTextFile = async (defaultName, content, filters) => {
    try {
      const opts = { defaultPath: path.join(app.getPath('documents'), defaultName), filters: filters || [{ name: 'Minden fájl', extensions: ['*'] }] };
      const win = bdataWindow();
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (!res || res.canceled || !res.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(res.filePath, content, 'utf8');
      return { ok: true, path: res.filePath };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  };
  ipcMain.handle('bdata:summary', () => ({ ok: true, ...browserdata.summary(), sync: browserSync.status() }));
  ipcMain.handle('bdata:settings:set', (event, patch = {}) => { try { return { ok: true, settings: browserdata.setSettings(patch || {}) }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('bdata:history:list', (event, opts = {}) => ({ ok: true, items: browserdata.listHistory(opts || {}) }));
  ipcMain.handle('bdata:history:add', (event, entry = {}) => { try { const item = browserdata.addHistory({ url: entry.url, title: entry.title, manual: entry.manual === true, at: Date.now() }); return { ok: !!item, item }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('bdata:history:remove', (event, ids) => ({ ok: true, removed: browserdata.removeHistory(ids) }));
  ipcMain.handle('bdata:history:clear', () => ({ ok: true, removed: browserdata.clearHistory() }));
  ipcMain.handle('bdata:history:export', async (event, { format = 'json' } = {}) => {
    const fmt = String(format || 'json').toLowerCase();
    const ext = fmt === 'html' ? 'html' : (fmt === 'csv' ? 'csv' : 'json');
    const stamp = new Date().toISOString().slice(0, 10);
    const content = browserdata.exportHistory(fmt);
    const res = await saveTextFile(`treeai-elozmenyek-${stamp}.${ext}`, content, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    return res.ok ? { ok: true, path: res.path, count: browserdata.listHistory({ limit: 2000 }).length } : res;
  });
  ipcMain.handle('bdata:bookmarks:list', () => ({ ok: true, items: browserdata.listBookmarks() }));
  ipcMain.handle('bdata:bookmarks:add', (event, entry = {}) => browserdata.addBookmark(entry || {}));
  ipcMain.handle('bdata:bookmarks:remove', (event, id) => ({ ok: true, removed: browserdata.removeBookmark(id) }));
  ipcMain.handle('bdata:passwords:list', () => ({ ok: true, items: browserdata.listPasswords() }));
  ipcMain.handle('bdata:passwords:add', (event, entry = {}) => browserdata.addPassword(entry || {}));
  ipcMain.handle('bdata:passwords:update', (event, { id, patch } = {}) => browserdata.updatePassword(id, patch || {}));
  ipcMain.handle('bdata:passwords:remove', (event, id) => ({ ok: true, removed: browserdata.removePassword(id) }));
  ipcMain.handle('bdata:passwords:import', (event, { text = '', path: filePath = '' } = {}) => {
    try {
      let content = String(text || '');
      if (!content && filePath) content = fs.readFileSync(filePath, 'utf8');
      if (!content) return { ok: false, error: 'Nem érkezett CSV-tartalom.' };
      return browserdata.importPasswordsCsv(content);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('bdata:passwords:importFile', async () => {
    try {
      const win = bdataWindow();
      const opts = { properties: ['openFile'], filters: [{ name: 'CSV fájl', extensions: ['csv', 'txt'] }, { name: 'Minden fájl', extensions: ['*'] }] };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (!res || res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
      const content = fs.readFileSync(res.filePaths[0], 'utf8');
      return { ...browserdata.importPasswordsCsv(content), file: path.basename(res.filePaths[0]) };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('bdata:passwords:export', async (event, { format = 'json' } = {}) => {
    const fmt = String(format || 'json').toLowerCase() === 'csv' ? 'csv' : 'json';
    const stamp = new Date().toISOString().slice(0, 10);
    const content = browserdata.exportPasswords(fmt);
    const res = await saveTextFile(`treeai-jelszavak-${stamp}.${fmt}`, content, [{ name: fmt.toUpperCase(), extensions: [fmt] }]);
    return res.ok ? { ok: true, path: res.path, count: browserdata.passwordCount() } : res;
  });
  ipcMain.handle('bdata:downloads:list', () => ({ ok: true, items: browserdata.listDownloads() }));
  ipcMain.handle('bdata:downloads:remove', (event, id) => ({ ok: true, removed: browserdata.removeDownload(id) }));
  ipcMain.handle('bdata:downloads:clear', () => ({ ok: true, removed: browserdata.clearDownloads() }));
  ipcMain.handle('bdata:downloads:open', async (event, id) => {
    try {
      const d = browserdata.listDownloads().find((x) => x.id === id);
      if (!d) return { ok: false, error: 'A letöltés nem található.' };
      if (d.path && fs.existsSync(d.path)) { const err = await shell.openPath(d.path); return err ? { ok: false, error: err } : { ok: true }; }
      if (d.path) { shell.showItemInFolder(d.path); return { ok: true, revealed: true }; }
      return { ok: false, error: 'A fájl már nincs a gépen.' };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('bdata:openPath', async (event, target) => {
    try { const err = await shell.openPath(String(target || '')); return err ? { ok: false, error: err } : { ok: true }; } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('bdata:pickDir', async () => {
    try {
      const win = bdataWindow();
      const opts = { properties: ['openDirectory', 'createDirectory'] };
      const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (!res || res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
      return { ok: true, path: res.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* A böngésző adatainak titkosított szinkronja (ugyanaz a szoba és szinkronkód, mint a jegyzeteknél). */
  ipcMain.handle('browsersync:status', () => ({ ok: true, status: browserSync.status() }));
  ipcMain.handle('browsersync:save', (event, payload = {}) => { try { return { ok: true, status: browserSync.configure(payload || {}) }; } catch (err) { return { ok: false, error: err.message || String(err), status: browserSync.status() }; } });
  ipcMain.handle('browsersync:now', async () => { try { return await browserSync.syncNow(); } catch (err) { return { ok: false, error: err.message || String(err), status: browserSync.status() }; } });
  /* 0.5.0: több adat titkosított szinkronja (ügynökök, csapat, ütemezés, figyelők, makrók, tudásbázis, feladatok, promptok, csatornák, megjelenés). */
  ipcMain.handle('moredatasync:status', () => ({ ok: true, status: moredata.status() }));
  ipcMain.handle('moredatasync:save', (event, payload = {}) => { try { return { ok: true, status: moredata.configure(payload || {}) }; } catch (err) { return { ok: false, error: err.message || String(err), status: moredata.status() }; } });
  ipcMain.handle('moredatasync:now', async () => { try { return await moredata.syncNow(); } catch (err) { return { ok: false, error: err.message || String(err), status: moredata.status() }; } });
  /* 0.5.1: a másik eszközről szinkronizált adatok (projektek, megnyitott fájlok, szerkesztő-dokumentumok,
   * visszavonás-napló, statisztika) – csak megjelenítésre, a helyi adatokat nem írják felül. */
  ipcMain.handle('moredata:foreign', () => {
    try { return { ok: true, device: moredata.DEVICE, items: moredata.foreignAll() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('task:create', (event, data = {}) => {
    const task = store.createTask({ ...data, createdBy: 'user' });
    emit('collab:changed');
    return { ok: true, task };
  });
  ipcMain.handle('task:update', (event, { id, patch = {} } = {}) => {
    const task = store.updateTask(id, patch);
    emit('collab:changed');
    return { ok: !!task, task };
  });
  ipcMain.handle('task:delete', (event, id) => {
    const ok = store.deleteTask(id);
    emit('collab:changed');
    return { ok };
  });
  ipcMain.handle('page:add', (event, data = {}) => {
    const page = store.addSharedPage({ ...data, sharedBy: 'user' });
    emit('collab:changed');
    return { ok: true, page };
  });
  ipcMain.handle('page:delete', (event, id) => {
    const ok = store.deleteSharedPage(id);
    emit('collab:changed');
    return { ok };
  });

  ipcMain.handle('files:list', (event, agentId) => {
    try { return { ok: true, files: listWorkspaceFiles(agentId), workspace: workspaceOf(agentId) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });

  /* 0.3.9 – projektek (Fájlok panel: több projekt, mappafa) */
  ipcMain.handle('projects:list', () => { try { return { ok: true, ...projects.publicState() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('projects:add', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, { title: 'Projekt mappájának kiválasztása', properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
      return projects.add(res.filePaths[0]);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('projects:addPath', async (event, { path: dir, name } = {}) => {
    try { return projects.add(dir, { name }); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('projects:remove', async (event, { id } = {}) => {
    try { return projects.remove(id); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('projects:rename', async (event, { id, name } = {}) => {
    try { return projects.rename(id, name); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('projects:setActive', async (event, { id } = {}) => {
    try { return projects.setActive(id); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('projects:tree', async (event, { id, rel, maxDepth, maxEntries, includeSkipped } = {}) => {
    try { return projects.tree(id, { rel, maxDepth, maxEntries, includeSkipped }); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('files:read', (event, { agentId, path: rel } = {}) => {
    try {
      const { ws, abs, rel: clean } = safeRel(agentId, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: 'A fájl nem található.' };
      const stat = fs.statSync(abs);
      if (!stat.isFile()) return { ok: false, error: 'Ez egy mappa.' };
      const meta = fileMeta(abs, clean);
      const ext = meta.ext;
      if (meta.kind === 'image' && stat.size <= 15 * 1024 * 1024) {
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : ext === '.svg' ? 'image/svg+xml' : ext === '.bmp' ? 'image/bmp' : 'image/jpeg';
        return { ok: true, abs, ...meta, mime, dataUrl: `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}` };
      }
      if (meta.kind === 'pdf' && stat.size <= 25 * 1024 * 1024) {
        return { ok: true, abs, ...meta, mime: 'application/pdf', dataUrl: `data:application/pdf;base64,${fs.readFileSync(abs).toString('base64')}` };
      }
      if (meta.kind === 'text' || stat.size <= 200000) {
        const buf = fs.readFileSync(abs);
        let binary = false;
        for (let i = 0; i < Math.min(buf.length, 2048); i++) if (buf[i] === 0) { binary = true; break; }
        if (!binary && stat.size <= 3 * 1024 * 1024) return { ok: true, abs, ...meta, mime: 'text/plain', text: buf.toString('utf8') };
      }
      return { ok: true, abs, ...meta };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('files:pick', async (event, agentId) => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Fájlok hozzáadása a munkaterülethez',
        properties: ['openFile', 'multiSelections']
      });
      if (res.canceled || !res.filePaths.length) return { ok: true, files: [] };
      const files = [];
      for (const src of res.filePaths) {
        try { files.push(copyFileToUploads(agentId, src)); } catch (_) { /* kihagyjuk */ }
      }
      emit('files:changed', { agentId });
      return { ok: true, files };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('files:importBuffer', (event, { agentId, name, data } = {}) => {
    try {
      const meta = importBufferToUploads(agentId, name, data);
      emit('files:changed', { agentId });
      return { ok: true, file: meta };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('files:delete', (event, { agentId, path: rel } = {}) => {
    try {
      const { abs, rel: clean } = safeRel(agentId, rel);
      if (!clean || clean === 'uploads') return { ok: false, error: 'Ez a mappa nem törölhető.' };
      if (!fs.existsSync(abs)) return { ok: false, error: 'Nincs ilyen fájl.' };
      const stat = fs.statSync(abs);
      if (stat.isDirectory()) fs.rmSync(abs, { recursive: true, force: true });
      else fs.unlinkSync(abs);
      emit('files:changed', { agentId });
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('files:open', async (event, { agentId, path: rel } = {}) => {
    try {
      const { abs } = safeRel(agentId, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: 'A fájl nem található.' };
      const err = await shell.openPath(abs);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('files:reveal', (event, { agentId, path: rel } = {}) => {
    try {
      const { abs } = safeRel(agentId, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: 'A fájl nem található.' };
      shell.showItemInFolder(abs);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, { title: 'Mappa kiválasztása', properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, path: res.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('dialog:saveText', async (event, { defaultName, content } = {}) => {
    try {
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Mentés', defaultPath: defaultName || 'jegyzet.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Szöveg', extensions: ['txt'] }]
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(res.filePath, String(content || ''), 'utf8');
      return { ok: true, path: res.filePath };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('browser:saveState', (event, { agentId, state } = {}) => {
    const agent = store.getAgent(agentId);
    if (!agent || agent.kind !== 'byte') return { ok: false };
    store.saveBrowserState(agentId, state || {});
    return { ok: true };
  });

  ipcMain.handle('browser:historyAdd', (event, { agentId, entry } = {}) => {
    const agent = store.getAgent(agentId);
    if (!agent || agent.kind !== 'byte') return { ok: false };
    store.addBrowserHistory(agentId, entry);
    return { ok: true };
  });

  ipcMain.handle('app:openDataDir', async () => {
    const err = await shell.openPath(paths.dataDir);
    return err ? { ok: false, error: err } : { ok: true };
  });

  ipcMain.handle('app:backup', async () => {
    try {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const base = path.join(paths.dataDir, 'backups');
      const dest = path.join(base, `treeai-mentes-${stamp}`);
      fs.mkdirSync(dest, { recursive: true });
      for (const entry of fs.readdirSync(paths.dataDir, { withFileTypes: true })) {
        if (entry.name === 'backups') continue;
        fs.cpSync(path.join(paths.dataDir, entry.name), path.join(dest, entry.name), { recursive: true });
      }
      return { ok: true, path: dest };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  ipcMain.handle('app:openExternal', async (event, url) => {
    try {
      const u = new URL(String(url));
      if (!['http:', 'https:', 'mailto:'].includes(u.protocol)) return { ok: false, error: 'Nem engedélyezett hivatkozás.' };
      await shell.openExternal(u.toString());
      return { ok: true };
    } catch (err) { return { ok: false, error: 'Érvénytelen URL.' }; }
  });

  ipcMain.handle('rpc:reply', (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return { ok: false };
    const p = pendingRpc.get(payload.requestId);
    if (!p) return { ok: false };
    clearTimeout(p.timer);
    pendingRpc.delete(payload.requestId);
    if (payload.error) p.reject(new Error(payload.error));
    else p.resolve(payload.result);
    return { ok: true };
  });

  /* --------------------------------- MCP -------------------------------- */
  ipcMain.handle('mcp:list', () => mcp.publicState());
  ipcMain.handle('mcp:add', async (event, data = {}) => {
    try { return { ok: true, server: await mcp.addServer(data), state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:update', async (event, payload = {}) => {
    try { return { ok: true, server: await mcp.updateServer(payload.id, payload.patch || payload), state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:delete', async (event, id) => {
    try { await mcp.deleteServer(id); return { ok: true, state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:reconnect', async (event, id) => {
    try { await mcp.connect(id); return { ok: true, state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err), state: mcp.publicState() }; }
  });
  ipcMain.handle('mcp:disconnect', async (event, id) => {
    try { await mcp.disconnect(id); return { ok: true, state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:refresh', () => mcp.publicState());
  /* ------------------------------ MCP katalógus -------------------------- */
  ipcMain.handle('mcp:catalog', (event, opts = {}) => {
    try { return { ok: true, ...mcpCatalog.list(opts || {}), categories: mcpCatalog.categories(), stats: mcpCatalog.stats() }; }
    catch (err) { return { ok: false, error: err.message || String(err), items: [], total: 0, categories: [], stats: mcpCatalog.stats() }; }
  });
  ipcMain.handle('mcp:catalog:add', async (event, { id, name, env, headers, placeholders } = {}) => {
    try {
      const input = mcpCatalog.toServerInput(id, { name, env: env || {}, headers: headers || {}, placeholders: placeholders || {} });
      return { ok: true, server: await mcp.addServer(input), state: mcp.publicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:catalog:stats', () => ({ ok: true, ...mcpCatalog.stats(), categories: mcpCatalog.categories() }));
  /* --------------------------- Connectors (távoli MCP) --------------------- */
  ipcMain.handle('mcp:connectors', (event, opts = {}) => {
    try {
      const res = connectors.list(opts || {});
      return { ok: true, ...res, categories: connectors.categories(), families: connectors.families(), stats: connectors.stats(), builtinGoogle: { available: mcp.hasBuiltinGoogleClient() } };
    } catch (err) {
      return { ok: false, error: err.message || String(err), items: [], total: 0, categories: [], families: [], stats: { total: 0, categories: [], families: [] }, builtinGoogle: { available: false } };
    }
  });
  ipcMain.handle('mcp:connectors:stats', () => ({ ok: true, ...connectors.stats() }));
  ipcMain.handle('mcp:connectors:connect', async (event, payload = {}) => {
    const id = String(payload.id || '');
    const apiKey = payload.apiKey ? String(payload.apiKey) : '';
    try {
      const conn = connectors.get(id);
      if (!conn) throw new Error('Nincs ilyen connector a katalógusban.');
      const existing = (mcp.publicState().servers || []).find((s) => s.connectorId === id);
      let server;
      if (existing) {
        const patch = connectors.toServerInput(id);
        if (apiKey) patch.apiKey = apiKey;
        server = await mcp.updateServer(existing.id, patch);
      } else {
        const input = connectors.toServerInput(id);
        if (apiKey) input.apiKey = apiKey;
        server = await mcp.addServer(input);
      }
      if (conn.auth === 'oauth') {
        // Saját kliens-azonosító csak akkor kell, ha nincs beépített kliens (pl. Google) és a felhasználó
        // sem adott meg sajátot. Ha a beépített Google kliens megvan, a bejelentkezés automatikus.
        const builtinOk = conn.builtinClient === 'google' && mcp.hasBuiltinGoogleClient();
        const hasOwnClient = !!(server && server.auth && server.auth.clientId);
        if (conn.manualClient && !hasOwnClient && !builtinOk) {
          return { ok: false, code: 'no-client', serverId: server.id, state: mcp.publicState(),
            error: 'Ehhez a szerverhez saját kliens-azonosító kell. Nyisd meg a szerver beállításait, és add meg a kliens-azonosítót (és ha van, a titkot).' };
        }
        const res = await mcp.login(server.id, {
          onAuthUrl: (url) => { try { event.sender.send('mcp:auth-url', { id: server.id, connectorId: id, url }); } catch (_) { /* ablak közben bezárult */ } }
        });
        return { ok: true, serverId: server.id, ...res, state: mcp.publicState() };
      }
      try { await mcp.connect(server.id); } catch (_) { /* az állapot a state-ben látszik */ }
      return { ok: true, serverId: server.id, state: mcp.publicState() };
    } catch (err) {
      return { ok: false, error: err.message || String(err), code: (err && err.code) || '', state: mcp.publicState() };
    }
  });
  ipcMain.handle('mcp:login', async (event, id) => {
    try {
      const res = await mcp.login(id, {
        onAuthUrl: (url) => { try { event.sender.send('mcp:auth-url', { id, url }); } catch (_) { /* ablak bezárult */ } }
      });
      return { ok: true, ...res, state: mcp.publicState() };
    } catch (err) {
      return { ok: false, error: err.message || String(err), code: (err && err.code) || '', state: mcp.publicState() };
    }
  });
  ipcMain.handle('mcp:cancelLogin', (event, id) => {
    try { return { ok: true, cancelled: mcp.cancelLogin(id), state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('mcp:logout', async (event, id) => {
    try { await mcp.logout(id); return { ok: true, state: mcp.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err), state: mcp.publicState() }; }
  });

  /* -------------------------------- Fiók --------------------------------- */
  ipcMain.handle('account:status', () => account.status());
  ipcMain.handle('account:signUp', async (event, { email, password } = {}) => {
    try { const res = await account.signUp(email, password); return { ok: true, ...res, status: account.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: account.status() }; }
  });
  ipcMain.handle('account:signIn', async (event, { email, password } = {}) => {
    try { const res = await account.signIn(email, password); return { ok: true, ...res, status: account.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: account.status() }; }
  });
  ipcMain.handle('account:resetPassword', async (event, { email } = {}) => {
    try { const res = await account.sendPasswordReset(email); return { ok: true, ...res }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('account:google', async () => {
    try { const res = await account.signInWithGoogle(); return { ok: true, ...res, status: account.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: account.status() }; }
  });
  ipcMain.handle('account:cancelGoogle', () => { account.cancelGoogle(); return { ok: true }; });
  ipcMain.handle('account:refresh', async () => {
    try { await account.refreshSession(); return { ok: true, status: account.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: account.status() }; }
  });
  ipcMain.handle('account:signOut', () => { account.signOut(); return { ok: true, status: account.status() }; });
  ipcMain.handle('account:check', async () => {
    try { return { ok: true, ...(await account.checkConnection()), status: account.status() }; }
    catch (err) { return { ok: false, error: err.message || String(err), status: account.status() }; }
  });

  /* ------------------------- beszélgetés-keresés -------------------------- */
  ipcMain.handle('search:conversations', (event, payload = {}) => {
    try { return searchConversations(payload); }
    catch (err) { return { ok: false, error: err.message || String(err), hits: [] }; }
  });

  /* ----------------------- Fájltudás (közös fájltár) --------------------- */
  ipcMain.handle('fk:list', () => ({ ok: true, files: safeFkList() }));
  ipcMain.handle('fk:search', (event, { query } = {}) => {
    try { return { ok: true, hits: fk.search(query || '', 40) }; }
    catch (err) { return { ok: false, error: err.message || String(err), hits: [] }; }
  });
  ipcMain.handle('fk:read', (event, { path: rel } = {}) => {
    try { return { ok: true, file: fk.read(rel) }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:save', (event, { path: rel, content } = {}) => {
    try {
      const file = fk.write(rel, content);
      emit('fk:changed', { action: 'saved', path: file.path });
      return { ok: true, file, files: safeFkList() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:create', (event, { name, content } = {}) => {
    try {
      const file = fk.create(name, content || '');
      emit('fk:changed', { action: 'created', path: file.path });
      return { ok: true, file, files: safeFkList() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:import', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Fájlok feltöltése a Fájltudásba',
        properties: ['openFile', 'multiSelections']
      });
      if (res.canceled || !res.filePaths.length) return { ok: true, canceled: true, files: [] };
      const files = fk.importPaths(res.filePaths);
      emit('fk:changed', { action: 'imported' });
      return { ok: true, files, all: safeFkList() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:importBuffer', (event, { name, data } = {}) => {
    try {
      const file = fk.importBuffer(name, data);
      emit('fk:changed', { action: 'imported', path: file.path });
      return { ok: true, file, files: safeFkList() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:delete', (event, { path: rel } = {}) => {
    try {
      fk.remove(rel);
      emit('fk:changed', { action: 'deleted', path: rel });
      return { ok: true, files: safeFkList() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:open', async (event, { path: rel } = {}) => {
    try {
      const { abs } = fk.resolve(rel);
      if (!fs.existsSync(abs)) return { ok: false, error: 'A fájl nem található.' };
      const err = await shell.openPath(abs);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('fk:reveal', (event, { path: rel } = {}) => {
    try {
      const { abs } = fk.resolve(rel);
      if (!fs.existsSync(abs)) return { ok: false, error: 'A fájl nem található.' };
      shell.showItemInFolder(abs);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* --------------------------- Szerkesztő („+ File”) ---------------------- */
  // A dokumentumok a főfolyamatban élnek; itt csak továbbadjuk a kéréseket és értesítjük a felületet.
  ipcMain.handle('editor:list', () => ({ ok: true, ...editorPublicState() }));
  ipcMain.handle('editor:get', (event, { id } = {}) => {
    try {
      const doc = editor.get(id);
      if (!doc) return { ok: false, error: 'Nincs ilyen dokumentum a szerkesztőben.' };
      return { ok: true, doc, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:create', (event, { name, content, path: target } = {}) => {
    try {
      const doc = editor.create({ name, content, path: target });
      emit('editor:changed', { reason: 'create', docId: doc.id, doc });
      return { ok: true, doc, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:open', (event, { path: target } = {}) => {
    try {
      const res = editor.open(target);
      if (!res.alreadyOpen) emit('editor:changed', { reason: 'open', docId: res.doc.id, doc: res.doc });
      return { ok: true, doc: res.doc, alreadyOpen: res.alreadyOpen, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:input', (event, { id, content, coalesce } = {}) => {
    try {
      const res = editor.setContent(id, content, { coalesce: coalesce !== false });
      if (res.changed) emit('editor:changed', { reason: 'input', docId: id });
      return { ok: true, changed: res.changed, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:undo', (event, { id } = {}) => {
    try {
      const res = editor.undo(id);
      if (res.changed) emit('editor:changed', { reason: 'undo', docId: id, doc: res.doc });
      return { ok: true, ...res, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:redo', (event, { id } = {}) => {
    try {
      const res = editor.redo(id);
      if (res.changed) emit('editor:changed', { reason: 'redo', docId: id, doc: res.doc });
      return { ok: true, ...res, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:save', (event, { id, force } = {}) => {
    try {
      const res = editor.save(id, { force: !!force });
      if (res.ok) emit('editor:changed', { reason: 'save', docId: id, doc: res.doc });
      return { ...res, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:saveAs', (event, { id, path: target, force } = {}) => {
    try {
      const res = editor.saveAs(id, target, { force: !!force });
      if (res.ok) emit('editor:changed', { reason: 'save', docId: id, doc: res.doc });
      return { ...res, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:reload', (event, { id } = {}) => {
    try {
      const res = editor.reload(id);
      if (res.ok) emit('editor:changed', { reason: 'reload', docId: id, doc: res.doc });
      return { ...res, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:close', (event, { id } = {}) => {
    try {
      const res = editor.close(id);
      if (res.ok) emit('editor:changed', { reason: 'close', docId: id });
      return { ok: true, ...editorPublicState() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:reveal', (event, { id } = {}) => {
    try {
      const doc = editor.get(id);
      if (!doc || !doc.path) return { ok: false, error: 'A dokumentumnak még nincs útvonala (még nincs mentve).' };
      if (!fs.existsSync(doc.path)) return { ok: false, error: 'A fájl még nincs a lemezen. Mentsd el előbb.' };
      shell.showItemInFolder(doc.path);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:pickSave', async (event, { id } = {}) => {
    try {
      const res = await dialog.showSaveDialog(mainWindow, { title: 'Mentés másként', defaultPath: editor.suggestPath(id), buttonLabel: 'Mentés' });
      if (res.canceled || !res.filePath) return { ok: true, canceled: true };
      return { ok: true, canceled: false, path: res.filePath };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('editor:pickOpen', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, { title: 'Fájl megnyitása a szerkesztőben', defaultPath: editor.defaultDir(), properties: ['openFile'] });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
      return { ok: true, canceled: false, path: res.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ---------------------- Fájlmegnyitó (0.3.4) -------------------------- */
  ipcMain.handle('opener:list', () => ({ ok: true, ...fileopen.publicState() }));
  ipcMain.handle('opener:openPath', async (event, { path: target } = {}) => {
    try {
      const res = await fileopen.openPath(target);
      if (res && res.editor && res.doc) emit('editor:changed', { reason: 'open', docId: res.doc.id, doc: res.doc });
      // 0.4.2: .treedocs / .treeslides – a stúdió importálta, a panel a stúdiót nyitja meg.
      if (res && res.ok && res.kind === 'studio') return res;
      if (res && res.ok && !res.editor) emit('opener:changed', { reason: 'open', docId: res.doc.id });
      return res;
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:pickOpen', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Fájl megnyitása a TreeAI-val',
        properties: ['openFile', 'multiSelections']
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
      return { ok: true, canceled: false, paths: res.filePaths };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:get', (event, { id } = {}) => {
    try {
      const doc = fileopen.get(id);
      return doc ? { ok: true, doc } : { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:save', (event, { id, force } = {}) => {
    try { return fileopen.save(id, { force: !!force }); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:saveAs', (event, { id, path: target, force } = {}) => {
    try { return fileopen.saveAs(id, target, { force: !!force }); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:pickSave', async (event, { id } = {}) => {
    try {
      const doc = fileopen.get(id);
      const res = await dialog.showSaveDialog(mainWindow, { title: 'Mentés másként', defaultPath: doc && doc.path ? doc.path : undefined, buttonLabel: 'Mentés' });
      if (res.canceled || !res.filePath) return { ok: true, canceled: true };
      return { ok: true, canceled: false, path: res.filePath };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:setText', (event, { id, text } = {}) => {
    try { return fileopen.setText(id, text); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:setDocHtml', (event, { id, html } = {}) => {
    try { return fileopen.setDocHtml(id, html); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:setCell', (event, payload = {}) => {
    try { return fileopen.setCell(payload.id, payload); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:setSheetText', (event, payload = {}) => {
    try { return fileopen.setSheetText(payload.id, payload); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:updateSlideBody', (event, payload = {}) => {
    try { return fileopen.updateSlideBody(payload.id, payload); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:extract', async (event, { id, destDir, entries } = {}) => {
    try { return await fileopen.extract(id, destDir, entries); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:pickFolder', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, { title: 'Kibontás helye', properties: ['openDirectory', 'createDirectory'] });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
      return { ok: true, canceled: false, path: res.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:openEntry', async (event, { id, entry } = {}) => {
    try {
      const res = await fileopen.openEntry(id, entry);
      if (res && res.editor && res.doc) emit('editor:changed', { reason: 'open', docId: res.doc.id, doc: res.doc });
      return res;
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:arcOp', async (event, { id, op, args } = {}) => {
    try { return await fileopen.arcOp(id, op, args || {}); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:pdfOp', async (event, { id, op, args } = {}) => {
    try { return await fileopen.pdfOp(id, op, args || {}); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:pickImage', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Kép beszúrása a PDF-be',
        properties: ['openFile'],
        filters: [{ name: 'Kép', extensions: ['png', 'jpg', 'jpeg'] }]
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: true, canceled: true };
      return { ok: true, canceled: false, path: res.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:close', (event, { id } = {}) => {
    try { return fileopen.close(id); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:reveal', (event, { id } = {}) => {
    try {
      const doc = fileopen.get(id);
      if (!doc || !doc.path) return { ok: false, error: 'A fájlnak nincs útvonala.' };
      if (fs.existsSync(doc.path)) shell.showItemInFolder(doc.path);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:openExternal', async (event, { id } = {}) => {
    try {
      const doc = fileopen.get(id);
      if (!doc || !doc.path) return { ok: false, error: 'A fájlnak nincs útvonala.' };
      const err = await shell.openPath(doc.path);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ---- Előnézet: helyi statikus kiszolgáló (csak 127.0.0.1) ---- */
  const previewTargetPath = ({ id, path: p } = {}) => {
    if (p) return p;
    const doc = id ? fileopen.get(id) : null;
    return doc && (doc.path || doc.sourcePath || doc.archivePath) ? (doc.path || doc.sourcePath || doc.archivePath) : null;
  };
  ipcMain.handle('preview:file', async (event, args = {}) => {
    try {
      const target = previewTargetPath(args);
      if (!target) return { ok: false, error: 'A megnyitott fájlnak nincs lemezútvonala, ezért nem nézhető elő.' };
      return await preview.previewFile(target);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('preview:project', async (event, args = {}) => {
    try {
      const target = previewTargetPath(args);
      if (!target) return { ok: false, error: 'A megnyitott fájlnak nincs lemezútvonala, ezért a projekt nem nézhető elő.' };
      return await preview.previewProject(target);
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('preview:live', async (event, args = {}) => {
    try { return await preview.previewLive(args || {}); }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('preview:kind', async (event, { name } = {}) => ({ ok: true, kind: preview.kindOfName(String(name || '')) }));
  ipcMain.handle('preview:openExternal', async (event, { url } = {}) => {
    try {
      const u = String(url || '');
      if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(u)) return { ok: false, error: 'Csak a helyi előnézeti cím nyitható meg a rendszer böngészőjében.' };
      await shell.openExternal(u);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('opener:ocr', async (event, { id } = {}) => {
    try {
      const doc = fileopen.get(id);
      if (!doc || !doc.path) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
      if (!['pdf', 'image'].includes(doc.kind)) return { ok: false, error: 'Az OCR csak PDF-hez és képhez használható.' };
      const s = store.getSettings();
      const cfg = s.ocr || { languages: 'eng+hun', maxPages: 8 };
      const out = await ocr.recognizeFile(doc.path, { lang: cfg.languages, maxPages: cfg.maxPages, onProgress: (p) => emit('ocr:progress', { name: doc.name, progress: p && p.progress, status: p && p.status }) });
      fileopen.setOcrText(id, out.text, out);
      return { ok: true, text: out.text, pages: out.pages, confidence: Math.round(out.confidence || 0), lang: out.lang };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* --------------- Fájlkártyák a chatben (mentés a gépre, mappa) ---------- */
  function chatFileSource(f = {}) {
    const kind = f.kind;
    if (kind === 'editor') {
      const doc = editor.get(f.docId);
      if (!doc) throw new Error('A dokumentum már nincs megnyitva a szerkesztőben.');
      return { buf: Buffer.from(String(doc.content || ''), 'utf8'), name: doc.name || 'dokumentum.txt', diskPath: doc.path || null };
    }
    if (kind === 'opener') {
      const doc = fileopen.get(f.docId);
      if (!doc || !doc.path) throw new Error('A megnyitott fájl már nincs megnyitva.');
      if (!fs.existsSync(doc.path)) throw new Error('A megnyitott fájl nem található a lemezen.');
      return { buf: fs.readFileSync(doc.path), name: doc.name || path.basename(doc.path), diskPath: doc.path };
    }
    if (kind === 'fk') {
      const { abs } = fk.resolve(f.path);
      if (!fs.existsSync(abs)) throw new Error('A fájl nem található a Fájltudásban.');
      return { buf: fs.readFileSync(abs), name: path.basename(abs), diskPath: abs };
    }
    const ws = store.workspaceDir(f.agentId);
    const abs = path.isAbsolute(String(f.path || '')) ? String(f.path) : path.resolve(ws, String(f.path || ''));
    if (!f.path || !fs.existsSync(abs)) throw new Error('A fájl nem található a munkaterületen.');
    return { buf: fs.readFileSync(abs), name: path.basename(abs), diskPath: abs };
  }
  ipcMain.handle('chatfile:saveAs', async (event, f = {}) => {
    try {
      const src = chatFileSource(f);
      const res = await dialog.showSaveDialog(mainWindow, { title: 'Fájl mentése a gépre', defaultPath: path.join(app.getPath('documents'), f.name || src.name || 'fajl.txt'), buttonLabel: 'Mentés' });
      if (res.canceled || !res.filePath) return { ok: true, canceled: true };
      fs.writeFileSync(res.filePath, src.buf);
      return { ok: true, canceled: false, savedPath: res.filePath };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  // A Quick Chat fájlkártyájáról: a főablakban nyissa meg a fájlt a megfelelő nézetben.
  ipcMain.handle('chatfile:open', (event, f = {}) => {
    try {
      chatFileSource(f); // ellenőrzés: a fájl még létezik
      if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: 'A főablak nincs megnyitva.' };
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
      const view = f.kind === 'editor' ? 'editor' : f.kind === 'fk' ? 'fk' : 'files';
      mainWindow.webContents.send('chatfile:open', { view, kind: f.kind || 'workspace', path: f.path || null, docId: f.docId || null, agentId: f.agentId || null, name: f.name || '' });
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('chatfile:reveal', (event, f = {}) => {
    try {
      const src = chatFileSource(f);
      if (!src.diskPath || !fs.existsSync(src.diskPath)) return { ok: false, error: 'A fájl még nincs a lemezen – előbb mentsd el.' };
      shell.showItemInFolder(src.diskPath);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ------------------------------ Csatornák ------------------------------ */
  ipcMain.handle('channels:list', () => channels.publicState());
  ipcMain.handle('channels:add', (event, data = {}) => {
    try { return { ok: true, channel: channels.addChannel(data), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('channels:update', (event, { id, patch } = {}) => {
    try { return { ok: true, channel: channels.updateChannel(id, patch || {}), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('channels:delete', (event, id) => {
    try { return { ok: true, ...channels.deleteChannel(id), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('channels:toggle', (event, { id, enabled } = {}) => {
    try { return { ok: true, channel: channels.updateChannel(id, { enabled: !!enabled }), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('channels:test', async (event, id) => {
    try { return { ok: true, ...(await channels.testChannel(id)), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('channels:simulate', async (event, { id, text, chatId, senderName } = {}) => {
    try { return { ok: true, ...(await channels.simulate(id, { text, chatId, senderName })), state: channels.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err), state: channels.publicState() }; }
  });

  /* ------------------------------ Helyi OCR ------------------------------ */
  ipcMain.handle('ocr:status', () => {
    const s = store.getSettings();
    return { ok: true, engine: 'tesseract.js', languages: (s.ocr && s.ocr.languages) || 'eng+hun', maxPages: (s.ocr && s.ocr.maxPages) || 8, langs: ocr.LANGS, imageExt: ocr.IMAGE_EXT, pdfExt: ocr.PDF_EXT };
  });
  ipcMain.handle('ocr:file', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Szöveg kiolvasása képből vagy PDF-ből (helyi OCR)',
        properties: ['openFile'],
        filters: [
          { name: 'Kép vagy PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'pdf'] },
          { name: 'PDF', extensions: ['pdf'] },
          { name: 'Kép', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'] }
        ]
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      const fp = res.filePaths[0];
      const s = store.getSettings();
      const cfg = s.ocr || { languages: 'eng+hun', maxPages: 8 };
      const t0 = Date.now();
      const out = await ocr.recognizeFile(fp, { lang: cfg.languages, maxPages: cfg.maxPages, onProgress: (p) => emit('ocr:progress', { name: path.basename(fp), progress: p && p.progress, status: p && p.status }) });
      return { ok: true, name: path.basename(fp), text: out.text, pages: out.pages, confidence: Math.round(out.confidence || 0), lang: out.lang, ms: Date.now() - t0 };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* --------------------------- Beszédleírás (STT) ------------------------ */
  // 0.7.1: három útvonal – saját kulcs (vault) → beépített Cloudflare Workers AI (build titkai) →
  // a Modell fül szolgáltatójának kulcsa. A beépített kulcs soha nem kerül beállításba, szinkronba, naplóba.
  const speechCtx = (s) => ({
    provider: s.provider,
    apiKey: s.provider && s.provider.type === 'demo' ? '' : vault.getProviderKey(),
    speech: s.speech,
    ownKey: vault.getSpeechKey(),
    ownBaseUrl: (s.speech && s.speech.sttBaseUrl) || ''
  });
  ipcMain.handle('speech:status', () => {
    const s = store.getSettings();
    return { ok: true, ...speech.status(speechCtx(s)), hasOwnKey: vault.hasSpeechKey() };
  });
  ipcMain.handle('speech:transcribe', async (event, payload = {}) => {
    try {
      const s = store.getSettings();
      const res = await speech.transcribe({ audio: payload.audio, mime: payload.mime, language: payload.language || 'hu' }, speechCtx(s));
      return res;
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  // A felhasználó saját beszédleírás-kulcsa (bármely OpenAI-kompatibilis végpont + kulcs). A kulcs a
  // titkos tárolóba (vault) kerül, a felület soha nem kapja vissza; a végpont a beállításokba.
  ipcMain.handle('speech:set-key', (event, payload = {}) => {
    try {
      const key = String(payload.key || '').trim();
      if (!key) return { ok: false, error: 'Írd be a saját beszédleírás-kulcsot.' };
      if (key.length > 400) return { ok: false, error: 'A kulcs túl hosszú.' };
      vault.setSpeechKey(key);
      const base = String(payload.baseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
      store.updateSettings({ speech: { sttBaseUrl: base } });
      if (payload.model !== undefined) store.updateSettings({ speech: { sttModel: String(payload.model || '').trim() || 'whisper-1' } });
      emit('settings:changed');
      const s = store.getSettings();
      return { ok: true, ...speech.status(speechCtx(s)), hasOwnKey: vault.hasSpeechKey(), settings: publicSettings() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('speech:clear-key', () => {
    try {
      vault.setSpeechKey('');
      emit('settings:changed');
      const s = store.getSettings();
      return { ok: true, ...speech.status(speechCtx(s)), hasOwnKey: false, settings: publicSettings() };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ------------------------- TreeAI Live (0.7.0) ------------------------- */
  // A hívás naplója a chatben: rövid info-üzenet („TreeAI Live hívás indult / vége · 02:13”).
  // Ugyanúgy mentődik a beszélgetésbe, és a chat-szinkronnal is átmegy a másik eszközre.
  ipcMain.handle('live:log', async (event, payload = {}) => {
    try {
      const conv = store.getConversation(payload.conversationId);
      if (!conv) return { ok: false, error: 'A beszélgetés nem található.' };
      const text = String(payload.text || '').trim().slice(0, 300);
      if (!text) return { ok: false, error: 'Üres naplóbejegyzés.' };
      const msg = { id: store.uid('msg'), role: 'info', content: text, createdAt: store.now(), meta: { live: true, ...(payload.meta && typeof payload.meta === 'object' ? payload.meta : {}) } };
      conv.messages.push(msg);
      conv.updatedAt = store.now();
      store.saveConversation(conv);
      emit('message:added', { conversationId: conv.id, message: msg });
      return { ok: true, message: msg };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ------------------------------ Statisztika ---------------------------- */
  ipcMain.handle('stats:get', () => {
    try {
      /* 0.5.1: a másik eszköz (pl. a telefon) saját statisztikája is – eszközönként külön, nem összeadva. */
      let others = [];
      try {
        others = (moredata.foreignList('stats') || []).map((r) => ({ id: r.id, updatedAt: r.updatedAt, ...(r.data || {}) })).filter((o) => o && o.device && o.device !== moredata.DEVICE);
      } catch (_) { others = []; }
      return { ok: true, stats: stats.collect(), others };
    }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* --------------------------- Automatikus frissítés --------------------- */
  ipcMain.handle('update:status', () => ({ ok: true, ...updater.publicStatus() }));
  ipcMain.handle('update:check', async () => updater.check({ manual: true }));
  ipcMain.handle('update:download', async () => updater.download());
  ipcMain.handle('update:install', () => updater.install());

  /* ------------------------------ Helyadat ------------------------------- */
  ipcMain.handle('place:state', () => place.publicState());
  ipcMain.handle('place:setEnabled', async (event, enabled) => { try { return await place.setEnabled(!!enabled); } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('place:setMode', async (event, mode) => { try { return await place.setMode(mode); } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('place:detect', async () => { try { const r = await place.detect(); return { ...r, state: place.publicState() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('place:setManual', async (event, query) => { try { const r = await place.setManual(query); return { ...r, state: place.publicState() }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });
  ipcMain.handle('place:clear', async () => { try { const st = await place.clearPlace(); return { ok: true, state: st }; } catch (err) { return { ok: false, error: err.message || String(err) }; } });

  /* --------------------------- Ütemezett feladatok ---------------------- */
  ipcMain.handle('schedule:list', () => scheduler.publicState());
  ipcMain.handle('schedule:add', (event, data = {}) => {
    try { return { ok: true, task: scheduler.addTask(data), state: scheduler.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('schedule:update', (event, payload = {}) => {
    try { return { ok: true, task: scheduler.updateTask(payload.id, payload.patch || payload), state: scheduler.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('schedule:delete', (event, id) => {
    try { scheduler.deleteTask(id); return { ok: true, state: scheduler.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('schedule:run', async (event, id) => {
    try { return { ok: true, result: await scheduler.runNow(id), state: scheduler.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err), state: scheduler.publicState() }; }
  });

  /* ------------------- Automatizálás: háttérfeladatok (0.3.0) ------------ */
  ipcMain.handle('jobs:list', () => ({ ok: true, state: jobs.publicState() }));
  ipcMain.handle('jobs:resume', (event, { id, answer } = {}) => {
    try { return { ...jobs.resume(id, { answer }), state: jobs.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('jobs:cancel', (event, id) => {
    try { return { ...jobs.cancel(id), state: jobs.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('jobs:remove', (event, id) => {
    try { return { ...jobs.remove(id), state: jobs.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ------------------------------ Makrók -------------------------------- */
  ipcMain.handle('macros:list', () => ({ ok: true, state: macros.publicState() }));
  ipcMain.handle('macros:record:start', (event, { conversationId, name, description, agentId } = {}) => {
    try { return { ...macros.startRecording(conversationId, { name, description, agentId }), state: macros.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('macros:record:stop', (event, { conversationId, name, save = true } = {}) => {
    try { return { ...macros.stopRecording(conversationId, { name, save }), state: macros.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('macros:update', (event, { id, patch } = {}) => {
    try { return { ...macros.update(id, patch || {}), state: macros.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('macros:delete', (event, id) => {
    try { return { ...macros.remove(id), state: macros.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('macros:run', async (event, { id, conversationId } = {}) => {
    try {
      const macro = macros.find(id);
      if (!macro) return { ok: false, error: 'Nincs ilyen makró.' };
      let conv = conversationId ? store.getConversation(conversationId) : null;
      if (!conv || conv.ownerType !== 'agent') {
        const agent = store.getAgent(macro.agentId) || store.getAgent('byte') || store.listAgents()[0];
        if (!agent) return { ok: false, error: 'Még nincs ügynök.' };
        conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: `Makró: ${macro.name}`.slice(0, 80) });
        emit('conversations:changed', { action: 'created', conversationId: conv.id });
      }
      const res = await deliverMessage(conv, { text: `Futtasd a(z) „${macro.name}” makrót.` });
      if (!res.ok) return res;
      return { ok: true, conversationId: conv.id, runId: res.runId, message: res.message };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ----------------------------- Visszavonás ---------------------------- */
  ipcMain.handle('undo:list', () => ({ ok: true, state: undo.publicState() }));
  ipcMain.handle('undo:revert', (event, id) => {
    try { return { ...undo.revert(id), state: undo.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('undo:revertLast', (event, opts = {}) => {
    try { return { ...undo.revertLast(opts || {}), state: undo.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });

  /* ---------------------------- Mappa-figyelők -------------------------- */
  ipcMain.handle('watchers:list', () => ({ ok: true, state: watchers.publicState() }));
  ipcMain.handle('watchers:add', (event, data = {}) => {
    try { return { ...watchers.add(data), state: watchers.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('watchers:update', (event, { id, patch } = {}) => {
    try { return { ...watchers.update(id, patch || {}), state: watchers.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('watchers:toggle', (event, { id, enabled } = {}) => {
    try { return { ...watchers.toggle(id, enabled), state: watchers.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('watchers:remove', (event, id) => {
    try { return { ...watchers.remove(id), state: watchers.publicState() }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('watchers:pick-folder', async () => {
    try {
      const r = await dialog.showOpenDialog(mainWindow || undefined, { title: 'Válassz egy mappát a figyeléshez', properties: ['openDirectory', 'createDirectory'] });
      if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
      return { ok: true, folder: r.filePaths[0] };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('watchers:scan', async (event, id) => {
    try {
      let res;
      if (id) { const w = watchers.get(id); res = w ? watchers.scanWatcher(w, { force: true }) : null; }
      else res = await watchers.scanNow({ wait: false });
      return { ok: true, result: res || null, state: watchers.publicState() };
    }
    catch (err) { return { ok: false, error: err.message || String(err), state: watchers.publicState() }; }
  });

  /* ----------------- Zárt appnál futó háttér (Feladatütemező) ----------- */
  ipcMain.handle('background:status', async () => {
    try { return { ok: true, background: await background.status(), log: background.readLog({ lines: 60 }) }; }
    catch (err) { return { ok: false, error: err.message || String(err), background: background.snapshot() }; }
  });
  ipcMain.handle('background:set', async (event, { enabled, intervalMinutes } = {}) => {
    try {
      const cur = store.getSettings().automation || {};
      const mins = Math.max(1, Math.min(60, Math.round(Number(intervalMinutes) || cur.intervalMinutes || 1)));
      let res;
      if (enabled) {
        res = await autostart.enable({ intervalMinutes: mins });
        store.updateSettings({ automation: { backgroundRun: !!res.ok, intervalMinutes: mins, taskName: autostart.taskName(), lastRegisteredAt: res.ok ? new Date().toISOString() : (cur.lastRegisteredAt || null), lastError: res.ok ? null : (res.error || 'A Feladatütemező nem fogadta el a feladatot.') } });
      } else {
        res = await autostart.disable();
        store.updateSettings({ automation: { backgroundRun: false, intervalMinutes: mins, taskName: autostart.taskName(), lastError: res.ok ? null : (res.error || 'A Feladatütemező nem törölte a feladatot.') } });
      }
      const st = await background.status();
      emit('settings:changed');
      emit('background:changed', { background: st });
      return { ...res, background: st, log: background.readLog({ lines: 60 }) };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('background:log', (event, { lines } = {}) => ({ ok: true, text: background.readLog({ lines: lines || 200 }) }));
  ipcMain.handle('background:runNow', async () => {
    try {
      const res = await background.runOnce({ reason: 'manual', timeoutMs: 10 * 60 * 1000 });
      return { ok: res.ok !== false, result: res, background: await background.status(), log: background.readLog({ lines: 60 }) };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ------------------------- Festő: kép megnyitása / mentése (0.3.6) ------ */
  ipcMain.handle('paint:read', async (event, { path: target, agentId } = {}) => {
    try {
      let abs = String(target || '');
      if (!path.isAbsolute(abs)) {
        const ag = store.getAgent(agentId) || store.listAgents()[0];
        if (!ag) return { ok: false, error: 'Nincs ügynök a fájl helyének meghatározásához.' };
        abs = path.join(store.workspaceDir(ag.id), abs);
      }
      if (!fs.existsSync(abs)) return { ok: false, error: 'A kép nem található: ' + abs };
      const st = fs.statSync(abs);
      if (st.isDirectory()) return { ok: false, error: 'Ez egy mappa, nem kép.' };
      if (st.size > 48 * 1024 * 1024) return { ok: false, error: 'A kép túl nagy a festőhöz (max 48 MB).' };
      const ext = path.extname(abs).toLowerCase();
      const mimeMap = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif' };
      const mime = mimeMap[ext];
      if (!mime) return { ok: false, error: 'Ez a fájl nem kép: ' + ext };
      const buf = fs.readFileSync(abs);
      return { ok: true, path: abs, name: path.basename(abs), ext, mime, size: st.size, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  ipcMain.handle('paint:save', async (event, { path: target, dataUrl, defaultName, agentId } = {}) => {
    try {
      const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(String(dataUrl || ''));
      if (!m) return { ok: false, error: 'Hibás képadat.' };
      const buf = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8');
      let dest = String(target || '');
      if (!dest) {
        const res = await dialog.showSaveDialog(mainWindow, {
          title: 'Kép mentése', defaultPath: defaultName || 'kep.png',
          filters: [{ name: 'PNG kép', extensions: ['png'] }, { name: 'JPEG kép', extensions: ['jpg', 'jpeg'] }, { name: 'WebP kép', extensions: ['webp'] }]
        });
        if (res.canceled || !res.filePath) return { ok: false, canceled: true };
        dest = res.filePath;
      } else if (!path.isAbsolute(dest)) {
        const ag = store.getAgent(agentId) || store.listAgents()[0];
        if (!ag) return { ok: false, error: 'Nincs ügynök a fájl helyének meghatározásához.' };
        dest = path.join(store.workspaceDir(ag.id), dest);
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      const ext = path.extname(dest).toLowerCase();
      if (agentId) emit('files:changed', { agentId });
      return { ok: true, path: dest, name: path.basename(dest), ext, bytes: buf.length };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
  /* ------------------------------ Képgenerálás -------------------------- */
  ipcMain.handle('providers:list', () => ({ ok: true, presets: providers.PRESETS, chatModels: providers.allChatModels(), imageModels: providers.allImageModels() }));
  ipcMain.handle('image:generate', async (event, payload = {}) => {
    try {
      // 0.3.6: a képmodell lehet „preset|modell” is (pl. „nvidia|black-forest-labs/flux.1-dev”):
      // ilyenkor a kép szolgáltatót is beállítjuk, különben csak a képmodell nevét mentjük el.
      if (payload.model && payload.model.trim()) {
        const cur = store.getSettings();
        const ref = providers.parseModelRef(payload.model.trim());
        if (ref.preset && providers.get(ref.preset) && ref.preset !== providers.presetOf(cur.provider)) {
          store.updateSettings({ provider: { ...cur.provider, imagePreset: ref.preset, imageModel: ref.model } });
          emit('settings:changed');
        } else if (cur.provider && cur.provider.type !== 'demo') {
          store.updateSettings({ provider: { ...cur.provider, imageModel: (ref.model || payload.model.trim()) } });
          emit('settings:changed');
        }
      }
      const res = await imagegen.generate(payload || {});
      if (res.ok) emit('files:changed', { agentId: res.agentId });
      return res;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
  // 0.3.9: meglévő kép átgenerálása utasítással (útvonalról vagy a festő vásznáról, data URL-ként).
  ipcMain.handle('image:regenerate', async (event, payload = {}) => {
    try {
      let srcPath = payload.path || '';
      if (!srcPath && payload.dataUrl) {
        const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(String(payload.dataUrl));
        if (!m) return { ok: false, error: 'Érvénytelen kép adat.' };
        const ag = store.getAgent(payload.agentId) || store.listAgents()[0];
        if (!ag) return { ok: false, error: 'Nincs ügynök a kép mentéséhez.' };
        const dir = path.join(store.workspaceDir(ag.id), 'kepek');
        fs.mkdirSync(dir, { recursive: true });
        const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        srcPath = path.join(dir, `regen-forras-${Date.now()}.${ext}`);
        fs.writeFileSync(srcPath, Buffer.from(m[2], 'base64'));
      }
      if (!srcPath) return { ok: false, error: 'Nincs meg a kép, amit át kell generálni.' };
      if (payload.model && String(payload.model).trim()) {
        const cur = store.getSettings();
        const ref = providers.parseModelRef(String(payload.model).trim());
        if (ref.preset && providers.get(ref.preset) && ref.preset !== providers.presetOf(cur.provider)) {
          store.updateSettings({ provider: { ...cur.provider, imagePreset: ref.preset, imageModel: ref.model } });
          emit('settings:changed');
        } else if (cur.provider && cur.provider.type !== 'demo') {
          store.updateSettings({ provider: { ...cur.provider, imageModel: (ref.model || String(payload.model).trim()) } });
          emit('settings:changed');
        }
      }
      const res = await imagegen.regenerate({ ...payload, path: srcPath });
      if (res.ok) emit('files:changed', { agentId: res.agentId });
      return res;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
  ipcMain.handle('approval:respond', (event, payload = {}) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return { ok: false };
    return { ok: finishApproval(payload) };
  });
}

/* --------------------------------- életciklus --------------------------- */

paths = config.initPaths(app.getPath('userData'));
try { app.setPath('sessionData', path.join(paths.dataDir, 'session')); } catch (_) { /* ignore */ }

// Globális hibanaplózás: a főfolyamat hibái a <adatmappa>/logs/errors.log fájlba kerülnek,
// hogy később (pl. a Beállítások → Naplók fülön vagy kézzel) kiderüljön, mi történt.
function logMainError(kind, err) {
  try {
    const line = `[${new Date().toISOString()}] ${kind}: ${(err && err.stack) || err}\n`;
    fs.appendFileSync(path.join(paths.dirs.logs, 'errors.log'), line, 'utf8');
  } catch (_) { /* naplózás nem kritikus */ }
  try { console.error(`[${kind}]`, err); } catch (_) { /* ignore */ }
}
process.on('uncaughtException', (err) => { logMainError('uncaughtException', err); });
process.on('unhandledRejection', (reason) => { logMainError('unhandledRejection', reason); });

/* Csendes háttérfutás (`--background`): nem kér egypéldányos zárat, mert a látható app közben
 * nyitva lehet; a háttérpéldány csak a munkáját végzi és kilép. */
function runBackgroundAndExit() {
  const noEmit = () => {};
  const exitWith = (code) => { try { app.exit(code); } catch (_) { try { process.exit(code); } catch (__) { /* ignore */ } } };
  return (async () => {
    let code = 0;
    try {
      vault.initVault();
      runner = createRunner({
        emit: noEmit,
        rpc: async () => { throw new Error('Csendes háttérfutásban nincs felületi böngészőablak.'); },
        requestApproval: async () => ({ approved: false, error: 'Csendes háttérfutásban nincs jóváhagyó felület.' }),
        requestSecret: async () => ({ ok: false, error: 'Csendes háttérfutásban nincs titokbekérő felület.' }),
        getActiveBrowserTarget: async () => null,
        fillSecretInPage: async () => ({ ok: false }),
        runScriptInPage: async () => ({ ok: false })
      });
      undo.init({ dataDir: paths.dataDir, emit: noEmit });
      macros.init({ dataDir: paths.dataDir, emit: noEmit });
      kb.initKb();
      mcp.init({ dataDir: paths.dataDir, emit: noEmit });
      scheduler.init({ dataDir: paths.dataDir, emit: noEmit, store, runner, notify: desktopNotify, timers: false });
      jobs.init({ dataDir: paths.dataDir, emit: noEmit, notify: desktopNotify, runner });
      watchers.init({ dataDir: paths.dataDir, emit: noEmit, jobs, notify: desktopNotify, intervalMs: 0 });
      const autoCfg = store.getSettings().automation || {};
      autostart.init({
        exePath: process.execPath,
        appArgs: app.isPackaged ? [] : [app.getAppPath()],
        taskName: autoCfg.taskName || autostart.DEFAULT_TASK,
        intervalMinutes: autoCfg.intervalMinutes || 1
      });
      background.init({ dataDir: paths.dataDir, emit: noEmit, notify: desktopNotify, scheduler, jobs, watchers, autostart, store });
      const res = await background.runOnce({ reason: 'scheduled-task' });
      if (res && res.ok === false) code = 1;
    } catch (err) {
      code = 1;
      logMainError('background', err);
      try { background.log(`A háttérfutás hibával állt le: ${(err && err.message) || err}`, 'ERROR'); } catch (_) { /* ignore */ }
    }
    try { scheduler.stop(); } catch (_) { /* ignore */ }
    try { watchers.stop(); } catch (_) { /* ignore */ }
    try { mcp.shutdown(); } catch (_) { /* ignore */ }
    exitWith(code);
  })();
}

const bgMode = background.isBackgroundArgv(process.argv);
const gotLock = bgMode ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('web-contents-created', (event, contents) => {
    if (contents.getType() === 'webview') {
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) send('webview:new-window', { url, wcId: contents.id });
        return { action: 'deny' };
      });
    }
    /* 0.4.9: a beépített böngésző letöltéseinek rögzítése (a beállított letöltési mappába, ha van). */
    try {
      const ses = contents.session;
      if (ses && !hookedDownloadSessions.has(ses)) {
        hookedDownloadSessions.add(ses);
        ses.on('will-download', (ev, item) => {
          try {
            const st = browserdata.getSettings();
            const dir = String(st.downloadDir || '').trim();
            if (dir && !st.askDownloadDir) {
              fs.mkdirSync(dir, { recursive: true });
              let target = path.join(dir, path.basename(item.getFilename() || 'letoltes'));
              if (fs.existsSync(target)) { const ext = path.extname(target); const base = target.slice(0, target.length - ext.length); let i = 1; while (fs.existsSync(`${base} (${i})${ext}`)) i++; target = `${base} (${i})${ext}`; }
              item.setSavePath(target);
            }
          } catch (_) { /* alapértelmezett letöltési mappa */ }
          const url = item.getURL();
          item.once('done', (e, state) => {
            try { browserdata.addDownload({ url, filename: item.getFilename(), path: item.getSavePath(), size: item.getTotalBytes(), state, at: Date.now() }); } catch (_) { /* ignore */ }
          });
        });
      }
    } catch (_) { /* ignore */ }
  });

  app.on('second-instance', (event, argv, workingDirectory) => {
    try {
      // 0.3.1: Windows megosztási felület / SendTo – a fájlútvonalakkal indított második példány átadja a tartalmat.
      const args = Array.isArray(argv) ? argv.map((x) => (x && typeof x === 'string' && !path.isAbsolute(x) && workingDirectory && fs.existsSync(path.resolve(workingDirectory, x))) ? path.resolve(workingDirectory, x) : x) : [];
      if (args.includes('--share')) {
        const items = share.incomingFromArgv(args, { exePath: process.execPath });
        if (items.length) queueShareIncoming(items);
      } else {
        // 0.3.4: fájltársítás / „Megnyitás ezzel” – a fájl a saját nézetében nyílik meg.
        const files = filePathsFromArgv(args, { workingDirectory, exePath: process.execPath });
        if (files.length) queueOpenFiles(files);
      }
    } catch (_) { /* ignore */ }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('hu.treeai.desktop');
    store.initStore();
    // Csendes háttérfutás (Windows Feladatütemező): ablak nélkül dolgozik, majd kilép.
    if (bgMode) { await runBackgroundAndExit(); return; }
    vault.initVault();
    mcp.init({ dataDir: paths.dataDir, emit });
    kb.initKb();
    secretFlow.initSecretFlow({
      getMainWindow: () => mainWindow,
      iconPath: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined
    });
    runner = createRunner({
      emit,
      rpc,
      requestApproval,
      requestSecret: (configData) => {
        const agent = store.getAgent(configData.agentId);
        return secretFlow.requestSecret({
          ...configData,
          agentName: agent?.name || 'Ügynök',
          agentEmoji: agent?.emoji || '🤖',
          agentAvatarData: avatarData(agent)
        });
      },
      getActiveBrowserTarget: async (agentId) => {
        try {
          const res = await rpc('browser:getTarget', { agentId });
          return res && res.wcId ? res.wcId : null;
        } catch (_) { return null; }
      },
      fillSecretInPage: secretFlow.fillSecretInPage,
      runScriptInPage: secretFlow.runScriptInPage
    });
    scheduler.init({
      dataDir: paths.dataDir, emit, store, runner,
      notify: desktopNotify
    });
    /* 0.3.0 – autonóm munkavégzés: visszavonás, makrók, háttérfeladatok, mappa-figyelők,
     * valamint a zárt appnál futó háttér (Windows Feladatütemező) állapota. */
    undo.init({ dataDir: paths.dataDir, emit });
    budget.init({ emit, notify: desktopNotify, onWarning: chatBudgetWarning });
    macros.init({ dataDir: paths.dataDir, emit });
    jobs.init({ dataDir: paths.dataDir, emit, notify: desktopNotify, runner });
    watchers.init({ dataDir: paths.dataDir, emit, jobs, notify: desktopNotify });
    const autoCfg = store.getSettings().automation || {};
    autostart.init({
      exePath: process.execPath,
      appArgs: app.isPackaged ? [] : [app.getAppPath()],
      taskName: autoCfg.taskName || autostart.DEFAULT_TASK,
      intervalMinutes: autoCfg.intervalMinutes || 1
    });
    background.init({ dataDir: paths.dataDir, emit, notify: desktopNotify, scheduler, jobs, watchers, autostart, store });
    background.writeAppPid();
    // A bezárás vagy összeomlás miatt félbeszakadt háttérfeladatok felvétele és (ha be van kapcsolva) folytatása.
    try { jobs.recoverOnStartup({ autoResume: autoCfg.autoResume !== false, delayMs: 3500 }); }
    catch (err) { logMainError('jobs-recover', err); }
    account.init({
      getConfig: () => store.getSettings().account || {},
      vault,
      emit,
      openExternal: (url) => shell.openExternal(url)
    });
    channels.init({
      dataDir: paths.dataDir, emit, store, runner,
      secrets: {
        get: (name) => vault.getBlob(name),
        set: (name, value) => vault.setBlob(name, value),
        del: (name) => vault.deleteBlob(name)
      }
    });
    /* 0.3.2 – távoli elérés: a telefon kéréseit kiszolgáló helyi szerver és Firebase átjáró. */
    remote.init({
      store, dataDir: paths.dataDir, emit, version: app.getVersion(),
      deliver: (conv, payload) => deliverMessage(conv, payload),
      shareSend: (payload) => share.send(payload, { emit, runner }),
      targets: () => share.targets(),
      importFile: (agentId, name, buf) => importBufferToUploads(agentId, name, buf),
      listFiles: (agentId) => listWorkspaceFiles(agentId),
      readAgentFile: (agentId, rel) => {
        try {
          const r = safeRel(agentId, rel);
          if (!fs.existsSync(r.abs) || !fs.statSync(r.abs).isFile()) return null;
          return { abs: r.abs, name: path.basename(r.abs) };
        } catch (_) { return null; }
      },
      isConversationRunning: (convId) => {
        for (const info of runner.activeRuns.values()) if (info.conversationId === convId) return true;
        return false;
      },
      stopConversation: (convId) => {
        let n = 0;
        for (const [runId, info] of [...runner.activeRuns.entries()]) if (info.conversationId === convId && runner.stopRun(runId)) n++;
        return n > 0;
      },
      openExternal: (url) => shell.openExternal(url),
      openPath: (p) => shell.openPath(p),
      notify: (payload) => desktopNotify(payload),
      workspaces: () => store.listAgents().map((a) => store.workspaceDir(a.id)),
      // 0.3.5: a laptop vezérlése a telefonról + képernyőfelvétel + a gép MAC-je (a telefon ébresztéséhez).
      pc: pcinput,
      captureScreen: (o) => screencap.capture(o || {}),
      mac: primaryMac(),
      downloadsDir: app.getPath('downloads')
    });
    /* 0.4.0 – MCP-szerver mód (a TreeAI eszközei külső MCP-kliensből) és a böngésző-kiterjesztés
     * helyi fogadó végpontja. Mindkettő csak a 127.0.0.1-en figyel, tokennel védve. */
    mcpServer.init({ dataDir: paths.dataDir, version: app.getVersion(), emit, requestApproval, remote });
    try { await mcpServer.applySettings(); } catch (err) { logMainError('mcp-server', err); }
    extServer.init({ dataDir: paths.dataDir, version: app.getVersion(), emit, deliver: (payload) => deliverExtContent(payload) });
    try { await extServer.applySettings(); } catch (err) { logMainError('ext-server', err); }
    /* 0.3.3 – jegyzet-felhőszinkron a telefonnal: ugyanaz a Firestore-formátum, mint az Android appé.
     * A TREEAI_FIRESTORE_BASE környezeti változó csak teszt-célra van: ilyenkor a helyi Firestore
     * utánzathoz csatlakozik (lásd scripts/relay-mock.js, scripts/uitest.js). */
    {
      const base = String(process.env.TREEAI_FIRESTORE_BASE || '').trim();
      const relayOptions = /^https?:\/\//i.test(base) ? { firestoreBase: base, identityBase: base, tokenBase: base } : {};
    notesSync.init({ store, vault, dataDir: paths.dataDir, emit, relayOptions });
      notesSync.startAuto();
      // 0.3.8: chat- és beállítás-szinkron ugyanazzal a szinkronkóddal és szobával.
      chatSync.init({ store, vault, dataDir: paths.dataDir, emit, relayOptions });
      chatSync.startAuto();
      settingsSync.init({ store, vault, mcp, dataDir: paths.dataDir, emit, relayOptions });
      settingsSync.startAuto();
      // 0.4.9: a beépített böngésző adattára és titkosított szinkronja (treeaiNotes/{syncId}/browser).
      browserdata.init({ dataDir: paths.dataDir, vault, emit });
      browserSync.init({ store, browser: browserdata, dataDir: paths.dataDir, emit, relayOptions });
      browserSync.startAuto();
      // 0.5.0: a többi adat titkosított szinkronja (treeaiNotes/{syncId}/more) – a jegyzet-szinkron szobájában.
      moredata.init({ store, dataDir: paths.dataDir, emit, relayOptions });
      moredata.startAuto();
      // 0.4.2: TreeDocs / TreeSlides tároló és titkosított dokumentum-szinkron (treeaiNotes/{syncId}/docs).
      studios.init({ dataDir: paths.dataDir, emit, relayOptions });
      pdfstudio.init({ dir: path.join(paths.dataDir, 'pdfstudio'), emit });
      docsSync.init({ store, vault, dataDir: paths.dataDir, emit, relayOptions });
      docsSync.startAuto();
      // 0.6.1: PDF fájlszinkron (külön fájlonként, csak a változott darabokkal, titkosítva).
      pdfSync.init({ store, vault, dataDir: paths.dataDir, emit, relayOptions });
      pdfSync.startAuto();
      // 0.6.1: megosztott dokumentum-szobák (közös szerkesztés, megjegyzések) és a helyesírás szótárainak mappája.
      collabDocs.init({ dataDir: paths.dataDir, emit, relayOptions, store });
      try { spell.setUserDir(path.join(paths.dataDir, 'spell')); } catch (_) { /* ignore */ }
      // 0.4.7: hosszú távú memória titkosított szinkronja (treeaiNotes/{syncId}/memory) és a Byte-csapat táblája.
      memorySync.init({ store, vault, dataDir: paths.dataDir, emit, relayOptions });
      memorySync.startAuto();
      try { team.init({ dataDir: paths.dataDir, emit, store, runner }); } catch (_) { /* ignore */ }
    }
    /* 0.3.5 – Csoportos chat: meghívókódos csoportok a Firebase treeaiGroups gyűjteményében
     * (ugyanaz a formátum és titkosítás, mint az Android appban – a két app együtt tud dolgozni). */
    {
      const base = String(process.env.TREEAI_FIRESTORE_BASE || '').trim();
      const relayOptions = /^https?:\/\//i.test(base) ? { firestoreBase: base, identityBase: base, tokenBase: base } : {};
      groupChat.init({ store, dataDir: paths.dataDir, emit, relayOptions });
    }
    /* 0.4.1 – WebPages: AI által épített weboldalak a <dataDir>/pages/<id> munkamappákban,
     * közzététel a Firestore-ba (treeaiPages), a megjelenítés a Hosting /pages/index.html betöltőjével. */
    {
      const base = String(process.env.TREEAI_FIRESTORE_BASE || '').trim();
      const relayOptions = /^https?:\/\//i.test(base) ? { firestoreBase: base, identityBase: base, tokenBase: base } : {};
      pages.init({ dataDir: paths.dataDir, emit, relayOptions });
      games.init({ dataDir: paths.dataDir, emit, relayOptions });
      treed.init({ dataDir: paths.dataDir, emit, relayOptions });
      apps.init({ dataDir: paths.dataDir, emit, relayOptions });
      /* 0.4.8 – iOS ingyenes útjai: Expo/EAS bejelentkezés (vault), xtool, Codemagic, GitHub Actions. */
      ios.init({ dataDir: paths.dataDir, emit, vault });
    }
    /* 0.3.4 – fájlmegnyitó: a megnyitott fájlok visszaállítása és az események bekötése. */
    fileopen.init({ emit });
    /* 0.3.9 – projektek: több mappa a Fájlok panelen, mappafával. */
    projects.init({ dataDir: paths.dataDir, emit });
    updater.init({ app, emit, getSettings: () => store.getSettings() });
    place.init({ requestApproval, emit });
    try {
      const { session } = require('electron');
      const okPermissions = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen', 'pointerLock']);
      session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
        const origin = (wc && wc.getURL && wc.getURL()) || '';
        const trusted = !origin || origin.startsWith('file:') || origin.startsWith('http://127.0.0.1') || origin.startsWith('http://localhost');
        callback(trusted && okPermissions.has(permission));
      });
      session.defaultSession.setPermissionCheckHandler((wc, permission) => okPermissions.has(permission));
    } catch (err) { console.error('[permission]', err.message); }
    registerIpc();
    createWindow();
    // 0.3.1: Windows megosztási felület (jobb klikk → „Megosztás a TreeAI-nak”, Küldés → TreeAI) regisztrálása.
    try {
      if (process.platform === 'win32' && app.isPackaged && store.getSettings().windowsShare !== false) {
        const wr = winshare.install({ exePath: process.execPath, packaged: true });
        if (wr && wr.error) logMainError('winshare', new Error(wr.error));
      }
    } catch (err) { logMainError('winshare', err); }
    // 0.3.2: ha a távoli elérés be van kapcsolva, indítsa a helyi szervert és az átjáró hurkot.
    try { await remote.applySettings(); } catch (err) { logMainError('remote', err); }
    // 0.3.1: ha a Windows megosztási felületről indult (fájl útvonallal vagy linkkel), nyissa meg a megosztás ablakot.
    // 0.3.4: fájllal indítva (fájltársítás, „Megnyitás ezzel”) a fájlmegnyitó nézet nyílik meg.
    try {
      if (process.argv.includes('--share')) {
        const firstShare = share.incomingFromArgv(process.argv, { exePath: process.execPath, appPath: path.resolve(__dirname, '..', '..') });
        if (firstShare.length) {
          for (const it of firstShare) pendingShare.push(it);
          setTimeout(() => { try { if (mainWindow && !mainWindow.isDestroyed()) send('share:incoming', { items: firstShare.slice(0, 20) }); } catch (_) { /* ignore */ } }, 2600);
        }
      } else {
        const firstFiles = filePathsFromArgv(process.argv, { exePath: process.execPath, appPath: path.resolve(__dirname, '..', '..') });
        if (firstFiles.length) setTimeout(() => queueOpenFiles(firstFiles), 2600);
      }
    } catch (_) { /* ignore */ }
    try { applyBotSettings(); } catch (err) { console.error('[bot]', err.message); }
    try { quickShortcutRegistered = globalShortcut.register('CommandOrControl+Shift+Space', () => toggleQuickWindow()); } catch (_) { quickShortcutRegistered = false; }
    setTimeout(() => { try { updater.autoCheck().catch(() => {}); } catch (_) { /* ignore */ } }, 4000);
    // Automatikus frissítés-ellenőrzés 6 óránként (a letöltés automatikus, telepítés a következő újraindításkor).
    const updateTimer = setInterval(() => { try { updater.autoCheck().catch(() => {}); } catch (_) { /* ignore */ } }, 6 * 3600 * 1000);
    if (updateTimer.unref) updateTimer.unref();

    app.on('activate', () => {
      if (!mainWindow) createWindow();
    });
  }).catch((err) => {
    // Ha az indulás bármiért megszakad, ne csendben álljon le: naplózzuk és mutassunk hibaüzenetet.
    logMainError('startup', err);
    try { dialog.showErrorBox('TreeAI – hiba az induláskor', `Az alkalmazás nem tudott elindulni:\n\n${(err && err.message) || err}\n\nA részletek itt vannak: ${path.join(paths.dirs.logs, 'errors.log')}`); } catch (_) { /* ignore */ }
    try { app.quit(); } catch (_) { /* ignore */ }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    try { stopAllThumbWatchers(); } catch (_) { /* ignore */ }
    try { globalShortcut.unregisterAll(); } catch (_) { /* ignore */ }
    try { if (runner) runner.stopAll(); } catch (_) { /* ignore */ }
    try { watchers.stop(); } catch (_) { /* ignore */ }
    try { background.clearAppPid(); } catch (_) { /* ignore */ }
    try { mcp.shutdown(); } catch (_) { /* ignore */ }
    try { scheduler.stop(); } catch (_) { /* ignore */ }
    try { channels.stopAll(); } catch (_) { /* ignore */ }
    try { remote.shutdown(); } catch (_) { /* ignore */ }
    try { mcpServer.shutdown(); } catch (_) { /* ignore */ }
    try { extServer.shutdown(); } catch (_) { /* ignore */ }
    try { notesSync.stop(); } catch (_) { /* ignore */ }
    try { chatSync.stop(); } catch (_) { /* ignore */ }
    try { settingsSync.stop(); } catch (_) { /* ignore */ }
    try { browserSync.stop(); } catch (_) { /* ignore */ }
    try { moredata.stop(); } catch (_) { /* ignore */ }
    try { memorySync.stop(); } catch (_) { /* ignore */ }
    try { account.cancelGoogle(); } catch (_) { /* ignore */ }
    rejectAllApprovals();
    secretFlow.cancelCurrent();
  });
}
