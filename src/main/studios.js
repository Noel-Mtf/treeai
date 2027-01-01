'use strict';
/*
 * TreeAI 0.4.2 – TreeDocs (.treedocs) és TreeSlides (.treeslides) stúdió
 *
 * Saját, szerkeszthető formátum: ZIP + JSON + beágyazott képek (assets/).
 *   - TreeDocs:  <dataDir>/studios/docs/<id>/<id>.treedocs   (document.json + assets/*)
 *   - TreeSlides:<dataDir>/studios/slides/<id>/<id>.treeslides (presentation.json + assets/*)
 *   - Nyilvántartás: <dataDir>/studios/index.json (közzététel, törlés-jelölők)
 *   - Sablonok: <dataDir>/studios/templates.json (+ beépített sablonok a kódban)
 *
 * A dokumentum törzse HTML (a felület WYSIWYG-ben szerkeszti), a képek a HTML-ben
 * data URI-ként vannak; mentéskor a data URI-k `asset:<név>` hivatkozássá alakulnak,
 * a kép binárisan az assets/ mappába kerül. Betöltéskor visszaalakítjuk data URI-vá,
 * így a felület és a nyomtatás egyaránt önálló HTML-lel dolgozik.
 *
 * A modul nem függ az Electrontól (a PDF/PPTX/DOCX export külön modulban van).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const pages = require('./pages');

const KINDS = { docs: 'docs', slides: 'slides' };
const EXT = { docs: '.treedocs', slides: '.treeslides' };
const MAX_JSON_BYTES = 6 * 1024 * 1024;      // a document.json / presentation.json legfeljebb ekkora
const MAX_ASSET_BYTES = 12 * 1024 * 1024;    // egyetlen beágyazott kép legfeljebb ekkora
const MAX_SLIDES = 120;
const S = { dataDir: '', emit: () => {}, relayOptions: {} };

function init(opts = {}) {
  S.dataDir = opts.dataDir || S.dataDir || '';
  S.emit = typeof opts.emit === 'function' ? opts.emit : () => {};
  S.relayOptions = opts.relayOptions || {};
}
function root() {
  if (!S.dataDir) throw new Error('A TreeDocs/TreeSlides tár nincs beállítva (nincs adatkönyvtár).');
  return path.join(S.dataDir, 'studios');
}
function kindDir(kind) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  return path.join(root(), k);
}
function nowMs() { return Date.now(); }
function emitChanged(kind) { try { S.emit('studios:changed', { kind: kind || '' }); } catch (_) { /* ignore */ } }
function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function slugify(text) {
  const s = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/g, '');
  return s || 'dokumentum';
}
function newId(kind, title) {
  const pre = kind === 'slides' ? 'deck' : 'doc';
  for (let i = 0; i < 40; i++) {
    const id = `${pre}-${slugify(title)}-${crypto.randomBytes(2).toString('hex')}`;
    if (!fs.existsSync(path.join(kindDir(kind), id))) return id;
  }
  return `${pre}-${slugify(title)}-${crypto.randomBytes(4).toString('hex')}`;
}
function safeId(id) { return /^[a-z0-9][a-z0-9-]{1,80}$/i.test(String(id || '')) ? String(id) : ''; }
function fileFor(kind, id) { return path.join(kindDir(kind), id, `${id}${EXT[kind === 'slides' ? 'slides' : 'docs']}`); }

/* ------------------------------ index.json ------------------------------ */
function indexFile() { return path.join(root(), 'index.json'); }
function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
    return { docs: (j && j.docs) || {}, slides: (j && j.slides) || {}, tombstones: (j && j.tombstones) || {} };
  } catch (_) { return { docs: {}, slides: {}, tombstones: {} }; }
}
function writeIndex(idx) {
  fs.mkdirSync(root(), { recursive: true });
  const tmp = indexFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(idx, null, 1), 'utf8');
  fs.renameSync(tmp, indexFile());
}
function bucket(idx, kind) { return kind === 'slides' ? idx.slides : idx.docs; }

/* ------------------------------ kép-beágyazás ------------------------------ */
const DATA_URI_RE = /data:((?:image|video)\/(png|jpeg|jpg|gif|webp|svg\+xml|bmp|x-icon|avif|mp4|webm|ogg|quicktime));base64,([A-Za-z0-9+/=\s]+)/g;
function extForMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('svg')) return 'svg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('bmp')) return 'bmp';
  if (m.includes('icon')) return 'ico';
  if (m.includes('avif')) return 'avif';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('quicktime')) return 'mov';
  return 'png';
}
function mimeForExt(name) {
  const e = path.extname(String(name || '')).toLowerCase();
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  if (e === '.svg') return 'image/svg+xml';
  if (e === '.webp') return 'image/webp';
  if (e === '.gif') return 'image/gif';
  if (e === '.bmp') return 'image/bmp';
  if (e === '.ico') return 'image/x-icon';
  if (e === '.avif') return 'image/avif';
  if (e === '.mp4') return 'video/mp4';
  if (e === '.webm') return 'video/webm';
  if (e === '.ogg') return 'video/ogg';
  if (e === '.mov') return 'video/quicktime';
  return 'image/png';
}
/* data URI-k kiemelése a JSON szövegéből: assets név → Buffer, a szövegben asset:<név>. */
function packDataUris(text) {
  const assets = {};
  const out = String(text || '').replace(DATA_URI_RE, (m, mime, _sub, b64) => {
    const buf = Buffer.from(String(b64).replace(/\s+/g, ''), 'base64');
    if (!buf.length) return m;
    if (buf.length > MAX_ASSET_BYTES) throw new Error(`Egy beágyazott kép túl nagy (${Math.round(buf.length / 1024)} kB); a legfeljebb ${Math.round(MAX_ASSET_BYTES / 1024)} kB engedélyezett.`);
    const name = `img-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12)}.${extForMime(mime)}`;
    if (!assets[name]) assets[name] = buf;
    return `asset:${name}`;
  });
  return { text: out, assets };
}
function assetMeta(assets) {
  const meta = {};
  for (const [name, buf] of Object.entries(assets || {})) meta[name] = { mime: mimeForExt(name), size: buf.length };
  return meta;
}
/* asset:<név> visszaalakítása data URI-vá (a felületnek és a nyomtatásnak). */
function unpackDataUris(text, assets) {
  return String(text || '').replace(/asset:([A-Za-z0-9._-]+)/g, (m, name) => {
    const buf = assets && assets[name];
    if (!buf) return m;
    return `data:${mimeForExt(name)};base64,${buf.toString('base64')}`;
  });
}
function assetToDataUri(name, buf) { return `data:${mimeForExt(name)};base64,${Buffer.from(buf).toString('base64')}`; }

/* ------------------------------ ZIP olvasás/írás ------------------------------ */
function jsonName(kind) { return kind === 'slides' ? 'presentation.json' : 'document.json'; }
function readZip(buf) {
  const zip = new AdmZip(buf);
  const jsonEntry = zip.getEntry('presentation.json') || zip.getEntry('document.json');
  if (!jsonEntry) throw new Error('A fájl nem érvényes TreeDocs/TreeSlides csomag (hiányzik a document.json / presentation.json).');
  const jsonText = jsonEntry.getData().toString('utf8');
  const assets = {};
  for (const e of zip.getEntries()) {
    const n = e.entryName || '';
    if (n.startsWith('assets/') && !e.isDirectory) {
      const name = n.slice(7);
      if (/^[A-Za-z0-9._-]+$/.test(name)) assets[name] = e.getData();
    }
  }
  return { jsonText, assets };
}
function writeZip(kind, jsonText, assets) {
  const zip = new AdmZip();
  zip.addFile(jsonName(kind), Buffer.from(jsonText, 'utf8'));
  for (const [name, buf] of Object.entries(assets || {})) zip.addFile(`assets/${name}`, Buffer.from(buf));
  return zip.toBuffer();
}

