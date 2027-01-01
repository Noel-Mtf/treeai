'use strict';
/*
 * 0.6.1 renderer-önteszt – a három szerkesztő új felületi részeinek statikus ellenőrzése
 * (a valódi működést a felületi teszt, scripts/uitest.js próbálja élőben).
 * Futtatás: node scripts/renderer061-selftest.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let n = 0;
function ok(cond, msg) { if (!cond) throw new Error('renderer061-selftest: ' + msg); n++; }

const html = rd('src/renderer/index.html');
const slides = rd('src/renderer/slides061.js');
const docs = rd('src/renderer/studios061.js');
const pdf = rd('src/renderer/pdfstudio.js');
const css = rd('src/renderer/styles.css');
const preload = rd('src/renderer/preload.js');
const main = rd('src/main/main.js');
const studiosMain = rd('src/main/studios.js');

/* Szintaxis: minden érintett renderer fájl helyes JavaScript. */
for (const f of ['src/renderer/slides061.js', 'src/renderer/studios061.js', 'src/renderer/pdfstudio.js', 'src/renderer/preload.js', 'src/renderer/studios.js']) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
  ok(r.status === 0, 'szintaxis hiba: ' + f + ' ' + (r.stderr || '').slice(0, 200));
}

/* Betöltési sorrend: a 0.6.1 fájlok a studios.js után, a pdfstudio.js előtt. */
const iStudios = html.indexOf('src="studios.js"');
const iDocs = html.indexOf('src="studios061.js"');
const iSlides = html.indexOf('src="slides061.js"');
const iPdf = html.indexOf('src="pdfstudio.js"');
ok(iStudios > 0 && iDocs > iStudios, 'a studios061.js a studios.js után töltődik');
ok(iSlides > iDocs && iSlides < iPdf, 'a slides061.js a studios061.js után, a pdfstudio.js előtt töltődik');
ok(html.includes('vendor/qrcode.js'), 'a qrcode könyvtár be van töltve (távvezérlő QR)');

/* TreeSlides 0.6.1: videó, szabad elemek, mágneses igazítás, távvezérlő, videó export, megosztás. */
for (const fn of ['stSlideVideoHtml', 'stSlideShapeSvg', 'stSlideElementsHtml', 'stElOverlay', 'showGuides', 'snapAxis', 'renderPanel', 'remoteStart', 'remoteStop', 'remotePoll', 'shareAction', 'exportVideo', 'slQrSvg']) {
  ok(slides.includes(fn), 'slides061.js hiányzó rész: ' + fn);
}
ok(slides.includes("kind: 'slides'"), 'a TreeSlides megosztás kind: slides');
ok(slides.includes('treeai.collab.code.slides.'), 'a TreeSlides szobakód localStorage-kulcsa');
ok(slides.includes('studios:saveBinary'), 'a videó export a studios:saveBinary csatornán ment');
ok(slides.includes('MediaRecorder') && slides.includes('captureStream'), 'videó export: MediaRecorder + canvas captureStream');
ok(slides.includes('data-st-pact="remote"'), 'a lejátszóban van távvezérlő gomb');
ok(slides.includes("'collab:comments:add'") && slides.includes("'collab:comments:list'"), 'TreeSlides megjegyzések a collab csatornákon');
ok(slides.includes('setInterval') && slides.includes('15000'), 'TreeSlides 15 másodperces automatikus frissítés');
ok(slides.includes('slide-video-export') && slides.includes('foreignObjectWorks') && slides.includes('drawSlideFallback'), 'videó export: foreignObject + canvas tartalék');
ok(/window\.renderSlidePreview\s*=/.test(slides) && /window\.playerEl\s*=/.test(slides) && /window\.closePlayer\s*=/.test(slides), 'a slides061.js wrappeli a studios.js nézeteit');

