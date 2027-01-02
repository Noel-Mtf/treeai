'use strict';
/*
 * TreeAI 0.6.0 – PDF stúdió (a PDF Szerkesztő motorja)
 * =====================================================
 * Egy megnyitott PDF-hez tartozó munkamenet (session) tárolja a műveletek listáját
 * (ops). A tényleges PDF-et mindig az eredeti fájlból + a műveletek listájából
 * állítjuk elő (pdf-lib), így a visszavonás/újra egyszerű: az ops lista végéről
 * levesszük / visszatesszük a műveletet.
 *
 * Támogatott műveletek (op.type):
 *   rotate, delete, reorder, duplicate, insert_blank, insert_image, merge, extract,
 *   text, image, rect, ellipse, line, freehand, highlight, note, stamp, signature,
 *   watermark, pagenumbers, headerfooter, redact, form_fill, form_flatten, meta, compress
 * 0.6.1: edit_text (meglévő szöveg átírása a helyén), protect / unprotect (jelszó és jogosultságok)
 *
 * A koordináták a LÁTHATÓ oldal bal felső sarkából számított pontok (1 pont = 1/72 hüvelyk),
 * a forgatott oldalaknál is a látható tájolás szerint. A magyar ékezetek (ő, ű) hibátlanok:
 * a szöveget beágyazott DejaVu betűtípusokkal rajzoljuk (a részhalmaz beágyazás miatt a
 * kész PDF kicsi marad).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { PDFDocument, degrees, rgb, StandardFonts } = require('pdf-lib');
let fontkit = null;
try { fontkit = require('@pdf-lib/fontkit'); PDFDocument.registerFontkit(fontkit); } catch (_) { fontkit = null; }

const S = { dir: '', sessions: new Map(), emit: null, maxSessions: 6 };
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const FONT_FILES = {
  sans: 'DejaVuSans.ttf', sansb: 'DejaVuSans-Bold.ttf',
  serif: 'DejaVuSerif.ttf', serifb: 'DejaVuSerif-Bold.ttf',
  mono: 'DejaVuSansMono.ttf'
};
const FONTS = [
  { id: 'sans', name: 'Talpas nélküli (DejaVu Sans)' }, { id: 'sansb', name: 'Talpas nélküli félkövér' },
  { id: 'serif', name: 'Talpas (DejaVu Serif)' }, { id: 'serifb', name: 'Talpas félkövér' },
  { id: 'mono', name: 'Gépi (DejaVu Sans Mono)' }
];
/** Szöveg tördelése adott szélességre (a betűtípus tényleges méreteivel). */
function wrapText(font, text, size, maxW) {
  const out = [];
  for (const rawLine of String(text == null ? '' : text).replace(/\r/g, '').split('\n')) {
    if (rawLine === '') { out.push(''); continue; }
    let cur = '';
    for (const word of rawLine.split(' ')) {
      let w = word;
      // a szélességnél hosszabb szó darabolása
      while (w.length > 1 && font.widthOfTextAtSize(w, size) > maxW) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > maxW) cut--;
        if (cur) { out.push(cur); cur = ''; }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const test = cur ? cur + ' ' + w : w;
      if (cur && font.widthOfTextAtSize(test, size) > maxW) { out.push(cur); cur = w; } else cur = test;
    }
    out.push(cur);
  }
  return out;
}

function init(opts = {}) {
  if (opts.dir) S.dir = opts.dir;
  if (!S.dir) S.dir = path.join(os.tmpdir(), 'treeai-pdfstudio');
  fs.mkdirSync(S.dir, { recursive: true });
  if (typeof opts.emit === 'function') S.emit = opts.emit;
}
function nowMs() { return Date.now(); }
function safeId(id) { return /^[a-z0-9-]{6,40}$/i.test(String(id || '')) ? String(id) : ''; }
function session(id) {
  const sid = safeId(id);
  const s = sid ? S.sessions.get(sid) : null;
  if (!s) throw new Error('A PDF-munkamenet lejárt vagy nem létezik. Nyisd meg újra a fájlt.');
  return s;
}

