'use strict';

/* Tudásbázis: helyi dokumentumtár darabolással és kulcsszavas kereséssel (RAG-hoz). */
const fs = require('fs');
const path = require('path');
const { getPaths } = require('./config');
const store = require('./store');

let state = { bases: [] };

const STOP = new Set(('a az és hogy nem is de egy meg van ez azt vagy ha már csak mint mint én te ő mi ti ők ' +
  'the and for that with this from are was not you your have has had but can will all any how what when where who ' +
  'about into over under more most some such than then them they their there these those were been being').split(/\s+/));

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function tokenize(text) {
  return stripAccents(String(text || '').toLowerCase()).match(/[a-z0-9]+/g) || [];
}
function contentTokens(text) {
  return tokenize(text).filter((t) => t.length >= 2 && !STOP.has(t));
}
function termFreq(tokens) {
  const map = new Map();
  for (const t of tokens) map.set(t, (map.get(t) || 0) + 1);
  return map;
}
function truncate(s, n) {
  const str = String(s || '');
  return str.length > n ? str.slice(0, n - 1).trimEnd() + '…' : str;
}

/* ------------------------------ tárolás -------------------------------- */
function file() { return path.join(getPaths().dataDir, 'knowledge.json'); }
function load() {
  try {
    if (fs.existsSync(file())) {
      const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
      state = { bases: Array.isArray(data.bases) ? data.bases : [] };
    } else state = { bases: [] };
  } catch (_) { state = { bases: [] }; }
  return state;
}
function save() { store.writeJson(file(), state); }
function initKb() { load(); return state; }
function getBase(id) { return state.bases.find((b) => b.id === id) || null; }
function summary(base) {
  return {
    id: base.id, name: base.name, description: base.description || '',
    docCount: (base.docs || []).length,
    chunkCount: (base.docs || []).reduce((n, d) => n + ((d.chunks || []).length), 0),
    chars: (base.docs || []).reduce((n, d) => n + (d.chars || 0), 0),
    createdAt: base.createdAt, updatedAt: base.updatedAt
  };
}
function listBases() { return state.bases.map(summary); }
function listDocuments(baseId) {
  const base = getBase(baseId);
  if (!base) return [];
  return (base.docs || []).map((d) => ({ id: d.id, title: d.title, source: d.source || '', addedAt: d.addedAt, chars: d.chars || 0, chunks: (d.chunks || []).length }));
}

function createBase({ name, description = '' } = {}) {
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) throw new Error('Adj nevet a tudásbázisnak.');
  if (state.bases.some((b) => b.name.toLowerCase() === clean.toLowerCase())) throw new Error('Már van ilyen nevű tudásbázis.');
  const base = { id: store.uid('kb'), name: clean, description: String(description || '').trim().slice(0, 300), createdAt: store.now(), updatedAt: store.now(), docs: [] };
  state.bases.push(base); save();
  return summary(base);
}
function updateBase(id, patch = {}) {
  const base = getBase(id);
  if (!base) throw new Error('A tudásbázis nem található.');
  if (patch.name !== undefined) {
    const clean = String(patch.name || '').trim().slice(0, 80);
    if (!clean) throw new Error('A név nem lehet üres.');
    if (state.bases.some((b) => b.id !== id && b.name.toLowerCase() === clean.toLowerCase())) throw new Error('Már van ilyen nevű tudásbázis.');
    base.name = clean;
  }
  if (patch.description !== undefined) base.description = String(patch.description || '').trim().slice(0, 300);
  base.updatedAt = store.now(); save();
  return summary(base);
}
function deleteBase(id) {
  const idx = state.bases.findIndex((b) => b.id === id);
  if (idx < 0) return false;
  state.bases.splice(idx, 1); save();
  return true;
}

/* ----------------------------- darabolás ------------------------------- */
const CHUNK_SIZE = 1000;
const CHUNK_OVERLAP = 120;

