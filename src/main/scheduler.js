'use strict';
/*
 * TreeAI – üzemeltetett (ütemezett) feladatok
 * -------------------------------------------
 * A felhasználó beállíthat ismétlődő feladatokat: adott időközönként, minden nap
 * vagy minden héten egy adott időpontban. A TreeAI a háttérben, önálló beszélgetésben
 * futtatja az ügynököt, elmenti az eredményt és értesítést küld. A feladatok és a
 * futási előzmények a védett adatmappában (scheduled.json) maradnak meg.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WEEKDAYS = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];

let dataFile = null;
let emitFn = () => {};
let notifyFn = null;
let storeRef = null;
let runnerRef = null;
let timer = null;
let ticking = false;
const tasks = [];
const running = new Set();
let seq = 0;

function nowIso() { return new Date().toISOString(); }
function uid() { return `sch_${Date.now().toString(36)}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

function init({ dataDir, emit, notify, store, runner, timers = true } = {}) {
  emitFn = typeof emit === 'function' ? emit : () => {};
  notifyFn = typeof notify === 'function' ? notify : null;
  storeRef = store || null;
  runnerRef = runner || null;
  dataFile = path.join(dataDir, 'scheduled.json');
  load();
  if (timer) { clearInterval(timer); timer = null; }
  if (!timers) return module.exports; // csendes háttérfutás: nincs saját időzítő, a runDue dönt
  timer = setInterval(() => { tick().catch(() => {}); }, 15000);
  if (timer.unref) timer.unref();
  setTimeout(() => { tick().catch(() => {}); }, 6000);
  return module.exports;
}

function load() {
  tasks.length = 0;
  try {
    if (dataFile && fs.existsSync(dataFile)) {
      const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw.tasks || []);
      for (const t of list) if (t && t.id) tasks.push(normalizeTask(t));
    }
  } catch (err) {
    console.error('[scheduler] nem sikerült betölteni a scheduled.json-t:', err.message);
  }
}

function save() {
  try {
    if (!dataFile) return;
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, JSON.stringify({ version: 1, tasks }, null, 2), 'utf8');
  } catch (err) {
    console.error('[scheduler] mentési hiba:', err.message);
  }
}

function normalizeTime(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return '09:00';
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const mi = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

function normalizeCondition(c) {
  const src = (c && typeof c === 'object') ? c : {};
  const mode = ['always', 'changed', 'contains', 'not_contains'].includes(src.mode) ? src.mode : 'always';
  const text = String(src.text || src.value || '').trim().slice(0, 200);
  if (mode === 'always') return { mode: 'always', text: '' };
  if (mode !== 'changed' && !text) return { mode: 'always', text: '' };
  return { mode, text: mode === 'changed' ? '' : text };
}
function describeCondition(t) {
  const c = normalizeCondition(t && t.condition);
  if (c.mode === 'changed') return 'csak ha változott (új vagy más eredmény)';
  if (c.mode === 'contains') return `csak ha az eredmény tartalmazza: „${c.text}”`;
  if (c.mode === 'not_contains') return `csak ha az eredmény nem tartalmazza: „${c.text}”`;
  return 'minden futáskor szól';
}
function hashText(t) { return crypto.createHash('sha1').update(String(t || '').replace(/\s+/g, ' ').trim().toLowerCase()).digest('hex'); }

function normalizeTask(input = {}) {
  const f = input.frequency || input.schedule || {};
  const type = ['interval', 'daily', 'weekly'].includes(f.type) ? f.type : 'interval';
  const everyMinutes = Math.min(43200, Math.max(1, Math.round(Number(f.everyMinutes) || 60)));
  const time = normalizeTime(f.time);
  const weekday = Number.isInteger(Number(f.weekday)) ? Math.min(6, Math.max(0, Number(f.weekday))) : 1;
  const task = {
    id: input.id || uid(),
    title: String(input.title || 'Ütemezett feladat').trim().slice(0, 100),
    prompt: String(input.prompt || '').trim().slice(0, 8000),
    agentId: input.agentId || '',
    frequency: { type, everyMinutes, time, weekday },
    enabled: input.enabled !== false,
    createdAt: input.createdAt || nowIso(),
    updatedAt: nowIso(),
    nextRunAt: input.nextRunAt || null,
    lastRunAt: input.lastRunAt || null,
    lastStatus: input.lastStatus || null,
    lastError: input.lastError || null,
    lastResult: input.lastResult || '',
    lastConversationId: input.lastConversationId || null,
    runs: Array.isArray(input.runs) ? input.runs.slice(0, 30) : [],
    // 0.4.7: feltételes (figyelő) feladat – csak akkor szól, ha a feltétel teljesül.
    condition: normalizeCondition(input.condition),
    lastHash: String(input.lastHash || ''),
    lastConditionMet: input.lastConditionMet === undefined ? null : input.lastConditionMet
  };
  if (!task.nextRunAt || !task.enabled) task.nextRunAt = computeNext(task, Date.now());
  return task;
}

function computeNext(task, fromMs = Date.now()) {
  const f = task.frequency || {};
  const from = Number(fromMs) || Date.now();
  if (f.type === 'interval') {
    const mins = Math.min(43200, Math.max(1, Number(f.everyMinutes) || 60));
    return new Date(from + mins * 60000).toISOString();
  }
  const [hh, mm] = normalizeTime(f.time).split(':').map(Number);
  const base = new Date(from);
  const cand = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hh, mm, 0, 0);
  if (f.type === 'weekly') {
    const target = Math.min(6, Math.max(0, Number(f.weekday) || 0));
    let guard = 0;
    while ((cand.getDay() !== target || cand.getTime() <= from) && guard < 15) {
      cand.setDate(cand.getDate() + 1);
      guard++;
    }
    return cand.toISOString();
  }
  if (cand.getTime() <= from) cand.setDate(cand.getDate() + 1);
  return cand.toISOString();
}

function describeFrequency(f = {}) {
  if (f.type === 'daily') return `minden nap ${normalizeTime(f.time)}`;
  if (f.type === 'weekly') return `minden héten ${WEEKDAYS[Math.min(6, Math.max(0, Number(f.weekday) || 0))]} ${normalizeTime(f.time)}`;
  const m = Math.max(1, Number(f.everyMinutes) || 60);
  if (m % 1440 === 0) return `${m / 1440} naponta`;
  if (m % 60 === 0) return `${m / 60} óránként`;
  return `${m} percenként`;
}

function publicTask(t) {
  return {
    ...t,
    running: running.has(t.id),
    frequencyLabel: describeFrequency(t.frequency),
    conditionLabel: describeCondition(t)
  };
}

function publicState() {
  const list = tasks.map(publicTask).sort((a, b) => String(a.nextRunAt || '').localeCompare(String(b.nextRunAt || '')));
  return { tasks: list, serverTime: nowIso() };
}

function changed() {
  try { emitFn('schedule:changed', publicState()); } catch (_) { /* ignore */ }
}

