'use strict';
/*
 * TreeAI 0.4.4 – TreeD (3D stúdió, a Kimi 3D Make mintájára)
 *
 * Három típus:
 *   web   – 3D Web: interaktív, forgatható 3D oldal / mini-játék (a látogatónál is fut)
 *   model – 3D Modell: forgatható, nagyítható tárgy
 *   print – 3D Nyomtatás: STL / 3MF, méret- és falvastagság-ellenőrzéssel
 *
 * Felépítés
 *   - Minden projekt saját munkamappa: <dataDir>/treed/<id>/
 *       index.html        – a néző (a treed-viewer.html helyőrzőkkel kitöltve)
 *       three.min.js      – Three.js (a game-templates mappából)
 *       treed-runtime.js  – a TreeD scene-építő API (ugyanaz fut a nézőben és itt, Node-ban)
 *       scene.js          – a modell kódja: TreeD.scene(function (TD, THREE) { ... })
 *       cover.svg         – eljárásos borítókép (a listához, a .treed-hez)
 *       ref/              – referenciakép (ha volt)
 *       exports/          – GLB, STL, 3MF, OBJ, .treed
 *   - Nyilvántartás: <dataDir>/treed/index.json  ({ projects: [...] })
 *   - A modell építése és az exportok NEM böngészőben készülnek: a scene.js-t a Node-ban
 *     require-elt Three.js + runtime futtatja (ugyanaz a kód, ami a nézőben látszik), a
 *     háromszögeket innen írjuk ki STL / OBJ / GLB / 3MF fájlba.
 *   - Egység: 1 TreeD unit = 1 cm. Az STL / 3MF mm-ben ír (×10), a GLB méterben (×0,01).
 *   - Közzététel: a projekt mappája a WebPages egy oldalává válik (pages.createPage /
 *     publishPage, `kind: 'treed'`), így a látogató böngészőjében is fut a néző.
 *
 * A modul nem függ az Electrontól: a tesztek helyi (mock) Firestore-ral futtatják.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const pages = require('./pages');
const preview = require('./preview');
const T = require('./treed-templates');
const THREE = require('./game-templates/three.min.js');
const RUNTIME = require('./treed-runtime.js');

const SITE_BASE = 'https://treeai-app.web.app';
const HERE = __dirname;
const VIEWER_TPL = path.join(HERE, 'treed-viewer.html');
const RUNTIME_SRC = path.join(HERE, 'treed-runtime.js');
const THREE_SRC = path.join(HERE, 'game-templates', 'three.min.js');
const UNIT_MM = 10;            // 1 TreeD unit = 1 cm → 10 mm
const MAX_CODE_BYTES = 400 * 1024;
const THIN_MM = 1.2;           // ez alatt vékony falnak számít
const MAX_PRINT_MM = 250;      // a legtöbb asztali nyomtató ágyánál nagyobb

const TYPE_EMOJI = { web: '🌐', model: '🧊', print: '🖨️' };
const TYPE_ACCENT = {
  web: ['#0b2a4d', '#5cd6ff'],
  model: ['#1a1050', '#b28bff'],
  print: ['#0e3a2c', '#5cffb0']
};

const S = { dataDir: '', emit: () => {}, relayOptions: {} };

function init(opts = {}) {
  S.dataDir = opts.dataDir || S.dataDir || '';
  S.relayOptions = opts.relayOptions || {};
  S.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
}
function root() {
  if (!S.dataDir) throw new Error('A TreeD tár nincs beállítva (nincs adatkönyvtár).');
  return path.join(S.dataDir, 'treed');
}
function indexFile() { return path.join(root(), 'index.json'); }
function nowMs() { return Date.now(); }
function emitChanged() { try { S.emit('treed:changed'); } catch (_) { /* ignore */ } }
function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function safeId(id) { return /^[a-z0-9][a-z0-9-]{1,80}$/i.test(String(id || '')) ? String(id) : ''; }
function dirOf(id) { return path.join(root(), safeId(id) || String(id || '')); }
function colorOr(v, dflt) { return /^#[0-9a-f]{3,8}$/i.test(String(v || '')) ? String(v) : dflt; }
function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function slugify(text) {
  const s = String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 22)
    .replace(/-+$/g, '');
  return s || 'treed';
}
function newId(title) {
  const idx = readIndex();
  const used = new Set(idx.projects.map((p) => p.id));
  for (let i = 0; i < 40; i++) {
    const id = `${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!used.has(id) && !fs.existsSync(path.join(root(), id))) return id;
  }
  return `${slugify(title)}-${crypto.randomBytes(4).toString('hex')}`;
}
function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    return { projects: Array.isArray(j && j.projects) ? j.projects : [] };
  } catch (_) { return { projects: [] }; }
}
function writeIndex(idx) {
  const r = root();
  fs.mkdirSync(r, { recursive: true });
  const tmp = indexFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ projects: idx.projects || [] }, null, 1), 'utf8');
  fs.renameSync(tmp, indexFile());
}

/* ------------------------------ néző összeállítása ------------------------------ */
/* A treed-viewer.html helyőrzőinek kitöltése egy projekt rekordjából. */
function viewerHtml(rec) {
  const tpl = fs.readFileSync(VIEWER_TPL, 'utf8');
  const type = ['web', 'model', 'print'].includes(rec.type) ? rec.type : 'model';
  const title = String(rec.title || 'TreeD modell').slice(0, 90);
  const jsonTitle = JSON.stringify(title).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  return tpl
    .replace(/\{\{TITLE_JSON\}\}/g, () => jsonTitle)
    .replace(/\{\{TITLE\}\}/g, () => escHtml(title))
    .replace(/\{\{TYPE_LABEL\}\}/g, () => escHtml(T.TYPE_LABELS[type] || T.TYPE_LABELS.model))
    .replace(/\{\{TYPE\}\}/g, () => type)
    .replace(/\{\{EMOJI\}\}/g, () => escHtml(String(rec.emoji || TYPE_EMOJI[type] || '🧊').slice(0, 8)))
    .replace(/\{\{ACCENT2\}\}/g, () => colorOr(rec.accent2, TYPE_ACCENT[type][1]))
    .replace(/\{\{ACCENT\}\}/g, () => colorOr(rec.accent, TYPE_ACCENT[type][0]));
}
/* A three.min.js és a treed-runtime.js átmásolása a projekt mappájába (ha kell). */
function copyIfChanged(src, dst) {
  try {
    if (!fs.existsSync(src)) return false;
    const a = fs.statSync(src); let same = false;
    try { const b = fs.statSync(dst); same = a.size === b.size; } catch (_) { same = false; }
    if (!same) fs.copyFileSync(src, dst);
    return true;
  } catch (_) { return false; }
}
function ensureRuntime(dir) {
  const a = copyIfChanged(THREE_SRC, path.join(dir, 'three.min.js'));
  const b = copyIfChanged(RUNTIME_SRC, path.join(dir, 'treed-runtime.js'));
  return a && b;
}
function writeViewer(dir, rec) {
  fs.writeFileSync(path.join(dir, 'index.html'), viewerHtml(rec), 'utf8');
}

/* ------------------------------ borító (eljárásos SVG) ------------------------------ */
function isoCube(cx, cy, s, cTop, cLeft, cRight, op) {
  const w = s * 0.87;
  const o = op != null ? ` opacity="${op}"` : '';
  return `<g${o}>` +
    `<polygon points="${cx},${cy - s} ${cx + w},${cy - s * 0.5} ${cx},${cy} ${cx - w},${cy - s * 0.5}" fill="${cTop}"/>` +
    `<polygon points="${cx - w},${cy - s * 0.5} ${cx},${cy} ${cx},${cy + s} ${cx - w},${cy + s * 0.5}" fill="${cLeft}"/>` +
    `<polygon points="${cx + w},${cy - s * 0.5} ${cx + w},${cy + s * 0.5} ${cx},${cy + s} ${cx},${cy}" fill="${cRight}"/>` +
    `</g>`;
}
function motifSvg(type, a2, uid) {
  const s = [];
  const w = 100; // az izometrikus kocka fél-szélessége
  if (type === 'print') {
    // nyomtatási rétegek: három egymáson ülő lap + a nyomtatóágy
    s.push(`<ellipse cx="440" cy="292" rx="190" ry="30" fill="#04120d" opacity=".55"/>`);
    s.push(`<ellipse cx="440" cy="292" rx="190" ry="30" fill="none" stroke="${a2}" stroke-opacity=".45" stroke-width="2"/>`);
    s.push(isoCube(440, 262, 70, '#9dffd0', '#2fbf8a', '#177a58'));
    s.push(isoCube(440, 196, 70, '#b7ffe2', '#3fd39c', '#1f9068'));
    s.push(isoCube(440, 130, 70, '#d6fff1', '#57e6b0', '#27a37a'));
    s.push(`<path d="M330 118 L330 70 L470 70" fill="none" stroke="${a2}" stroke-opacity=".5" stroke-width="3" stroke-dasharray="7 7"/>`);
    s.push(`<circle cx="330" cy="118" r="7" fill="${a2}"/>`);
  } else if (type === 'web') {
    // forgó pálya + kocka + nagyító (interaktív nézet)
    s.push(`<ellipse cx="440" cy="190" rx="170" ry="62" fill="none" stroke="${a2}" stroke-opacity=".35" stroke-width="3"/>`);
    s.push(`<ellipse cx="440" cy="190" rx="110" ry="160" fill="none" stroke="${a2}" stroke-opacity=".18" stroke-width="3"/>`);
    s.push(isoCube(440, 186, 86, '#eaf6ff', '#3d8bff', '#1c4fb8'));
    s.push(`<circle cx="574" cy="104" r="30" fill="#04101f" fill-opacity=".55" stroke="${a2}" stroke-width="4"/>`);
    s.push(`<line x1="596" y1="126" x2="622" y2="152" stroke="${a2}" stroke-width="8" stroke-linecap="round"/>`);
    s.push(`<circle cx="300" cy="262" r="12" fill="${a2}"/><circle cx="330" cy="290" r="7" fill="${a2}" opacity=".6"/>`);
  } else {
    // 3D modell: kocka + gömb + gyűrű, a klasszikus 3D ikon
    s.push(`<ellipse cx="440" cy="288" rx="180" ry="28" fill="#08061f" opacity=".55"/>`);
    s.push(`<ellipse cx="440" cy="288" rx="180" ry="28" fill="none" stroke="${a2}" stroke-opacity=".4" stroke-width="2"/>`);
    s.push(isoCube(400, 226, 84, '#efe9ff', '#8a5cff', '#4a2bb0'));
    s.push(`<circle cx="540" cy="140" r="46" fill="url(#g-${uid})"/>`);
    s.push(`<circle cx="540" cy="140" r="46" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2"/>`);
    s.push(`<ellipse cx="540" cy="140" rx="70" ry="22" fill="none" stroke="${a2}" stroke-opacity=".55" stroke-width="3" transform="rotate(-24 540 140)"/>`);
  }
  return s.join('');
}
function coverSvg(rec) {
  const uid = String(rec.id || 't').replace(/[^a-z0-9]/gi, '').slice(-8) || 't';
  const type = ['web', 'model', 'print'].includes(rec.type) ? rec.type : 'model';
  const a1 = colorOr(rec.accent, TYPE_ACCENT[type][0]);
  const a2 = colorOr(rec.accent2, TYPE_ACCENT[type][1]);
  let seed = 0; for (const ch of String(rec.id || 'x')) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const dots = [];
  for (let i = 0; i < 22; i++) dots.push(`<circle cx="${(rnd() * 640).toFixed(1)}" cy="${(rnd() * 230).toFixed(1)}" r="${(0.7 + rnd() * 1.8).toFixed(1)}" fill="#fff" opacity="${(0.18 + rnd() * 0.5).toFixed(2)}"/>`);
  const grid = [];
  for (let i = 0; i <= 10; i++) {
    grid.push(`<line x1="${i * 64}" y1="0" x2="${i * 64}" y2="360" stroke="#ffffff" stroke-opacity=".05"/>`);
    grid.push(`<line x1="0" y1="${i * 36}" x2="640" y2="${i * 36}" stroke="#ffffff" stroke-opacity=".05"/>`);
  }
  const title = String(rec.title || 'TreeD modell').slice(0, 30);
  const emoji = String(rec.emoji || TYPE_EMOJI[type]).slice(0, 8);
  const badge = type === 'web' ? '3D Web' : (type === 'print' ? '3D Nyomtatás' : '3D Modell');
  const sub = type === 'print' ? 'STL · 3MF · falvastagság' : (type === 'web' ? 'Three.js · interaktív' : 'Three.js · forgatható');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="${escHtml(title)}">
<defs>
<linearGradient id="bg-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a1}"/><stop offset="1" stop-color="${a2}"/></linearGradient>
<linearGradient id="g-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${a2}"/></linearGradient>
<linearGradient id="sh-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#04060f" stop-opacity="0"/><stop offset="1" stop-color="#04060f" stop-opacity=".92"/></linearGradient>
<radialGradient id="gl-${uid}" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="640" height="360" fill="url(#bg-${uid})"/>
${grid.join('')}
<circle cx="470" cy="90" r="210" fill="url(#gl-${uid})"/>
${dots.join('')}
${motifSvg(type, a2, uid)}
<rect x="0" y="168" width="640" height="192" fill="url(#sh-${uid})"/>
<g transform="translate(26 250)"><rect width="62" height="62" rx="16" fill="#ffffff" fill-opacity=".14" stroke="#ffffff" stroke-opacity=".3"/><text x="31" y="45" font-size="36" text-anchor="middle" font-family="Segoe UI Emoji,Apple Color Emoji,Noto Color Emoji,sans-serif">${escHtml(emoji)}</text></g>
<text x="104" y="278" font-size="34" font-weight="800" fill="#ffffff" font-family="Segoe UI,system-ui,Arial,sans-serif">${escHtml(title)}</text>
<text x="105" y="304" font-size="15" fill="#dfe9ff" opacity=".85" font-family="Segoe UI,system-ui,Arial,sans-serif">${escHtml(sub)}</text>
<g transform="translate(486 22)"><rect width="132" height="26" rx="13" fill="#04060f" fill-opacity=".6" stroke="#ffffff" stroke-opacity=".25"/><text x="66" y="18" font-size="12" font-weight="700" fill="#eaf6ff" text-anchor="middle" font-family="Segoe UI,system-ui,Arial,sans-serif">${escHtml(badge)}</text></g>
</svg>`;
}
function writeCover(rec) {
  try {
    const svg = coverSvg(rec);
    fs.writeFileSync(path.join(dirOf(rec.id), 'cover.svg'), svg, 'utf8');
    return svg;
  } catch (_) { return coverSvg(rec); }
}

/* ------------------------------ rekordok ------------------------------ */
function normalizeRecord(r) {
  const type = ['web', 'model', 'print'].includes(r.type) ? r.type : 'model';
  const o = {
    id: String(r.id || ''),
    title: String(r.title || 'Névtelen 3D modell'),
    description: String(r.description || ''),
    prompt: String(r.prompt || ''),
    type,
    template: String(r.template || ''),
    emoji: String(r.emoji || TYPE_EMOJI[type]).slice(0, 8),
    accent: colorOr(r.accent, TYPE_ACCENT[type][0]),
    accent2: colorOr(r.accent2, TYPE_ACCENT[type][1]),
    source: String(r.source || 'template'),
    createdAt: Number(r.createdAt) || 0,
    updatedAt: Number(r.updatedAt) || 0,
    published: !!r.published,
    publishedAt: Number(r.publishedAt) || 0,
    version: Number(r.version) || 0,
    url: String(r.url || ''),
    pageId: String(r.pageId || ''),
    size: Number(r.size) || 0,
    chunks: Number(r.chunks) || 0,
    sha: String(r.sha || ''),
    publishedSha: String(r.publishedSha || ''),
    triangles: Number(r.triangles) || 0,
    meshes: Number(r.meshes) || 0,
    sizeCm: Array.isArray(r.sizeCm) ? r.sizeCm.slice(0, 3).map((x) => round3(x)) : [0, 0, 0],
    reference: r.reference && typeof r.reference === 'object'
      ? { name: String(r.reference.name || ''), file: String(r.reference.file || ''), description: String(r.reference.description || '').slice(0, 4000) }
      : null,
    turns: Array.isArray(r.turns) ? r.turns.slice(-60).map((t) => ({ at: Number(t.at) || 0, kind: String(t.kind || 'edit'), instruction: String(t.instruction || '').slice(0, 600) })) : [],
    exports: r.exports && typeof r.exports === 'object' ? r.exports : {}
  };
  return o;
}
function decorate(r) {
  const rec = normalizeRecord(r);
  const dir = path.join(root(), rec.id);
  const exists = fs.existsSync(path.join(dir, 'index.html')) && fs.existsSync(path.join(dir, 'scene.js'));
  const dirty = !!(rec.published && rec.sha && rec.publishedSha && rec.sha !== rec.publishedSha);
  let svg = '';
  try { svg = coverSvg(rec); } catch (_) { svg = ''; }
  return { ...rec, dir, exists, dirty, url: rec.published ? (rec.url || '') : '', cover: svg, coverUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) };
}
function listTreed() {
  return readIndex().projects.map(decorate).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function getTreed(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const rec = readIndex().projects.find((p) => p.id === key);
  return rec ? decorate(rec) : null;
}
function findTreed(ref) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const direct = getTreed(raw);
  if (direct) return direct;
  const list = listTreed();
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const clean = raw.toLowerCase().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?pages\//i, '').replace(/\/+$/, '');
  let hit = list.find((p) => p.id.toLowerCase() === clean || (p.pageId && p.pageId.toLowerCase() === clean));
  if (hit) return hit;
  hit = list.find((p) => norm(p.title) === norm(raw));
  if (hit) return hit;
  hit = list.find((p) => norm(p.title).includes(norm(raw)) || norm(raw).includes(norm(p.title)));
  if (hit) return hit;
  hit = list.find((p) => path.resolve(p.dir) === path.resolve(raw) || raw.replace(/\\/g, '/').endsWith('/' + p.id));
  return hit || null;
}
function saveRecord(rec) {
  const idx = readIndex();
  const i = idx.projects.findIndex((p) => p.id === rec.id);
  const clean = normalizeRecord(rec);
  if (i >= 0) idx.projects[i] = clean; else idx.projects.push(clean);
  writeIndex(idx);
  return getTreed(rec.id);
}

/* ------------------------------ scene.js futtatása (Node) ------------------------------ */
function checkCode(code) {
  const s = String(code || '');
  if (!s.trim()) throw new Error('A scene.js kódja üres.');
  if (Buffer.byteLength(s, 'utf8') > MAX_CODE_BYTES) throw new Error(`A scene.js túl nagy (${(Buffer.byteLength(s, 'utf8') / 1024).toFixed(0)} KB, a határ ${MAX_CODE_BYTES / 1024} KB).`);
  if (!/TreeD\s*\.\s*scene\s*\(/.test(s)) throw new Error('A scene.js nem tartalmaz TreeD.scene(...) építőt.');
  // szintaxis-ellenőrzés (nem futtat)
  // eslint-disable-next-line no-new-func
  new Function('TreeD', 'THREE', `"use strict";\n${s}\n;return null;`);
  return s;
}
/* A scene.js megépítése a Node-ban futó Three.js-szel. Visszaadja a csoportot, a statisztikát és a részeket. */
function buildScene(code) {
  const TD = RUNTIME.create(THREE);
  const group = TD.run(String(code || ''));
  group.updateMatrixWorld(true);
  const stats = TD.stats();
  const parts = TD.parts.map((p) => ({ kind: p.kind, name: p.name, dims: p.dims, mat: p.mat }));
  return { TD, group, stats, parts };
}
function tryBuild(code) {
  try {
    const r = buildScene(code);
    return { ok: true, stats: r.stats, parts: r.parts, TD: r.TD, group: r.group };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err), stats: { meshes: 0, triangles: 0, size: [0, 0, 0] }, parts: [] };
  }
}

/* ------------------------------ geometria kinyerése (világ-koordináták) ------------------------------ */
function collectPrims(group) {
  group.updateMatrixWorld(true);
  const byMat = new Map();
  const prims = [];
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    const pos = g.attributes && g.attributes.position;
    if (!pos || !pos.count) return;
    const nor = g.attributes && g.attributes.normal;
    const idx = g.index;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    const key = mat && mat.uuid ? mat.uuid : 'none';
    let p = byMat.get(key);
    if (!p) { p = { mat, positions: [], normals: [], indices: [], vcount: 0 }; byMat.set(key, p); prims.push(p); }
    nm.getNormalMatrix(o.matrixWorld);
    const base = p.vcount;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      p.positions.push(v.x, v.y, v.z);
      if (nor) {
        v.fromBufferAttribute(nor, i).applyMatrix3(nm);
        if (v.lengthSq() > 1e-12) v.normalize(); else v.set(0, 1, 0);
        p.normals.push(v.x, v.y, v.z);
      } else p.normals.push(0, 1, 0);
    }
    p.vcount += pos.count;
    const flip = o.matrixWorld.determinant() < 0;
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const a = base + idx.getX(i), b = base + idx.getX(i + 1), c = base + idx.getX(i + 2);
        if (flip) p.indices.push(a, c, b); else p.indices.push(a, b, c);
      }
    } else {
      for (let i = 0; i + 2 < pos.count; i += 3) {
        if (flip) p.indices.push(base + i, base + i + 2, base + i + 1); else p.indices.push(base + i, base + i + 1, base + i + 2);
      }
    }
  });
  // a material nevének pótlása (a GLB-hez / OBJ-hoz olvasható legyen)
  prims.forEach((p, i) => {
    if (!p.matName) {
      const c = p.mat && p.mat.color ? p.mat.color : null;
      p.matName = (p.mat && p.mat.name) ? String(p.mat.name) : `anyag_${i + 1}`;
      p.matHex = c ? '#' + c.getHexString() : '#cccccc';
    }
  });
  return prims;
}
function srgbToLinear(x) { const c = Math.max(0, Math.min(1, Number(x) || 0)); return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function matInfo(mat) {
  const c = mat && mat.color ? mat.color : null;
  const em = mat && mat.emissive ? mat.emissive : null;
  const ei = mat && mat.emissiveIntensity != null ? mat.emissiveIntensity : 1;
  const transparent = !!(mat && mat.transparent);
  const opacity = transparent ? (mat.opacity != null ? Math.max(0, Math.min(1, mat.opacity)) : 1) : 1;
  return {
    color: c ? [srgbToLinear(c.r), srgbToLinear(c.g), srgbToLinear(c.b), opacity] : [0.8, 0.8, 0.8, opacity],
    metalness: mat && mat.metalness != null ? Math.max(0, Math.min(1, mat.metalness)) : 0,
    roughness: mat && mat.roughness != null ? Math.max(0, Math.min(1, mat.roughness)) : 1,
    emissive: em ? [srgbToLinear(em.r * ei), srgbToLinear(em.g * ei), srgbToLinear(em.b * ei)] : [0, 0, 0],
    alphaMode: opacity < 0.999 ? 'BLEND' : 'OPAQUE',
    doubleSided: !!(mat && mat.side === THREE.DoubleSide)
  };
}

/* ------------------------------ STL (bináris, mm) ------------------------------ */
function stlBuffer(prims, title) {
  let count = 0;
  for (const p of prims) count += Math.floor(p.indices.length / 3);
  const buf = Buffer.alloc(84 + count * 50);
  let h = `TreeD ${String(title || 'model')} - TreeAI`.replace(/[^\x20-\x7e]/g, '?');
  while (h.length < 80) h += ' ';
  buf.write(h.slice(0, 80), 0, 80, 'ascii');
  buf.writeUInt32LE(count, 80);
  let o = 84;
  const P = new Float64Array(9);
  for (const p of prims) {
    const pos = p.positions; const idx = p.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      for (let k = 0; k < 3; k++) { P[k] = pos[a + k] * UNIT_MM; P[3 + k] = pos[b + k] * UNIT_MM; P[6 + k] = pos[c + k] * UNIT_MM; }
      const ux = P[3] - P[0], uy = P[4] - P[1], uz = P[5] - P[2];
      const vx = P[6] - P[0], vy = P[7] - P[1], vz = P[8] - P[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= l; ny /= l; nz /= l;
      buf.writeFloatLE(nx, o); buf.writeFloatLE(ny, o + 4); buf.writeFloatLE(nz, o + 8); o += 12;
      for (let k = 0; k < 9; k++) { buf.writeFloatLE(P[k], o); o += 4; }
      buf.writeUInt16LE(0, o); o += 2;
    }
  }
  return buf;
}

/* ------------------------------ OBJ + MTL (mm) ------------------------------ */
function objText(prims, title) {
  const mtlName = `${slugify(title || 'treed')}.mtl`;
  const L = [`# TreeD – ${String(title || 'modell')} (TreeAI)`, `# 1 egység = 1 cm, a koordináták mm-ben`, `mtllib ${mtlName}`, `o ${slugify(title || 'treed')}`];
  const mtl = ['# TreeD anyagok (TreeAI)'];
  let vi = 1; let ni = 1;
  prims.forEach((p, i) => {
    const pos = p.positions; const nor = p.normals; const idx = p.indices;
    L.push(`g csoport_${i + 1}`);
    L.push(`usemtl ${p.matName}`);
    for (let k = 0; k < pos.length; k += 3) L.push(`v ${(pos[k] * UNIT_MM).toFixed(4)} ${(pos[k + 1] * UNIT_MM).toFixed(4)} ${(pos[k + 2] * UNIT_MM).toFixed(4)}`);
    for (let k = 0; k < nor.length; k += 3) L.push(`vn ${nor[k].toFixed(4)} ${nor[k + 1].toFixed(4)} ${nor[k + 2].toFixed(4)}`);
    for (let k = 0; k + 2 < idx.length; k += 3) L.push(`f ${vi + idx[k]}//${ni + idx[k]} ${vi + idx[k + 1]}//${ni + idx[k + 1]} ${vi + idx[k + 2]}//${ni + idx[k + 2]}`);
    const m = matInfo(p.mat);
    mtl.push(`newmtl ${p.matName}`, `Kd ${m.color[0].toFixed(4)} ${m.color[1].toFixed(4)} ${m.color[2].toFixed(4)}`, `Ka 0 0 0`, `Ks ${m.metalness.toFixed(3)} ${m.metalness.toFixed(3)} ${m.metalness.toFixed(3)}`, `Ns ${Math.round((1 - m.roughness) * 900)}`, `d ${m.color[3].toFixed(3)}`, `illum 2`, '');
    vi += pos.length / 3; ni += nor.length / 3;
  });
  return { obj: L.join('\n') + '\n', mtl: mtl.join('\n') + '\n', mtlName };
}

