'use strict';
/* Képszerkesztő önteszt (0.3.8). Node alatt csak a szerződést ellenőrzi (nincs nativeImage),
   Electron alatt (xvfb-run npx electron scripts/imageedit-selftest.js) a teljes műveletsort. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
process.on('uncaughtException', (e) => { console.error(String(e && e.message || e)); process.exit(1); });
let el = null;
try { el = require('electron'); } catch (_) { el = null; }
const ni = el && typeof el === 'object' ? el.nativeImage : null;
const ie = require('../src/main/imageedit');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-img-'));
const t = require('../src/main/tools');
const names = t.ALL_TOOLS.map((x) => x.function.name);
assert(names.includes('image_edit'), 'az image_edit eszköz hiányzik');
const def = t.ALL_TOOLS.find((x) => x.function.name === 'image_edit').function;
assert(def.parameters.properties.ops && def.parameters.properties.path, 'image_edit séma hiányos');
assert(ie.READABLE.has('.png') && ie.READABLE.has('.gif') && ie.WRITABLE.has('.jpg') && !ie.WRITABLE.has('.gif'), 'formátumlisták hibásak');
const r0 = ie.edit(path.join(dir, 'nincs.png'), [{ op: 'grayscale' }]);
assert.strictEqual(r0.ok, false);
fs.writeFileSync(path.join(dir, 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
const r1 = ie.edit(path.join(dir, 'x.svg'), [{ op: 'grayscale' }]);
assert.strictEqual(r1.ok, false);
assert(/nem nyitható meg/.test(r1.error));
if (!ni) {
  console.log('OK imageedit-selftest (szerződés; a natív képműveletek Electronban futnak)');
  process.exit(0);
}
// 64×48 piros-kék átlós minta
const W = 64, H = 48;
const buf = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  buf[i] = x > W / 2 ? 200 : 40; buf[i + 1] = 80; buf[i + 2] = y > H / 2 ? 220 : 30; buf[i + 3] = 255;
}
const orig = path.join(dir, 'eredeti.png');
fs.writeFileSync(orig, ni.createFromBitmap(buf, { width: W, height: H }).toPNG());
let n = 0;
const fresh = () => { const p = path.join(dir, `minta${++n}.png`); fs.copyFileSync(orig, p); return p; };
let r = ie.edit(fresh(), [{ op: 'resize', width: 32, height: 24 }, { op: 'rotate', degrees: 90 }]);
assert(r.ok && r.width === 24 && r.height === 32, 'resize+rotate: ' + JSON.stringify(r));
r = ie.edit(fresh(), [{ op: 'crop', x: 4, y: 4, width: 20, height: 10 }, { op: 'flip', dir: 'h' }, { op: 'grayscale' }]);
assert(r.ok && r.width === 20 && r.height === 10, 'crop+flip+grayscale: ' + JSON.stringify(r));
r = ie.edit(fresh(), [{ op: 'brightness', value: 40 }, { op: 'contrast', value: 1.3 }, { op: 'invert' }, { op: 'flip', dir: 'v' }]);
assert(r.ok && r.width === W && r.height === H, 'pixel ops: ' + JSON.stringify(r));
const px = ni.createFromPath(orig).toBitmap();
assert(px[0] !== 0 || px[1] !== 0, 'a minta nem üres');
// GIF-be mentés kérése: PNG-ként ment, jelzéssel
const bmp = path.join(dir, 'kep.bmp');
fs.writeFileSync(bmp, fs.readFileSync(orig));
const r2 = ie.edit(bmp, [{ op: 'resize', scale: 0.5 }], path.join(dir, 'kimenet.gif'));
assert(r2.ok && r2.path.endsWith('.png') && /PNG/.test(r2.note), 'nem írható formátum: ' + JSON.stringify(r2));
assert(fs.existsSync(r2.path));
const r3 = ie.edit(fresh(), [{ op: 'resize', width: 10, height: 10 }], path.join(dir, 'kicsi.jpg'));
assert(r3.ok && r3.path.endsWith('.jpg') && fs.statSync(r3.path).size > 50, 'jpg mentés');
const r4 = ie.edit(fresh(), [{ op: 'ismeretlen' }]);
assert(r4.ok && /ismeretlen művelet/.test(r4.log.join(' ')), 'ismeretlen művelet jelzése');
const r5 = ie.edit(fresh(), [{ op: 'draw_rect', x: 5, y: 5, width: 20, height: 10, color: '#ff0000', fill: true }, { op: 'draw_ellipse', x: 30, y: 5, width: 16, height: 12, color: '#00ff00', thickness: 2 }, { op: 'draw_line', x1: 2, y1: 40, x2: 60, y2: 44, color: '#0000ff', thickness: 2 }, { op: 'draw_text', text: 'TreeAI 0.3.8', x: 4, y: 22, size: 2, color: '#ffffff' }], path.join(dir, 'rajz.png'));
assert(r5.ok && /téglalap/.test(r5.log.join(' ')) && /ellipszis/.test(r5.log.join(' ')) && /vonal/.test(r5.log.join(' ')) && /szöveg/.test(r5.log.join(' ')), 'rajzolás: ' + JSON.stringify(r5));
const b5 = ni.createFromPath(r5.path).toBitmap();
const at = (x, y) => { const i = (y * 64 + x) * 4; return [b5[i + 2], b5[i + 1], b5[i]]; };
assert(at(8, 8)[0] > 200 && at(8, 8)[1] < 80, 'a piros téglalap nem látszik: ' + at(8, 8));
let white = 0; for (let y = 22; y < 36; y++) for (let x = 4; x < 70; x++) { const c = at(x, y); if (c[0] > 230 && c[1] > 230 && c[2] > 230) white++; }
assert(white > 40, 'a fehér szöveg nem látszik (' + white + ' pixel)');
fs.rmSync(dir, { recursive: true, force: true });
console.log('OK imageedit-selftest (teljes képművelet-sor Electronban)');
try { el.app.exit(0); } catch (_) { process.exit(0); }
