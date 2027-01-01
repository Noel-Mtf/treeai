'use strict';
/*
 * TreeAI 0.6.1 – PDF kötegelt feldolgozás
 * ========================================
 * Egyszerre több PDF-en ugyanazt a műveletet hajtja végre: tömörítés, vízjel, OCR,
 * konvertálás, jelszavas védelem, metaadat-törlés, forgatás, oldalszámozás, fejléc/lábléc.
 * Minden fájl külön dolgozódik, egy hiba nem állítja meg a többit: az eredményben
 * fájlonként látni, mi sikerült és mi nem.
 */
const fs = require('fs');
const path = require('path');
const studio = require('./pdfstudio');

const SUFFIX = {
  compress: '-tomoritett', watermark: '-vizjel', ocr: '-ocr', protect: '-vedett', meta: '-meta',
  rotate: '-forgatva', pagenumbers: '-oldalszam', headerfooter: '-fejlec', redact: '-kitakart'
};
const ACTIONS = ['compress', 'watermark', 'ocr', 'convert', 'protect', 'meta', 'rotate', 'pagenumbers', 'headerfooter'];

function safeBase(name) { return String(name || 'dokumentum').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'dokumentum'; }

/** Tömörítés képi újraépítéssel: minden oldal JPEG-ként kerül az új PDF-be (szöveg nem marad kereshető). */
async function rasterCompress(file, outPath, opts = {}) {
  const { PDFDocument } = require('pdf-lib');
  const mod = await import('pdf-to-img');
  const jpeg = require('jpeg-js');
  const scale = Math.max(0.6, Math.min(2.5, Number(opts.scale) || 1.3));
  const quality = Math.max(30, Math.min(95, Number(opts.quality) || 68));
  const docImg = await mod.pdf(file, { scale });
  const out = await PDFDocument.create();
  for await (const png of docImg) {
    const img = jpeg.encode({ data: png, width: png.width, height: png.height }, quality).data;
    const im = await out.embedJpg(Buffer.from(img));
    // az oldal mérete az eredeti (pontban): a képet a renderelési arány szerint kicsinyítjük vissza
    const w = im.width / scale; const h = im.height / scale;
    const page = out.addPage([w, h]);
    page.drawImage(im, { x: 0, y: 0, width: w, height: h });
  }
  const bytes = Buffer.from(await out.save({ useObjectStreams: true }));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, bytes);
  return { path: outPath, bytes: bytes.length };
}

function opsFor(action, options = {}) {
  const o = options || {};
  if (action === 'compress') return [{ type: 'compress' }];
  if (action === 'watermark') return [{ type: 'watermark', text: o.text || 'TreeAI', size: o.size || 54, opacity: o.opacity === undefined ? 0.18 : o.opacity, color: o.color || '#8c8c8c', angle: o.angle === undefined ? 45 : o.angle, pages: o.pages }];
  if (action === 'protect') return [{ type: 'protect', userPassword: o.userPassword || '', ownerPassword: o.ownerPassword || '', permissions: o.permissions || {}, algorithm: o.algorithm || 'AES-256' }];
  if (action === 'meta') return [o.remove === false && o.meta ? { type: 'meta', meta: o.meta } : { type: 'meta', remove: true }];
  if (action === 'rotate') return [{ type: 'rotate', degrees: o.degrees === undefined ? 90 : o.degrees, pages: o.pages }];
  if (action === 'pagenumbers') return [{ type: 'pagenumbers', format: o.format || '{n} / {total}', position: o.position || 'bottom-center', start: o.start || 1, size: o.size || 10 }];
  if (action === 'headerfooter') return [{ type: 'headerfooter', header: o.header || '', footer: o.footer || '', size: o.size || 9 }];
  return [];
}

/**
 * Kötegelt feldolgozás.
 * opts = { files: [útvonalak], action, outDir (alap: a forrás mellett „TreeAI-köteg”), options, onProgress }
 * Visszaad: { ok, action, outDir, results: [{ file, ok, out, bytes, error }], done, failed }
 */
async function run(opts = {}) {
  const files = (Array.isArray(opts.files) ? opts.files : []).map((f) => path.resolve(String(f || ''))).filter(Boolean);
  const action = String(opts.action || '').toLowerCase();
  if (!ACTIONS.includes(action)) throw new Error('Ismeretlen kötegelt művelet: ' + action + '. Használható: ' + ACTIONS.join(', ') + '.');
  if (!files.length) throw new Error('Jelölj ki legalább egy PDF-et.');
  const options = opts.options || {};
  const outDir = path.resolve(String(opts.outDir || path.join(path.dirname(files[0]), 'TreeAI-köteg')));
  fs.mkdirSync(outDir, { recursive: true });
  studio.init();
  const results = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const r = { file, ok: false, out: '', bytes: 0, error: '' };
    try {
      if (opts.onProgress) { try { opts.onProgress({ index: i, total: files.length, file, stage: 'start' }); } catch (_) { /* ignore */ } }
      if (!fs.existsSync(file)) throw new Error('A fájl nem található.');
      const ext = path.extname(file).toLowerCase();
      const base = safeBase(path.basename(file));
      if (action === 'convert') {
        const convert = require('./convert');
        const target = String(options.target || 'docx').toLowerCase();
        if (!convert.targetsFor(file).targets.includes(target)) throw new Error(`A(z) ${ext || 'fájl'} nem alakítható ${target} formátumba.`);
        const out = convert.uniqueOut(file, target, outDir);
        const c = await convert.convertFile(file, target, out);
        r.out = c.path; r.bytes = c.bytes; r.ok = true;
      } else if (action === 'ocr') {
        if (ext !== '.pdf') throw new Error('Az OCR csak PDF fájlra működik.');
        const ocr = require('./ocr');
        const res = await ocr.recognizePdf(file, { lang: options.lang || 'hun+eng', maxPages: Math.max(1, Math.min(60, Number(options.maxPages) || 12)) });
        const out = path.join(outDir, base + '-ocr.txt');
        fs.writeFileSync(out, String(res.text || ''), 'utf8');
        r.out = out; r.bytes = Buffer.byteLength(String(res.text || ''), 'utf8'); r.ok = true;
      } else if (action === 'compress' && options.rasterize) {
        if (ext !== '.pdf') throw new Error('A tömörítés csak PDF fájlra működik.');
        const c = await rasterCompress(file, path.join(outDir, base + SUFFIX.compress + '.pdf'), options);
        r.out = c.path; r.bytes = c.bytes; r.ok = true;
      } else {
        if (ext !== '.pdf') throw new Error('Ez a művelet csak PDF fájlra működik.');
        const s = await studio.open(file);
        try {
          for (const op of opsFor(action, options)) await studio.apply(s.sessionId, op);
          const sv = await studio.save(s.sessionId, path.join(outDir, base + (SUFFIX[action] || '') + '.pdf'), { copy: true });
          r.out = sv.path; r.bytes = sv.bytes; r.ok = true;
        } finally { try { studio.close(s.sessionId); } catch (_) { /* ignore */ } }
      }
    } catch (err) {
      r.error = String(err && err.message ? err.message : err);
    }
    results.push(r);
    if (opts.onProgress) { try { opts.onProgress({ index: i, total: files.length, file, stage: 'done', ok: r.ok, out: r.out, error: r.error }); } catch (_) { /* ignore */ } }
  }
  const done = results.filter((x) => x.ok).length;
  return { ok: true, action, outDir, results, done, failed: results.length - done };
}

module.exports = { run, ACTIONS, SUFFIX, rasterCompress, opsFor };
