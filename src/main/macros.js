'use strict';
/* Makrók (0.3.0): felvett műveletsor „receptként”, egy szóra újra lejátszva.
 *
 * A felvétel egy beszélgetéshez kötődik: amíg fut, a futtató minden sikeres eszközhívást
 * feljegyez (kivéve a titkokat, a küldést, a makró- és háttérfeladat-eszközöket). Leállításkor
 * a lépések névvel és leírással makróként mentődnek a macros.json-ba; a macro_run eszköz
 * (és a felület) ugyanazokat az eszközöket hívja sorban, ugyanazzal a futtatóval.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const MAX_MACROS = 100;
const MAX_STEPS = 60;
const SKIP_TOOLS = new Set([
  'send_message', 'macro_list', 'macro_run', 'macro_record_start', 'macro_record_stop', 'macro_delete',
  'undo_last', 'undo_list', 'job_list', 'job_status', 'job_cancel', 'job_resume', 'job_start',
  'watch_list', 'watch_remove', 'watch_toggle', 'watch_add',
  'browser',
  'request_secret', 'fill_secret', 'list_secrets'
]);

let dataDir = null;
let file = null;
let macros = [];
let loaded = false;
let emitFn = () => {};
const recordings = new Map(); // conversationId → {name, description, agentId, steps, startedAt}

function now() { return new Date().toISOString(); }
function newId() { return `macro_${crypto.randomBytes(5).toString('hex')}`; }

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function init(opts = {}) {
  dataDir = opts.dataDir;
  emitFn = opts.emit || emitFn;
  file = path.join(dataDir, 'macros.json');
  macros = [];
  loaded = true;
  recordings.clear();
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.macros) ? raw.macros : []);
      macros = list.filter((m) => m && m.name).map(normalizeMacro);
    }
  } catch (err) { console.error('[macros] betöltési hiba:', err.message || err); }
}

function normalizeMacro(m = {}) {
  return {
    id: m.id || newId(),
    name: String(m.name || 'Makró').slice(0, 80),
    description: String(m.description || '').slice(0, 400),
    agentId: m.agentId || null,
    steps: Array.isArray(m.steps) ? m.steps.filter((s) => s && s.tool).map((s) => ({ tool: String(s.tool), args: s.args && typeof s.args === 'object' ? s.args : {} })) : [],
    createdAt: m.createdAt || now(),
    updatedAt: m.updatedAt || now(),
    runCount: Number(m.runCount) || 0,
    lastRunAt: m.lastRunAt || null,
    lastConversationId: m.lastConversationId || null
  };
}

function save() {
  if (!file) return;
  try { store.writeJson(file, { version: 1, macros }); } catch (err) { console.error('[macros] mentési hiba:', err.message || err); }
}

function changed() {
  try { emitFn('macros:changed', publicState()); } catch (_) { /* ignore */ }
}

function publicMacro(m) {
  return { ...m, steps: m.steps.map((s) => ({ tool: s.tool, args: s.args })), recording: false };
}

function publicState() {
  const recs = [...recordings.entries()].map(([conversationId, r]) => ({ conversationId, name: r.name, description: r.description, agentId: r.agentId, stepCount: r.steps.length, startedAt: r.startedAt }));
  return { macros: macros.map(publicMacro), recordings: recs, total: macros.length };
}

function list() { return macros.map(publicMacro); }
function get(id) { return macros.find((m) => m.id === id) || null; }

function find(nameOrId) {
  const key = String(nameOrId || '').trim();
  if (!key) return null;
  const byId = macros.find((m) => m.id === key);
  if (byId) return byId;
  const n = norm(key);
  if (!n) return null;
  const exact = macros.find((m) => norm(m.name) === n);
  if (exact) return exact;
  const partial = macros.filter((m) => norm(m.name).includes(n) || n.includes(norm(m.name)));
  if (partial.length === 1) return partial[0];
  const byDesc = macros.find((m) => norm(m.description).includes(n));
  return byDesc || null;
}

