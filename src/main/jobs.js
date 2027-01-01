'use strict';
/* Háttérfeladatok (0.3.0): megszakítás után folytatható, háttérben futó feladatok.
 *
 * Egy feladat a saját beszélgetésében fut (a saját ügynökével), a futás állapotát (a modellnek
 * küldött üzenetek, a lépésszám, a függőben lévő fájl- és válaszkártyák) minden kör után a lemezre
 * mentjük (checkpoints/<beszélgetés>.json). Ha az app bezárul, vagy a futás elakad (CAPTCHA,
 * bejelentkezés), a feladat „megszakadt” / „válaszra vár” állapotban marad, és a Folytatás
 * ugyanonnan veszi fel, ahol abbahagyta. A felület a háttérben futó feladatokat nem blokkolja:
 * közben más beszélgetésben lehet dolgozni.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

let dataDir = null;
let jobsFile = null;
let ckDir = null;
let emitFn = () => {};
let notifyFn = () => {};
let runnerRef = null;
let jobs = [];
let loaded = false;
let autoResumeRunning = false;

const ACTIVE_STATES = new Set(['queued', 'running']);
const RESUMABLE = new Set(['needs_user', 'interrupted', 'paused']);
const MAX_JOBS = 200;

function now() { return new Date().toISOString(); }
function newId() { return `job_${crypto.randomBytes(6).toString('hex')}`; }
function isReady() { return !!dataDir && loaded; }
function changed() { try { emitFn('jobs:changed', publicState()); } catch (_) { /* ignore */ } }

function init(opts = {}) {
  dataDir = opts.dataDir;
  emitFn = opts.emit || emitFn;
  notifyFn = opts.notify || notifyFn;
  if (opts.runner) runnerRef = opts.runner;
  jobsFile = path.join(dataDir, 'jobs.json');
  ckDir = path.join(dataDir, 'checkpoints');
  try { fs.mkdirSync(ckDir, { recursive: true }); } catch (_) { /* ignore */ }
  load();
}

function normalizeJob(j = {}) {
  return {
    id: j.id || newId(),
    title: String(j.title || 'Háttérfeladat').slice(0, 120),
    agentId: j.agentId || 'byte',
    instruction: String(j.instruction || ''),
    origin: j.origin && j.origin.conversationId ? { conversationId: j.origin.conversationId, agentId: j.origin.agentId || null } : null,
    conversationId: j.conversationId || null,
    status: j.status || 'queued',
    source: j.source || 'manual',
    notify: j.notify !== false,
    steps: Number(j.steps) || 0,
    rounds: Number(j.rounds) || 0,
    resumeCount: Number(j.resumeCount) || 0,
    result: String(j.result || ''),
    error: j.error || null,
    waiting: j.waiting || null,
    cancelRequested: !!j.cancelRequested,
    createdAt: j.createdAt || now(),
    updatedAt: j.updatedAt || now(),
    startedAt: j.startedAt || null,
    finishedAt: j.finishedAt || null,
    events: Array.isArray(j.events) ? j.events.slice(-40) : []
  };
}

function load() {
  jobs = [];
  loaded = true;
  try {
    if (jobsFile && fs.existsSync(jobsFile)) {
      const raw = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.jobs) ? raw.jobs : []);
      jobs = list.map(normalizeJob);
    }
  } catch (err) {
    console.error('[jobs] nem sikerült betölteni:', err.message || err);
    jobs = [];
  }
}

function save() {
  try { store.writeJson(jobsFile, { version: 1, jobs }); } catch (err) { console.error('[jobs] mentési hiba:', err.message || err); }
}

function addEvent(job, text) {
  job.events.push({ at: now(), text: String(text).slice(0, 300) });
  if (job.events.length > 40) job.events = job.events.slice(-40);
}

function get(id) { return jobs.find((j) => j.id === id) || null; }
function findByConversation(conversationId) {
  if (!conversationId) return null;
  // A legutóbb létrehozott, még aktív vagy válaszra váró feladat számít.
  const list = jobs.filter((j) => j.conversationId === conversationId);
  return list.find((j) => ACTIVE_STATES.has(j.status) || j.status === 'needs_user') || list[0] || null;
}

