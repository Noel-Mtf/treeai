'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getPaths } = require('./config');
const buildSecrets = require('./build-secrets');

const uid = (prefix = 'id') => `${prefix}_${crypto.randomUUID()}`;
const now = () => new Date().toISOString();

/*
 * A TreeAI saját, nyilvános webes Firebase-konfigurációja (a Firebase konzol
 * „Web app” beállításaiból). Ez az alapértelmezés: a Beállítások → Fiók fülön
 * bármikor felülírható egy másik Firebase projekttel. Az apiKey itt nem titok,
 * a Firebase webes kulcsai nyilvánosak; a hozzáférést a Firebase szabályai és
 * az engedélyezett bejelentkezési módok védik.
 */
const FIREBASE_WEB_CONFIG = Object.freeze({
  apiKey: 'AIzaSyCw4vUbs9KDT4wMwtfyEK5zjB9XGe2Xqys',
  authDomain: 'treeai-app.firebaseapp.com',
  projectId: 'treeai-app',
  storageBucket: 'treeai-app.firebasestorage.app',
  messagingSenderId: '664392221558',
  appId: '1:664392221558:web:3ab0b678ff4be42655f057',
  measurementId: 'G-004NR12QNS'
});

/*
 * A TreeAI Firebase projektjéhez (treeai-app) tartozó Google OAuth asztali kliens
 * (Google Cloud Console → „Asztali alkalmazás” típusú ügyfél). A Google-bejelentkezés
 * a loopback OAuth folyamattal ezzel a klienssel megy; a Beállítások → Fiók fülön
 * felülírható egy másik Google Cloud klienssel.
 *
 * A kliens-azonosító nyilvános, ezért a kódban van. A kliens-TITOK viszont NINCS a
 * forrásban: build időben kerül be (környezeti változó / .env / GitHub Secrets),
 * lásd src/main/build-secrets.js. Ha épp nincs beállítva, a Google-bejelentkezés
 * érthető hibaüzenetet ad, a többi funkció változatlanul működik.
 */
const GOOGLE_OAUTH = Object.freeze({
  clientId: '664392221558-su6dismo5c6bk4iq58vltvfqb891j60t.apps.googleusercontent.com',
  get clientSecret() { return buildSecrets.googleClientSecret(); }
});
/* A régi példaügynökök azonosítói: csak a „Bit” (TreeBit) és a „Byte” (TreeByte) marad beépített. */
const LEGACY_SEED_IDS = ['bit-menta', 'byte-bagoly', 'byte-hangya', 'byte-toll'];

let paths;
let settings;
let agents = [];
let groups = [];
let notesState;
let collab;
let browserState = {};
let approvals = {};
const conversations = new Map();
let snippets = [];

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    try {
      const broken = `${file}.broken-${Date.now()}`;
      fs.copyFileSync(file, broken);
    } catch (_) { /* ignore */ }
    return fallback;
  }
}

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function defaultSettings() {
  return {
    version: 1,
    theme: 'light',
    autoOpenPanel: true,
    sidebarWidth: 270,
    panelWidth: 520,
    userName: '',
    provider: {
      type: 'demo',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      temperature: 0.7,
      imageModel: '',
      // 0.2.8: opcionális generálási paraméterek és saját ár (USD / 1M token).
      topP: null,
      maxTokens: null,
      priceIn: null,
      priceOut: null
    },
    webSearch: { provider: 'builtin', baseUrl: '' },
    webdav: { baseUrl: '', username: '', dir: 'TreeAI' },
    bot: { enabled: false, x: null, y: null, size: 120, defaultAgentId: '', alwaysOnTop: true, liveMode: 'full', roam: true },
    account: { ...FIREBASE_WEB_CONFIG, googleClientId: GOOGLE_OAUTH.clientId, googleClientSecret: GOOGLE_OAUTH.clientSecret },
    ocr: { languages: 'eng+hun', maxPages: 8 },
    // 0.7.1: sttBaseUrl = a saját beszédleírás-kulcshoz tartozó végpont (üres = https://api.openai.com/v1).
    speech: { sttModel: 'whisper-1', sttBaseUrl: '', ttsRate: 1, ttsLang: 'hu-HU' },
    // 0.7.0: TreeAI Live (hanghívás) – felolvasó hang, nyelv, automatikus lerakás, kamera/kihangosítás alapállapot.
    live: { voice: '', lang: 'auto', autoHangupSec: 75, cameraDefault: false, speakerDefault: true },
    update: { auto: true, autoDownload: true, feedUrl: '' },
    place: { enabled: false, mode: 'ask', place: null, grantedAt: null, updatedAt: null },
    // 0.3.0: automatikus háttérfutás zárt appnál (Windows Feladatütemező) és a hozzá tartozó napló.
    automation: { backgroundRun: false, intervalMinutes: 1, taskName: '', lastRegisteredAt: null, lastError: null, autoResume: true, watchIntervalSec: 4 },
    // 0.3.1: rendszerértesítés háttérfeladatokról, havi költségkeret, terv mód alapértéke.
    notifications: { enabled: true, sound: true },
    budget: { monthlyLimitUsd: 0, warned: { month: '', w80: false, w100: false } },
    planMode: 'auto',
    // 0.4.9: a Quick Chat összecsukva lebegő kör (a laptopon és a telefonon is).
    quickBubble: { enabled: true, x: null, y: null, opacity: 0.92, alwaysOnTop: true, size: 56 },
    // 0.5.0: a Quick Chat / panelek beállításainak utolsó módosítása (az adat-szinkronhoz).
    prefsUpdatedAt: 0,
    // 0.4.7: „ne kérdezz, csak csináld” mód, automatikus memória-kinyerés és közös (globális) memória.
    justDo: false,
    memoryAuto: true,
    globalMemory: [],
    // 0.3.2: távoli elérés (telefon) – helyi szerver a Wi-Fi-n, Firebase átjáró, fájlmappa.
    remote: { enabled: false, port: 47800, relay: true, uploadDir: '' },
    // 0.3.3: jegyzet-felhőszinkron a telefonnal (a szinkronkód a titkos tárolóban van, nem itt).
    sync: { enabled: false, more: true, moreItems: {}, dataLastSyncAt: 0, dataLastPushed: 0, dataLastPulled: 0, dataLastRemoved: 0, dataLastSkipped: 0, dataLastError: '', lastSyncAt: 0, lastPushed: 0, lastPulled: 0, lastRemoved: 0, lastError: '', chats: false, chatLastSyncAt: 0, chatLastPushed: 0, chatLastPulled: 0, chatLastRemoved: 0, chatLastError: '', memory: false, memoryLastSyncAt: 0, memoryLastPushed: 0, memoryLastPulled: 0, memoryLastRemoved: 0, memoryLastError: '', settings: false, settingsLastSyncAt: 0, settingsLastError: '', browser: false, browserLastSyncAt: 0, browserLastError: '' },
    // 0.4.2: TreeDocs/TreeSlides felhőszinkron állapota (a kód a sync-nél, közös).
    docsSync: { lastSyncAt: 0, lastPushed: 0, lastPulled: 0, lastRemoved: 0, lastError: '', lastSkipped: [] },
    // 0.4.0: MCP-szerver mód (a TreeAI eszközei külső MCP-kliensből) és bővítmény-fogadó végpont.
    mcpServer: { enabled: false, port: 47810 },
    extension: { enabled: true, port: 47820 },
    onboardingDone: false
  };
}