function getTask(id) { return tasks.find((t) => t.id === id) || null; }

function addTask(input = {}) {
  const t = normalizeTask({ ...input, id: undefined, createdAt: undefined, runs: [], lastRunAt: null, lastStatus: null, lastError: null, lastResult: '', lastConversationId: null });
  if (!t.prompt) throw new Error('A feladat leírása (prompt) nem lehet üres.');
  if (!storeRef || !storeRef.getAgent(t.agentId)) throw new Error('Válassz egy létező ügynököt a feladathoz.');
  tasks.push(t);
  save();
  changed();
  return publicTask(t);
}

function updateTask(id, patch = {}) {
  const t = getTask(id);
  if (!t) throw new Error('Nincs ilyen ütemezett feladat.');
  const wasEnabled = t.enabled;
  const merged = normalizeTask({ ...t, ...patch, id: t.id, createdAt: t.createdAt, runs: t.runs, frequency: { ...t.frequency, ...(patch.frequency || {}) }, condition: patch.condition ? { ...(t.condition || {}), ...patch.condition } : t.condition });
  Object.assign(t, merged);
  t.updatedAt = nowIso();
  if (!t.enabled) t.nextRunAt = t.nextRunAt || computeNext(t, Date.now());
  else if (!wasEnabled || patch.frequency || patch.enabled) t.nextRunAt = computeNext(t, Date.now());
  save();
  changed();
  return publicTask(t);
}

function deleteTask(id) {
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx < 0) throw new Error('Nincs ilyen ütemezett feladat.');
  running.delete(id);
  tasks.splice(idx, 1);
  save();
  changed();
  return { ok: true };
}

function finalAnswer(conv) {
  const msgs = (conv.messages || []).filter((m) => m.role === 'assistant' || m.role === 'error');
  if (!msgs.length) return { status: 'error', text: '', error: 'Nem érkezett válasz.' };
  const last = msgs[msgs.length - 1];
  if (last.role === 'error') return { status: 'error', text: '', error: last.content || 'Hiba történt a futtatás közben.' };
  return { status: 'ok', text: String(last.content || '').trim(), error: null };
}

