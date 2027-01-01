'use strict';
/* 0.3.1 – Globális keresés az egész appban.
 * A beszélgetések üzeneteiben, a jegyzetekben, a Fájltudásban, a munkaterületek
 * fájlneveiben és a stúdiók projektjeiben (TreeDocs, TreeSlides, Játékok, TreeD, WebPages)
 * keres. Találatra kattintva a felület a megfelelő helyre ugrik. */

const fs = require('fs');
const path = require('path');
const store = require('./store');
const fk = require('./fileknowledge');

const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', '.next', 'dist', 'build', '__pycache__']);

function norm(s) { return String(s === null || s === undefined ? '' : s).toLowerCase(); }
function fold(s) { return norm(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

function findIndexIn(hay, needle) {
  const h = norm(hay); const n = norm(needle);
  if (!n) return -1;
  const i = h.indexOf(n);
  if (i >= 0) return i;
  return fold(hay).indexOf(fold(needle));
}
function matches(hay, needle) { return findIndexIn(hay, needle) >= 0; }

function snippetAround(text, needle, radius = 70) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const i = findIndexIn(raw, needle);
  if (i < 0) return raw.slice(0, radius * 2);
  const start = Math.max(0, i - radius);
  const end = Math.min(raw.length, i + String(needle).length + radius);
  return `${start > 0 ? '…' : ''}${raw.slice(start, end)}${end < raw.length ? '…' : ''}`;
}

function ownerNameOf(conv) {
  try {
    if (conv.ownerType === 'group') { const g = store.getGroup(conv.ownerId); return g ? g.name : 'Csapat'; }
    const a = store.getAgent(conv.ownerId); return a ? a.name : 'Ügynök';
  } catch (_) { return ''; }
}

function searchMessages(query, limit = 20) {
  const out = [];
  let convs = [];
  try { convs = store.listAllConversations(); } catch (_) { convs = []; }
  convs.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  for (const conv of convs) {
    let hits = 0;
    for (const m of (conv.messages || [])) {
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      const content = String(m.content || '');
      if (!content || !matches(content, query)) continue;
      out.push({
        kind: 'message', id: `${conv.id}:${m.id}`,
        title: conv.title || 'Új beszélgetés',
        sub: `${m.role === 'user' ? 'Te' : (m.senderName || ownerNameOf(conv))} · ${ownerNameOf(conv)}`,
        snippet: snippetAround(content, query),
        at: m.createdAt || conv.updatedAt || conv.createdAt,
        conversationId: conv.id, messageId: m.id,
        ownerType: conv.ownerType, ownerId: conv.ownerId,
        role: m.role, score: 2
      });
      hits += 1;
      if (hits >= 5 || out.length >= limit) break;
    }
    if (out.length >= limit) break;
  }
  return out;
}

function searchNotes(query, limit = 12) {
  const out = [];
  let notes = [];
  try { notes = (store.getNotesState().notes || []); } catch (_) { notes = []; }
  for (const n of notes) {
    const title = String(n.title || '');
    const body = String(n.body || '');
    const inTitle = matches(title, query);
    const inBody = matches(body, query);
    if (!inTitle && !inBody) continue;
    out.push({
      kind: 'note', id: n.id, noteId: n.id,
      title: title || 'Névtelen jegyzet',
      sub: inTitle ? 'Jegyzet – cím' : 'Jegyzet',
      snippet: inBody ? snippetAround(body, query) : title,
      at: n.updatedAt || n.createdAt || null,
      score: inTitle ? 3 : 2
    });
    if (out.length >= limit) break;
  }
  return out;
}

function searchFk(query, limit = 12) {
  const out = [];
  try {
    const hits = fk.search(query, limit);
    for (const h of hits) {
      out.push({
        kind: 'fk', id: `fk:${h.path}`, path: h.path, name: h.name,
        title: h.name || String(h.path || '').split('/').pop(),
        sub: `Fájltudás${h.where === 'content' ? ' – tartalom' : ' – fájlnév'}`,
        snippet: h.snippet || h.path,
        at: h.modified || null,
        score: h.where === 'name' ? 3 : 2
      });
    }
  } catch (_) { /* ignore */ }
  return out;
}

function walkFiles(dir, base, query, out, depth, limit) {
  if (out.length >= limit) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
  entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= limit) return;
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      if (depth < 4) walkFiles(full, base, query, out, depth + 1, limit);
    } else if (entry.isFile()) {
      if (matches(entry.name, query) || matches(rel, query)) {
        let size = null; let modified = null;
        try { const st = fs.statSync(full); size = st.size; modified = st.mtime.toISOString(); } catch (_) { /* ignore */ }
        out.push({ rel, name: entry.name, full, size, modified });
      }
    }
  }
}