/* TreeDocs 0.6.1: lábjegyzet, könyvjelző, szövegdoboz, alakzat, diagram, SmartArt, egyenlet, helyesírás, elválasztás, változások, összehasonlítás, megosztás. */
for (const act of ['doc-footnote', 'doc-bookmark', 'doc-textbox', 'doc-chart', 'doc-smart', 'doc-compare', 'doc-spell', 'doc-track', 'doc-shape', 'doc-eq', 'doc-share']) {
  ok(docs.includes(act), 'studios061.js hiányzó művelet: ' + act);
}
ok(docs.includes('docShareAction') && docs.includes("kind: 'docs'"), 'TreeDocs megosztás kind: docs');
ok(docs.includes("'treeai.collab.code.' + id") && docs.includes('docShareKey'), 'a TreeDocs szobakód localStorage-kulcsa');
ok(docs.includes("'spell:check'") || docs.includes('spell:'), 'TreeDocs helyesírás a spell csatornán');
ok(docs.includes('async function docAct061') && rd('src/renderer/studios.js').includes('docAct061(k, act, btn)'), 'a studios061.js a docAct061-en át kapcsolódik a studios.js-hez');

/* PDF 0.6.1: átírás a helyén, jelszavas védelem, köteg, felhőszinkron, megosztás. */
ok(pdf.includes("id: 'edittext'"), 'PDF: Szöveg átírása eszköz');
ok(pdf.includes('editTextApply'), 'PDF: átírás a helyén művelet');
ok(pdf.includes('protectApply') && pdf.includes('unprotect'), 'PDF: jelszavas védelem és kikapcsolás');
ok(pdf.includes("id: 'batch'") && pdf.includes('pdsPaneBatch') && pdf.includes('pdsBatchRun'), 'PDF: kötegelt feldolgozás fül');
ok(pdf.includes('pdsPaneDoc') && pdf.includes('pdsSyncHtml') && pdf.includes('pdsSyncNow'), 'PDF: felhőszinkron szakasz');
ok(pdf.includes("id: 'share'") && pdf.includes('pdsPaneShare') && pdf.includes('pdsShareAct'), 'PDF: megosztás fül és műveletek');
ok(pdf.includes("kind: 'pdf'") && pdf.includes('treeai.collab.code.pdf.'), 'PDF: közös szerkesztés kind: pdf');
ok(pdf.includes("'pdf:bytes'") && pdf.includes("'pdf:openShared'"), 'PDF: a megosztott tartalom a pdf:bytes / pdf:openShared csatornán megy');
ok(pdf.includes("'collab:comments:add'") && pdf.includes("'collab:comments:delete'") && pdf.includes("'collab:presence:set'"), 'PDF: megjegyzések és jelenlét a collab csatornákon');
ok(pdf.includes('pdsShareStartAuto') && pdf.includes('15000'), 'PDF: 15 másodperces automatikus frissítés');

/* Main, preload, stílusok. */
ok(preload.includes("'studios:saveBinary'") && preload.includes("'pdf:bytes'") && preload.includes("'pdf:openShared'"), 'preload: az új csatornák engedélyezve');
ok(main.includes("ipcMain.handle('pdf:bytes'") && main.includes("ipcMain.handle('pdf:openShared'") && main.includes("ipcMain.handle('studios:saveBinary'"), 'main: az új IPC-k léteznek');
ok(main.includes("'collab:comments:add'") && main.includes("'slideremote:") || main.includes("'slideremote"), 'main: collab és távvezérlő IPC-k');
ok(css.includes('.st-el-ov') && css.includes('.st-guide-v') && css.includes('.pds-cmt') && css.includes('.st-remote-'), 'styles.css: a 0.6.1 felületi osztályok megvannak');
ok(studiosMain.includes('function normalizeSlide') && studiosMain.includes('elements') && studiosMain.includes('video'), 'main/studios.js: a diák videót és szabad elemeket normalizálnak');
ok(fs.existsSync(path.join(root, 'src/main/slideremote.js')) && fs.existsSync(path.join(root, 'src/main/collab-docs.js')) && fs.existsSync(path.join(root, 'src/main/pdf-sync.js')) && fs.existsSync(path.join(root, 'src/main/pdfbatch.js')) && fs.existsSync(path.join(root, 'src/main/pdftext.js')) && fs.existsSync(path.join(root, 'src/main/spell.js')), 'a 0.6.1 új főfolyamat-moduljai megvannak');
ok(fs.existsSync(path.join(root, 'src/assets/dict')), 'a helyesírás-szótárak mappája megvan');

console.log('renderer061-selftest: minden rendben (' + n + ' ellenőrzés)');