async function runTask(id, { manual = false } = {}) {
  const t = getTask(id);
  if (!t) throw new Error('Nincs ilyen ütemezett feladat.');
  if (running.has(id)) return { ok: false, error: 'A feladat éppen fut.' };
  if (!storeRef || !runnerRef) throw new Error('A háttérfuttató még nem áll kész.');
  const agent = storeRef.getAgent(t.agentId);
  if (!agent) {
    t.lastStatus = 'error'; t.lastError = 'Az ügynök már nem létezik.'; t.lastRunAt = nowIso();
    t.nextRunAt = computeNext(t, Date.now());
    save(); changed();
    return { ok: false, error: t.lastError };
  }
  running.add(id);
  t.lastStatus = 'running'; t.lastError = null;
  changed();
  const startedAt = Date.now();
  let conv = null;
  let runId = null;
  let timeoutHit = false;
  try {
    conv = storeRef.createConversation({ ownerType: 'agent', ownerId: agent.id, title: `Ütemezett: ${t.title}`.slice(0, 90) });
    conv.messages.push({
      id: storeRef.uid('msg'), role: 'user', content: t.prompt, attachments: [], createdAt: nowIso(),
      meta: { scheduledTaskId: t.id, scheduledTitle: t.title }
    });
    storeRef.saveConversation(conv);
    try { emitFn('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
    const res = runnerRef.startTurn(conv.id);
    if (!res || !res.ok) throw new Error((res && res.error) || 'A futtatás nem indult el.');
    runId = res.runId;
    const deadline = Date.now() + 20 * 60 * 1000;
    while (runnerRef.activeRuns && runnerRef.activeRuns.has(runId)) {
      if (Date.now() > deadline) { timeoutHit = true; try { runnerRef.stopRun(runId); } catch (_) { /* ignore */ } break; }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (timeoutHit) await new Promise((r) => setTimeout(r, 1200));
    conv = storeRef.getConversation(conv.id) || conv;
    let outcome = finalAnswer(conv);
    if (timeoutHit) outcome = { status: 'error', text: '', error: 'A futás 20 perc után leállt (időtúllépés).' };
    const durationMs = Date.now() - startedAt;
    // 0.4.7: feltételes (figyelő) feladat – csak akkor van értesítés és „kész” jelzés, ha a feltétel teljesül.
    const cond = normalizeCondition(t.condition);
    let condMet = true;
    let condNote = '';
    if (outcome.status === 'ok' && cond.mode !== 'always') {
      const resText = String(outcome.text || '');
      const hash = hashText(resText);
      if (cond.mode === 'changed') {
        condMet = !t.lastHash || t.lastHash !== hash;
        if (!condMet) condNote = 'Nem változott az eredmény az előző futáshoz képest.';
        else t.lastHash = hash;
      } else if (cond.mode === 'contains') {
        condMet = resText.toLowerCase().includes(cond.text.toLowerCase());
        if (!condMet) condNote = `Az eredmény nem tartalmazza: „${cond.text}”.`;
      } else if (cond.mode === 'not_contains') {
        condMet = !resText.toLowerCase().includes(cond.text.toLowerCase());
        if (!condMet) condNote = `Az eredmény tartalmazza: „${cond.text}”.`;
      }
      if (cond.mode !== 'changed' && condMet) t.lastHash = hash;
    }
    t.lastConditionMet = outcome.status === 'ok' ? condMet : null;
    const record = {
      at: nowIso(), status: outcome.status, conditionMet: outcome.status === 'ok' ? condMet : null, conditionNote: condNote || null,
      result: String(outcome.text || '').slice(0, 8000),
      error: outcome.error || null, conversationId: conv.id, durationMs, manual
    };
    t.lastRunAt = record.at;
    t.lastStatus = outcome.status;
    t.lastResult = record.result;
    t.lastError = outcome.error;
    t.lastConversationId = conv.id;
    t.runs.unshift(record);
    if (t.runs.length > 30) t.runs.length = 30;
    t.nextRunAt = computeNext(t, Date.now());
    save();
    running.delete(id);
    changed();
    try { emitFn('schedule:run', { id: t.id, title: t.title, agentId: agent.id, agentName: agent.name, ...record }); } catch (_) { /* ignore */ }
    if (notifyFn && (condMet || outcome.status !== 'ok')) {
      try {
        notifyFn({
          title: outcome.status === 'ok' ? `Ütemezett feladat kész: ${t.title}` : `Ütemezett feladat hibázott: ${t.title}`,
          body: outcome.status === 'ok' ? String(outcome.text || '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').slice(0, 180) : String(outcome.error || '').slice(0, 180),
          taskId: t.id, status: outcome.status, conditionMet: condMet
        });
      } catch (_) { /* ignore */ }
    }
    if (!condMet) return { ok: true, skipped: true, conditionMet: false, conditionNote: condNote, ...record, task: publicTask(t) };
    return { ok: outcome.status === 'ok', ...record, task: publicTask(t) };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    t.lastRunAt = nowIso(); t.lastStatus = 'error'; t.lastError = msg; t.nextRunAt = computeNext(t, Date.now());
    t.runs.unshift({ at: t.lastRunAt, status: 'error', result: '', error: msg, conversationId: conv ? conv.id : null, durationMs: Date.now() - startedAt, manual });
    if (t.runs.length > 30) t.runs.length = 30;
    save(); running.delete(id); changed();
    try { emitFn('schedule:run', { id: t.id, title: t.title, agentId: t.agentId, status: 'error', error: msg, result: '', conversationId: conv ? conv.id : null }); } catch (_) { /* ignore */ }
    return { ok: false, error: msg };
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    const due = [];
    for (const t of tasks) {
      if (!t.enabled || running.has(t.id)) continue;
      const dueAt = t.nextRunAt ? Date.parse(t.nextRunAt) : NaN;
      if (!Number.isFinite(dueAt)) { t.nextRunAt = computeNext(t, now); save(); continue; }
      if (dueAt <= now) {
        if (now - dueAt > 12 * 3600 * 1000) {
          // Nagyon régi, lekésett futás (pl. hetekig ki volt kapcsolva a gép): csak újraütemezzük.
          t.nextRunAt = computeNext(t, now); save(); changed();
          continue;
        }
        due.push(t);
      }
    }
    for (const t of due) {
      runTask(t.id).catch((err) => console.error('[scheduler] futási hiba:', err.message || err));
    }
  } finally {
    ticking = false;
  }
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* Esedékes feladatok futtatása (csendes háttérfutáshoz). wait:true → megvárja mindet. */
async function runDue({ wait = false, timeoutMs = 20 * 60 * 1000 } = {}) {
  const nowMs = Date.now();
  const due = [];
  for (const t of tasks) {
    if (!t.enabled || running.has(t.id)) continue;
    const dueAt = t.nextRunAt ? Date.parse(t.nextRunAt) : NaN;
    if (!Number.isFinite(dueAt)) { t.nextRunAt = computeNext(t, nowMs); save(); continue; }
    if (dueAt <= nowMs) {
      if (nowMs - dueAt > 12 * 3600 * 1000) { t.nextRunAt = computeNext(t, nowMs); save(); changed(); continue; }
      due.push(t);
    }
  }
  if (!due.length) return { ran: 0, results: [], started: [] };
  const promises = due.map((t) => runTask(t.id).then((r) => ({
    id: t.id, title: t.title, ok: !!(r && r.ok),
    status: (r && r.status) || (r && r.ok ? 'ok' : 'error'),
    error: (r && r.error) || null
  })).catch((err) => ({ id: t.id, title: t.title, ok: false, status: 'error', error: err.message || String(err) })));
  if (!wait) {
    Promise.all(promises).catch(() => {});
    return { ran: due.length, results: [], started: due.map((t) => ({ id: t.id, title: t.title })) };
  }
  let timerId = null;
  const results = await Promise.race([
    Promise.all(promises),
    new Promise((resolve) => { timerId = setTimeout(() => resolve(null), Math.max(1000, timeoutMs)); if (timerId.unref) timerId.unref(); })
  ]);
  if (timerId) clearTimeout(timerId);
  return { ran: due.length, results: results || [], timedOut: results === null };
}

module.exports = {
  init, load, tick, stop, publicState,
  addTask, updateTask, deleteTask, runTask, runNow: (id) => runTask(id, { manual: true }),
  computeNext, describeFrequency, describeCondition, normalizeCondition, hashText, getTask, list: () => tasks.map(publicTask), WEEKDAYS, runDue
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = tasks.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...tasks[i], ...rec } : { ...rec };
  if (i >= 0) tasks[i] = merged; else tasks.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = tasks.findIndex((x) => x.id === id);
  if (i < 0) return false;
  tasks.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