function searchFiles(query, limit = 12) {
  const out = [];
  let agents = [];
  try { agents = store.listAgents(); } catch (_) { agents = []; }
  for (const a of agents) {
    if (out.length >= limit) break;
    let ws = '';
    try { ws = store.workspaceDir(a.id); } catch (_) { ws = ''; }
    if (!ws || !fs.existsSync(ws)) continue;
    const found = [];
    walkFiles(ws, ws, query, found, 0, limit - out.length);
    for (const f of found) {
      out.push({
        kind: 'file', id: `file:${a.id}:${f.rel}`,
        agentId: a.id, path: f.rel, name: f.name,
        title: f.name,
        sub: `${a.name} munkaterülete · ${f.rel}`,
        snippet: f.rel,
        at: f.modified, size: f.size,
        score: 2
      });
      if (out.length >= limit) break;
    }
  }
  return out;
}

/* Fő belépési pont. kinds: opcionális szűrő, pl. ['message','note','fk','file']. */
/* 0.4.5 – a stúdiók projektjei (TreeDocs, TreeSlides, Játékok, TreeD, WebPages): cím és leírás szerint. */
function searchStudio(query, limit = 12) {
  const out = [];
  const iso = (v) => (v ? new Date(Number(v)).toISOString() : null);
  const add = (studio, item, sub) => {
    if (!item || !item.id) return;
    const title = String(item.title || item.name || item.id || '');
    const desc = String(item.description || item.summary || '');
    const inTitle = matches(title, query);
    const inDesc = desc && matches(desc, query);
    if (!inTitle && !inDesc) return;
    out.push({
      kind: 'studio', studio, itemId: item.id, title: title || 'Névtelen',
      sub, snippet: inDesc ? snippetAround(desc, query) : title,
      at: iso(item.updatedAt), score: inTitle ? 3 : 2
    });
  };
  try {
    const st = require('./studios');
    for (const d of (st.list('docs') || [])) add('doc', d, 'TreeDocs · dokumentum');
    for (const d of (st.list('slides') || [])) add('slide', d, 'TreeSlides · diasor');
  } catch (_) { /* a stúdió modul hiánya nem állítja meg a keresést */ }
  try { const g = require('./games'); for (const x of (g.listGames() || [])) add('game', x, 'Játékok · játék'); } catch (_) { /* ignore */ }
  try { const t = require('./treed'); for (const x of (t.listTreed() || [])) add('treed', x, 'TreeD · 3D modell'); } catch (_) { /* ignore */ }
  try { const a = require('./apps'); for (const x of (a.listApps() || [])) add('app', x, 'TreeApps · app'); } catch (_) { /* ignore */ }
  try { const p = require('./pages'); for (const x of (p.listPages() || [])) add('page', x, 'WebPages · weboldal'); } catch (_) { /* ignore */ }
  out.sort((a, b) => (b.score - a.score) || String(b.at || '').localeCompare(String(a.at || '')));
  return out.slice(0, limit);
}
function search({ query = '', limit = 40, kinds = null } = {}) {
  const q = String(query || '').trim();
  const max = Math.min(80, Math.max(1, Number(limit) || 40));
  const want = (k) => !Array.isArray(kinds) || !kinds.length || kinds.includes(k);
  if (q.length < 1) return { ok: true, query: q, results: [], counts: { message: 0, note: 0, fk: 0, file: 0, studio: 0, total: 0 } };
  const messages = want('message') ? searchMessages(q, Math.min(24, max)) : [];
  const notes = want('note') ? searchNotes(q, 12) : [];
  const fkHits = want('fk') ? searchFk(q, 12) : [];
  const files = want('file') ? searchFiles(q, 12) : [];
  const studioHits = want('studio') ? searchStudio(q, 12) : [];
  const all = [...messages, ...notes, ...fkHits, ...files, ...studioHits];
  const order = { message: 0, note: 1, fk: 2, file: 3, studio: 4 };
  all.sort((a, b) => (order[a.kind] - order[b.kind]) || (b.score - a.score) || String(b.at || '').localeCompare(String(a.at || '')));
  const results = all.slice(0, max);
  const counts = {
    message: messages.length, note: notes.length, fk: fkHits.length, file: files.length, studio: studioHits.length,
    total: all.length
  };
  return { ok: true, query: q, results, counts };
}

module.exports = { search, searchMessages, searchNotes, searchFk, searchFiles, searchStudio, snippetAround, findIndexIn };
