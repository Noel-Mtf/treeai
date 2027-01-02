'use strict';
/* TreeAI 0.6.1 – a TreeDocs szerkesztő kiegészítései:
 * lábjegyzet, könyvjelző, szövegdoboz, alakzat, diagram, SmartArt-szerű ábra, egyenlet (KaTeX),
 * magyar/angol helyesírás-ellenőrzés (aláhúzás + javaslatok) és elválasztás,
 * változások követése (elfogadás/elutasítás), dokumentum-összehasonlítás, megosztás és közös szerkesztés. */

function doc061st() { return (typeof STUDIOS_UI !== 'undefined') ? STUDIOS_UI.d : null; }

/* ============================ betöltés utáni frissítés ============================ */
function docAfterLoad() {
  const st = doc061st(); if (!st || !st.rec) return;
  const doc = st.rec.doc || {};
  st.spellLang = doc.spellLang === 'en' ? 'en' : 'hu';
  st.track = doc.trackChanges === true;
  st.spell = doc.spellCheck === true;
  st.shareCode = '';
  try { docRenderFootnotes(); docRenderEquations(); docRenderBookmarks(); docTrackButtons(); docSpellPanel(); } catch (_) { /* ignore */ }
  if (st.spell) docSpellRun();
  docShareAutoStart();
}

/* ============================ lábjegyzet ============================ */
function docRenderFootnotes() {
  const st = doc061st(); const v = stView('docs'); const bar = v && v.querySelector('#stDocFnBar'); if (!st || !v || !bar) return;
  const fns = (st.rec && st.rec.doc && st.rec.doc.footnotes) || [];
  if (!fns.length) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="trs-doc-fn-title">Lábjegyzetek</div><ol>${fns.map((f) => `<li value="${esc(String(f.id))}">${esc(String(f.text || ''))}</li>`).join('')}</ol>`;
}
async function docInsertFootnote() {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec || !ed) return;
  const fns = Array.isArray(st.rec.doc.footnotes) ? st.rec.doc.footnotes.slice() : [];
  let n = 1; while (fns.some((f) => String(f.id) === String(n))) n++;
  const text = await promptDialog({
    title: 'Lábjegyzet beszúrása',
    sub: `A(z) ${n}. lábjegyzet szövege. A dokumentum alján jelenik meg, a szövegben felső index hivatkozik rá (a PDF/Word exportban is).`,
    label: 'A lábjegyzet', value: '', placeholder: 'pl. Forrás: KSH, 2025', confirmLabel: 'Beszúrás'
  });
  if (text == null) return;
  const t = String(text).trim(); if (!t) return;
  fns.push({ id: String(n), text: t.slice(0, 2000) });
  st.rec.doc.footnotes = fns;
  ed.focus(); docRestoreSel(ed);
  docInsertHtml(`<sup class="fn-ref" data-fn="${n}" contenteditable="false" title="${esc(t).slice(0, 120)}">${n}</sup>`);
  docRenderFootnotes(); stMarkDirty('docs');
  toast(`A(z) ${n}. lábjegyzet bekerült.`, 'ok');
}

/* ============================ könyvjelző ============================ */
function docRenderBookmarks() {
  const st = doc061st(); const v = stView('docs'); const list = v && v.querySelector('#stDocBmList'); if (!st || !list) return;
  const bms = (st.rec && st.rec.doc && st.rec.doc.bookmarks) || [];
  if (!bms.length) { list.innerHTML = '<div class="trs-doc-empty">Még nincs könyvjelző.</div>'; return; }
  list.innerHTML = bms.map((b) => `<div class="trs-doc-item"><div class="trs-doc-item-t">⚑ ${esc(b.name || b.id)}</div>
      <div class="trs-doc-item-acts"><button type="button" class="btn btn-ghost btn-sm" data-doc-bm="go" data-id="${esc(b.id)}">Ugrás</button>
      <button type="button" class="btn btn-ghost btn-sm danger" data-doc-bm="del" data-id="${esc(b.id)}">Törlés</button></div></div>`).join('');
}
async function docInsertBookmark() {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec || !ed) return;
  const bms = Array.isArray(st.rec.doc.bookmarks) ? st.rec.doc.bookmarks.slice() : [];
  const name = await promptDialog({ title: 'Könyvjelző beszúrása', sub: 'A könyvjelző neve jelenik meg a listában (innen egy kattintással odaugrasz).', label: 'A könyvjelző neve', value: `Könyvjelző ${bms.length + 1}`, confirmLabel: 'Beszúrás' });
  if (name == null) return;
  let i = 1; while (bms.some((b) => b.id === `bm-${i}`)) i++;
  const id = `bm-${i}`; const nm = String(name || '').trim().slice(0, 120) || `Könyvjelző ${i}`;
  bms.push({ id, name: nm }); st.rec.doc.bookmarks = bms;
  ed.focus(); docRestoreSel(ed);
  docInsertHtml(`<span class="doc-bm" id="${id}" contenteditable="false" title="${esc(nm)}"></span>`);
  docRenderBookmarks(); stMarkDirty('docs');
  toast('A könyvjelző bekerült.', 'ok');
}
function docBookmarkAction(act, id) {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec) return;
  if (act === 'go') {
    const el = ed && ed.querySelector(`#${(id || '').replace(/[^a-zA-Z0-9_-]/g, '')}`);
    if (el) { try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); const r = document.createRange(); r.setStartAfter(el); r.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch (_) { /* ignore */ } }
    else toast('A könyvjelző helye már nincs a dokumentumban.', 'error');
    return;
  }
  if (act === 'del') {
    if (ed) { const el = ed.querySelector(`#${(id || '').replace(/[^a-zA-Z0-9_-]/g, '')}`); if (el) el.remove(); }
    st.rec.doc.bookmarks = (st.rec.doc.bookmarks || []).filter((b) => b.id !== id);
    docRenderBookmarks(); stMarkDirty('docs'); toast('A könyvjelző törölve.', 'ok');
  }
}

