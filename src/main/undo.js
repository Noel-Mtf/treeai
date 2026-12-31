'use strict';
/* Visszavonás (0.3.0): „mégis vissza” fájl- és szerkesztési műveleteknél.
 *
 * Minden olyan eszköz, ami fájlt, Fájltudást, szerkesztő dokumentumot vagy jegyzetet módosít,
 * a művelet ELŐTT pillanatképet készít (a régi tartalommal). A pillanatkép azonosítója a
 * válasz végén @@TREEAI_UNDO@@<id> jelölőként utazik, a futtató leszedi, és felteszi a
 * műveletkártyára és a fájlkártyákra – a felületen „Visszavonás” gomb lesz belőle.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const ed = require('./editor');
const fk = require('./fileknowledge');

const MAX_ENTRIES = 80;
const MAX_SNAPSHOT = 3 * 1024 * 1024;

let dataDir = null;
let file = null;
let entries = [];
let loaded = false;
let emitFn = () => {};

function now() { return new Date().toISOString(); }
function newId() { return `undo_${crypto.randomBytes(5).toString('hex')}`; }

function init(opts = {}) {
  dataDir = opts.dataDir;
  emitFn = opts.emit || emitFn;
  file = path.join(dataDir, 'undo.json');
  entries = [];
  loaded = true;
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.entries) ? raw.entries : []);
      entries = list.filter((e) => e && e.id);
    }
  } catch (err) { console.error('[undo] betöltési hiba:', err.message || err); }
}

function save() {
  if (!file) return;
  try { store.writeJson(file, { version: 1, entries }); } catch (err) { console.error('[undo] mentési hiba:', err.message || err); }
}

function changed() {
  try { emitFn('undo:changed', publicState()); } catch (_) { /* ignore */ }
}

function readSnapshot(abs) {
  try {
    if (!fs.existsSync(abs)) return { existed: false, content: null, size: 0, tooBig: false };
    const stat = fs.statSync(abs);
    if (!stat.isFile()) return { existed: true, content: null, size: stat.size, tooBig: true };
    if (stat.size > MAX_SNAPSHOT) return { existed: true, content: null, size: stat.size, tooBig: true };
    return { existed: true, content: fs.readFileSync(abs).toString('base64'), size: stat.size, tooBig: false };
  } catch (_) { return { existed: false, content: null, size: 0, tooBig: false }; }
}

function push(entry) {
  if (!loaded) return null;
  entries.push(entry);
  while (entries.length > MAX_ENTRIES) entries.shift();
  save();
  changed();
  return entry.id;
}

/* Pillanatkép egy fájlról (még a módosítás előtt). kind: 'file' | 'fk' */
function snapshotFile({ kind = 'file', agentId = null, conversationId = null, tool = 'write_file', abs, rel = null, label = '' } = {}) {
  if (!loaded || !abs) return null;
  const snap = readSnapshot(abs);
  const entry = {
    id: newId(), at: now(), kind, tool, agentId, conversationId, abs, path: rel || path.basename(abs),
    label: label || `${tool}: ${rel || path.basename(abs)}`, before: snap, reverted: false, revertedAt: null
  };
  return push(entry);
}

function snapshotEditor({ agentId = null, conversationId = null, tool = 'editor_edit', docId, docName = '', content = '', label = '' } = {}) {
  if (!loaded || !docId) return null;
  const entry = {
    id: newId(), at: now(), kind: 'editor', tool, agentId, conversationId, docId, docName,
    path: docName, label: label || `${tool}: ${docName}`,
    before: { text: String(content === undefined || content === null ? '' : content) }, reverted: false, revertedAt: null
  };
  return push(entry);
}

function snapshotEditorDisk({ agentId = null, conversationId = null, tool = 'editor_save', docId, docName = '', abs, label = '' } = {}) {
  if (!loaded || !abs) return null;
  const snap = readSnapshot(abs);
  const entry = {
    id: newId(), at: now(), kind: 'editor_disk', tool, agentId, conversationId, docId, docName, abs,
    path: abs, label: label || `${tool}: ${docName || path.basename(abs)}`,
    before: snap, reverted: false, revertedAt: null
  };
  return push(entry);
}

function snapshotNote({ agentId = null, conversationId = null, tool = 'note_update', noteId, title = '', body = '', label = '' } = {}) {
  if (!loaded || !noteId) return null;
  const entry = {
    id: newId(), at: now(), kind: 'note', tool, agentId, conversationId, noteId, path: title,
    label: label || `${tool}: ${title}`, before: { title, body: String(body || '') }, reverted: false, revertedAt: null
  };
  return push(entry);
}

function get(id) { return entries.find((e) => e.id === id) || null; }

