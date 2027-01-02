'use strict';
/* TreeAI 0.5.0–0.5.1 – a „több adat” szinkron laptop-oldali típusai (adapterek).
 *
 * Minden típus egy adapter: list()/get() adja a helyi rekordokat, apply() írja be a
 * felhőből érkezőt, remove() törli. A motor (moredata-sync.js) közös minden típusra.
 * A payload a rekord mezőit tartalmazza (a közös mezőnevek mindkét platformon ugyanazok);
 * az ismeretlen mezőket mindkét oldal változtatás nélkül átengedi (extras passthrough).
 *
 * 0.5.1: a szinkron már a projektek nyilvántartását, a WebPages/Játékok/TreeD/TreeApps
 * listáját, az MCP OAuth-állapotot, a megnyitott fájlok listáját, a szerkesztő-
 * dokumentumokat, a visszavonás-naplót, a statisztikát és a bevásárlási profilt is viszi.
 *
 * Ami szándékosan NEM megy felhőbe: a munkamappák fájljai (WebPages/Játékok/TreeD/TreeApps
 * forrásai), a gépi fájlútvonalak (a megnyitott fájloknál és a visszavonás-naplónál csak a
 * megjelenítendő név számít), a csatolmányok bináris tartalma. A bankkártya és a szállítási
 * cím a titkosított borítékban utazik (a felhő csak a ct mezőt látja), a titkok pedig
 * soha nem mennek nyíltan.
 *
 * Eszközönkénti típusok (device: 'desktop' | 'android'): a másik eszköz rekordjai nem
 * íródnak felül, hanem a helyi „más eszközről” tárolóba (dataDir/more-foreign.json)
 * kerülnek, és a felület a „Más eszközről” részben mutatja őket. Így a két eszköz
 * statisztikája, megnyitott fájljai és visszavonás-naplója nem keveredik, hanem kiegészíti
 * egymást.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const team = require('./team');
const scheduler = require('./scheduler');
const watchers = require('./watchers');
const macros = require('./macros');
const kb = require('./kb');
const channels = require('./channels');
const jobs = require('./jobs');
const engine = require('./moredata-sync');
const projects = require('./projects');
const pages = require('./pages');
const games = require('./games');
const treed = require('./treed');
const apps = require('./apps');
const editor = require('./editor');
const mcp = require('./mcp');
const fileopen = require('./fileopen');
const undo = require('./undo');
const stats = require('./stats');
const budget = require('./budget');
const shopstore = require('./shopstore');

const DEVICE = 'desktop';
const FOREIGN_FILE = 'more-foreign.json';
const STAMP_FILE = 'more-stamps.json';
const MAX_STR = 8000;
const SKIP_KEYS = new Set(['dataUrl', 'base64', 'image', 'thumb', 'cover', 'coverSvg', 'svg', 'html', 'bundle', 'files', 'preview', 'data']);
function compact(v, depth = 0) {
  if (v === null || v === undefined) return v === null ? null : undefined;
  if (typeof v === 'string') return v.length > MAX_STR ? v.slice(0, MAX_STR) : v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v;
  if (depth > 6) return undefined;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => compact(x, depth + 1)).filter((x) => x !== undefined);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) {
      if (SKIP_KEYS.has(k)) continue;
      const c = compact(v[k], depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return undefined;
}
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const t = Date.parse(String(v || ''));
  return Number.isFinite(t) ? t : 0;
}
function isoOf(ms) { const t = msOf(ms); return t ? new Date(t).toISOString() : new Date().toISOString(); }
/* A modulok két alakban adják a listát: lapos rekord (0.5.0-s modulok) vagy
 * { id, updatedAt, data } (0.5.1-es modulok: pages, games, treed, apps). Mindkettőt kezeljük. */
