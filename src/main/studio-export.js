'use strict';
/*
 * TreeAI 0.4.2 – TreeDocs / TreeSlides export
 *   - PDF: rejtett Electron BrowserWindow + printToPDF (a dokumentum A4, a diasor 16:9 lapokon)
 *   - DOCX: docxhtml.newDocx + a beágyazott képek utólagos beillesztése (word/media + drawing)
 *   - PPTX: pptxgenjs (diák, táblázatok, diagramok, képek, előadói jegyzetek)
 *
 * Az Electron csak a PDF-nél kell; a DOCX/PPTX írás tiszta Node (tesztekben is fut).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const docxhtml = require('./docxhtml');

function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ------------------------------ PDF ------------------------------ */
async function pdfFromHtml(html, opts = {}) {
  const { BrowserWindow } = require('electron');
  const tmp = path.join(os.tmpdir(), `treeai-export-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  let win = null;
  try {
    win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, backgroundThrottling: false } });
    await win.loadFile(tmp);
    await new Promise((r) => setTimeout(r, 250));
    const pdf = await win.webContents.printToPDF(opts.print || {});
    return pdf;
  } finally {
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (_) { /* ignore */ }
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  }
}
function docPrintOptions(doc) {
  const header = String((doc && doc.header) || '').trim();
  const footer = String((doc && doc.footer) || '').trim();
  const ps = (doc && doc.pageSetup) || {};
  const size = ['A4', 'Letter', 'A5', 'A3'].includes(ps.size) ? ps.size : 'A4';
  const landscape = ps.orientation === 'landscape';
  let mmm = Number(ps.margin); if (!Number.isFinite(mmm)) mmm = 18;
  const inch = Math.max(0.2, Math.min(1.8, mmm / 25.4));
  const padmm = Math.max(5, Math.min(45, mmm));
  const head = header ? `<div style="font-size:8px;width:100%;padding:0 ${padmm}mm;color:#6b7770;font-family:Arial,sans-serif;text-align:right;">${escHtml(header)}</div>` : '<div></div>';
  const foot = `<div style="font-size:8px;width:100%;padding:0 ${padmm}mm;color:#6b7770;font-family:Arial,sans-serif;display:flex;justify-content:space-between;"><span>${escHtml(footer)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
  return {
    pageSize: size, landscape, printBackground: true, displayHeaderFooter: true, headerTemplate: head, footerTemplate: foot,
    margins: { top: inch, bottom: inch, left: inch, right: inch }, preferCSSPageSize: false
  };
}
async function docPdf(renderDocHtml, doc) {
  // 0.6.1: a PDF/nyomtatott változat elválasztja a szavakat a beépített szótár szerint (ha a dokban nincs kikapcsolva)
  return pdfFromHtml(renderDocHtml(doc, { hyphenate: true }), { print: docPrintOptions(doc) });
}
async function deckPdf(renderDeckHtml, deck) {
  // A diák CSS-e @page { size: 1280px 720px; margin: 0; } – a preferCSSPageSize ezt veszi át.
  return pdfFromHtml(renderDeckHtml(deck), { print: { printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 }, pageSize: 'A4', landscape: true } });
}
/* Egy dia PNG-ként: a diát külön HTML-ben, 1280×720-as ablakban jelenítjük meg és képernyőképet készítünk. */
async function slidePngs(renderDeckHtml, deck, outDir, onProgress) {
  const { BrowserWindow } = require('electron');
  const d = deck || {};
  const slides = Array.isArray(d.slides) ? d.slides : [];
  if (!slides.length) throw new Error('A diasorban nincs dia.');
  fs.mkdirSync(outDir, { recursive: true });
  const base = String(d.title || 'diasor').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'diasor';
  const files = [];
  let win = null;
  try {
    win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, frame: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, backgroundThrottling: false } });
    for (let i = 0; i < slides.length; i++) {
      const html = renderDeckHtml({ ...d, showNumbers: d.showNumbers !== false, slides: [slides[i]] }).replace('</style>', '.deck{padding:0;gap:0;display:block}body{background:#000}.slide{margin:0;position:fixed;left:0;top:0}.s-num{display:none}</style>');
      const tmp = path.join(os.tmpdir(), `treeai-slide-${Date.now()}-${i}.html`);
      fs.writeFileSync(tmp, html, 'utf8');
      try {
        await win.loadFile(tmp);
        await new Promise((r) => setTimeout(r, 180));
        const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720 });
        const png = img.toPNG();
        const file = path.join(outDir, `${base}-${String(i + 1).padStart(2, '0')}.png`);
        fs.writeFileSync(file, png);
        files.push(file);
        if (typeof onProgress === 'function') { try { onProgress(i + 1, slides.length); } catch (_) { /* ignore */ } }
      } finally { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } }
    }
  } finally { try { if (win && !win.isDestroyed()) win.destroy(); } catch (_) { /* ignore */ } }
  return files;
}