/* ============================ szövegdoboz, alakzat, diagram, SmartArt ============================ */
async function docInsertTextbox() {
  const text = await promptDialog({ title: 'Szövegdoboz beszúrása', sub: 'A doboz szövege – utána a dokumentumban közvetlenül szerkeszthető.', label: 'A szövegdoboz', value: '', placeholder: 'pl. Fontos megjegyzés', confirmLabel: 'Beszúrás' });
  if (text == null) return;
  const t = String(text).trim(); if (!t) return;
  docInsertHtml(`<div class="doc-txbox"><p>${esc(t).replace(/\r?\n/g, '<br>')}</p></div><p><br></p>`);
  stMarkDirty('docs'); toast('A szövegdoboz bekerült.', 'ok');
}
function docShapeSvg(kind, color) {
  const c = color || '#2f6b4f';
  const open = '<svg class="doc-shape" xmlns="http://www.w3.org/2000/svg" width="180" height="100" viewBox="0 0 180 100" contenteditable="false">';
  let inner = '';
  if (kind === 'ellipsis' || kind === 'kör' || kind === 'ellipse') inner = `<ellipse cx="90" cy="50" rx="86" ry="46" fill="#e8f2ec" stroke="${c}" stroke-width="3"/>`;
  else if (kind === 'arrow' || kind === 'nyíl') inner = `<polygon points="4,36 116,36 116,12 176,50 116,88 116,64 4,64" fill="#e8f2ec" stroke="${c}" stroke-width="3"/>`;
  else if (kind === 'line' || kind === 'vonal') inner = `<line x1="6" y1="50" x2="174" y2="50" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`;
  else if (kind === 'star' || kind === 'csillag') inner = `<polygon points="90,4 110,38 148,38 117,60 129,96 90,74 51,96 63,60 32,38 70,38" fill="#fff3c4" stroke="${c}" stroke-width="3"/>`;
  else if (kind === 'rounded' || kind === 'lekerekített') inner = `<rect x="4" y="6" width="172" height="88" rx="18" fill="#e8f2ec" stroke="${c}" stroke-width="3"/>`;
  else inner = `<rect x="4" y="6" width="172" height="88" fill="#e8f2ec" stroke="${c}" stroke-width="3"/>`;
  return `${open}${inner}</svg>`;
}
async function docInsertShape() {
  const kind = await promptDialog({ title: 'Alakzat beszúrása', sub: 'Írd be az alakzat nevét: téglalap, lekerekített, ellipszis, nyíl, vonal, csillag.', label: 'Alakzat', value: 'téglalap', confirmLabel: 'Beszúrás' });
  if (kind == null) return;
  const k = String(kind || 'téglalap').trim().toLowerCase();
  docInsertHtml(`<p>${docShapeSvg(k, '#2f6b4f')}</p><p><br></p>`);
  stMarkDirty('docs'); toast('Az alakzat bekerült.', 'ok');
}
function docChartFromPairs(raw) {
  const labels = []; const values = [];
  String(raw || '').split(/[;,\n]+/).forEach((part) => {
    const p = String(part || '').trim(); if (!p) return;
    const m = p.match(/^(.*?)[:=]\s*(-?[\d.,]+)\s*$/);
    if (m) { labels.push(m[1].trim() || `Érték ${labels.length + 1}`); values.push(Number(String(m[2]).replace(',', '.')) || 0); }
    else if (/^-?[\d.,]+$/.test(p)) { labels.push(`${labels.length + 1}.`); values.push(Number(p.replace(',', '.')) || 0); }
    else { labels.push(p); values.push(labels.length); }
  });
  return { labels, values };
}
async function docInsertChart() {
  const raw = await promptDialog({ title: 'Diagram beszúrása (1/2)', sub: 'Add meg az adatokat: név: érték, vesszővel vagy pontosvesszővel elválasztva. Pl. Alma: 12, Körte: 8, Szilva: 5', label: 'Adatok', value: '', placeholder: 'Alma: 12, Körte: 8, Szilva: 5', confirmLabel: 'Tovább' });
  if (raw == null) return;
  const d = docChartFromPairs(raw); if (!d.values.length) { toast('Nem ismertem fel adatokat.', 'error'); return; }
  const tp = await promptDialog({ title: 'Diagram beszúrása (2/2)', sub: 'A diagram típusa: oszlop, vonal vagy kör.', label: 'Típus', value: 'oszlop', confirmLabel: 'Beszúrás' });
  if (tp == null) return;
  const t0 = String(tp || 'oszlop').trim().toLowerCase();
  const type = /kör|kor|pie/.test(t0) ? 'pie' : (/vonal|line/.test(t0) ? 'line' : 'bar');
  const title = await promptDialog({ title: 'Diagram címe', sub: 'A diagram címe (a diagram fölé kerül).', label: 'Cím', value: 'Diagram', confirmLabel: 'Beszúrás' });
  const chart = { type, title: String(title || '').trim(), labels: d.labels, values: d.values };
  let svg = '';
  try { svg = stChartSvg(chart, { fg: '#1c2420', accent: '#2f6b4f', accent2: '#e0a13a' }); } catch (_) { svg = ''; }
  if (!svg) { toast('A diagram rajzolása nem sikerült.', 'error'); return; }
  docInsertHtml(`<div class="doc-chart" contenteditable="false"><div class="doc-chart-title">${esc(chart.title || '')}</div><div class="doc-chart-svg">${svg}</div></div><p><br></p>`);
  stMarkDirty('docs'); toast('A diagram bekerült a dokumentumba.', 'ok');
}
async function docInsertSmartArt() {
  const raw = await promptDialog({ title: 'SmartArt-szerű ábra', sub: 'Írd be a lépéseket pontosvesszővel elválasztva. Pl. Tervezés; Fejlesztés; Tesztelés; Kiadás', label: 'Lépések', value: '', placeholder: 'Tervezés; Fejlesztés; Tesztelés; Kiadás', confirmLabel: 'Beszúrás' });
  if (raw == null) return;
  const steps = String(raw || '').split(';').map((x) => x.trim()).filter(Boolean).slice(0, 12);
  if (!steps.length) return;
  const html = steps.map((s, i) => `<div class="doc-smart-step"><span class="doc-smart-num">${i + 1}</span><span class="doc-smart-t">${esc(s)}</span></div>`).join('');
  docInsertHtml(`<div class="doc-smart" contenteditable="false">${html}</div><p><br></p>`);
  stMarkDirty('docs'); toast('Az ábra bekerült a dokumentumba.', 'ok');
}