function chunkText(raw) {
  const text = String(raw || '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return [];
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let current = '';
  const flush = () => { if (current.trim()) chunks.push(current.trim()); current = ''; };
  const pushLong = (para) => {
    // Hosszú bekezdés: mondatok / szavak mentén daraboljuk, átfedéssel.
    let buf = '';
    const pieces = para.split(/(?<=[.!?;:])\s+|\n/).filter(Boolean);
    for (const piece of pieces) {
      if (piece.length > CHUNK_SIZE) {
        if (buf.trim()) { chunks.push(buf.trim()); buf = ''; }
        const words = piece.split(/\s+/);
        let w = '';
        for (const word of words) {
          if ((w + ' ' + word).length > CHUNK_SIZE) {
            chunks.push(w.trim());
            const tail = w.slice(-CHUNK_OVERLAP);
            w = tail ? tail + ' ' + word : word;
          } else w = w ? w + ' ' + word : word;
        }
        if (w.trim()) buf = w;
      } else if ((buf + ' ' + piece).length > CHUNK_SIZE) {
        chunks.push(buf.trim());
        const tail = buf.slice(-CHUNK_OVERLAP);
        buf = (tail ? tail + ' ' : '') + piece;
      } else buf = buf ? buf + ' ' + piece : piece;
    }
    if (buf.trim()) current = current ? current + '\n' + buf.trim() : buf.trim();
  };
  for (const para of paragraphs) {
    if (para.length > CHUNK_SIZE) { flush(); pushLong(para); flush(); continue; }
    if ((current + '\n\n' + para).length > CHUNK_SIZE) flush();
    current = current ? current + '\n\n' + para : para;
  }
  flush();
  return chunks;
}

function addDocument({ baseId, title, text, source = '' } = {}) {
  const base = getBase(baseId);
  if (!base) throw new Error('A tudásbázis nem található.');
  const body = String(text || '');
  if (body.trim().length < 10) throw new Error('A dokumentum szövege túl rövid (legalább 10 karakter kell).');
  if (body.length > 600000) throw new Error('A dokumentum túl nagy (600 000 karakternél hosszabb). Osszd fel több részre.');
  const chunks = chunkText(body).map((t) => ({ id: store.uid('ch'), text: t }));
  if (!chunks.length) throw new Error('A dokumentumból nem sikerült szöveget kinyerni.');
  const doc = {
    id: store.uid('doc'),
    title: String(title || 'Névtelen dokumentum').trim().slice(0, 140) || 'Névtelen dokumentum',
    source: String(source || '').slice(0, 240),
    addedAt: store.now(),
    chars: body.length,
    chunks
  };
  base.docs.push(doc);
  base.updatedAt = store.now(); save();
  return { id: doc.id, title: doc.title, chunks: chunks.length, chars: doc.chars };
}
function deleteDocument(baseId, docId) {
  const base = getBase(baseId);
  if (!base) return false;
  const idx = base.docs.findIndex((d) => d.id === docId);
  if (idx < 0) return false;
  base.docs.splice(idx, 1); base.updatedAt = store.now(); save();
  return true;
}

/* ------------------------------ keresés -------------------------------- */
function matchWeight(q, t) {
  if (q === t) return 1;
  if (q.length >= 4 && t.startsWith(q)) return 0.8;
  if (q.length >= 5 && t.startsWith(q.slice(0, Math.max(4, q.length - 2)))) return 0.55;
  return 0;
}

function search({ query, baseIds = null, limit = 5 } = {}) {
  const qTokens = [...new Set(contentTokens(query))];
  if (!qTokens.length) return { ok: false, error: 'Adj meg egy keresőkifejezést.' };
  const max = Math.min(10, Math.max(1, Number(limit) || 5));
  const bases = (Array.isArray(baseIds) && baseIds.length ? state.bases.filter((b) => baseIds.includes(b.id)) : state.bases);
  const entries = [];
  for (const base of bases) {
    for (const doc of (base.docs || [])) {
      for (const ch of (doc.chunks || [])) entries.push({ base, doc, chunk: ch });
    }
  }
  if (!entries.length) return { ok: true, query: String(query), results: [], note: 'A tudásbázisok még üresek.' };

  const N = entries.length;
  const prepared = entries.map((e) => ({
    ...e,
    tf: termFreq(contentTokens(e.chunk.text + '\n' + e.doc.title)),
    len: contentTokens(e.chunk.text).length || 1
  }));
  // dokumentumgyakoriság (df) a pontos és előtagi egyezésekhez
  const df = new Map();
  for (const q of qTokens) {
    let count = 0;
    for (const p of prepared) {
      let hit = 0;
      for (const t of p.tf.keys()) { if (matchWeight(q, t) > 0) { hit = 1; break; } }
      count += hit;
    }
    df.set(q, count);
  }
  const results = [];
  for (const p of prepared) {
    let score = 0;
    for (const q of qTokens) {
      let tfq = 0;
      for (const [t, freq] of p.tf) { const w = matchWeight(q, t); if (w) tfq += freq * w; }
      if (!tfq) continue;
      const idf = Math.log(1 + (N + 1) / (1 + (df.get(q) || 0)));
      score += (tfq / Math.sqrt(p.len)) * idf;
    }
    if (score > 0) results.push({ ...p, score });
  }
  results.sort((a, b) => b.score - a.score);
  const top = results.slice(0, max).map((r) => ({
    baseId: r.base.id, baseName: r.base.name,
    docId: r.doc.id, docTitle: r.doc.title,
    chunkId: r.chunk.id, text: r.chunk.text, score: Math.round(r.score * 1000) / 1000
  }));
  return { ok: true, query: String(query), results: top, scanned: N };
}

function formatSearchResult(res) {
  if (!res || !res.ok) return `Hiba: ${(res && res.error) || 'a keresés nem sikerült'}`;
  if (!res.results.length) return `Tudásbázis: „${res.query}” – nincs találat${res.note ? ' (' + res.note + ')' : ''}.`;
  const lines = [`Tudásbázis-találatok („${res.query}”, ${res.results.length} találat):`];
  res.results.forEach((r, i) => {
    lines.push(`${i + 1}. [${r.baseName} › ${r.docTitle}] (pontszám ${r.score})\n${truncate(r.text.replace(/\s+/g, ' '), 700)}`);
  });
  return lines.join('\n\n');
}

module.exports = {
  initKb, load, save,
  listBases, listDocuments, createBase, updateBase, deleteBase,
  addDocument, deleteDocument, chunkText, search, formatSearchResult, tokenize, contentTokens
};


/* ------------------------- 0.5.0: adat-szinkron ------------------------- */
/* A tudásbázisok dokumentumai (nem a chunk-ok): a felhőbe a teljes szöveg megy,
 * a másik eszköz abból újra darabol. */
function syncDocs() {
  const out = [];
  for (const b of state.bases || []) for (const d of b.docs || []) {
    out.push({
      id: d.id, baseId: b.id, baseName: b.name, title: d.title, name: d.title, source: d.source || '',
      addedAt: d.addedAt || '', updatedAt: d.updatedAt || d.addedAt || '', chars: d.chars || 0,
      text: (d.chunks || []).map((c) => c.text || '').join('\n\n')
    });
  }
  return out;
}
function syncPutDoc(rec) {
  if (!rec || !rec.id) return false;
  let base = rec.baseId ? getBase(rec.baseId) : null;
  if (!base) {
    const nm = String(rec.baseName || 'Megosztott tudásbázis').slice(0, 120) || 'Megosztott tudásbázis';
    base = state.bases.find((b) => b.name === nm) || null;
    if (!base) { const nb = createBase({ name: nm, description: 'Felhőből szinkronizált tudásbázis' }); base = getBase(nb && nb.id) || nb; }
  }
  if (!base) return false;
  const docs = base.docs || (base.docs = []);
  const i = docs.findIndex((d) => d.id === rec.id);
  const text = String(rec.text || (i >= 0 ? (docs[i].chunks || []).map((c) => c.text || '').join('\n\n') : ''));
  const chunks = Array.isArray(rec.chunks) && rec.chunks.length ? rec.chunks : (text ? chunkText(text).map((t) => ({ id: store.uid('ch'), text: t })) : []);
  const doc = {
    ...(i >= 0 ? docs[i] : {}), id: rec.id, title: String(rec.title || rec.name || 'Névtelen dokumentum').slice(0, 140),
    source: String(rec.source || '').slice(0, 240), addedAt: rec.addedAt || store.now(), updatedAt: rec.updatedAt || rec.addedAt || store.now(), chars: text.length, chunks
  };
  if (i >= 0) docs[i] = doc; else docs.push(doc);
  base.updatedAt = store.now(); save(); return true;
}
function syncDelDoc(id) {
  for (const b of state.bases || []) {
    const i = (b.docs || []).findIndex((d) => d.id === id);
    if (i >= 0) { b.docs.splice(i, 1); save(); return true; }
  }
  return false;
}
module.exports.syncDocs = syncDocs;
module.exports.syncPutDoc = syncPutDoc;
module.exports.syncDelDoc = syncDelDoc;