/* ------------------------------ dokumentum-modellek ------------------------------ */
function normalizePageSetup(ps) {
  const p = ps && typeof ps === 'object' ? ps : {};
  const size = ['A4', 'Letter', 'A5', 'A3'].includes(p.size) ? p.size : 'A4';
  const orientation = p.orientation === 'landscape' ? 'landscape' : 'portrait';
  let margin = Number(p.margin);
  if (!Number.isFinite(margin)) margin = 18;
  margin = Math.max(5, Math.min(45, margin));
  return { size, orientation, margin };
}
function normalizeComments(arr) {
  const list = Array.isArray(arr) ? arr.slice(0, 200) : [];
  return list.map((c, i) => ({
    id: String((c && c.id) || `c${i + 1}-${crypto.randomBytes(2).toString('hex')}`).slice(0, 60),
    quote: String((c && c.quote) || '').slice(0, 300),
    text: String((c && c.text) || '').slice(0, 2000),
    author: String((c && c.author) || '').slice(0, 80),
    at: Number(c && c.at) || nowMs(),
    resolved: !!(c && c.resolved)
  })).filter((c) => c.text || c.quote);
}
function normalizeDoc(raw, id, title) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    format: 'treedocs', version: 1, id,
    title: String(r.title != null ? r.title : (title || 'Névtelen dokumentum')).slice(0, 200),
    header: String(r.header || '').slice(0, 200),
    footer: String(r.footer || '').slice(0, 200),
    theme: { accent: (r.theme && r.theme.accent) || '#2f6b4f', font: (r.theme && r.theme.font) || 'system' },
    pageSetup: normalizePageSetup(r.pageSetup),
    watermark: String(r.watermark || '').slice(0, 80),
    comments: normalizeComments(r.comments),
    // 0.6.1: lábjegyzetek, könyvjelzők, helyesírás/elválasztás és változások követése beállításai
    footnotes: normalizeFootnotes(r.footnotes),
    bookmarks: normalizeBookmarks(r.bookmarks),
    spellLang: r.spellLang === 'en' ? 'en' : 'hu',
    spellCheck: r.spellCheck === true,
    hyphenate: r.hyphenate !== false,
    trackChanges: r.trackChanges === true,
    html: typeof r.html === 'string' ? r.html : '<p></p>',
    assets: r.assets && typeof r.assets === 'object' ? r.assets : {},
    createdAt: Number(r.createdAt) || nowMs(), updatedAt: Number(r.updatedAt) || nowMs()
  };
}
function normalizeFootnotes(arr) {
  const list = Array.isArray(arr) ? arr.slice(0, 300) : [];
  return list.map((f, i) => ({ id: String((f && f.id) || (i + 1)).slice(0, 20), text: String((f && f.text) || '').slice(0, 2000) })).filter((f) => f.text || f.id);
}
function normalizeBookmarks(arr) {
  const list = Array.isArray(arr) ? arr.slice(0, 300) : [];
  return list.map((b, i) => ({ id: String((b && b.id) || `bm-${i + 1}`).slice(0, 60), name: String((b && b.name) || `Könyvjelző ${i + 1}`).slice(0, 120) }));
}
function normalizeSlide(s, i) {
  const r = s && typeof s === 'object' ? s : {};
  const strArr = (a) => (Array.isArray(a) ? a.map((x) => String(x == null ? '' : x)) : []);
  const col = (c) => ({ title: String((c && c.title) || ''), bullets: strArr(c && c.bullets), text: String((c && c.text) || '') });
  const rows = Array.isArray(r.table && r.table.rows) ? r.table.rows.map((row) => (Array.isArray(row) ? row.map((x) => String(x == null ? '' : x)) : [])) : [];
  const chart = r.chart && typeof r.chart === 'object' ? r.chart : {};
  const LAYOUTS = ['title', 'section', 'bullets', 'image', 'two-col', 'quote', 'code', 'table', 'chart', 'blank'];
  const layout = LAYOUTS.includes(r.layout) ? r.layout : 'bullets';
  return {
    id: String(r.id || `s${i + 1}-${crypto.randomBytes(2).toString('hex')}`),
    layout,
    title: String(r.title || '').slice(0, 300),
    subtitle: String(r.subtitle || '').slice(0, 400),
    bullets: strArr(r.bullets).map((x) => x.slice(0, 600)),
    image: { src: String((r.image && r.image.src) || ''), caption: String((r.image && r.image.caption) || '') },
    left: col(r.left), right: col(r.right),
    quote: { text: String((r.quote && r.quote.text) || ''), by: String((r.quote && r.quote.by) || '') },
    code: { lang: String((r.code && r.code.lang) || ''), text: String((r.code && r.code.text) || '') },
    table: { rows },
    chart: {
      type: ['bar', 'line', 'pie'].includes(chart.type) ? chart.type : 'bar',
      title: String(chart.title || ''),
      labels: strArr(chart.labels),
      values: (Array.isArray(chart.values) ? chart.values : []).map((v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; })
    },
    transition: ['none', 'fade', 'slide', 'zoom', 'flip', 'push'].includes(r.transition) ? r.transition : 'none',
    anim: ['none', 'fade', 'up', 'left', 'zoom'].includes(r.anim) ? r.anim : 'none',
    bg: /^#[0-9a-fA-F]{3,8}$/.test(String(r.bg || '')) ? String(r.bg) : '',
    video: {
      src: String((r.video && r.video.src) || ''),
      poster: String((r.video && r.video.poster) || ''),
      caption: String((r.video && r.video.caption) || '').slice(0, 300),
      autoplay: !(r.video && r.video.autoplay === false),
      loop: !!(r.video && r.video.loop),
      muted: !(r.video && r.video.muted === false)
    },
    elements: (Array.isArray(r.elements) ? r.elements : []).slice(0, 80).map((e, j) => {
      const x = e && typeof e === 'object' ? e : {};
      const num = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };
      const hex = (v, dflt) => (/^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : dflt);
      return {
        id: String(x.id || `e${j + 1}-${crypto.randomBytes(2).toString('hex')}`),
        type: ['text', 'image', 'video', 'shape'].includes(x.type) ? x.type : 'text',
        x: num(x.x, -200, 1480, 120), y: num(x.y, -200, 920, 120), w: num(x.w, 24, 1280, 360), h: num(x.h, 24, 720, 120),
        text: String(x.text || '').slice(0, 2000), src: String(x.src || ''),
        shape: ['rect', 'round', 'ellipse', 'arrow', 'line', 'star'].includes(x.shape) ? x.shape : 'rect',
        color: hex(x.color, '#2f6b4f'), fill: hex(x.fill, '#e8f2ec'),
        fontSize: num(x.fontSize, 8, 240, 34), bold: !!x.bold,
        align: ['left', 'center', 'right'].includes(x.align) ? x.align : 'left'
      };
    }),
    notes: String(r.notes || '').slice(0, 4000)
  };
}
const THEMES = [
  { id: 'forest', name: 'Erdő', bg: '#0f1f18', fg: '#f2f7f3', accent: '#57c98a', accent2: '#f2c14e', font: 'Inter, Segoe UI, sans-serif', titleFont: 'Georgia, serif' },
  { id: 'paper', name: 'Papír', bg: '#fbf8f1', fg: '#22201c', accent: '#b4532a', accent2: '#2f6b4f', font: 'Georgia, serif', titleFont: 'Georgia, serif' },
  { id: 'midnight', name: 'Éjfél', bg: '#101828', fg: '#eaf0ff', accent: '#6aa9ff', accent2: '#ffb86b', font: 'Segoe UI, sans-serif', titleFont: 'Segoe UI, sans-serif' },
  { id: 'sunrise', name: 'Napkelte', bg: '#fff4e6', fg: '#2b1c12', accent: '#e8590c', accent2: '#1971c2', font: 'Verdana, sans-serif', titleFont: 'Verdana, sans-serif' },
  { id: 'ocean', name: 'Óceán', bg: '#0b2b3c', fg: '#e8f6ff', accent: '#39c0ed', accent2: '#ffd166', font: 'Tahoma, sans-serif', titleFont: 'Tahoma, sans-serif' },
  { id: 'mono', name: 'Monokróm', bg: '#f5f5f5', fg: '#1a1a1a', accent: '#333333', accent2: '#777777', font: 'Arial, sans-serif', titleFont: 'Arial, sans-serif' }
];
function themeOf(id) { return THEMES.find((t) => t.id === id) || THEMES[0]; }
function normalizeDeck(raw, id, title) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const th = r.theme && typeof r.theme === 'object' ? r.theme : {};
  const base = themeOf(th.id);
  const theme = {
    id: THEMES.some((t) => t.id === th.id) ? th.id : base.id,
    name: String(th.name || base.name), bg: String(th.bg || base.bg), fg: String(th.fg || base.fg),
    accent: String(th.accent || base.accent), accent2: String(th.accent2 || base.accent2),
    font: String(th.font || base.font), titleFont: String(th.titleFont || base.titleFont)
  };
  let slides = Array.isArray(r.slides) ? r.slides.map(normalizeSlide) : [];
  if (!slides.length) slides = [blankSlide('title')];
  if (slides.length > MAX_SLIDES) slides = slides.slice(0, MAX_SLIDES);
  return {
    format: 'treeslides', version: 1, id,
    title: String(r.title != null ? r.title : (title || 'Névtelen diasor')).slice(0, 200),
    theme, size: { w: 1280, h: 720 }, showNumbers: r.showNumbers !== false, slides, comments: normalizeComments(r.comments),
    assets: r.assets && typeof r.assets === 'object' ? r.assets : {},
    createdAt: Number(r.createdAt) || nowMs(), updatedAt: Number(r.updatedAt) || nowMs()
  };
}
function blankSlide(layout = 'bullets') {
  return normalizeSlide({ layout, title: '', bullets: layout === 'bullets' ? [''] : [] }, 0);
}

/* ------------------------------ kezdő tartalmak ------------------------------ */
function starterDocHtml(title) {
  return `<h1>${escHtml(title || 'Névtelen dokumentum')}</h1><p>Kezdj el írni, vagy kérd meg a TreeBit/TreeByte-ot, hogy írjon, folytasson, fogalmazzon át, fordítson, vagy készítsen táblázatot.</p>`;
}
function starterDeck(title) {
  return [
    normalizeSlide({ layout: 'title', title: title || 'Névtelen diasor', subtitle: 'Készült a TreeAI TreeSlides stúdiójában' }, 0),
    normalizeSlide({ layout: 'bullets', title: 'Miről lesz szó?', bullets: ['Első gondolat', 'Második gondolat', 'Harmadik gondolat'] }, 1)
  ];
}

