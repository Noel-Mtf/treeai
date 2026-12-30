'use strict';
/**
 * PDF szerkesztő (0.3.8) – pdf-lib.
 * Műveletek: info, rotate (oldal(ak) forgatása), delete_pages, reorder, insert_image (képből új oldal),
 * watermark (szöveg ráírása minden oldalra), text_to_pdf (szövegből új PDF), replace_text (a kiolvasott szöveg
 * szerkesztése → új PDF, a régi szövegréteg helyett).
 * Beszkennelt PDF-nél (nincs szövegréteg) a replace_text egyértelmű üzenetet ad.
 */
const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, degrees, rgb } = require('pdf-lib');
const WINANSI = /^[\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]*$/;
/* A WinAnsi-ba nem illő betűket (pl. ő, ű) csak azoknál cseréli: a többit (é, á, ö, Ú…) megtartja. */
function safeText(t) {
  const s = String(t == null ? '' : t);
  if (WINANSI.test(s)) return s;
  return s.replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, (ch) => {
    const f = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /^[\x20-\x7E]+$/.test(f) ? f : '?';
  });
}
async function load(abs) {
  if (!fs.existsSync(abs)) throw new Error('A PDF nem található: ' + abs);
  const doc = await PDFDocument.load(fs.readFileSync(abs), { ignoreEncryption: true, updateMetadata: false });
  return doc;
}
async function info(abs) {
  const doc = await load(abs);
  let chars = 0;
  try { const { extractPdf } = require('./docparse'); chars = String(extractPdf(fs.readFileSync(abs)) || '').length; } catch (_) {}
  return { pages: doc.getPageCount(), textChars: chars, scanned: chars < 20 };
}
function pageList(pages, count) {
  if (!Array.isArray(pages) || !pages.length) throw new Error('Add meg az oldalakat (pages: [1,2,…], 1-től számozva).');
  return pages.map((n) => { const i = Number(n) - 1; if (!Number.isInteger(i) || i < 0 || i >= count) throw new Error(`Nincs ${n}. oldal (összesen ${count}).`); return i; });
}
async function edit(abs, op, args = {}, outAbs) {
  const doc = await load(abs);
  const count = doc.getPageCount();
  const name = String(op || '').toLowerCase();
  const log = [];
  if (name === 'rotate') {
    const idx = args.pages && args.pages.length ? pageList(args.pages, count) : [...Array(count).keys()];
    const deg = ((Math.round(Number(args.degrees ?? 90)) % 360) + 360) % 360;
    for (const i of idx) { const p = doc.getPage(i); p.setRotation(degrees((p.getRotation().angle + deg) % 360)); }
    log.push(`elforgatva ${deg}° (${idx.map((i) => i + 1).join(', ')}. oldal)`);
  } else if (name === 'delete_pages') {
    const idx = pageList(args.pages, count).sort((a, b) => b - a);
    if (idx.length >= count) throw new Error('Nem törölhető minden oldal.');
    for (const i of idx) doc.removePage(i);
    log.push(`törölve: ${idx.map((i) => i + 1).sort((a, b) => a - b).join(', ')}. oldal`);
  } else if (name === 'reorder') {
    const order = pageList(args.order || args.pages, count);
    if (order.length !== count || new Set(order).size !== count) throw new Error(`A reorder-nek minden oldalt pontosan egyszer kell felsorolnia (1..${count}).`);
    const out = await PDFDocument.create();
    const src = await PDFDocument.load(fs.readFileSync(abs), { ignoreEncryption: true });
    const copied = await out.copyPages(src, order);
    copied.forEach((p) => out.addPage(p));
    log.push('oldalak új sorrendje: ' + order.map((i) => i + 1).join(', '));
    return finish(out, abs, outAbs, log);
  } else if (name === 'insert_image') {
    const imgPath = String(args.image || '');
    if (!fs.existsSync(imgPath)) throw new Error('A kép nem található: ' + imgPath);
    const buf = fs.readFileSync(imgPath);
    const ext = path.extname(imgPath).toLowerCase();
    let img;
    if (ext === '.jpg' || ext === '.jpeg') img = await doc.embedJpg(buf);
    else if (ext === '.png') img = await doc.embedPng(buf);
    else throw new Error('Csak PNG vagy JPEG kép szúrható be (a PDF-be ágyazás miatt).');
    const page = doc.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    log.push(`kép beszúrva új oldalként: ${path.basename(imgPath)}`);
  } else if (name === 'watermark' || name === 'text') {
    const text = String(args.text || '').trim();
    if (!text) throw new Error('Add meg a ráírandó szöveget (text).');
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const size = Math.max(8, Math.min(Number(args.size) || 36, 200));
    const color = args.color ? rgb(Number(args.color[0]) / 255, Number(args.color[1]) / 255, Number(args.color[2]) / 255) : rgb(0.6, 0.6, 0.6);
    const opacity = Math.max(0.05, Math.min(Number(args.opacity) || 0.35, 1));
    const safe = safeText(text);
    for (const p of doc.getPages()) {
      const w = p.getWidth(), h = p.getHeight();
      const tw = font.widthOfTextAtSize(safe, size);
      const x = args.x !== undefined ? Number(args.x) : Math.max(4, (w - tw) / 2);
      const y = args.y !== undefined ? Number(args.y) : (args.top ? h - size - 20 : Math.max(4, (h - size) / 2));
      p.drawText(safe, { x, y, size, font, color, opacity, rotate: degrees(Number(args.angle) || 0) });
    }
    log.push(`szöveg ráírva minden oldalra: „${text.slice(0, 60)}”`);
  } else if (name === 'text_to_pdf') {
    const text = String(args.text || '');
    if (!text.trim()) throw new Error('Üres szövegből nem lesz PDF.');
    const out = await PDFDocument.create();
    const font = await out.embedFont(StandardFonts.Helvetica);
    const size = Math.max(8, Math.min(Number(args.size) || 12, 48));
    const maxW = 515, lineH = size * 1.35;
    const lines = [];
    for (const raw of safeText(text).split(/\r?\n/)) {
      let cur = '';
      for (const word of raw.split(' ')) {
        const test = cur ? cur + ' ' + word : word;
        if (font.widthOfTextAtSize(test, size) > maxW && cur) { lines.push(cur); cur = word; } else cur = test;
      }
      lines.push(cur);
    }
    let page = out.addPage([595.28, 841.89]); let y = 841.89 - 50;
    for (const line of lines) {
      if (y < 50) { page = out.addPage([595.28, 841.89]); y = 841.89 - 50; }
      page.drawText(line, { x: 40, y, size, font, color: rgb(0.1, 0.1, 0.1) }); y -= lineH;
    }
    log.push(`szövegből új PDF (${out.getPageCount()} oldal)`);
    return finish(out, abs, outAbs, log);
  } else {
    throw new Error(`Ismeretlen PDF-művelet: ${op}. Használható: rotate, delete_pages, reorder, insert_image, watermark, text_to_pdf.`);
  }
  return finish(doc, abs, outAbs, log);
}
async function finish(doc, abs, outAbs, log) {
  const target = outAbs ? path.resolve(outAbs) : abs;
  const bytes = await doc.save({ useObjectStreams: false });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  return { ok: true, path: target, pages: doc.getPageCount(), bytes: bytes.length, log };
}
/** Szöveges PDF tartalmának cseréje: a kiolvasott szöveget a felhasználó/AI szerkeszti, új PDF készül belőle. */
async function replaceText(abs, newText, outAbs) {
  const inf = await info(abs);
  if (inf.scanned) return { ok: false, error: 'A PDF beszkennelt (nincs szövegréteg), a szövege nem szerkeszthető közvetlenül. Az ocr_file eszközzel olvasható ki, utána szövegből új PDF készíthető (text_to_pdf).' };
  return edit(abs, 'text_to_pdf', { text: newText }, outAbs);
}

