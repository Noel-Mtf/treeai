'use strict';
/*
 * TreeAI – Fájlmegnyitó (0.3.4)
 * -----------------------------
 * A „Fájlok” panel belépője: bármilyen fájlt meg lehet nyitni a TreeAI-val, a gépen vagy
 * a telefonon (Androidon a saját modulja). A szöveg/kód a „+ File” szerkesztőbe kerül,
 * a többi formátumhoz saját nézet tartozik:
 *
 *   kép (png/jpg/gif/webp/heic/ico/svg) · PDF · dokumentum (docx/doc/rtf/odt)
 *   táblázat (xlsx/xls/csv) · prezentáció (pptx) · hang/videó · archívum (zip/rar/7z)
 *
 * A megnyitott fájlok a főfolyamatban élnek, így az AI eszközök (editor_list/editor_read/
 * editor_edit/editor_write/editor_save) ugyanazt a példányt látják, amit a felhasználó.
 * Minden szerkeszthető formátum helyben szerkeszthető és menthető; archívumot mappákkal
 * együtt lehet kibontani egy kijelölt helyre.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const AdmZip = require('adm-zip');
const XLSX = require('xlsx');
const { getPaths } = require('./config');
const docparse = require('./docparse');
const editor = require('./editor');
const docxhtml = require('./docxhtml');

const MAX_TEXT_READ = 12 * 1024 * 1024;
const MAX_IMAGE = 80 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 5000;
const SHEET_VIEW_ROWS = 400;
const SHEET_VIEW_COLS = 80;
const MAX_PERSIST = 30;

const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.html', '.htm', '.json', '.jsonc', '.xml', '.yaml', '.yml',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.css', '.scss', '.less', '.kt', '.kts',
  '.java', '.py', '.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.go', '.rs', '.php', '.rb',
  '.swift', '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1', '.sql', '.ini', '.cfg', '.conf',
  '.toml', '.log', '.env', '.gitignore', '.gitattributes', '.editorconfig', '.vue', '.svelte', '.srt', '.vtt', '.asc', '.tex',
  /* 0.3.8: további nyelvek és szöveges formátumok */
  '.cxx', '.hh', '.hxx', '.m', '.mm', '.lua', '.pl', '.pm', '.r', '.scala', '.sbt', '.dart', '.vbs', '.asm', '.s',
  '.f', '.f90', '.f95', '.for', '.cob', '.pas', '.dpr', '.groovy', '.gradle', '.cmake', '.properties', '.proto', '.graphql', '.gql',
  '.hs', '.lhs', '.ml', '.mli', '.fs', '.fsx', '.ex', '.exs', '.erl', '.hrl', '.clj', '.cljs', '.cljc', '.edn', '.zig', '.nim',
  '.v', '.sol', '.hx', '.cr', '.jl', '.tcl', '.awk', '.rkt', '.rktl', '.scm', '.ss', '.lisp', '.cl', '.el', '.rst', '.adoc',
  '.org', '.patch', '.diff', '.lock', '.ipynb', '.rmd', '.dockerfile'
]);
/* 0.3.8: név szerinti típusok (kiterjesztés nélküli fájlok) */
const TEXT_NAMES = new Set(['dockerfile', 'makefile', 'cmakelists.txt', 'rakefile', 'gemfile', 'procfile', 'vagrantfile', 'justfile', 'brewfile', 'jenkinsfile', '.gitignore', '.gitattributes', '.editorconfig', '.env', '.bashrc', '.zshrc', '.profile', '.npmrc', '.prettierrc', '.eslintrc']);
const FONT_EXT = new Set(['.woff2', '.woff', '.ttf', '.otf', '.eot']);
const RAW_EXT = new Set(['.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2', '.raf', '.pef', '.srw', '.raw', '.3fr', '.iiq']);
const DESIGN_EXT = new Set(['.psd', '.psb', '.ai', '.eps', '.xcf', '.sketch', '.fig', '.afdesign', '.afphoto', '.indd', '.cdr']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.heic', '.heif', '.avif', '.tif', '.tiff', '.svg']);
const PDF_EXT = new Set(['.pdf']);
const DOC_EXT = new Set(['.docx', '.doc', '.rtf', '.odt']);
const SHEET_EXT = new Set(['.xlsx', '.xls', '.csv', '.tsv']);
const PRES_EXT = new Set(['.pptx']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.wma']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm', '.wmv', '.m4v']);
const ARCHIVE_EXT = new Set(['.zip', '.rar', '.7z']);
// 0.4.2: a TreeDocs / TreeSlides saját, szerkeszthető formátuma – a stúdió importálja és megnyitja.
const STUDIO_EXT = new Set(['.treedocs', '.treeslides']);

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.svg': 'image/svg+xml'
};
const AUDIO_MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac', '.opus': 'audio/ogg' };
const VIDEO_MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv', '.m4v': 'video/mp4' };

let docs = new Map();
let seq = 0;
let emitFn = () => {};
let restored = false;
let persistTimer = null;
const tmpRoot = () => path.join(getPaths().dataDir, 'opened-archive');