/* ------------------------------ DOCX ------------------------------ */
const IMG_RE = /<img\b[^>]*>/gi;
function imgDims(buf) {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1]; const len = buf.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
    if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fmt = buf.toString('ascii', 12, 16);
      if (fmt === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    }
    if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  } catch (_) { /* ignore */ }
  return null;
}
function drawingXml(rid, n, name, cx, cy) {
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Kép ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${escHtml(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}
/* A HTML-ből a data URI-s képeket kiemeli, helyükre jelölő bekezdés kerül, majd a DOCX-be
 * a kép binárisan (word/media) és rajzolatként (w:drawing) kerül vissza. */
function docxFromHtml(html) {
  const images = [];
  const cleaned = String(html || '').replace(IMG_RE, (tag) => {
    const m = tag.match(/src\s*=\s*["']data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,([A-Za-z0-9+/=\s]+)["']/i);
    if (!m) return '';
    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length) return '';
    const idx = images.length;
    images.push({ ext, buf });
    return `<p>@@TREEAI_IMG_${idx}@@</p>`;
  });
  const zip = new AdmZip(docxhtml.newDocx(cleaned));
  if (!images.length) return zip.toBuffer();
  let docXml = zip.getEntry('word/document.xml').getData().toString('utf8');
  let rels = zip.getEntry('word/_rels/document.xml.rels').getData().toString('utf8');
  let ct = zip.getEntry('[Content_Types].xml').getData().toString('utf8');
  const CT = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
  const usedExt = new Set();
  const MAX_W = Math.round(6.0 * 914400); const MAX_H = Math.round(8.2 * 914400);
  images.forEach((im, i) => {
    const n = i + 1;
    const name = `image${n}.${im.ext}`;
    zip.addFile(`word/media/${name}`, im.buf);
    usedExt.add(im.ext);
    const rid = `rIdTreeAiImg${n}`;
    rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/></Relationships>`);
    const d = imgDims(im.buf) || { w: 800, h: 600 };
    let cx = MAX_W; let cy = Math.round((MAX_W * d.h) / Math.max(1, d.w));
    if (cy > MAX_H) { cy = MAX_H; cx = Math.round((MAX_H * d.w) / Math.max(1, d.h)); }
    const marker = `@@TREEAI_IMG_${i}@@`;
    const re = new RegExp(`<w:p>(?:(?!</w:p>).)*?${marker.replace(/[@]/g, '@')}(?:(?!</w:p>).)*?</w:p>`);
    if (re.test(docXml)) docXml = docXml.replace(re, drawingXml(rid, n, name, cx, cy));
    else docXml = docXml.replace(marker, '');
  });
  for (const ext of usedExt) {
    if (!new RegExp(`Extension="${ext}"`, 'i').test(ct)) ct = ct.replace('</Types>', `<Default Extension="${ext}" ContentType="${CT[ext]}"/></Types>`);
  }
  zip.updateFile('word/document.xml', Buffer.from(docXml, 'utf8'));
  zip.updateFile('word/_rels/document.xml.rels', Buffer.from(rels, 'utf8'));
  zip.updateFile('[Content_Types].xml', Buffer.from(ct, 'utf8'));
  return zip.toBuffer();
}

/* ------------------------------ PPTX ------------------------------ */
function hex(c, fallback) { const s = String(c || '').replace('#', ''); return /^[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : fallback; }
async function pptxFromDeck(deck) {
  const PptxGenJS = require('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'TREEAI_16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'TREEAI_16x9';
  pptx.title = String((deck && deck.title) || 'Diasor');
  const t = (deck && deck.theme) || {};
  const bg = hex(t.bg, '0F1F18'); const fg = hex(t.fg, 'F2F7F3'); const accent = hex(t.accent, '57C98A'); const accent2 = hex(t.accent2, 'F2C14E');
  const font = String(t.font || 'Arial').split(',')[0].replace(/["']/g, '').trim() || 'Arial';
  const titleFont = String(t.titleFont || font).split(',')[0].replace(/["']/g, '').trim() || font;
  const W = 13.333; const H = 7.5;
  const slides = Array.isArray(deck && deck.slides) ? deck.slides : [];
  slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: bg };
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.09, fill: { color: accent }, line: { color: accent, width: 0 } });
    const num = { x: W - 1.25, y: H - 0.45, w: 1.0, h: 0.3, fontSize: 11, color: fg, transparency: 40, align: 'right', fontFace: font };
    const titleBox = (extra = {}) => slide.addText(String(s.title || ''), { x: 0.7, y: 0.45, w: W - 1.4, h: 1.0, fontSize: 32, bold: true, color: fg, fontFace: titleFont, valign: 'middle', ...extra });
    const bullets = (arr, x, y, w, h, size) => slide.addText((arr || []).filter((b) => String(b).trim()).map((b) => ({ text: String(b), options: { bullet: { code: '2022' }, breakLine: true } })), { x, y, w, h, fontSize: size || 20, color: fg, fontFace: font, valign: 'top', paraSpaceAfter: 8 });
    switch (s.layout) {
      case 'title':
        slide.addText(String(s.title || ''), { x: 0.9, y: 2.2, w: W - 1.8, h: 1.8, fontSize: 46, bold: true, color: fg, fontFace: titleFont, align: 'center', valign: 'middle' });
        if (s.subtitle) slide.addText(String(s.subtitle), { x: 0.9, y: 4.1, w: W - 1.8, h: 0.9, fontSize: 22, color: fg, transparency: 18, fontFace: font, align: 'center' });
        slide.addShape(pptx.ShapeType.rect, { x: W / 2 - 1.1, y: 3.95, w: 2.2, h: 0.06, fill: { color: accent2 }, line: { color: accent2, width: 0 } });
        break;
      case 'section':
        slide.addText(String(s.title || ''), { x: 0.9, y: 2.4, w: W - 1.8, h: 1.6, fontSize: 44, bold: true, color: accent, fontFace: titleFont, align: 'center' });
        if (s.subtitle) slide.addText(String(s.subtitle), { x: 0.9, y: 4.1, w: W - 1.8, h: 0.8, fontSize: 22, color: fg, fontFace: font, align: 'center' });
        break;
      case 'bullets':
        titleBox(); bullets(s.bullets, 0.9, 1.75, W - 1.8, H - 2.4, 22);
        break;
      case 'image': {
        titleBox({ h: 0.8, y: 0.35 });
        const img = s.image && s.image.src;
        if (img && /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(img)) {
          try { slide.addImage({ data: img, x: 0.9, y: 1.35, w: W - 1.8, h: H - 2.5, sizing: { type: 'contain', w: W - 1.8, h: H - 2.5 } }); } catch (_) { /* ignore */ }
        }
        if (s.image && s.image.caption) slide.addText(String(s.image.caption), { x: 0.9, y: H - 1.05, w: W - 1.8, h: 0.5, fontSize: 14, color: fg, transparency: 25, italic: true, fontFace: font, align: 'center' });
        break;
      }
      case 'two-col': {
        titleBox({ h: 0.8, y: 0.35 });
        const colW = (W - 2.2) / 2;
        [s.left || {}, s.right || {}].forEach((c, i) => {
          const x = 0.8 + i * (colW + 0.6);
          if (c.title) slide.addText(String(c.title), { x, y: 1.4, w: colW, h: 0.55, fontSize: 22, bold: true, color: accent, fontFace: titleFont });
          if (c.text) slide.addText(String(c.text), { x, y: 2.0, w: colW, h: 1.2, fontSize: 16, color: fg, fontFace: font, valign: 'top' });
          bullets(c.bullets, x, c.text ? 3.2 : 2.0, colW, H - (c.text ? 4.0 : 2.8), 17);
        });
        break;
      }
      case 'quote':
        slide.addShape(pptx.ShapeType.rect, { x: 0.9, y: 1.9, w: 0.08, h: 3.3, fill: { color: accent }, line: { color: accent, width: 0 } });
        slide.addText(`„${String((s.quote && s.quote.text) || '')}”`, { x: 1.25, y: 1.8, w: W - 2.4, h: 3.2, fontSize: 30, italic: true, color: fg, fontFace: titleFont, valign: 'middle' });
        if (s.quote && s.quote.by) slide.addText(`– ${String(s.quote.by)}`, { x: 1.25, y: 5.1, w: W - 2.4, h: 0.6, fontSize: 18, color: fg, transparency: 25, fontFace: font });
        break;
      case 'code': {
        if (s.title) titleBox({ h: 0.8, y: 0.35 });
        slide.addShape(pptx.ShapeType.roundRect, { x: 0.8, y: s.title ? 1.35 : 0.7, w: W - 1.6, h: s.title ? H - 2.2 : H - 1.4, fill: { color: '000000', transparency: 55 }, line: { color: accent, width: 1 }, rectRadius: 0.08 });
        slide.addText(String((s.code && s.code.text) || ''), { x: 1.05, y: s.title ? 1.55 : 0.9, w: W - 2.1, h: s.title ? H - 2.6 : H - 1.8, fontSize: 15, color: 'EAF5EE', fontFace: 'Consolas', valign: 'top', margin: 4 });
        break;
      }
      case 'table': {
        titleBox({ h: 0.8, y: 0.35 });
        const rows = ((s.table && s.table.rows) || []).map((r, ri) => (r || []).map((c) => ({ text: String(c == null ? '' : c), options: { bold: ri === 0, fill: { color: ri === 0 ? accent : bg }, color: ri === 0 ? bg : fg, fontSize: 15, fontFace: font } })));
        if (rows.length) slide.addTable(rows, { x: 0.8, y: 1.35, w: W - 1.6, border: { type: 'solid', color: fg, pt: 0.75, transparency: 50 }, autoPage: false, valign: 'middle' });
        break;
      }
      case 'chart': {
        if (s.title) titleBox({ h: 0.8, y: 0.35 });
        const c = s.chart || {};
        const labels = (c.labels || []).map((x) => String(x));
        const values = (c.values || []).map((v) => Number(v) || 0);
        if (labels.length && values.length) {
          const type = c.type === 'line' ? pptx.ChartType.line : c.type === 'pie' ? pptx.ChartType.pie : pptx.ChartType.bar;
          const data = [{ name: c.title || 'Adat', labels, values }];
          const opt = { x: 0.8, y: s.title ? 1.3 : 0.6, w: W - 1.6, h: H - (s.title ? 2.0 : 1.3), showLegend: c.type === 'pie', legendPos: 'r', showValue: c.type !== 'line', dataLabelColor: c.type === 'pie' ? bg : fg, chartColors: [accent, accent2, '6AA9FF', 'FF8FAB', 'B197FC', '66D9E8'], catAxisLabelColor: fg, valAxisLabelColor: fg, catAxisLineColor: fg, valAxisLineColor: fg, showTitle: false };
          if (c.type === 'pie') slide.addChart(type, data, { ...opt, dataLabelPosition: 'bestFit' });
          else slide.addChart(type, data, opt);
        } else if (c.title) slide.addText(String(c.title), { x: 0.9, y: 3, w: W - 1.8, h: 1, fontSize: 24, color: fg, align: 'center' });
        break;
      }
      default:
        if (s.title) titleBox();
        if (s.subtitle) slide.addText(String(s.subtitle), { x: 0.9, y: 1.6, w: W - 1.8, h: 1.0, fontSize: 20, color: fg, fontFace: font });
    }
    slide.addText(`${idx + 1} / ${slides.length}`, num);
    if (s.notes) slide.addNotes(String(s.notes));
  });
  if (!slides.length) { const slide = pptx.addSlide(); slide.background = { color: bg }; slide.addText(String((deck && deck.title) || ''), { x: 0.9, y: 2.6, w: W - 1.8, h: 1.5, fontSize: 40, color: fg, bold: true, align: 'center' }); }
  const out = await pptx.write({ outputType: 'nodebuffer' });
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

module.exports = { pdfFromHtml, docPrintOptions, docPdf, deckPdf, slidePngs, docxFromHtml, pptxFromDeck, imgDims, drawingXml };