/* ------------------------------ színek, szöveg ------------------------------ */
function color(c, fallback = [0, 0, 0]) {
  let v = c;
  if (typeof v === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(v.trim());
    if (m) v = [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    else if (/^#?[0-9a-f]{3}$/i.test(v.trim())) { const h = v.trim().replace('#', ''); v = [0, 1, 2].map((i) => parseInt(h[i] + h[i], 16)); }
  }
  if (!Array.isArray(v) || v.length < 3) v = fallback;
  const n = (x) => Math.max(0, Math.min(255, Number(x) || 0)) / 255;
  return rgb(n(v[0]), n(v[1]), n(v[2]));
}
function clamp(n, a, b, d) { const x = Number(n); return Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : d; }

/* ------------------------------ betűtípusok ------------------------------ */
const fontBytesCache = {};
function fontBytes(id) {
  const f = FONT_FILES[id] ? id : 'sans';
  if (!fontBytesCache[f]) {
    const p = path.join(FONT_DIR, FONT_FILES[f]);
    if (fs.existsSync(p)) fontBytesCache[f] = fs.readFileSync(p); else fontBytesCache[f] = null;
  }
  return fontBytesCache[f];
}
/** Betűtípus beágyazása a dokumentumba (ha nincs fontkit vagy betűfájl, Helvetica). */
async function embedFont(doc, id, cache) {
  const key = FONT_FILES[id] ? id : 'sans';
  if (cache && cache.has(key)) return cache.get(key);
  let font;
  const bytes = fontkit ? fontBytes(key) : null;
  if (bytes) {
    try { font = await doc.embedFont(bytes, { subset: true }); } catch (_) { font = null; }
  }
  if (!font) {
    const std = { sans: StandardFonts.Helvetica, sansb: StandardFonts.HelveticaBold, serif: StandardFonts.TimesRoman, serifb: StandardFonts.TimesRomanBold, mono: StandardFonts.Courier }[key];
    font = await doc.embedFont(std);
  }
  if (cache) cache.set(key, font);
  return font;
}
/* Ha a beágyazott betűtípus nem elérhető (nincs fontkit), a WinAnsi-ba nem illő betűket cseréljük. */
function fallbackSafe(t) {
  const WINANSI = /^[\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]*$/;
  const s = String(t == null ? '' : t);
  if (WINANSI.test(s)) return s;
  return s.replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, (ch) => {
    const f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /^[\x20-\x7E]+$/.test(f) ? f : '?';
  });
}

/* ------------------------------ oldal-geometria ------------------------------ */
function pageInfo(page) {
  const { width: W, height: H } = page.getSize();
  const rot = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const swap = rot === 90 || rot === 270;
  return { W, H, rot, VW: swap ? H : W, VH: swap ? W : H };
}
/** Látható (bal felső origójú) pont → oldal-koordináta (bal alsó origó, y felfelé). */
function toPagePoint(page, u, v) {
  const { W, H, rot } = pageInfo(page);
  if (rot === 90) return { x: v, y: u };
  if (rot === 180) return { x: W - u, y: v };
  if (rot === 270) return { x: W - v, y: H - u };
  return { x: u, y: H - v };
}
/** Látható téglalap (bal felső sarok + szélesség/magasság) → oldal-téglalap (bal alsó sarok). */
function toPageRect(page, u, v, w, h) {
  const { W, H, rot } = pageInfo(page);
  if (rot === 90) return { x: v, y: u, w: h, h: w };
  if (rot === 180) return { x: W - u - w, y: v, w, h };
  if (rot === 270) return { x: W - v - h, y: H - u - w, w: h, h: w };
  return { x: u, y: H - v - h, w, h };
}
/** A szöveg rajzolási szöge a látható tájoláshoz. */
function textRotate(page) { const { rot } = pageInfo(page); return rot ? degrees(rot) : undefined; }
function pageIndex(s, n, count) {
  const i = Number(n) - 1;
  if (!Number.isInteger(i) || i < 0 || i >= count) throw new Error(`Nincs ${n}. oldal (összesen ${count}).`);
  return i;
}

/* ------------------------------ kép beágyazás ------------------------------ */
function dataUrlToBuffer(s) {
  const m = /^data:([a-z0-9.+/-]+);base64,(.+)$/i.exec(String(s || '').trim());
  if (!m) return null;
  return { mime: m[1].toLowerCase(), buf: Buffer.from(m[2].replace(/\s+/g, ''), 'base64') };
}
async function embedImage(doc, src) {
  let buf = null; let ext = '';
  if (typeof src === 'string' && /^data:/.test(src)) {
    const d = dataUrlToBuffer(src);
    if (!d) throw new Error('Érvénytelen kép (data URL).');
    buf = d.buf; ext = d.mime.includes('jpeg') || d.mime.includes('jpg') ? '.jpg' : '.png';
  } else if (typeof src === 'string') {
    if (!fs.existsSync(src)) throw new Error('A kép nem található: ' + src);
    buf = fs.readFileSync(src); ext = path.extname(src).toLowerCase();
  } else if (Buffer.isBuffer(src)) { buf = src; ext = '.png'; }
  if (!buf || !buf.length) throw new Error('Üres kép.');
  if (ext === '.jpg' || ext === '.jpeg') { try { return await doc.embedJpg(buf); } catch (_) { /* tovább */ } }
  try { return await doc.embedPng(buf); } catch (_) { /* tovább */ }
  throw new Error('A kép csak PNG vagy JPEG formátumban ágyazható a PDF-be (a felület a többi formátumot PNG-vé alakítja).');
}

/* ------------------------------ szöveg átírása: a régi szöveg helye ------------------------------ */
/**
 * A megnyitott (már szerkesztett) PDF adott oldalán megkeresi a régi szöveget, és visszaadja
 * a helyét (látható koordináták) és a betűméretét. A szövegréteget a pdf.js adja.
 */
async function resolveEditRect(s, op) {
  const pt = require('./pdftext');
  await materialize(s);
  const query = String(op.find || op.oldText || op.search || '');
  if (!query.trim()) throw new Error('Add meg, melyik szöveget kell átírni (find).');
  const r = await pt.pageItems(s.work, Number(op.page) || 1);
  let hit = pt.findRect(r.items, query);
  if (!hit && op.nth) {
    // ha többször szerepel, a hányadik előfordulás (1-től)
    const items = r.items; const q = pt.norm(query).toLowerCase();
    let joined = ''; const spans = [];
    for (const it of items) { const str = String(it.str || ''); if (joined && !/\s$/.test(joined) && !/^\s/.test(str)) joined += ' '; const start = joined.length; joined += str; spans.push({ it, start, end: joined.length }); }
    const low = joined.toLowerCase(); let pos = -1; let n = 0;
    while ((pos = low.indexOf(q, pos + 1)) >= 0) { n++; if (n === Math.max(1, Number(op.nth) || 1)) break; }
    if (pos >= 0) { const hitSpans = spans.filter((sp) => sp.end > pos && sp.start < pos + q.length); hit = pt.findRect(hitSpans.map((h) => h.it), query); }
  }
  if (!hit) throw new Error(`A régi szöveg nem található az oldalon: „${query}”. (Lehet, hogy beszkennelt PDF – ilyenkor előbb OCR kell.)`);
  // a csere a régi sor jobb széléig tördelve írható (a bekezdés újratördelése)
  try {
    const yMid = hit.y + hit.h / 2;
    let lineEnd = hit.x + hit.w;
    for (const it of r.items) {
      const b = it.box; if (!b) continue;
      if (b.y <= yMid && b.y + b.h >= yMid) lineEnd = Math.max(lineEnd, b.x + b.w);
    }
    if (lineEnd > hit.x + hit.w) { hit.w = Math.round((lineEnd - hit.x) * 100) / 100; hit.lineWidth = hit.w; }
  } catch (_) { /* ignore */ }
  return hit;
}
/** Egy protect művelet beállításai (jelszavak + jogosultsági zászlók) normalizálva. */
function securityFromProtectOp(op) {
  const user = String(op.userPassword || '');
  const owner = String(op.ownerPassword || '');
  if (!user && !owner) throw new Error('Adj meg legalább egy jelszót (userPassword vagy ownerPassword).');
  const p = op.permissions || {};
  const perm = {
    printing: p.printing === false ? false : (p.printing === 'lowResolution' ? 'lowResolution' : 'highResolution'),
    copying: p.copying !== false,
    modifying: p.modifying !== false,
    annotating: p.annotating !== false,
    fillingForms: p.fillingForms !== false,
    contentAccessibility: p.contentAccessibility !== false,
    documentAssembly: p.documentAssembly !== false
  };
  const algorithm = ['AES-256', 'AES-128'].includes(op.algorithm) ? op.algorithm : 'AES-256';
  return { userPassword: user, ownerPassword: owner, permissions: perm, algorithm };
}
/** A műveletek listájából az utolsó védelem-beállítás (protect / unprotect). */
function securityFromOps(ops) {
  let sec = null;
  for (const o of ops || []) {
    const t = String(o && o.type || '').toLowerCase();
    if (t === 'protect') { try { sec = securityFromProtectOp(o); } catch (_) { sec = null; } }
    else if (t === 'unprotect') sec = null;
  }
  return sec;
}
/** A kész (titkosítatlan) PDF titkosítása jelszóval és jogosultságokkal (AES-256 vagy AES-128). */
async function encryptBytes(bytes, sec) {
  const d = await PDFDocument.load(bytes, { updateMetadata: false });
  d.encrypt({
    userPassword: sec.userPassword || undefined,
    ownerPassword: sec.ownerPassword || sec.userPassword || undefined,
    permissions: sec.permissions || undefined,
    algorithm: sec.algorithm || 'AES-256'
  });
  return Buffer.from(await d.save({ useObjectStreams: true, addDefaultPage: false }));
}

/* ------------------------------ session létrehozása ------------------------------ */
async function open(filePath, opts = {}) {
  init();
  const abs = path.resolve(String(filePath || ''));
  if (!fs.existsSync(abs)) throw new Error('A PDF nem található: ' + abs);
  const stat = fs.statSync(abs);
  if (stat.size > 250 * 1024 * 1024) throw new Error('A PDF túl nagy a szerkesztőhöz (max 250 MB).');
  const src = fs.readFileSync(abs);
  let doc;
  try { doc = await PDFDocument.load(src, { ignoreEncryption: true, updateMetadata: false }); }
  catch (err) { throw new Error('A PDF nem nyitható meg (sérült vagy titkosított): ' + (err && err.message ? err.message : err)); }
  if (!doc.getPageCount()) throw new Error('A PDF-nek nincs oldala.');
  const id = crypto.randomBytes(8).toString('hex');
  // a legrégebbi munkamenetek bezárása, hogy ne nőjön a memória
  while (S.sessions.size >= S.maxSessions) { const first = S.sessions.keys().next().value; try { close(first); } catch (_) { S.sessions.delete(first); } }
  const dir = path.join(S.dir, id);
  fs.mkdirSync(dir, { recursive: true });
  const s = { id, srcPath: abs, name: path.basename(abs), dir, src, ops: [], redo: [], rev: 0, cache: null, cacheKey: '', pageCache: new Map(), thumbCache: new Map(), work: path.join(dir, 'work.pdf'), openedAt: nowMs(), dirty: false };
  s.security = null;
  S.sessions.set(id, s);
  const inf = await describe(s);
  return { ok: true, sessionId: id, name: s.name, path: abs, ...inf };
}
function close(id) {
  const s = S.sessions.get(id);
  if (!s) return { ok: true };
  try { fs.rmSync(s.dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  S.sessions.delete(id);
  return { ok: true };
}

/* ------------------------------ a művelet alkalmazása ------------------------------ */
async function applyOp(doc, op, s) {
  const count = doc.getPageCount();
  const t = String(op && op.type || '').toLowerCase();
  const fonts = s._fonts || (s._fonts = new Map());
  const pagesArg = (list) => {
    if (!Array.isArray(list) || !list.length) return null;
    return list.map((n) => pageIndex(s, n, doc.getPageCount()));
  };
  if (t === 'rotate') {
    const idx = pagesArg(op.pages) || [...Array(count).keys()];
    const deg = ((Math.round(Number(op.degrees ?? 90)) % 360) + 360) % 360;
    for (const i of idx) { const p = doc.getPage(i); p.setRotation(degrees((((p.getRotation().angle + deg) % 360) + 360) % 360)); }
    return `elforgatva ${deg}° (${idx.map((i) => i + 1).join(', ')}. oldal)`;
  }
  if (t === 'delete') {
    const idx = (pagesArg(op.pages) || []).sort((a, b) => b - a);
    if (!idx.length) throw new Error('Add meg, mely oldalak törlődjenek (pages).');
    if (idx.length >= count) throw new Error('Nem törölhető minden oldal (legalább egy maradjon).');
    for (const i of idx) doc.removePage(i);
    return `törölve: ${idx.map((i) => i + 1).sort((a, b) => a - b).join(', ')}. oldal`;
  }
  if (t === 'reorder') {
    const order = pagesArg(op.order || op.pages);
    if (!order || order.length !== count || new Set(order).size !== count) throw new Error(`Az új sorrendnek minden oldalt pontosan egyszer kell felsorolnia (1..${count}).`);
    const srcDoc = await PDFDocument.load(s.src, { ignoreEncryption: true, updateMetadata: false });
    // a már alkalmazott műveletek eredményét visszük át: az aktuális doc oldalait másoljuk át
    const out = await PDFDocument.create();
    out.registerFontkit && fontkit && out.registerFontkit(fontkit);
    const copied = await out.copyPages(doc, order);
    copied.forEach((p) => out.addPage(p));
    // a doc tartalmának cseréje: a hívó a visszaadott dokumentumot használja tovább
    s._replaceDoc = out;
    return 'oldalak új sorrendje: ' + order.map((i) => i + 1).join(', ');
  }
  if (t === 'duplicate') {
    const i = pageIndex(s, op.page || 1, count);
    const [copy] = await doc.copyPages(doc, [i]);
    const at = op.at !== undefined ? Math.max(0, Math.min(count, Number(op.at))) : i + 1;
    doc.insertPage(at, copy);
    return `${i + 1}. oldal megkettőzve`;
  }
  if (t === 'insert_blank') {
    const at = op.at !== undefined ? Math.max(0, Math.min(count, Number(op.at))) : count;
    const ref = doc.getPage(Math.max(0, Math.min(count - 1, at - 1)));
    const { VW, VH } = pageInfo(ref);
    const w = Number(op.width) || (Math.round(VW) || 595.28);
    const h = Number(op.height) || (Math.round(VH) || 841.89);
    doc.insertPage(at, [w, h]);
    return `üres oldal beszúrva (${at + 1}. hely)`;
  }
  if (t === 'insert_image') {
    const img = await embedImage(doc, op.image);
    const at = op.at !== undefined ? Math.max(0, Math.min(count, Number(op.at))) : count;
    const page = doc.insertPage(at, [img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    return `kép beszúrva új oldalként (${at + 1}. hely)`;
  }
  if (t === 'merge') {
    const file = String(op.file || '');
    if (!fs.existsSync(file)) throw new Error('Az egyesítendő PDF nem található: ' + file);
    const other = await PDFDocument.load(fs.readFileSync(file), { ignoreEncryption: true, updateMetadata: false });
    const indices = Array.isArray(op.pages) && op.pages.length ? op.pages.map((n) => pageIndex(s, n, other.getPageCount())) : [...Array(other.getPageCount()).keys()];
    const copied = await doc.copyPages(other, indices);
    let at = op.at !== undefined ? Math.max(0, Math.min(count, Number(op.at))) : count;
    for (const p of copied) doc.insertPage(at++, p);
    return `${copied.length} oldal hozzáfűzve (${path.basename(file)})`;
  }
  if (t === 'edit_text') {
    // Meglévő szöveg átírása a helyén: a régi szöveg helyét letakarjuk, és ugyanakkora
    // betűmérettel, a doboz szélességére újratördelve írjuk a helyére az újat.
    // A régi szöveg helyét (rect) a hívó előre kiszámolja a szövegrétegből (lásd resolveEdit).
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const r = op.rect || (op.x !== undefined ? { x: Number(op.x), y: Number(op.y), w: Number(op.w), h: Number(op.h) } : null);
    if (!r || !(Number(r.w) > 0) || !(Number(r.h) > 0)) throw new Error('A régi szöveg helye nem található. Add meg a find szöveget, vagy a x/y/w/h dobozt.');
    const pad = clamp(op.pad, 0, 24, 1.2);
    const bg = color(op.cover || op.background || '#ffffff', [1, 1, 1]);
    const pr = toPageRect(page, Number(r.x) - pad, Number(r.y) - pad, Number(r.w) + pad * 2, Number(r.h) + pad * 2);
    page.drawRectangle({ x: pr.x, y: pr.y, width: pr.w, height: pr.h, color: bg, opacity: clamp(op.coverOpacity, 0.5, 1, 1), borderWidth: 0 });
    const text = String(op.text == null ? '' : op.text);
    if (!text.trim()) return 'a régi szöveg letakarva (törölve)';
    const size = clamp(op.size, 4, 300, Number(r.size) || 11);
    const font = await embedFont(doc, op.font, fonts);
    const raw = fontkit ? text : fallbackSafe(text);
    const maxW = Math.max(8, Number(op.wrapWidth) || Number(r.w));
    const lineH = size * clamp(op.lineHeight, 0.9, 2.5, 1.22);
    const lines = wrapText(font, raw, size, maxW);
    const { rot } = pageInfo(page);
    for (let k = 0; k < lines.length; k++) {
      const p0 = toPagePoint(page, Number(r.x), Number(r.y) + k * lineH);
      const anchor = rot === 90 ? { x: p0.x, y: p0.y - size * 0.8 } : rot === 270 ? { x: p0.x + size * 0.8, y: p0.y } : { x: p0.x, y: p0.y - size * 0.8 };
      const o2 = { x: anchor.x, y: anchor.y, size, font, color: color(op.color, [0.07, 0.07, 0.07]), opacity: clamp(op.opacity, 0.05, 1, 1) };
      if (rot) o2.rotate = degrees(rot);
      if (lines[k]) page.drawText(lines[k], o2);
    }
    return `szöveg átírva a helyén (${lines.length} sor, ${Math.round(size * 10) / 10} pont)`;
  }
  if (t === 'protect') {
    const sec = securityFromProtectOp(op);
    s.security = sec;
    const perm = sec.permissions; const algorithm = sec.algorithm;
    return `jelszavas védelem bekapcsolva (${algorithm}${perm.printing === false ? ', nyomtatás tiltva' : ''}${perm.copying === false ? ', másolás tiltva' : ''}${perm.modifying === false ? ', szerkesztés tiltva' : ''})`;
  }
  if (t === 'unprotect') {
    s.security = null;
    return 'jelszavas védelem kikapcsolva';
  }
  if (t === 'text') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const text = String(op.text == null ? '' : op.text);
    if (!text.trim()) throw new Error('Üres szöveg.');
    const size = clamp(op.size, 4, 300, 12);
    const font = await embedFont(doc, op.font, fonts);
    const raw = fontkit ? text : fallbackSafe(text);
    const { rot } = pageInfo(page);
    const p0 = toPagePoint(page, Number(op.x) || 0, Number(op.y) || 0);
    // a szöveg alapvonala a látható doboz tetejétől kb. 0,8 × betűméret
    const anchor = rot === 90 ? { x: p0.x, y: p0.y - size * 0.8 } : rot === 270 ? { x: p0.x + size * 0.8, y: p0.y } : rot === 180 ? { x: p0.x, y: p0.y - size * 0.8 } : { x: p0.x, y: p0.y - size * 0.8 };
    const opts = { x: anchor.x, y: anchor.y, size, font, color: color(op.color, [0.1, 0.1, 0.1]), opacity: clamp(op.opacity, 0.05, 1, 1) };
    const r = textRotate(page); if (r) opts.rotate = r;
    const maxW = Number(op.maxWidth) || 0;
    if (maxW > 0) { opts.maxWidth = maxW; opts.lineHeight = size * clamp(op.lineHeight, 0.9, 3, 1.35); }
    else if (text.includes('\n')) { opts.lineHeight = size * clamp(op.lineHeight, 0.9, 3, 1.35); }
    page.drawText(raw, opts);
    return `szöveg a(z) ${i + 1}. oldalra: „${text.slice(0, 40)}”`;
  }
  if (t === 'image' || t === 'signature') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const img = await embedImage(doc, op.image);
    const r = toPageRect(page, Number(op.x) || 0, Number(op.y) || 0, Math.max(1, Number(op.w) || 100), Math.max(1, Number(op.h) || 100));
    const o = { x: r.x, y: r.y, width: r.w, height: r.h, opacity: clamp(op.opacity, 0.05, 1, 1) };
    const { rot } = pageInfo(page);
    // forgatott oldalon a kép is a látható tájolás szerint álljon
    if (rot) { o.rotate = degrees(rot); if (rot === 90) { o.x = r.x; o.y = r.y + r.h; } else if (rot === 270) { o.x = r.x + r.w; o.y = r.y; } else if (rot === 180) { o.x = r.x + r.w; o.y = r.y + r.h; } }
    page.drawImage(img, o);
    if (op.border) page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, borderColor: color(op.border, [0.5, 0.5, 0.5]), borderWidth: 0.6, opacity: 0 });
    return t === 'signature' ? `aláírás a(z) ${i + 1}. oldalra` : `kép a(z) ${i + 1}. oldalra`;
  }
  if (t === 'rect' || t === 'highlight' || t === 'note') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const r = toPageRect(page, Number(op.x) || 0, Number(op.y) || 0, Math.max(1, Number(op.w) || 40), Math.max(1, Number(op.h) || 20));
    if (t === 'highlight') {
      page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: color(op.color, [1, 0.93, 0.4]), opacity: clamp(op.opacity, 0.05, 1, 0.4) });
      return `kiemelés a(z) ${i + 1}. oldalon`;
    }
    if (t === 'note') {
      const text = String(op.text || '').trim();
      const size = clamp(op.size, 6, 72, 11);
      const font = await embedFont(doc, op.font || 'sans', fonts);
      page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: color(op.fill, [1, 0.95, 0.7]), borderColor: color(op.color, [0.85, 0.65, 0.1]), borderWidth: 1, opacity: 0.95 });
      if (text) {
        page.drawText(fontkit ? text : fallbackSafe(text), { x: r.x + 6, y: r.y + r.h - size - 5, size, font, color: color([40, 30, 10]), maxWidth: Math.max(10, r.w - 12), lineHeight: size * 1.3, opacity: 1 });
      }
      return `megjegyzés a(z) ${i + 1}. oldalon`;
    }
    const fill = op.fill !== false;
    page.drawRectangle({
      x: r.x, y: r.y, width: r.w, height: r.h,
      color: fill ? color(op.color, [0.2, 0.45, 0.8]) : undefined,
      borderColor: color(op.border || op.color, [0.2, 0.45, 0.8]), borderWidth: clamp(op.thickness, 0.3, 40, 2),
      opacity: fill ? clamp(op.opacity, 0.05, 1, 1) : 0, borderOpacity: clamp(op.opacity, 0.05, 1, 1)
    });
    return `téglalap a(z) ${i + 1}. oldalon`;
  }
  if (t === 'ellipse') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const r = toPageRect(page, Number(op.x) || 0, Number(op.y) || 0, Math.max(1, Number(op.w) || 40), Math.max(1, Number(op.h) || 40));
    const fill = op.fill !== false;
    page.drawEllipse({ x: r.x + r.w / 2, y: r.y + r.h / 2, xScale: r.w / 2, yScale: r.h / 2, color: fill ? color(op.color, [0.2, 0.45, 0.8]) : undefined, borderColor: color(op.border || op.color, [0.2, 0.45, 0.8]), borderWidth: clamp(op.thickness, 0.3, 40, 2), opacity: fill ? clamp(op.opacity, 0.05, 1, 1) : 0, borderOpacity: clamp(op.opacity, 0.05, 1, 1) });
    return `ellipszis a(z) ${i + 1}. oldalon`;
  }
  if (t === 'line') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const a = toPagePoint(page, Number(op.x1) || 0, Number(op.y1) || 0);
    const b = toPagePoint(page, Number(op.x2) || 0, Number(op.y2) || 0);
    page.drawLine({ start: a, end: b, thickness: clamp(op.thickness, 0.3, 40, 2), color: color(op.color, [0.15, 0.15, 0.15]), opacity: clamp(op.opacity, 0.05, 1, 1) });
    return `vonal a(z) ${i + 1}. oldalon`;
  }
  if (t === 'freehand') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const pts = Array.isArray(op.points) ? op.points : [];
    if (pts.length < 2) throw new Error('A rajzhoz legalább két pont kell.');
    const c = color(op.color, [0.9, 0.2, 0.2]); const th = clamp(op.thickness, 0.3, 40, 2); const op2 = clamp(op.opacity, 0.05, 1, 1);
    for (let k = 1; k < pts.length; k++) {
      const a = toPagePoint(page, Number(pts[k - 1][0]) || 0, Number(pts[k - 1][1]) || 0);
      const b = toPagePoint(page, Number(pts[k][0]) || 0, Number(pts[k][1]) || 0);
      page.drawLine({ start: a, end: b, thickness: th, color: c, opacity: op2, lineCap: 1 });
    }
    return `rajz a(z) ${i + 1}. oldalon`;
  }
  if (t === 'stamp') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const text = String(op.text || 'JÓVÁHAGYVA').slice(0, 60);
    const size = clamp(op.size, 8, 200, 28);
    const font = await embedFont(doc, op.font || 'sansb', fonts);
    const c = color(op.color, [0.78, 0.12, 0.12]);
    const r = toPageRect(page, Number(op.x) || 0, Number(op.y) || 0, Math.max(40, Number(op.w) || (size * text.length * 0.62 + 24)), Math.max(20, Number(op.h) || (size * 1.7)));
    const { rot } = pageInfo(page);
    const deg = (Number(op.angle) || -12) + rot;
    page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, borderColor: c, borderWidth: 2.2, opacity: 0, borderOpacity: clamp(op.opacity, 0.1, 1, 0.85), rotate: degrees(deg) });
    const tw = font.widthOfTextAtSize(fontkit ? text : fallbackSafe(text), size);
    const cx = r.x + r.w / 2; const cy = r.y + r.h / 2;
    const rad = (deg * Math.PI) / 180;
    page.drawText(fontkit ? text : fallbackSafe(text), { x: cx - (tw / 2) * Math.cos(rad) + (size / 2) * Math.sin(rad), y: cy - (tw / 2) * Math.sin(rad) - (size / 2) * Math.cos(rad), size, font, color: c, opacity: clamp(op.opacity, 0.1, 1, 0.85), rotate: degrees(deg) });
    return `pecsét a(z) ${i + 1}. oldalra: „${text}”`;
  }
  if (t === 'watermark') {
    const text = String(op.text || '').trim();
    if (!text) throw new Error('Add meg a vízjel szövegét (text).');
    const font = await embedFont(doc, op.font || 'sansb', fonts);
    const size = clamp(op.size, 6, 300, 54);
    const raw = fontkit ? text : fallbackSafe(text);
    const c = color(op.color, [0.55, 0.55, 0.55]);
    const o = clamp(op.opacity, 0.02, 1, 0.18);
    const pages = pagesArg(op.pages) || [...Array(count).keys()];
    for (const i of pages) {
      const p = doc.getPage(i); const { VW, VH } = pageInfo(p);
      const tw = font.widthOfTextAtSize(raw, size);
      const angle = (Number(op.angle) || 45);
      const rad = (angle * Math.PI) / 180;
      const cx = VW / 2; const cy = VH / 2;
      // a látható közepet oldal-koordinátára képezzük
      const center = toPagePoint(p, cx, cy);
      p.drawText(raw, { x: center.x - (tw / 2) * Math.cos(rad) + (size / 2) * Math.sin(rad), y: center.y - (tw / 2) * Math.sin(rad) - (size / 2) * Math.cos(rad), size, font, color: c, opacity: o, rotate: degrees(angle + pageInfo(p).rot) });
    }
    return `vízjel minden oldalra: „${text.slice(0, 40)}”`;
  }
  if (t === 'pagenumbers') {
    const font = await embedFont(doc, op.font || 'sans', fonts);
    const size = clamp(op.size, 5, 60, 10);
    const c = color(op.color, [0.25, 0.25, 0.25]);
    const pos = ['bottom-center', 'bottom-right', 'bottom-left', 'top-center', 'top-right', 'top-left'].includes(op.position) ? op.position : 'bottom-center';
    const start = Math.max(0, Number(op.start) || 1);
    const total = count;
    const fmt = String(op.format || '{n} / {total}');
    const margin = clamp(op.margin, 8, 120, 28);
    for (let i = 0; i < total; i++) {
      const p = doc.getPage(i); const { VW, VH, rot } = pageInfo(p);
      const txt = (op.onlyIf ? '' : '') + fmt.replace(/\{n\}/g, String(i + start)).replace(/\{total\}/g, String(total + start - 1));
      if (!txt.trim()) continue;
      const raw = fontkit ? txt : fallbackSafe(txt);
      const tw = font.widthOfTextAtSize(raw, size);
      const u = pos.endsWith('left') ? margin : pos.endsWith('right') ? VW - margin - tw : (VW - tw) / 2;
      const v = pos.startsWith('top') ? margin : VH - margin - size;
      const pt = toPagePoint(p, u, v + size * 0.8);
      const o = { x: pt.x, y: pt.y, size, font, color: c, opacity: 0.9 };
      if (rot) o.rotate = degrees(rot);
      p.drawText(raw, o);
    }
    return `oldalszámok (${fmt})`;
  }
  if (t === 'headerfooter') {
    const font = await embedFont(doc, op.font || 'sans', fonts);
    const size = clamp(op.size, 5, 40, 9);
    const c = color(op.color, [0.35, 0.35, 0.35]);
    const margin = clamp(op.margin, 8, 120, 26);
    const head = String(op.header || ''); const foot = String(op.footer || '');
    if (!head.trim() && !foot.trim()) throw new Error('Adj meg fejléc- vagy láblécszöveget.');
    const total = count;
    for (let i = 0; i < total; i++) {
      const p = doc.getPage(i); const { VW, VH, rot } = pageInfo(p);
      const rep = (txt, top) => {
        const s2 = txt.replace(/\{n\}/g, String(i + 1)).replace(/\{total\}/g, String(total)).replace(/\{date\}/g, new Date().toLocaleDateString('hu-HU')).replace(/\{title\}/g, op.title || '');
        if (!s2.trim()) return;
        const raw = fontkit ? s2 : fallbackSafe(s2);
        const tw = font.widthOfTextAtSize(raw, size);
        const u = (VW - tw) / 2;
        const v = top ? margin : VH - margin - size;
        const pt = toPagePoint(p, u, v + size * 0.8);
        const o = { x: pt.x, y: pt.y, size, font, color: c, opacity: 0.9 };
        if (rot) o.rotate = degrees(rot);
        p.drawText(raw, o);
      };
      if (head.trim()) rep(head, true);
      if (foot.trim()) rep(foot, false);
    }
    return `fejléc/lábléc minden oldalra`;
  }
  if (t === 'redact') {
    const i = pageIndex(s, op.page || 1, count);
    const rects = Array.isArray(op.rects) ? op.rects : (op.rect ? [op.rect] : []);
    if (!rects.length) throw new Error('Add meg a kitakarandó területet (rects: [[x,y,w,h], …]).');
    // az oldal képként jelenik meg újra → az alatta lévő szöveg ténylegesen eltűnik
    const one = await PDFDocument.create();
    const [copied] = await one.copyPages(doc, [i]);
    one.addPage(copied);
    const png = await renderDocPage(one, 0, clamp(op.scale, 1, 4, 2));
    const img = await doc.embedPng(png);
    const old = doc.getPage(i);
    const { W, H, rot } = pageInfo(old);
    const newPage = doc.insertPage(i, [W, H]);
    newPage.setRotation(degrees(rot));
    newPage.drawImage(img, { x: 0, y: 0, width: W, height: H });
    doc.removePage(i + 1);
    const pg = doc.getPage(i);
    for (const r of rects) {
      const rr = toPageRect(pg, Number(r[0]) || 0, Number(r[1]) || 0, Math.max(1, Number(r[2]) || 10), Math.max(1, Number(r[3]) || 10));
      pg.drawRectangle({ x: rr.x, y: rr.y, width: rr.w, height: rr.h, color: rgb(0, 0, 0), opacity: 1 });
    }
    return `${i + 1}. oldal kitakarva (${rects.length} terület, a szöveg eltávolítva)`;
  }
  if (t === 'form_fill') {
    const form = doc.getForm();
    const fields = form.getFields();
    if (!fields.length) throw new Error('Ebben a PDF-ben nincsenek űrlapmezők.');
    const values = op.fields && typeof op.fields === 'object' ? op.fields : {};
    let n = 0; const missing = [];
    for (const [name, val] of Object.entries(values)) {
      const f = fields.find((x) => x.getName() === name);
      if (!f) { missing.push(name); continue; }
      const kind = f.constructor && f.constructor.name;
      if (kind === 'PDFTextField') f.setText(val == null ? '' : String(val));
      else if (kind === 'PDFCheckBox') { if (val === true || val === 'true' || val === '1' || val === 'igen') f.check(); else f.uncheck(); }
      else if (kind === 'PDFRadioGroup' || kind === 'PDFDropdown' || kind === 'PDFOptionList') f.select(String(val));
      else { missing.push(name); continue; }
      n++;
    }
    if (!n) throw new Error('Egyetlen mező sem lett kitöltve' + (missing.length ? ` (ismeretlen: ${missing.join(', ')})` : '') + '.');
    return `${n} űrlapmező kitöltve`;
  }
  if (t === 'form_flatten') {
    const form = doc.getForm();
    try { const f = await embedFont(doc, 'sans', s._fonts || fonts); form.updateFieldAppearances(f); } catch (_) { /* ignore */ }
    form.flatten();
    return 'az űrlapmezők véglegesítve (már nem szerkeszthetők)';
  }
  if (t === 'form_add') {
    const i = pageIndex(s, op.page || 1, count);
    const page = doc.getPage(i);
    const form = doc.getForm();
    const name = String(op.name || '').trim();
    if (!name) throw new Error('Adj nevet az új űrlapmezőnek (name).');
    if (form.getFields().some((f) => f.getName() === name)) throw new Error('Már van ilyen nevű űrlapmező: ' + name);
    const r = toPageRect(page, Number(op.x) || 0, Number(op.y) || 0, Math.max(12, Number(op.w) || 160), Math.max(10, Number(op.h) || 24));
    const { rot } = pageInfo(page);
    const rotOpt = rot ? { rotate: degrees(rot) } : {};
    if (String(op.kind || 'text') === 'checkbox') {
      const cb = form.createCheckBox(name);
      cb.addToPage(page, { x: r.x, y: r.y, width: r.w, height: r.h, ...rotOpt });
      if (op.value === true || op.value === 'true' || op.value === '1') cb.check();
    } else {
      const tf = form.createTextField(name);
      if (op.value !== undefined && op.value !== null && op.value !== '') tf.setText(String(op.value));
      tf.addToPage(page, { x: r.x, y: r.y, width: r.w, height: r.h, ...rotOpt });
    }
    return `űrlapmező létrehozva: ${name} (${i + 1}. oldal)`;
  }
  if (t === 'meta') {
    const m = op.meta && typeof op.meta === 'object' ? op.meta : {};
    if (op.remove) {
      doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setProducer(''); doc.setCreator('');
      return 'metaadatok törölve';
    }
    if (m.title !== undefined) doc.setTitle(String(m.title || ''));
    if (m.author !== undefined) doc.setAuthor(String(m.author || ''));
    if (m.subject !== undefined) doc.setSubject(String(m.subject || ''));
    if (m.keywords !== undefined) doc.setKeywords(Array.isArray(m.keywords) ? m.keywords.map(String) : String(m.keywords || '').split(/[,;]+/).map((x) => x.trim()).filter(Boolean));
    if (m.creator !== undefined) doc.setCreator(String(m.creator || ''));
    if (m.producer !== undefined) doc.setProducer(String(m.producer || ''));
    return 'metaadatok mentve';
  }
  if (t === 'compress') {
    return 'tömörítés (a PDF kisebb objektumszerkezettel mentődik)';
  }
  throw new Error(`Ismeretlen PDF-művelet: ${op && op.type}. Használható: rotate, delete, reorder, duplicate, insert_blank, insert_image, merge, extract, text, image, rect, ellipse, line, freehand, highlight, note, stamp, signature, watermark, pagenumbers, headerfooter, redact, form_fill, form_flatten, meta, compress.`);
}

