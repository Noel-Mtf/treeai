'use strict';
/* TreeAI 0.4.7 – Byte-csapat: közös feladattábla, amit több TreeByte párhuzamosan dolgoz fel.
 *
 * A tábla a védett adatmappában (team.json) marad meg. Minden feladat:
 *   { id, title, brief, assignee (TreeByte azonosító vagy ''), status: 'todo' | 'doing' | 'done' | 'error',
 *     result, error, createdBy ('user' | 'bit:<id>' | 'byte:<id>' | 'board'), conversationId, createdAt,
 *     startedAt, finishedAt, updatedAt }
 * A csapatvezető (a tábla kiosztója) a feladatokat a legkevésbé terhelt TreeByte-ok között osztja szét
 * (körben, terhelés szerint). A futtatás a schedulerhez hasonlóan saját beszélgetésben történik,
 * párhuzamosan (alapból legfeljebb 3 egyszerre), és az eredmény visszakerül a táblára.
 */
const fs = require('fs');
const path = require('path');

let dataFile = null;
let emitFn = () => {};
let storeRef = null;
let runnerRef = null;
let seq = 0;
const state = { tasks: [], leadId: null };
const running = new Map();      // taskId -> Promise

function nowIso() { return new Date().toISOString(); }
function uid() { return `team_${Date.now().toString(36)}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

function init({ dataDir, emit, store, runner } = {}) {
  emitFn = typeof emit === 'function' ? emit : () => {};
  storeRef = store || null;
  runnerRef = runner || null;
  dataFile = path.join(dataDir, 'team.json');
  load();
  return module.exports;
}
function load() {
  state.tasks.length = 0; state.leadId = null;
  try {
    if (dataFile && fs.existsSync(dataFile)) {
      const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (raw && Array.isArray(raw.tasks)) for (const t of raw.tasks) if (t && t.id) state.tasks.push(normalizeTask(t));
      if (raw && raw.leadId) state.leadId = String(raw.leadId);
    }
  } catch (err) { console.error('[team] nem sikerült betölteni a team.json-t:', err.message); }
}
function save() {
  try {
    if (!dataFile) return;
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, JSON.stringify({ version: 1, leadId: state.leadId, tasks: state.tasks }, null, 2), 'utf8');
  } catch (err) { console.error('[team] mentési hiba:', err.message); }
}
function normalizeTask(input = {}) {
  const status = ['todo', 'doing', 'done', 'error'].includes(input.status) ? input.status : 'todo';
  return {
    id: String(input.id || uid()),
    title: String(input.title || 'Feladat').trim().slice(0, 140),
    brief: String(input.brief || input.prompt || input.title || '').trim().slice(0, 6000),
    assignee: String(input.assignee || ''),
    status,
    result: String(input.result || '').slice(0, 8000),
    error: input.error ? String(input.error).slice(0, 600) : null,
    createdBy: String(input.createdBy || 'user').slice(0, 80),
    conversationId: input.conversationId ? String(input.conversationId) : null,
    createdAt: input.createdAt || nowIso(),
    startedAt: input.startedAt || null,
    finishedAt: input.finishedAt || null,
    updatedAt: input.updatedAt || nowIso()
  };
}
function bytes() {
  try { return (storeRef ? storeRef.listAgents() : []).filter((a) => a && a.kind === 'byte'); } catch (_) { return []; }
}
function agentName(id) { const a = storeRef ? storeRef.getAgent(id) : null; return a ? a.name : ''; }
function changed() { try { emitFn('team:changed', board()); } catch (_) { /* ignore */ } }

function publicTask(t) {
  return { ...t, assigneeName: agentName(t.assignee) || '', running: running.has(t.id) };
}
function stats() {
  const out = { todo: 0, doing: 0, done: 0, error: 0 };
  for (const t of state.tasks) out[t.status] = (out[t.status] || 0) + 1;
  return out;
}
function board() {
  const list = state.tasks.map(publicTask).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return { tasks: list, stats: stats(), leadId: state.leadId || '', members: bytes().map((b) => ({ id: b.id, name: b.name, emoji: b.emoji || '', busy: [...running.values()].length ? state.tasks.some((t) => t.assignee === b.id && t.status === 'doing') : false })), serverTime: nowIso() };
}
function getTask(id) { return state.tasks.find((t) => t.id === id) || null; }

function addTask(input = {}) {
  const title = String(input.title || '').trim() || (String(input.brief || '').trim().split(/\n/)[0] || 'Feladat').slice(0, 100);
  const t = normalizeTask({ ...input, id: undefined, title, brief: input.brief || input.prompt || title, status: 'todo', result: '', error: null, conversationId: null, createdAt: nowIso(), startedAt: null, finishedAt: null });
  state.tasks.push(t);
  save(); changed();
  return publicTask(t);
}
function updateTask(id, patch = {}) {
  const t = getTask(id);
  if (!t) throw new Error('Nincs ilyen csapadfeladat.');
  const merged = normalizeTask({ ...t, ...patch, id: t.id, createdAt: t.createdAt });
  Object.assign(t, merged); t.updatedAt = nowIso();
  save(); changed();
  return publicTask(t);
}
function assignTask(id, agentId) {
  const a = storeRef ? storeRef.getAgent(agentId) : null;
  if (!a) throw new Error('Nincs ilyen ügynök.');
  if (a.kind !== 'byte') throw new Error('Csak TreeByte kaphat munkát a csapattáblán.');
  return updateTask(id, { assignee: a.id });
}
function removeTask(id) {
  const idx = state.tasks.findIndex((t) => t.id === id);
  if (idx < 0) return { ok: false };
  state.tasks.splice(idx, 1);
  save(); changed();
  return { ok: true };
}
function clearDone() {
  const before = state.tasks.length;
  for (let i = state.tasks.length - 1; i >= 0; i--) if (state.tasks[i].status === 'done' || state.tasks[i].status === 'error') state.tasks.splice(i, 1);
  save(); changed();
  return { removed: before - state.tasks.length };
}
/* A csapatvezető kiosztása: a legkevésbé terhelt (kevesebb nyitott feladata van) TreeByte kapja a feladatot. */
function pickAssignee() {
  const list = bytes();
  if (!list.length) return '';
  const load = new Map(list.map((b) => [b.id, 0]));
  for (const t of state.tasks) if (t.assignee && load.has(t.assignee) && (t.status === 'todo' || t.status === 'doing')) load.set(t.assignee, load.get(t.assignee) + 1);
  return list.slice().sort((a, b) => (load.get(a.id) - load.get(b.id)) || String(a.name).localeCompare(String(b.name)))[0].id;
}
function dispatch() {
  let assigned = 0;
  for (const t of state.tasks) {
    if (t.status === 'todo' && !t.assignee) { const who = pickAssignee(); if (who) { t.assignee = who; t.updatedAt = nowIso(); assigned++; } }
  }
  if (assigned) { save(); changed(); }
  return { assigned };
}

async function runTask(id, { manual = false } = {}) {
  const t = getTask(id);
  if (!t) throw new Error('Nincs ilyen csapadfeladat.');
  if (running.has(id)) return { ok: false, error: 'A feladat éppen fut.' };
  if (!storeRef || !runnerRef) throw new Error('A háttérfuttató még nem áll kész.');
  if (!t.assignee) { const who = pickAssignee(); if (who) t.assignee = who; }
  const agent = storeRef.getAgent(t.assignee);
  if (!agent) { t.status = 'error'; t.error = 'Nincs hozzárendelt TreeByte (vagy már nem létezik).'; t.updatedAt = nowIso(); save(); changed(); return { ok: false, error: t.error }; }
  const p = (async () => {
    t.status = 'doing'; t.error = null; t.startedAt = nowIso(); t.finishedAt = null; t.updatedAt = nowIso();
    save(); changed();
    let conv = null; let runId = null;
    try {
      conv = storeRef.createConversation({ ownerType: 'agent', ownerId: agent.id, title: `Csapat: ${t.title}`.slice(0, 90) });
      const brief = [
        `A csapattábláról kaptál egy feladatot: „${t.title}”.`,
        t.brief && t.brief !== t.title ? `Részletek: ${t.brief}` : '',
        'Dolgozd ki önállóan, és a végén foglald össze az eredményt úgy, hogy a csapattáblán is megállja a helyét (mi készült el, mi az eredmény, mi a következő lépés, ha van).'
      ].filter(Boolean).join('\n\n');
      conv.messages.push({ id: storeRef.uid('msg'), role: 'user', content: brief, attachments: [], createdAt: nowIso(), meta: { teamTaskId: t.id } });
      storeRef.saveConversation(conv);
      try { emitFn('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
      t.conversationId = conv.id;
      const res = runnerRef.startTurn(conv.id, { plan: false });
      if (!res || !res.ok) throw new Error((res && res.error) || 'A futtatás nem indult el.');
      runId = res.runId;
      const deadline = Date.now() + 20 * 60 * 1000;
      let timeoutHit = false;
      while (runnerRef.activeRuns && runnerRef.activeRuns.has(runId)) {
        if (Date.now() > deadline) { timeoutHit = true; try { runnerRef.stopRun(runId); } catch (_) { /* ignore */ } break; }
        await new Promise((r) => setTimeout(r, 400));
      }
      if (timeoutHit) await new Promise((r) => setTimeout(r, 1000));
      conv = storeRef.getConversation(conv.id) || conv;
      const msgs = (conv.messages || []).filter((m) => m.role === 'assistant' || m.role === 'error');
      const last = msgs[msgs.length - 1];
      if (timeoutHit) throw new Error('A futás 20 perc után leállt (időtúllépés).');
      if (!last) throw new Error('Nem érkezett válasz.');
      if (last.role === 'error') throw new Error(last.content || 'Hiba történt a futtatás közben.');
      t.result = String(last.content || '').trim().slice(0, 8000);
      t.status = 'done';
      t.finishedAt = nowIso(); t.updatedAt = nowIso();
      save(); changed();
      try { emitFn('team:run', { id: t.id, title: t.title, status: 'done', assignee: agent.id, assigneeName: agent.name, result: t.result, conversationId: conv.id, manual }); } catch (_) { /* ignore */ }
      return { ok: true, id: t.id, status: 'done', result: t.result, task: publicTask(t) };
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      t.status = 'error'; t.error = msg.slice(0, 600); t.finishedAt = nowIso(); t.updatedAt = nowIso();
      save(); changed();
      try { emitFn('team:run', { id: t.id, title: t.title, status: 'error', error: msg, assignee: t.assignee, assigneeName: agent.name, conversationId: conv ? conv.id : null, manual }); } catch (_) { /* ignore */ }
      return { ok: false, id: t.id, error: msg };
    } finally {
      running.delete(id);
    }
  })();
  running.set(id, p);
  /* Ha a futás még a regisztrálás előtt (szinkron) befejeződött vagy hibára futott, a finally nem tudta
   * kivenni a futólistából – itt mindenképp kivesszük, különben a feladat örökre „futónak” látszana. */
  p.then(() => { if (running.get(id) === p) running.delete(id); });
  return p;
}

/* A tábla futtatása: az összes nyitott (todo) feladatot kiosztja és párhuzamosan futtatja. */
async function runBoard({ parallel = 3, ids = null, wait = false, manual = true } = {}) {
  dispatch();
  const limit = Math.max(1, Math.min(6, Number(parallel) || 3));
  const todo = state.tasks.filter((t) => t.status === 'todo' && (!ids || ids.includes(t.id)));
  if (!todo.length) return { ok: true, started: [], results: [], message: 'Nincs futtatható (nyitott) feladat a táblán.' };
  const started = [];
  const queue = todo.slice();
  const results = [];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const t = queue.shift();
      started.push({ id: t.id, title: t.title, assignee: t.assignee });
      const r = await runTask(t.id, { manual });
      results.push(r);
    }
  });
  const all = Promise.all(workers);
  if (!wait) { all.catch(() => {}); return { ok: true, started, results: [], message: `${started.length} feladat elindítva párhuzamosan.` }; }
  await all;
  return { ok: true, started, results, message: `${results.length} feladat lefutott.` };
}
function boardText() {
  if (!state.tasks.length) return '';
  const lines = state.tasks.slice(-30).map((t) => `- [${t.status === 'todo' ? 'nyitott' : t.status === 'doing' ? 'folyamatban' : t.status === 'done' ? 'kész' : 'hiba'}] ${t.title}${t.assignee ? ' → ' + (agentName(t.assignee) || t.assignee) : ' → nincs kiosztva'}${t.status === 'done' && t.result ? `: ${t.result.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
  return `A Byte-csapat közös feladattáblája (a csapatvezető osztja ki a munkát, több TreeByte párhuzamosan dolgozik rajta; új feladatot a team_add_task, kiosztást a team_assign, futtatást a team_run, a táblát a team_board eszközzel kezelhetsz):\n${lines.join('\n')}`;
}

module.exports = {
  init, load, save, board, list: () => state.tasks.map(publicTask), stats, getTask, addTask, updateTask, assignTask, removeTask, clearDone,
  dispatch, pickAssignee, runTask, runBoard, boardText, publicTask, bytes
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = state.tasks.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...state.tasks[i], ...rec } : { ...rec };
  if (i >= 0) state.tasks[i] = merged; else state.tasks.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = state.tasks.findIndex((x) => x.id === id);
  if (i < 0) return false;
  state.tasks.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