function uniqueName(name) {
  const base = String(name || 'Makró').trim().slice(0, 70) || 'Makró';
  if (!macros.some((m) => norm(m.name) === norm(base))) return base;
  let i = 2;
  while (macros.some((m) => norm(m.name) === norm(`${base} ${i}`))) i += 1;
  return `${base} ${i}`;
}

function add({ name, description = '', agentId = null, steps = [] } = {}) {
  const clean = String(name || '').trim();
  if (!clean) return { ok: false, error: 'A makrónak kell egy név.' };
  const cleanSteps = (Array.isArray(steps) ? steps : []).filter((s) => s && s.tool && !SKIP_TOOLS.has(s.tool)).slice(0, MAX_STEPS).map((s) => ({ tool: s.tool, args: s.args && typeof s.args === 'object' ? s.args : {} }));
  if (!cleanSteps.length) return { ok: false, error: 'A makróhoz nem tartozik felvett lépés.' };
  const existing = macros.find((m) => norm(m.name) === norm(clean));
  if (existing) {
    existing.steps = cleanSteps;
    existing.description = String(description || existing.description || '').slice(0, 400);
    existing.agentId = agentId || existing.agentId;
    existing.updatedAt = now();
    save(); changed();
    return { ok: true, macro: publicMacro(existing), updated: true };
  }
  if (macros.length >= MAX_MACROS) return { ok: false, error: `Legfeljebb ${MAX_MACROS} makró tárolható.` };
  const macro = normalizeMacro({ id: newId(), name: uniqueName(clean), description, agentId, steps: cleanSteps });
  macros.push(macro);
  save(); changed();
  return { ok: true, macro: publicMacro(macro) };
}

function update(id, patch = {}) {
  const m = get(id);
  if (!m) return { ok: false, error: 'Nincs ilyen makró.' };
  if (patch.name !== undefined) { const n = String(patch.name || '').trim().slice(0, 70); if (n) m.name = n; }
  if (patch.description !== undefined) m.description = String(patch.description || '').slice(0, 400);
  if (patch.agentId !== undefined) m.agentId = patch.agentId || null;
  if (Array.isArray(patch.steps)) m.steps = patch.steps.filter((s) => s && s.tool).map((s) => ({ tool: s.tool, args: s.args || {} }));
  m.updatedAt = now();
  save(); changed();
  return { ok: true, macro: publicMacro(m) };
}

function remove(nameOrId) {
  const m = find(nameOrId);
  if (!m) return { ok: false, error: 'Nincs ilyen makró.' };
  macros = macros.filter((x) => x.id !== m.id);
  save(); changed();
  return { ok: true, name: m.name };
}

/* ------------------------------ felvétel -------------------------------- */

function isRecording(conversationId) { return recordings.has(conversationId); }
function recordingFor(conversationId) { return recordings.get(conversationId) || null; }

function startRecording(conversationId, { name, description = '', agentId = null } = {}) {
  if (!conversationId) return { ok: false, error: 'A makró felvételéhez beszélgetés kell.' };
  if (recordings.has(conversationId)) return { ok: false, error: 'Ebben a beszélgetésben már folyik egy makró felvétele.' };
  const rec = { name: String(name || '').trim() || `Makró ${macros.length + 1}`, description: String(description || ''), agentId: agentId || null, steps: [], startedAt: now() };
  recordings.set(conversationId, rec);
  changed();
  return { ok: true, recording: { conversationId, name: rec.name, description: rec.description, startedAt: rec.startedAt } };
}

function recordStep(conversationId, tool, args) {
  const rec = recordings.get(conversationId);
  if (!rec || !tool) return false;
  if (SKIP_TOOLS.has(tool)) return false;
  if (rec.steps.length >= MAX_STEPS) return false;
  let cleanArgs = {};
  try { cleanArgs = JSON.parse(JSON.stringify(args || {})); } catch (_) { cleanArgs = {}; }
  rec.steps.push({ tool, args: cleanArgs });
  return true;
}