/* ------------------------------ CRUD ------------------------------ */
function list(kind) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const idx = readIndex(); const meta = bucket(idx, k);
  const dir = kindDir(k);
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (_) { names = []; }
  const out = [];
  for (const id of names) {
    const f = fileFor(k, id);
    if (!fs.existsSync(f)) continue;
    let json = null; let stat = null;
    try { stat = fs.statSync(f); const z = readZip(fs.readFileSync(f)); json = JSON.parse(z.jsonText); } catch (_) { json = null; }
    const m = meta[id] || {};
    const rec = {
      id, kind: k, file: f, size: stat ? stat.size : 0,
      title: String((json && json.title) || id),
      createdAt: Number(json && json.createdAt) || (stat ? stat.mtimeMs : 0),
      updatedAt: Number(json && json.updatedAt) || (stat ? stat.mtimeMs : 0),
      published: !!m.published, url: m.published ? (m.url || '') : '', pageId: m.pageId || '', publishedAt: Number(m.publishedAt) || 0,
      version: Number(m.version) || 0
    };
    if (k === 'slides') {
      const slides = Array.isArray(json && json.slides) ? json.slides : [];
      rec.slideCount = slides.length;
      rec.themeId = (json && json.theme && json.theme.id) || 'forest';
      rec.firstTitle = slides[0] ? String(slides[0].title || '') : '';
    } else {
      rec.excerpt = String((json && json.html) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
      rec.words = String((json && json.html) || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    }
    out.push(rec);
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}
function get(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id);
  if (!sid) return null;
  const f = fileFor(k, sid);
  if (!fs.existsSync(f)) return null;
  const z = readZip(fs.readFileSync(f));
  const parsed = JSON.parse(z.jsonText);
  const idx = readIndex(); const m = bucket(idx, k)[sid] || {};
  const doc = k === 'slides' ? normalizeDeck(parsed, sid, parsed.title) : normalizeDoc(parsed, sid, parsed.title);
  const meta = { published: !!m.published, url: m.published ? (m.url || '') : '', pageId: m.pageId || '', publishedAt: Number(m.publishedAt) || 0, version: Number(m.version) || 0, size: fs.statSync(f).size };
  if (k === 'slides') {
    // a képek visszaalakítása data URI-vá
    const unpacked = unpackDataUris(JSON.stringify(doc), z.assets);
    return { kind: k, id: sid, meta, doc: JSON.parse(unpacked), assets: Object.keys(z.assets) };
  }
  doc.html = unpackDataUris(doc.html, z.assets);
  return { kind: k, id: sid, meta, doc, assets: Object.keys(z.assets) };
}
function create(kind, opts = {}) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const title = String(opts.title || '').trim().slice(0, 200) || (k === 'slides' ? 'Névtelen diasor' : 'Névtelen dokumentum');
  const id = newId(k, title);
  const now = nowMs();
  let doc;
  if (k === 'slides') {
    doc = normalizeDeck({ title, theme: opts.theme ? { id: opts.theme } : undefined, slides: opts.slides || starterDeck(title), createdAt: now, updatedAt: now }, id, title);
  } else {
    doc = normalizeDoc({ title, html: opts.html || starterDocHtml(title), header: opts.header || '', footer: opts.footer || '', createdAt: now, updatedAt: now }, id, title);
  }
  save(k, id, doc, { touch: false });
  return get(k, id);
}
function save(kind, id, doc, opts = {}) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id);
  if (!sid) throw new Error('Érvénytelen azonosító.');
  const now = opts.touch === false ? (Number(doc && doc.createdAt) || nowMs()) : nowMs();
  const dir = path.join(kindDir(k), sid);
  fs.mkdirSync(dir, { recursive: true });
  const prevF = fileFor(k, sid);
  let prevBytes = null;
  try { if (fs.existsSync(prevF)) prevBytes = fs.readFileSync(prevF); } catch (_) { prevBytes = null; }
  let normalized; let text;
  if (k === 'slides') {
    normalized = normalizeDeck({ ...doc, id: sid }, sid, doc && doc.title);
    normalized.updatedAt = opts.touch === false ? (Number(doc && doc.updatedAt) || now) : now;
    const packed = packDataUris(JSON.stringify(normalized));
    if (Buffer.byteLength(packed.text, 'utf8') > MAX_JSON_BYTES) throw new Error('A diasor túl nagy (a szöveg és a szerkezet legfeljebb 6 MB lehet).');
    const assets = {}; for (const [n, b] of Object.entries(packed.assets)) assets[n] = b;
    // a régi, már nem hivatkozott képek eldobása
    const jsonText = packed.text;
    normalized.assets = assetMeta(assets);
    // az assets metaadatot utólag írjuk bele (a data URI-k már asset: hivatkozások)
    const withMeta = JSON.parse(jsonText); withMeta.assets = normalized.assets;
    const finalText = JSON.stringify(withMeta);
    fs.writeFileSync(prevF, writeZip(k, finalText, assets));
  } else {
    normalized = normalizeDoc({ ...doc, id: sid }, sid, doc && doc.title);
    normalized.updatedAt = opts.touch === false ? (Number(doc && doc.updatedAt) || now) : now;
    const packed = packDataUris(JSON.stringify(normalized));
    if (Buffer.byteLength(packed.text, 'utf8') > MAX_JSON_BYTES) throw new Error('A dokumentum túl nagy (a szöveg legfeljebb 6 MB lehet).');
    const withMeta = JSON.parse(packed.text); withMeta.assets = assetMeta(packed.assets);
    fs.writeFileSync(prevF, writeZip(k, JSON.stringify(withMeta), packed.assets));
  }
  // Korábbi verzió megőrzése (ha tényleg változott a tartalom) – visszaállítható.
  try {
    if (prevBytes && prevBytes.length) {
      const cur = fs.readFileSync(prevF);
      if (!cur.equals(prevBytes)) writeSnapshot(k, sid, prevBytes);
    }
  } catch (_) { /* a verzió mentése nem akadályozhatja a mentést */ }
  const idx = readIndex();
  delete idx.tombstones[sid];
  writeIndex(idx);
  if (opts.silent !== true) emitChanged(k);
  return get(k, sid);
}
/* ------------------------------ korábbi verziók ------------------------------ */
const MAX_VERSIONS = 15;
function versionsDir(kind, id) { return path.join(kindDir(kind === 'slides' ? 'slides' : 'docs'), safeId(id), 'versions'); }
function writeSnapshot(k, id, buf) {
  const dir = versionsDir(k, id);
  fs.mkdirSync(dir, { recursive: true });
  // Ha az előző pillanatkép ugyanaz, nem írunk újat.
  try {
    const names = fs.readdirSync(dir).filter((x) => /^\d+\.zip$/.test(x)).sort();
    const last = names[names.length - 1];
    if (last) { const lb = fs.readFileSync(path.join(dir, last)); if (lb.equals(buf)) return; }
  } catch (_) { /* ignore */ }
  let ts = Date.now();
  while (fs.existsSync(path.join(dir, `${ts}.zip`))) ts += 1;
  fs.writeFileSync(path.join(dir, `${ts}.zip`), buf);
  try {
    const names = fs.readdirSync(dir).filter((x) => /^\d+\.zip$/.test(x)).sort();
    while (names.length > MAX_VERSIONS) { const old = names.shift(); try { fs.unlinkSync(path.join(dir, old)); } catch (_) { /* ignore */ } }
  } catch (_) { /* ignore */ }
}
function versions(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id); if (!sid) return [];
  const dir = versionsDir(k, sid); let names = [];
  try { names = fs.readdirSync(dir).filter((x) => /^\d+\.zip$/.test(x)); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    const f = path.join(dir, n);
    const row = { name: n, at: Number(n.replace('.zip', '')) || 0, size: 0, title: '', words: 0, slides: 0 };
    try {
      row.size = fs.statSync(f).size;
      const z = readZip(fs.readFileSync(f));
      const j = JSON.parse(z.jsonText);
      row.title = String(j.title || '');
      if (k === 'slides') row.slides = Array.isArray(j.slides) ? j.slides.length : 0;
      else row.words = String(j.html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    } catch (_) { /* sérült pillanatkép: akkor is listázzuk */ }
    out.push(row);
  }
  out.sort((a, b) => b.at - a.at);
  return out;
}
function versionDoc(kind, id, name) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id); const nm = String(name || '');
  if (!sid || !/^\d+\.zip$/.test(nm)) throw new Error('Érvénytelen verzió.');
  const vf = path.join(versionsDir(k, sid), nm);
  if (!fs.existsSync(vf)) throw new Error('A keresett verzió nem található.');
  const z = readZip(fs.readFileSync(vf));
  const parsed = JSON.parse(z.jsonText);
  const doc = k === 'slides' ? normalizeDeck(parsed, sid, parsed.title) : normalizeDoc(parsed, sid, parsed.title);
  if (k === 'slides') return JSON.parse(unpackDataUris(JSON.stringify(doc), z.assets));
  doc.html = unpackDataUris(doc.html, z.assets);
  return doc;
}
function restoreVersion(kind, id, name) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id); const nm = String(name || '');
  if (!sid || !/^\d+\.zip$/.test(nm)) throw new Error('Érvénytelen verzió.');
  const vf = path.join(versionsDir(k, sid), nm);
  if (!fs.existsSync(vf)) throw new Error('A keresett verzió nem található.');
  const cur = fileFor(k, sid);
  if (fs.existsSync(cur)) { try { writeSnapshot(k, sid, fs.readFileSync(cur)); } catch (_) { /* ignore */ } }
  fs.mkdirSync(path.dirname(cur), { recursive: true });
  fs.copyFileSync(vf, cur);
  const idx = readIndex(); delete idx.tombstones[sid]; writeIndex(idx);
  emitChanged(k);
  return get(k, sid);
}
function rename(kind, id, title) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const rec = get(k, id);
  if (!rec) return null;
  rec.doc.title = String(title || '').trim().slice(0, 200) || rec.doc.title;
  return save(k, id, rec.doc, { touch: true });
}
function duplicate(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const rec = get(k, id);
  if (!rec) return null;
  const title = `${rec.doc.title} (másolat)`.slice(0, 200);
  const nid = newId(k, title);
  const now = nowMs();
  const doc = { ...rec.doc, id: nid, title, createdAt: now, updatedAt: now };
  save(k, nid, doc, { touch: false });
  return get(k, nid);
}
/* 0.6.1: ütközési másolat – ha ugyanazt a TreeDocs dokumentumot mindkét eszközön módosították (vagy az egyik
 * törölte, a másik módosította), a helyi változat „(ütközés – másik eszköz)” néven új dokumentumként megmarad,
 * a távoli (vagy a törlés) pedig az eredetin érvényesül. A képkezelést a save() ugyanúgy végzi, mint a másolatnál. */