function nowIso() { return new Date().toISOString(); }
function newId() { return `of_${crypto.randomBytes(6).toString('hex')}`; }
function emit(event, payload) { try { emitFn(event, payload); } catch (_) { /* ignore */ } }
function extOf(name) { return path.extname(String(name || '')).toLowerCase(); }
function humanSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  return `${(v / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function kindOf(name) {
  const ext = extOf(name);
  if (STUDIO_EXT.has(ext)) return 'studio';
  if (TEXT_EXT.has(ext) || TEXT_NAMES.has(String(name || '').toLowerCase())) return 'text';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (FONT_EXT.has(ext)) return 'font';
  if (RAW_EXT.has(ext)) return 'raw';
  if (DESIGN_EXT.has(ext)) return 'design';
  if (PDF_EXT.has(ext)) return 'pdf';
  if (DOC_EXT.has(ext)) return 'document';
  if (SHEET_EXT.has(ext)) return 'spreadsheet';
  if (PRES_EXT.has(ext)) return 'presentation';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (ARCHIVE_EXT.has(ext)) return 'archive';
  return 'other';
}
function decodeXml(s) {
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
}
function escapeXml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function safeJoin(base, rel) {
  const root = path.resolve(base);
  const target = path.resolve(root, String(rel || '').replace(/\\/g, '/'));
  const r = path.relative(root, target);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) throw new Error(`Biztonsági hiba: a(z) „${rel}” útvonal kilépne a kijelölt mappából.`);
  return target;
}
function safeEntryName(rel) {
  return String(rel || '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..').join('/');
}
function mimeFor(ext) { return MIME[ext] || 'application/octet-stream'; }
function dataUrl(buf, mime) { return `data:${mime};base64,${Buffer.from(buf).toString('base64')}`; }
function stripXmlTags(s) { return decodeXml(String(s || '').replace(/<[^>]+>/g, '')); }

/* ----------------------------- megnyitás ------------------------------- */
function statFile(abs) {
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error('Ez nem fájl.');
  return st;
}
function readTextFile(abs) {
  const st = statFile(abs);
  if (st.size > MAX_TEXT_READ) throw new Error(`A fájl túl nagy (${humanSize(st.size)}); a szerkesztő legfeljebb ${humanSize(MAX_TEXT_READ)} szöveget nyit meg.`);
  const buf = fs.readFileSync(abs);
  if (buf.includes(0)) throw new Error('A fájl binárisnak tűnik, nem nyitható meg szövegként.');
  return { buf, st };
}

/**
 * Fájl megnyitása. A szöveg/kód a „+ File” szerkesztőbe kerül; minden más a fájlmegnyitóba.
 * @returns {{ok:boolean, kind?:string, editor?:boolean, doc?:object, error?:string}}
 */
async function openPath(target, opts = {}) {
  const abs = path.resolve(String(target || ''));
  let st;
  try { st = statFile(abs); } catch (err) { return { ok: false, error: `A fájl nem található: ${abs}` }; }
  const name = path.basename(abs);
  const ext = extOf(name);
  const kind = kindOf(name);
  // 0.4.2: .treedocs / .treeslides → a stúdió importálja (saját tárba), és a TreeDocs / TreeSlides szerkesztő nyílik meg.
  if (kind === 'studio') {
    try {
      const studios = require('./studios');
      const rec = studios.importFile(abs);
      const sk = ext === '.treeslides' ? 'slides' : 'docs';
      emit('studios:changed', { kind: sk, id: rec.id, action: 'import' });
      return { ok: true, kind: 'studio', studioKind: sk, studioId: rec.id, rec, alreadyOpen: false };
    } catch (err) {
      return { ok: false, error: `A(z) ${name} megnyitása nem sikerült: ${err.message || err}` };
    }
  }
  if (kind === 'text') {
    try {
      const res = editor.open(abs);
      return { ok: true, kind: 'text', editor: true, doc: res.doc, alreadyOpen: res.alreadyOpen };
    } catch (err) { return { ok: false, error: err.message || String(err) }; }
  }
  // Már nyitott fájl: frissítjük a lemezről, ha nem módosult kézzel.
  const existing = [...docs.values()].find((d) => d.path === abs);
  if (existing && !opts.forceReload && (existing.dirty || existing.mtimeMs === st.mtimeMs)) {
    if (!opts.silent) emit('opener:changed', { reason: 'focus', docId: existing.id });
    return { ok: true, kind: existing.kind, doc: publicDoc(existing), alreadyOpen: true };
  }

  let doc = null;
  try {
    if (kind === 'image') doc = await openImage(abs, name, ext, st);
    else if (kind === 'pdf') doc = await openPdf(abs, name, ext, st);
    else if (kind === 'document') doc = await openDocument(abs, name, ext, st);
    else if (kind === 'spreadsheet') doc = openSpreadsheet(abs, name, ext, st);
    else if (kind === 'presentation') doc = openPresentation(abs, name, ext, st);
    else if (kind === 'audio' || kind === 'video') doc = openMedia(abs, name, ext, st, kind);
    else if (kind === 'archive') doc = await openArchive(abs, name, ext, st);
    else if (kind === 'font') doc = openFont(abs, name, ext, st);
    else if (kind === 'raw') doc = await openRaw(abs, name, ext, st);
    else if (kind === 'design') doc = openDesign(abs, name, ext, st);
    else doc = openOther(abs, name, ext, st);
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
  if (existing) docs.delete(existing.id);
  docs.set(doc.id, doc);
  if (!opts.silent) {
    persist();
    emit('opener:changed', { reason: 'open', docId: doc.id });
  }
  return { ok: true, kind: doc.kind, doc: publicDoc(doc) };
}

function baseDoc(abs, name, ext, st, kind) {
  return {
    id: newId(), path: abs, name, ext, kind, size: st.size, mtimeMs: st.mtimeMs,
    dirty: false, rev: 1, createdAt: nowIso(), updatedAt: nowIso(), warnings: []
  };
}
function openOther(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'other');
  doc.message = 'Ez a fájltípus a TreeAI-ban nem jeleníthető meg. A géped alapértelmezett programjával megnyitható.';
  return doc;
}
async function openImage(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'image');
  if (st.size > MAX_IMAGE) throw new Error(`A kép túl nagy (${humanSize(st.size)}).`);
  let buf = fs.readFileSync(abs);
  let mime = mimeFor(ext);
  if (ext === '.heic' || ext === '.heif') {
    try {
      const convert = require('heic-convert');
      const out = await convert({ buffer: buf, format: 'JPEG', quality: 0.92 });
      buf = Buffer.from(out);
      mime = 'image/jpeg';
      doc.convertedFrom = ext.slice(1).toUpperCase();
    } catch (err) {
      throw new Error(`A HEIC kép átalakítása nem sikerült: ${err.message || err}`);
    }
  }
  doc.dataUrl = dataUrl(buf, mime);
  doc.editable = false;
  if (ext === '.svg') {
    doc.svg = true;
    doc.editableText = true;
    doc.text = buf.toString('utf8');
    doc.note = 'Az SVG képként jelenik meg; a „Szerkesztés szövegként” gombbal a „+ File” szerkesztőben szerkeszthető.';
  }
  return doc;
}
/* 0.3.8: webfontok – bináris fájlok, megjelenítés/előnézet nélkül, csak információ. */
function openFont(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'font');
  const kinds = { '.woff2': 'WOFF2 webfont', '.woff': 'WOFF webfont', '.ttf': 'TrueType betűtípus', '.otf': 'OpenType betűtípus', '.eot': 'Embedded OpenType betűtípus' };
  doc.message = `${kinds[ext] || 'Betűtípus'} – bináris fájl (${humanSize(st.size)}). A TreeAI nem szerkeszti, de a fájl megnyitható; a fájlok panelén a mérete és a helye látszik.`;
  doc.editable = false;
  return doc;
}
/* 0.3.8: nyers fotós RAW – a beágyazott JPEG előnézetet keressük ki, ha van. */
function embeddedJpeg(buf) {
  if (!buf || buf.length < 4) return null;
  let best = null;
  let i = 0;
  while (i < buf.length - 3) {
    if (buf[i] === 0xFF && buf[i + 1] === 0xD8 && buf[i + 2] === 0xFF) {
      let j = i + 2;
      let end = -1;
      while (j < buf.length - 1) {
        if (buf[j] === 0xFF && buf[j + 1] === 0xD9) { end = j + 2; break; }
        j += 1;
      }
      if (end > 0) {
        if (!best || (end - i) > best.length) best = buf.slice(i, end);
        i = end;
        continue;
      }
    }
    i += 1;
  }
  return best && best.length > 4096 ? best : null;
}
async function openRaw(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'raw');
  if (st.size > MAX_IMAGE * 4) throw new Error(`A RAW fájl túl nagy (${humanSize(st.size)}).`);
  const buf = fs.readFileSync(abs);
  const jpg = embeddedJpeg(buf);
  if (jpg) {
    doc.dataUrl = dataUrl(jpg, 'image/jpeg');
    doc.note = 'A RAW fájl beágyazott JPEG előnézete látszik. Szerkesztéskor a TreeAI PNG-ként menti a képet.';
  } else {
    doc.message = 'A RAW fájlhoz nincs beágyazott előnézet, ezért nem jeleníthető meg. A fájl megnyitható; a géped alapértelmezett programjával dolgozható fel.';
  }
  doc.editable = false;
  return doc;
}
function openDesign(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'design');
  doc.message = 'Tervezőfájl (PSD, AI, EPS, XCF, Sketch, Fig): a TreeAI nem jeleníti meg, de a fájl megnyitható és a géped alapértelmezett programjával szerkeszthető.';
  doc.editable = false;
  return doc;
}
async function openPdf(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'pdf');
  const buf = fs.readFileSync(abs);
  doc.dataUrl = dataUrl(buf, 'application/pdf');
  try {
    doc.text = docparse.extractPdf(buf);
    doc.scanned = false;
  } catch (err) {
    doc.text = '';
    doc.scanned = true;
    doc.pdfError = err.message || String(err);
  }
  doc.note = doc.scanned
    ? 'Ez valószínűleg beszkennelt PDF: a beépített szövegkiolvasás nem talált benne szöveget. Az OCR gombbal helyi OCR-rel olvasható ki.'
    : 'A PDF szövege kiolvasva; az AI ezt látja, és az OCR gombbal képi PDF is feldolgozható.';
  await initPdfEdit(doc, buf);
  return doc;
}
/* ------------------------- PDF szerkesztő (0.3.9) ------------------------ */
const PDF_TEXT_PAGES = 80;
async function initPdfEdit(doc, buf) {
  try {
    const pdfedit = require('./pdfedit');
    fs.mkdirSync(tmpRoot(), { recursive: true });
    const work = path.join(tmpRoot(), `pdf-${doc.id}.pdf`);
    fs.writeFileSync(work, buf || fs.readFileSync(doc.path));
    const pt = await pdfedit.pageTexts(work, PDF_TEXT_PAGES);
    doc._pdf = { work, orig: Buffer.from(buf || fs.readFileSync(doc.path)), pages: pt.texts, count: pt.pages, limited: pt.limited, edited: false };
    doc.pdf = { pages: pt.pages, texts: pt.texts, limited: pt.limited, edited: false, scanned: !!doc.scanned };
    doc.editable = true;
    doc.pdfUrl = await pdfServeUrl(doc);
  } catch (err) {
    doc.pdf = { pages: 0, texts: [], limited: false, edited: false, error: err.message || String(err) };
  }
}
/** A PDF megjelenítő címe: a munkapéldányt a helyi (127.0.0.1) kiszolgáló adja, mert a beépített
 *  PDF-néző a data: URL-t nem jeleníti meg (üres lapot mutatna). */
async function pdfServeUrl(doc) {
  try {
    const p = doc._pdf; if (!p) return '';
    const { ensureServer } = require('./preview');
    const entry = await ensureServer(path.dirname(p.work));
    return `http://127.0.0.1:${entry.port}/${encodeURIComponent(path.basename(p.work))}?rev=${doc.rev || 0}`;
  } catch (_) { return ''; }
}
/** A munkapéldány újraolvasása: oldalankénti szövegek, előnézet, méret. */
async function pdfSync(doc) {
  const pdfedit = require('./pdfedit');
  const p = doc._pdf;
  const pt = await pdfedit.pageTexts(p.work, PDF_TEXT_PAGES);
  p.pages = pt.texts; p.count = pt.pages; p.limited = pt.limited;
  doc.dataUrl = dataUrl(fs.readFileSync(p.work), 'application/pdf');
  doc.size = fs.statSync(p.work).size;
  doc.text = p.pages.join('\n\f\n').slice(0, 200000);
  doc.pdf = pdfPublic(doc);
  doc.rev += 1; doc.updatedAt = nowIso();
  doc.pdfUrl = await pdfServeUrl(doc);
  return doc.pdf;
}
/** Az AI által módosított teljes szöveg visszaírása oldalanként (a \f választja el az oldalakat). */
async function applyPdfText(doc, text) {
  const pdfedit = require('./pdfedit');
  const p = doc._pdf;
  if (!p) throw new Error((doc.pdf && doc.pdf.error) || 'Ez a PDF nem szerkeszthető.');
  const pages = String(text == null ? '' : text).replace(/\r/g, '').split('\n\f\n');
  const n = Math.min(pages.length, p.count);
  let changed = 0;
  for (let i = 0; i < n; i++) {
    if ((p.pages[i] || '') === pages[i]) continue;
    await pdfedit.setPageText(p.work, i + 1, pages[i], p.work + '.tmp');
    fs.renameSync(p.work + '.tmp', p.work);
    p.edited = true; changed++;
  }
  await pdfSync(doc);
  return changed;
}
function pdfPublic(doc) {
  if (!doc || !doc._pdf) return doc && doc.pdf ? doc.pdf : null;
  return { pages: doc._pdf.count, texts: doc._pdf.pages, limited: doc._pdf.limited, edited: !!doc._pdf.edited, scanned: !!doc.scanned };
}
/** PDF szerkesztő művelet a munkapéldányon (az eredeti fájl csak Mentéskor változik). */
async function pdfOp(id, op, args = {}) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'pdf') return { ok: false, error: 'Nincs ilyen megnyitott PDF.' };
  const p = doc._pdf;
  if (!p) return { ok: false, error: (doc.pdf && doc.pdf.error) || 'Ez a PDF nem szerkeszthető (sérült vagy titkosított).' };
  const pdfedit = require('./pdfedit');
  const work = p.work;
  const tmp = work + '.tmp';
  const refresh = async (note) => {
    await pdfSync(doc);
    doc.dirty = true;
    emit('opener:changed', { reason: 'pdf', docId: id });
    return { ok: true, doc: publicDoc(doc), note: note || '' };
  };
  try {
    const page = Number(args.page);
    const count = p.count;
    const validPage = Number.isInteger(page) && page >= 1 && page <= count;
    if (op === 'set_text') {
      if (!validPage) return { ok: false, error: `Nincs ${args.page}. oldal (összesen ${count}).` };
      if (page > p.pages.length) return { ok: false, error: `Ennek a PDF-nek csak az első ${p.pages.length} oldala szövegszerkeszthető.` };
      const text = String(args.text == null ? '' : args.text).replace(/\r/g, '');
      if (text === (p.pages[page - 1] || '')) return { ok: true, doc: publicDoc(doc), note: 'Nincs változás.' };
      await pdfedit.setPageText(work, page, text, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(`A(z) ${page}. oldal szövege újratördelve (a régi szövegréteg helyett).`);
    }
    if (op === 'rotate') {
      const deg = Number(args.degrees) || 90;
      const pages = validPage ? [page] : undefined;
      await pdfedit.edit(work, 'rotate', { pages, degrees: deg }, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(validPage ? `A(z) ${page}. oldal elforgatva (${deg}°).` : `Minden oldal elforgatva (${deg}°).`);
    }
    if (op === 'delete') {
      if (!validPage) return { ok: false, error: `Nincs ${args.page}. oldal (összesen ${count}).` };
      if (count <= 1) return { ok: false, error: 'Az egyetlen oldal nem törölhető.' };
      await pdfedit.edit(work, 'delete_pages', { pages: [page] }, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(`A(z) ${page}. oldal törölve.`);
    }
    if (op === 'move') {
      if (!validPage) return { ok: false, error: `Nincs ${args.page}. oldal (összesen ${count}).` };
      const dir = Number(args.dir) < 0 ? -1 : 1;
      const to = page + dir;
      if (to < 1 || to > count) return { ok: true, doc: publicDoc(doc), note: 'Ez az oldal már a szélen van.' };
      const order = [...Array(count).keys()].map((i) => i + 1);
      [order[page - 1], order[to - 1]] = [order[to - 1], order[page - 1]];
      await pdfedit.edit(work, 'reorder', { order }, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(`A(z) ${page}. oldal a(z) ${to}. helyre került.`);
    }
    if (op === 'insert_image') {
      const image = String(args.image || '');
      if (!image || !fs.existsSync(image)) return { ok: false, error: 'A beszúrandó kép nem található.' };
      await pdfedit.edit(work, 'insert_image', { image }, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(`Kép beszúrva új oldalként: ${path.basename(image)}`);
    }
    if (op === 'watermark') {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, error: 'Add meg a ráírandó szöveget.' };
      const wargs = { text, size: args.size, opacity: args.opacity, angle: args.angle, top: !!args.top };
      if (args.color) wargs.color = args.color;
      await pdfedit.edit(work, 'watermark', wargs, tmp);
      fs.renameSync(tmp, work);
      p.edited = true;
      return refresh(`„${text.slice(0, 40)}” ráírva minden oldalra.`);
    }
    if (op === 'reset') {
      fs.writeFileSync(work, p.orig);
      p.edited = false;
      doc.dirty = false;
      const r = await refresh('Minden PDF-változás visszavonva (az eredeti állapot).');
      doc.dirty = false;
      return r;
    }
    return { ok: false, error: `Ismeretlen PDF-művelet: ${op}.` };
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    return { ok: false, error: err.message || String(err) };
  }
}

/* --------------------------- dokumentumok ------------------------------ */
function extractOdt(xml) {
  const out = [];
  const re = /<text:(p|h)\b[^>]*>([\s\S]*?)<\/text:\1>/g;
  let m;
  while ((m = re.exec(xml))) {
    let inner = m[2]
      .replace(/<text:tab\s*\/>/g, '\t').replace(/<text:line-break\s*\/>/g, '\n')
      .replace(/<text:s[^>]*\/>/g, ' ');
    out.push(stripXmlTags(inner));
  }
  return out;
}
function rewriteOdt(xml, paragraphs) {
  const re = /<text:(p|h)\b([^>]*)>[\s\S]*?<\/text:\1>/g;
  const existing = xml.match(re) || [];
  let i = 0;
  let out = xml.replace(re, (full, tag, attrs) => {
    const text = paragraphs[i++] != null ? paragraphs[i - 1] : '';
    return `<text:${tag}${attrs}>${escapeXml(text)}</text:${tag}>`;
  });
  if (paragraphs.length > existing.length) {
    const extra = paragraphs.slice(existing.length).map((t) => `<text:p>${escapeXml(t)}</text:p>`).join('');
    out = out.replace('</office:text>', `${extra}</office:text>`);
  }
  return out;
}
function decodeRtf(rtf) {
  let s = String(rtf || '');
  // Fejléc- és stílustáblák eltávolítása (egyszerű, de a szövegtörzset megtartja).
  s = s.replace(/\{\\\*?\\[a-z]+[^{}]*\}/gi, '');
  s = s.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer)[\s\S]*?\}/gi, '');
  s = s.replace(/\\par[d]?\b/g, '\n').replace(/\\line\b/g, '\n').replace(/\\tab\b/g, '\t');
  s = s.replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => {
    const code = parseInt(h, 16);
    return code >= 128 && code <= 159 ? '' : String.fromCharCode(code);
  });
  s = s.replace(/\\u(-?\d+)\??/g, (_, n) => { let v = Number(n); if (v < 0) v += 65536; return String.fromCharCode(v); });
  s = s.replace(/\\([\\{}])/g, '$1').replace(/\\[a-zA-Z]+-?\d* ?/g, '');
  s = s.replace(/[{}]/g, '');
  return s.replace(/\r/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function encodeRtf(text) {
  const out = String(text || '').split('').map((ch) => {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') return `\\${ch}`;
    if (ch === '\n') return '\\par\n';
    if (ch === '\t') return '\\tab ';
    if (code > 127) return `\\u${code > 32767 ? code - 65536 : code}?`;
    return ch;
  }).join('');
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\fs22 ${out}}`;
}
async function openDocument(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'document');
  if (ext === '.docx') {
    const zip = new AdmZip(abs);
    const entry = zip.getEntry('word/document.xml');
    if (!entry) throw new Error('A DOCX-ből hiányzik a szövegtörzs (word/document.xml).');
    const xml = entry.getData().toString('utf8');
    const paras = [];
    const re = /<w:p\b[^>]*>[\s\S]*?<\/w:p>|<w:p\s*\/>/g;
    let m;
    while ((m = re.exec(xml))) {
      const texts = m[0].match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g) || [];
      paras.push(texts.map((t) => decodeXml(t.replace(/<[^>]+>/g, ''))).join(''));
    }
    doc.paragraphs = paras;
    doc.text = paras.join('\n');
    doc.editable = true;
    doc.format = 'docx';
    // WYSIWYG: a dokumentum HTML változata (félkövér, dőlt, címsorok, listák, táblázatok).
    const conv = await docxhtml.docxToHtml(fs.readFileSync(abs));
    if (conv.html !== null) {
      doc.html = conv.html;
      doc.text = docxhtml.htmlToText(conv.html);
      doc.paragraphs = doc.text.split('\n');
      doc.wysiwyg = true;
    } else {
      doc.html = docxhtml.textToHtml(doc.text);
      doc.warnings.push('A dokumentum formázásának kiolvasása nem sikerült (' + (conv.error || 'ismeretlen hiba') + '); a szöveg szerkeszthető marad.');
    }
    if (/<w:drawing|<w:object/.test(xml)) {
      doc.warnings.push('A DOCX beágyazott képeket tartalmaz; a formázott szerkesztés mentésekor a képek helye megváltozhat. A mentés előtt érdemes másolatot készíteni.');
    }
  } else if (ext === '.odt') {
    const zip = new AdmZip(abs);
    const entry = zip.getEntry('content.xml');
    if (!entry) throw new Error('Az ODT-ből hiányzik a tartalom (content.xml).');
    doc.paragraphs = extractOdt(entry.getData().toString('utf8'));
    doc.text = doc.paragraphs.join('\n');
    doc.editable = true;
    doc.format = 'odt';
  } else if (ext === '.rtf') {
    const text = decodeRtf(fs.readFileSync(abs, 'latin1'));
    doc.paragraphs = text.split('\n');
    doc.text = text;
    doc.editable = true;
    doc.format = 'rtf';
  } else if (ext === '.doc') {
    try {
      const WordExtractor = require('word-extractor');
      const extractor = new WordExtractor();
      const extracted = await extractor.extract(abs);
      const text = String(extracted.getBody() || '').replace(/\r/g, '\n');
      doc.paragraphs = text.split('\n');
      doc.text = text;
      doc.editable = true;
      doc.format = 'doc';
      doc.html = docxhtml.textToHtml(text);
      doc.wysiwyg = true;
      doc.note = 'A régi .doc formátum szövege szerkeszthető; mentéskor .docx fájl készül (a .doc helyett, .docx kiterjesztéssel).';
    } catch (err) {
      throw new Error(`A .doc fájl kiolvasása nem sikerült: ${err.message || err}`);
    }
  }
  if (!doc.editable) doc.note = doc.note || 'Ez a dokumentum megtekinthető; a szerkesztéshez a .docx formátum ajánlott.';
  return doc;
}
function buildDocx(doc) {
  const zip = new AdmZip(doc.path);
  const entry = zip.getEntry('word/document.xml');
  if (!entry) throw new Error('A DOCX-ből hiányzik a szövegtörzs.');
  const xml = entry.getData().toString('utf8');
  const bodyMatch = xml.match(/<w:body>([\s\S]*)<\/w:body>/);
  if (!bodyMatch) throw new Error('A DOCX szövegtörzse nem szerkeszthető.');
  const inner = bodyMatch[1];
  const sect = (inner.match(/<w:sectPr[\s\S]*?<\/w:sectPr>\s*$/) || [''])[0];
  const withoutSect = sect ? inner.slice(0, inner.length - sect.length) : inner;
  const paraRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  const existing = withoutSect.match(paraRe) || [];
  const paragraphs = doc.paragraphs || String(doc.text || '').split('\n');
  const out = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const text = paragraphs[i];
    let open = '<w:p>';
    let pPr = '';
    if (existing[i]) {
      open = (existing[i].match(/^<w:p\b[^>]*>/) || ['<w:p>'])[0];
      pPr = (existing[i].match(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>|<w:pPr\s*\/>/) || [''])[0];
    }
    const run = text ? `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>` : '';
    out.push(`${open}${pPr}${run}</w:p>`);
  }
  const newXml = xml.replace(bodyMatch[0], `<w:body>${out.join('')}${sect}</w:body>`);
  zip.updateFile('word/document.xml', Buffer.from(newXml, 'utf8'));
  return zip.toBuffer();
}
function buildOdt(doc) {
  const zip = new AdmZip(doc.path);
  const entry = zip.getEntry('content.xml');
  if (!entry) throw new Error('Az ODT-ből hiányzik a content.xml.');
  const xml = entry.getData().toString('utf8');
  const paragraphs = doc.paragraphs || String(doc.text || '').split('\n');
  zip.updateFile('content.xml', Buffer.from(rewriteOdt(xml, paragraphs), 'utf8'));
  return zip.toBuffer();
}

/* --------------------------- táblázatok -------------------------------- */
function sheetView(wb, active = 0) {
  const names = wb.SheetNames || [];
  const sheets = [];
  for (let i = 0; i < Math.min(names.length, 20); i++) {
    const ws = wb.Sheets[names[i]];
    let rows = [];
    try { rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false }) || []; } catch (_) { rows = []; }
    const totalRows = rows.length;
    const totalCols = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
    const view = rows.slice(0, SHEET_VIEW_ROWS).map((r) => (Array.isArray(r) ? r.slice(0, SHEET_VIEW_COLS) : [r]).map((v) => (v === null || v === undefined ? '' : v)));
    sheets.push({ name: names[i], rows: view, totalRows, totalCols, truncated: totalRows > SHEET_VIEW_ROWS || totalCols > SHEET_VIEW_COLS });
  }
  return { sheets, active: Math.max(0, Math.min(active, sheets.length - 1)), maxRows: SHEET_VIEW_ROWS, maxCols: SHEET_VIEW_COLS };
}
function openSpreadsheet(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'spreadsheet');
  let wb;
  try {
    if (ext === '.csv' || ext === '.tsv') {
      const raw = fs.readFileSync(abs, 'utf8');
      wb = XLSX.read(raw, { type: 'string', raw: true });
    } else {
      wb = XLSX.readFile(abs, { cellDates: false, raw: true });
    }
  } catch (err) { throw new Error(`A táblázat megnyitása nem sikerült: ${err.message || err}`); }
  if (!wb || !wb.SheetNames || !wb.SheetNames.length) throw new Error('A táblázat nem tartalmaz munkalapot.');
  doc._wb = wb;
  doc.format = ext === '.csv' ? 'csv' : ext === '.tsv' ? 'tsv' : ext === '.xls' ? 'xls' : 'xlsx';
  doc.editable = true;
  doc.view = sheetView(wb, 0);
  doc.text = workbookText(doc);
  return doc;
}
function workbookText(doc) {
  const wb = doc._wb;
  if (!wb) return doc.text || '';
  const parts = [];
  for (const n of wb.SheetNames.slice(0, 20)) {
    const ws = wb.Sheets[n];
    let rows = [];
    try { rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false }) || []; } catch (_) { rows = []; }
    const maxRows = Math.min(rows.length, 2000);
    parts.push(`### Lap: ${n}`);
    for (let r = 0; r < maxRows; r++) {
      const row = (rows[r] || []).slice(0, 200).map((v) => String(v == null ? '' : v).replace(/\t/g, ' '));
      parts.push(`${r + 1}| ${row.join('\t')}`);
    }
    if (rows.length > maxRows) parts.push(`… (összesen ${rows.length} sor)`);
  }
  return parts.join('\n');
}
function refreshSheet(doc) {
  doc.view = sheetView(doc._wb, doc.view ? doc.view.active : 0);
  doc.text = workbookText(doc);
  doc.dirty = true; doc.rev += 1; doc.updatedAt = nowIso();
}
function setCell(id, { sheet = 0, r, c, value } = {}) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'spreadsheet') return { ok: false, error: 'Nincs ilyen megnyitott táblázat.' };
  const wb = doc._wb;
  const name = wb.SheetNames[Number(sheet) || 0];
  if (!name) return { ok: false, error: 'Nincs ilyen munkalap.' };
  const rr = Number(r); const cc = Number(c);
  if (!Number.isInteger(rr) || !Number.isInteger(cc) || rr < 0 || cc < 0 || rr >= SHEET_VIEW_ROWS || cc >= SHEET_VIEW_COLS) return { ok: false, error: 'Érvénytelen cella.' };
  const ws = wb.Sheets[name];
  const addr = XLSX.utils.encode_cell({ r: rr, c: cc });
  const v = value === undefined || value === null ? '' : value;
  const num = typeof v === 'number' ? v : (String(v).trim() !== '' && !Number.isNaN(Number(String(v).replace(',', '.'))) && /^-?\d+(?:[.,]\d+)?$/.test(String(v).trim()) ? Number(String(v).replace(',', '.')) : null);
  if (v === '') delete ws[addr];
  else if (num !== null) ws[addr] = { t: 'n', v: num };
  else ws[addr] = { t: 's', v: String(v) };
  if (!ws['!ref']) ws['!ref'] = addr;
  else {
    const range = XLSX.utils.decode_range(ws['!ref']);
    range.s.r = Math.min(range.s.r, rr); range.s.c = Math.min(range.s.c, cc);
    range.e.r = Math.max(range.e.r, rr); range.e.c = Math.max(range.e.c, cc);
    ws['!ref'] = XLSX.utils.encode_range(range);
  }
  doc.view.active = Number(sheet) || 0;
  refreshSheet(doc);
  emit('opener:changed', { reason: 'edit', docId: id });
  return { ok: true, view: doc.view, dirty: true };
}
function setSheetText(id, { sheet = 0, text = '' } = {}) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'spreadsheet') return { ok: false, error: 'Nincs ilyen megnyitott táblázat.' };
  const wb = doc._wb;
  const name = wb.SheetNames[Number(sheet) || 0];
  if (!name) return { ok: false, error: 'Nincs ilyen munkalap.' };
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const rows = lines.map((l) => l.split('\t').map((cell) => {
    const s = cell.trim();
    if (s !== '' && /^-?\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
    return cell;
  }));
  wb.Sheets[name] = XLSX.utils.aoa_to_sheet(rows);
  doc.view.active = Number(sheet) || 0;
  refreshSheet(doc);
  emit('opener:changed', { reason: 'edit', docId: id });
  return { ok: true, view: doc.view, dirty: true };
}