/* ============================ egyenlet (KaTeX) ============================ */
function docEqHtml(tex) {
  let inner = '';
  try { if (window.katex && window.katex.renderToString) inner = window.katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: 'ignore', trust: false }); } catch (_) { inner = ''; }
  if (!inner) inner = `<span class="doc-eq">${esc(tex)}</span>`;
  return `<div class="doc-eq-block" contenteditable="false" data-tex="${esc(tex)}" data-rendered="1">${inner}</div><p><br></p>`;
}
function docRenderEquations() {
  const ed = docEd(); if (!ed) return;
  Array.from(ed.querySelectorAll('.doc-eq-block[data-tex]')).forEach((el) => {
    if (el.dataset.rendered === '1' && el.querySelector('.katex')) return;
    const tex = el.dataset.tex || ''; if (!tex) return;
    try { if (window.katex && window.katex.renderToString) { el.innerHTML = window.katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: 'ignore', trust: false }); el.dataset.rendered = '1'; } } catch (_) { /* ignore */ }
  });
  // a régi, sima szöveges egyenletek (data-tex nélkül) maradnak, ahogy vannak
}
async function docInsertEquation() {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec || !ed) return;
  const tex = await promptDialog({ title: 'Egyenlet beszúrása', sub: 'Írd be a képletet LaTeX jelöléssel (pl. E = mc^2, \\frac{a}{b} = c, \\sum_{i=1}^{n} i). A KaTeX jeleníti meg.', label: 'Egyenlet (LaTeX)', value: '', placeholder: 'E = mc^2', confirmLabel: 'Beszúrás' });
  if (tex == null) return;
  const t = String(tex).trim(); if (!t) return;
  ed.focus(); docRestoreSel(ed);
  docInsertHtml(docEqHtml(t));
  stMarkDirty('docs'); toast('Az egyenlet bekerült.', 'ok');
}

/* ============================ helyesírás-ellenőrzés ============================ */
function docSpellLang() { const st = doc061st(); return (st && st.rec && st.rec.doc.spellLang === 'en') ? 'en' : 'hu'; }
function docSpellClear() { try { if (typeof CSS !== 'undefined' && CSS.highlights) CSS.highlights.delete('treeai-spell'); } catch (_) { /* ignore */ } }
function docSpellNodes(ed) {
  const out = []; const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !/\S/.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement; if (!p) return NodeFilter.FILTER_REJECT;
      if (p.closest('pre, code, .doc-eq-block, .katex, .doc-chart, .doc-smart, .doc-txbox svg, svg, [contenteditable="false"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let n; while ((n = w.nextNode())) out.push(n);
  return out;
}
async function docSpellRun() {
  const st = doc061st(); const ed = docEd(); if (!st || !ed) return;
  docSpellClear();
  if (!st.spell) { const info = (stView('docs') || { querySelector: () => null }).querySelector('#stDocSpellInfo'); if (info) info.textContent = ''; return; }
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') { toast('A helyesírás aláhúzása ezen a rendszeren nem érhető el.', 'error'); return; }
  const nodes = docSpellNodes(ed); if (!nodes.length) return;
  let combined = ''; const spans = [];
  nodes.forEach((n) => { spans.push({ node: n, start: combined.length, len: n.nodeValue.length }); combined += n.nodeValue + '\n'; });
  let res = null; try { res = await inv('spell:check', { text: combined.slice(0, 200000), lang: docSpellLang() }); } catch (_) { res = null; }
  if (!res || !res.ok) { toast((res && res.error) || 'A helyesírás-ellenőrzés nem sikerült.', 'error'); return; }
  const errs = res.errors || [];
  const hl = new Highlight(); let count = 0;
  errs.forEach((e) => {
    const s = Number(e.start) || 0; const en = Number(e.end) || 0;
    const sp = spans.find((x) => s >= x.start && s < x.start + x.len); if (!sp) return;
    try {
      const r = document.createRange();
      r.setStart(sp.node, s - sp.start); r.setEnd(sp.node, Math.min(sp.len, en - sp.start));
      hl.add(r); count++;
    } catch (_) { /* ignore */ }
  });
  try { CSS.highlights.set('treeai-spell', hl); } catch (_) { /* ignore */ }
  const info = (stView('docs') || { querySelector: () => null }).querySelector('#stDocSpellInfo');
  if (info) info.textContent = count ? `${count} hibás szó` : 'Nincs helyesírási hiba.';
  docSpellPanel();
}
function docSpellPanel() {
  const st = doc061st(); const v = stView('docs'); if (!st || !v) return;
  const btn = v.querySelector('#stDocSpellBtn'); if (btn) { btn.textContent = `Helyesírás: ${st.spell ? 'be' : 'ki'}`; btn.classList.toggle('active', !!st.spell); }
  const lang = v.querySelector('#stDocSpellLang'); if (lang) lang.value = docSpellLang();
  const hy = v.querySelector('#stDocHyphChk'); if (hy && st.rec) hy.checked = (st.rec.doc.hyphenate !== false);
  const flags = v.querySelector('#stDocFlags'); if (flags) flags.textContent = `${st.spell ? 'helyesírás be' : ''}${st.track ? (st.spell ? ' · ' : '') + 'változások be' : ''}`;
}
function docSpellPopHide() { const p = document.getElementById('stSpellPop'); if (p) p.remove(); }
function docSpellClick(e) {
  const st = doc061st(); const ed = docEd(); if (!st || !st.spell || !ed) return;
  let node = null; let off = 0;
  try { if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); if (r) { node = r.startContainer; off = r.startOffset; } } } catch (_) { /* ignore */ }
  if (!node || node.nodeType !== 3) { docSpellPopHide(); return; }
  const text = String(node.nodeValue || '');
  const isW = (ch) => /[\p{L}'’-]/u.test(ch);
  let a = Math.min(off, text.length); let b = a;
  while (a > 0 && isW(text[a - 1])) a--;
  while (b < text.length && isW(text[b])) b++;
  let raw = text.slice(a, b);
  const lead = (raw.match(/^['’-]+/) || [''])[0].length; const trail = (raw.match(/['’-]+$/) || [''])[0].length;
  const word = raw.slice(lead, raw.length - trail);
  if (word.length < 2) { docSpellPopHide(); return; }
  const start = a + lead; const end = a + lead + word.length;
  const lang = docSpellLang();
  inv('spell:check', { text: word, lang }).then((res) => {
    if (!res || !res.ok || !res.errors || !res.errors.length) { docSpellPopHide(); return; }
    return inv('spell:suggest', { word, lang }).then((s) => docSpellPop(e.clientX, e.clientY, word, (s && s.suggestions) || [], node, start, end, lang));
  }).catch(() => { /* ignore */ });
}
function docSpellPop(x, y, word, suggestions, node, start, end, lang) {
  docSpellPopHide();
  const pop = document.createElement('div'); pop.id = 'stSpellPop'; pop.className = 'trs-spell-pop';
  pop.style.left = Math.max(8, Math.min(window.innerWidth - 260, x - 40)) + 'px';
  pop.style.top = Math.min(window.innerHeight - 40, y + 14) + 'px';
  const items = suggestions.slice(0, 8);
  pop.innerHTML = `<div class="trs-spell-word">${esc(word)}</div>` +
    (items.length ? items.map((s) => `<button type="button" class="trs-spell-item" data-sp="rep" data-v="${esc(s)}">${esc(s)}</button>`).join('') : '<div class="trs-spell-none">Nincs javaslat.</div>') +
    `<div class="trs-spell-acts"><button type="button" class="trs-spell-item" data-sp="add">Hozzáadás a szótárhoz</button><button type="button" class="trs-spell-item" data-sp="close">Bezárás</button></div>`;
  document.body.appendChild(pop);
  pop.addEventListener('mousedown', (e) => e.preventDefault());
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]'); if (!b) return;
    const act = b.dataset.sp;
    if (act === 'close') { docSpellPopHide(); return; }
    if (act === 'add') { inv('spell:addWord', { word, lang }).then(() => { docSpellPopHide(); docSpellRun(); toast('A szó bekerült a szótárba.', 'ok'); }); return; }
    if (act === 'rep') {
      const v = b.dataset.v || '';
      try { node.nodeValue = node.nodeValue.slice(0, start) + v + node.nodeValue.slice(end); } catch (_) { /* ignore */ }
      docSpellPopHide(); stMarkDirty('docs'); docUpdateCount(); docSpellRun();
    }
  });
}
document.addEventListener('mousedown', (e) => { const p = document.getElementById('stSpellPop'); if (p && !p.contains(e.target)) docSpellPopHide(); }, true);