function saveConflictCopy(kind, id, suffix = 'ütközés – másik eszköz') {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const rec = get(k, id);
  if (!rec) return null;
  const title = `${String(rec.doc.title || (k === 'slides' ? 'Diasor' : 'Dokumentum'))} (${suffix})`.slice(0, 200);
  const nid = newId(k, title);
  const now = nowMs();
  const doc = { ...rec.doc, id: nid, title, createdAt: now, updatedAt: now };
  save(k, nid, doc, { touch: false });
  return get(k, nid);
}
function remove(kind, id, opts = {}) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id);
  if (!sid) return { ok: false, error: 'Érvénytelen azonosító.' };
  const idx = readIndex();
  const m = bucket(idx, k)[sid];
  if (opts.remote !== false && m && m.published && m.pageId) {
    try { pages.unpublishPage(m.pageId); } catch (_) { /* ignore */ }
  }
  try { fs.rmSync(path.join(kindDir(k), sid), { recursive: true, force: true }); } catch (_) { /* ignore */ }
  delete bucket(idx, k)[sid];
  if (opts.tombstone !== false) idx.tombstones[sid] = { kind: k, updatedAt: nowMs() };
  writeIndex(idx);
  emitChanged(k);
  return { ok: true, id: sid };
}
function stat(kind, id) { const f = fileFor(kind === 'slides' ? 'slides' : 'docs', safeId(id)); try { return fs.statSync(f).size; } catch (_) { return 0; } }

/* ------------------------------ import / export natív fájl ------------------------------ */
function importFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const kind = ext === '.treeslides' ? 'slides' : ext === '.treedocs' ? 'docs' : '';
  if (!kind) throw new Error('Csak .treedocs vagy .treeslides fájl importálható.');
  const buf = fs.readFileSync(filePath);
  const z = readZip(buf);
  const parsed = JSON.parse(z.jsonText);
  const title = String(parsed.title || path.basename(filePath, ext) || 'Importált');
  const id = newId(kind, title);
  const now = nowMs();
  const doc = kind === 'slides' ? normalizeDeck({ ...parsed, id, createdAt: parsed.createdAt || now, updatedAt: now }, id, title) : normalizeDoc({ ...parsed, id, createdAt: parsed.createdAt || now, updatedAt: now }, id, title);
  const assets = z.assets;
  const dir = path.join(kindDir(kind), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(fileFor(kind, id), writeZip(kind, JSON.stringify(doc), assets));
  emitChanged(kind);
  return get(kind, id);
}
function exportNative(kind, id, destPath) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const src = fileFor(k, safeId(id));
  if (!fs.existsSync(src)) throw new Error('Nincs ilyen dokumentum.');
  fs.copyFileSync(src, destPath);
  return { ok: true, path: destPath };
}