function baseCapabilities(kind) {
  if (kind === 'bit') {
    // A TreeBit a jegyzetfüzethez is hozzáfér (a közös jegyzetek olvasása és írása).
    return { files: false, notes: true, memory: true, web: true, knowledge: true, browser: false, shell: false, secrets: false, collaboration: false, screen: true };
  }
  return { files: true, notes: true, memory: true, web: true, knowledge: true, browser: true, shell: true, secrets: true, collaboration: true, screen: true };
}

function makeAgent(input) {
  const kind = input.kind === 'bit' ? 'bit' : 'byte';
  const caps = { ...baseCapabilities(kind), ...(input.capabilities || {}) };
  if (kind === 'bit') {
    caps.browser = false;
    caps.shell = false;
    caps.secrets = false;
    caps.collaboration = false;
  }
  const access = input.access && typeof input.access === 'object' ? input.access : {};
  const mode = ['workspace', 'folders', 'computer'].includes(access.mode) ? access.mode : 'workspace';
  return {
    id: input.id || uid(kind === 'bit' ? 'bit' : 'byte'),
    kind,
    name: String(input.name || (kind === 'bit' ? 'Névtelen Bit' : 'Névtelen Byte')).trim().slice(0, 60),
    emoji: input.emoji || (kind === 'bit' ? '🌿' : '🦉'),
    avatar: input.avatar || null,
    tagline: String(input.tagline || '').slice(0, 120),
    description: String(input.description || '').slice(0, 2000),
    systemPrompt: String(input.systemPrompt || '').slice(0, 12000),
    accent: input.accent || 'sage',
    model: String(input.model || '').slice(0, 120),
    temperature: typeof input.temperature === 'number' ? input.temperature : null,
    capabilities: caps,
    access: {
      mode,
      folders: Array.isArray(access.folders) ? access.folders.filter((p) => typeof p === 'string' && p.trim()).map((p) => path.resolve(p)).slice(0, 30) : []
    },
    memory: Array.isArray(input.memory) ? input.memory.filter((m) => m && m.text).map((m) => ({ id: String(m.id || uid('mem')), text: String(m.text).slice(0, 500), createdAt: m.createdAt || now(), updatedAt: m.updatedAt || m.createdAt || now(), source: m.source || 'user', ...(m.deleted ? { deleted: true } : {}) })) : [],
    autoApproveCommands: Array.isArray(input.autoApproveCommands) ? input.autoApproveCommands : [],
    createdAt: input.createdAt || now(),
    updatedAt: input.updatedAt || now()
  };
}