/* ------------------------------ GLB (glTF 2.0 bináris, méter) ------------------------------ */
function glbBuffer(prims, title) {
  const parts = [];
  let offset = 0;
  const bufferViews = []; const accessors = []; const materials = []; const gprims = [];
  function addView(buf, target) {
    while (offset % 4) { parts.push(Buffer.alloc(1)); offset++; }
    const view = { buffer: 0, byteOffset: offset, byteLength: buf.length };
    if (target) view.target = target;
    parts.push(buf); offset += buf.length;
    bufferViews.push(view);
    return bufferViews.length - 1;
  }
  const SCALE = 0.01; // cm → m
  for (const p of prims) {
    const n = p.vcount;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const val = p.positions[i * 3 + k] * SCALE;
        pos[i * 3 + k] = val;
        if (val < min[k]) min[k] = val;
        if (val > max[k]) max[k] = val;
      }
      for (let k = 0; k < 3; k++) nor[i * 3 + k] = p.normals[i * 3 + k];
    }
    for (let k = 0; k < 3; k++) { if (!Number.isFinite(min[k])) { min[k] = 0; max[k] = 0; } }
    const idxArr = n < 65536 ? new Uint16Array(p.indices) : new Uint32Array(p.indices);
    const vPos = addView(Buffer.from(pos.buffer.slice(0)), 34962);
    const vNor = addView(Buffer.from(nor.buffer.slice(0)), 34962);
    const vIdx = addView(Buffer.from(idxArr.buffer.slice(0)), 34963);
    accessors.push({ bufferView: vPos, componentType: 5126, count: n, type: 'VEC3', min, max });
    accessors.push({ bufferView: vNor, componentType: 5126, count: n, type: 'VEC3' });
    accessors.push({ bufferView: vIdx, componentType: n < 65536 ? 5123 : 5125, count: idxArr.length, type: 'SCALAR' });
    const mi = matInfo(p.mat);
    const m = {
      name: p.matName,
      pbrMetallicRoughness: { baseColorFactor: mi.color.map((x) => Math.round(x * 10000) / 10000), metallicFactor: mi.metalness, roughnessFactor: mi.roughness },
      doubleSided: mi.doubleSided
    };
    if (mi.emissive.some((x) => x > 0.002)) m.emissiveFactor = mi.emissive.map((x) => Math.round(x * 10000) / 10000);
    if (mi.alphaMode === 'BLEND') m.alphaMode = 'BLEND';
    materials.push(m);
    gprims.push({ attributes: { POSITION: accessors.length - 3, NORMAL: accessors.length - 2 }, indices: accessors.length - 1, material: materials.length - 1, mode: 4 });
  }
  const binLen = offset;
  const json = {
    asset: { version: '2.0', generator: 'TreeAI TreeD 0.4.4' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: String(title || 'TreeD modell') }],
    meshes: [{ name: String(title || 'TreeD modell'), primitives: gprims }],
    materials, accessors, bufferViews,
    buffers: [{ byteLength: binLen }]
  };
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  while (jsonBuf.length % 4) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' ')]);
  let binBuf = Buffer.concat(parts);
  while (binBuf.length % 4) binBuf = Buffer.concat([binBuf, Buffer.alloc(1)]);
  const total = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546C67, 0);   // 'glTF'
  out.writeUInt32LE(2, 4);            // verzió
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4E4F534A, 16);  // 'JSON'
  jsonBuf.copy(out, 20);
  const o2 = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, o2);
  out.writeUInt32LE(0x004E4942, o2 + 4); // 'BIN\0'
  binBuf.copy(out, o2 + 8);
  return out;
}