/* ============================ változások követése ============================ */
function docTrackOn() { const st = doc061st(); return !!(st && st.track); }
function docTrackButtons() {
  const st = doc061st(); const v = stView('docs'); if (!st || !v) return;
  const b = v.querySelector('#stDocTrackBtn'); if (b) { b.textContent = `Változások követése: ${st.track ? 'be' : 'ki'}`; b.classList.toggle('active', !!st.track); }
  const flags = v.querySelector('#stDocFlags'); if (flags) flags.textContent = `${st.spell ? 'helyesírás be' : ''}${st.track ? (st.spell ? ' · ' : '') + 'változások be' : ''}`;
}
function docTrackSet(on) {
  const st = doc061st(); if (!st || !st.rec) return;
  st.track = !!on; st.rec.doc.trackChanges = !!on;
  docTrackButtons(); stMarkDirty('docs');
  toast(st.track ? 'Változások követése bekapcsolva: a beírt szöveg zölddel, a törölt pirossal látszik.' : 'Változások követése kikapcsolva.', 'ok');
  docRenderTrackList();
}
function docAllTextNodes(ed) { const out = []; const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) out.push(n); return out; }
function docPrevChar(ed, node, offset) {
  const nodes = docAllTextNodes(ed); const idx = nodes.indexOf(node); if (idx < 0) return null;
  if (offset > 0) return { node, start: offset - 1, end: offset };
  for (let i = idx - 1; i >= 0; i--) { const t = nodes[i]; if (t.nodeValue && t.nodeValue.length) return { node: t, start: t.nodeValue.length - 1, end: t.nodeValue.length }; }
  return null;
}
function docNextChar(ed, node, offset) {
  const nodes = docAllTextNodes(ed); const idx = nodes.indexOf(node); if (idx < 0) return null;
  if (offset < node.nodeValue.length) return { node, start: offset, end: offset + 1 };
  for (let i = idx + 1; i < nodes.length; i++) { const t = nodes[i]; if (t.nodeValue && t.nodeValue.length) return { node: t, start: 0, end: 1 }; }
  return null;
}
function docTrackInsert(text) {
  const ed = docEd(); if (!ed) return;
  try { document.execCommand('insertHTML', false, `<ins class="trk-ins">${esc(text)}</ins>`); } catch (_) { /* ignore */ }
  docSaveSel(ed); stMarkDirty('docs'); docUpdateCount();
}
function docTrackDelete(backward) {
  const ed = docEd(); if (!ed) return false;
  const sel = window.getSelection(); if (!sel || !sel.rangeCount) return false;
  const r = sel.getRangeAt(0); if (!r.collapsed || !ed.contains(r.startContainer)) return false;
  const pos = backward ? docPrevChar(ed, r.startContainer, r.startOffset) : docNextChar(ed, r.startContainer, r.startOffset);
  if (!pos) return false;
  const parent = pos.node.parentElement;
  if (parent && parent.closest('ins.trk-ins')) { // saját, még el nem fogadott beszúrás: sima törlés
    const rr = document.createRange(); rr.setStart(pos.node, pos.start); rr.setEnd(pos.node, pos.end); sel.removeAllRanges(); sel.addRange(rr);
    return false;
  }
  if (parent && parent.closest('del.trk-del')) { // már töröltnek jelölt karakter: csak továbblépünk
    const rr = document.createRange(); rr.setStart(pos.node, pos.start); rr.collapse(true); sel.removeAllRanges(); sel.addRange(rr); return true;
  }
  const rr = document.createRange(); rr.setStart(pos.node, pos.start); rr.setEnd(pos.node, pos.end);
  const del = document.createElement('del'); del.className = 'trk-del';
  try { rr.surroundContents(del); } catch (_) { return false; }
  const c = document.createRange(); if (backward) c.setStartBefore(del); else c.setStartAfter(del); c.collapse(true);
  sel.removeAllRanges(); sel.addRange(c);
  stMarkDirty('docs'); return true;
}
function docUnwrap(el) { const p = el.parentNode; if (!p) return; while (el.firstChild) p.insertBefore(el.firstChild, el); p.removeChild(el); try { p.normalize(); } catch (_) { /* ignore */ } }
function docTrackApply(accept, onlyIndex) {
  const ed = docEd(); if (!ed) return 0;
  const list = Array.from(ed.querySelectorAll('ins.trk-ins, del.trk-del'));
  let n = 0;
  list.forEach((el, i) => {
    if (onlyIndex != null && i !== onlyIndex) return;
    const isIns = el.tagName === 'INS';
    if (isIns) { if (accept) docUnwrap(el); else el.remove(); }
    else { if (accept) el.remove(); else docUnwrap(el); }
    n++;
  });
  if (n) { stMarkDirty('docs'); docUpdateCount(); docSaveSel(ed); }
  docRenderTrackList();
  return n;
}
function docRenderTrackList() {
  const st = doc061st(); const v = stView('docs'); const list = v && v.querySelector('#stDocTrkList'); if (!st || !list) return;
  const ed = docEd(); if (!ed) { list.innerHTML = ''; return; }
  const els = Array.from(ed.querySelectorAll('ins.trk-ins, del.trk-del'));
  if (!els.length) { list.innerHTML = '<div class="trs-doc-empty">Nincs rögzített változás.</div>'; return; }
  list.innerHTML = els.map((el, i) => {
    const ins = el.tagName === 'INS';
    const txt = String(el.textContent || '').slice(0, 80);
    return `<div class="trs-doc-item"><div class="trs-doc-item-t"><b class="${ins ? 'trk-ins-t' : 'trk-del-t'}">${ins ? 'Beszúrás' : 'Törlés'}</b>: ${ins ? esc(txt) : `<s>${esc(txt)}</s>`}</div>
      <div class="trs-doc-item-acts"><button type="button" class="btn btn-ghost btn-sm" data-doc-trk="accept" data-i="${i}">Elfogad</button>
      <button type="button" class="btn btn-ghost btn-sm danger" data-doc-trk="reject" data-i="${i}">Elutasít</button></div></div>`;
  }).join('');
}

