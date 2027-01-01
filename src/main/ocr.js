'use strict';
/*
 * TreeAI – helyi OCR (szkennelt PDF és kép szövegének felismerése)
 * ----------------------------------------------------------------
 * Teljesen helyi megoldás: tesseract.js (WebAssembly-ben futó Tesseract) végzi a
 * felismerést, a PDF-oldalakat a pdf-to-img rendereli PNG-vé. Nincs szükség külső
 * szolgáltatásra vagy API-kulcsra. A nyelvi adatfájlok (eng, hun, …) az első
 * használatkor töltődnek le a Tesseract nyilvános tükréből, és a gép cache
 * mappájában maradnak; utána internet nélkül is működik.
 *
 * A nehéz csomagok (tesseract.js, pdf-to-img) csak használatkor töltődnek be,
 * így az app indulása nem lassul.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif']);
const PDF_EXT = new Set(['.pdf']);
const LANGS = [
  { id: 'eng', label: 'angol' },
  { id: 'hun', label: 'magyar' },
  { id: 'deu', label: 'német' },
  { id: 'fra', label: 'francia' },
  { id: 'spa', label: 'spanyol' },
  { id: 'ita', label: 'olasz' },
  { id: 'pol', label: 'lengyel' },
  { id: 'ron', label: 'román' },
  { id: 'slk', label: 'szlovák' },
  { id: 'ukr', label: 'ukrán' },
  { id: 'rus', label: 'orosz' }
];

let cacheDirOverride = null;
function setCacheDir(dir) { cacheDirOverride = dir || null; }
function langCacheDir() {
  if (cacheDirOverride) return cacheDirOverride;
  if (process.env.TREEAI_OCR_CACHE) return process.env.TREEAI_OCR_CACHE;
  return path.join(os.tmpdir(), 'treeai-ocr-lang');
}

function normalizeLangs(lang) {
  const known = new Set(LANGS.map((l) => l.id));
  const list = String(lang || 'eng').split(/[+,\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => known.has(s));
  return [...new Set(list.length ? list : ['eng'])];
}

function cleanText(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function requireModule(name, message) {
  try { return require(name); } catch (err) {
    const e = new Error(message); e.code = 'OCR_MISSING_DEPENDENCY'; throw e;
  }
}

async function createWorker(lang, onProgress) {
  const T = requireModule('tesseract.js', 'A helyi OCR motor (tesseract.js) nincs telepítve. Futtasd: npm install');
  const langs = normalizeLangs(lang);
  const dir = langCacheDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  return T.createWorker(langs, 1, {
    cachePath: dir,
    logger: (m) => { if (typeof onProgress === 'function' && m && m.status) { try { onProgress({ status: m.status, progress: Number(m.progress) || 0 }); } catch (_) { /* ignore */ } } }
  });
}

/* Egy kép (fájlútvonal vagy Buffer) szövegének felismerése. */
async function recognizeImage(input, { lang = 'eng', onProgress } = {}) {
  const langs = normalizeLangs(lang);
  const worker = await createWorker(lang, onProgress);
  try {
    const { data } = await worker.recognize(input);
    return { text: cleanText(data && data.text), confidence: Math.round(Number(data && data.confidence) || 0), pages: 1, lang: langs.join('+') };
  } finally { try { await worker.terminate(); } catch (_) { /* ignore */ } }
}

/* PDF oldalainak renderelése PNG Buffer-ekké. */
async function pdfToImages(input, { scale = 2, maxPages = 8 } = {}) {
  let mod;
  try { mod = await import('pdf-to-img'); } catch (err) {
    const e = new Error('A PDF-oldalak képként rendereléséhez a pdf-to-img csomag kell (npm install pdf-to-img).'); e.code = 'OCR_MISSING_DEPENDENCY'; throw e;
  }
  const limit = Math.max(1, Math.min(50, Number(maxPages) || 8));
  const doc = await mod.pdf(input, { scale });
  const pages = [];
  for await (const page of doc) {
    pages.push(page);
    if (pages.length >= limit) break;
  }
  return pages;
}

/* Szkennelt PDF szövegének felismerése oldalanként (maxPages oldalig). */
async function recognizePdf(input, { lang = 'eng', maxPages = 8, onProgress } = {}) {
  const langs = normalizeLangs(lang);
  const pages = await pdfToImages(input, { maxPages });
  if (!pages.length) return { text: '', confidence: 0, pages: 0, lang: langs.join('+') };
  const worker = await createWorker(lang, onProgress);
  try {
    const texts = []; let confSum = 0;
    for (let i = 0; i < pages.length; i++) {
      if (typeof onProgress === 'function') { try { onProgress({ status: 'page', page: i + 1, pages: pages.length, progress: i / pages.length }); } catch (_) { /* ignore */ } }
      const { data } = await worker.recognize(pages[i]);
      texts.push(cleanText(data && data.text));
      confSum += Number(data && data.confidence) || 0;
    }
    return { text: texts.filter(Boolean).join('\n\n').trim(), confidence: Math.round(confSum / pages.length), pages: pages.length, lang: langs.join('+') };
  } finally { try { await worker.terminate(); } catch (_) { /* ignore */ } }
}

function isImage(file) { return IMAGE_EXT.has(path.extname(String(file || '')).toLowerCase()); }
function isPdf(file) { return PDF_EXT.has(path.extname(String(file || '')).toLowerCase()); }

/* Fájl szövegének felismerése: kép vagy PDF. */
async function recognizeFile(file, { lang = 'eng', maxPages = 8, onProgress } = {}) {
  const abs = path.resolve(String(file || ''));
  if (!fs.existsSync(abs)) throw new Error(`Nincs ilyen fájl: ${abs}`);
  const stat = fs.statSync(abs);
  if (!stat.isFile()) throw new Error('Csak fájlt lehet OCR-rel olvasni.');
  if (stat.size > 40 * 1024 * 1024) throw new Error('A fájl túl nagy az OCR-hez (max 40 MB).');
  if (isPdf(abs)) return recognizePdf(abs, { lang, maxPages, onProgress });
  if (isImage(abs)) return recognizeImage(abs, { lang, onProgress });
  throw new Error('Az OCR csak PDF-et és képet (.png, .jpg, .webp, .bmp, .tif) tud olvasni.');
}

module.exports = { LANGS, IMAGE_EXT, PDF_EXT, recognizeImage, recognizePdf, recognizeFile, pdfToImages, isImage, isPdf, normalizeLangs, cleanText, setCacheDir, langCacheDir };
