'use strict';
/*
 * TreeAI 0.4.3 – Játékok (játékstúdió)
 *
 * HTML5 játékok (2D canvas és 3D Three.js) készítése, tárolása, előnézete, újraépítése és
 * egy kattintásos közzététele a WebPages alá (https://treeai-app.web.app/pages/<pageId>).
 *
 * Felépítés
 *   - Minden játék saját munkamappa: <dataDir>/games/<id>/
 *       index.html     – a játék (önálló HTML; 3D-nél a three.min.js-re hivatkozik)
 *       three.min.js   – csak a 3D játékoknál (a sablonmappából másolva)
 *       cover.svg      – eljárásos borítókép (a játéklistához)
 *   - Nyilvántartás: <dataDir>/games/index.json  ({ games: [...] })
 *   - Indítás/előnézet: a helyi előnézeti kiszolgáló (preview.previewFile) szolgálja ki a
 *     mappát (http://127.0.0.1:<port>/index.html), így a three.min.js is betöltődik.
 *   - Közzététel: a játék mappája a WebPages egy oldalává válik (pages.createPage /
 *     updatePageMeta), a csomagot a pages.buildBundle + pages.publishPage készíti és tölti fel
 *     a Firestore-ba, `kind: 'game'` jelöléssel (így az Android app a Játékok listába teszi,
 *     nem a WebPages listába).
 *   - A játékok hat sablonból (src/main/game-templates), AI által írt HTML-ből vagy a
 *     felhasználó saját HTML-jéből készülhetnek.
 *
 * A modul nem függ az Electrontól: a tesztek helyi (mock) Firestore-ral futtatják.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pages = require('./pages');
const preview = require('./preview');

const SITE_BASE = 'https://treeai-app.web.app';
const TPL_DIR = path.join(__dirname, 'game-templates');
const THREE_FILE = 'three.min.js';
const THREE_SRC = path.join(TPL_DIR, THREE_FILE);
const MAX_HTML_BYTES = 6 * 1024 * 1024;

/* A hat beépített játéksablon. A `keys` a prompt alapján történő választáshoz kell. */
const TEMPLATES = [
  {
    id: 'urlovok', title: 'Űrlövők', emoji: '🚀', genre: 'Akció · Űr', mode: '2d', motif: 'space',
    accent: '#0b1d4d', accent2: '#38d6ff',
    desc: 'Végtelen űrbeli lövöldözés: hullámok, három ellenségtípus és főellenség, pajzs és tripla lövés bónusz, kombó, csillagmező.',
    keys: ['űr', 'urhajo', 'űrhajó', 'lövő', 'lövo', 'lövöldöz', 'shooter', 'space', 'űrlövő', 'rakéta', 'raket', 'galaxis', 'idegen', 'alien', 'csata', 'háború', 'star', 'csillagok']
  },
  {
    id: 'platformer', title: 'Ugráló kaland', emoji: '🏃', genre: 'Platformer · Ügyesség', mode: '2d', motif: 'platformer',
    accent: '#12306b', accent2: '#ffd166',
    desc: 'Klasszikus platformjáték: három kézzel írt pálya és generált szintek, mozgó platformok, érmék, tüskék, taposható ellenségek, checkpoint, dupla ugrás.',
    keys: ['platform', 'ugrál', 'ugral', 'ugrás', 'ugras', 'platformer', 'pálya', 'palya', 'kaland', 'jump', 'mario', 'sokoban', 'tüske', 'tuske', 'pixel']
  },
  {
    id: 'kigyo', title: 'Neon kígyó', emoji: '🐍', genre: 'Kígyó · Neon', mode: '2d', motif: 'snake',
    accent: '#062a2a', accent2: '#5cffc8',
    desc: 'A klasszikus kígyó neon fényben: alma, aranyalma, akadályok a harmadik szinttől, gyorsuló tempó, érintéses irányítás.',
    keys: ['kígyó', 'kigyo', 'snake', 'alma', 'neon', 'rács', 'racs', 'nokia', 'classic', 'retro']
  },
  {
    id: 'futkos', title: 'Végtelen futós', emoji: '🌆', genre: 'Futós · Végtelen', mode: '2d', motif: 'runner',
    accent: '#2a1145', accent2: '#ff7ad9',
    desc: 'Végtelen futás egy naplementés városban: ugrás, dupla ugrás, csúszás, ládák, tüskék, drónok és falak, érmék, parallaxis háttér, szintek.',
    keys: ['fut', 'futás', 'futas', 'futkos', 'runner', 'endless', 'végtelen', 'vegtelen', 'akadálypálya', 'obstacle', 'város', 'varos', 'szörf', 'szorf', 'dínó', 'dino', 'temple']
  },
  {
    id: '3d-gyujto', title: 'Kristályvadász 3D', emoji: '💎', genre: '3D gyűjtögető · Three.js', mode: '3d', motif: 'collect',
    accent: '#1a1050', accent2: '#b28bff',
    desc: 'Three.js 3D aréna: guruló golyó, fénylő kristályok, árnyékok, forgó rudak és vándorló gömbök, szintek, joystick. Valódi fény és árnyék.',
    keys: ['3d', 'three', 'threejs', 'kristály', 'kristaly', 'gyűjt', 'gyujt', 'collect', 'golyó', 'golyo', 'labd', 'labirintus', 'maze', 'tér', 'ter', 'arén', 'arena', 'szféra', 'szfera']
  },
  {
    id: '3d-akadaly', title: 'Neon golyó', emoji: '🔮', genre: '3D akadálypálya · Three.js', mode: '3d', motif: 'obstacle',
    accent: '#0a1030', accent2: '#7ff0ff',
    desc: 'Three.js 3D akadálypálya: a neon golyó magától száguld, sávot váltasz és ugrasz, piros blokkok, falak, aranykorongok, gyorsuló tempó, szintek.',
    keys: ['3d', 'three', 'akadály', 'akadaly', 'neon', 'sáv', 'sav', 'futás 3d', 'golyó', 'golyo', 'pálya', 'palya', 'obstacle', 'runner 3d', 'tempó', 'gyors', 'ugrás 3d']
  }
];