/* ------------------------------ materializálás ------------------------------ */
/* Az űrlapmezők kinézetét a pdf-lib alapból beépített Helveticával rajzolja, ami nem tud
 * magyar ékezetet (ő, ű) – ilyenkor „WinAnsi cannot encode” hibával elszállna a mentés.
 * Ezért a mezők megjelenését a beágyazott DejaVu betűtípussal frissítjük, és úgy mentünk,
 * hogy a pdf-lib ne próbálja újra Helveticával. */
async function saveDocBytes(doc, cache) {
  let upd = true;
  try {
    const form = doc.getForm();
    if (form.getFields().length) {
      const f = await embedFont(doc, 'sans', cache || new Map());
      form.updateFieldAppearances(f);
      upd = false;
    }
  } catch (_) { upd = true; }
  try {
    return Buffer.from(await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: upd }));
  } catch (_) {
    return Buffer.from(await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }));
  }
}
async function materialize(s) {
  const key = String(s.rev) + ':' + s.ops.length;
  if (s.cache && s.cacheKey === key) return s.cache;
  s._fonts = new Map();
  let doc = await PDFDocument.load(s.src, { ignoreEncryption: true, updateMetadata: false });
  if (fontkit) { try { doc.registerFontkit(fontkit); } catch (_) { /* ignore */ } }
  for (let k = 0; k < s.ops.length; k++) {
    const op = s.ops[k];
    try { await applyOp(doc, op, s); } catch (err) { throw new Error(`A(z) ${k + 1}. művelet (${op && op.type}) nem alkalmazható: ${err.message}`); }
    if (s._replaceDoc) { doc = s._replaceDoc; s._replaceDoc = null; }
  }
  const bytes = await saveDocBytes(doc, s._fonts);
  s.cache = bytes; s.cacheKey = key;
  try { fs.writeFileSync(s.work, bytes); } catch (_) { /* ignore */ }
  s._doc = doc;
  return bytes;
}