/* -------------------------- prezentációk ------------------------------- */
function extractPptxBodies(xml) {
  const bodies = [];
  const bodyRe = /<p:txBody>([\s\S]*?)<\/p:txBody>/g;
  let bm;
  while ((bm = bodyRe.exec(xml))) {
    const inner = bm[1];
    const paras = [];
    const pRe = /<a:p\b[^>]*>[\s\S]*?<\/a:p>/g;
    let pm;
    while ((pm = pRe.exec(inner))) {
      const ts = pm[0].match(/<a:t>[\s\S]*?<\/a:t>/g) || [];
      paras.push(ts.map((t) => decodeXml(t.replace(/<[^>]+>/g, ''))).join(''));
    }
    bodies.push({ paragraphs: paras });
  }
  return bodies;
}
function rewritePptxBody(xml, bodyIndex, paragraphs) {
  let idx = -1;
  return xml.replace(/<p:txBody>([\s\S]*?)<\/p:txBody>/g, (full, inner) => {
    idx++;
    if (idx !== bodyIndex) return full;
    const firstP = inner.search(/<a:p\b/);
    const lastEnd = inner.lastIndexOf('</a:p>');
    if (firstP < 0 || lastEnd < 0) return full;
    const head = inner.slice(0, firstP);
    const tail = inner.slice(lastEnd + '</a:p>'.length);
    const body = paragraphs.map((t) => `<a:p><a:r><a:rPr lang="hu-HU" dirty="0"/><a:t>${escapeXml(t)}</a:t></a:r></a:p>`).join('');
    return `<p:txBody>${head}${body}${tail}</p:txBody>`;
  });
}
function openPresentation(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'presentation');
  const zip = new AdmZip(abs);
  const slideEntries = zip.getEntries().filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName))
    .sort((a, b) => Number((a.entryName.match(/slide(\d+)/) || [])[1]) - Number((b.entryName.match(/slide(\d+)/) || [])[1]));
  if (!slideEntries.length) throw new Error('A PPTX-ben nem találhatók diák.');
  doc.slides = slideEntries.map((e, i) => ({
    index: i + 1, entry: e.entryName, bodies: extractPptxBodies(e.getData().toString('utf8'))
  }));
  doc.editable = true;
  doc.text = presentationEditText(doc);
  return doc;
}
function presentationText(doc) {
  return (doc.slides || []).map((s) => {
    const lines = [`## ${s.index}. dia`];
    s.bodies.forEach((b, bi) => {
      if (b.paragraphs.length) lines.push(`[${bi + 1}. szövegmező] ${b.paragraphs.join('\n')}`);
    });
    return lines.join('\n');
  }).join('\n\n');
}
function presentationEditText(doc) {
  return (doc.slides || []).flatMap((s) => s.bodies.flatMap((b) => b.paragraphs)).join('\n');
}
function updateSlideBody(id, { slide = 0, body = 0, paragraphs = [] } = {}) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'presentation') return { ok: false, error: 'Nincs ilyen megnyitott prezentáció.' };
  const s = doc.slides[Number(slide)];
  const b = s && s.bodies[Number(body)];
  if (!s || !b) return { ok: false, error: 'Nincs ilyen dia vagy szövegmező.' };
  b.paragraphs = (Array.isArray(paragraphs) ? paragraphs : String(paragraphs || '').split('\n')).map((x) => String(x));
  doc.text = presentationEditText(doc);
  doc.dirty = true; doc.rev += 1; doc.updatedAt = nowIso();
  emit('opener:changed', { reason: 'edit', docId: id });
  return { ok: true, slide: s, dirty: true };
}
function buildPptx(doc) {
  const zip = new AdmZip(doc.path);
  for (const s of doc.slides || []) {
    const entry = zip.getEntry(s.entry);
    if (!entry) continue;
    let xml = entry.getData().toString('utf8');
    s.bodies.forEach((b, bi) => { xml = rewritePptxBody(xml, bi, b.paragraphs || []); });
    zip.updateFile(s.entry, Buffer.from(xml, 'utf8'));
  }
  return zip.toBuffer();
}