const S = { dataDir: '', emit: () => {}, relayOptions: {} };

function init(opts = {}) {
  S.dataDir = opts.dataDir || S.dataDir || '';
  S.relayOptions = opts.relayOptions || {};
  S.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
}
function root() {
  if (!S.dataDir) throw new Error('A Játékok tár nincs beállítva (nincs adatkönyvtár).');
  return path.join(S.dataDir, 'games');
}
function indexFile() { return path.join(root(), 'index.json'); }
function nowMs() { return Date.now(); }
function emitChanged() { try { S.emit('games:changed'); } catch (_) { /* ignore */ } }
function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function safeId(id) { return /^[a-z0-9][a-z0-9-]{1,80}$/i.test(String(id || '')) ? String(id) : ''; }
function gameDir(id) { return path.join(root(), safeId(id) || String(id || '')); }
function indexHtmlOf(id) { return path.join(gameDir(id), 'index.html'); }
function coverFileOf(id) { return path.join(gameDir(id), 'cover.svg'); }

function slugify(text) {
  const s = String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 22)
    .replace(/-+$/g, '');
  return s || 'jatek';
}
function newId(title) {
  const idx = readIndex();
  const used = new Set(idx.games.map((g) => g.id));
  for (let i = 0; i < 40; i++) {
    const id = `${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!used.has(id) && !fs.existsSync(path.join(root(), id))) return id;
  }
  return `${slugify(title)}-${crypto.randomBytes(4).toString('hex')}`;
}
function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    return { games: Array.isArray(j && j.games) ? j.games : [] };
  } catch (_) { return { games: [] }; }
}
function writeIndex(idx) {
  const r = root();
  fs.mkdirSync(r, { recursive: true });
  const tmp = indexFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ games: idx.games || [] }, null, 1), 'utf8');
  fs.renameSync(tmp, indexFile());
}

/* ------------------------------ sablonok ------------------------------ */
function templates() {
  return TEMPLATES.map((t) => ({ id: t.id, title: t.title, emoji: t.emoji, genre: t.genre, mode: t.mode, accent: t.accent, accent2: t.accent2, desc: t.desc }));
}
function templateById(id) { return TEMPLATES.find((t) => t.id === String(id || '')) || null; }
/* A sablon HTML-je a címre szabva (a {{TITLE}} helyőrző kitöltve). */
function templateHtml(id, title) {
  const tpl = templateById(id);
  if (!tpl) throw new Error('Ismeretlen játéksablon: ' + id);
  const f = path.join(TPL_DIR, `${tpl.id}.html`);
  if (!fs.existsSync(f)) throw new Error('A sablonfájl hiányzik: ' + f);
  const raw = fs.readFileSync(f, 'utf8');
  const t = String(title || tpl.title).trim() || tpl.title;
  return raw.split('{{TITLE}}').join(escHtml(t));
}
/* A prompt témája alapján a legjobban illő sablon kiválasztása. */
function chooseTemplate(prompt) {
  const text = String(prompt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!text.trim()) return 'urlovok';
  let best = null; let bestScore = 0;
  for (const t of TEMPLATES) {
    let score = 0;
    for (const k of t.keys) {
      const kk = String(k).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (!kk) continue;
      if (text.includes(kk)) score += kk.length >= 4 ? 2 : 1;
    }
    // a 3D kérés erős jel
    if (/\b3d\b|three\.?js|webgl/.test(text)) score += t.mode === '3d' ? 3 : 0;
    if (score > bestScore) { bestScore = score; best = t.id; }
  }
  return best || 'urlovok';
}
function usesThree(html) { return /three\.min\.js|\bTHREE\s*\./.test(String(html || '')); }
/* A three.min.js átmásolása a játék mappájába (ha kell). */
function ensureThree(dir) {
  try {
    if (!fs.existsSync(THREE_SRC)) return false;
    const dst = path.join(dir, THREE_FILE);
    const src = fs.statSync(THREE_SRC);
    let need = true;
    try { const d = fs.statSync(dst); need = d.size !== src.size; } catch (_) { need = true; }
    if (need) fs.copyFileSync(THREE_SRC, dst);
    return true;
  } catch (_) { return false; }
}
function removeThree(dir) {
  try { const f = path.join(dir, THREE_FILE); if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) { /* ignore */ }
}

/* ------------------------------ borító (eljárásos SVG) ------------------------------ */
function motifSvg(motif, uid) {
  const s = [];
  if (motif === 'space') {
    s.push(`<circle cx="498" cy="86" r="46" fill="#ff7ad9" opacity=".22"/><circle cx="498" cy="86" r="30" fill="url(#g-${uid})" opacity=".9"/>`);
    s.push(`<path d="M90 250 l26 -40 l26 40 l-26 -12 z" fill="#eaf6ff" opacity=".95"/>`);
    s.push(`<rect x="150" y="196" width="6" height="22" rx="3" fill="#7ff0ff"/><rect x="176" y="182" width="6" height="22" rx="3" fill="#7ff0ff"/>`);
    for (const [x, y, r] of [[230, 150, 9], [320, 210, 7], [410, 140, 11], [470, 230, 8], [560, 170, 7]]) s.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="#ffd166" opacity=".85"/>`);
    s.push(`<circle cx="230" cy="150" r="3" fill="#0b1d4d"/><circle cx="320" cy="210" r="2.5" fill="#0b1d4d"/><circle cx="410" cy="140" r="3.5" fill="#0b1d4d"/>`);
  } else if (motif === 'platformer') {
    s.push(`<rect x="60" y="250" width="150" height="16" rx="8" fill="#7ff0ff" opacity=".8"/><rect x="250" y="196" width="120" height="16" rx="8" fill="#ff7ad9" opacity=".8"/><rect x="420" y="150" width="150" height="16" rx="8" fill="#7ff0ff" opacity=".8"/>`);
    s.push(`<rect x="0" y="300" width="640" height="60" fill="#0b2a3a" opacity=".7"/><rect x="0" y="300" width="640" height="6" fill="#5cffc8" opacity=".6"/>`);
    for (const [x, y] of [[110, 222], [300, 168], [360, 168], [480, 122], [520, 122]]) s.push(`<circle cx="${x}" cy="${y}" r="9" fill="#ffd166"/><circle cx="${x}" cy="${y}" r="4" fill="#fff3c4"/>`);
    s.push(`<rect x="160" y="216" width="28" height="34" rx="8" fill="#7ff0ff"/><circle cx="170" cy="210" r="5" fill="#fff"/><circle cx="180" cy="210" r="5" fill="#fff"/>`);
    s.push(`<circle cx="500" cy="278" r="18" fill="#b28bff"/><circle cx="494" cy="274" r="4" fill="#fff"/><circle cx="506" cy="274" r="4" fill="#fff"/>`);
  } else if (motif === 'snake') {
    for (let i = 0; i < 9; i++) s.push(`<line x1="${60 + i * 60}" y1="60" x2="${60 + i * 60}" y2="300" stroke="#5cffc8" stroke-opacity=".12"/><line x1="60" y1="${60 + i * 30}" x2="600" y2="${60 + i * 30}" stroke="#5cffc8" stroke-opacity=".12"/>`);
    const seg = [[300, 180], [270, 180], [240, 180], [210, 180], [210, 210], [210, 240], [180, 240], [150, 240]];
    seg.forEach(([x, y], i) => s.push(`<rect x="${x - 13}" y="${y - 13}" width="26" height="26" rx="8" fill="${i === 0 ? '#dffcff' : '#5cffc8'}" opacity="${1 - i * 0.06}"/>`));
    s.push(`<circle cx="294" cy="174" r="3.5" fill="#062a2a"/><circle cx="306" cy="174" r="3.5" fill="#062a2a"/>`);
    s.push(`<circle cx="430" cy="150" r="16" fill="#ff5c7a"/><path d="M430 134 q6 -10 12 -4" stroke="#5cffc8" stroke-width="4" fill="none" stroke-linecap="round"/>`);
    s.push(`<circle cx="500" cy="230" r="14" fill="#ffd166"/><circle cx="500" cy="230" r="6" fill="#fff3c4"/>`);
  } else if (motif === 'runner') {
    s.push(`<circle cx="500" cy="120" r="58" fill="#ffd166" opacity=".85"/>`);
    const hs = [[40, 80], [90, 50], [140, 100], [190, 60], [240, 90], [300, 45], [350, 85], [400, 65], [450, 95], [520, 55], [570, 80]];
    hs.forEach(([x, h]) => s.push(`<rect x="${x}" y="${290 - h}" width="42" height="${h}" fill="#160a2e" opacity=".75"/>`));
    s.push(`<rect x="0" y="290" width="640" height="70" fill="#12082a"/><rect x="0" y="290" width="640" height="4" fill="#ff7ad9" opacity=".8"/>`);
    s.push(`<circle cx="150" cy="236" r="14" fill="#7ff0ff"/><rect x="138" y="250" width="24" height="32" rx="8" fill="#7ff0ff"/><rect x="128" y="280" width="14" height="10" rx="4" fill="#7ff0ff"/><rect x="160" y="280" width="18" height="10" rx="4" fill="#7ff0ff"/>`);
    for (const [x, y] of [[300, 240], [340, 220], [380, 200]]) s.push(`<circle cx="${x}" cy="${y}" r="9" fill="#ffd166"/>`);
  } else if (motif === 'collect') {
    s.push(`<ellipse cx="320" cy="250" rx="230" ry="56" fill="#2a1a6b" opacity=".8" stroke="#b28bff" stroke-opacity=".55" stroke-width="3"/>`);
    s.push(`<ellipse cx="320" cy="250" rx="140" ry="34" fill="none" stroke="#7ff0ff" stroke-opacity=".35" stroke-width="2"/>`);
    for (const [x, y, sc] of [[170, 190, 1], [320, 150, 1.3], [470, 196, 1], [250, 250, 0.8], [400, 250, 0.8]]) {
      s.push(`<g transform="translate(${x} ${y}) scale(${sc})"><polygon points="0,-26 16,0 0,26 -16,0" fill="#7ff0ff" opacity=".9"/><polygon points="0,-26 16,0 0,0" fill="#eaffff" opacity=".8"/><polygon points="0,0 16,0 0,26" fill="#5a8cff" opacity=".8"/></g>`);
    }
    s.push(`<circle cx="320" cy="262" r="22" fill="#dff6ff"/><circle cx="320" cy="262" r="30" fill="none" stroke="#7ff0ff" stroke-opacity=".5" stroke-width="3"/>`);
  } else if (motif === 'obstacle') {
    s.push(`<path d="M230 60 L410 60 L560 300 L80 300 Z" fill="#16255a" opacity=".85"/>`);
    s.push(`<path d="M230 60 L410 60 L560 300 L80 300 Z" fill="none" stroke="#7ff0ff" stroke-opacity=".55" stroke-width="3"/>`);
    s.push(`<line x1="320" y1="60" x2="320" y2="300" stroke="#7ff0ff" stroke-opacity=".3" stroke-width="2"/><line x1="275" y1="60" x2="215" y2="300" stroke="#7ff0ff" stroke-opacity=".3" stroke-width="2"/><line x1="365" y1="60" x2="425" y2="300" stroke="#ff7ad9" stroke-opacity=".3" stroke-width="2"/>`);
    for (const [x, y, w] of [[300, 150, 18], [236, 214, 28], [404, 214, 28]]) s.push(`<rect x="${x - w / 2}" y="${y - w / 2}" width="${w}" height="${w}" rx="4" fill="#ff4d6d" opacity=".9"/>`);
    s.push(`<circle cx="320" cy="262" r="20" fill="url(#g-${uid})"/><circle cx="320" cy="262" r="30" fill="none" stroke="#7ff0ff" stroke-opacity=".6" stroke-width="3"/>`);
    for (const [x, y] of [[320, 118], [320, 96]]) s.push(`<circle cx="${x}" cy="${y}" r="7" fill="none" stroke="#ffd166" stroke-width="4"/>`);
  } else {
    s.push(`<circle cx="320" cy="170" r="70" fill="url(#g-${uid})" opacity=".8"/>`);
  }
  return s.join('');
}
function coverSvg(rec) {
  const uid = String(rec.id || 'j').replace(/[^a-z0-9]/gi, '').slice(-8) || 'j';
  const a1 = /^#[0-9a-f]{3,8}$/i.test(String(rec.accent || '')) ? rec.accent : '#0b1d4d';
  const a2 = /^#[0-9a-f]{3,8}$/i.test(String(rec.accent2 || '')) ? rec.accent2 : '#7ff0ff';
  const tpl = templateById(rec.template);
  const motif = (tpl && tpl.motif) || (rec.mode === '3d' ? 'collect' : 'space');
  // determinisztikus csillagok
  let seed = 0; for (const ch of String(rec.id || 'x')) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const stars = [];
  for (let i = 0; i < 26; i++) stars.push(`<circle cx="${(rnd() * 640).toFixed(1)}" cy="${(rnd() * 220).toFixed(1)}" r="${(0.6 + rnd() * 1.6).toFixed(1)}" fill="#fff" opacity="${(0.25 + rnd() * 0.6).toFixed(2)}"/>`);
  const title = String(rec.title || 'Játék').slice(0, 30);
  const emoji = String(rec.emoji || (tpl && tpl.emoji) || '🎮').slice(0, 4);
  const badge = rec.mode === '3d' ? '3D · Three.js' : '2D · HTML5';
  const genre = String(rec.genre || (tpl && tpl.genre) || 'Játék').slice(0, 34);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="${escHtml(title)}">
<defs>
<linearGradient id="bg-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a1}"/><stop offset="1" stop-color="${a2}"/></linearGradient>
<linearGradient id="g-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${a2}"/></linearGradient>
<linearGradient id="sh-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#040814" stop-opacity="0"/><stop offset="1" stop-color="#040814" stop-opacity=".92"/></linearGradient>
<radialGradient id="gl-${uid}" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="640" height="360" fill="url(#bg-${uid})"/>
<circle cx="540" cy="60" r="190" fill="url(#gl-${uid})"/>
${stars.join('')}
${motifSvg(motif, uid)}
<rect x="0" y="170" width="640" height="190" fill="url(#sh-${uid})"/>
<g transform="translate(26 250)"><rect width="62" height="62" rx="16" fill="#ffffff" fill-opacity=".14" stroke="#ffffff" stroke-opacity=".3"/><text x="31" y="45" font-size="36" text-anchor="middle" font-family="Segoe UI Emoji,Apple Color Emoji,Noto Color Emoji,sans-serif">${emoji}</text></g>
<text x="104" y="278" font-size="34" font-weight="800" fill="#ffffff" font-family="Segoe UI,system-ui,Arial,sans-serif">${escHtml(title)}</text>
<text x="105" y="304" font-size="15" fill="#dfe9ff" opacity=".85" font-family="Segoe UI,system-ui,Arial,sans-serif">${escHtml(genre)}</text>
<g transform="translate(548 22)"><rect width="70" height="26" rx="13" fill="#040814" fill-opacity=".6" stroke="#ffffff" stroke-opacity=".25"/><text x="35" y="18" font-size="12" font-weight="700" fill="#eaf6ff" text-anchor="middle" font-family="Segoe UI,system-ui,Arial,sans-serif">${badge}</text></g>
</svg>`;
}
function writeCover(rec) {
  try {
    const svg = coverSvg(rec);
    fs.writeFileSync(coverFileOf(rec.id), svg, 'utf8');
    return svg;
  } catch (_) { return coverSvg(rec); }
}

/* ------------------------------ rekordok ------------------------------ */
function normalizeRecord(r) {
  const o = {
    id: String(r.id || ''),
    title: String(r.title || 'Névtelen játék'),
    description: String(r.description || ''),
    prompt: String(r.prompt || ''),
    genre: String(r.genre || 'Játék'),
    mode: r.mode === '3d' ? '3d' : '2d',
    template: String(r.template || ''),
    emoji: String(r.emoji || '🎮'),
    accent: String(r.accent || '#0b1d4d'),
    accent2: String(r.accent2 || '#7ff0ff'),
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
    plays: Number(r.plays) || 0,
    lastPlayedAt: Number(r.lastPlayedAt) || 0
  };
  return o;
}
/* A rekord kiegészítése a felületnek (borító, mappa, „változott-e a közzétett óta”). */
function decorate(r) {
  const rec = normalizeRecord(r);
  const dir = path.join(root(), rec.id);
  const exists = fs.existsSync(path.join(dir, 'index.html'));
  const dirty = !!(rec.published && rec.sha && rec.publishedSha && rec.sha !== rec.publishedSha);
  let svg = '';
  try { svg = coverSvg(rec); } catch (_) { svg = ''; }
  return { ...rec, dir, exists, dirty, url: rec.published ? (rec.url || '') : '', cover: svg, coverUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) };
}
function listGames() {
  return readIndex().games.map(decorate).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function getGame(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const rec = readIndex().games.find((g) => g.id === key);
  return rec ? decorate(rec) : null;
}
/* Játék keresése azonosító, cím, oldal-azonosító vagy URL alapján (az AI eszközeihez). */
function findGame(ref) {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const direct = getGame(raw);
  if (direct) return direct;
  const list = listGames();
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const clean = raw.toLowerCase().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/?pages\//i, '').replace(/\/+$/, '');
  let hit = list.find((g) => g.id.toLowerCase() === clean || (g.pageId && g.pageId.toLowerCase() === clean));
  if (hit) return hit;
  hit = list.find((g) => norm(g.title) === norm(raw));
  if (hit) return hit;
  hit = list.find((g) => norm(g.title).includes(norm(raw)) || norm(raw).includes(norm(g.title)));
  if (hit) return hit;
  hit = list.find((g) => path.resolve(g.dir) === path.resolve(raw) || raw.replace(/\\/g, '/').endsWith('/' + g.id));
  return hit || null;
}
function saveRecord(rec) {
  const idx = readIndex();
  const i = idx.games.findIndex((g) => g.id === rec.id);
  const clean = normalizeRecord(rec);
  if (i >= 0) idx.games[i] = clean; else idx.games.push(clean);
  writeIndex(idx);
  return getGame(rec.id);
}

/* ------------------------------ létrehozás, szerkesztés ------------------------------ */
function checkHtml(html) {
  const s = String(html || '');
  if (!s.trim()) throw new Error('A játék HTML-je üres.');
  if (Buffer.byteLength(s, 'utf8') > MAX_HTML_BYTES) throw new Error(`A játék HTML-je túl nagy (${(Buffer.byteLength(s, 'utf8') / 1048576).toFixed(1)} MB, a határ ${(MAX_HTML_BYTES / 1048576).toFixed(0)} MB).`);
  return s;
}
/*
 * createGame({ title, description, prompt, template, html, mode, genre, emoji, accent, accent2, source })
 *   - html megadva: azt használja (AI vagy kézi HTML)
 *   - template megadva: a sablonból (a címre szabva)
 *   - egyik sem: a prompt témája alapján választ sablont (mindig működő játék lesz belőle)
 */
function createGame(opts = {}) {
  const t = String(opts.title || '').trim().slice(0, 80) || 'Névtelen játék';
  const d = String(opts.description || '').trim().slice(0, 400);
  const prompt = String(opts.prompt || '').trim().slice(0, 2000);
  let tpl = templateById(opts.template);
  const hasHtml = typeof opts.html === 'string' && opts.html.trim().length > 0;
  let html; let source = String(opts.source || '');
  if (hasHtml) {
    html = checkHtml(opts.html);
    if (!tpl) { const guess = guessTemplateFromHtml(html); tpl = templateById(guess); }
    if (!source) source = 'ai';
  } else {
    if (!tpl) tpl = templateById(chooseTemplate(`${prompt} ${d} ${t}`)) || templateById('urlovok');
    html = templateHtml(tpl.id, t);
    if (!source) source = 'template';
  }
  const id = newId(t);
  const dir = path.join(root(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
  const mode = opts.mode === '3d' || opts.mode === '2d' ? opts.mode : (usesThree(html) ? '3d' : (tpl ? tpl.mode : '2d'));
  if (mode === '3d' || usesThree(html)) ensureThree(dir); else removeThree(dir);
  const now = nowMs();
  const rec = normalizeRecord({
    id, title: t, description: d, prompt, genre: String(opts.genre || (tpl && tpl.genre) || 'Játék').slice(0, 60), mode,
    template: tpl ? tpl.id : '', emoji: String(opts.emoji || (tpl && tpl.emoji) || (mode === '3d' ? '🧊' : '🎮')).slice(0, 4),
    accent: opts.accent || (tpl && tpl.accent) || '#0b1d4d', accent2: opts.accent2 || (tpl && tpl.accent2) || '#7ff0ff',
    source, createdAt: now, updatedAt: now, published: false, version: 0, url: '', sha: sha256(html).slice(0, 24)
  });
  writeCover(rec);
  const out = saveRecord(rec);
  emitChanged();
  return out;
}
/* AI HTML-jéből a sablon kitalálása (a borító motívumához és a későbbi újraépítéshez). */
function guessTemplateFromHtml(html) {
  const s = String(html || '').toLowerCase();
  if (usesThree(html)) return /akadály|obstacle|lane|sáv|sav/.test(s) ? '3d-akadaly' : '3d-gyujto';
  if (/snake|kígyó|kigyo/.test(s)) return 'kigyo';
  if (/platform|jump|ugr/.test(s)) return 'platformer';
  if (/runner|fut|endless/.test(s)) return 'futkos';
  if (/shoot|bullet|löv|space|enemy/.test(s)) return 'urlovok';
  return '';
}

function updateGame(ref, opts = {}) {
  const rec = findGame(ref);
  if (!rec) throw new Error('Nincs ilyen játék: ' + ref);
  const dir = rec.dir;
  let changedHtml = false;
  if (typeof opts.html === 'string' && opts.html.trim()) {
    const html = checkHtml(opts.html);
    fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
    rec.sha = sha256(html).slice(0, 24);
    if (usesThree(html)) { ensureThree(dir); rec.mode = '3d'; } else if (rec.mode === '3d' && !usesThree(html)) { removeThree(dir); rec.mode = '2d'; }
    changedHtml = true;
    rec.source = 'ai';
  }
  if (opts.title != null && String(opts.title).trim()) rec.title = String(opts.title).trim().slice(0, 80);
  if (opts.description != null) rec.description = String(opts.description).trim().slice(0, 400);
  if (opts.prompt != null) rec.prompt = String(opts.prompt).trim().slice(0, 2000);
  if (opts.genre != null && String(opts.genre).trim()) rec.genre = String(opts.genre).trim().slice(0, 60);
  if (opts.emoji != null && String(opts.emoji).trim()) rec.emoji = String(opts.emoji).trim().slice(0, 4);
  if (opts.accent != null && /^#[0-9a-f]{3,8}$/i.test(String(opts.accent))) rec.accent = String(opts.accent);
  if (opts.accent2 != null && /^#[0-9a-f]{3,8}$/i.test(String(opts.accent2))) rec.accent2 = String(opts.accent2);
  rec.updatedAt = nowMs();
  writeCover(rec);
  const out = saveRecord(rec);
  emitChanged();
  return { ...out, changedHtml };
}

/*
 * rebuildGame(ref, { html }) – a játék újraépítése:
 *   - html megadva: az AI által újraírt HTML kerül a helyére
 *   - különben: ha van sablonja, a sablon újra a címre szabva (tiszta újraépítés)
 *   - a three.min.js és a borító újra készül; ha a játék közzé volt téve, automatikusan újraközzük
 */
async function rebuildGame(ref, opts = {}) {
  const rec = findGame(ref);
  if (!rec) throw new Error('Nincs ilyen játék: ' + ref);
  const dir = rec.dir;
  const html = (typeof opts.html === 'string' && opts.html.trim())
    ? checkHtml(opts.html)
    : (rec.template ? templateHtml(rec.template, rec.title) : fs.readFileSync(path.join(dir, 'index.html'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
  if (usesThree(html)) { ensureThree(dir); rec.mode = '3d'; } else { removeThree(dir); rec.mode = '2d'; }
  rec.sha = sha256(html).slice(0, 24);
  rec.updatedAt = nowMs();
  if (typeof opts.html === 'string' && opts.html.trim()) rec.source = 'ai';
  writeCover(rec);
  saveRecord(rec);
  let out = getGame(rec.id);
  let republished = false;
  if (out.published && out.pageId) {
    try { out = await publishGame(out.id); republished = true; } catch (err) { out = { ...getGame(out.id), republishError: (err && err.message) || String(err) }; }
  }
  emitChanged();
  return { ...out, rebuilt: true, republished };
}

/* ------------------------------ előnézet ------------------------------ */
async function previewGame(ref) {
  const rec = findGame(ref);
  if (!rec) return { ok: false, error: 'Nincs ilyen játék.' };
  const file = path.join(rec.dir, 'index.html');
  if (!fs.existsSync(file)) return { ok: false, error: 'A játék mappájában nincs index.html.' };
  const res = await preview.previewFile(file);
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Az előnézet nem indult el.' };
  return { ...res, gameId: rec.id, title: rec.title, url: res.url };
}

/* ------------------------------ közzététel (WebPages alá) ------------------------------ */
function gameExtra(rec) {
  return { kind: 'game', genre: rec.genre || 'Játék', mode: rec.mode === '3d' ? '3d' : '2d', emoji: rec.emoji || '🎮', accent: rec.accent || '#0b1d4d', accent2: rec.accent2 || '#7ff0ff', gameId: rec.id };
}
/* A játék HTML-jének és a three.min.js-nek a beírása a WebPages oldal mappájába. */
function writeToPageDir(pageDir, rec) {
  const html = fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8');
  fs.writeFileSync(path.join(pageDir, 'index.html'), html, 'utf8');
  if (usesThree(html) || rec.mode === '3d') ensureThree(pageDir); else removeThree(pageDir);
}
async function publishGame(ref) {
  const rec = findGame(ref);
  if (!rec) throw new Error('Nincs ilyen játék: ' + ref);
  if (!rec.exists) throw new Error('A játék mappájában nincs index.html – előbb hozd létre a játékot.');
  if (rec.mode === '3d' || usesThree(fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8'))) ensureThree(rec.dir);
  const desc = rec.description || `${rec.genre} – TreeAI Játékok`;
  let pageId = rec.pageId || '';
  let prec = pageId ? pages.getPage(pageId) : null;
  if (prec && prec.exists) {
    writeToPageDir(prec.dir, rec);
    pages.updatePageMeta(prec.id, { title: rec.title, description: desc });
    pageId = prec.id;
  } else {
    const created = pages.createPage({ title: rec.title, description: desc, html: fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8') });
    pageId = created.id;
    if (rec.mode === '3d' || usesThree(fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8'))) ensureThree(created.dir);
  }
  const extra = gameExtra(rec);
  const pub = await pages.publishPage(pageId, extra);
  const now = nowMs();
  const idx = readIndex();
  const target = idx.games.find((g) => g.id === rec.id);
  if (target) {
    Object.assign(target, { published: true, publishedAt: rec.publishedAt || now, version: Number(pub.version) || 1, url: pages.publicUrl(pageId), pageId, size: Number(pub.size) || 0, chunks: Number(pub.chunks) || 0, publishedSha: rec.sha, sha: rec.sha, updatedAt: now });
    writeIndex(idx);
  }
  emitChanged();
  const out = getGame(rec.id);
  return { ...out, url: pages.publicUrl(pageId) };
}
async function unpublishGame(ref) {
  const rec = findGame(ref);
  if (!rec) throw new Error('Nincs ilyen játék: ' + ref);
  if (rec.pageId) { try { await pages.unpublishPage(rec.pageId); } catch (_) { /* a helyi állapot akkor is frissül */ } }
  const idx = readIndex();
  const target = idx.games.find((g) => g.id === rec.id);
  if (target) { target.published = false; target.url = ''; target.updatedAt = nowMs(); writeIndex(idx); }
  emitChanged();
  return { ...getGame(rec.id), published: false, url: '' };
}
/* A játék teljes törlése: a közzétett WebPages oldal (távoli is) és a helyi mappa. */
async function deleteGame(ref, { remote = true } = {}) {
  const rec = findGame(ref);
  if (!rec) throw new Error('Nincs ilyen játék: ' + ref);
  let remoteOk = false; let remoteError = '';
  if (rec.pageId) {
    try {
      const r = await pages.deletePage(rec.pageId, { remote });
      remoteOk = !!(r && r.remoteOk);
      remoteError = (r && r.remoteError) || '';
    } catch (err) { remoteError = (err && err.message) || String(err); }
  }
  const idx = readIndex();
  idx.games = idx.games.filter((g) => g.id !== rec.id);
  writeIndex(idx);
  try { fs.rmSync(rec.dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  emitChanged();
  return { ok: true, id: rec.id, removed: true, pageId: rec.pageId || '', remoteOk, remoteError };
}
function playGame(ref) {
  const rec = findGame(ref);
  if (!rec) return null;
  const idx = readIndex();
  const target = idx.games.find((g) => g.id === rec.id);
  if (target) { target.plays = (Number(target.plays) || 0) + 1; target.lastPlayedAt = nowMs(); writeIndex(idx); }
  return getGame(rec.id);
}

function getState() {
  return {
    ok: true,
    root: S.dataDir ? root() : '',
    siteBase: SITE_BASE,
    templates: templates(),
    games: listGames()
  };
}

/* --------------- 0.5.1 szinkron: a játékok nyilvántartása (a munkamappa nélkül) ---------------
 * Csak a metaadatok utaznak (cím, leírás, állapot, közzétett URL, verzió); a játékmappa
 * fájljai (HTML, scriptek, borító) nem. A közzétett játék a tárhelyről bármelyik eszközön
 * játszható, a helyi mappa nélküli rekord „nincs helyben” jelöléssel jelenik meg. */
const SYNC_FIELDS = ['id', 'title', 'description', 'prompt', 'genre', 'mode', 'template', 'emoji', 'accent', 'accent2', 'source', 'createdAt', 'published', 'publishedAt', 'version', 'url', 'pageId', 'size', 'chunks', 'sha', 'publishedSha'];
function syncList() {
  return readIndex().games.map((g) => {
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
  const i = idx.games.findIndex((g) => g.id === id);
  const incoming = {};
  for (const k of SYNC_FIELDS) if (rec[k] !== undefined) incoming[k] = rec[k];
  const merged = normalizeRecord({ ...(i >= 0 ? idx.games[i] : {}), ...incoming, id });
  if (Number(rec.updatedAt) > 0) merged.updatedAt = Math.max(Number(merged.updatedAt) || 0, Number(rec.updatedAt));
  if (i >= 0) idx.games[i] = merged; else idx.games.push(merged);
  writeIndex(idx);
  emitChanged();
  return true;
}
function syncDel(id) {
  const idx = readIndex();
  const i = idx.games.findIndex((g) => g.id === String(id));
  if (i < 0) return false;
  idx.games.splice(i, 1);
  writeIndex(idx);
  emitChanged();
  return true;
}
module.exports = {
  init, root, templates, templateById, templateHtml, chooseTemplate, usesThree,
  createGame, updateGame, rebuildGame, listGames, getGame, findGame, removeGame: deleteGame,
  previewGame, publishGame, unpublishGame, deleteGame, playGame, getState,
  coverSvg, gameDir, indexHtmlOf, ensureThree, syncList, syncPut, syncDel, _build: { slugify, newId, coverSvg, motifSvg, guessTemplateFromHtml, writeToPageDir, normalizeRecord }
};