/* 0.6.1: a szerkesztett PDF kimenete base64-ben (megosztáshoz, legfeljebb maxBytes). */
async function bytesOf(id, maxBytes = 4000000) {
  const s = session(id);
  let bytes = await materialize(s);
  if (s.security && s.security.password) { try { bytes = await encryptBytes(bytes, s.security); } catch (_) { /* ignore */ } }
  if (bytes.length > maxBytes) return { ok: false, tooBig: true, bytes: bytes.length, error: `A PDF nagyobb a megosztható méretnél (${(bytes.length / 1048576).toFixed(1)} MB > ${(maxBytes / 1048576).toFixed(0)} MB): a tartalma nem utazik a szobában, csak a név és a megjegyzések.` };
  return { ok: true, base64: bytes.toString('base64'), bytes: bytes.length, name: s.name, pages: s._doc ? s._doc.getPageCount() : null };
}
/* ------------------------------ leírás (oldalak, űrlap, meta) ------------------------------ */
async function describe(sOrId) {
  const s = typeof sOrId === 'string' ? session(sOrId) : sOrId;
  const doc = s._doc || await PDFDocument.load(s.src, { ignoreEncryption: true, updateMetadata: false });
  const pages = [];
  for (let i = 0; i < doc.getPageCount(); i++) {
    const p = doc.getPage(i); const inf = pageInfo(p);
    pages.push({ n: i + 1, w: Math.round(inf.VW * 100) / 100, h: Math.round(inf.VH * 100) / 100, rot: inf.rot });
  }
  let fields = [];
  try {
    fields = doc.getForm().getFields().map((f) => {
      const kind = f.constructor && f.constructor.name;
      const type = kind === 'PDFTextField' ? 'text' : kind === 'PDFCheckBox' ? 'checkbox' : kind === 'PDFRadioGroup' ? 'radio' : kind === 'PDFDropdown' ? 'dropdown' : kind === 'PDFOptionList' ? 'list' : 'other';
      const o = { name: f.getName(), type };
      try { if (type === 'text') o.value = f.getText() || ''; } catch (_) { /* ignore */ }
      try { if (type === 'checkbox') o.value = f.isChecked(); } catch (_) { /* ignore */ }
      try { if (type === 'radio' || type === 'dropdown' || type === 'list') o.options = f.getOptions(); } catch (_) { /* ignore */ }
      try { if (type === 'radio') o.value = f.getSelected() || ''; } catch (_) { /* ignore */ }
      try { if (type === 'dropdown' || type === 'list') o.value = (f.getSelected() || [])[0] || ''; } catch (_) { /* ignore */ }
      return o;
    });
  } catch (_) { fields = []; }
  let meta = {};
  try {
    meta = { title: doc.getTitle() || '', author: doc.getAuthor() || '', subject: doc.getSubject() || '', keywords: (doc.getKeywords() || ''), creator: doc.getCreator() || '', producer: doc.getProducer() || '', pages: doc.getPageCount() };
  } catch (_) { meta = { pages: doc.getPageCount() }; }
  let textChars = 0;
  try { textChars = String(require('./docparse').extractPdf(s.src) || '').length; } catch (_) { textChars = 0; }
  // a már alkalmazott műveletek rövid listája (előzmények, megjegyzés-lista) – képadat nélkül
  const opList = (s.ops || []).map((o) => ({
    type: String(o.type || ''), page: o.page || null, pages: Array.isArray(o.pages) ? o.pages : null,
    text: typeof o.text === 'string' ? o.text.slice(0, 200) : '', name: typeof o.name === 'string' ? o.name : ''
  }));
  const secInfo = s.security ? { printing: s.security.permissions.printing, copying: s.security.permissions.copying, modifying: s.security.permissions.modifying, algorithm: s.security.algorithm, hasUserPassword: !!s.security.userPassword, hasOwnerPassword: !!s.security.ownerPassword } : null;
  return { pages, count: pages.length, fields, meta, textChars, scanned: textChars < 20, fonts: FONTS, fontsEmbedded: !!fontkit && !!fontBytes('sans'), opList, name: s.name, path: s.srcPath, protected: !!s.security, security: secInfo };
}

