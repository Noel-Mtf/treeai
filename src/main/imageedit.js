'use strict';
/**
 * Képszerkesztő az AI számára (0.3.8) – Electron nativeImage + nyers BGRA bitmap-műveletek.
 * Támogatott műveletek: resize, crop, rotate (90/180/270), flip (h/v), grayscale, invert,
 * brightness, contrast. A kimenet PNG/JPEG/WebP; más formátumnál PNG-ként ment.
 * Nem írható vissza: gif, heic, ico, svg, bmp, avif, tif, raw – ilyenkor PNG-be ment.
 */
const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');
const WRITABLE = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const READABLE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.tif', '.tiff']);
function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
function mapPixels(img, fn) {
  const size = img.getSize();
  const buf = img.toBitmap();
  for (let i = 0; i + 3 < buf.length; i += 4) {
    const b = buf[i], g = buf[i + 1], r = buf[i + 2];
    const out = fn(r, g, b);
    buf[i] = clamp(out[2]); buf[i + 1] = clamp(out[1]); buf[i + 2] = clamp(out[0]);
  }
  return nativeImage.createFromBitmap(buf, { width: size.width, height: size.height });
}
function flipImage(img, dir) {
  const size = img.getSize();
  const src = img.toBitmap();
  const out = Buffer.from(src);
  const w = size.width, h = size.height;
  const px = (x, y) => ((y * w + x) * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = dir === 'h' ? w - 1 - x : x;
      const sy = dir === 'v' ? h - 1 - y : y;
      const si = px(sx, sy), di = px(x, y);
      out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
    }
  }
  return nativeImage.createFromBitmap(out, { width: w, height: h });
}
function rotateImage(img, deg) {
  const { width: w, height: h } = img.getSize();
  const src = img.toBitmap();
  const nw = deg === 180 ? w : h, nh = deg === 180 ? h : w;
  const out = Buffer.alloc(nw * nh * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let dx, dy;
    if (deg === 90) { dx = h - 1 - y; dy = x; } else if (deg === 180) { dx = w - 1 - x; dy = h - 1 - y; } else { dx = y; dy = w - 1 - x; }
    const si = (y * w + x) * 4, di = (dy * nw + dx) * 4;
    out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
  }
  return nativeImage.createFromBitmap(out, { width: nw, height: nh });
}