/* ------------------------------ sablonok ------------------------------ */
function builtinDocTemplates() {
  const t = (id, name, desc, html) => ({ id, kind: 'docs', name, description: desc, builtin: true, doc: { title: name, html, theme: { accent: '#2f6b4f', font: 'system' }, header: '', footer: '' } });
  return [
    t('blank', 'Üres dokumentum', 'Tiszta lap egy címsorral', '<h1>Cím</h1><p>Kezdj el írni…</p>'),
    t('meeting', 'Megbeszélés-jegyzet', 'Dátum, résztvevők, napirend, döntések, teendők', '<h1>Megbeszélés – 2026. …</h1><p><strong>Résztvevők:</strong> …</p><h2>Napirend</h2><ol><li>…</li><li>…</li></ol><h2>Megbeszélés</h2><p>…</p><h2>Döntések</h2><ul><li>…</li></ul><h2>Teendők</h2><table><tbody><tr><th>Teendő</th><th>Felelős</th><th>Határidő</th></tr><tr><td>…</td><td>…</td><td>…</td></tr></tbody></table>'),
    t('report', 'Jelentés', 'Bevezetés, elemzés, következtetés', '<h1>Jelentés</h1><h2>Bevezetés</h2><p>…</p><h2>Elemzés</h2><p>…</p><h2>Következtetés</h2><p>…</p>'),
    t('letter', 'Levél', 'Megszólítás, törzs, elköszönés', '<p>Kedves …!</p><p>…</p><p>Üdvözlettel,<br>…</p>'),
    t('article', 'Cikk', 'Címsor, bevezető, alcímek, idézet', '<h1>Cím</h1><p><em>Bevezető…</em></p><h2>Első rész</h2><p>…</p><blockquote>…</blockquote><h2>Második rész</h2><p>…</p>'),
    t('todo', 'Feladatlista', 'Teendők kipipálható listával', '<h1>Teendők</h1><ul class="doc-check"><li><input type="checkbox" contenteditable="false">&nbsp;…</li><li><input type="checkbox" contenteditable="false">&nbsp;…</li></ul><h2>Határidők</h2><table><tbody><tr><th>Feladat</th><th>Határidő</th></tr><tr><td>…</td><td>…</td></tr></tbody></table>'),
    t('cv', 'Önéletrajz (CV)', 'Személyes adatok, szakmai tapasztalat, tanulmányok, készségek', '<h1>Teljes név</h1><p><em>Munkakör / szakma</em></p><p>E-mail: … · Telefon: … · Város: …</p><h2>Rövid bemutatkozás</h2><p>Két-három mondat arról, ki vagy, mivel foglalkozol, és mit keresel.</p><h2>Szakmai tapasztalat</h2><p><strong>Cég neve</strong> – Munkakör <em>(2023 – jelen)</em></p><ul><li>Fő felelősség és eredmény számszerűen…</li><li>Egy másik eredmény…</li></ul><p><strong>Cég neve</strong> – Munkakör <em>(2020 – 2023)</em></p><ul><li>Fő felelősség…</li></ul><h2>Tanulmányok</h2><table><tbody><tr><th>Időszak</th><th>Intézmény</th><th>Végzettség</th></tr><tr><td>2016 – 2020</td><td>…</td><td>…</td></tr></tbody></table><h2>Készségek</h2><ul><li>Nyelvtudás: …</li><li>Szakmai készségek: …</li><li>Informatikai ismeretek: …</li></ul><h2>Egyéb</h2><ul><li>Önkéntesség, tanúsítványok, érdeklődés…</li></ul>'),
    t('contract', 'Szerződés', 'Felek adatai, tárgy, időtartam, díjazás, aláírások', '<h1>Megbízási szerződés</h1><p>amely létrejött egyrészről <strong>Megbízó neve</strong> (cím: …, adószám: …), másrészről <strong>Megbízott neve</strong> (cím: …, adószám: …) között az alábbi feltételekkel:</p><h2>1. A szerződés tárgya</h2><p>A Megbízott vállalja, hogy elvégzi a következő feladatot: …</p><h2>2. A teljesítés határideje és helye</h2><p>A teljesítés határideje: … A teljesítés helye: …</p><h2>3. Díjazás</h2><p>A Megbízó a feladat elvégzéséért … Ft megbízási díjat fizet, amely a teljesítés igazolását követően, … napon belül, átutalással esedékes.</p><h2>4. A felek jogai és kötelezettségei</h2><ul><li>A Megbízott a feladatot a legjobb szakmai tudása szerint végzi el.</li><li>A Megbízó a szükséges információkat és eszközöket biztosítja.</li></ul><h2>5. Titoktartás</h2><p>A Megbízott a tudomására jutott üzleti információkat harmadik személlyel nem osztja meg.</p><h2>6. Felmondás</h2><p>Bármelyik fél … napos írásbeli felmondással élhet a szerződés azonnali hatályú felmondása helyett.</p><h2>7. Záró rendelkezések</h2><p>A felek a szerződést elolvasták, megértették, és mint akaratukkal mindenben egyezőt írásban megerősítik. A szerződés … napján lép hatályba.</p><p>Kelt: …, … év … hó … nap</p><table><tbody><tr><td>________________________<br>Megbízó</td><td>________________________<br>Megbízott</td></tr></tbody></table>')
  ];
}
function builtinSlideTemplates() {
  const sl = (o) => normalizeSlide(o, 0);
  return [
    { id: 'blank', kind: 'slides', name: 'Üres diasor', description: 'Címdia és egy felsorolásos dia', builtin: true, doc: { title: 'Új diasor', theme: { id: 'forest' }, slides: [sl({ layout: 'title', title: 'Cím', subtitle: 'Alcím' }), sl({ layout: 'bullets', title: 'Főbb pontok', bullets: ['…', '…', '…'] })] } },
    { id: 'pitch', kind: 'slides', name: 'Bemutató (pitch)', description: 'Probléma, megoldás, piac, csapat', builtin: true, doc: { title: 'Bemutató', theme: { id: 'midnight' }, slides: [sl({ layout: 'title', title: 'Projekt neve', subtitle: 'Egy mondatban, mit tud' }), sl({ layout: 'bullets', title: 'A probléma', bullets: ['…', '…'] }), sl({ layout: 'bullets', title: 'A megoldás', bullets: ['…', '…'] }), sl({ layout: 'two-col', title: 'Piac és versenytársak', left: { title: 'Piac', bullets: ['…'] }, right: { title: 'Versenytársak', bullets: ['…'] } }), sl({ layout: 'quote', title: '', quote: { text: 'Egy erős idézet a küldetésről.', by: 'Alapító' } }), sl({ layout: 'bullets', title: 'Csapat', bullets: ['…'] }), sl({ layout: 'section', title: 'Köszönjük a figyelmet!', subtitle: 'Kérdések?' }) ] } },
    { id: 'lesson', kind: 'slides', name: 'Óra / előadás', description: 'Célok, magyarázat, példa, összefoglalás', builtin: true, doc: { title: 'Óra', theme: { id: 'paper' }, slides: [sl({ layout: 'title', title: 'Téma', subtitle: 'Óra / előadás' }), sl({ layout: 'bullets', title: 'Tanulási célok', bullets: ['…', '…'] }), sl({ layout: 'bullets', title: 'Magyarázat', bullets: ['…', '…'] }), sl({ layout: 'code', title: 'Példa', code: { lang: 'js', text: '// példa\nconsole.log("hello");' } }), sl({ layout: 'bullets', title: 'Összefoglalás', bullets: ['…'] }) ] } },
    { id: 'report', kind: 'slides', name: 'Éves jelentés', description: 'Számok, diagramok, következtetések', builtin: true, doc: { title: 'Jelentés', theme: { id: 'ocean' }, slides: [sl({ layout: 'title', title: 'Éves jelentés', subtitle: '2026' }), sl({ layout: 'chart', title: 'Árbevétel alakulása', chart: { type: 'bar', labels: ['Q1', 'Q2', 'Q3', 'Q4'], values: [12, 18, 22, 30] } }), sl({ layout: 'chart', title: 'Megoszlás', chart: { type: 'pie', labels: ['A', 'B', 'C'], values: [50, 30, 20] } }), sl({ layout: 'table', title: 'Összegzés', table: { rows: [['Mutató', 'Érték'], ['Árbevétel', '82'], ['Növekedés', '18%']] } }) ] } },
    { id: 'product', kind: 'slides', name: 'Termékbemutató', description: 'Képes diák, jellemzők, árak', builtin: true, doc: { title: 'Termékbemutató', theme: { id: 'sunrise' }, slides: [sl({ layout: 'title', title: 'Termék neve', subtitle: 'Amit nyújt' }), sl({ layout: 'image', title: 'Így néz ki', image: { src: '', caption: 'Kép helye – tölts fel vagy generálj képet' } }), sl({ layout: 'bullets', title: 'Jellemzők', bullets: ['…', '…', '…'] }), sl({ layout: 'table', title: 'Árak', table: { rows: [['Csomag', 'Ár'], ['Alap', '…'], ['Pro', '…']] } }) ] } }
  ];
}
function templatesFile() { return path.join(root(), 'templates.json'); }
function readUserTemplates() {
  try { const j = JSON.parse(fs.readFileSync(templatesFile(), 'utf8')); return Array.isArray(j && j.templates) ? j.templates : []; } catch (_) { return []; }
}
function writeUserTemplates(list) {
  fs.mkdirSync(root(), { recursive: true });
  const tmp = templatesFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ templates: list }, null, 1), 'utf8');
  fs.renameSync(tmp, templatesFile());
}
function templates(kind) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const user = readUserTemplates().filter((t) => (t.kind || 'docs') === k).map((t) => ({ id: t.id, kind: k, name: t.name, description: t.description || '', builtin: false, createdAt: t.createdAt || 0 }));
  const builtin = (k === 'slides' ? builtinSlideTemplates() : builtinDocTemplates()).map((t) => ({ id: t.id, kind: k, name: t.name, description: t.description || '', builtin: true }));
  return [...builtin, ...user];
}
/* Sablon mentése (a felhasználó vagy az AI által készített tartalom). */
function saveTemplate(kind, payload = {}) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const name = String(payload.name || '').trim().slice(0, 120);
  if (!name) throw new Error('Adj nevet a sablonnak.');
  let doc; let assets = {};
  if (payload.fromId) {
    const rec = get(k, payload.fromId);
    if (!rec) throw new Error('Nincs ilyen dokumentum a sablonhoz.');
    doc = rec.doc;
    // a sablonban a képek data URI-ként maradnak (önálló, hordozható)
  } else {
    const now = nowMs();
    doc = k === 'slides' ? normalizeDeck({ title: payload.title || name, theme: typeof payload.theme === 'string' ? { id: payload.theme } : (payload.theme || { id: 'forest' }), slides: payload.slides || [], createdAt: now, updatedAt: now }, 'tpl', name) : normalizeDoc({ title: payload.title || name, html: payload.html || '<p></p>', header: payload.header || '', footer: payload.footer || '', createdAt: now, updatedAt: now }, 'tpl', name);
  }
  const list = readUserTemplates();
  const id = `tpl-${slugify(name)}-${crypto.randomBytes(2).toString('hex')}`;
  list.unshift({ id, kind: k, name, description: String(payload.description || '').slice(0, 200), builtin: false, createdAt: nowMs(), doc: { ...doc, id: 'tpl', assets: {} }, assets });
  if (list.length > 100) list.length = 100;
  writeUserTemplates(list);
  emitChanged(k);
  return { id, kind: k, name, builtin: false };
}
function removeTemplate(kind, id) {
  const list = readUserTemplates();
  const i = list.findIndex((t) => t.id === id && !t.builtin);
  if (i < 0) return { ok: false, error: 'Nincs ilyen saját sablon.' };
  list.splice(i, 1);
  writeUserTemplates(list);
  emitChanged(kind);
  return { ok: true };
}
function templateDoc(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const builtin = (k === 'slides' ? builtinSlideTemplates() : builtinDocTemplates()).find((t) => t.id === id);
  if (builtin) return builtin.doc;
  const t = readUserTemplates().find((x) => x.id === id && (x.kind || 'docs') === k);
  return t ? t.doc : null;
}
function createFromTemplate(kind, templateId, opts = {}) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const tpl = templateDoc(k, templateId);
  if (!tpl) throw new Error('Nincs ilyen sablon.');
  const now = nowMs();
  const title = String(opts.title || '').trim() || String(tpl.title || '').trim() || (k === 'slides' ? 'Új diasor' : 'Új dokumentum');
  const doc = k === 'slides' ? normalizeDeck({ ...tpl, title, createdAt: now, updatedAt: now }, 'x', title) : normalizeDoc({ ...tpl, title, createdAt: now, updatedAt: now }, 'x', title);
  return create(k, { title, ...(k === 'slides' ? { slides: doc.slides, theme: doc.theme && doc.theme.id } : { html: doc.html, header: doc.header, footer: doc.footer }) });
}