/* ------------------------------ renderelés ------------------------------ */
async function renderDocPage(doc, index, scale) {
  const mod = await import('pdf-to-img');
  const one = await PDFDocument.create();
  const [p] = await one.copyPages(doc, [index]);
  one.addPage(p);
  const bytes = Buffer.from(await one.save({ useObjectStreams: false }));
  const tmp = path.join(os.tmpdir(), `treeai-pfs-${process.pid}-${crypto.randomBytes(4).toString('hex')}.pdf`);
  fs.writeFileSync(tmp, bytes);
  try {
    const docImg = await mod.pdf(tmp, { scale });
    for await (const page of docImg) { return Buffer.from(page); }
    throw new Error('Nem sikerült az oldal renderelése.');
  } finally { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
}
function cacheKey(s, i, scale) { return `${s.rev}:${s.ops.length}:${i}:${scale}`; }
async function render(id, pageNo, scale) {
  const s = session(id);
  await materialize(s);
  const doc = s._doc;
  const i = pageIndex(s, pageNo || 1, doc.getPageCount());
  const sc = clamp(scale, 0.2, 4, 1.5);
  const key = cacheKey(s, i, sc);
  if (s.pageCache.has(key)) return { ok: true, page: i + 1, scale: sc, dataUrl: s.pageCache.get(key), cached: true };
  const png = await renderDocPage(doc, i, sc);
  const dataUrl = 'data:image/png;base64,' + png.toString('base64');
  if (s.pageCache.size > 12) s.pageCache.clear();
  s.pageCache.set(key, dataUrl);
  return { ok: true, page: i + 1, scale: sc, dataUrl };
}

/* ------------------------------ műveletek, visszavonás ------------------------------ */
async function apply(id, op) {
  const s = session(id);
  if (!op || typeof op !== 'object') throw new Error('Hiányzó művelet.');
  const o = { ...op };
  // aliasok: a leírásban/űrlapon width, height, kind is szerepelhet, a motor w, h, kind mezőt vár
  if (o.w === undefined && o.width !== undefined) o.w = o.width;
  if (o.h === undefined && o.height !== undefined) o.h = o.height;
  if (String(o.type).toLowerCase() === 'form_add' && o.kind === undefined && o.fieldType !== undefined) o.kind = o.fieldType;
  // az 'extract' nem módosítja a dokumentumot: külön fájlba ment
  if (String(o.type).toLowerCase() === 'extract') return extractToFile(id, o.pages, o.out, o.remove);
  // 0.6.1: a meg nem lévő szöveg helyét a szövegrétegből számoljuk ki (és a műveletbe mentjük)
  if (String(o.type).toLowerCase() === 'edit_text' && !o.rect) {
    if (o.find || o.oldText || o.search) o.rect = await resolveEditRect(s, o);
    else if (o.x !== undefined && o.w !== undefined) o.rect = { x: Number(o.x), y: Number(o.y), w: Number(o.w), h: Number(o.h || (Number(o.size) || 11) * 1.05), size: Number(o.size) || 11 };
    if (o.size === undefined && o.rect && o.rect.size) o.size = o.rect.size;
  }
  // ellenőrzés: egy próba-dokumentumon alkalmazzuk, mielőtt a munkamenetbe vesszük
  const probe = await PDFDocument.load(await materialize(s), { ignoreEncryption: true, updateMetadata: false });
  if (fontkit) { try { probe.registerFontkit(fontkit); } catch (_) { /* ignore */ } }
  const sProbe = { ...s, _fonts: new Map(), src: s.src, security: s.security || null };
  let log = '';
  try { log = await applyOp(probe, o, sProbe); } catch (err) { throw new Error(err.message); }
  s.ops.push(o);
  s.redo = [];
  if (sProbe.security !== undefined) s.security = sProbe.security || null;
  s.rev++;
  s.cache = null; s.pageCache.clear(); s.dirty = true;
  const doc = s._replaceDoc || probe;
  s._replaceDoc = null;
  s._doc = doc;
  s.cache = await saveDocBytes(doc, sProbe._fonts);
  s.cacheKey = String(s.rev) + ':' + s.ops.length;
  try { fs.writeFileSync(s.work, s.cache); } catch (_) { /* ignore */ }
  const inf = await describe(s);
  return { ok: true, log, sessionId: s.id, ...inf, ops: s.ops.length, canUndo: s.ops.length > 0, canRedo: s.redo.length > 0, dirty: s.dirty };
}
async function undo(id) {
  const s = session(id);
  if (!s.ops.length) return { ok: true, noop: true, ops: 0, canUndo: false, canRedo: s.redo.length > 0 };
  const op = s.ops.pop(); s.redo.push(op);
  s.security = securityFromOps(s.ops);
  s.rev++; s.cache = null; s.pageCache.clear(); s.dirty = true;
  await materialize(s);
  const inf = await describe(s);
  return { ok: true, undone: op.type, sessionId: s.id, ...inf, ops: s.ops.length, canUndo: s.ops.length > 0, canRedo: true, dirty: s.dirty };
}
async function redo(id) {
  const s = session(id);
  if (!s.redo.length) return { ok: true, noop: true, ops: s.ops.length, canUndo: s.ops.length > 0, canRedo: false };
  const op = s.redo.pop();
  s.ops.push(op);
  s.security = securityFromOps(s.ops);
  s.rev++; s.cache = null; s.pageCache.clear(); s.dirty = true;
  await materialize(s);
  const inf = await describe(s);
  return { ok: true, redone: op.type, sessionId: s.id, ...inf, ops: s.ops.length, canUndo: true, canRedo: s.redo.length > 0, dirty: s.dirty };
}
async function reset(id) {
  const s = session(id);
  s.ops = []; s.redo = []; s.security = null; s.rev++; s.cache = null; s.pageCache.clear(); s.dirty = false;
  await materialize(s);
  const inf = await describe(s);
  return { ok: true, sessionId: s.id, ...inf, ops: 0, canUndo: false, canRedo: false, dirty: false };
}

/* ------------------------------ mentés, kinyerés, egyesítés ------------------------------ */
async function save(id, outPath, opts = {}) {
  const s = session(id);
  let bytes = await materialize(s);
  const prot = !!s.security && opts.protect !== false;
  if (prot) {
    try { bytes = await encryptBytes(bytes, s.security); }
    catch (err) { throw new Error('A jelszavas mentés nem sikerült: ' + (err && err.message ? err.message : err)); }
  }
  const target = outPath ? path.resolve(String(outPath)) : s.srcPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // 0.6.0: belső célra (szétvágás, konvertálás, egyesítés) készült ideiglenes másolat: a megnyitott
  // dokumentum neve/útvonala nem változik, csak a kért fájl íródik ki.
  if (opts.copy) {
    fs.writeFileSync(target, bytes);
    return { ok: true, path: target, bytes: bytes.length, name: s.name, sessionId: s.id, pages: s._doc ? s._doc.getPageCount() : null, copy: true, protected: prot };
  }
  // ha a megnyitott fájlba mentünk, előbb biztonsági másolat készül az eredeti állapotról
  if (target === s.srcPath && opts.backup !== false) {
    try {
      const bak = path.join(s.dir, 'eredeti-' + s.name);
      if (!fs.existsSync(bak)) fs.writeFileSync(bak, s.src);
    } catch (_) { /* ignore */ }
  }
  fs.writeFileSync(target, bytes);
  if (target === s.srcPath) { s.dirty = false; }
  else { s.srcPath = target; s.name = path.basename(target); s.dirty = false; }
  s.rev++;
  // titkosított kimenet soha nem kerül a belső (titkosítatlan) gyorsítótárba
  if (!prot) { s.cache = bytes; s.cacheKey = String(s.rev) + ':' + s.ops.length; } else { s.cache = null; s.cacheKey = ''; }
  return { ok: true, path: target, bytes: bytes.length, name: s.name, sessionId: s.id, pages: s._doc ? s._doc.getPageCount() : null, protected: prot };
}
/** Oldalak kinyerése külön PDF-fájlba (nem módosítja a megnyitott dokumentumot). */
async function extractToFile(id, pages, outPath, removeAfter) {
  const s = session(id);
  const doc = s._doc || await PDFDocument.load(await materialize(s), { ignoreEncryption: true, updateMetadata: false });
  const count = doc.getPageCount();
  const idx = (Array.isArray(pages) && pages.length ? pages : [...Array(count).keys()].map((i) => i + 1)).map((n) => pageIndex(s, n, count));
  const out = await PDFDocument.create();
  const copied = await out.copyPages(doc, idx);
  copied.forEach((p) => out.addPage(p));
  const target = path.resolve(String(outPath || path.join(path.dirname(s.srcPath), s.name.replace(/\.pdf$/i, '') + `-kinyert-${idx.length}oldal.pdf`)));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const bytes = Buffer.from(await out.save({ useObjectStreams: true }));
  fs.writeFileSync(target, bytes);
  const res = { ok: true, path: target, pages: idx.length, bytes: bytes.length };
  if (removeAfter) {
    if (idx.length >= count) throw new Error('Nem törölhető minden oldal.');
    const r = await apply(id, { type: 'delete', pages: idx.map((i) => i + 1) });
    return { ...res, session: r };
  }
  return res;
}
/** Két (vagy több) PDF egyesítése új fájlba. */
async function mergeFiles(files, outPath) {
  if (!Array.isArray(files) || files.length < 2) throw new Error('Legalább két PDF kell az egyesítéshez.');
  const out = await PDFDocument.create();
  let n = 0;
  for (const f of files) {
    const abs = path.resolve(String(f || ''));
    if (!fs.existsSync(abs)) throw new Error('Nem található: ' + abs);
    const d = await PDFDocument.load(fs.readFileSync(abs), { ignoreEncryption: true, updateMetadata: false });
    const copied = await out.copyPages(d, d.getPageIndices());
    copied.forEach((p) => out.addPage(p));
    n += copied.length;
  }
  const target = path.resolve(String(outPath || path.join(path.dirname(String(files[0])), 'egyesitett.pdf')));
  const bytes = Buffer.from(await out.save({ useObjectStreams: true }));
  fs.writeFileSync(target, bytes);
  return { ok: true, path: target, pages: n, bytes: bytes.length };
}
/** Szétvágás: minden megadott oldal (vagy oldalpár) külön fájlba. */
async function splitFile(file, outDir, opts = {}) {
  const abs = path.resolve(String(file || ''));
  const doc = await PDFDocument.load(fs.readFileSync(abs), { ignoreEncryption: true, updateMetadata: false });
  const count = doc.getPageCount();
  const dir = path.resolve(String(outDir || path.join(path.dirname(abs), path.basename(abs, '.pdf') + '-darabok')));
  fs.mkdirSync(dir, { recursive: true });
  const groups = Array.isArray(opts.groups) && opts.groups.length ? opts.groups : [...Array(count).keys()].map((i) => [i + 1]);
  const out = [];
  const base = path.basename(abs, '.pdf');
  for (let g = 0; g < groups.length; g++) {
    const idx = (Array.isArray(groups[g]) ? groups[g] : [groups[g]]).map((n) => { const i = Number(n) - 1; if (!Number.isInteger(i) || i < 0 || i >= count) throw new Error(`Nincs ${n}. oldal.`); return i; });
    const one = await PDFDocument.create();
    const copied = await one.copyPages(doc, idx);
    copied.forEach((p) => one.addPage(p));
    const f = path.join(dir, `${base}-${String(g + 1).padStart(2, '0')}.pdf`);
    fs.writeFileSync(f, Buffer.from(await one.save({ useObjectStreams: true })));
    out.push(f);
  }
  return { ok: true, dir, files: out, count: out.length };
}

/* ------------------------------ szöveg, keresés, OCR ------------------------------ */
async function texts(id, maxPages = 400) {
  const s = session(id);
  await materialize(s);
  const pe = require('./pdfedit');
  const r = await pe.pageTexts(s.work, maxPages);
  return { ok: true, pages: r.pages, texts: r.texts, limited: r.limited };
}
async function search(id, query) {
  const q = String(query || '').trim();
  if (!q) throw new Error('Adj meg keresett szöveget.');
  const t = await texts(id);
  const needle = q.toLowerCase();
  const hits = [];
  for (let i = 0; i < t.texts.length; i++) {
    const text = t.texts[i] || '';
    const low = text.toLowerCase();
    let pos = low.indexOf(needle); let c = 0;
    while (pos >= 0 && c < 20) {
      hits.push({ page: i + 1, index: pos, context: text.slice(Math.max(0, pos - 40), pos + needle.length + 60).replace(/\s+/g, ' ') });
      pos = low.indexOf(needle, pos + needle.length); c++;
    }
  }
  return { ok: true, query: q, hits, pages: t.pages };
}
async function ocr(id, opts = {}) {
  const s = session(id);
  await materialize(s);
  const ocrMod = require('./ocr');
  const lang = opts.lang || 'hun+eng';
  if (opts.page) {
    const doc = s._doc; const i = pageIndex(s, opts.page, doc.getPageCount());
    const one = await PDFDocument.create(); const [p] = await one.copyPages(doc, [i]); one.addPage(p);
    const tmp = path.join(s.dir, `ocr-${i + 1}.pdf`);
    fs.writeFileSync(tmp, Buffer.from(await one.save({ useObjectStreams: false })));
    const r = await ocrMod.recognizePdf(tmp, { lang, maxPages: 1 });
    return { ok: true, page: i + 1, text: r.text, confidence: r.confidence, lang: r.lang };
  }
  const r = await ocrMod.recognizePdf(s.work, { lang, maxPages: clamp(opts.maxPages, 1, 60, 12) });
  return { ok: true, text: r.text, confidence: r.confidence, pages: r.pages, lang: r.lang };
}

/** Egy oldal szövegdarabjai a helyükkel (a felület innen rajzolja a kattintható szöveg-dobozokat). */
async function textItems(id, pageNo = 1) {
  const s = session(id);
  await materialize(s);
  const pt = require('./pdftext');
  const r = await pt.pageItems(s.work, Number(pageNo) || 1);
  return { ok: true, page: Number(pageNo) || 1, width: r.width, height: r.height, rotation: r.rotation, items: r.items.map((i) => ({ str: i.str, x: i.box.x, y: i.box.y, w: i.box.w, h: i.box.h, size: i.size })) };
}
module.exports = {
  init, open, close, apply, undo, redo, reset, save, render, describe, texts, search, ocr, textItems, bytesOf,
  extractToFile, mergeFiles, splitFile, applyOp, pageInfo, toPagePoint, toPageRect, FONTS, FONT_FILES, color,
  securityFromProtectOp
};