/* ============================ dokumentum-összehasonlítás ============================ */
function docHtmlBlocks(html) {
  try {
    const doc = new DOMParser().parseFromString(`<div id="r">${String(html || '')}</div>`, 'text/html');
    const root = doc.getElementById('r'); if (!root) return [];
    return Array.from(root.children).map((el) => ({ html: el.outerHTML, text: String(el.textContent || '').replace(/\s+/g, ' ').trim() }));
  } catch (_) { return []; }
}
function docDiffBlocks(a, b) {
  const n = a.length; const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i].text === b[j].text ? (dp[i + 1][j + 1] + 1) : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i].text === b[j].text) { out.push({ op: 'same', text: a[i].text }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ op: 'del', text: a[i].text }); i++; }
    else { out.push({ op: 'add', text: b[j].text }); j++; }
  }
  while (i < n) { out.push({ op: 'del', text: a[i].text }); i++; }
  while (j < m) { out.push({ op: 'add', text: b[j].text }); j++; }
  return out;
}
function docDiffClose() { const o = document.getElementById('stDocDiffOv'); if (o) o.remove(); }
async function docCompare() {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec || !ed) return;
  let res = null; try { res = await inv('studios:versions', { kind: 'docs', id: st.id }); } catch (_) { res = null; }
  const vs = (res && res.ok && res.versions) || [];
  if (!vs.length) { toast('Még nincs korábbi verzió az összehasonlításhoz – a dokumentum mentésekor készül az első pillanatkép.', 'error'); return; }
  const pick = await promptDialog({
    title: 'Dokumentum-összehasonlítás',
    sub: 'Írd be a korábbi verzió sorszámát (1 = a legutóbbi). ' + vs.slice(0, 5).map((x, i) => `${i + 1}: ${new Date(Number(x.at)).toLocaleString('hu-HU')}`).join(' · '),
    label: 'Verzió sorszáma', value: '1', confirmLabel: 'Összehasonlítás'
  });
  if (pick == null) return;
  const idx = Math.max(1, parseInt(pick, 10) || 1) - 1; const ver = vs[Math.min(idx, vs.length - 1)];
  let got = null; try { got = await inv('studios:versionDoc', { kind: 'docs', id: st.id, name: ver.name }); } catch (_) { got = null; }
  if (!got || !got.ok || !got.doc) { toast('A verzió tartalma nem érhető el.', 'error'); return; }
  const diff = docDiffBlocks(docHtmlBlocks(got.doc.html || ''), docHtmlBlocks(ed.innerHTML));
  const added = diff.filter((d) => d.op === 'add').length; const removed = diff.filter((d) => d.op === 'del').length;
  docDiffClose();
  const ov = document.createElement('div'); ov.id = 'stDocDiffOv'; ov.className = 'trs-diff-ov';
  ov.innerHTML = `<div class="trs-diff-box"><div class="trs-diff-head"><b>Összehasonlítás: ${esc(ver.at ? new Date(Number(ver.at)).toLocaleString('hu-HU') : ver.name)} → mostani állapot</b>
      <span class="trs-diff-stat">+${added} új bekezdés · −${removed} törölt bekezdés</span>
      <button type="button" class="btn btn-ghost btn-sm" id="stDocDiffClose">Bezárás</button></div>
      <div class="trs-diff-body">${diff.map((d) => `<div class="trs-diff-row trs-diff-${d.op}"><span class="trs-diff-mark">${d.op === 'add' ? '+' : d.op === 'del' ? '−' : ' '}</span><span>${esc(d.text || '')}</span></div>`).join('')}</div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', (e) => { if (e.target === ov || (e.target && e.target.id === 'stDocDiffClose')) docDiffClose(); });
  if (!added && !removed) toast('A két változat tartalma megegyezik.', 'ok');
}

/* ============================ megosztás és közös szerkesztés ============================ */
function docShareName() { try { return localStorage.getItem('treeai.collab.name') || 'TreeAI-felhasználó'; } catch (_) { return 'TreeAI-felhasználó'; } }
function docShareKey(id) { return 'treeai.collab.code.' + id; }
function docShareGetCode() {
  const st = doc061st(); if (!st || !st.id) return '';
  if (st.shareCode) return st.shareCode;
  try { st.shareCode = localStorage.getItem(docShareKey(st.id)) || ''; } catch (_) { st.shareCode = ''; }
  return st.shareCode || '';
}
function docShareSetCode(code) {
  const st = doc061st(); if (!st) return;
  st.shareCode = String(code || '').trim().toUpperCase();
  try { if (st.shareCode) localStorage.setItem(docShareKey(st.id), st.shareCode); else localStorage.removeItem(docShareKey(st.id)); } catch (_) { /* ignore */ }
  const v = stView('docs'); const inp = v && v.querySelector('#stDocShareCode'); if (inp) inp.value = st.shareCode;
}
function docSharePayload() {
  const st = doc061st(); if (!st || !st.rec) return '';
  const d = stDocCollect();
  const out = { title: d.title || '', html: d.html || '', header: d.header || '', footer: d.footer || '', watermark: d.watermark || '', pageSetup: d.pageSetup || {}, theme: d.theme || {}, comments: d.comments || [], footnotes: d.footnotes || [], bookmarks: d.bookmarks || [], spellLang: d.spellLang || 'hu', hyphenate: d.hyphenate !== false };
  return JSON.stringify(out);
}
function docShareApplyPayload(payload) {
  const st = doc061st(); const ed = docEd(); if (!st || !st.rec || !ed) return false;
  let p = null; try { p = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch (_) { return false; }
  if (!p || typeof p.html !== 'string') return false;
  const doc = st.rec.doc;
  doc.title = p.title || doc.title; doc.html = p.html; doc.header = p.header || ''; doc.footer = p.footer || '';
  doc.watermark = p.watermark || ''; doc.pageSetup = p.pageSetup || doc.pageSetup; doc.theme = p.theme || doc.theme;
  doc.comments = Array.isArray(p.comments) ? p.comments : []; doc.footnotes = Array.isArray(p.footnotes) ? p.footnotes : []; doc.bookmarks = Array.isArray(p.bookmarks) ? p.bookmarks : [];
  doc.spellLang = p.spellLang === 'en' ? 'en' : 'hu'; doc.hyphenate = p.hyphenate !== false;
  const v = stView('docs'); const t = v && v.querySelector('#stDocTitleEdit'); if (t) t.value = doc.title || '';
  const h = v && v.querySelector('#stDocHeader'); if (h) h.value = doc.header || '';
  const f = v && v.querySelector('#stDocFooter'); if (f) f.value = doc.footer || '';
  ed.innerHTML = doc.html;
  if (typeof docAfterLoad === 'function') docAfterLoad();
  stMarkDirty('docs'); docUpdateCount();
  return true;
}
async function docSharePanel() {
  const st = doc061st(); const v = stView('docs'); if (!st || !v || !st.rec) return;
  const info = v.querySelector('#stDocShareInfo'); const list = v.querySelector('#stDocShareList');
  const code = docShareGetCode(); const inp = v.querySelector('#stDocShareCode'); if (inp && document.activeElement !== inp) inp.value = code;
  if (!code) { if (info) info.textContent = 'Ehhez a dokumentumhoz még nincs megosztási szoba. Kattints a Megosztás gombra, és oszd meg a kódot.'; if (list) list.innerHTML = ''; docShareRenderComments(''); return; }
  if (info) info.textContent = `Megosztási kód: ${code} – aki ugyanezt a kódot beírja, látja és szerkesztheti a dokumentumot.`;
  let local = null; try { local = await inv('collab:local', { code }); } catch (_) { local = null; }
  const items = (local && local.ok && local.items) || [];
  if (list) {
    list.innerHTML = items.length ? items.map((i) => `<div class="trs-doc-item"><div class="trs-doc-item-t">${esc(i.title || i.id)}</div>
        <div class="trs-doc-item-meta">${i.pending ? 'még nincs feltöltve' : `változat ${Number(i.rev) || 1}`} · ${i.updatedAt ? new Date(Number(i.updatedAt)).toLocaleString('hu-HU') : ''}${i.author ? ' · ' + esc(i.author) : ''}${i.conflictPayload ? ' · ütközés: más is módosította' : ''}</div>
        <div class="trs-doc-item-acts">${String(i.id) === String(st.id) ? `<button type="button" class="btn btn-ghost btn-sm" data-doc-share="take" data-id="${esc(i.id)}">Átvétel</button>` : ''}</div></div>`).join('') : '<div class="trs-doc-empty">A szobában még nincs feltöltött dokumentum.</div>';
  }
  let pr = null; try { pr = await inv('collab:presence:list', { code }); } catch (_) { pr = null; }
  const users = (pr && pr.ok && pr.users) || [];
  if (info && users.length) info.textContent += ` Jelenlévők: ${users.map((u) => u.name || u.id).slice(0, 6).join(', ')}.`;
  docShareRenderComments(code);
}
async function docShareRenderComments(code) {
  const st = doc061st(); const v = stView('docs'); const box = v && v.querySelector('#stDocShareCmt'); if (!st || !box) return;
  if (!code) { box.innerHTML = ''; return; }
  let res = null; try { res = await inv('collab:comments:list', { code, kind: 'docs', id: st.id }); } catch (_) { res = null; }
  const cs = (res && res.ok && res.comments) || [];
  box.innerHTML = `<div class="trs-doc-item-t"><b>Közös megjegyzések (${cs.length})</b></div>` +
    (cs.length ? cs.map((c) => `<div class="trs-doc-item"><div class="trs-doc-item-t">${esc(c.text || '')}</div><div class="trs-doc-item-meta">${esc(c.author || '')} · ${c.at ? new Date(Number(c.at)).toLocaleString('hu-HU') : ''}</div></div>`).join('') : '<div class="trs-doc-empty">Még nincs közös megjegyzés.</div>') +
    `<button type="button" class="btn btn-soft btn-sm" data-doc-share="cmt">Megjegyzés írása a szobába</button>`;
}
async function docShareAction(act, btn) {
  const st = doc061st(); const v = stView('docs'); if (!st || !v || !st.rec) return;
  const inp = v.querySelector('#stDocShareCode');
  const code = (inp && inp.value ? String(inp.value).trim().toUpperCase() : docShareGetCode());
  const author = docShareName();
  const say = (msg, cls) => { toast(msg, cls || ''); };
  if (act === 'copy') { const ok = typeof copyText === 'function' ? await copyText(code) : false; say(ok ? `A kód a vágólapra került: ${code}` : 'A kód másolása nem sikerült.', ok ? 'ok' : 'error'); return; }
  if (act === 'leave') {
    if (!code) { say('Nincs megosztási szoba.', 'error'); return; }
    const ok = await confirmDialog({ title: 'Kilépés a megosztott szobából', message: 'A szobából kilépsz: a többiek feltöltéseit ezután nem látod, a saját dokumentumod megmarad. Folytatod?', confirmLabel: 'Kilépés', danger: true });
    if (!ok) return;
    try { await inv('collab:leave', { code }); } catch (_) { /* ignore */ }
    docShareSetCode(''); docSharePanel(); say('Kiléptél a szobából.', 'ok'); return;
  }
  if (act === 'create') {
    if (btn) btn.disabled = true;
    let res = null; try { res = await inv('collab:create', { kind: 'docs', id: st.id, title: st.rec.doc.title || 'Dokumentum', payload: docSharePayload(), author }); } catch (_) { res = null; }
    if (btn) btn.disabled = false;
    if (!res || !res.ok) { say((res && res.error) || 'A megosztás létrehozása nem sikerült.', 'error'); return; }
    docShareSetCode(res.code);
    if (res.pushed) say(`Megosztva! A kód: ${res.code} – ezt oszd meg, akivel közösen szerkesztetek.`, 'ok');
    else say(`A kód elkészült (${res.code}), de a feltöltés most nem sikerült: ${res.error || 'hálózati hiba'}. Később a Feltöltés gombbal újrapróbálható.`, 'error');
    try { await inv('collab:presence:set', { code: res.code, user: { id: 'dev-' + Math.random().toString(36).slice(2, 8), name: author, color: '#2f6b4f' }, item: { kind: 'docs', id: st.id } }); } catch (_) { /* ignore */ }
    docSharePanel(); return;
  }
  if (!code) { say('Előbb írd be a megosztási kódot, vagy hozz létre újat.', 'error'); return; }
  if (act === 'join') {
    if (btn) btn.disabled = true;
    let res = null; try { res = await inv('collab:join', { code, author }); } catch (_) { res = null; }
    if (btn) btn.disabled = false;
    if (!res || !res.ok) { say((res && res.error) || 'A csatlakozás nem sikerült.', 'error'); return; }
    docShareSetCode(code); say(`Csatlakoztál a(z) ${code} szobához (${(res.items || []).length} dokumentum).`, 'ok');
    docSharePanel(); return;
  }
  if (act === 'push') {
    if (btn) btn.disabled = true;
    let res = null; try { res = await inv('collab:push', { code, kind: 'docs', id: st.id, title: st.rec.doc.title || 'Dokumentum', payload: docSharePayload(), author }); } catch (_) { res = null; }
    if (res && !res.ok && res.conflict) {
      const ok = await confirmDialog({ title: 'Ütközés a megosztott szobában', message: `Valaki más újabb változatot töltött fel (${res.remote && res.remote.author ? res.remote.author + ', ' : ''}${res.remote && res.remote.updatedAt ? new Date(Number(res.remote.updatedAt)).toLocaleString('hu-HU') : ''}). Ha folytatod, a te mostani változatod kerül felül a szobában; ha nem, előbb a Frissítéssel átveszed az övét.`, confirmLabel: 'Mégis feltöltöm', cancelLabel: 'Mégse', danger: true });
      if (ok) { try { res = await inv('collab:push', { code, kind: 'docs', id: st.id, title: st.rec.doc.title || 'Dokumentum', payload: docSharePayload(), author, force: true }); } catch (_) { res = null; } }
      else { if (btn) btn.disabled = false; return; }
    }
    if (btn) btn.disabled = false;
    if (!res || !res.ok) { say((res && res.error) || 'A feltöltés nem sikerült.', 'error'); return; }
    say('A dokumentum felkerült a szobába.', 'ok');
    docSharePanel(); return;
  }
  if (act === 'pull') {
    if (btn) btn.disabled = true;
    let res = null; try { res = await inv('collab:pull', { code }); } catch (_) { res = null; }
    if (btn) btn.disabled = false;
    if (!res || !res.ok) { say((res && res.error) || 'A frissítés nem sikerült.', 'error'); return; }
    say(`A szoba frissítve (${(res.items || []).length} dokumentum).`, 'ok');
    docSharePanel(); return;
  }
  if (act === 'take') {
    const id = btn && btn.dataset.id;
    let local = null; try { local = await inv('collab:local', { code }); } catch (_) { local = null; }
    const it = ((local && local.ok && local.items) || []).find((x) => String(x.id) === String(id));
    if (!it || !it.payload) { say('A szobában nincs feltölthető változat ehhez a dokumentumhoz.', 'error'); return; }
    const ok = await confirmDialog({ title: 'Változat átvétele', message: 'A szobában lévő változat felülírja a mostani dokumentumot. A mostani állapot korábbi verzióként megmarad. Folytatod?', confirmLabel: 'Átvétel', danger: false });
    if (!ok) return;
    if (!docShareApplyPayload(it.payload)) { say('A szoba változatát nem sikerült beolvasni.', 'error'); return; }
    await stSave('docs');
    say('A szoba változata átvéve.', 'ok');
    docSharePanel(); return;
  }
  if (act === 'cmt') {
    const text = await promptDialog({ title: 'Közös megjegyzés', sub: 'A megjegyzés a szobában mindenki számára megjelenik (titkosítva utazik).', label: 'A megjegyzés', value: '', placeholder: 'pl. A 2. bekezdést még pontosítom', confirmLabel: 'Küldés' });
    if (!text) return;
    const c = { id: 'sc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), author, text: String(text).slice(0, 1000), at: Date.now() };
    let res = null; try { res = await inv('collab:comments:add', { code, kind: 'docs', id: st.id, comment: c }); } catch (_) { res = null; }
    if (!res || !res.ok) { say((res && res.error) || 'A megjegyzés küldése nem sikerült.', 'error'); return; }
    st.rec.doc.comments = [...(st.rec.doc.comments || []), { id: c.id, quote: '', text: c.text, author: c.author, at: c.at, resolved: false, shared: true }];
    docRenderComments(); stMarkDirty('docs');
    say('A megjegyzés felkerült a szobába.', 'ok');
    docShareRenderComments(code); return;
  }
}
let docShareTimer = null;
function docShareAutoStart() {
  if (docShareTimer) { clearInterval(docShareTimer); docShareTimer = null; }
  docShareTimer = setInterval(async () => {
    const st = doc061st(); const v = stView('docs'); if (!st || !v || !st.rec) return;
    if (st.docPanel !== 'share') return;
    if (typeof state === 'undefined' || !state.panel || !state.panel.open || state.panel.tab !== 'docs') return;
    const code = docShareGetCode(); if (!code) return;
    try { await inv('collab:pull', { code }); } catch (_) { /* ignore */ }
    docSharePanel();
  }, 15000);
}

/* ============================ események ============================ */
function docBind061(v) {
  const tb3 = v.querySelector('#stDocToolbar3');
  if (tb3) {
    tb3.addEventListener('mousedown', (e) => { if (e.target.closest('input, select')) return; e.preventDefault(); });
    tb3.addEventListener('click', (e) => {
      const p = e.target.closest('[data-st-docpanel]');
      if (p) { e.preventDefault(); docTogglePanel(p.dataset.stDocpanel); return; }
      const c = e.target.closest('[data-st-cmd]');
      if (c) { e.preventDefault(); docExec(c.dataset.stCmd); return; }
    });
  }
  const page = v.querySelector('#stDocPage');
  if (page) {
    page.addEventListener('beforeinput', (e) => {
      if (!docTrackOn()) return;
      const t = String(e.inputType || '');
      if (t === 'insertText' && typeof e.data === 'string' && e.data) { e.preventDefault(); docTrackInsert(e.data); return; }
      if (t === 'deleteContentBackward' || t === 'deleteContentForward') { if (docTrackDelete(t === 'deleteContentBackward')) e.preventDefault(); }
    });
    page.addEventListener('click', (e) => { if (docTrackOn()) setTimeout(() => docRenderTrackList(), 0); });
    page.addEventListener('click', (e) => { if (doc061st() && doc061st().spell) docSpellClick(e); });
    page.addEventListener('input', () => { const st = doc061st(); if (st && st.spell) { clearTimeout(docSpellTimer); docSpellTimer = setTimeout(() => { if (doc061st() && doc061st().spell) docSpellRun(); }, 900); } if (docTrackOn()) { clearTimeout(docTrkTimer); docTrkTimer = setTimeout(() => docRenderTrackList(), 300); } });
  }
  const panels = v.querySelector('#stDocPanels');
  if (panels) {
    panels.addEventListener('click', (e) => {
      const ib = e.target.closest('[data-doc-ins]');
      if (ib) {
        const k = ib.dataset.docIns;
        if (k === 'footnote') docInsertFootnote(); else if (k === 'bookmark') docInsertBookmark(); else if (k === 'textbox') docInsertTextbox();
        else if (k === 'shape') docInsertShape(); else if (k === 'chart') docInsertChart(); else if (k === 'smart') docInsertSmartArt(); else if (k === 'eq') docInsertEquation();
        return;
      }
      const bm = e.target.closest('[data-doc-bm]');
      if (bm) { docBookmarkAction(bm.dataset.docBm, bm.dataset.id); return; }
      const sp = e.target.closest('[data-doc-spell]');
      if (sp) {
        const st = doc061st(); if (!st || !st.rec) return;
        if (sp.dataset.docSpell === 'toggle') { st.spell = !st.spell; st.rec.doc.spellCheck = st.spell; docSpellPanel(); if (st.spell) docSpellRun(); else { docSpellClear(); const info = v.querySelector('#stDocSpellInfo'); if (info) info.textContent = ''; } stMarkDirty('docs'); }
        else docSpellRun();
        return;
      }
      const tr = e.target.closest('[data-doc-track]');
      if (tr) {
        const a = tr.dataset.docTrack;
        if (a === 'toggle') docTrackSet(!docTrackOn());
        else if (a === 'acceptAll') { const n = docTrackApply(true, null); toast(n ? `${n} változás elfogadva.` : 'Nincs elfogadható változás.', n ? 'ok' : ''); }
        else if (a === 'rejectAll') { const n = docTrackApply(false, null); toast(n ? `${n} változás elutasítva.` : 'Nincs elutasítható változás.', n ? 'ok' : ''); }
        return;
      }
      const trk = e.target.closest('[data-doc-trk]');
      if (trk) { const i = Number(trk.dataset.i) || 0; const n = docTrackApply(trk.dataset.docTrk === 'accept', i); if (n) toast(trk.dataset.docTrk === 'accept' ? 'Változás elfogadva.' : 'Változás elutasítva.', 'ok'); return; }
      const sh = e.target.closest('[data-doc-share]');
      if (sh) { docShareAction(sh.dataset.docShare, sh); return; }
    });
    panels.addEventListener('change', (e) => {
      const st = doc061st(); const id = e.target && e.target.id;
      if (!st || !st.rec) return;
      if (id === 'stDocSpellLang') { st.rec.doc.spellLang = e.target.value === 'en' ? 'en' : 'hu'; docSpellPanel(); if (st.spell) docSpellRun(); stMarkDirty('docs'); }
      else if (id === 'stDocHyphChk') { st.rec.doc.hyphenate = !!e.target.checked; stMarkDirty('docs'); }
    });
  }
}
let docSpellTimer = null;
let docTrkTimer = null;

/* Az onStAction-ból érkező új műveletek (a TreeDocs 0.6.1 funkciói). */
async function docAct061(kind, act, btn) {
  if (kind !== 'docs') return false;
  if (act === 'doc-footnote') { await docInsertFootnote(); return true; }
  if (act === 'doc-bookmark') { await docInsertBookmark(); return true; }
  if (act === 'doc-textbox') { await docInsertTextbox(); return true; }
  if (act === 'doc-chart') { await docInsertChart(); return true; }
  if (act === 'doc-smart') { await docInsertSmartArt(); return true; }
  if (act === 'doc-compare') { await docCompare(); return true; }
  return false;
}