function isPreShaped(r) {
  return !!(r && r.data && typeof r.data === 'object' && !Array.isArray(r.data)
    && Object.keys(r).every((k) => k === 'id' || k === 'updatedAt' || k === 'data'));
}
function rowsOf(list) {
  return (list || []).filter((r) => r && r.id).map((r) => {
    const data = compact(isPreShaped(r) ? { ...r.data, id: String(r.id) } : { ...r, id: String(r.id) });
    if (data && typeof data === 'object') { delete data.updatedAt; delete data.id; }   // az id és az időbélyeg a borítékban utazik
    return { id: String(r.id), updatedAt: msOf(r.updatedAt || r.modifiedAt || r.addedAt || r.createdAt || 0), data: data || {} };
  });
}
/* A rekord írásakor az updatedAt ISO szövegként kerül be (a 0.5.0-s modulok így tárolják). */
function forPut(rec) {
  const out = { ...(rec || {}) };
  if (out.id) out.id = String(out.id);
  out.updatedAt = isoOf(out.updatedAt);
  return out;
}
/* A 0.5.1-es modulok (pages, games, treed, apps, projects, editor) ms számként várják az updatedAt-et. */
function forPutMs(rec) {
  const out = { ...(rec || {}) };
  if (out.id) out.id = String(out.id);
  out.updatedAt = msOf(out.updatedAt) || Date.now();
  return out;
}
function recordsAdapter({ id, title, group, list, put, remove, ms = false }) {
  return {
    id, title, group, kind: 'records',
    list: () => rowsOf(list()),
    apply: (rec) => { try { return put(ms ? forPutMs(rec) : forPut(rec)) === true; } catch (_) { return false; } },
    remove: (rid) => { try { return remove(String(rid)) === true; } catch (_) { return false; } }
  };
}
/* Nyers (nem tömörített) rekordok: a titkok és a dokumentum-tartalom nem csonkítható. */
function rawRows(list) {
  return (list || []).filter((r) => r && r.id != null && r.id !== '').map((r) => ({
    id: String(r.id), updatedAt: msOf(r.updatedAt),
    data: (r.data && typeof r.data === 'object' && !Array.isArray(r.data)) ? r.data : {}
  }));
}
function rawRecordsAdapter({ id, title, group, list, put, remove }) {
  return {
    id, title, group, kind: 'records',
    list: () => rawRows(list()),
    apply: (rec) => {
      if (!rec || rec.id == null || rec.id === '') return false;
      const data = { ...rec }; delete data.id; delete data.updatedAt;
      try { return put({ id: String(rec.id), updatedAt: msOf(rec.updatedAt), data }) === true; } catch (_) { return false; }
    },
    remove: (rid) => { try { return remove(String(rid)) === true; } catch (_) { return false; } }
  };
}

/* ------------------------- „más eszközről” tároló ------------------------ */
/* A másik eszköz (pl. a telefon) rekordjai ide kerülnek: nem írják felül a helyi
 * adatokat, de megjeleníthetők és a következő szinkronnál változatlanok maradnak
 * (a motor ugyanazt a tartalmat látja, nem küldi vissza). */
let dataDir = '';
let foreign = null;
let stamps = null;
function readJson(file, fallback) {
  try { if (file && fs.existsSync(file)) { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (raw && typeof raw === 'object') return raw; } } catch (_) { /* ignore */ }
  return fallback;
}
function writeJson(file, value) {
  try { if (!file) return; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value), 'utf8'); } catch (_) { /* ignore */ }
}
function foreignLoad() {
  if (!foreign) {
    const raw = readJson(dataDir ? path.join(dataDir, FOREIGN_FILE) : '', null);
    foreign = raw && raw.items && typeof raw.items === 'object' ? { version: 1, items: raw.items } : { version: 1, items: {} };
  }
  return foreign;
}
function foreignSave() { writeJson(dataDir ? path.join(dataDir, FOREIGN_FILE) : '', foreignLoad()); }
function foreignList(item) {
  const m = foreignLoad().items[item] || {};
  return Object.keys(m).map((id) => ({ id, updatedAt: Number(m[id] && m[id].updatedAt) || 0, data: (m[id] && m[id].data && typeof m[id].data === 'object') ? m[id].data : {} }));
}
function foreignPut(item, id, data, updatedAt) {
  const c = foreignLoad();
  if (!c.items[item]) c.items[item] = {};
  c.items[item][String(id)] = { updatedAt: msOf(updatedAt), data: (data && typeof data === 'object' && !Array.isArray(data)) ? data : {} };
  foreignSave();
  return true;
}
function foreignDel(item, id) {
  const c = foreignLoad(); const m = c.items[item];
  if (!m || !m[String(id)]) return false;
  delete m[String(id)];
  foreignSave();
  return true;
}
function foreignAll() {
  const c = foreignLoad(); const out = {};
  for (const item of Object.keys(c.items)) out[item] = foreignList(item);
  return out;
}
/* Az eszközönkénti típus: a saját rekordok a helyi modulba mennek, a másik eszközé a
 * „más eszközről” tárolóba. A saját eszközről érkező visszaállítás (put) csak akkor
 * történik, ha van hozzá író (különben csak megjelenítjük a másik eszköz adatait). */