/* ------------------------------ HTML-render (nyomtatás, web) ------------------------------ */
const DOC_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif; color: #1c2420; line-height: 1.65; font-size: 15px; background: #fff; }
  .doc { max-width: 820px; margin: 0 auto; padding: 34px 40px 60px; }
  h1 { font-size: 30px; line-height: 1.2; margin: 22px 0 12px; }
  h2 { font-size: 23px; line-height: 1.25; margin: 20px 0 10px; }
  h3 { font-size: 18px; margin: 16px 0 8px; }
  p { margin: 0 0 10px; }
  ul, ol { margin: 0 0 12px; padding-left: 26px; }
  li { margin: 3px 0; }
  blockquote { margin: 12px 0; padding: 8px 16px; border-left: 4px solid #2f6b4f; background: #f3f7f4; color: #36443c; }
  pre { background: #1d2421; color: #e8f1eb; padding: 12px 14px; border-radius: 8px; overflow-x: auto; font-family: Consolas, "Courier New", monospace; font-size: 13px; white-space: pre-wrap; }
  code { font-family: Consolas, "Courier New", monospace; background: #eef2ef; padding: 1px 4px; border-radius: 4px; font-size: 0.94em; }
  pre code { background: transparent; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; }
  th, td { border: 1px solid #b8c6be; padding: 6px 9px; text-align: left; vertical-align: top; }
  th { background: #eef4f0; }
  img { max-width: 100%; height: auto; border-radius: 6px; }
  a { color: #1f6f4a; }
  mark { background: #ffe680; }
  hr { border: 0; border-top: 1px solid #cfdad4; margin: 18px 0; }
  .page-break { page-break-after: always; break-after: page; height: 0; margin: 0; }
  .toc { border: 1px solid #d5e0d9; border-radius: 10px; padding: 12px 16px; background: #f8fbf9; margin: 14px 0; }
  .toc-title { font-weight: 700; margin-bottom: 6px; }
  .toc ul { margin: 0; padding-left: 18px; }
  .toc a { color: #1f6f4a; text-decoration: none; }
  .toc-l1 { font-weight: 600; } .toc-l2 { margin-left: 14px; } .toc-l3 { margin-left: 28px; font-size: 0.95em; }
  .doc-wm { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg); font-size: 92px; font-weight: 800; letter-spacing: 4px; color: #1c2420; opacity: 0.10; white-space: nowrap; pointer-events: none; z-index: 9; font-family: Arial, sans-serif; }
  .doc-eq { font-family: "Cambria Math", Georgia, "Times New Roman", serif; font-style: italic; font-size: 1.08em; }
  ins.trk-ins { background: #d7f5e1; text-decoration: underline; }
  del.trk-del { background: #ffe0e0; color: #8a1c1c; }
  sup.fn-ref { color: #1f6f4a; font-weight: 700; font-size: 0.72em; vertical-align: super; padding: 0 1px; }
  .doc-footnotes { margin-top: 26px; font-size: 0.9em; color: #36443c; }
  .doc-footnotes hr { border: 0; border-top: 1px solid #cfdad4; margin: 12px 0 8px; }
  .doc-footnotes ol { padding-left: 22px; margin: 0; }
  .doc-footnotes li { margin: 2px 0; }
  .doc-txbox { border: 1.5px solid #2f6b4f; background: #f6fbf8; border-radius: 8px; padding: 10px 14px; margin: 10px 0; }
  .doc-txbox p:last-child { margin-bottom: 0; }
  .doc-shape { display: inline-block; max-width: 100%; vertical-align: middle; }
  .doc-chart { margin: 12px 0; padding: 10px; border: 1px solid #d5e0d9; border-radius: 10px; background: #fbfdfc; }
  .doc-chart-title { font-weight: 700; text-align: center; margin-bottom: 6px; color: #1c2420; }
  .doc-chart-svg svg { display: block; width: 100%; height: auto; }
  .doc-smart { display: flex; flex-wrap: wrap; gap: 8px; align-items: stretch; margin: 12px 0; padding: 10px; border: 1px solid #d5e0d9; border-radius: 10px; background: #f8fbf9; }
  .doc-smart-step { display: flex; align-items: center; gap: 8px; flex: 1 1 140px; min-width: 120px; padding: 8px 10px; border-radius: 8px; background: #e8f2ec; border: 1px solid #b8d4c4; }
  .doc-smart-num { flex: 0 0 24px; width: 24px; height: 24px; border-radius: 50%; background: #2f6b4f; color: #fff; font-weight: 700; font-size: 12px; display: inline-flex; align-items: center; justify-content: center; }
  .doc-smart-t { font-size: 0.94em; color: #1c2420; }
  .doc-eq-block { margin: 10px 0; text-align: center; overflow-x: auto; padding: 4px 0; }
  .doc-bm { display: inline-block; }
  @page { size: A4; }
  @media print { .doc { padding: 0; max-width: none; } }
`;
function renderDocHtml(doc, opts) {
  const d = doc || {};
  const ps = normalizePageSetup(d.pageSetup);
  const wm = String(d.watermark || '').trim();
  const SIZES = { A4: [210, 297], Letter: [216, 279], A5: [148, 210], A3: [297, 420] };
  const wh = SIZES[ps.size] || SIZES.A4;
  const wmm = ps.orientation === 'landscape' ? wh[1] : wh[0];
  const css = `${DOC_CSS}
  @page { size: ${ps.size} ${ps.orientation}; margin: ${ps.margin}mm; }
  .doc { width: ${wmm}mm; max-width: none; padding: ${ps.margin}mm; }
  @media print { .doc { width: auto; max-width: none; padding: 0; } }
  @media screen { body { background: #e9eeeb; } .doc { background: #fff; margin: 16px auto; box-shadow: 0 2px 14px rgba(0,0,0,0.12); } }`;
  // 0.6.1: lábjegyzetek a dokumentum alján (a szövegben <sup class="fn-ref" data-fn="1"> hivatkozik rájuk)
  let body = String(d.html || '');
  const fns = normalizeFootnotes(d.footnotes);
  const fnHtml = fns.length ? `<section class="doc-footnotes"><hr><ol>${fns.map((f) => `<li id="fn-${escHtml(f.id)}" value="${escHtml(f.id)}">${escHtml(f.text).replace(/\n/g, '<br>')}</li>`).join('')}</ol></section>` : '';
  // 0.6.1: elválasztás a nyomtatásban / PDF-ben (a szótárból; csak a valódi szövegen, a tageken kívül)
  if (opts && opts.hyphenate && d.hyphenate !== false) { try { body = hyphenateHtml(body, d.spellLang === 'en' ? 'en' : 'hu'); } catch (_) { /* ignore */ } }
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(d.title || 'Dokumentum')}</title><style>${css}</style></head><body><article class="doc">${body}${fnHtml}</article>${wm ? `<div class="doc-wm">${escHtml(wm)}</div>` : ''}</body></html>`;
}
/* 0.6.1: elválasztás – a HTML-szöveg szavait a beépített szótár szabályai szerint lágy elválasztójellel (&shy;) látja el. */
function hyphenateHtml(html, lang) {
  let sp = null; try { sp = require('./spell'); } catch (_) { sp = null; }
  if (!sp) return html;
  const parts = String(html || '').split(/(<[^>]*>)/);
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) continue;
    parts[i] = parts[i].replace(/[A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű]{5,}/g, (w) => {
      try { const p = sp.hyphenate(w, lang === 'en' ? 'en' : 'hu'); return Array.isArray(p) && p.length > 1 ? p.join('&shy;') : w; } catch (_) { return w; }
    });
  }
  return parts.join('');
}
const DECK_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #0b0f0d; }
  .deck { display: flex; flex-direction: column; align-items: center; gap: 26px; padding: 26px 12px 50px; }
  .slide { width: 1280px; height: 720px; position: relative; overflow: hidden; padding: 70px 84px; display: flex; flex-direction: column; justify-content: center; }
  .slide .s-title { font-size: 46px; line-height: 1.15; font-weight: 800; margin: 0 0 22px; }
  .slide h1 { font-size: 66px; line-height: 1.1; margin: 0 0 18px; font-weight: 800; }
  .slide .s-sub { font-size: 28px; opacity: 0.82; margin: 0; }
  .slide ul { margin: 0; padding-left: 40px; font-size: 31px; line-height: 1.5; }
  .slide li { margin: 10px 0; }
  .slide blockquote { font-size: 40px; line-height: 1.35; font-style: italic; margin: 0; padding-left: 28px; border-left: 8px solid currentColor; }
  .slide .s-by { font-size: 24px; opacity: 0.75; margin-top: 22px; font-style: normal; }
  .slide pre { background: rgba(0,0,0,0.35); color: #eaf5ee; padding: 26px 30px; border-radius: 16px; font-size: 24px; line-height: 1.45; white-space: pre-wrap; font-family: Consolas, "Courier New", monospace; margin: 0; }
  .slide table { width: 100%; border-collapse: collapse; font-size: 25px; }
  .slide th, .slide td { border: 1px solid currentColor; padding: 10px 14px; text-align: left; }
  .slide th { font-weight: 700; }
  .slide .s-img { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; }
  .slide .s-img img { max-width: 100%; max-height: 430px; object-fit: contain; border-radius: 12px; }
  .slide .s-cap { font-size: 21px; opacity: 0.8; }
  .slide .s-cols { display: flex; gap: 44px; flex: 1; min-height: 0; }
  .slide .s-cols > div { flex: 1; }
  .slide .s-cols h3 { font-size: 30px; margin: 0 0 12px; }
  .slide .s-cols ul { font-size: 25px; }
  .slide .s-cols p { font-size: 24px; line-height: 1.5; }
  .slide .s-chart { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
  .slide .s-chart svg { max-width: 100%; max-height: 440px; }
  .slide .s-chart-title { font-size: 24px; opacity: 0.85; margin-bottom: 8px; text-align: center; }
  .slide .s-num { position: absolute; right: 40px; bottom: 28px; font-size: 18px; opacity: 0.55; }
  .slide .s-bar { position: absolute; left: 0; top: 0; height: 10px; width: 100%; }
  @page { size: 1280px 720px; margin: 0; }
  @media print { html, body { background: #fff; } .deck { gap: 0; padding: 0; display: block; } .slide { page-break-after: always; break-after: page; margin: 0; } .slide:last-child { page-break-after: auto; } }
  .slide { container-type: inline-size; }
  .slide .s-video { position: absolute; z-index: 3; display: flex; flex-direction: column; justify-content: center; }
  .slide .s-video video { width: 100%; height: 100%; object-fit: contain; border-radius: 14px; background: #000; }
  .slide .s-video-cap { font-size: 18px; opacity: 0.8; text-align: center; margin-top: 6px; }
  .slide .s-el { position: absolute; z-index: 4; overflow: hidden; }
  .slide .s-el-text { line-height: 1.25; white-space: pre-wrap; }
  .slide .s-el-image img, .slide .s-el-video video { width: 100%; height: 100%; object-fit: contain; display: block; }
  .slide .s-el-shape svg { width: 100%; height: 100%; display: block; }
`;
function chartSvg(chart, theme) {
  const type = (chart && chart.type) || 'bar';
  const labels = (chart && chart.labels) || [];
  const values = (chart && chart.values) || [];
  const n = Math.max(labels.length, values.length);
  if (!n) return '<svg viewBox="0 0 800 400" width="800" height="400"></svg>';
  const max = Math.max(1, ...values.map((v) => Math.abs(Number(v) || 0)));
  const W = 800; const H = 400; const pad = 40;
  const cols = ['#57c98a', '#6aa9ff', '#f2c14e', '#ff8fab', '#b197fc', '#66d9e8', '#ffa94d', '#a9e34b'];
  const esc = escHtml;
  if (type === 'pie') {
    const total = values.reduce((s, v) => s + Math.max(0, Number(v) || 0), 0) || 1;
    const cx = 190; const cy = 200; const r = 150; let a0 = -Math.PI / 2; let paths = ''; let legend = '';
    values.forEach((v, i) => {
      const frac = Math.max(0, Number(v) || 0) / total; const a1 = a0 + frac * Math.PI * 2;
      const x0 = cx + r * Math.cos(a0); const y0 = cy + r * Math.sin(a0); const x1 = cx + r * Math.cos(a1); const y1 = cy + r * Math.sin(a1);
      const large = frac > 0.5 ? 1 : 0;
      if (frac >= 0.999) paths += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cols[i % cols.length]}"/>`;
      else paths += `<path d="M ${cx} ${cy} L ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${cols[i % cols.length]}"/>`;
      legend += `<rect x="420" y="${60 + i * 34}" width="20" height="20" rx="4" fill="${cols[i % cols.length]}"/><text x="450" y="${77 + i * 34}" font-size="21" fill="${esc(theme.fg)}">${esc(labels[i] || '')} – ${esc(String(v))} (${Math.round(frac * 100)}%)</text>`;
      a0 = a1;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${paths}${legend}</svg>`;
  }
  const left = pad + 30; const right = W - 30; const top = 24; const bottom = H - 52;
  const bw = (right - left) / n;
  let grid = '';
  for (let g = 0; g <= 4; g++) { const y = top + ((bottom - top) * g) / 4; grid += `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="${theme.fg}" stroke-opacity="0.18" stroke-width="1"/><text x="${left - 8}" y="${y + 6}" font-size="16" text-anchor="end" fill="${esc(theme.fg)}" fill-opacity="0.7">${Math.round(max * (1 - g / 4))}</text>`; }
  let body = '';
  if (type === 'line') {
    const pts = values.map((v, i) => [left + bw * (i + 0.5), bottom - ((Number(v) || 0) / max) * (bottom - top)]);
    body += `<polyline points="${pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${esc(theme.accent)}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p, i) => { body += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="7" fill="${esc(theme.accent)}"/><text x="${p[0].toFixed(1)}" y="${(p[1] - 14).toFixed(1)}" font-size="18" text-anchor="middle" fill="${esc(theme.fg)}">${esc(String(values[i]))}</text>`; });
  } else {
    values.forEach((v, i) => {
      const h = ((Number(v) || 0) / max) * (bottom - top); const x = left + bw * i + bw * 0.2; const w = bw * 0.6;
      body += `<rect x="${x.toFixed(1)}" y="${(bottom - h).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="6" fill="${i % 2 ? esc(theme.accent2) : esc(theme.accent)}"/><text x="${(x + w / 2).toFixed(1)}" y="${(bottom - h - 8).toFixed(1)}" font-size="18" text-anchor="middle" fill="${esc(theme.fg)}">${esc(String(v))}</text>`;
    });
  }
  let xl = '';
  labels.forEach((lb, i) => { xl += `<text x="${(left + bw * (i + 0.5)).toFixed(1)}" y="${bottom + 30}" font-size="19" text-anchor="middle" fill="${esc(theme.fg)}">${esc(String(lb).slice(0, 14))}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${grid}${body}${xl}</svg>`;
}
/* TreeAI 0.6.1 – videó és szabad pozíciójú elemek a dián (1280×720-es színpad, %-os pozíció). */
function slideVideoHtml(s) {
  const v = s && s.video; if (!v || !v.src) return '';
  const pct = (n, max) => `${(Math.max(0, Math.min(max, Number(n) || 0)) / max * 100).toFixed(3)}%`;
  const attrs = `${v.autoplay !== false ? ' autoplay' : ''}${v.loop ? ' loop' : ''}${v.muted !== false ? ' muted' : ''} playsinline`;
  const poster = v.poster ? ` poster="${escHtml(v.poster)}"` : '';
  const cap = v.caption ? `<div class="s-video-cap">${escHtml(v.caption)}</div>` : '';
  return `<div class="s-video" style="left:${pct(90, 1280)};top:${pct(470, 720)};width:${pct(1100, 1280)};height:${pct(210, 720)}"><video src="${escHtml(v.src)}"${poster}${attrs} controls></video>${cap}</div>`;
}
function slideShapeSvg(kind, color, fill) {
  const c = escHtml(color || '#2f6b4f'); const f = escHtml(fill || '#e8f2ec');
  const o = '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 200 120" preserveAspectRatio="none">';
  let inner = `<rect x="4" y="6" width="192" height="108" fill="${f}" stroke="${c}" stroke-width="4"/>`;
  if (kind === 'round') inner = `<rect x="4" y="6" width="192" height="108" rx="20" fill="${f}" stroke="${c}" stroke-width="4"/>`;
  else if (kind === 'ellipse') inner = `<ellipse cx="100" cy="60" rx="96" ry="54" fill="${f}" stroke="${c}" stroke-width="4"/>`;
  else if (kind === 'arrow') inner = `<polygon points="4,40 120,40 120,10 196,60 120,110 120,80 4,80" fill="${f}" stroke="${c}" stroke-width="4"/>`;
  else if (kind === 'line') inner = `<line x1="6" y1="60" x2="194" y2="60" stroke="${c}" stroke-width="8" stroke-linecap="round"/>`;
  else if (kind === 'star') inner = `<polygon points="100,4 122,44 166,44 130,70 144,114 100,88 56,114 70,70 34,44 78,44" fill="${f}" stroke="${c}" stroke-width="4"/>`;
  return o + inner + '</svg>';
}
function slideElementsHtml(s) {
  const els = (s && Array.isArray(s.elements)) ? s.elements : []; if (!els.length) return '';
  const pos = (e) => `left:${(Number(e.x) / 1280 * 100).toFixed(3)}%;top:${(Number(e.y) / 720 * 100).toFixed(3)}%;width:${(Number(e.w) / 1280 * 100).toFixed(3)}%;height:${(Number(e.h) / 720 * 100).toFixed(3)}%;`;
  return els.map((e) => {
    const st = pos(e);
    if (e.type === 'image') return `<div class="s-el s-el-image" style="${st}">${e.src ? `<img src="${escHtml(e.src)}" alt="">` : ''}</div>`;
    if (e.type === 'video') return `<div class="s-el s-el-video" style="${st}">${e.src ? `<video src="${escHtml(e.src)}" autoplay loop muted playsinline controls></video>` : ''}</div>`;
    if (e.type === 'shape') return `<div class="s-el s-el-shape" style="${st}">${slideShapeSvg(e.shape, e.color, e.fill)}</div>`;
    const align = ['left', 'center', 'right'].includes(e.align) ? e.align : 'left';
    return `<div class="s-el s-el-text" style="${st}text-align:${align};font-size:${Math.round((Number(e.fontSize) || 34) / 1280 * 100 * 100) / 100}cqw;${e.bold ? 'font-weight:800;' : ''}">${escHtml(e.text).replace(/\n/g, '<br>')}</div>`;
  }).join('');
}
function slideHtml(s, idx, total, theme, showNumbers) {
  const t = theme || themeOf('forest');
  const bg = `background:${escHtml(s && s.bg ? s.bg : t.bg)};color:${escHtml(t.fg)};font-family:${escHtml(t.font)};`;
  const titleFont = `font-family:${escHtml(t.titleFont)};`;
  const head = s.title ? `<div class="s-title" style="${titleFont}">${escHtml(s.title)}</div>` : '';
  let inner = '';
  const bullets = (arr) => `<ul>${(arr || []).filter((x) => String(x).trim()).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul>`;
  switch (s.layout) {
    case 'title': inner = `<h1 style="${titleFont}">${escHtml(s.title || '')}</h1>${s.subtitle ? `<p class="s-sub">${escHtml(s.subtitle)}</p>` : ''}`; break;
    case 'section': inner = `<h1 style="${titleFont};color:${escHtml(t.accent)}">${escHtml(s.title || '')}</h1>${s.subtitle ? `<p class="s-sub">${escHtml(s.subtitle)}</p>` : ''}`; break;
    case 'bullets': inner = head + bullets(s.bullets); break;
    case 'image': inner = head + `<div class="s-img">${s.image && s.image.src ? `<img src="${escHtml(s.image.src)}" alt="">` : ''}${s.image && s.image.caption ? `<div class="s-cap">${escHtml(s.image.caption)}</div>` : ''}</div>`; break;
    case 'two-col': {
      const c = (x) => `<div>${x.title ? `<h3 style="${titleFont};color:${escHtml(t.accent)}">${escHtml(x.title)}</h3>` : ''}${x.text ? `<p>${escHtml(x.text)}</p>` : ''}${bullets(x.bullets)}</div>`;
      inner = head + `<div class="s-cols">${c(s.left || {})}${c(s.right || {})}</div>`; break;
    }
    case 'quote': inner = `<blockquote style="${titleFont}">${escHtml((s.quote && s.quote.text) || '')}</blockquote>${s.quote && s.quote.by ? `<p class="s-by">– ${escHtml(s.quote.by)}</p>` : ''}`; break;
    case 'code': inner = head + `<pre><code>${escHtml((s.code && s.code.text) || '')}</code></pre>`; break;
    case 'table': {
      const rows = (s.table && s.table.rows) || [];
      inner = head + `<table>${rows.map((r, i) => `<tr>${(r || []).map((c) => (i === 0 ? `<th>${escHtml(c)}</th>` : `<td>${escHtml(c)}</td>`)).join('')}</tr>`).join('')}</table>`; break;
    }
    case 'chart': inner = head + `<div class="s-chart-title">${escHtml((s.chart && s.chart.title) || '')}</div><div class="s-chart">${chartSvg(s.chart || {}, t)}</div>`; break;
    default: inner = head + (s.subtitle ? `<p class="s-sub">${escHtml(s.subtitle)}</p>` : '');
  }
  return `<section class="slide" style="${bg}"><div class="s-bar" style="background:linear-gradient(90deg,${escHtml(t.accent)},${escHtml(t.accent2)})"></div>${inner}${slideVideoHtml(s)}${slideElementsHtml(s)}${showNumbers === false ? '' : `<div class="s-num">${idx + 1} / ${total}</div>`}</section>`;
}
function renderDeckHtml(pr) {
  const d = pr || {};
  const t = { ...themeOf(d.theme && d.theme.id), ...(d.theme || {}) };
  const slides = Array.isArray(d.slides) ? d.slides : [];
  const body = slides.map((s, i) => slideHtml(s, i, slides.length, t, d.showNumbers !== false)).join('\n');
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(d.title || 'Diasor')}</title><style>${DECK_CSS}</style></head><body><div class="deck">${body}</div></body></html>`;
}

/* ------------------------------ közzététel webre (WebPages mechanizmus) ------------------------------ */
function webPageFor(kind, id, title, html) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const idx = readIndex(); const m = bucket(idx, k)[id] || {};
  const desc = k === 'slides' ? 'TreeAI TreeSlides diasor' : 'TreeAI TreeDocs dokumentum';
  let pageId = m.pageId || '';
  let rec = pageId ? pages.getPage(pageId) : null;
  if (rec) {
    fs.writeFileSync(path.join(rec.dir, 'index.html'), html, 'utf8');
    pages.updatePageMeta(rec.id, { title: title || rec.title, description: desc });
    pageId = rec.id;
  } else {
    const created = pages.createPage({ title: title || 'TreeAI dokumentum', description: desc, html });
    pageId = created.id;
  }
  return pageId;
}
async function publish(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const rec = get(k, id);
  if (!rec) throw new Error('Nincs ilyen dokumentum.');
  const html = k === 'slides' ? renderDeckHtml(rec.doc) : renderDocHtml(rec.doc);
  const pageId = webPageFor(k, id, rec.doc.title, html);
  const pub = await pages.publishPage(pageId);
  const idx = readIndex();
  const b = bucket(idx, k);
  b[id] = { ...(b[id] || {}), published: true, pageId, url: pages.publicUrl(pageId), publishedAt: nowMs(), version: Number(pub.version) || 1 };
  writeIndex(idx);
  emitChanged(k);
  return { ...get(k, id), url: b[id].url, pageId };
}
async function unpublish(kind, id) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const idx = readIndex(); const b = bucket(idx, k); const m = b[id];
  if (!m) throw new Error('Nincs ilyen dokumentum.');
  if (m.pageId) { try { await pages.unpublishPage(m.pageId); } catch (_) { /* ignore */ } }
  b[id] = { ...m, published: false, url: '' };
  writeIndex(idx);
  emitChanged(k);
  return { ...get(k, id), url: '' };
}

/* ------------------------------ szinkron segédek ------------------------------ */
function syncList() {
  const idx = readIndex();
  const out = [];
  for (const k of ['docs', 'slides']) {
    for (const r of list(k)) out.push({ id: r.id, kind: k, title: r.title, updatedAt: r.updatedAt });
  }
  const tombstones = Object.entries(idx.tombstones || {}).map(([id, t]) => ({ id, kind: t.kind || 'docs', updatedAt: Number(t.updatedAt) || 0 }));
  return { items: out, tombstones };
}
function rawZip(kind, id) {
  const f = fileFor(kind === 'slides' ? 'slides' : 'docs', safeId(id));
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}
function applyCloudDoc({ id, kind, zipBase64, updatedAt }) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const sid = safeId(id);
  if (!sid) return false;
  const buf = Buffer.from(String(zipBase64 || ''), 'base64');
  const z = readZip(buf);
  const parsed = JSON.parse(z.jsonText);
  const title = String(parsed.title || id);
  const doc = k === 'slides' ? normalizeDeck({ ...parsed, id: sid }, sid, title) : normalizeDoc({ ...parsed, id: sid }, sid, title);
  doc.updatedAt = Number(updatedAt) || nowMs();
  const dir = path.join(kindDir(k), sid);
  fs.mkdirSync(dir, { recursive: true });
  // 0.6.1: ha a távoli csomag a saját azonosítójával és idejével érkezett, bájtazonosan írjuk le – így a két
  // eszköz ugyanazt a csomagot tárolja, és a szinkron alapvonala (a csomag sha1-je) nem csúszik el.
  if (String(parsed.id || '') === sid && Math.round(Number(parsed.updatedAt) || 0) === Math.round(Number(doc.updatedAt) || 0)) {
    fs.writeFileSync(fileFor(k, sid), buf);
  } else {
    const withMeta = { ...doc, assets: assetMeta(z.assets) };
    fs.writeFileSync(fileFor(k, sid), writeZip(k, JSON.stringify(withMeta), z.assets));
  }
  const idx = readIndex(); delete idx.tombstones[sid]; writeIndex(idx);
  return true;
}
function recordTombstone(kind, id, at) {
  const idx = readIndex();
  idx.tombstones[id] = { kind: kind === 'slides' ? 'slides' : 'docs', updatedAt: Number(at) || nowMs() };
  writeIndex(idx);
}
function dropTombstone(id) { const idx = readIndex(); delete idx.tombstones[id]; writeIndex(idx); }

function getState() {
  return {
    ok: true, root: S.dataDir ? root() : '',
    themes: THEMES,
    docs: list('docs').map((d) => ({ ...d, url: d.published ? (d.url || '') : '' })),
    slides: list('slides').map((d) => ({ ...d, url: d.published ? (d.url || '') : '' })),
    templates: { docs: templates('docs'), slides: templates('slides') }
  };
}

module.exports = {
  init, root, list, get, create, save, rename, duplicate, saveConflictCopy, remove, stat, importFile, exportNative, fileFor,
  versions, versionDoc, restoreVersion, writeSnapshot, normalizePageSetup, normalizeComments,
  templates, saveTemplate, removeTemplate, templateDoc, createFromTemplate, THEMES, themeOf,
  renderDocHtml, renderDeckHtml, chartSvg, slideHtml, publish, unpublish, webPageFor,
  syncList, rawZip, applyCloudDoc, recordTombstone, dropTombstone, getState,
  builtinDocTemplates, builtinSlideTemplates, normalizeDoc, normalizeDeck, normalizeSlide, blankSlide,
  packDataUris, unpackDataUris, readZip, writeZip, assetMeta, _build: { slugify, newId, chartSvg }
};
