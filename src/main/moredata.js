'use strict';
/* TreeAI 0.5.0 – a „több adat” szinkron laptop-oldali típusai (adapterek).
 *
 * Minden típus egy adapter: list()/get() adja a helyi rekordokat, apply() írja be a
 * felhőből érkezőt, remove() törli. A motor (moredata-sync.js) közös minden típusra.
 * A payload a rekord mezőit tartalmazza (a közös mezőnevek mindkét platformon ugyanazok);
 * az ismeretlen mezőket mindkét oldal változtatás nélkül átengedi (extras passthrough).
 * Ami szándékosan nem megy felhőbe: bankkártya/szállítási cím (bevásárlási profil), a
 * gépen lévő mappák útjai (projektek), a nagy munkamappák (WebPages/Játékok/TreeD/TreeApps
 * forrásai – a közzétett listát mindkét eszköz a felhőből olvassa), a visszavonás-napló
 * fájlmentései és a megnyitott fájlok helyi útvonalai.
 */
const store = require('./store');
const team = require('./team');
const scheduler = require('./scheduler');
const watchers = require('./watchers');
const macros = require('./macros');
const kb = require('./kb');
const channels = require('./channels');
const jobs = require('./jobs');
const engine = require('./moredata-sync');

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
function rowsOf(list) {
  return (list || []).filter((r) => r && r.id).map((r) => {
    const data = compact({ ...r, id: String(r.id) });
    if (data && typeof data === 'object') delete data.updatedAt;   // az időbélyeg a borítékban utazik
    return { id: String(r.id), updatedAt: msOf(r.updatedAt || r.modifiedAt || r.addedAt || r.createdAt || 0), data: data || {} };
  });
}
/* A rekord írásakor az updatedAt ISO szövegként kerül be (a modulok így tárolják). */
function forPut(rec) {
  const out = { ...(rec || {}) };
  if (out.id) out.id = String(out.id);
  out.updatedAt = isoOf(out.updatedAt);
  return out;
}
function recordsAdapter({ id, title, group, list, put, remove }) {
  return {
    id, title, group, kind: 'records',
    list: () => rowsOf(list()),
    apply: (rec) => put(forPut(rec)) === true,
    remove: (rid) => remove(String(rid)) === true
  };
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
  engine.init({ ...options, adapters: ADAPTERS });
  return module.exports;
}
module.exports = {
  ADAPTERS, init,
  items: () => engine.items(),
  status: () => engine.status(),
  configure: (p) => engine.configure(p),
  syncNow: () => engine.syncNow(),
  touch: (ms) => engine.touch(ms),
  startAuto: () => engine.startAuto(),
  stop: () => engine.stop(),
  engine, compact
};