/* ---------------------------- hang és videó ---------------------------- */
function openMedia(abs, name, ext, st, kind) {
  const doc = baseDoc(abs, name, ext, st, kind);
  doc.url = pathToFileURL(abs).href;
  doc.mime = (kind === 'audio' ? AUDIO_MIME : VIDEO_MIME)[ext] || (kind === 'audio' ? 'audio/mpeg' : 'video/mp4');
  doc.mediaType = kind;
  doc.note = kind === 'audio'
    ? 'A hang helyben lejátszható. Az AI a media_transcribe eszközzel átírhatja szöveggé, ha be van állítva beszédleírás.'
    : 'A videó helyben lejátszható. Az AI a media_transcribe eszközzel a hangját írhatja át szöveggé, ha be van állítva beszédleírás.';
  return doc;
}

/* ----------------------------- archívumok ------------------------------ */
function listZip(abs) {
  const zip = new AdmZip(abs);
  return zip.getEntries().slice(0, MAX_ARCHIVE_ENTRIES).map((e) => ({
    path: safeEntryName(e.entryName),
    raw: e.entryName,
    dir: e.isDirectory,
    size: e.header ? e.header.size : 0,
    compressedSize: e.header ? e.header.compressedSize : 0,
    date: e.header && e.header.time ? new Date(e.header.time).toISOString() : null
  })).filter((e) => e.path);
}
let sevenPromise = null;
function seven() {
  if (!sevenPromise) {
    const mod = require('7z-wasm');
    sevenPromise = mod({ print: () => {}, printErr: () => {} });
  }
  return sevenPromise;
}
function parse7zList(text) {
  const out = [];
  let started = false;
  let cur = null;
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    if (/^-{5,}$/.test(line.trim())) { started = true; continue; }
    if (!started) continue;
    if (!line.trim()) {
      if (cur && cur.Path) { out.push(cur); cur = null; }
      continue;
    }
    const m = line.match(/^([^=]+?)\s*=\s?(.*)$/);
    if (!m) continue;
    const key = m[1].trim(); const val = m[2];
    if (key === 'Path') { if (cur && cur.Path) out.push(cur); cur = { Path: val }; }
    else if (cur) cur[key] = val;
  }
  if (cur && cur.Path) out.push(cur);
  return out.slice(0, MAX_ARCHIVE_ENTRIES).map((e) => ({
    path: safeEntryName(e.Path),
    raw: e.Path,
    dir: /^D/.test(String(e.Attributes || '')) || /^D/.test(String(e.Folder || '')),
    size: Number(e.Size) || 0,
    compressedSize: Number(e['Packed Size']) || 0,
    date: e.Modified || null
  })).filter((e) => e.path);
}
async function list7z(abs, ext) {
  const instBase = await seven();
  const arc = `/tmp/treeai_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`;
  try {
    instBase.FS.writeFile(arc, fs.readFileSync(abs));
    // A 7z-wasm print a modul létrehozásakor beállított függvény; a listát a callMain előtti/utáni
    // kimenetből kapjuk: külön példányt használunk a tiszta kimenethez.
    const mod = require('7z-wasm');
    const lines = [];
    const inst = await mod({ print: (s) => lines.push(String(s)), printErr: () => {} });
    inst.FS.writeFile(arc, fs.readFileSync(abs));
    const code = inst.callMain(['l', '-slt', arc]);
    if (code !== 0) throw new Error('Az archívum nem olvasható (sérült, titkosított vagy nem támogatott).');
    return parse7zList(lines.join('\n'));
  } finally {
    try { instBase.FS.unlink(arc); } catch (_) { /* ignore */ }
  }
}
async function openArchive(abs, name, ext, st) {
  const doc = baseDoc(abs, name, ext, st, 'archive');
  let entries;
  if (ext === '.zip') {
    try { entries = listZip(abs); } catch (err) { throw new Error(`A ZIP nem olvasható: ${err.message || err}`); }
  } else {
    try { entries = await list7z(abs, ext); } catch (err) { throw new Error(`A(z) ${ext.slice(1).toUpperCase()} nem olvasható: ${err.message || err}`); }
  }
  doc.entries = entries;
  doc.archiveFormat = ext.slice(1);
  doc.text = archiveText(doc);
  doc.editable = false;
  return doc;
}
function archiveText(doc) {
  const lines = [`Archívum: ${doc.name} (${doc.archiveFormat}) · ${doc.entries.length} bejegyzés`];
  for (const e of doc.entries) lines.push(`${e.dir ? '[mappa]' : '       '} ${e.path}${e.dir ? '' : ` (${humanSize(e.size)})`}`);
  return lines.join('\n');
}
function zipReadEntry(abs, entryName) {
  const zip = new AdmZip(abs);
  const e = zip.getEntry(entryName) || zip.getEntry(safeEntryName(entryName));
  if (!e || e.isDirectory) return null;
  return e.getData();
}
async function sevenExtractAll(abs, ext) {
  const mod = require('7z-wasm');
  const inst = await mod({ print: () => {}, printErr: () => {} });
  const base = `/tmp/treeai_x_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const arc = `${base}${ext}`;
  const outDir = `${base}_out`;
  inst.FS.writeFile(arc, fs.readFileSync(abs));
  inst.FS.mkdir(outDir);
  const code = inst.callMain(['x', arc, `-o${outDir}`, '-y']);
  if (code !== 0) throw new Error('A kibontás nem sikerült (sérült vagy titkosított archívum).');
  return { inst, outDir };
}
function fsWalk(inst, dir, prefix = '', out = []) {
  let names = [];
  try { names = inst.FS.readdir(dir).filter((n) => n !== '.' && n !== '..'); } catch (_) { return out; }
  for (const n of names) {
    const p = `${dir}/${n}`;
    const rel = prefix ? `${prefix}/${n}` : n;
    let st;
    try { st = inst.FS.stat(p); } catch (_) { continue; }
    if (inst.FS.isDir(st.mode)) { out.push({ rel, dir: true }); fsWalk(inst, p, rel, out); }
    else out.push({ rel, dir: false, path: p, size: st.size || 0 });
  }
  return out;
}
/**
 * Archívum kibontása egy kijelölt mappába. A mappaszerkezet megmarad, az útvonalak nem lóghatnak ki.
 * @returns {{ok:boolean, dest?:string, extracted?:string[], error?:string}}
 */
async function extract(id, destDir, entries = null) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'archive') return { ok: false, error: 'Nincs ilyen megnyitott archívum.' };
  if (!destDir) return { ok: false, error: 'Nincs megadva a célmappa.' };
  const dest = path.resolve(String(destDir));
  try {
    fs.mkdirSync(dest, { recursive: true });
    const wanted = Array.isArray(entries) && entries.length ? new Set(entries.map((e) => safeEntryName(e))) : null;
    const should = (p) => !wanted || wanted.has(p) || [...wanted].some((w) => p === w || p.startsWith(w + '/'));
    const out = [];
    if (doc.ext === '.zip') {
      const zip = new AdmZip(doc.path);
      for (const e of zip.getEntries()) {
        const rel = safeEntryName(e.entryName);
        if (!rel || !should(rel)) continue;
        const target = safeJoin(dest, rel);
        if (e.isDirectory) { fs.mkdirSync(target, { recursive: true }); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, e.getData());
        out.push(rel);
      }
    } else {
      const { inst, outDir } = await sevenExtractAll(doc.path, doc.ext);
      const all = fsWalk(inst, outDir);
      for (const e of all) {
        if (!should(e.rel)) continue;
        const target = safeJoin(dest, e.rel);
        if (e.dir) { fs.mkdirSync(target, { recursive: true }); continue; }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.from(inst.FS.readFile(e.path)));
        out.push(e.rel);
      }
    }
    doc.lastExtract = { dest, count: out.length, at: nowIso() };
    emit('opener:changed', { reason: 'extract', docId: id, dest, count: out.length });
    return { ok: true, dest, extracted: out, count: out.length };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}
async function openEntry(id, entryName) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'archive') return { ok: false, error: 'Nincs ilyen megnyitott archívum.' };
  const rel = safeEntryName(entryName);
  if (!rel) return { ok: false, error: 'Érvénytelen bejegyzés.' };
  const entry = (doc.entries || []).find((e) => e.path === rel || e.raw === entryName);
  if (entry && entry.dir) return { ok: false, error: 'Ez egy mappa, nem fájl.' };
  const tempDir = path.join(tmpRoot(), doc.id);
  try {
    fs.mkdirSync(tempDir, { recursive: true });
    const base = path.basename(rel) || 'fajl';
    let outPath;
    if (doc.ext === '.zip') {
      const data = zipReadEntry(doc.path, entry ? entry.raw : entryName);
      if (!data) return { ok: false, error: 'A bejegyzés nem található az archívumban.' };
      outPath = path.join(tempDir, base);
      fs.writeFileSync(outPath, data);
    } else {
      const { inst, outDir } = await sevenExtractAll(doc.path, doc.ext);
      const all = fsWalk(inst, outDir);
      const hit = all.find((e) => !e.dir && e.rel === rel);
      if (!hit) return { ok: false, error: 'A bejegyzés nem található az archívumban.' };
      outPath = path.join(tempDir, base);
      fs.writeFileSync(outPath, Buffer.from(inst.FS.readFile(hit.path)));
    }
    const res = await openPath(outPath, { silent: false });
    if (res.ok && res.doc) {
      // Az ideiglenes példány neve maradjon az eredeti bejegyzés neve, jelezve az archívum eredetét.
      res.doc.fromArchive = { archive: doc.name, entry: rel, archiveId: doc.id };
      res.doc.name = base;
      res.doc.ext = extOf(base);
      const stored = docs.get(res.doc.id);
      if (stored) {
        stored.fromArchive = { archive: doc.name, entry: rel, archiveId: doc.id };
        stored.name = base;
        stored.ext = extOf(base);
        persist();
      }
    }
    return res;
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

/* --------------------------- archívum szerkesztése ---------------------- */
function refreshArchive(arc) {
  try {
    arc.entries = arc.ext === '.zip' ? listZip(arc.path) : arc.entries;
  } catch (_) { /* marad a régi lista */ }
  arc.text = archiveText(arc);
  arc.updatedAt = nowIso();
  arc.rev += 1;
  persist();
  emit('opener:changed', { reason: 'archive', docId: arc.id });
}
/** RAR/7Z szerkesztése: kibontás, majd ZIP-ként folytatódik ugyanabban a mappában. */
async function ensureArcZip(doc) {
  if (doc.ext === '.zip') return;
  const { inst, outDir } = await sevenExtractAll(doc.path, doc.ext);
  const all = fsWalk(inst, outDir);
  const zip = new AdmZip();
  for (const e of all) {
    if (e.dir) zip.addFile(e.rel.replace(/\/+$/, '') + '/', Buffer.alloc(0));
    else zip.addFile(e.rel, Buffer.from(inst.FS.readFile(e.path)));
  }
  const newPath = doc.path.replace(/\.(rar|7z)$/i, '.zip');
  fs.writeFileSync(newPath, zip.toBuffer());
  doc.path = newPath; doc.name = path.basename(newPath); doc.ext = '.zip'; doc.archiveFormat = 'zip';
  doc.note = `A(z) ${doc.archiveFormat === 'zip' ? 'RAR/7Z' : ''} archívum szerkesztésre ZIP-ként folytatódik: ${newPath}`;
  doc.entries = listZip(newPath);
  doc.text = archiveText(doc);
  persist();
}
/**
 * Archívum-műveletek: mkdir, addfile, delete, rename.
 * @returns {{ok:boolean, doc?:object, error?:string}}
 */
async function arcOp(id, op, args = {}) {
  const doc = docs.get(id);
  if (!doc || doc.kind !== 'archive') return { ok: false, error: 'Nincs ilyen megnyitott archívum.' };
  const ar = require('./archive');
  try {
    await ensureArcZip(doc);
    const rel = safeEntryName(args.entry || '');
    if (op === 'convert') {
      const before = doc.ext;
      await ensureArcZip(doc);
      refreshArchive(doc);
      return { ok: true, doc: publicDoc(doc), note: `A(z) ${before.slice(1).toUpperCase()} archívum ZIP-ként folytatódik: ${doc.path}` };
    }
    if (op === 'mkdir') {
      if (!rel) return { ok: false, error: 'Add meg a mappa nevét.' };
      ar.addDir(doc.path, rel);
    } else if (op === 'addfile') {
      if (!rel) return { ok: false, error: 'Add meg a fájl nevét.' };
      ar.addFile(doc.path, rel, Buffer.isBuffer(args.content) ? args.content : Buffer.from(String(args.content == null ? '' : args.content), 'utf8'));
    } else if (op === 'delete') {
      if (!rel) return { ok: false, error: 'Jelölj ki törlendő bejegyzést.' };
      const hit = (doc.entries || []).filter((e) => e.path === rel || e.path.startsWith(rel + '/'));
      if (!hit.length) return { ok: false, error: 'A bejegyzés nem található.' };
      for (const e of hit.sort((a, b) => b.path.length - a.path.length)) { try { ar.remove(doc.path, e.path); } catch (_) { /* mappa bejegyzés */ } }
    } else if (op === 'rename') {
      const to = safeEntryName(args.to || '');
      if (!rel || !to) return { ok: false, error: 'Add meg a régi és az új nevet.' };
      ar.rename(doc.path, rel, to);
    } else return { ok: false, error: 'Ismeretlen archívum-művelet.' };
    refreshArchive(doc);
    return { ok: true, doc: publicDoc(doc), note: doc.note || '' };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
}

/* ------------------------------- mentés -------------------------------- */
function readHead(abs, n) { try { const fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, 0); fs.closeSync(fd); return b.toString('latin1'); } catch (_) { return ''; } }
function serialize(doc) {
  if (doc.kind === 'document') {
    if (!doc.editable) throw new Error('Ez a dokumentum csak megtekinthető, nem menthető szerkesztve.');
    if (doc.format === 'docx' || doc.format === 'doc') {
      if (typeof doc.html === 'string') {
        if (doc.format === 'doc' || !fs.existsSync(doc.path) || !/^PK/.test(readHead(doc.path, 2))) return docxhtml.newDocx(doc.html);
        return docxhtml.writeDocx(fs.readFileSync(doc.path), doc.html);
      }
      return buildDocx(doc);
    }
    if (doc.format === 'odt') return buildOdt(doc);
    if (doc.format === 'rtf') return Buffer.from(encodeRtf(doc.paragraphs ? doc.paragraphs.join('\n') : doc.text || ''), 'latin1');
  }
  if (doc.kind === 'spreadsheet') {
    const ext = doc.ext;
    if (ext === '.csv' || ext === '.tsv') {
      const ws = doc._wb.Sheets[doc._wb.SheetNames[doc.view?.active || 0]] || doc._wb.Sheets[doc._wb.SheetNames[0]];
      return Buffer.from(XLSX.utils.sheet_to_csv(ws, { FS: ext === '.tsv' ? '\t' : ',' }), 'utf8');
    }
    const bookType = ext === '.xls' ? 'biff8' : 'xlsx';
    return XLSX.write(doc._wb, { type: 'buffer', bookType });
  }
  if (doc.kind === 'presentation') return buildPptx(doc);
  if (doc.kind === 'archive') return fs.readFileSync(doc.path);
  if (doc.kind === 'pdf') {
    if (!doc._pdf) throw new Error((doc.pdf && doc.pdf.error) || 'Ez a PDF nem szerkeszthető.');
    return fs.readFileSync(doc._pdf.work);
  }
  throw new Error('Ez a fájltípus nem szerkeszthető, így mentésre sincs mód. A „Mentés másként” az eredeti fájl másolatát készíti el.');
}
function save(id, { force = false } = {}) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  if (!doc.editable && doc.kind !== 'archive') return { ok: false, error: doc.note || 'Ez a fájl csak megtekinthető.' };
  if (!doc.path) return { ok: false, error: 'A fájlnak nincs útvonala.' };
  if (!force) {
    try {
      const st = fs.statSync(doc.path);
      if (doc.mtimeMs && Math.abs(st.mtimeMs - doc.mtimeMs) > 1) {
        return { ok: false, conflict: true, error: 'A fájl időközben módosult a lemezen. Felülírod a saját változatoddal?' };
      }
    } catch (_) { /* ha eltűnt, a mentés újra létrehozza */ }
  }
  let buf;
  try { buf = serialize(doc); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  let savedNote = '';
  try {
    let targetPath = doc.path;
    if (doc.kind === 'document' && doc.format === 'doc') {
      // A régi .doc nem írható vissza .doc-ként: .docx készül, ugyanazzal a névvel.
      targetPath = doc.path.replace(/\.doc$/i, '.docx');
      fs.writeFileSync(targetPath, buf);
      doc.path = targetPath; doc.name = path.basename(targetPath); doc.ext = '.docx'; doc.format = 'docx';
      savedNote = `A .doc szövegéből .docx készült: ${targetPath}`;
    } else fs.writeFileSync(targetPath, buf);
    if (doc.fromArchive && doc.fromArchive.archiveId) {
      const arc = docs.get(doc.fromArchive.archiveId);
      if (arc && arc.kind === 'archive') {
        if (arc.ext !== '.zip') return { ok: false, error: `A(z) ${arc.ext.slice(1).toUpperCase()} archívumba írás előtt alakítsd át ZIP-ké (Archívum → „ZIP-ként folytatás”), vagy mentsd másként.` };
        require('./archive').editEntry(arc.path, doc.fromArchive.entry, buf);
        refreshArchive(arc);
        savedNote = `Visszaírva az archívumba (${arc.name}): ${doc.fromArchive.entry}`;
      }
    }
    const st = fs.statSync(doc.path);
    doc.size = st.size; doc.mtimeMs = st.mtimeMs; doc.dirty = false; doc.rev += 1; doc.updatedAt = nowIso();
    if (doc.kind === 'spreadsheet') { doc.view = sheetView(doc._wb, doc.view?.active || 0); doc.text = workbookText(doc); }
    if (doc.kind === 'pdf' && doc._pdf) { doc._pdf.edited = false; doc.pdf = pdfPublic(doc); doc.text = (doc.pdf.texts || []).join('\n').slice(0, 60000); }
    persist();
    emit('opener:changed', { reason: 'save', docId: id });
    return { ok: true, doc: publicDoc(doc), note: savedNote };
  } catch (err) { return { ok: false, error: `Nem sikerült menteni: ${err.message || err}` }; }
}
function saveAs(id, target, { force = false } = {}) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  const abs = path.resolve(String(target || ''));
  if (!target) return { ok: false, error: 'Nincs megadva a mentés helye.' };
  if (doc.kind === 'document' && doc.format === 'doc' && /\.doc$/i.test(abs)) target = abs = abs.replace(/\.doc$/i, '.docx');
  if (!force && fs.existsSync(abs)) return { ok: false, exists: true, error: `A(z) „${abs}” már létezik. Felülírod?` };
  let buf;
  try { buf = serialize(doc); } catch (err) { return { ok: false, error: err.message || String(err) }; }
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    if (doc.fromArchive && doc.fromArchive.archiveId) {
      const arc = docs.get(doc.fromArchive.archiveId);
      if (arc && arc.kind === 'archive' && arc.ext === '.zip') { require('./archive').editEntry(arc.path, doc.fromArchive.entry, buf); refreshArchive(arc); }
    }
    const st = fs.statSync(abs);
    doc.path = abs; doc.name = path.basename(abs); doc.ext = extOf(abs); doc.size = st.size; doc.mtimeMs = st.mtimeMs;
    doc.dirty = false; doc.rev += 1; doc.updatedAt = nowIso();
    if (doc.kind === 'pdf' && doc._pdf) { doc._pdf.edited = false; doc.pdf = pdfPublic(doc); }
    persist();
    emit('opener:changed', { reason: 'save', docId: id });
    return { ok: true, doc: publicDoc(doc) };
  } catch (err) { return { ok: false, error: `Nem sikerült menteni: ${err.message || err}` }; }
}

/* ------------------------- szerkesztés / állapot ----------------------- */
function setText(id, text) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  if (doc.kind !== 'document' || !doc.editable) return { ok: false, error: 'Ez a fájl nem szerkeszthető szövegként.' };
  doc.paragraphs = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
  doc.text = doc.paragraphs.join('\n');
  if (typeof doc.html === 'string' && (doc.format === 'docx' || doc.format === 'doc')) doc.html = docxhtml.textToHtml(doc.text);
  doc.dirty = true; doc.rev += 1; doc.updatedAt = nowIso();
  emit('opener:changed', { reason: 'edit', docId: id });
  return { ok: true, dirty: true, rev: doc.rev };
}
function setDocHtml(id, html) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  if (doc.kind !== 'document' || !doc.editable) return { ok: false, error: 'Ez a dokumentum nem szerkeszthető formázottan.' };
  const h = String(html == null ? '' : html);
  doc.html = h;
  doc.text = docxhtml.htmlToText(h);
  doc.paragraphs = doc.text.split('\n');
  doc.wysiwyg = true;
  doc.dirty = true; doc.rev += 1; doc.updatedAt = nowIso();
  emit('opener:changed', { reason: 'edit', docId: id });
  return { ok: true, dirty: true, rev: doc.rev };
}
function setOcrText(id, text, out = {}) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  doc.ocrText = String(text || '');
  doc.ocr = { pages: out.pages || 0, confidence: Math.round(out.confidence || 0), at: nowIso() };
  if (doc.kind === 'pdf') { doc.text = doc.ocrText; doc.scanned = false; }
  doc.updatedAt = nowIso();
  emit('opener:changed', { reason: 'ocr', docId: id });
  return { ok: true };
}
function findDoc(ref) {
  const q = String(ref == null ? '' : ref).trim();
  const list = [...docs.values()];
  if (!q) return list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  let hit = list.find((d) => d.id === q);
  if (hit) return hit;
  const lq = q.toLowerCase();
  hit = list.find((d) => d.name.toLowerCase() === lq)
    || list.find((d) => d.path && d.path.toLowerCase() === lq)
    || list.find((d) => d.path && d.path.toLowerCase().endsWith(lq))
    || list.find((d) => d.name.toLowerCase().includes(lq))
    || list.find((d) => d.path && d.path.toLowerCase().includes(lq));
  return hit || null;
}
function close(id) {
  const doc = docs.get(id);
  if (!doc) return { ok: false, error: 'Nincs ilyen megnyitott fájl.' };
  docs.delete(id);
  persist();
  emit('opener:changed', { reason: 'close', docId: id });
  return { ok: true };
}
function publicDoc(doc) {
  if (!doc) return null;
  const { _wb, _pdf, ...rest } = doc;
  return { ...rest, pdf: doc.kind === 'pdf' ? pdfPublic(doc) : rest.pdf, internal: undefined };
}
function summary(doc) {
  return {
    id: doc.id, path: doc.path, name: doc.name, ext: doc.ext, kind: doc.kind,
    size: doc.size, dirty: !!doc.dirty, rev: doc.rev, updatedAt: doc.updatedAt,
    editable: !!doc.editable, fromArchive: doc.fromArchive || null
  };
}
function list() { return [...docs.values()].map(summary); }

/* ------------------------------ AI eszközök ---------------------------- */
function numbered(text, startLine = 1, endLine = null) {
  const lines = String(text || '').split('\n');
  const total = lines.length;
  const s = Math.max(1, Number(startLine) || 1);
  const e = Math.min(total, Number(endLine) || total);
  if (e < s) return { error: `Hiba: az end_line (${endLine}) kisebb, mint a start_line (${startLine}). A dokumentum ${total} soros.` };
  const width = String(e).length;
  const body = lines.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(width, ' ')}| ${l}`).join('\n');
  return { text: body, total, s, e };
}
function aiRead(doc, args = {}) {
  if (!doc) return 'Nincs ilyen megnyitott fájl.';
  const head = `Megnyitott fájl: „${doc.name}” (id: ${doc.id}) · ${doc.kind}${doc.path ? ' · út: ' + doc.path : ''}${doc.dirty ? ' · MENTETLEN változás' : ''}`;
  if (doc.kind === 'document') {
    if (!doc.editable) return `${head}\n---\n${doc.text || ''}\n---\n${doc.note || 'Ez a dokumentum csak megtekinthető.'}`;
    const r = numbered(doc.text || '', args.start_line, args.end_line);
    if (r.error) return r.error;
    return `${head} · ${r.total} sor\n---\n${r.text || '(üres)'}${r.s > 1 || r.e < r.total ? `\n--- (${r.s}–${r.e}. sor a ${r.total}-ból; a többiért add meg a start_line / end_line mezőt)` : ''}`;
  }
  if (doc.kind === 'spreadsheet') {
    const txt = workbookText(doc);
    const r = numbered(txt, args.start_line, args.end_line);
    if (r.error) return r.error;
    return `${head} · ${doc._wb.SheetNames.length} munkalap\n---\n${r.text}${r.s > 1 || r.e < r.total ? `\n--- (${r.s}–${r.e}. sor a ${r.total}-ból)` : ''}\n---\nSzerkesztés: editor_edit find/replace (cellák szövegében), vagy start_line + new_text (sor cseréje tabulátorral elválasztott cellákkal). editor_write az egész munkalapot lecseréli.`;
  }
  if (doc.kind === 'presentation') {
    const r = numbered(doc.text || '', args.start_line, args.end_line);
    if (r.error) return r.error;
    const view = numbered(presentationText(doc), args.start_line, args.end_line);
    if (view.error) return view.error;
    return `${head} · ${doc.slides.length} dia\n---\n${view.text || '(üres)'}\n---\nSzerkesztés: editor_edit find/replace vagy start_line + new_text; a szövegsorok a dia szövegmezői között sorrendben oszlanak el.`;
  }
  if (doc.kind === 'pdf') {
    if (doc.scanned && !(doc.pdf && doc.pdf.texts || []).some((t) => t && t.trim())) return `${head}\n---\nEz valószínűleg beszkennelt PDF, a beépített szövegkiolvasás nem talált szöveget. Használd az ocr_file eszközt a fájl útvonalával (${doc.path}), hogy helyi OCR-rel kiolvasd a szövegét.`;
    const pages = (doc.pdf && doc.pdf.texts) || [];
    const shown = pages.slice(0, 30).map((t, i) => `--- ${i + 1}. oldal ---\n${t || '(nincs szövegréteg ezen az oldalon)'}`).join('\n');
    return `${head} · ${(doc.pdf && doc.pdf.pages) || pages.length} oldal${doc.dirty ? ' · MENTETLEN változás' : ''}\n---\n${shown}${pages.length > 30 ? `\n… (összesen ${pages.length} oldal; a többi a PDF nézetben vagy pdf_edit page_texts művelettel olvasható)` : ''}\n---\nSzerkesztés: pdf_edit (op: set_page_text, page: oldalszám, text: az oldal új teljes szövege) – csak az adott oldal újratördelődik, a többi oldal és a képek érintetlenek. Más műveletek: rotate, delete_pages, reorder, insert_image, watermark. Az editor_edit find/replace is működik: az oldalakat „\\f” karakter választja el.`;
  }
  if (doc.kind === 'archive') {
    return `${head} · ${doc.archiveFormat} · ${doc.entries.length} bejegyzés\n---\n${archiveText(doc)}\n---\nKibontás: a felhasználó a Fájlok panelen kijelöl egy mappát; az AI a fájlok megnyitásához a felhasználótól kérje a kibontást. Egy bejegyzés megnyitására a felhasználó duplán kattinthat.`;
  }
  if (doc.kind === 'image') {
    return `${head}\n---\nKép (${humanSize(doc.size)}).${doc.svg ? ' SVG: a szöveges tartalma a „+ File” szerkesztőben szerkeszthető (a felhasználó a „Szerkesztés szövegként” gombbal nyitja meg).' : ' A kép a felhasználó panelén látható; a szövegét az ocr_file eszközzel olvashatod ki.'}${doc.svg ? `\nSVG tartalom:\n${String(doc.text || '').slice(0, 20000)}` : ''}`;
  }
  if (doc.kind === 'audio' || doc.kind === 'video') {
    return `${head}\n---\n${doc.kind === 'audio' ? 'Hang' : 'Videó'} (${doc.ext.slice(1).toUpperCase()}, ${humanSize(doc.size)}). A felhasználó le tudja játszani. A hangjának szövegét a media_transcribe eszközzel írhatod át (ha be van állítva beszédleírás).`;
  }
  return `${head}\n---\n${doc.message || 'Ez a fájltípus nem jeleníthető meg a TreeAI-ban.'}`;
}
function editTextWith(doc, args) {
  // Közös szövegszerkesztés: find/replace vagy sorcsere a doc.text-en, majd visszaírás a modellbe.
  const text = doc.text || '';
  let result;
  if (args.find !== undefined && args.find !== null && args.find !== '') {
    const find = String(args.find); const rep = args.replace == null ? '' : String(args.replace);
    if (!find) return { ok: false, error: 'A „find” mező üres.' };
    let count = 0; let out = text;
    if (args.all) { const parts = out.split(find); count = parts.length - 1; out = parts.join(rep); }
    else {
      const occ = Math.max(1, Number(args.occurrence) || 1);
      let idx = -1; let from = 0;
      for (let i = 0; i < occ; i++) { idx = out.indexOf(find, from); if (idx < 0) break; from = idx + find.length; }
      if (idx >= 0) { out = out.slice(0, idx) + rep + out.slice(idx + find.length); count = 1; }
    }
    if (!count) return { ok: false, error: `A keresett szöveg nem található: „${find}”.` };
    result = { ok: true, text: out, mode: 'find', replacements: count };
  } else if (args.start_line !== undefined && args.start_line !== null && args.start_line !== '') {
    const lines = text.split('\n');
    const s = Math.max(1, Number(args.start_line) || 1);
    const e = Math.min(lines.length, Number(args.end_line) || s);
    if (e < s) return { ok: false, error: 'Az end_line kisebb, mint a start_line.' };
    const newText = args.new_text == null ? '' : String(args.new_text);
    const add = newText === '' ? [] : newText.split('\n');
    const out = [...lines.slice(0, s - 1), ...add, ...lines.slice(e)];
    result = { ok: true, text: out.join('\n'), mode: 'lines', start: s, end: e, removed: e - s + 1, added: add.length };
  } else return { ok: false, error: 'Adj meg vagy „find” + „replace” mezőt, vagy „start_line” (+ „end_line”) + „new_text” mezőt.' };
  return result;
}
function applyText(doc, text) {
  if (doc.kind === 'document') {
    const t = String(text || '').replace(/\r/g, '');
    doc.paragraphs = t.split('\n');
    doc.text = doc.paragraphs.join('\n');
    if (typeof doc.html === 'string' && (doc.format === 'docx' || doc.format === 'doc')) doc.html = docxhtml.textToHtml(t);
  } else if (doc.kind === 'presentation') {
    // A dia-szövegmezők sorait sorrendben osztjuk szét a mezők között.
    const lines = String(text || '').split('\n');
    const bodies = doc.slides.flatMap((s) => s.bodies);
    let li = 0;
    for (const b of bodies) {
      const n = Math.max(1, b.paragraphs.length);
      b.paragraphs = lines.slice(li, li + n); li += n;
    }
    if (li < lines.length && bodies.length) bodies[bodies.length - 1].paragraphs.push(...lines.slice(li));
    doc.text = presentationEditText(doc);
  } else if (doc.kind === 'spreadsheet') {
    // Egyszerű: az első munkalapot cseréljük le a szöveg tabulátoros soraival.
    const wb = doc._wb;
    const name = wb.SheetNames[doc.view?.active || 0] || wb.SheetNames[0];
    const rows = String(text || '').split('\n').map((l) => l.split('\t').map((c) => {
      const s = c.trim();
      if (s !== '' && /^-?\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
      return c;
    }));
    wb.Sheets[name] = XLSX.utils.aoa_to_sheet(rows);
    doc.view = sheetView(wb, doc.view?.active || 0);
    doc.text = workbookText(doc);
  }
  doc.dirty = true; doc.rev += 1; doc.updatedAt = nowIso();
}
function aiEdit(doc, args = {}) {
  if (!doc) return 'Nincs ilyen megnyitott fájl.';
  if (!doc.editable) return `Hiba: a(z) „${doc.name}” (${doc.kind}) csak megtekinthető, nem szerkeszthető.`;
  if (doc.kind === 'spreadsheet') return aiEditSpreadsheet(doc, args);
  const res = editTextWith(doc, args);
  if (!res.ok) return `Hiba: ${res.error}`;
  if (doc.kind === 'pdf') {
    return applyPdfText(doc, res.text).then((changed) => {
      doc.dirty = true;
      emit('opener:changed', { reason: 'ai', docId: doc.id });
      const what = res.mode === 'find' ? `${res.replacements} szövegrész lecserélve` : `${res.start}–${res.end}. sor lecserélve`;
      return `Kész: a(z) „${doc.name}” PDF célzottan módosítva – ${what} (${changed} oldal újratördelve). A változás még nincs lemezre mentve; a felhasználó látja a nézetben, és menthet.`;
    }).catch((err) => `Hiba: a PDF módosítása nem sikerült: ${err.message || err}`);
  }
  applyText(doc, res.text);
  emit('opener:changed', { reason: 'ai', docId: doc.id });
  const what = res.mode === 'find' ? `${res.replacements} szövegrész lecserélve` : `${res.start}–${res.end}. sor lecserélve`;
  return `Kész: a(z) „${doc.name}” fájl célzottan módosítva – ${what}. A változás még nincs lemezre mentve; a felhasználó látja a nézetben, és menthet (vagy kérheti az editor_save eszközt).`;
}
function aiEditSpreadsheet(doc, args = {}) {
  const wb = doc._wb;
  if (args.find !== undefined && args.find !== null && args.find !== '') {
    const find = String(args.find); const rep = args.replace == null ? '' : String(args.replace);
    let count = 0;
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      for (const addr of Object.keys(ws)) {
        if (addr.startsWith('!')) continue;
        const cell = ws[addr];
        if (!cell || cell.v === undefined || cell.v === null) continue;
        const s = String(cell.v);
        if (!s.includes(find)) continue;
        const out = args.all ? s.split(find).join(rep) : s.replace(find, rep);
        if (out === s) continue;
        const num = out.trim() !== '' && /^-?\d+(?:[.,]\d+)?$/.test(out.trim()) ? Number(out.trim().replace(',', '.')) : null;
        ws[addr] = num !== null ? { t: 'n', v: num } : { t: 's', v: out };
        count++;
        if (!args.all) break;
      }
      if (count && !args.all) break;
    }
    if (!count) return `Hiba: a keresett szöveg nem található a táblázatban: „${find}”.`;
    refreshSheet(doc);
    emit('opener:changed', { reason: 'ai', docId: doc.id });
    return `Kész: a(z) „${doc.name}” táblázatban ${count} cella módosítva („${find}” → „${rep}”). A változás még nincs lemezre mentve.`;
  }
  if (args.start_line !== undefined && args.start_line !== null && args.start_line !== '') {
    const name = wb.SheetNames[doc.view?.active || 0] || wb.SheetNames[0];
    const ws = wb.Sheets[name];
    let rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true }) || [];
    const s = Math.max(1, Number(args.start_line) || 1);
    const e = Math.min(Math.max(rows.length, s), Number(args.end_line) || s);
    const newText = args.new_text == null ? '' : String(args.new_text);
    const add = newText === '' ? [] : [newText.split('\t')];
    rows = [...rows.slice(0, s - 1), ...add, ...rows.slice(e)];
    wb.Sheets[name] = XLSX.utils.aoa_to_sheet(rows);
    refreshSheet(doc);
    emit('opener:changed', { reason: 'ai', docId: doc.id });
    return `Kész: a(z) „${doc.name}” „${name}” munkalapjának ${s}. sora lecserélve. A változás még nincs lemezre mentve.`;
  }
  return 'Hiba: adj meg vagy „find” + „replace” mezőt, vagy „start_line” (+ „end_line”) + „new_text” mezőt.';
}
function aiWrite(doc, args = {}) {
  if (!doc) return 'Nincs ilyen megnyitott fájl.';
  if (!doc.editable) return `Hiba: a(z) „${doc.name}” (${doc.kind}) csak megtekinthető, nem írható át.`;
  const content = args.content === undefined || args.content === null ? '' : String(args.content);
  if (doc.kind === 'spreadsheet') {
    const wb = doc._wb;
    const name = wb.SheetNames[doc.view?.active || 0] || wb.SheetNames[0];
    const rows = content.split('\n').map((l) => l.split('\t').map((c) => {
      const s = c.trim();
      if (s !== '' && /^-?\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
      return c;
    }));
    wb.Sheets[name] = XLSX.utils.aoa_to_sheet(rows);
    refreshSheet(doc);
    emit('opener:changed', { reason: 'ai', docId: doc.id });
    return `Kész: a(z) „${doc.name}” „${name}” munkalapjának teljes tartalma lecserélve. A változás még nincs lemezre mentve.`;
  }
  if (doc.kind === 'pdf') {
    return applyPdfText(doc, content).then((changed) => {
      doc.dirty = true;
      emit('opener:changed', { reason: 'ai', docId: doc.id });
      return `Kész: a(z) „${doc.name}” PDF ${changed} oldala új szöveggel íródott felül (az oldalak száma nem változott; új oldalhoz pdf_edit text_to_pdf vagy insert_image használható). A változás még nincs lemezre mentve; a felhasználó láthatja, és menthet.`;
    }).catch((err) => `Hiba: a PDF módosítása nem sikerült: ${err.message || err}`);
  }
  applyText(doc, content);
  emit('opener:changed', { reason: 'ai', docId: doc.id });
  return `Kész: a(z) „${doc.name}” teljes tartalma lecserélve. A változás még nincs lemezre mentve; a felhasználó láthatja, és menthet.`;
}

/* --------------------------- tartós megnyitás -------------------------- */
function storeFile() { return path.join(getPaths().dataDir, 'opened-files.json'); }
function persist() {
  try {
    const paths = [...docs.values()].map((d) => d.path).filter(Boolean).slice(0, MAX_PERSIST);
    fs.writeFileSync(storeFile(), JSON.stringify({ version: 1, paths }, null, 2));
  } catch (_) { /* ignore */ }
}
async function restore() {
  if (restored) return;
  restored = true;
  try {
    if (!fs.existsSync(storeFile())) return;
    const data = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    for (const p of (data.paths || []).slice(0, MAX_PERSIST)) {
      if (!p || !fs.existsSync(p)) continue;
      if (kindOf(p) === 'text') continue;
      await openPath(p, { silent: true, restore: true });
    }
  } catch (_) { /* ignore */ }
}

function init({ emit } = {}) {
  if (typeof emit === 'function') emitFn = emit;
  restore();
}
function _reset() {
  docs = new Map();
  restored = true;
  try { fs.unlinkSync(storeFile()); } catch (_) { /* ignore */ }
  try { fs.rmSync(tmpRoot(), { recursive: true, force: true }); } catch (_) { /* ignore */ }
}
function publicState() { return { docs: list() }; }

module.exports = {
  init, openPath, list, get: (id) => publicDoc(docs.get(id)), findDoc, close, publicState,
  save, saveAs, setText, setDocHtml, setOcrText, setCell, setSheetText, updateSlideBody, pdfOp,
  extract, openEntry, arcOp, ensureArcZip, aiRead, aiEdit, aiWrite, editTextWith, applyText,
  kindOf, extOf, humanSize, safeJoin, safeEntryName, decodeRtf, encodeRtf, decodeXml, escapeXml,
  listZip, parse7zList, workbookText, sheetView, _reset, _docs: () => docs
};