/* ------------------------------ 3MF (mm, zip) ------------------------------ */
function xmlEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])); }
function threeMfBuffer(prims, title) {
  const V = []; const F = [];
  const map = new Map(); let next = 0;
  for (const p of prims) {
    const pos = p.positions; const idx = p.indices;
    const local = new Int32Array(p.vcount).fill(-1);
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const tri = [idx[i], idx[i + 1], idx[i + 2]].map((vi) => {
        if (local[vi] >= 0) return local[vi];
        const x = pos[vi * 3] * UNIT_MM, y = pos[vi * 3 + 1] * UNIT_MM, z = pos[vi * 3 + 2] * UNIT_MM;
        const k = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
        let g = map.get(k);
        if (g == null) { g = next++; map.set(k, g); V.push([x, y, z]); }
        local[vi] = g;
        return g;
      });
      if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[0] !== tri[2]) F.push(tri);
    }
  }
  const verts = V.map((v) => `<vertex x="${v[0].toFixed(4)}" y="${v[1].toFixed(4)}" z="${v[2].toFixed(4)}"/>`).join('');
  const tris = F.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<title>${xmlEsc(title || 'TreeD modell')}</title>
<metadata name="Application">TreeAI TreeD 0.4.4</metadata>
<resources><object id="1" type="model" name="${xmlEsc(title || 'TreeD modell')}"><mesh><vertices>${verts}</vertices><triangles>${tris}</triangles></mesh></object></resources>
<build><item objectid="1"/></build>
</model>`;
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`, 'utf8'));
  zip.addFile('_rels/.rels', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`, 'utf8'));
  zip.addFile('3D/3dmodel.model', Buffer.from(model, 'utf8'));
  return zip.toBuffer();
}

/* ------------------------------ nyomtatás-ellenőrzés ------------------------------ */
function printCheck(group, parts, stats) {
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  let tris = 0; let meshes = 0; let boundary = 0; let nonManifold = 0; let coincident = 0; let vol6 = 0;
  const openMeshes = [];
  /*
   * A modell részekből (mesh-ekből) áll, ezért részenként vizsgáljuk: egy rész vízzáró, ha minden
   * éle pontosan két háromszögé. Az egymáshoz érő vagy egymásba lógó részek a nyomtatásnál
   * összeolvadnak, ezért az őket összekötő éleket nem számoljuk hibának. A szomszédos, egybeeső
   * lapokat (pl. a pixelbetűs felirat egymáshoz érő kockáit) párosítva kihagyjuk.
   */
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    if (!pos || !pos.count) return;
    const idx = g.index;
    meshes++;
    const world = new Float64Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      world[i * 3] = v.x; world[i * 3 + 1] = v.y; world[i * 3 + 2] = v.z;
      if (v.x < min[0]) min[0] = v.x; if (v.x > max[0]) max[0] = v.x;
      if (v.y < min[1]) min[1] = v.y; if (v.y > max[1]) max[1] = v.y;
      if (v.z < min[2]) min[2] = v.z; if (v.z > max[2]) max[2] = v.z;
    }
    const vmap = new Map(); let nextV = 0;
    const vid = (i) => {
      const k = `${Math.round(world[i * 3] * 10000)},${Math.round(world[i * 3 + 1] * 10000)},${Math.round(world[i * 3 + 2] * 10000)}`;
      let id = vmap.get(k);
      if (id == null) { id = nextV++; vmap.set(k, id); }
      return id;
    };
    const n = idx ? idx.count : pos.count;
    const triList = [];
    for (let i = 0; i + 2 < n; i += 3) {
      const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
      const ax = world[ia * 3], ay = world[ia * 3 + 1], az = world[ia * 3 + 2];
      const bx = world[ib * 3], by = world[ib * 3 + 1], bz = world[ib * 3 + 2];
      const cx = world[ic * 3], cy = world[ic * 3 + 1], cz = world[ic * 3 + 2];
      vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      tris++;
      const A = vid(ia), B = vid(ib), C = vid(ic);
      if (A === B || B === C || A === C) continue;
      triList.push([A, B, C]);
    }
    /*
     * Él-elemzés irányított élekkel: minden háromszög-élnek van iránya (kisebb → nagyobb csúcs
     * +1, visszafelé -1). Egy vízzáró felületnél minden élre két ellentétes él jut (összeg 0).
     * Ha kettőnél több él osztozik egy élen, de az irányok kiegyenlítik egymást (összeg 0), az
     * csak érintkező/egymásba lógó részeket jelent (pl. a pixelbetűs felirat szomszédos kockáit),
     * ami nyomtatásnál összeolvad – nem hiba. Csak a kiegyenlítetlen élek számítanak.
     */
    const edges = new Map();
    for (const t of triList) {
      for (const [u, w] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
        const ek = u < w ? u + ':' + w : w + ':' + u;
        let rec = edges.get(ek);
        if (!rec) { rec = { count: 0, net: 0 }; edges.set(ek, rec); }
        rec.count++; rec.net += (u < w ? 1 : -1);
      }
    }
    let mb = 0; let mn = 0;
    for (const rec of edges.values()) {
      if (rec.net === 0) { if (rec.count > 2) coincident++; continue; }
      if (rec.count === 1) mb++; else mn++;
    }
    boundary += mb; nonManifold += mn;
    if (mb > 0 || mn > 0) openMeshes.push({ name: String(o.name || (o.userData && o.userData.td && o.userData.td.kind) || 'rész'), boundary: mb, nonManifold: mn });
  });
  const sizeCm = [max[0] - min[0], max[1] - min[1], max[2] - min[2]].map((x) => (Number.isFinite(x) ? x : 0));
  const sizeMm = sizeCm.map((x) => round2(x * UNIT_MM));
  const volumeCm3 = round2(Math.abs(vol6) / 6);
  const grams = round2(volumeCm3 * 1.24);
  const filamentM = round2((volumeCm3 * 1000) / (Math.PI * 0.875 * 0.875) / 1000);
  const thinParts = [];
  for (const p of (parts || [])) {
    if (p.kind === 'plane') continue; // a talaj/víz sík nem nyomtatandó rész
    const d = Array.isArray(p.dims) ? p.dims : [];
    if (!d.length) continue;
    const smallest = Math.min(...d.map((x) => Math.abs(Number(x) || 0)));
    if (smallest > 0 && smallest * UNIT_MM < THIN_MM - 0.001) {
      thinParts.push({ name: p.name || p.kind || 'rész', kind: p.kind || '', mm: round2(smallest * UNIT_MM) });
    }
  }
  const warnings = [];
  if (!tris) warnings.push('Nincs geometria – a modell üres.');
  if (tris && boundary > 0) {
    const names = openMeshes.filter((m) => m.boundary > 0).slice(0, 4).map((m) => m.name).join(', ');
    warnings.push(`Nyitott felület: ${boundary} nyitott él (${names}${openMeshes.length > 4 ? ' …' : ''}) – a modell nem vízzáró, a szeletelő javíthatja.`);
  }
  if (nonManifold > 0) {
    const names = openMeshes.filter((m) => m.nonManifold > 0).slice(0, 4).map((m) => m.name).join(', ');
    warnings.push(`${nonManifold} nem-sokaságos él (${names}) – a szeletelő általában rendben kezeli, de érdemes ellenőrizni.`);
  }
  if (thinParts.length) {
    const names = thinParts.slice(0, 5).map((t) => `${t.name} (${t.mm} mm)`).join(', ');
    warnings.push(`Vékony fal (${THIN_MM} mm alatt): ${names}${thinParts.length > 5 ? ` és még ${thinParts.length - 5} rész` : ''}.`);
  }
  if (Math.max(...sizeMm) > MAX_PRINT_MM) warnings.push(`Nagyobb, mint ${MAX_PRINT_MM} mm (${sizeMm.join(' × ')} mm) – a legtöbb asztali nyomtató ágyára nem fér rá, kicsinyíteni vagy darabolni kell.`);
  if (tris > 250000) warnings.push(`Sok háromszög (${tris}) – a szeletelő lassan dolgozhat vele.`);
  const watertight = tris > 0 && boundary === 0 && nonManifold === 0;
  return {
    ok: true, type: 'print', triangles: tris, meshes,
    sizeMm, sizeCm: sizeCm.map(round3),
    bboxMm: { min: min.map((x) => round2(x * UNIT_MM)), max: max.map((x) => round2(x * UNIT_MM)) },
    volumeCm3, grams, filamentM,
    boundaryEdges: boundary, nonManifoldEdges: nonManifold, touchingEdges: coincident, watertight,
    thinParts: thinParts.slice(0, 20), openMeshes: openMeshes.slice(0, 20), warnings
  };
}

/* ------------------------------ létrehozás, szerkesztés ------------------------------ */
function templateCodeOf(templateId) {
  const tpl = T.byId(templateId);
  if (!tpl) return null;
  return { tpl, code: tpl.code };
}
/*
 * createTreed({ title, description, prompt, type, template, code, source, emoji, accent, accent2, reference })
 *   - code megadva: azt használja (AI vagy kézi kód)
 *   - template megadva: a sablon kódja (a címet a néző fejléce mutatja)
 *   - egyik sem: a prompt + típus alapján választ sablont (mindig működő 3D modell lesz belőle)
 *   - reference: { name, data (Buffer vagy base64 string), mime, description } – referenciakép
 */
function createTreed(opts = {}) {
  const title = String(opts.title || '').trim().slice(0, 80) || 'Névtelen 3D modell';
  const description = String(opts.description || '').trim().slice(0, 400);
  const prompt = String(opts.prompt || '').trim().slice(0, 2000);
  let tpl = opts.template ? T.byId(opts.template) : null;
  let type = ['web', 'model', 'print'].includes(opts.type) ? opts.type : '';
  if (!type) type = tpl ? tpl.type : T.inferType(`${prompt} ${description} ${title}`);
  const hasCode = typeof opts.code === 'string' && opts.code.trim().length > 0;
  let code; let source = String(opts.source || '');
  if (hasCode) {
    code = checkCode(opts.code);
    if (!source) source = 'ai';
  } else {
    if (!tpl) tpl = T.choose(`${prompt} ${description} ${title}`, type) || T.byId('vaza');
    code = checkCode(tpl.code);
    if (!source) source = 'template';
  }
  const built = tryBuild(code);
  if (!built.ok) throw new Error('A 3D modell kódja nem építhető meg: ' + built.error);
  const id = newId(title);
  const dir = path.join(root(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'scene.js'), code, 'utf8');
  ensureRuntime(dir);
  const now = nowMs();
  const rec = normalizeRecord({
    id, title, description, prompt, type,
    template: tpl ? tpl.id : '',
    emoji: String(opts.emoji || (tpl && tpl.emoji) || TYPE_EMOJI[type]).slice(0, 8),
    accent: opts.accent || (tpl && tpl.accent) || TYPE_ACCENT[type][0],
    accent2: opts.accent2 || (tpl && tpl.accent2) || TYPE_ACCENT[type][1],
    source, createdAt: now, updatedAt: now, published: false, version: 0, url: '',
    sha: sha256(code).slice(0, 24),
    triangles: built.stats.triangles, meshes: built.stats.meshes, sizeCm: built.stats.size,
    turns: [{ at: now, kind: 'create', instruction: prompt || title }]
  });
  writeViewer(dir, rec);
  writeCover(rec);
  const saved = saveRecord(rec);
  /* A referenciaképet a rekord mentése UTÁN írjuk, különben a saveRecord felülírná a rekordot referencia nélkül. */
  if (opts.reference) { try { saveReference(id, opts.reference); } catch (_) { /* a kép hibája ne buktassa a létrehozást */ } }
  emitChanged();
  return getTreed(id) || saved;
}
function extFromMime(mime, name) {
  const m = String(mime || '').toLowerCase();
  const map = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp' };
  if (map[m]) return map[m];
  const e = path.extname(String(name || '')).replace('.', '').toLowerCase();
  if (/^(png|jpg|jpeg|webp|gif|bmp)$/.test(e)) return e === 'jpeg' ? 'jpg' : e;
  return 'png';
}
/* Referenciakép mentése a projekt ref/ mappájába; a rekordban a fájlnév és a leírás marad. */
function saveReference(id, reference) {
  const rec = getTreed(id);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + id);
  let buf = reference && reference.data;
  if (typeof buf === 'string') buf = Buffer.from(buf.replace(/^data:[^,]+,/, ''), 'base64');
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('A referenciakép üres.');
  if (buf.length > 12 * 1024 * 1024) throw new Error('A referenciakép túl nagy (legfeljebb 12 MB).');
  const ext = extFromMime(reference.mime, reference.name);
  const refDir = path.join(rec.dir, 'ref');
  fs.mkdirSync(refDir, { recursive: true });
  for (const f of fs.readdirSync(refDir)) { try { fs.unlinkSync(path.join(refDir, f)); } catch (_) { /* ignore */ } }
  const file = `reference.${ext}`;
  fs.writeFileSync(path.join(refDir, file), buf);
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) {
    target.reference = { name: String((reference && reference.name) || file).slice(0, 120), file, description: String((reference && reference.description) || '').slice(0, 4000) };
    target.updatedAt = nowMs();
    writeIndex(idx);
  }
  emitChanged();
  return getTreed(rec.id);
}

function updateTreed(ref, opts = {}) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  const dir = rec.dir;
  let changedCode = false;
  if (typeof opts.code === 'string' && opts.code.trim()) {
    const code = checkCode(opts.code);
    const built = tryBuild(code);
    if (!built.ok) throw new Error('A módosított kód nem építhető meg: ' + built.error);
    fs.writeFileSync(path.join(dir, 'scene.js'), code, 'utf8');
    rec.sha = sha256(code).slice(0, 24);
    rec.triangles = built.stats.triangles; rec.meshes = built.stats.meshes; rec.sizeCm = built.stats.size;
    rec.source = 'ai';
    changedCode = true;
  }
  if (opts.title != null && String(opts.title).trim()) rec.title = String(opts.title).trim().slice(0, 80);
  if (opts.description != null) rec.description = String(opts.description).trim().slice(0, 400);
  if (opts.prompt != null) rec.prompt = String(opts.prompt).trim().slice(0, 2000);
  if (opts.type && ['web', 'model', 'print'].includes(opts.type)) rec.type = opts.type;
  if (opts.emoji != null && String(opts.emoji).trim()) rec.emoji = String(opts.emoji).trim().slice(0, 8);
  if (opts.accent != null && /^#[0-9a-f]{3,8}$/i.test(String(opts.accent))) rec.accent = String(opts.accent);
  if (opts.accent2 != null && /^#[0-9a-f]{3,8}$/i.test(String(opts.accent2))) rec.accent2 = String(opts.accent2);
  rec.updatedAt = nowMs();
  writeViewer(dir, rec);
  writeCover(rec);
  const out = saveRecord(rec);
  /* A referenciaképet a rekord mentése után írjuk, hogy a saveRecord ne törölje. */
  if (opts.reference) { try { saveReference(rec.id, opts.reference); } catch (_) { /* ignore */ } }
  if (opts.instruction) {
    const idx = readIndex();
    const target = idx.projects.find((p) => p.id === rec.id);
    if (target) {
      target.turns = (Array.isArray(target.turns) ? target.turns : []).concat([{ at: nowMs(), kind: 'edit', instruction: String(opts.instruction).slice(0, 600) }]).slice(-60);
      writeIndex(idx);
    }
  }
  emitChanged();
  return { ...(getTreed(rec.id) || out), changedCode };
}

/*
 * rebuildTreed(ref, { code }) – a projekt újraépítése:
 *   - code megadva: az új kód kerül a helyére
 *   - különben: ha van sablonja, a sablon kódja (tiszta újraépítés), egyébként a mostani scene.js
 *   - a néző, a runtime és a borító újra készül; ha közzé volt téve, automatikusan újraközzük
 */
async function rebuildTreed(ref, opts = {}) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  const dir = rec.dir;
  const oldCode = fs.existsSync(path.join(dir, 'scene.js')) ? fs.readFileSync(path.join(dir, 'scene.js'), 'utf8') : '';
  const tpl = rec.template ? T.byId(rec.template) : null;
  const code = (typeof opts.code === 'string' && opts.code.trim())
    ? checkCode(opts.code)
    : (tpl ? checkCode(tpl.code) : checkCode(oldCode));
  const built = tryBuild(code);
  if (!built.ok) throw new Error('A 3D modell kódja nem építhető meg: ' + built.error);
  fs.writeFileSync(path.join(dir, 'scene.js'), code, 'utf8');
  ensureRuntime(dir);
  rec.sha = sha256(code).slice(0, 24);
  rec.triangles = built.stats.triangles; rec.meshes = built.stats.meshes; rec.sizeCm = built.stats.size;
  rec.updatedAt = nowMs();
  if (typeof opts.code === 'string' && opts.code.trim()) rec.source = 'ai';
  writeViewer(dir, rec);
  writeCover(rec);
  saveRecord(rec);
  /* Többkörös szerkesztés: minden újraépítés (utasítással) bekerül a turns naplóba. */
  if (opts.instruction != null && String(opts.instruction).trim()) {
    const idx = readIndex();
    const target = idx.projects.find((p) => p.id === rec.id);
    if (target) {
      target.turns = (Array.isArray(target.turns) ? target.turns : []).concat([{ at: nowMs(), kind: 'edit', instruction: String(opts.instruction).trim().slice(0, 600) }]).slice(-60);
      writeIndex(idx);
    }
  }
  let out = getTreed(rec.id);
  let republished = false;
  if (out.published && out.pageId) {
    try { out = await publishTreed(out.id); republished = true; } catch (err) { out = { ...(getTreed(out.id) || out), republishError: (err && err.message) || String(err) }; }
  }
  emitChanged();
  return { ...out, rebuilt: true, republished };
}

/* ------------------------------ előnézet ------------------------------ */
async function previewTreed(ref) {
  const rec = findTreed(ref);
  if (!rec) return { ok: false, error: 'Nincs ilyen TreeD projekt.' };
  const file = path.join(rec.dir, 'index.html');
  if (!fs.existsSync(file)) return { ok: false, error: 'A projekt mappájában nincs index.html.' };
  ensureRuntime(rec.dir);
  const res = await preview.previewFile(file);
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Az előnézet nem indult el.' };
  return { ...res, treedId: rec.id, title: rec.title, type: rec.type, url: res.url };
}

/* ------------------------------ exportok ------------------------------ */
function exportsDirOf(rec) { return path.join(rec.dir, 'exports'); }
function loadProject(rec) {
  const code = fs.readFileSync(path.join(rec.dir, 'scene.js'), 'utf8');
  const r = buildScene(code);
  return { code, ...r };
}
/*
 * exportTreed(ref, format): 'glb' | 'stl' | '3mf' | 'obj' | 'treed' | 'all'
 * A fájlok a projekt exports/ mappájába kerülnek. Visszaad: { ok, format, file, name, bytes, exports }
 */
function exportTreed(ref, format = 'glb', opts = {}) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  const fmt = String(format || 'glb').toLowerCase();
  const want = fmt === 'all' ? ['glb', 'stl', '3mf', 'obj'] : [fmt];
  const exDir = exportsDirOf(rec);
  fs.mkdirSync(exDir, { recursive: true });
  let prims = null; let group = null; let parts = null; let stats = null; let code = '';
  if (want.some((f) => f !== 'treed')) {
    const p = loadProject(rec);
    prims = collectPrims(p.group); group = p.group; parts = p.parts; stats = p.stats; code = p.code;
  }
  const done = {};
  for (const f of want) {
    if (f === 'treed') { const r = exportTreedFile(rec); done.treed = r; continue; }
    let buf; let ext = f;
    if (f === 'glb') buf = glbBuffer(prims, rec.title);
    else if (f === 'stl') buf = stlBuffer(prims, rec.title);
    else if (f === '3mf') buf = threeMfBuffer(prims, rec.title);
    else if (f === 'obj') {
      const o = objText(prims, rec.id);
      buf = Buffer.from(o.obj, 'utf8');
      const mtlFile = path.join(exDir, o.mtlName);
      fs.writeFileSync(mtlFile, o.mtl, 'utf8');
    } else throw new Error('Ismeretlen exportformátum: ' + f);
    const file = path.join(exDir, `${rec.id}.${ext}`);
    fs.writeFileSync(file, buf);
    done[f] = { format: f, file, name: path.basename(file), bytes: buf.length, at: nowMs() };
  }
  // a rekordban az exportok időpontja és mérete
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) {
    const ex = target.exports && typeof target.exports === 'object' ? target.exports : {};
    for (const k of Object.keys(done)) ex[k] = { name: done[k].name, bytes: done[k].bytes, at: done[k].at };
    target.exports = ex;
    if (stats) { target.triangles = stats.triangles; target.meshes = stats.meshes; target.sizeCm = stats.size; }
    writeIndex(idx);
  }
  const first = done[want[0]];
  return { ok: true, format: want.length === 1 ? want[0] : 'all', file: first.file, name: first.name, bytes: first.bytes, exports: done, rec: getTreed(rec.id) };
}
/* .treed projektfájl: zip (project.json + scene.js + cover.svg + ref kép) */
function exportTreedFile(rec) {
  const zip = new AdmZip();
  const meta = {
    format: 'treed', formatVersion: 1, app: 'TreeAI', appVersion: '0.4.4', exportedAt: new Date().toISOString(),
    project: {
      title: rec.title, description: rec.description, prompt: rec.prompt, type: rec.type, template: rec.template,
      emoji: rec.emoji, accent: rec.accent, accent2: rec.accent2, source: rec.source,
      reference: rec.reference || null, turns: rec.turns || []
    }
  };
  zip.addFile('project.json', Buffer.from(JSON.stringify(meta, null, 1), 'utf8'));
  zip.addFile('scene.js', Buffer.from(fs.readFileSync(path.join(rec.dir, 'scene.js'), 'utf8'), 'utf8'));
  const cov = path.join(rec.dir, 'cover.svg');
  if (fs.existsSync(cov)) zip.addFile('cover.svg', fs.readFileSync(cov));
  if (rec.reference && rec.reference.file) {
    const rf = path.join(rec.dir, 'ref', rec.reference.file);
    if (fs.existsSync(rf)) zip.addFile('ref/' + rec.reference.file, fs.readFileSync(rf));
  }
  const buf = zip.toBuffer();
  const exDir = exportsDirOf(rec);
  fs.mkdirSync(exDir, { recursive: true });
  const file = path.join(exDir, `${rec.id}.treed`);
  fs.writeFileSync(file, buf);
  return { format: 'treed', file, name: path.basename(file), bytes: buf.length, at: nowMs() };
}
/* .treed beolvasása és új projektként létrehozása */
function importTreed(filePath) {
  const p = String(filePath || '').trim();
  if (!p || !fs.existsSync(p)) throw new Error('A .treed fájl nem található: ' + p);
  let zip;
  try { zip = new AdmZip(p); } catch (err) { throw new Error('A .treed fájl nem olvasható (nem zip): ' + ((err && err.message) || err)); }
  const get = (n) => { const e = zip.getEntry(n); return e ? e.getData() : null; };
  const pj = get('project.json'); const sc = get('scene.js');
  if (!pj || !sc) throw new Error('A .treed fájl sérült: hiányzik a project.json vagy a scene.js.');
  let meta;
  try { meta = JSON.parse(pj.toString('utf8')); } catch (_) { throw new Error('A .treed project.json nem érvényes JSON.'); }
  const pr = (meta && meta.project) || {};
  const code = checkCode(sc.toString('utf8'));
  const refEntry = zip.getEntries().find((e) => /^ref\//.test(e.entryName));
  let reference = null;
  if (refEntry) {
    const ext = path.extname(refEntry.entryName).replace('.', '') || 'png';
    reference = { name: (pr.reference && pr.reference.name) || refEntry.name, mime: 'image/' + (ext === 'jpg' ? 'jpeg' : ext), data: refEntry.getData(), description: (pr.reference && pr.reference.description) || '' };
  }
  const rec = createTreed({
    title: pr.title || path.basename(p, path.extname(p)), description: pr.description || '', prompt: pr.prompt || '',
    type: pr.type, template: pr.template || '', emoji: pr.emoji, accent: pr.accent, accent2: pr.accent2,
    code, source: 'import', reference
  });
  return rec;
}

/* ------------------------------ nyomtatás-ellenőrzés a projektre ------------------------------ */
function checkTreed(ref) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  const p = loadProject(rec);
  const r = printCheck(p.group, p.parts, p.stats);
  return { ...r, id: rec.id, title: rec.title, type: rec.type };
}

/* ------------------------------ közzététel (WebPages alá) ------------------------------ */
function treedExtra(rec) {
  return {
    kind: 'treed', tdType: rec.type || 'model', emoji: rec.emoji || TYPE_EMOJI[rec.type] || '🧊',
    accent: rec.accent || TYPE_ACCENT[rec.type][0], accent2: rec.accent2 || TYPE_ACCENT[rec.type][1],
    treedId: rec.id, triangles: Number(rec.triangles) || 0
  };
}
/* A néző (index.html), a three.min.js, a runtime és a scene.js beírása a WebPages oldal mappájába. */
function writeToPageDir(pageDir, rec) {
  const src = rec.dir;
  for (const f of ['index.html', 'scene.js']) fs.copyFileSync(path.join(src, f), path.join(pageDir, f));
  copyIfChanged(THREE_SRC, path.join(pageDir, 'three.min.js'));
  copyIfChanged(RUNTIME_SRC, path.join(pageDir, 'treed-runtime.js'));
}
async function publishTreed(ref) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  if (!rec.exists) throw new Error('A projekt mappájában nincs kész néző – előbb hozd létre a modellt.');
  ensureRuntime(rec.dir);
  const desc = rec.description || `${T.TYPE_LABELS[rec.type] || '3D modell'} – TreeAI TreeD`;
  let pageId = rec.pageId || '';
  let prec = pageId ? pages.getPage(pageId) : null;
  if (prec && prec.exists) {
    writeToPageDir(prec.dir, rec);
    pages.updatePageMeta(prec.id, { title: rec.title, description: desc });
    pageId = prec.id;
  } else {
    const created = pages.createPage({ title: rec.title, description: desc, html: fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8') });
    pageId = created.id;
    writeToPageDir(created.dir, rec);
  }
  const pub = await pages.publishPage(pageId, treedExtra(rec));
  const now = nowMs();
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) {
    Object.assign(target, {
      published: true, publishedAt: rec.publishedAt || now, version: Number(pub.version) || 1,
      url: pages.publicUrl(pageId), pageId, size: Number(pub.size) || 0, chunks: Number(pub.chunks) || 0,
      publishedSha: rec.sha, sha: rec.sha, updatedAt: now
    });
    writeIndex(idx);
  }
  emitChanged();
  const out = getTreed(rec.id);
  return { ...out, url: pages.publicUrl(pageId) };
}
async function unpublishTreed(ref) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  if (rec.pageId) { try { await pages.unpublishPage(rec.pageId); } catch (_) { /* a helyi állapot akkor is frissül */ } }
  const idx = readIndex();
  const target = idx.projects.find((p) => p.id === rec.id);
  if (target) { target.published = false; target.url = ''; target.updatedAt = nowMs(); writeIndex(idx); }
  emitChanged();
  return { ...getTreed(rec.id), published: false, url: '' };
}
async function deleteTreed(ref, { remote = true } = {}) {
  const rec = findTreed(ref);
  if (!rec) throw new Error('Nincs ilyen TreeD projekt: ' + ref);
  let remoteOk = false; let remoteError = '';
  if (rec.pageId) {
    try {
      const r = await pages.deletePage(rec.pageId, { remote });
      remoteOk = !!(r && r.remoteOk);
      remoteError = (r && r.remoteError) || '';
    } catch (err) { remoteError = (err && err.message) || String(err); }
  }
  const idx = readIndex();
  idx.projects = idx.projects.filter((p) => p.id !== rec.id);
  writeIndex(idx);
  try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  emitChanged();
  return { ok: true, id: rec.id, removed: true, pageId: rec.pageId || '', remoteOk, remoteError };
}

/* ------------------------------ állapot a felületnek ------------------------------ */
function getState() {
  return {
    ok: true,
    root: S.dataDir ? root() : '',
    siteBase: SITE_BASE,
    typeLabels: T.TYPE_LABELS,
    categories: T.CATEGORIES,
    templates: T.list(),
    ideas: T.IDEAS,
    projects: listTreed()
  };
}

/* --------------- 0.5.1 szinkron: a TreeD projektek nyilvántartása (a munkamappa nélkül) ---------------
 * Csak a metaadatok utaznak (cím, típus, állapot, közzétett URL, méret, referenciakép leírása);
 * a modell forrása, a Three.js jelenet és az exportált fájlok nem. */
const SYNC_FIELDS = ['id', 'title', 'description', 'prompt', 'type', 'template', 'emoji', 'accent', 'accent2', 'source', 'createdAt', 'published', 'publishedAt', 'version', 'url', 'pageId', 'size', 'chunks', 'sha', 'publishedSha', 'triangles', 'meshes', 'sizeCm', 'reference', 'turns'];
function syncList() {
  return readIndex().projects.map((g) => {
    const n = normalizeRecord(g);
    const data = {};
    for (const k of SYNC_FIELDS) data[k] = n[k];
    return { id: n.id, updatedAt: Number(n.updatedAt) || Number(n.createdAt) || 0, data };
  }).filter((r) => !!r.id);
}
function syncPut(rec) {
  if (!rec || !rec.id) return false;
  const id = String(rec.id);
  const idx = readIndex();
  const i = idx.projects.findIndex((p) => p.id === id);
  const incoming = {};
  for (const k of SYNC_FIELDS) if (rec[k] !== undefined) incoming[k] = rec[k];
  const merged = normalizeRecord({ ...(i >= 0 ? idx.projects[i] : {}), ...incoming, id });
  if (Number(rec.updatedAt) > 0) merged.updatedAt = Math.max(Number(merged.updatedAt) || 0, Number(rec.updatedAt));
  if (i >= 0) idx.projects[i] = merged; else idx.projects.push(merged);
  writeIndex(idx);
  emitChanged();
  return true;
}
function syncDel(id) {
  const idx = readIndex();
  const i = idx.projects.findIndex((p) => p.id === String(id));
  if (i < 0) return false;
  idx.projects.splice(i, 1);
  writeIndex(idx);
  emitChanged();
  return true;
}
module.exports = {
  init, root, getState,
  listTreed, getTreed, findTreed, createTreed, updateTreed, rebuildTreed, deleteTreed,
  previewTreed, publishTreed, unpublishTreed, exportTreed, exportTreedFile, importTreed,
  checkTreed, printCheck, saveReference, buildScene, tryBuild, checkCode, viewerHtml,
  types: T.TYPE_LABELS, categories: T.CATEGORIES, templates: T.list(), ideas: T.IDEAS,
  syncList, syncPut, syncDel,
  _build: {
    slugify, newId, coverSvg, motifSvg, collectPrims, stlBuffer, objText, glbBuffer, threeMfBuffer,
    matInfo, writeToPageDir, normalizeRecord, printCheck, viewerHtml, dirOf, ensureRuntime, TYPE_EMOJI, TYPE_ACCENT
  }
};