function restoreDisk(abs, before) {
  if (!before) throw new Error('Hiányzik a pillanatkép.');
  if (before.existed) {
    if (before.tooBig || before.content === null || before.content === undefined) throw new Error('A fájl túl nagy volt a pillanatképhez, nem állítható vissza.');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, Buffer.from(before.content, 'base64'));
  } else if (fs.existsSync(abs)) {
    fs.unlinkSync(abs);
  }
}

function revert(id) {
  const entry = get(id);
  if (!entry) return { ok: false, error: 'Nincs ilyen visszavonható művelet (lehet, hogy már visszavonták, vagy újraindult az app).' };
  if (entry.reverted) return { ok: false, error: 'Ezt a műveletet már visszavonták.' };
  try {
    if (entry.kind === 'file' || entry.kind === 'fk') {
      restoreDisk(entry.abs, entry.before);
      if (entry.kind === 'fk') { try { emitFn('fk:changed', {}); } catch (_) { /* ignore */ } }
      else { try { emitFn('files:changed', { agentId: entry.agentId }); } catch (_) { /* ignore */ } }
      if (entry.tool === 'delete_file' && entry.before.existed) {
        // a törölt fájl visszakerült a helyére
      }
    } else if (entry.kind === 'editor') {
      const text = entry.before && entry.before.text !== undefined ? entry.before.text : '';
      const doc = ed.get(entry.docId);
      if (doc) {
        ed.setContent(entry.docId, text, { label: 'Visszavonás', coalesce: false });
      } else {
        ed.create({ name: entry.docName || 'dokumentum.txt', content: text });
      }
      try { emitFn('editor:changed', {}); } catch (_) { /* ignore */ }
    } else if (entry.kind === 'editor_disk') {
      restoreDisk(entry.abs, entry.before);
      try { if (entry.docId && ed.get(entry.docId)) ed.reload(entry.docId); } catch (_) { /* ignore */ }
      try { emitFn('editor:changed', {}); } catch (_) { /* ignore */ }
    } else if (entry.kind === 'note') {
      const note = store.updateNote(entry.noteId, { title: entry.before.title, body: entry.before.body });
      if (!note) return { ok: false, error: 'A jegyzet már nem létezik.' };
      try { emitFn('notes:changed', {}); } catch (_) { /* ignore */ }
    } else {
      return { ok: false, error: `Ezt a művelettípust nem tudom visszavonni: ${entry.kind}` };
    }
    entry.reverted = true;
    entry.revertedAt = now();
    save();
    changed();
    return { ok: true, message: `Visszavonva: ${entry.label}`, entry: publicEntry(entry) };
  } catch (err) {
    return { ok: false, error: `A visszavonás nem sikerült: ${err.message || err}` };
  }
}

/* Az utolsó (vagy az utolsó n) még vissza nem vont művelet visszavonása. */
function revertLast({ conversationId = null, agentId = null, n = 1 } = {}) {
  const count = Math.max(1, Math.min(10, Number(n) || 1));
  const candidates = entries.filter((e) => !e.reverted
    && (!conversationId || e.conversationId === conversationId)
    && (!agentId || e.agentId === agentId));
  if (!candidates.length) return { ok: false, error: 'Nincs visszavonható művelet.', reverted: [] };
  const picked = candidates.slice(-count).reverse();
  const done = [];
  for (const e of picked) {
    const res = revert(e.id);
    if (res.ok) done.push({ id: e.id, label: e.label, message: res.message });
    else if (!done.length) return { ok: false, error: res.error, reverted: [] };
  }
  return { ok: done.length > 0, reverted: done, message: done.map((d) => d.message).join('; ') || 'Nincs mit visszavonni.' };
}

function publicEntry(e) {
  return { id: e.id, at: e.at, kind: e.kind, tool: e.tool, agentId: e.agentId, conversationId: e.conversationId, path: e.path, label: e.label, reverted: !!e.reverted, revertedAt: e.revertedAt || null, size: e.before ? (e.before.size || (e.before.text ? e.before.text.length : 0)) : 0 };
}

function list({ conversationId = null, limit = 40 } = {}) {
  let out = entries.slice();
  if (conversationId) out = out.filter((e) => e.conversationId === conversationId);
  return out.slice(-Math.max(1, Math.min(200, limit))).reverse().map(publicEntry);
}

function publicState() {
  return { entries: list({ limit: 30 }), total: entries.length, active: entries.filter((e) => !e.reverted).length };
}

// Egy pillanatkép eldobása (pl. ha a futtató ugyanazt az eszközt önellenőrzés után újrapróbálja,
// és a második próba már a javított állapotot látja – a visszavonáshoz az első kell).
function discard(id) {
  if (!id) return false;
  const i = entries.findIndex((e) => e.id === id);
  if (i < 0) return false;
  entries.splice(i, 1);
  save();
  changed();
  return true;
}
module.exports = {
  init, snapshotFile, snapshotEditor, snapshotEditorDisk, snapshotNote, get, revert, revertLast, list, publicState, discard,
  _reset: () => { entries = []; loaded = false; }
};