/* 5×7 bittérkép-betűk (ASCII nagybetűk, számok, írásjelek); az ékezetes betűk alapbetűre csonkolva. */
const FONT = {
  ' ': [0,0,0,0,0], '!': [0,0,0x5f,0,0], '"': [0,7,0,7,0], '#': [0x14,0x7f,0x14,0x7f,0x14], '$': [0x24,0x2a,0x7f,0x2a,0x12],
  '%': [0x23,0x13,8,0x64,0x62], '&': [0x36,0x49,0x55,0x22,0x50], "'": [0,5,3,0,0], '(': [0,0x1c,0x22,0x41,0], ')': [0,0x41,0x22,0x1c,0],
  '*': [0x14,8,0x3e,8,0x14], '+': [8,8,0x3e,8,8], ',': [0,0x50,0x30,0,0], '-': [8,8,8,8,8], '.': [0,0x60,0x60,0,0], '/': [0x20,0x10,8,4,2],
  '0': [0x3e,0x51,0x49,0x45,0x3e], '1': [0,0x42,0x7f,0x40,0], '2': [0x42,0x61,0x51,0x49,0x46], '3': [0x21,0x41,0x45,0x4b,0x31],
  '4': [0x18,0x14,0x12,0x7f,0x10], '5': [0x27,0x45,0x45,0x45,0x39], '6': [0x3c,0x4a,0x49,0x49,0x30], '7': [1,0x71,9,5,3],
  '8': [0x36,0x49,0x49,0x49,0x36], '9': [6,0x49,0x49,0x29,0x1e], ':': [0,0x36,0x36,0,0], ';': [0,0x56,0x36,0,0], '<': [8,0x14,0x22,0x41,0],
  '=': [0x14,0x14,0x14,0x14,0x14], '>': [0,0x41,0x22,0x14,8], '?': [2,1,0x51,9,6], '@': [0x32,0x49,0x79,0x41,0x3e],
  'A': [0x7e,0x11,0x11,0x11,0x7e], 'B': [0x7f,0x49,0x49,0x49,0x36], 'C': [0x3e,0x41,0x41,0x41,0x22], 'D': [0x7f,0x41,0x41,0x22,0x1c],
  'E': [0x7f,0x49,0x49,0x49,0x41], 'F': [0x7f,9,9,9,1], 'G': [0x3e,0x41,0x49,0x49,0x7a], 'H': [0x7f,8,8,8,0x7f], 'I': [0,0x41,0x7f,0x41,0],
  'J': [0x20,0x40,0x41,0x3f,1], 'K': [0x7f,8,0x14,0x22,0x41], 'L': [0x7f,0x40,0x40,0x40,0x40], 'M': [0x7f,2,0x0c,2,0x7f], 'N': [0x7f,4,8,0x10,0x7f],
  'O': [0x3e,0x41,0x41,0x41,0x3e], 'P': [0x7f,9,9,9,6], 'Q': [0x3e,0x41,0x51,0x21,0x5e], 'R': [0x7f,9,0x19,0x29,0x46], 'S': [0x46,0x49,0x49,0x49,0x31],
  'T': [1,1,0x7f,1,1], 'U': [0x3f,0x40,0x40,0x40,0x3f], 'V': [0x1f,0x20,0x40,0x20,0x1f], 'W': [0x3f,0x40,0x38,0x40,0x3f], 'X': [0x63,0x14,8,0x14,0x63],
  'Y': [7,8,0x70,8,7], 'Z': [0x61,0x51,0x49,0x45,0x43], '[': [0,0x7f,0x41,0x41,0], '\\': [2,4,8,0x10,0x20], ']': [0,0x41,0x41,0x7f,0],
  '^': [4,2,1,2,4], '_': [0x40,0x40,0x40,0x40,0x40], '`': [0,1,2,4,0], '{': [0,8,0x36,0x41,0], '|': [0,0,0x7f,0,0], '}': [0,0x41,0x36,8,0], '~': [8,4,8,0x10,8]
};
function baseChar(ch) {
  const u = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return FONT[u] ? u : (FONT[ch] ? ch : '?');
}
function hexColor(c, def) {
  if (Array.isArray(c)) return c;
  if (typeof c === 'string' && /^#?[0-9a-fA-F]{6}$/.test(c)) { const h = c.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  return def;
}
function painter(img) {
  const size = img.getSize(); const w = size.width, h = size.height; const buf = img.toBitmap();
  const set = (x, y, c, a = 1) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    buf[i] = clamp(buf[i] * (1 - a) + c[2] * a); buf[i + 1] = clamp(buf[i + 1] * (1 - a) + c[1] * a); buf[i + 2] = clamp(buf[i + 2] * (1 - a) + c[0] * a); buf[i + 3] = 255;
  };
  return { set, done: () => nativeImage.createFromBitmap(buf, { width: w, height: h }), w, h };
}
function drawRect(img, o) {
  const p = painter(img); const c = hexColor(o.color, [0, 0, 0]); const a = o.opacity === undefined ? 1 : Number(o.opacity);
  const x0 = Math.round(Number(o.x) || 0), y0 = Math.round(Number(o.y) || 0), ww = Math.round(Number(o.width) || 0), hh = Math.round(Number(o.height) || 0);
  const th = Math.max(1, Math.round(Number(o.thickness) || 2));
  if (o.fill) { for (let y = y0; y < y0 + hh; y++) for (let x = x0; x < x0 + ww; x++) p.set(x, y, c, a); }
  else { for (let t = 0; t < th; t++) { for (let x = x0; x < x0 + ww; x++) { p.set(x, y0 + t, c, a); p.set(x, y0 + hh - 1 - t, c, a); } for (let y = y0; y < y0 + hh; y++) { p.set(x0 + t, y, c, a); p.set(x0 + ww - 1 - t, y, c, a); } } }
  return p.done();
}
function drawLine(img, o) {
  const p = painter(img); const c = hexColor(o.color, [0, 0, 0]); const a = o.opacity === undefined ? 1 : Number(o.opacity);
  const th = Math.max(1, Math.round(Number(o.thickness) || 2));
  let x0 = Math.round(Number(o.x1) || 0), y0 = Math.round(Number(o.y1) || 0); const x1 = Math.round(Number(o.x2) || 0), y1 = Math.round(Number(o.y2) || 0);
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1; let err = dx + dy;
  for (let guard = 0; guard < 100000; guard++) {
    for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < th; tx++) p.set(x0 + tx, y0 + ty, c, a);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return p.done();
}
function drawEllipse(img, o) {
  const p = painter(img); const c = hexColor(o.color, [0, 0, 0]); const a = o.opacity === undefined ? 1 : Number(o.opacity);
  const x0 = Math.round(Number(o.x) || 0), y0 = Math.round(Number(o.y) || 0), ww = Math.round(Number(o.width) || 0), hh = Math.round(Number(o.height) || 0);
  const rx = ww / 2, ry = hh / 2, cx = x0 + rx, cy = y0 + ry, th = Math.max(1, Math.round(Number(o.thickness) || 2));
  for (let y = y0; y < y0 + hh; y++) for (let x = x0; x < x0 + ww; x++) {
    const d = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2;
    if (o.fill) { if (d <= 1) p.set(x, y, c, a); }
    else { const inner = Math.min(((rx - th) / rx), ((ry - th) / ry)); if (d <= 1 && (((x + 0.5 - cx) / Math.max(1, rx - th)) ** 2 + ((y + 0.5 - cy) / Math.max(1, ry - th)) ** 2) >= 1) p.set(x, y, c, a); }
  }
  return p.done();
}
function drawText(img, o) {
  const p = painter(img); const c = hexColor(o.color, [0, 0, 0]); const a = o.opacity === undefined ? 1 : Number(o.opacity);
  const text = String(o.text || ''); const sc = Math.max(1, Math.round(Number(o.size) || 2));
  let x = Math.round(Number(o.x) || 0); const y = Math.round(Number(o.y) || 0);
  for (const ch of text) {
    if (ch === '\n') continue;
    const g = FONT[baseChar(ch)];
    for (let col = 0; col < 5; col++) for (let row = 0; row < 7; row++) if (g[col] & (1 << row)) for (let sy = 0; sy < sc; sy++) for (let sx = 0; sx < sc; sx++) p.set(x + col * sc + sx, y + row * sc + sy, c, a);
    x += 6 * sc;
  }
  return p.done();
}
function applyOps(img, ops = []) {
  let cur = img;
  const log = [];
  for (const op of Array.isArray(ops) ? ops : []) {
    const name = String(op.op || op.name || '').toLowerCase();
    try {
      if (name === 'resize') {
        const s = cur.getSize();
        const width = Math.max(1, Math.round(Number(op.width) || (op.scale ? s.width * Number(op.scale) : s.width)));
        const height = Math.max(1, Math.round(Number(op.height) || (op.scale ? s.height * Number(op.scale) : Math.round(width * s.height / s.width))));
        cur = cur.resize({ width, height, quality: op.quality === 'best' ? 'best' : 'good' });
        log.push(`átméretezve ${width}×${height}`);
      } else if (name === 'crop') {
        const s = cur.getSize();
        const x = Math.max(0, Math.round(Number(op.x) || 0));
        const y = Math.max(0, Math.round(Number(op.y) || 0));
        const width = Math.min(s.width - x, Math.max(1, Math.round(Number(op.width) || s.width - x)));
        const height = Math.min(s.height - y, Math.max(1, Math.round(Number(op.height) || s.height - y)));
        cur = cur.crop({ x, y, width, height });
        log.push(`kivágva (${x},${y}) ${width}×${height}`);
      } else if (name === 'rotate') {
        const deg = ((Math.round(Number(op.degrees ?? op.angle ?? 90)) % 360) + 360) % 360;
        if (deg === 90 || deg === 180 || deg === 270) cur = rotateImage(cur, deg);
        log.push(`elforgatva ${deg}°`);
      } else if (name === 'flip') {
        cur = flipImage(cur, String(op.dir || op.direction || 'h').toLowerCase().startsWith('v') ? 'v' : 'h');
        log.push(`tükrözve (${String(op.dir || op.direction || 'h')})`);
      } else if (name === 'grayscale') {
        cur = mapPixels(cur, (r, g, b) => { const v = 0.299 * r + 0.587 * g + 0.114 * b; return [v, v, v]; });
        log.push('szürkeárnyalatos');
      } else if (name === 'invert') {
        cur = mapPixels(cur, (r, g, b) => [255 - r, 255 - g, 255 - b]);
        log.push('invertálva');
      } else if (name === 'brightness') {
        const d = Number(op.value ?? op.delta ?? 0);
        cur = mapPixels(cur, (r, g, b) => [r + d, g + d, b + d]);
        log.push(`fényerő ${d >= 0 ? '+' : ''}${d}`);
      } else if (name === 'contrast') {
        const f = Number(op.value ?? op.factor ?? 1);
        cur = mapPixels(cur, (r, g, b) => [(r - 128) * f + 128, (g - 128) * f + 128, (b - 128) * f + 128]);
        log.push(`kontraszt ×${f}`);
      } else if (name === 'draw_rect') { cur = drawRect(cur, op); log.push('téglalap rajzolva');
      } else if (name === 'draw_ellipse') { cur = drawEllipse(cur, op); log.push('ellipszis rajzolva');
      } else if (name === 'draw_line') { cur = drawLine(cur, op); log.push('vonal rajzolva');
      } else if (name === 'draw_text') { cur = drawText(cur, op); log.push(`szöveg ráírva: „${String(op.text || '').slice(0, 30)}”`);
      } else {
        log.push(`ismeretlen művelet kihagyva: ${name}`);
      }
    } catch (err) {
      log.push(`hiba (${name}): ${err.message || err}`);
    }
  }
  return { img: cur, log };
}
/** Kép szerkesztése: abs bemenet → ops → kimenet (outAbs vagy az eredeti felülírása, ha írható). */
function edit(abs, ops, outAbs) {
  const inExt = path.extname(abs).toLowerCase();
  if (!fs.existsSync(abs)) return { ok: false, error: `A kép nem található: ${abs}` };
  if (!READABLE.has(inExt)) return { ok: false, error: `Ez a képformátum (${inExt}) nem nyitható meg szerkesztésre. Támogatott: png, jpg, jpeg, webp, gif, bmp, ico, tif.` };
  let img;
  try { img = nativeImage.createFromPath(abs); } catch (err) { img = null; }
  if (!img || img.isEmpty()) return { ok: false, error: `A kép nem olvasható: ${path.basename(abs)}` };
  const { img: out, log } = applyOps(img, ops);
  const size = out.getSize();
  const target = outAbs ? path.resolve(outAbs) : abs;
  let ext = path.extname(target).toLowerCase();
  let note = '';
  if (!WRITABLE.has(ext)) {
    note = `A(z) ${ext || 'ismeretlen'} formátum nem írható vissza, ezért PNG-ként mentettem.`;
    ext = '.png';
  }
  const finalPath = outAbs && !WRITABLE.has(path.extname(target).toLowerCase()) ? target.replace(/\.[^./\\]+$/, '') + '.png' : target;
  const buf = ext === '.jpg' || ext === '.jpeg' ? out.toJPEG(92) : ext === '.webp' ? (out.toJPEG(92)) : out.toPNG();
  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, buf);
  return { ok: true, path: finalPath, width: size.width, height: size.height, bytes: buf.length, log, note };
}
module.exports = { edit, applyOps, flipImage, rotateImage, READABLE, WRITABLE };