function stopRecording(conversationId, { save: doSave = true, name } = {}) {
  const rec = recordings.get(conversationId);
  if (!rec) return { ok: false, error: 'Ebben a beszélgetésben nincs folyamatban makró felvétel.' };
  recordings.delete(conversationId);
  changed();
  if (!doSave) return { ok: true, saved: false, steps: rec.steps.length };
  if (!rec.steps.length) return { ok: false, error: 'Nem vettem fel egyetlen lépést sem – a felvétel alatt végezz el legalább egy műveletet.', saved: false, steps: 0 };
  const res = add({ name: name || rec.name, description: rec.description, agentId: rec.agentId, steps: rec.steps });
  if (!res.ok) return { ...res, saved: false };
  return { ok: true, saved: true, macro: res.macro, updated: !!res.updated, steps: rec.steps.length };
}

function cancelRecording(conversationId) {
  const had = recordings.delete(conversationId);
  if (had) changed();
  return { ok: had };
}

function markRun(id, conversationId) {
  const m = get(id);
  if (!m) return;
  m.runCount += 1;
  m.lastRunAt = now();
  m.lastConversationId = conversationId || null;
  save(); changed();
}

/* {{kulcs}} helyettesítés a lépések szöveges argumentumaiban. */
function applyParams(value, params) {
  if (!params || typeof params !== 'object') return value;
  if (typeof value === 'string') {
    return value.replace(/\{\{\s*([a-zA-Z0-9_áéíóöőúüűÁÉÍÓÖŐÚÜŰ-]+)\s*\}\}/g, (m, key) => {
      if (params[key] !== undefined) return String(params[key]);
      if (key === 'input' || key === 'bemenet') return params.input !== undefined ? String(params.input) : m;
      return m;
    });
  }
  if (Array.isArray(value)) return value.map((v) => applyParams(v, params));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = applyParams(value[k], params);
    return out;
  }
  return value;
}

function resolveSteps(macro, params) {
  return macro.steps.map((s) => ({ tool: s.tool, args: applyParams(s.args, params || {}) }));
}

function describe(macro) {
  const lines = [`Makró: ${macro.name}${macro.description ? ` – ${macro.description}` : ''} (${macro.id})`, `Lépések: ${macro.steps.length}`];
  macro.steps.forEach((s, i) => {
    let a = '';
    try { a = JSON.stringify(s.args); } catch (_) { a = ''; }
    if (a.length > 180) a = `${a.slice(0, 180)}…`;
    lines.push(`${i + 1}. ${s.tool} ${a}`);
  });
  lines.push(`Futtatva: ${macro.runCount} alkalommal${macro.lastRunAt ? ` (legutóbb: ${macro.lastRunAt.slice(0, 16).replace('T', ' ')})` : ''}`);
  return lines.join('\n');
}

module.exports = {
  init, list, get, find, add, update, remove, describe, resolveSteps, applyParams, markRun,
  startRecording, recordStep, stopRecording, cancelRecording, isRecording, recordingFor,
  publicState, SKIP_TOOLS,
  _reset: () => { macros = []; loaded = false; recordings.clear(); }
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A felhőből érkező rekord az átadott updatedAt-tal, változtatás nélkül kerül be
 * (nincs új időbélyeg, különben a két eszköz ide-oda küldené ugyanazt). */
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const i = macros.findIndex((x) => x.id === rec.id);
  const merged = i >= 0 ? { ...macros[i], ...rec } : { ...rec };
  if (i >= 0) macros[i] = merged; else macros.push(merged);
  save(); changed(); return true;
}
function syncDel(id) {
  const i = macros.findIndex((x) => x.id === id);
  if (i < 0) return false;
  macros.splice(i, 1); save(); changed(); return true;
}
module.exports.syncPut = syncPut;
module.exports.syncDel = syncDel;