/* ------------------------------ checkpoint ------------------------------- */

function ckPath(conversationId) {
  const safe = String(conversationId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ckDir, `${safe}.json`);
}

function saveCheckpoint(conversationId, checkpoint) {
  if (!isReady() || !conversationId) return false;
  try {
    fs.mkdirSync(ckDir, { recursive: true });
    const file = ckPath(conversationId);
    const tmp = `${file}.tmp`;
    const data = { ...checkpoint, conversationId, updatedAt: now() };
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    console.error('[jobs] checkpoint mentési hiba:', err.message || err);
    return false;
  }
}

function loadCheckpoint(conversationId) {
  if (!isReady() || !conversationId) return null;
  try {
    const file = ckPath(conversationId);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || !Array.isArray(data.messages) || !data.messages.length) return null;
    return data;
  } catch (_) { return null; }
}

function clearCheckpoint(conversationId) {
  if (!conversationId) return;
  try {
    const file = ckPath(conversationId);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (_) { /* ignore */ }
}

function listCheckpoints() {
  if (!isReady()) return [];
  try {
    return fs.readdirSync(ckDir).filter((f) => f.endsWith('.json')).map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(ckDir, f), 'utf8')); } catch (_) { return null; }
    }).filter(Boolean);
  } catch (_) { return []; }
}

/* ------------------------------- indítás -------------------------------- */

function publicJob(j) {
  return {
    id: j.id, title: j.title, agentId: j.agentId, instruction: j.instruction, origin: j.origin,
    conversationId: j.conversationId, status: j.status, source: j.source, notify: j.notify,
    steps: j.steps, rounds: j.rounds, resumeCount: j.resumeCount,
    result: String(j.result || '').slice(0, 1500), error: j.error, waiting: j.waiting,
    createdAt: j.createdAt, updatedAt: j.updatedAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
    events: j.events.slice(-8),
    running: !!j.conversationId && !!(runnerRef && runnerRef.activeRuns && [...runnerRef.activeRuns.values()].some((r) => r.conversationId === j.conversationId))
  };
}

function publicState() {
  const list = jobs.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const counts = { running: 0, queued: 0, needs_user: 0, interrupted: 0, done: 0, error: 0, cancelled: 0 };
  for (const j of jobs) if (counts[j.status] !== undefined) counts[j.status] += 1;
  return { jobs: list.slice(0, 60).map(publicJob), counts, total: jobs.length };
}

function launch(id) {
  const job = get(id);
  if (!job) return { ok: false, error: 'Nincs ilyen háttérfeladat.' };
  if (!runnerRef) return { ok: false, error: 'A háttérfuttató még nem áll kész.' };
  if (!job.conversationId) return { ok: false, error: 'A feladathoz nem tartozik beszélgetés.' };
  job.cancelRequested = false;
  job.status = 'running';
  job.error = null;
  if (!job.startedAt) job.startedAt = now();
  job.updatedAt = now();
  addEvent(job, job.resumeCount > 0 ? `Folytatás (${job.resumeCount + 1}. próba)` : 'Elindult');
  save();
  changed();
  const res = runnerRef.startTurn(job.conversationId, { jobId: job.id });
  if (!res || !res.ok) {
    // Lehet, hogy épp fut ugyanabban a beszélgetésben: akkor nem hiba, csak megvárjuk a végét.
    if (res && res.runId) return { ok: true, runId: res.runId, alreadyRunning: true };
    job.status = 'error';
    job.error = (res && res.error) || 'A futás nem indult el.';
    job.finishedAt = now();
    addEvent(job, `Hiba: ${job.error}`);
    save(); changed();
    return { ok: false, error: job.error };
  }
  return { ok: true, runId: res.runId };
}