/* ---------------- oldalankénti szövegszerkesztés (0.3.9) ------------------ */
/** Egy oldal szövegének kiolvasása: az adott oldalból egyoldalas PDF készül, abból olvassuk a szöveget. */
async function pageTexts(abs, maxPages = 80) {
  const buf = fs.readFileSync(abs);
  const src = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  const count = src.getPageCount();
  const limit = Math.max(1, Math.min(count, Number(maxPages) || 80));
  const out = [];
  let extractPdf = null;
  try { extractPdf = require('./docparse').extractPdf; } catch (_) { extractPdf = null; }
  for (let i = 0; i < limit; i++) {
    let text = '';
    if (extractPdf) {
      try {
        const one = await PDFDocument.create();
        const [p] = await one.copyPages(src, [i]);
        one.addPage(p);
        const b = await one.save({ useObjectStreams: false });
        text = String(extractPdf(Buffer.from(b)) || '');
      } catch (_) { text = ''; }
    }
    out.push(text.length > 20000 ? text.slice(0, 20000) + '\n…' : text);
  }
  return { pages: count, texts: out, limited: count > limit };
}
/** Szöveg tördelése és kirajzolása egy oldalra (A4-től eltérő méretnél is). */
function wrapLines(font, text, size, maxW) {
  const lines = [];
  for (const raw of String(text == null ? '' : text).replace(/\r/g, '').split('\n')) {
    if (raw === '') { lines.push(''); continue; }
    let cur = '';
    for (const word of raw.split(' ')) {
      const test = cur ? cur + ' ' + word : word;
      if (font.widthOfTextAtSize(test, size) > maxW && cur) { lines.push(cur); cur = word; } else cur = test;
    }
    lines.push(cur);
  }
  return lines;
}
/** Egy oldal szövegének cseréje: az adott oldal újratördelődik (ugyanakkora, forgatás nélküli lap), a többi oldal érintetlen. */
async function setPageText(abs, pageNo, text, outAbs) {
  const src = await load(abs);
  const count = src.getPageCount();
  const idx = Number(pageNo) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= count) throw new Error(`Nincs ${pageNo}. oldal (összesen ${count}).`);
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const size = 11, margin = 42, lineH = size * 1.4;
  for (let i = 0; i < count; i++) {
    if (i !== idx) {
      const [p] = await out.copyPages(src, [i]);
      out.addPage(p);
      continue;
    }
    const sp = src.getPage(idx);
    const { width, height } = sp.getSize();
    const page = out.addPage([width, height]);
    const lines = wrapLines(font, safeText(String(text == null ? '' : text)), size, Math.max(40, width - margin * 2));
    let y = height - margin - size;
    let p = page;
    for (const line of lines) {
      if (y < margin) {
        const np = out.addPage([width, height]);
        p = np; y = height - margin - size;
      }
      if (line) p.drawText(line, { x: margin, y, size, font, color: rgb(0.1, 0.1, 0.1) });
      y -= lineH;
    }
  }
  const target = outAbs ? path.resolve(outAbs) : abs;
  const bytes = await out.save({ useObjectStreams: false });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  return { ok: true, path: target, pages: out.getPageCount(), bytes: bytes.length };
}
module.exports = { info, edit, replaceText, safeText, pageTexts, setPageText };