function deviceAdapter({ id, title, group, list, put = null, remove = null }) {
  return {
    id, title, group, kind: 'records',
    list: () => {
      let own = [];
      try { own = list() || []; } catch (_) { own = []; }
      return [...own, ...foreignList(id)];
    },
    apply: (rec, remoteDevice) => {
      if (!rec || rec.id == null || rec.id === '') return false;
      /* A küldő eszköz a motor 2. argumentumából jön (0.5.1); a rec.device csak tartalék. */
      const dev = String(remoteDevice || rec.device || '');
      if (!dev || dev === DEVICE) {
        if (!put) return false;
        try { return put(forPutMs(rec)) === true; } catch (_) { return false; }
      }
      /* A másik eszköz adatát változtatás nélkül tesszük el: így a következő szinkronnál
       * ugyanazt a payloadot látjuk, mint a felhő – nincs felesleges visszaírás (ping-pong). */
      const data = { ...rec }; delete data.id; delete data.updatedAt;
      return foreignPut(id, String(rec.id), data, rec.updatedAt);
    },
    remove: (rid) => {
      const key = String(rid);
      if (foreignDel(id, key)) return true;
      if (!remove) return false;
      try { return remove(key) === true; } catch (_) { return false; }
    }
  };
}
/* Változáskövető időbélyeg a pillanatkép-jellegű típusokhoz (statisztika, visszavonás-napló):
 * csak akkor lép előre, ha a tartalom tényleg változott – így nem küldi újra ugyanazt. */
function stampLoad() {
  if (!stamps) {
    const raw = readJson(dataDir ? path.join(dataDir, STAMP_FILE) : '', null);
    stamps = raw && raw.items && typeof raw.items === 'object' ? raw.items : {};
  }
  return stamps;
}
function stampFor(key, value) {
  const h = crypto.createHash('sha1').update(JSON.stringify(value === undefined ? null : value)).digest('hex');
  const m = stampLoad(); const cur = m[key];
  if (cur && cur.hash === h && Number(cur.at) > 0) return Number(cur.at);
  const at = Date.now();
  m[key] = { hash: h, at };
  writeJson(dataDir ? path.join(dataDir, STAMP_FILE) : '', { version: 1, items: m });
  return at;
}

/* ------------------------------ a típusok ------------------------------- */
function prefsData() {
  const s = store.getSettings();
  const qb = s.quickBubble || {};
  const bot = s.bot || {};
  return {
    quickChat: {
      enabled: qb.enabled !== false, opacity: Number(qb.opacity) || 0.92, size: Math.round(Number(qb.size) || 56),
      agentId: String(bot.defaultAgentId || '')
    },
    panels: { sidebarWidth: Math.round(Number(s.sidebarWidth) || 0), panelWidth: Math.round(Number(s.panelWidth) || 0) }
  };
}
/* Megnyitott fájlok: csak a megjelenítendő név, típus és méret megy át – a gépi útvonal nem. */
function openFilesOwn() {
  let list = [];
  try { list = fileopen.list() || []; } catch (_) { list = []; }
  return list.map((d) => ({
    id: String(d.id), updatedAt: msOf(d.updatedAt),
    data: { device: DEVICE, name: String(d.name || '').slice(0, 200), ext: String(d.ext || ''), kind: String(d.kind || ''), size: Number(d.size) || 0 }
  }));
}
/* Visszavonás-napló: a fájl neve és a művelet számít, a gép útvonala nem. */
function undoOwn() {
  let list = [];
  try { list = undo.list({ limit: 200 }) || []; } catch (_) { list = []; }
  return list.map((e) => ({
    id: String(e.id),
    updatedAt: Math.max(msOf(e.at), msOf(e.revertedAt)) || msOf(e.at) || Date.now(),
    data: {
      device: DEVICE, kind: String(e.kind || ''), tool: String(e.tool || ''), label: String(e.label || '').slice(0, 200),
      name: path.basename(String(e.path || '')) || '', reverted: !!e.reverted, revertedAt: e.revertedAt || null, size: Number(e.size) || 0
    }
  }));
}
/* Statisztika: eszközönkénti pillanatkép (a másik eszközéhez a felület hozzáadja). */
function statsOwn() {
  let s = {}; try { s = stats.collect() || {}; } catch (_) { s = {}; }
  let b = {}; try { b = budget.collect() || {}; } catch (_) { b = {}; }
  const data = {
    device: DEVICE,
    agents: { total: Number((s.agents || {}).total) || 0, bit: Number((s.agents || {}).bit) || 0, byte: Number((s.agents || {}).byte) || 0 },
    conversations: Number((s.conversations || {}).total) || 0,
    messages: { total: Number((s.messages || {}).total) || 0, user: Number((s.messages || {}).user) || 0, assistant: Number((s.messages || {}).assistant) || 0, tool: Number((s.messages || {}).tool) || 0 },
    toolCalls: Number(s.toolCalls) || 0,
    tokens: { prompt: Number((s.tokens || {}).prompt) || 0, completion: Number((s.tokens || {}).completion) || 0, total: Number((s.tokens || {}).total) || 0 },
    daily: Array.isArray(s.daily) ? s.daily.map((d) => ({ date: String(d.date || ''), messages: Number(d.messages) || 0, tokens: Number(d.tokens) || 0, toolCalls: Number(d.toolCalls) || 0 })) : [],
    cost: { month: String(b.month || ''), spentUsd: Number(b.spentUsd) || 0, byMonth: Array.isArray(b.byMonth) ? b.byMonth.slice(0, 12).map((m) => ({ month: String(m.month || ''), usd: Number(m.usd) || 0, tokens: Number(m.tokens) || 0, messages: Number(m.messages) || 0 })) : [] }
  };
  const updatedAt = stampFor('stats', data);
  return [{ id: DEVICE, updatedAt, data: { ...data, at: new Date(updatedAt).toISOString() } }];
}