function startJob({ agentId, title, instruction, origin = null, source = 'manual', notify = true } = {}) {
  if (!isReady()) return { ok: false, error: 'A háttérfeladatok még nem állnak kész.' };
  const agent = store.getAgent(agentId);
  if (!agent) return { ok: false, error: 'Az ügynök nem található.' };
  const text = String(instruction || '').trim();
  if (!text) return { ok: false, error: 'Hiányzik a feladat leírása.' };
  const cleanTitle = String(title || text.replace(/\s+/g, ' ').slice(0, 60) || 'Háttérfeladat').slice(0, 100);
  let conv;
  try {
    conv = store.createConversation({ ownerType: 'agent', ownerId: agent.id, title: `Háttérfeladat: ${cleanTitle}`.slice(0, 90) });
    conv.titleAuto = false;
    conv.backgroundJob = true;
    conv.messages.push({ id: store.uid('msg'), role: 'user', content: text, createdAt: now(), meta: { jobId: null, background: true } });
    store.saveConversation(conv);
  } catch (err) {
    return { ok: false, error: `Nem sikerült létrehozni a feladat beszélgetését: ${err.message || err}` };
  }
  const job = normalizeJob({
    id: newId(), title: cleanTitle, agentId: agent.id, instruction: text,
    origin: origin && origin.conversationId ? { conversationId: origin.conversationId, agentId: origin.agentId || null } : null,
    conversationId: conv.id, status: 'queued', source, notify, createdAt: now(), updatedAt: now(),
    events: [{ at: now(), text: `Létrehozva (${agent.name})` }]
  });
  jobs.unshift(job);
  if (jobs.length > MAX_JOBS) jobs.length = MAX_JOBS;
  save();
  try { emitFn('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
  changed();
  launch(job.id);
  return { ok: true, job: publicJob(job), id: job.id, conversationId: conv.id };
}

function resume(id, { answer = '' } = {}) {
  const job = get(id);
  if (!job) return { ok: false, error: 'Nincs ilyen háttérfeladat.' };
  if (!RESUMABLE.has(job.status)) return { ok: false, error: `A feladat most nem folytatható (állapot: ${job.status}).` };
  const conv = store.getConversation(job.conversationId);
  if (!conv) return { ok: false, error: 'A feladat beszélgetése már nem létezik.' };
  const text = String(answer || '').trim() || 'Folytasd ott, ahol abbahagytad.';
  const msg = { id: store.uid('msg'), role: 'user', content: text, createdAt: now(), meta: { jobId: job.id, resume: true } };
  conv.messages.push(msg);
  store.saveConversation(conv);
  try { emitFn('message:added', { conversationId: conv.id, message: msg }); } catch (_) { /* ignore */ }
  try { emitFn('conversations:changed', { conversationId: conv.id }); } catch (_) { /* ignore */ }
  job.resumeCount += 1;
  job.waiting = null;
  job.updatedAt = now();
  save();
  const res = launch(job.id);
  if (!res.ok) return res;
  return { ok: true, job: publicJob(job), runId: res.runId };
}

function cancel(id) {
  const job = get(id);
  if (!job) return { ok: false, error: 'Nincs ilyen háttérfeladat.' };
  if (ACTIVE_STATES.has(job.status)) {
    job.cancelRequested = true;
    let stopped = false;
    if (runnerRef && runnerRef.activeRuns) {
      for (const [runId, info] of runnerRef.activeRuns.entries()) {
        if (info.conversationId === job.conversationId) { try { runnerRef.stopRun(runId); stopped = true; } catch (_) { /* ignore */ } }
      }
    }
    if (!stopped) {
      job.status = 'cancelled';
      job.finishedAt = now();
      addEvent(job, 'Leállítva');
      save(); changed();
    }
    return { ok: true };
  }
  if (RESUMABLE.has(job.status)) {
    job.status = 'cancelled';
    job.finishedAt = now();
    job.waiting = null;
    addEvent(job, 'Leállítva');
    clearCheckpoint(job.conversationId);
    save(); changed();
    return { ok: true };
  }
  return { ok: true };
}

function remove(id) {
  const idx = jobs.findIndex((j) => j.id === id);
  if (idx < 0) return { ok: false, error: 'Nincs ilyen háttérfeladat.' };
  const job = jobs[idx];
  if (ACTIVE_STATES.has(job.status)) return { ok: false, error: 'A futó feladatot előbb állítsd le.' };
  jobs.splice(idx, 1);
  clearCheckpoint(job.conversationId);
  save(); changed();
  return { ok: true };
}

/* ---------------------------- futás vége hook ---------------------------- */

function deliverToOrigin(job, text) {
  if (!job.origin || !job.origin.conversationId || job.origin.conversationId === job.conversationId) return;
  const originConv = store.getConversation(job.origin.conversationId);
  if (!originConv) return;
  const agent = store.getAgent(job.agentId);
  const msg = {
    id: store.uid('msg'), role: 'assistant', createdAt: now(),
    senderId: agent ? agent.id : job.agentId,
    senderName: agent ? agent.name : 'Ügynök',
    senderEmoji: agent ? (agent.emoji || '🤖') : '🤖',
    senderAvatar: agent ? (agent.avatar || null) : null,
    senderKind: agent ? agent.kind : 'byte',
    content: text,
    meta: { fromJob: job.id, jobTitle: job.title, jobConversationId: job.conversationId }
  };
  originConv.messages.push(msg);
  try { store.saveConversation(originConv); } catch (_) { /* ignore */ }
  try { emitFn('message:added', { conversationId: originConv.id, message: msg }); } catch (_) { /* ignore */ }
}

function notify(payload) {
  try { if (notifyFn) notifyFn(payload); } catch (_) { /* ignore */ }
}

// A futtató (agent-runner) hívja, amikor egy kör véget ér (kész, hiba, megszakítva, válaszra vár).
function onRunEnd(info = {}) {
  if (!isReady()) return null;
  const job = info.jobId ? get(info.jobId) : findByConversation(info.conversationId);
  if (!job) return null;
  if (job.conversationId !== info.conversationId) return null;
  // Ha a felhasználó egy már befejezett feladat beszélgetésében folytatja a csevegést, az nem
  // újraindítja a feladatot: csak a futó vagy válaszra váró feladatot zárjuk le innen.
  if (!info.jobId && !ACTIVE_STATES.has(job.status) && job.status !== 'needs_user') return null;
  const status = info.status || 'done';
  job.updatedAt = now();
  const agent = store.getAgent(job.agentId);
  const agentName = agent ? agent.name : 'Az ügynök';
  if (status === 'done') {
    job.status = 'done';
    job.result = String(info.text || '').slice(0, 8000);
    job.finishedAt = now();
    job.waiting = null;
    addEvent(job, 'Kész');
    clearCheckpoint(job.conversationId);
    save(); changed();
    deliverToOrigin(job, `**Háttérfeladat kész: ${job.title}**\n\n${String(info.text || '').slice(0, 3000)}`);
    if (job.notify) notify({ title: `Háttérfeladat kész: ${job.title}`, body: String(info.text || '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').slice(0, 180), jobId: job.id, conversationId: job.conversationId });
  } else if (status === 'needs_user') {
    job.status = 'needs_user';
    job.waiting = info.blocked || { kind: 'wait', reason: 'A felhasználó válaszára van szükség.' };
    job.result = String(info.text || '').slice(0, 4000);
    addEvent(job, `Elakadt: ${job.waiting.reason || job.waiting.kind}`);
    save(); changed();
    deliverToOrigin(job, `**A(z) ${agentName} elakadt a(z) „${job.title}” háttérfeladatban.**\n\n${job.waiting.reason || ''}\n\nVálaszolj itt, vagy nyisd meg a feladatot az Automatizálás panelen, és folytasd.`);
    if (job.notify) notify({ title: `Háttérfeladat elakadt: ${job.title}`, body: String(job.waiting.reason || 'Válaszra van szükség.').slice(0, 180), jobId: job.id, conversationId: job.conversationId });
  } else if (status === 'aborted') {
    if (job.cancelRequested) {
      job.status = 'cancelled';
      job.finishedAt = now();
      addEvent(job, 'Leállítva');
      clearCheckpoint(job.conversationId);
    } else {
      job.status = 'interrupted';
      addEvent(job, 'Megszakítva – a checkpoint megvan, folytatható');
    }
    save(); changed();
    // 0.3.1: ha a feladat nem szándékos leállítás miatt szakadt meg (pl. hiba, leállt futás), szólunk.
    // Az alkalmazás bezárásakor (shuttingDown) és kézi leállításkor nem értesítünk.
    if (!job.cancelRequested && !info.shuttingDown && job.notify) {
      notify({ title: `Háttérfeladat megszakadt: ${job.title}`, body: 'A futás megszakadt, de a checkpoint megvan – a feladat onnan folytatható, ahol abbamaradt.', kind: 'job-interrupted', jobId: job.id, conversationId: job.conversationId });
    }
  } else {
    job.status = 'error';
    job.error = String(info.error || 'Hiba történt a futtatás közben.').slice(0, 2000);
    job.finishedAt = now();
    addEvent(job, `Hiba: ${job.error}`);
    clearCheckpoint(job.conversationId);
    save(); changed();
    deliverToOrigin(job, `**A(z) „${job.title}” háttérfeladat hibával állt le.**\n\n${job.error}`);
    if (job.notify) notify({ title: `Háttérfeladat hibázott: ${job.title}`, body: job.error.slice(0, 180), jobId: job.id, conversationId: job.conversationId });
  }
  return publicJob(job);
}

/* ------------------------- újraindítás és folytatás ----------------------- */

// Az app indulásakor: a futás közben megszakadt feladatok és a magára maradt checkpointok
// „megszakadt” állapotba kerülnek, hogy a felület felajánlhassa (vagy magától elindítsa) a folytatást.
function recoverOnStartup({ autoResume = false, delayMs = 2500 } = {}) {
  if (!isReady()) return { recovered: [], resumed: 0 };
  let dirty = false;
  for (const job of jobs) {
    if (ACTIVE_STATES.has(job.status)) {
      job.status = 'interrupted';
      job.updatedAt = now();
      addEvent(job, 'Az alkalmazás bezárult futás közben – folytatható');
      dirty = true;
    }
  }
  const known = new Set(jobs.map((j) => j.conversationId));
  for (const ck of listCheckpoints()) {
    if (!ck || !ck.conversationId || known.has(ck.conversationId)) continue;
    const conv = store.getConversation(ck.conversationId);
    if (!conv) { clearCheckpoint(ck.conversationId); continue; }
    const job = normalizeJob({
      id: newId(), title: (conv.title || 'Megszakadt beszélgetés').slice(0, 100), agentId: ck.agentId || conv.ownerId || 'byte',
      instruction: '', conversationId: ck.conversationId, origin: null, status: 'interrupted', source: 'chat', notify: false,
      createdAt: now(), updatedAt: now(),
      events: [{ at: now(), text: 'Megszakadt futás – folytatható' }]
    });
    jobs.unshift(job);
    dirty = true;
  }
  if (dirty) { save(); changed(); }
  const interrupted = jobs.filter((j) => j.status === 'interrupted');
  let resumed = 0;
  if (autoResume && interrupted.length) {
    autoResumeInterrupted({ delayMs }).catch(() => {});
    resumed = interrupted.length;
  }
  return { recovered: interrupted.map(publicJob), resumed };
}

// A megszakadt feladatokat sorban folytatja (nem indít egyszerre többet).
async function autoResumeInterrupted({ delayMs = 2500, timeoutMs = 20 * 60 * 1000 } = {}) {
  if (autoResumeRunning) return 0;
  autoResumeRunning = true;
  let count = 0;
  try {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    for (;;) {
      const job = jobs.find((j) => j.status === 'interrupted');
      if (!job) break;
      const res = resume(job.id, { answer: 'Az alkalmazás újraindult, a futás félbeszakadt. Folytasd ott, ahol abbahagytad, és ne ismételd meg, ami már elkészült.' });
      if (!res.ok) {
        job.status = 'error';
        job.error = res.error || 'A folytatás nem indult el.';
        job.finishedAt = now();
        save(); changed();
        continue;
      }
      count += 1;
      await waitForJob(job.id, { timeoutMs });
    }
  } finally { autoResumeRunning = false; }
  return count;
}

async function waitForJob(id, { timeoutMs = 20 * 60 * 1000 } = {}) {
  const started = Date.now();
  for (;;) {
    const job = get(id);
    if (!job || !ACTIVE_STATES.has(job.status)) return job;
    if (Date.now() - started > timeoutMs) return job;
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function waitForIdle({ timeoutMs = 20 * 60 * 1000 } = {}) {
  const started = Date.now();
  for (;;) {
    const busy = jobs.some((j) => ACTIVE_STATES.has(j.status)) || (runnerRef && runnerRef.activeRuns && [...runnerRef.activeRuns.values()].some((r) => jobs.some((j) => j.conversationId === r.conversationId)));
    if (!busy) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
}

// A futtató jelzi az előrehaladást (lépések, körök) – a napló és a felület ebből látja, hol tart.
function noteProgress(id, { steps, rounds } = {}) {
  const job = id ? get(id) : null;
  if (!job) return;
  if (steps !== undefined && steps !== null) job.steps = Number(steps) || 0;
  if (rounds !== undefined && rounds !== null) job.rounds = Number(rounds) || 0;
  job.updatedAt = now();
  save();
}
// Ha a felhasználó közvetlenül a feladat beszélgetésében válaszol (nem a Folytatás gombbal),
// a feladat újra futó állapotba kerül.
function markRunning(id) {
  const job = id ? get(id) : null;
  if (!job) return;
  if (job.status === 'running' || job.status === 'queued') return;
  if (job.status !== 'needs_user' && job.status !== 'interrupted' && job.status !== 'paused') return;
  job.status = 'running';
  job.waiting = null;
  job.error = null;
  if (!job.startedAt) job.startedAt = now();
  job.updatedAt = now();
  addEvent(job, 'Folytatás a beszélgetésben adott válasszal');
  save(); changed();
}

function list() { return jobs.map(publicJob); }

function describe(job) {
  if (!job) return '';
  const agent = store.getAgent(job.agentId);
  const statusText = { queued: 'Sorban', running: 'Fut', needs_user: 'Válaszra vár', interrupted: 'Megszakadt', paused: 'Szünetel', done: 'Kész', error: 'Hiba', cancelled: 'Leállítva' }[job.status] || job.status;
  const lines = [`Feladat: ${job.title} (${job.id})`, `Ügynök: ${agent ? agent.name : job.agentId}`, `Állapot: ${statusText}`, `Lépések: ${job.steps}, körök: ${job.rounds}, folytatások: ${job.resumeCount}`];
  if (job.waiting) lines.push(`Elakadás: ${job.waiting.kind || ''} – ${job.waiting.reason || ''}${job.waiting.url ? ` (${job.waiting.url})` : ''}`);
  if (job.error) lines.push(`Hiba: ${job.error}`);
  if (job.result) lines.push(`Eredmény:\n${String(job.result).slice(0, 3000)}`);
  if (job.events && job.events.length) lines.push(`Események:\n${job.events.slice(-6).map((e) => `- ${String(e.at).slice(11, 19)} ${e.text}`).join('\n')}`);
  return lines.join('\n');
}

module.exports = {
  init, isReady, startJob, list, get, findByConversation, resume, cancel, remove, onRunEnd, noteProgress, markRunning,
  publicState, publicJob, describe, saveCheckpoint, loadCheckpoint, clearCheckpoint, listCheckpoints,
  recoverOnStartup, autoResumeInterrupted, waitForIdle, waitForJob, ACTIVE_STATES, RESUMABLE,
  _reset: () => { jobs = []; loaded = false; autoResumeRunning = false; }
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = jobs.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...jobs[i], ...rec } : { ...rec };
  if (i >= 0) jobs[i] = merged; else jobs.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = jobs.findIndex((x) => x.id === id);
  if (i < 0) return false;
  jobs.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
