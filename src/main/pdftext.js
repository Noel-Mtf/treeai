'use strict';
/*
 * TreeAI 0.6.1 – PDF szövegréteg (szóhelyek)
 * ==========================================
 * A pdf.js segítségével kiolvassa egy PDF oldalának szövegdarabjait a helyükkel és
 * méretükkel együtt (látható, bal felső origójú koordinátákban). Ezt használja a PDF
 * Szerkesztő „szöveg átírása a helyén” művelete (edit_text): megkeresi a régi szöveget,
 * letakarja a helyét, és ugyanakkora betűmérettel, a helyére írja az újat.
 */
const fs = require('fs');
const path = require('path');
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}
function standardFontsUrl() {
  try { return path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep; } catch (_) { return undefined; }
}

/** Egy oldal szövegdarabjai: {width, height, rotation, items:[{str,x,y,w,h,size}]}. */
async function pageItems(fileOrBuf, pageNo = 1, opts = {}) {
  const pdfjs = await loadPdfjs();
  const data = Buffer.isBuffer(fileOrBuf) ? new Uint8Array(fileOrBuf) : new Uint8Array(fs.readFileSync(String(fileOrBuf)));
  const params = { data, useSystemFonts: false, disableFontFace: true, verbosity: 0, isEvalSupported: false };
  const sf = standardFontsUrl();
  if (sf) params.standardFontDataUrl = sf;
  if (opts.password) params.password = String(opts.password);
  const doc = await pdfjs.getDocument(params).promise;
  try {
    const n = Math.max(1, Math.min(doc.numPages, Number(pageNo) || 1));
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = [];
    for (const it of tc.items || []) {
      if (typeof it.str !== 'string' || !it.str.length) continue;
      const tr = pdfjs.Util.transform(vp.transform, it.transform);
      const size = Math.max(1, Math.hypot(tr[2], tr[3]) || it.height || 10);
      const w = Math.max(0, Number(it.width) || 0);
      const x = tr[4];
      const y = tr[5];
      items.push({
        str: it.str, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
        w: Math.round(w * 100) / 100, h: Math.round(size * 100) / 100, size: Math.round(size * 100) / 100,
        // a látható doboz (bal felső origó): a talpvonaltól kb. 0,8 méret felfelé, 0,25 lefelé
        box: { x: Math.round(x * 100) / 100, y: Math.round((y - size * 0.8) * 100) / 100, w: Math.round(w * 100) / 100, h: Math.round(size * 1.05 * 100) / 100 }
      });
    }
    return { width: vp.width, height: vp.height, rotation: vp.rotation || 0, items };
  } finally { try { await doc.destroy(); } catch (_) { /* ignore */ } }
}

function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

/**
 * A keresett szöveg helye az oldalon: a találatot fedő szövegdarabok közös doboza.
 * Több szóköz, sortörés és kis/nagybetű eltérés nem számít. Visszaad: {x,y,w,h,size,text} vagy null.
 */
function findRect(items, query) {
  const q = norm(query).toLowerCase();
  if (!q) return null;
  // darabok összefűzése szóközzel, és minden darabhoz a pozíció a fűzött szövegben
  let joined = ''; const spans = [];
  for (const it of items) {
    const s = String(it.str || '');
    if (joined && !/\s$/.test(joined) && !/^\s/.test(s)) joined += ' ';
    const start = joined.length;
    joined += s;
    spans.push({ it, start, end: joined.length });
  }
  const low = joined.toLowerCase();
  let pos = low.indexOf(q);
  if (pos < 0) {
    // próba szóközök nélkül (a PDF-ek gyakran külön darabokra vágják a szavakat)
    const flat = low.replace(/\s+/g, ''); const qf = q.replace(/\s+/g, '');
    const p2 = flat.indexOf(qf);
    if (p2 < 0) return null;
    // visszakeressük a fűzött szövegbeli helyet
    let seen = 0; pos = -1;
    for (let i = 0; i < low.length; i++) {
      if (/\s/.test(low[i])) continue;
      if (seen === p2) { pos = i; break; }
      seen++;
    }
    if (pos < 0) return null;
    const endIdx = (() => { let c = 0; let i = pos; for (; i < low.length; i++) { if (/\s/.test(low[i])) continue; c++; if (c >= qf.length) break; } return i + 1; })();
    const hit = spans.filter((sp) => sp.end > pos && sp.start < endIdx);
    if (!hit.length) return null;
    return unionRect(hit.map((h) => h.it), joined.slice(pos, endIdx));
  }
  const end = pos + q.length;
  const hit = spans.filter((sp) => sp.end > pos && sp.start < end);
  if (!hit.length) return null;
  return unionRect(hit.map((h) => h.it), joined.slice(pos, end));
}
function unionRect(list, text) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let size = 0;
  for (const it of list) {
    const b = it.box || { x: it.x, y: it.y - it.size * 0.8, w: it.w, h: it.size * 1.05 };
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    size = Math.max(size, it.size || 10);
  }
  if (!Number.isFinite(x0)) return null;
  return { x: Math.round(x0 * 100) / 100, y: Math.round(y0 * 100) / 100, w: Math.round((x1 - x0) * 100) / 100, h: Math.round((y1 - y0) * 100) / 100, size: Math.round(size * 100) / 100, text: String(text || '') };
}

module.exports = { pageItems, findRect, norm };