const ADAPTERS = [
  recordsAdapter({ id: 'agents', title: 'TreeBit / TreeByte ügynökök', group: 'Ügynökök és csapat', list: () => store.listAgents(), put: (r) => store.syncPutAgent(r), remove: (id) => store.syncDelAgent(id) }),
  recordsAdapter({ id: 'team', title: 'Csapat-tábla feladatai', group: 'Ügynökök és csapat', list: () => team.list(), put: (r) => team.syncPut(r), remove: (id) => team.syncDel(id) }),
  recordsAdapter({ id: 'groups', title: 'Ügynök-csoportok', group: 'Ügynökök és csapat', list: () => store.listGroups(), put: (r) => store.syncPutGroup(r), remove: (id) => store.syncDelGroup(id) }),
  recordsAdapter({ id: 'collab', title: 'Feladatlista (collab)', group: 'Ügynökök és csapat', list: () => store.syncListCollabTasks(), put: (r) => store.syncPutCollabTask(r), remove: (id) => store.syncDelCollabTask(id) }),
  recordsAdapter({ id: 'schedules', title: 'Ütemezett feladatok', group: 'Automatizálás', list: () => scheduler.list(), put: (r) => scheduler.syncPut(r), remove: (id) => scheduler.syncDel(id) }),
  recordsAdapter({ id: 'watchers', title: 'Mappafigyelők', group: 'Automatizálás', list: () => watchers.list(), put: (r) => watchers.syncPut(r), remove: (id) => watchers.syncDel(id) }),
  recordsAdapter({ id: 'macros', title: 'Makrók', group: 'Automatizálás', list: () => macros.list(), put: (r) => macros.syncPut(r), remove: (id) => macros.syncDel(id) }),
  recordsAdapter({ id: 'tasks', title: 'Háttérfeladatok', group: 'Automatizálás', list: () => jobs.list(), put: (r) => jobs.syncPut(r), remove: (id) => jobs.syncDel(id) }),
  recordsAdapter({ id: 'knowledge', title: 'Tudásbázis dokumentumai', group: 'Tudás és promptok', list: () => kb.syncDocs(), put: (r) => kb.syncPutDoc(r), remove: (id) => kb.syncDelDoc(id) }),
  recordsAdapter({ id: 'prompts', title: 'Prompt-könyvtár (mentett promptok)', group: 'Tudás és promptok', list: () => store.listSnippets(), put: (r) => store.syncPutSnippet(r), remove: (id) => store.syncDelSnippet(id) }),
  recordsAdapter({ id: 'channels', title: 'Csatornák (Telegram, e-mail, webhook)', group: 'Kapcsolatok', list: () => channels.list(), put: (r) => channels.syncPut(r), remove: (id) => channels.syncDel(id) }),
  /* 0.5.1 – MCP OAuth-állapot: a tokenek és a kliens titka a titkosított borítékban utaznak. */
  rawRecordsAdapter({ id: 'mcpauth', title: 'MCP OAuth-állapot (tokenek, titkosítva)', group: 'Kapcsolatok', list: () => mcp.oauthList(), put: (r) => mcp.oauthImport(r.id, r.data, r.updatedAt), remove: (id) => mcp.oauthRemove(id) }),
  /* 0.5.1 – projektek nyilvántartása és a négy nagy funkció listája. */
  deviceAdapter({ id: 'projects', title: 'Projektek (Fájlok panel)', group: 'Projektek és munkaterület', list: () => projects.syncList(), put: (r) => projects.syncPut(r), remove: (id) => projects.syncDel(id) }),
  recordsAdapter({ id: 'pages', title: 'WebPages oldalak', group: 'Projektek és munkaterület', ms: true, list: () => pages.syncList(), put: (r) => pages.syncPut(r), remove: (id) => pages.syncDel(id) }),
  recordsAdapter({ id: 'games', title: 'Játékok', group: 'Projektek és munkaterület', ms: true, list: () => games.syncList(), put: (r) => games.syncPut(r), remove: (id) => games.syncDel(id) }),
  recordsAdapter({ id: 'treed', title: 'TreeD (3D) munkák', group: 'Projektek és munkaterület', ms: true, list: () => treed.syncList(), put: (r) => treed.syncPut(r), remove: (id) => treed.syncDel(id) }),
  recordsAdapter({ id: 'apps', title: 'TreeApps alkalmazások', group: 'Projektek és munkaterület', ms: true, list: () => apps.syncList(), put: (r) => apps.syncPut(r), remove: (id) => apps.syncDel(id) }),
  /* 0.5.1 – eszközönkénti típusok (a másik eszköz adatai a „más eszközről” tárolóba kerülnek). */
  deviceAdapter({ id: 'editordocs', title: 'Szerkesztő-dokumentumok', group: 'Eszközönkénti adatok', list: () => editor.syncList(), put: (r) => editor.syncPut(r), remove: (id) => editor.syncDel(id) }),
  deviceAdapter({
    id: 'openfiles', title: 'Megnyitott fájlok listája', group: 'Eszközönkénti adatok', list: () => openFilesOwn()
  }),
  deviceAdapter({
    id: 'undolog', title: 'Visszavonás-napló', group: 'Eszközönkénti adatok', list: () => undoOwn()
  }),
  deviceAdapter({ id: 'stats', title: 'Token- és költségstatisztika', group: 'Eszközönkénti adatok', list: () => statsOwn() }),
  /* 0.5.1 – bevásárlási profil (szállítási cím + bankkártya): csak a titkosított borítékban. */
  {
    id: 'shop', title: 'Bevásárlási profil (szállítási cím, bankkártya)', group: 'Személyes adatok', kind: 'single',
    get: () => { const p = shopstore.profile() || {}; return { updatedAt: msOf(p.updatedAt), data: shopstore.exportData() }; },
    apply: (data, updatedAt) => { try { return shopstore.importData(data, updatedAt) === true; } catch (_) { return false; } }
  },
  {
    id: 'prefs', title: 'Quick Chat és panelbeállítások', group: 'Megjelenés', kind: 'single',
    get: () => ({ updatedAt: msOf(store.getSettings().prefsUpdatedAt || 0), data: prefsData() }),
    apply: (data, updatedAt) => {
      const qc = (data && data.quickChat) || {};
      const pn = (data && data.panels) || {};
      const patch = {};
      const qb = {};
      if (qc.enabled !== undefined) qb.enabled = qc.enabled !== false;
      if (qc.opacity !== undefined) qb.opacity = Math.min(1, Math.max(0.2, Number(qc.opacity) || 0.92));
      if (qc.size !== undefined) qb.size = Math.min(260, Math.max(40, Math.round(Number(qc.size) || 56)));
      if (Object.keys(qb).length) patch.quickBubble = qb;
      if (qc.agentId) patch.bot = { defaultAgentId: String(qc.agentId) };
      if (Number(pn.sidebarWidth) > 0) patch.sidebarWidth = Math.round(Number(pn.sidebarWidth));
      if (Number(pn.panelWidth) > 0) patch.panelWidth = Math.round(Number(pn.panelWidth));
      if (!Object.keys(patch).length) return false;
      store.updateSettings(patch);
      store.setPrefsStamp(updatedAt);
      return true;
    }
  }
];

/* ------------------------------ életciklus ------------------------------ */
function init(options = {}) {
  dataDir = String(options.dataDir || '');
  foreign = null;
  stamps = null;
  engine.init({ ...options, adapters: ADAPTERS });
  return module.exports;
}
module.exports = {
  ADAPTERS, init, DEVICE, FOREIGN_FILE, STAMP_FILE,
  items: () => engine.items(),
  status: () => engine.status(),
  configure: (p) => engine.configure(p),
  syncNow: () => engine.syncNow(),
  touch: (ms) => engine.touch(ms),
  startAuto: () => engine.startAuto(),
  stop: () => engine.stop(),
  engine, compact,
  foreignAll, foreignList, foreignPut, foreignDel
};