function defaultAgents() {
  return [
    makeAgent({
      id: 'bit',
      kind: 'bit',
      name: 'Bit',
      emoji: '🤖',
      tagline: 'Mindenes TreeBit asszisztens a hétköznapokra',
      description: 'A beépített TreeBit: segít fogalmazni, magyarázni, ötletelni, keres a weben, és rendet rak a gondolataidban. Nyugodt, világos és tömör.',
      systemPrompt: 'Légy segítőkész, világos és tömör. Ha valamit nem tudsz biztosan, mondd meg. Használd a Fájltudást és a jegyzetfüzetet, ha a felhasználó kéri.',
      accent: 'sage',
      model: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }),
    makeAgent({
      id: 'byte',
      kind: 'byte',
      name: 'Byte',
      emoji: '🦊',
      tagline: 'Munkatárs, aki a gépen és a weben dolgozik',
      description: 'A beépített TreeByte: kutat a saját böngészőjében, fájlokat rendez a munkaterületén és a Fájltudásban, jegyzeteket készít, és szükség esetén parancsokat futtat – mindig engedélyeddel.',
      systemPrompt: 'Dolgozz önállóan és precízen. A források URL-jeit idézd, a tényt különítsd el a következtetéstől, a fájlokat a munkaterületre vagy a Fájltudásba mentsd.',
      accent: 'slate',
      model: '',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
  ];
}

/*
 * Firebase-zár (0.3.5): a TreeAI kizárólag a beépített treeai-app Firebase projektet
 * használja. A tárolóban vagy a beállításfrissítésben lévő esetleges egyéni értékeket
 * (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId, measurementId,
 * googleClientId) a beépített érték írja felül, így egyéni Firebase projekt nem adható meg.
 * Egyedül a Google OAuth kliens-titok cserélhető (az is csak újra megadással).
 */
function normalizeAccount(acc) {
  const merged = { ...defaultSettings().account, ...(acc || {}) };
  for (const k of Object.keys(merged)) merged[k] = String(merged[k] || '').trim().slice(0, 300);
  for (const k of Object.keys(FIREBASE_WEB_CONFIG)) {
    merged[k] = FIREBASE_WEB_CONFIG[k];
  }
  merged.googleClientId = GOOGLE_OAUTH.clientId;
  if (!merged.googleClientSecret) merged.googleClientSecret = GOOGLE_OAUTH.clientSecret;
  return merged;
}

/*
 * A felületnek (Beállítások → Fiók) átadott account. A Firebase-zár miatt nincs
 * felülírható Firebase-mező, és a Google OAuth kliens-titok soha nem kerül a rendererbe:
 * a főfolyamatban marad, és csak írásra adható meg új érték. Ezért ez üres objektum.
 */
function publicAccount(acc) {
  return {};
}

/*
 * Migráció: a korábbi verziók négy példaügynököt ültettek be (Menta, Bagoly,
 * Hangya, Toll). Mostantól csak egy beépített TreeBit (Bit) és egy beépített
 * TreeByte (Byte) van. A régi seed ügynökök törlődnek, a nem üres
 * beszélgetéseik Bithez/Byte-hoz kerülnek, az üresek törlődnek.
 */
function migrateLegacyAgents() {
  const legacy = agents.filter((a) => LEGACY_SEED_IDS.includes(a.id));
  if (!legacy.length) return false;
  const legacyKind = {};
  for (const a of legacy) legacyKind[a.id] = a.kind;
  agents = agents.filter((a) => !LEGACY_SEED_IDS.includes(a.id));
  const defs = defaultAgents();
  const existing = new Set(agents.map((a) => a.id));
  const added = defs.filter((d) => !existing.has(d.id));
  agents = [...added, ...agents];
  writeJson(paths.files.agents, agents);
  let moved = 0;
  let removed = 0;
  for (const conv of Array.from(conversations.values())) {
    if (conv.ownerType !== 'agent' || !LEGACY_SEED_IDS.includes(conv.ownerId)) continue;
    const hasMessages = Array.isArray(conv.messages) && conv.messages.length > 0;
    if (!hasMessages) {
      conversations.delete(conv.id);
      try { fs.unlinkSync(path.join(paths.dirs.conversations, `${conv.id}.json`)); } catch (_) { /* ignore */ }
      removed += 1;
      continue;
    }
    conv.ownerId = legacyKind[conv.ownerId] === 'bit' ? 'bit' : 'byte';
    conv.ownerType = 'agent';
    conv.updatedAt = now();
    saveConversation(conv);
    moved += 1;
  }
  // A csoportokból is kivesszük a törölt ügynököket.
  let groupsChanged = false;
  for (const g of groups) {
    const ids = (g.memberIds || []).filter((id) => agents.some((a) => a.id === id));
    if (ids.length !== (g.memberIds || []).length) { g.memberIds = ids; groupsChanged = true; }
    if (g.leadId && !agents.some((a) => a.id === g.leadId)) {
      g.leadId = ids.find((id) => (agents.find((a) => a.id === id) || {}).kind === 'byte') || ids[0] || null;
      groupsChanged = true;
    }
  }
  if (groupsChanged) writeJson(paths.files.groups, groups);
  return { removedAgents: legacy.length, movedConversations: moved, removedConversations: removed };
}

function initStore() {
  paths = getPaths();
  settings = { ...defaultSettings(), ...readJson(paths.files.settings, {}) };
  settings.provider = { ...defaultSettings().provider, ...(settings.provider || {}) };
  settings.bot = { ...defaultSettings().bot, ...(settings.bot || {}) };
  settings.account = normalizeAccount(settings.account);
  settings.webSearch = { ...defaultSettings().webSearch, ...(settings.webSearch || {}) };
  settings.webdav = { ...defaultSettings().webdav, ...(settings.webdav || {}) };
  settings.ocr = { ...defaultSettings().ocr, ...(settings.ocr || {}) };
  settings.speech = { ...defaultSettings().speech, ...(settings.speech || {}) };
  settings.live = { ...defaultSettings().live, ...(settings.live || {}) };
  settings.update = { ...defaultSettings().update, ...(settings.update || {}) };
  settings.place = { ...defaultSettings().place, ...(settings.place || {}) };
  settings.automation = { ...defaultSettings().automation, ...(settings.automation || {}) };
  settings.notifications = { ...defaultSettings().notifications, ...(settings.notifications || {}) };
  settings.budget = { ...defaultSettings().budget, ...(settings.budget || {}) };
  settings.budget.warned = { month: '', w80: false, w100: false, ...(settings.budget.warned || {}) };
  settings.sync = { ...defaultSettings().sync, ...(settings.sync || {}) };
  settings.sync.enabled = settings.sync.enabled === true;
  settings.mcpServer = { ...defaultSettings().mcpServer, ...(settings.mcpServer || {}) };
  settings.mcpServer.enabled = settings.mcpServer.enabled === true;
  settings.extension = { ...defaultSettings().extension, ...(settings.extension || {}) };
  settings.extension.enabled = settings.extension.enabled !== false;
  if (!['auto', 'always', 'off'].includes(settings.planMode)) settings.planMode = 'auto';
  settings.justDo = settings.justDo === true;
  settings.quickBubble = { enabled: true, x: null, y: null, opacity: 0.92, alwaysOnTop: true, size: 56, ...(settings.quickBubble || {}) };
  settings.quickBubble.enabled = settings.quickBubble.enabled !== false;
  settings.quickBubble.alwaysOnTop = settings.quickBubble.alwaysOnTop !== false;
  settings.quickBubble.opacity = Math.min(1, Math.max(0.25, Number(settings.quickBubble.opacity) || 0.92));
  settings.quickBubble.size = Math.min(96, Math.max(40, Math.round(Number(settings.quickBubble.size) || 56)));
  settings.memoryAuto = settings.memoryAuto !== false;
  if (!Array.isArray(settings.globalMemory)) settings.globalMemory = [];
  const loadedAgents = readJson(paths.files.agents, null);
  if (Array.isArray(loadedAgents) && loadedAgents.length) {
    agents = loadedAgents.map((a) => makeAgent(a));
    // 0.2.5: a TreeBit jegyzetfüzet-hozzáférése alapból be van kapcsolva (a meglévő ügynököknél is).
    let notesFixed = false;
    for (const a of agents) {
      if (a.kind !== 'bit') continue;
      if (!a.capabilities || typeof a.capabilities !== 'object') a.capabilities = {};
      if (a.capabilities.notes !== true) { a.capabilities.notes = true; notesFixed = true; }
    }
    if (notesFixed) writeJson(paths.files.agents, agents);
  } else {
    agents = defaultAgents();
    writeJson(paths.files.agents, agents);
  }
  groups = readJson(paths.files.groups, []);
  notesState = readJson(paths.files.notes, null);
  if (!notesState || !Array.isArray(notesState.notes)) {
    notesState = { folders: [], notes: [], preferences: { font: 'sans', fontSize: 15, mode: 'wysiwyg' } };
    writeJson(paths.files.notes, notesState);
  }
  notesState.preferences = { font: 'sans', fontSize: 15, mode: 'wysiwyg', ...(notesState.preferences || {}) };
  // 0.2.5: a jegyzetbe mindig közvetlenül (WYSIWYG-ben) írunk, nincs külön szerkesztés/előnézet váltás.
  if (notesState.preferences.mode !== 'wysiwyg') { notesState.preferences.mode = 'wysiwyg'; writeJson(paths.files.notes, notesState); }
  // 0.3.3: a törlések jelölése (tombstone), hogy a felhőbe is átmenjenek.
  const cleanedTombstones = normalizeTombstones(notesState.tombstones);
  if (!Array.isArray(notesState.tombstones) || cleanedTombstones.length !== notesState.tombstones.length) {
    notesState.tombstones = cleanedTombstones;
    writeJson(paths.files.notes, notesState);
  } else {
    notesState.tombstones = cleanedTombstones;
  }
  collab = readJson(paths.files.collab, null);
  if (!collab || !Array.isArray(collab.tasks)) collab = { tasks: [], pages: [], messages: [] };
  browserState = readJson(paths.files.browser, {});
  approvals = readJson(paths.files.approvals, { commands: {} });
  if (!approvals.commands) approvals.commands = {};
  const loadedSnippets = readJson(path.join(paths.dataDir, 'snippets.json'), null);
  snippets = Array.isArray(loadedSnippets) ? loadedSnippets.filter((x) => x && x.id && x.title && typeof x.text === 'string') : defaultSnippets();
  if (!Array.isArray(loadedSnippets)) writeJson(path.join(paths.dataDir, 'snippets.json'), snippets);

  for (const file of fs.readdirSync(paths.dirs.conversations)) {
    if (!file.endsWith('.json')) continue;
    try {
      const conv = JSON.parse(fs.readFileSync(path.join(paths.dirs.conversations, file), 'utf8'));
      if (conv && conv.id) conversations.set(conv.id, conv);
    } catch (_) { /* sérült beszélgetés kihagyása */ }
  }
  try { migrateLegacyAgents(); } catch (err) { console.error('[store] migráció hiba:', err.message); }
  return module.exports;
}

/* ----------------------------- beállítások ----------------------------- */

function getSettings() { return settings; }

function updateSettings(patch = {}) {
  const allowed = ['theme', 'autoOpenPanel', 'sidebarWidth', 'panelWidth', 'userName', 'provider', 'webSearch', 'webdav', 'onboardingDone', 'bot', 'account', 'ocr', 'speech', 'live', 'update', 'place', 'automation', 'notifications', 'budget', 'planMode', 'justDo', 'memoryAuto', 'globalMemory', 'remote', 'sync', 'docsSync', 'mcpServer', 'extension', 'quickBubble'];
  for (const key of allowed) {
    if (patch[key] === undefined) continue;
    if (key === 'provider' && patch.provider && typeof patch.provider === 'object') {
      settings.provider = { ...settings.provider, ...patch.provider };
      settings.provider.temperature = Math.min(2, Math.max(0, Number(settings.provider.temperature) || 0.7));
      const numOrNull = (v, min, max) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        if (!Number.isFinite(n)) return null;
        return Math.min(max, Math.max(min, n));
      };
      settings.provider.topP = numOrNull(settings.provider.topP, 0, 1);
      const mt = numOrNull(settings.provider.maxTokens, 1, 200000);
      settings.provider.maxTokens = mt === null ? null : Math.round(mt);
      settings.provider.priceIn = numOrNull(settings.provider.priceIn, 0, 1000);
      settings.provider.priceOut = numOrNull(settings.provider.priceOut, 0, 1000);
    } else if (key === 'webSearch' && patch.webSearch && typeof patch.webSearch === 'object') {
      settings.webSearch = { provider: 'builtin', baseUrl: '', ...(settings.webSearch || {}), ...patch.webSearch };
    } else if (key === 'webdav' && patch.webdav && typeof patch.webdav === 'object') {
      settings.webdav = { baseUrl: '', username: '', dir: 'TreeAI', ...(settings.webdav || {}), ...patch.webdav };
    } else if (key === 'bot' && patch.bot && typeof patch.bot === 'object') {
      const merged = { ...defaultSettings().bot, ...(settings.bot || {}), ...patch.bot };
      merged.size = Math.min(260, Math.max(64, Math.round(Number(merged.size) || 120)));
      merged.alwaysOnTop = merged.alwaysOnTop !== false;
      merged.enabled = !!merged.enabled;
      merged.x = Number.isFinite(Number(merged.x)) && merged.x !== null ? Math.round(Number(merged.x)) : null;
      merged.y = Number.isFinite(Number(merged.y)) && merged.y !== null ? Math.round(Number(merged.y)) : null;
      merged.defaultAgentId = String(merged.defaultAgentId || '');
      // Élő viselkedés: 'full' = minden (repülés, képernyőre szállás), 'calm' = reakciók repülés nélkül, 'drag' = csak húzásra mozog.
      merged.liveMode = ['full', 'calm', 'drag'].includes(merged.liveMode) ? merged.liveMode : 'full';
      merged.roam = merged.roam !== false;
      settings.bot = merged;
    } else if (key === 'account' && patch.account && typeof patch.account === 'object') {
      settings.account = normalizeAccount({ ...(settings.account || {}), ...patch.account });
    } else if (key === 'ocr' && patch.ocr && typeof patch.ocr === 'object') {
      const merged = { ...defaultSettings().ocr, ...(settings.ocr || {}), ...patch.ocr };
      merged.languages = String(merged.languages || 'eng+hun').split(/[+,\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z]{3}$/.test(s)).slice(0, 6).join('+') || 'eng';
      merged.maxPages = Math.min(50, Math.max(1, Math.round(Number(merged.maxPages) || 8)));
      settings.ocr = merged;
    } else if (key === 'speech' && patch.speech && typeof patch.speech === 'object') {
      const merged = { ...defaultSettings().speech, ...(settings.speech || {}), ...patch.speech };
      merged.sttModel = String(merged.sttModel || 'whisper-1').trim().slice(0, 80) || 'whisper-1';
      merged.sttBaseUrl = String(merged.sttBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
      if (merged.sttBaseUrl && !/^https?:\/\//i.test(merged.sttBaseUrl)) merged.sttBaseUrl = '';
      merged.ttsRate = Math.min(2, Math.max(0.5, Number(merged.ttsRate) || 1));
      merged.ttsLang = String(merged.ttsLang || 'hu-HU').trim().slice(0, 12) || 'hu-HU';
      settings.speech = merged;
    } else if (key === 'live' && patch.live && typeof patch.live === 'object') {
      // 0.7.0: TreeAI Live beállítások (a tiszta logika normalizeSettings-e szerint).
      const merged = { ...defaultSettings().live, ...(settings.live || {}), ...patch.live };
      settings.live = require('../renderer/live-logic.js').normalizeSettings(merged);
    } else if (key === 'update' && patch.update && typeof patch.update === 'object') {
      const merged = { ...defaultSettings().update, ...(settings.update || {}), ...patch.update };
      merged.auto = merged.auto !== false;
      merged.autoDownload = merged.autoDownload !== false;
      const feed = /^https?:\/\//i.test(String(merged.feedUrl || '').trim()) ? String(merged.feedUrl).trim().slice(0, 300) : '';
      // A 0.2.2-ig beépített (generic) cím nem egyéni kiszolgáló: üresen hagyjuk, hogy a GitHub Releases legyen az érvényes.
      merged.feedUrl = /^https:\/\/treeai-app\.web\.app\/treeai-updates\/?$/i.test(feed) ? '' : feed;
      settings.update = merged;
    } else if (key === 'sidebarWidth') {
      settings.sidebarWidth = Math.min(520, Math.max(200, Math.round(Number(patch.sidebarWidth) || 270)));
    } else if (key === 'panelWidth') {
      settings.panelWidth = Math.min(900, Math.max(340, Math.round(Number(patch.panelWidth) || 520)));
    } else if (key === 'place' && patch.place && typeof patch.place === 'object') {
      const merged = { ...defaultSettings().place, ...(settings.place || {}), ...patch.place };
      merged.enabled = merged.enabled === true;
      merged.mode = merged.mode === 'auto' ? 'auto' : 'ask';
      merged.grantedAt = merged.grantedAt || null;
      merged.updatedAt = merged.updatedAt || null;
      const pl = merged.place;
      if (pl && typeof pl === 'object' && Number.isFinite(Number(pl.lat)) && Number.isFinite(Number(pl.lon))) {
        merged.place = { label: String(pl.label || '').slice(0, 160), lat: Number(pl.lat), lon: Number(pl.lon), source: ['gps', 'ip', 'manual'].includes(pl.source) ? pl.source : 'manual' };
      } else {
        merged.place = null;
      }
      settings.place = merged;
    } else if (key === 'automation' && patch.automation && typeof patch.automation === 'object') {
      const merged = { ...defaultSettings().automation, ...(settings.automation || {}), ...patch.automation };
      merged.backgroundRun = merged.backgroundRun === true;
      merged.intervalMinutes = Math.min(60, Math.max(1, Math.round(Number(merged.intervalMinutes) || 1)));
      merged.autoResume = merged.autoResume !== false;
      merged.watchIntervalSec = Math.min(60, Math.max(2, Math.round(Number(merged.watchIntervalSec) || 4)));
      merged.taskName = String(merged.taskName || '').slice(0, 80);
      merged.lastRegisteredAt = merged.lastRegisteredAt || null;
      merged.lastError = merged.lastError || null;
      settings.automation = merged;
    } else if (key === 'notifications' && patch.notifications && typeof patch.notifications === 'object') {
      const merged = { ...defaultSettings().notifications, ...(settings.notifications || {}), ...patch.notifications };
      merged.enabled = merged.enabled !== false;
      merged.sound = merged.sound !== false;
      settings.notifications = merged;
    } else if (key === 'budget' && patch.budget && typeof patch.budget === 'object') {
      const merged = { ...defaultSettings().budget, ...(settings.budget || {}), ...patch.budget };
      const lim = Number(merged.monthlyLimitUsd);
      merged.monthlyLimitUsd = Number.isFinite(lim) && lim > 0 ? Math.min(100000, Math.round(lim * 100) / 100) : 0;
      const w = merged.warned && typeof merged.warned === 'object' ? merged.warned : {};
      merged.warned = {
        month: /^\d{4}-\d{2}$/.test(String(w.month || '')) ? String(w.month) : '',
        w80: w.w80 === true,
        w100: w.w100 === true
      };
      // Ha a limit változott, a figyelmeztetés-állapot újraindul (az új limithez újra lehessen szólni).
      if (patch.budget.monthlyLimitUsd !== undefined && Number(patch.budget.monthlyLimitUsd) !== Number(settings.budget ? settings.budget.monthlyLimitUsd : 0)) {
        merged.warned = { month: '', w80: false, w100: false };
      }
      settings.budget = merged;
    } else if (key === 'remote' && patch.remote && typeof patch.remote === 'object') {
      const merged = { ...defaultSettings().remote, ...(settings.remote || {}), ...patch.remote };
      merged.enabled = !!merged.enabled;
      merged.relay = merged.relay !== false;
      merged.port = Math.min(65535, Math.max(1024, Math.round(Number(merged.port) || 47800)));
      merged.uploadDir = String(merged.uploadDir || '').trim().slice(0, 300);
      settings.remote = merged;
    } else if (key === 'sync' && patch.sync && typeof patch.sync === 'object') {
      const merged = { ...defaultSettings().sync, ...(settings.sync || {}), ...patch.sync };
      merged.enabled = merged.enabled === true;
      for (const k of ['lastSyncAt', 'lastPushed', 'lastPulled', 'lastRemoved']) merged[k] = Math.max(0, Math.round(Number(merged[k]) || 0));
      merged.lastError = String(merged.lastError || '').slice(0, 300);
      // 0.5.0: több adat szinkronja – fő kapcsoló, típusonkénti kapcsolók, utolsó futás adatai.
      merged.more = merged.more !== false;
      merged.moreItems = (merged.moreItems && typeof merged.moreItems === 'object' && !Array.isArray(merged.moreItems)) ? merged.moreItems : {};
      for (const k of ['dataLastSyncAt', 'dataLastPushed', 'dataLastPulled', 'dataLastRemoved', 'dataLastSkipped']) merged[k] = Math.max(0, Math.round(Number(merged[k]) || 0));
      merged.dataLastError = String(merged.dataLastError || '').slice(0, 300);
      settings.sync = merged;
    } else if (key === 'docsSync' && patch.docsSync && typeof patch.docsSync === 'object') {
      const merged = { ...defaultSettings().docsSync, ...(settings.docsSync || {}), ...patch.docsSync };
      for (const k of ['lastSyncAt', 'lastPushed', 'lastPulled', 'lastRemoved']) merged[k] = Math.max(0, Math.round(Number(merged[k]) || 0));
      merged.lastError = String(merged.lastError || '').slice(0, 300);
      merged.lastSkipped = Array.isArray(merged.lastSkipped) ? merged.lastSkipped.slice(0, 50) : [];
      settings.docsSync = merged;
    } else if (key === 'quickBubble' && patch.quickBubble && typeof patch.quickBubble === 'object') {
      const cur = settings.quickBubble || defaultSettings().quickBubble;
      const merged = { ...cur, ...patch.quickBubble };
      merged.enabled = merged.enabled !== false;
      merged.alwaysOnTop = merged.alwaysOnTop !== false;
      merged.opacity = Math.min(1, Math.max(0.25, Number(merged.opacity) || 0.92));
      merged.size = Math.min(96, Math.max(40, Math.round(Number(merged.size) || 56)));
      merged.x = Number.isFinite(Number(merged.x)) && merged.x !== null && merged.x !== '' ? Math.round(Number(merged.x)) : null;
      merged.y = Number.isFinite(Number(merged.y)) && merged.y !== null && merged.y !== '' ? Math.round(Number(merged.y)) : null;
      settings.quickBubble = merged;
    } else if (key === 'planMode') {
      settings.planMode = ['auto', 'always', 'off'].includes(patch.planMode) ? patch.planMode : 'auto';
    } else if (key === 'justDo') {
      settings.justDo = patch.justDo === true;
    } else if (key === 'memoryAuto') {
      settings.memoryAuto = patch.memoryAuto !== false;
    } else if (key === 'globalMemory') {
      settings.globalMemory = Array.isArray(patch.globalMemory) ? patch.globalMemory.filter((m) => m && typeof m === 'object' && m.text).map((m) => ({ id: String(m.id || uid('mem')), text: String(m.text).slice(0, 500), createdAt: m.createdAt || now(), updatedAt: m.updatedAt || m.createdAt || now(), source: m.source || 'user', ...(m.deleted ? { deleted: true } : {}) })) : [];
    } else if (key === 'mcpServer' && patch.mcpServer && typeof patch.mcpServer === 'object') {
      // 0.4.0: MCP-szerver mód – csak be/ki és port (1024–65535).
      const merged = { ...defaultSettings().mcpServer, ...(settings.mcpServer || {}), ...patch.mcpServer };
      merged.enabled = merged.enabled === true;
      merged.port = Math.min(65535, Math.max(1024, Math.round(Number(merged.port) || 47810)));
      settings.mcpServer = merged;
    } else if (key === 'extension' && patch.extension && typeof patch.extension === 'object') {
      // 0.4.0: bővítmény-fogadó végpont – alapból be van kapcsolva.
      const merged = { ...defaultSettings().extension, ...(settings.extension || {}), ...patch.extension };
      merged.enabled = merged.enabled !== false;
      merged.port = Math.min(65535, Math.max(1024, Math.round(Number(merged.port) || 47820)));
      settings.extension = merged;
    } else {
      settings[key] = patch[key];
    }
  }
  // 0.5.0: ha a Quick Chat vagy a panelek beállításai változtak, új időbélyeg (az adat-szinkron ebből látja).
  if (patch.quickBubble !== undefined || patch.bot !== undefined || patch.sidebarWidth !== undefined || patch.panelWidth !== undefined) settings.prefsUpdatedAt = Date.now();
  writeJson(paths.files.settings, settings);
  return settings;
}

/* ------------------------------- ügynökök ------------------------------ */

function listAgents() { return agents; }
function getAgent(id) { return agents.find((a) => a.id === id) || null; }

function createAgent(input) {
  const agent = makeAgent(input);
  agents.push(agent);
  writeJson(paths.files.agents, agents);
  fs.mkdirSync(path.join(paths.dirs.workspaces, agent.id, 'uploads'), { recursive: true });
  return agent;
}

function updateAgent(id, patch) {
  const idx = agents.findIndex((a) => a.id === id);
  if (idx < 0) return null;
  const current = agents[idx];
  const merged = { ...current, ...patch, id: current.id, kind: current.kind, createdAt: current.createdAt, updatedAt: now() };
  if (patch.capabilities) merged.capabilities = { ...current.capabilities, ...patch.capabilities };
  if (patch.access) merged.access = { ...current.access, ...patch.access };
  agents[idx] = makeAgent(merged);
  agents[idx].createdAt = current.createdAt;
  agents[idx].updatedAt = now();
  writeJson(paths.files.agents, agents);
  return agents[idx];
}

function deleteAgent(id) {
  const idx = agents.findIndex((a) => a.id === id);
  if (idx < 0) return false;
  agents.splice(idx, 1);
  writeJson(paths.files.agents, agents);
  // A beszélgetések és a munkaterület megmaradnak a lemezen, csak a listából tűnnek el.
  return true;
}

function workspaceDir(agentId) {
  const dir = path.join(paths.dirs.workspaces, agentId);
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  return dir;
}

/* -------------------------------- csoportok ----------------------------- */

function listGroups() { return groups; }
function getGroup(id) { return groups.find((g) => g.id === id) || null; }

function createGroup(input) {
  const members = Array.isArray(input.memberIds) ? input.memberIds.filter((id) => getAgent(id)) : [];
  const group = {
    id: input.id || uid('group'),
    name: String(input.name || 'Névtelen csoport').trim().slice(0, 60),
    emoji: input.emoji || '👥',
    description: String(input.description || '').slice(0, 800),
    memberIds: members,
    leadId: members.includes(input.leadId) ? input.leadId : (members[0] || null),
    createdAt: input.createdAt || now(),
    updatedAt: now()
  };
  groups.push(group);
  writeJson(paths.files.groups, groups);
  return group;
}

function updateGroup(id, patch) {
  const idx = groups.findIndex((g) => g.id === id);
  if (idx < 0) return null;
  const current = groups[idx];
  const members = patch.memberIds !== undefined
    ? patch.memberIds.filter((m) => getAgent(m))
    : current.memberIds;
  const merged = { ...current, ...patch, id: current.id, memberIds: members, updatedAt: now() };
  if (!members.includes(merged.leadId)) merged.leadId = members[0] || null;
  groups[idx] = merged;
  writeJson(paths.files.groups, groups);
  return merged;
}

function deleteGroup(id) {
  const idx = groups.findIndex((g) => g.id === id);
  if (idx < 0) return false;
  groups.splice(idx, 1);
  writeJson(paths.files.groups, groups);
  return true;
}

/* ------------------------------ beszélgetések --------------------------- */

function createConversation({ ownerType, ownerId, title }) {
  const conv = {
    id: uid('conv'),
    ownerType: ownerType === 'group' ? 'group' : 'agent',
    ownerId,
    title: title || 'Új beszélgetés',
    titleAuto: !title || title === 'Új beszélgetés',
    // 0.3.5: chatenként választható AI-modell (üres = a globális, illetve az ügynök modellje).
    model: '',
    messages: [],
    createdAt: now(),
    updatedAt: now()
  };
  conversations.set(conv.id, conv);
  saveConversation(conv);
  return conv;
}

function getConversation(id) { return conversations.get(id) || null; }
/* 0.3.5: a beszélgetés saját modellje. Üres érték = nincs felülírás (a globális/ügynök modell él). */
function setConversationModel(id, model) {
  const conv = conversations.get(id);
  if (!conv) return null;
  conv.model = String(model || '').trim().slice(0, 120);
  saveConversation(conv);
  return conv;
}
/* 0.3.9: chatenkénti gondolkodási szint ('' = alap, 'off' | 'low' | 'medium' | 'high'). */
function setConversationReasoning(id, reasoning) {
  const conv = conversations.get(id);
  if (!conv) return null;
  const v = String(reasoning == null ? '' : reasoning).trim().toLowerCase();
  if (['off', 'low', 'medium', 'high'].includes(v)) conv.reasoning = v;
  else delete conv.reasoning;
  saveConversation(conv);
  return conv;
}
function saveConversation(conv) {
  conv.updatedAt = now();
  conversations.set(conv.id, conv);
  writeJson(path.join(paths.dirs.conversations, `${conv.id}.json`), conv);
  return conv;
}

function listConversations(ownerType, ownerId) {
  return [...conversations.values()]
    .filter((c) => c.ownerType === ownerType && c.ownerId === ownerId)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function listAllConversations() {
  return [...conversations.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function deleteConversation(id) {
  if (!conversations.has(id)) return false;
  conversations.delete(id);
  try { fs.unlinkSync(path.join(paths.dirs.conversations, `${id}.json`)); } catch (_) { /* ignore */ }
  return true;
}
/* 0.3.8: felhőből érkező beszélgetés átvétele (a mentés nem írja át a felhőbeli időpontot). */
function applyCloudConversation(conv) {
  if (!conv || !conv.id) return false;
  const existing = conversations.get(conv.id);
  if (existing && Date.parse(existing.updatedAt || 0) > Date.parse(conv.updatedAt || 0)) return false;
  conversations.set(conv.id, conv);
  try { writeJson(path.join(paths.dirs.conversations, `${conv.id}.json`), conv); } catch (_) { /* ignore */ }
  return true;
}
/* 0.3.8: a felhőbeli törlés helyi végrehajtása (nem keletkezik újabb törlés-jelölő). */
function removeConversationLocal(id) {
  if (!conversations.has(id)) return false;
  conversations.delete(id);
  try { fs.unlinkSync(path.join(paths.dirs.conversations, `${id}.json`)); } catch (_) { /* ignore */ }
  return true;
}

/* ------------------------------ prompt-snippetek ------------------------ */

function defaultSnippets() {
  const t = now();
  return [
    { id: 'snip_summary', title: 'Foglald össze röviden', text: 'Foglald össze az alábbi szöveget 5 rövid pontban, a lényeget kiemelve:\n\n', category: 'Összefoglalás', favorite: true, createdAt: t, updatedAt: t },
    { id: 'snip_fix', title: 'Javítsd a szöveget', text: 'Javítsd ki a helyesírást és a fogalmazást, a jelentést tartsd meg. Csak a javított szöveget add vissza:\n\n', category: 'Szövegjavítás', favorite: false, createdAt: t, updatedAt: t },
    { id: 'snip_en', title: 'Fordítsd le angolra', text: 'Fordítsd le az alábbi szöveget természetes, gördülékeny angolra:\n\n', category: 'Fordítás', favorite: false, createdAt: t, updatedAt: t },
    { id: 'snip_hu', title: 'Fordítsd le magyarra', text: 'Fordítsd le az alábbi szöveget természetes, gördülékeny magyarra:\n\n', category: 'Fordítás', favorite: false, createdAt: t, updatedAt: t },
    { id: 'snip_plan', title: 'Készíts tervet', text: 'Készíts lépésről lépésre haladó, gyakorlatias tervet a következő feladathoz. Jelöld a kockázatokat és a szükséges eszközöket:\n\n', category: 'Tervezés', favorite: false, createdAt: t, updatedAt: t },
    { id: 'snip_email', title: 'Írj e-mailt', text: 'Írj udvarias, tömör e-mailt a következő célból. Adj tárgyat és aláírást is:\n\n', category: 'Írás', favorite: false, createdAt: t, updatedAt: t }
  ];
}
function saveSnippets() { writeJson(path.join(paths.dataDir, 'snippets.json'), snippets); }
function listSnippets() { return snippets.map((x) => ({ ...x, category: x.category || '', favorite: !!x.favorite })); }
// 0.2.8: prompt-könyvtár – kategória és kedvenc jelölés a mentett promptokon.
function cleanCategory(v) { return String(v || '').trim().replace(/\s+/g, ' ').slice(0, 30); }
function createSnippet({ title, text, category, favorite } = {}) {
  const clean = String(title || '').trim().slice(0, 80);
  if (!clean) throw new Error('Adj címet a snippetnek.');
  if (typeof text !== 'string' || !text.trim()) throw new Error('A snippet szövege nem lehet üres.');
  const item = { id: uid('snip'), title: clean, text: text.slice(0, 8000), category: cleanCategory(category), favorite: !!favorite, createdAt: now(), updatedAt: now() };
  snippets.push(item); saveSnippets();
  return item;
}
function updateSnippet(id, patch = {}) {
  const item = snippets.find((x) => x.id === id);
  if (!item) throw new Error('A snippet nem található.');
  if (patch.title !== undefined) { const clean = String(patch.title || '').trim().slice(0, 80); if (!clean) throw new Error('A cím nem lehet üres.'); item.title = clean; }
  if (patch.text !== undefined) { if (typeof patch.text !== 'string' || !patch.text.trim()) throw new Error('A szöveg nem lehet üres.'); item.text = patch.text.slice(0, 8000); }
  if (patch.category !== undefined) item.category = cleanCategory(patch.category);
  if (patch.favorite !== undefined) item.favorite = !!patch.favorite;
  item.updatedAt = now(); saveSnippets();
  return item;
}
function deleteSnippet(id) {
  const idx = snippets.findIndex((x) => x.id === id);
  if (idx < 0) return false;
  snippets.splice(idx, 1); saveSnippets();
  return true;
}

/* --------------------------------- jegyzetek ---------------------------- */

/* 0.3.3: a törölt jegyzetek jelölése (tombstone) – { id, updatedAt (ISO) }.
 * A felhőszinkron ezt küldi fel, hogy a másik eszközön is törlődjön a jegyzet.
 * A 60 napnál régebbiek és a legfeljebb 500 legújabb marad meg. */
const TOMBSTONE_TTL_MS = 60 * 24 * 3600 * 1000;
const TOMBSTONE_MAX = 500;
function normalizeTombstones(list) {
  const byId = new Map();
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || typeof t !== 'object' || !t.id) continue;
    const id = String(t.id).slice(0, 120);
    const at = typeof t.updatedAt === 'number' ? t.updatedAt : Date.parse(String(t.updatedAt || ''));
    if (!Number.isFinite(at) || at <= 0) continue;
    const prev = byId.get(id);
    if (!prev || at > prev.at) byId.set(id, { id, at });
  }
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  return [...byId.values()].filter((x) => x.at >= cutoff).sort((a, b) => b.at - a.at).slice(0, TOMBSTONE_MAX).map((x) => ({ id: x.id, updatedAt: new Date(x.at).toISOString() }));
}
function addNoteTombstone(id, at) {
  if (!Array.isArray(notesState.tombstones)) notesState.tombstones = [];
  const ms = typeof at === 'number' ? at : (Date.parse(String(at || '')) || Date.now());
  const rest = notesState.tombstones.filter((t) => t && t.id !== id);
  rest.push({ id: String(id), updatedAt: new Date(ms).toISOString() });
  notesState.tombstones = normalizeTombstones(rest);
}

function getNotesState() { return notesState; }

function saveNotes() { writeJson(paths.files.notes, notesState); }

function createNote({ title, body, folderId = null, agentId = null } = {}) {
  const note = {
    id: uid('note'),
    title: title || 'Névtelen jegyzet',
    body: body || '',
    folderId: folderId || null,
    favorite: false,
    agentId: agentId || null,
    createdAt: now(),
    updatedAt: now()
  };
  notesState.notes.push(note);
  saveNotes();
  return note;
}

function updateNote(id, patch = {}) {
  const note = notesState.notes.find((n) => n.id === id);
  if (!note) return null;
  const allowed = ['title', 'body', 'folderId', 'favorite'];
  for (const key of allowed) if (patch[key] !== undefined) note[key] = patch[key];
  note.updatedAt = now();
  saveNotes();
  return note;
}

function deleteNote(id) {
  const idx = notesState.notes.findIndex((n) => n.id === id);
  if (idx < 0) return false;
  notesState.notes.splice(idx, 1);
  // 0.3.3: a törlés jelölése is elmentődik, így a felhőszinkron átviszi a többi eszközre.
  addNoteTombstone(id, now());
  saveNotes();
  return true;
}

function getNoteTombstones() { return Array.isArray(notesState.tombstones) ? notesState.tombstones : []; }

function removeNoteTombstone(id) {
  if (!Array.isArray(notesState.tombstones)) return false;
  const before = notesState.tombstones.length;
  notesState.tombstones = notesState.tombstones.filter((t) => t && t.id !== id);
  if (notesState.tombstones.length === before) return false;
  saveNotes();
  return true;
}

/* Helyi törlés felhőbeli törlés miatt – NEM készül hozzá tombstone (nem kell visszaküldeni). */
function removeNoteLocal(id) {
  const idx = notesState.notes.findIndex((n) => n.id === id);
  if (idx < 0) return false;
  notesState.notes.splice(idx, 1);
  saveNotes();
  return true;
}

/* Felhőbeli jegyzet beírása: új jegyzet (createdAt = updatedAt) vagy a meglévő címének/szövegének
 * és updatedAt-jének frissítése. A mappát, a csillagot és az ügynököt nem érinti (azok helyiek). */
function applyCloudNote({ id, title, body, updatedAt } = {}) {
  if (!id) return null;
  const ms = typeof updatedAt === 'number' ? updatedAt : Date.parse(String(updatedAt || ''));
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const iso = new Date(ms).toISOString();
  const note = notesState.notes.find((n) => n.id === id);
  if (note) {
    note.title = String(title == null ? '' : title);
    note.body = String(body == null ? '' : body);
    note.updatedAt = iso;
  } else {
    notesState.notes.push({ id: String(id), title: String(title == null ? '' : title), body: String(body == null ? '' : body), folderId: null, favorite: false, agentId: null, createdAt: iso, updatedAt: iso });
  }
  saveNotes();
  return notesState.notes.find((n) => n.id === id) || null;
}

function createNoteFolder(name) {
  const folder = { id: uid('folder'), name: String(name || 'Új mappa').trim().slice(0, 60), createdAt: now() };
  notesState.folders.push(folder);
  saveNotes();
  return folder;
}

function updateNoteFolder(id, patch) {
  const folder = notesState.folders.find((f) => f.id === id);
  if (!folder) return null;
  if (patch.name !== undefined) folder.name = String(patch.name).trim().slice(0, 60) || folder.name;
  saveNotes();
  return folder;
}

function deleteNoteFolder(id) {
  const idx = notesState.folders.findIndex((f) => f.id === id);
  if (idx < 0) return false;
  notesState.folders.splice(idx, 1);
  for (const note of notesState.notes) if (note.folderId === id) note.folderId = null;
  saveNotes();
  return true;
}

function updateNotesPreferences(patch = {}) {
  notesState.preferences = { ...notesState.preferences, ...patch };
  saveNotes();
  return notesState.preferences;
}

/* -------------------------------- együttműködés ------------------------- */

function getCollab() { return collab; }
function saveCollab() { writeJson(paths.files.collab, collab); }

function createTask(input) {
  const task = {
    id: input.id || uid('task'),
    title: String(input.title || 'Új feladat').slice(0, 200),
    description: String(input.description || '').slice(0, 4000),
    status: ['todo', 'doing', 'done'].includes(input.status) ? input.status : 'todo',
    assignedTo: input.assignedTo || null,
    createdBy: input.createdBy || 'user',
    groupId: input.groupId || null,
    conversationId: input.conversationId || null,
    result: String(input.result || '').slice(0, 6000),
    createdAt: now(),
    updatedAt: now()
  };
  collab.tasks.push(task);
  saveCollab();
  return task;
}

function updateTask(id, patch = {}) {
  const task = collab.tasks.find((t) => t.id === id);
  if (!task) return null;
  for (const key of ['title', 'description', 'status', 'assignedTo', 'result']) {
    if (patch[key] !== undefined) task[key] = patch[key];
  }
  if (!['todo', 'doing', 'done'].includes(task.status)) task.status = 'todo';
  task.updatedAt = now();
  saveCollab();
  return task;
}

function deleteTask(id) {
  const idx = collab.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return false;
  collab.tasks.splice(idx, 1);
  saveCollab();
  return true;
}

function addSharedPage(input) {
  const page = {
    id: uid('page'),
    url: String(input.url || '').slice(0, 2000),
    title: String(input.title || input.url || 'Megosztott oldal').slice(0, 300),
    note: String(input.note || '').slice(0, 2000),
    sharedBy: input.sharedBy || 'user',
    toAgent: input.toAgent || null,
    createdAt: now()
  };
  collab.pages.unshift(page);
  collab.pages = collab.pages.slice(0, 100);
  saveCollab();
  return page;
}

function deleteSharedPage(id) {
  const idx = collab.pages.findIndex((p) => p.id === id);
  if (idx < 0) return false;
  collab.pages.splice(idx, 1);
  saveCollab();
  return true;
}

function addAgentMessage(input) {
  const msg = {
    id: uid('amsg'),
    from: input.from || 'user',
    to: input.to,
    body: String(input.body || '').slice(0, 6000),
    taskId: input.taskId || null,
    read: false,
    createdAt: now()
  };
  collab.messages.push(msg);
  saveCollab();
  return msg;
}

function markAgentMessagesRead(to, from) {
  let changed = false;
  for (const m of collab.messages) {
    if (m.to === to && (!from || m.from === from) && !m.read) { m.read = true; changed = true; }
  }
  if (changed) saveCollab();
}

function unreadMessageCount(agentId) {
  return collab.messages.filter((m) => m.to === agentId && !m.read).length;
}

/* ------------------------------ böngésző állapot ------------------------ */

function getBrowserState(agentId) {
  return browserState[agentId] || { tabs: [], activeTabId: null, history: [] };
}

function saveBrowserState(agentId, state) {
  const prev = browserState[agentId] || {};
  browserState[agentId] = {
    tabs: Array.isArray(state.tabs) ? state.tabs.slice(0, 20) : (prev.tabs || []),
    activeTabId: state.activeTabId !== undefined ? state.activeTabId : (prev.activeTabId || null),
    history: Array.isArray(state.history) ? state.history.slice(0, 200) : (prev.history || [])
  };
  writeJson(paths.files.browser, browserState);
  return browserState[agentId];
}

function addBrowserHistory(agentId, entry) {
  const state = getBrowserState(agentId);
  if (!entry || !entry.url || entry.url.startsWith('about:')) return;
  const last = state.history[0];
  if (!last || last.url !== entry.url) {
    state.history.unshift({ url: entry.url, title: String(entry.title || entry.url).slice(0, 200), at: now() });
    state.history = state.history.slice(0, 200);
  }
  saveBrowserState(agentId, state);
}

/* --------------------------- jóváhagyási emlékezet ---------------------- */

function isCommandRemembered(agentId, command, cwd) {
  const list = approvals.commands[agentId] || [];
  return list.some((c) => c.command === command && (c.cwd || '') === (cwd || ''));
}

function rememberCommand(agentId, command, cwd) {
  const list = approvals.commands[agentId] || [];
  if (!list.some((c) => c.command === command && (c.cwd || '') === (cwd || ''))) {
    list.push({ command, cwd: cwd || '', at: now() });
    approvals.commands[agentId] = list.slice(-100);
    writeJson(paths.files.approvals, approvals);
  }
}

function forgetRememberedCommands(agentId) {
  if (agentId) delete approvals.commands[agentId];
  else approvals.commands = {};
  writeJson(paths.files.approvals, approvals);
}

module.exports = {
  initStore, readJson, writeJson, uid, now,
  FIREBASE_WEB_CONFIG, GOOGLE_OAUTH, LEGACY_SEED_IDS, normalizeAccount, publicAccount,
  getSettings, updateSettings,
  listAgents, getAgent, createAgent, updateAgent, deleteAgent, workspaceDir,
  listGroups, getGroup, createGroup, updateGroup, deleteGroup,
  createConversation, getConversation, saveConversation, setConversationModel, setConversationReasoning, listConversations, listAllConversations, deleteConversation, applyCloudConversation, removeConversationLocal,
  getNotesState, createNote, updateNote, deleteNote, createNoteFolder, updateNoteFolder, deleteNoteFolder, updateNotesPreferences,
  getNoteTombstones, removeNoteTombstone, removeNoteLocal, applyCloudNote, normalizeTombstones,
  getCollab, createTask, updateTask, deleteTask, addSharedPage, deleteSharedPage, addAgentMessage, markAgentMessagesRead, unreadMessageCount,
  getBrowserState, saveBrowserState, addBrowserHistory,
  listSnippets, createSnippet, updateSnippet, deleteSnippet,
  isCommandRemembered, rememberCommand, forgetRememberedCommands,
  getPaths
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be. */
function syncPutIn(list, rec) {
  if (!rec || !rec.id) return false;
  const i = list.findIndex((x) => x && x.id === rec.id);
  const merged = i >= 0 ? { ...list[i], ...rec } : { ...rec };
  if (i >= 0) list[i] = merged; else list.push(merged);
  return true;
}
function syncDelIn(list, id) {
  const i = list.findIndex((x) => x && x.id === id);
  if (i < 0) return false;
  list.splice(i, 1); return true;
}
function syncPutAgent(rec) {
  if (!syncPutIn(agents, rec)) return false;
  try { fs.mkdirSync(path.join(paths.dirs.workspaces, rec.id, 'uploads'), { recursive: true }); } catch (_) { /* ignore */ }
  writeJson(paths.files.agents, agents); return true;
}
function syncDelAgent(id) { if (!syncDelIn(agents, id)) return false; writeJson(paths.files.agents, agents); return true; }
function syncPutSnippet(rec) { if (!syncPutIn(snippets, rec)) return false; saveSnippets(); return true; }
function syncDelSnippet(id) { if (!syncDelIn(snippets, id)) return false; saveSnippets(); return true; }
function syncPutGroup(rec) { if (!syncPutIn(groups, rec)) return false; writeJson(paths.files.groups, groups); return true; }
function syncDelGroup(id) { if (!syncDelIn(groups, id)) return false; writeJson(paths.files.groups, groups); return true; }
function syncPutCollabTask(rec) { if (!syncPutIn(collab.tasks, rec)) return false; saveCollab(); return true; }
function syncDelCollabTask(id) { if (!syncDelIn(collab.tasks, id)) return false; saveCollab(); return true; }
/* A Quick Chat / panelek beállításainak időbélyege a felhőből érkező értékre állítva
 * (különben a saját mentés új időbélyeget adna, és visszaküldenénk ugyanazt). */
function setPrefsStamp(ms) { settings.prefsUpdatedAt = Math.max(0, Math.round(Number(ms) || 0)); writeJson(paths.files.settings, settings); return true; }
module.exports.syncPutAgent = syncPutAgent;
module.exports.syncDelAgent = syncDelAgent;
module.exports.syncPutSnippet = syncPutSnippet;
module.exports.syncDelSnippet = syncDelSnippet;
module.exports.syncPutGroup = syncPutGroup;
module.exports.syncDelGroup = syncDelGroup;
module.exports.syncPutCollabTask = syncPutCollabTask;
module.exports.syncDelCollabTask = syncDelCollabTask;
module.exports.setPrefsStamp = setPrefsStamp;
function syncListCollabTasks() { return (collab.tasks || []).map((t) => ({ ...t })); }
module.exports.syncListCollabTasks = syncListCollabTasks;
