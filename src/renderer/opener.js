'use strict';

/* Fájlmegnyitó (0.3.4): a Fájlok panelen megnyitott fájlok nézete és szerkesztője.
 * A szöveg/kód a „+ File” szerkesztőbe kerül; minden más formátum itt jelenik meg:
 * kép (nagyítás, SVG szövegként), PDF (beépített néző, OCR), dokumentum (docx/odt/rtf),
 * táblázat (xlsx/xls/csv), prezentáció (pptx), hang/videó és archívum (zip/rar/7z).
 * A megnyitott fájlokat az AI ugyanazokkal az editor_* eszközökkel olvassa és szerkeszti. */

if (!state.opener) state.opener = { docs: [], activeId: null, doc: null, zoom: 1, fit: false, sheet: 0, sheetTextMode: false, pdfTextOpen: false, ocrBusy: false, selected: new Set(), extracted: null, slideTimers: {} };

function opKindLabel(doc) {
  if (!doc) return 'Fájl';
  const k = doc.kind;
  if (k === 'image') return doc.svg ? 'SVG kép' : 'Kép';
  if (k === 'pdf') return 'PDF';
  if (k === 'document') return 'Dokumentum';
  if (k === 'spreadsheet') return 'Táblázat';
  if (k === 'presentation') return 'Prezentáció';
  if (k === 'audio') return 'Hang';
  if (k === 'video') return 'Videó';
  if (k === 'archive') return `Archívum (${doc.archiveFormat || String(doc.ext || '').replace('.', '')})`;
  return 'Fájl';
}
function opKindIcon(doc) {
  if (!doc) return 'file';
  if (doc.kind === 'image' || doc.kind === 'raw') return 'image';
  if (doc.kind === 'pdf') return 'file';
  if (doc.kind === 'document') return 'note';
  if (doc.kind === 'spreadsheet') return 'chart';
  if (doc.kind === 'presentation') return 'monitor';
  if (doc.kind === 'audio') return 'volume';
  if (doc.kind === 'video') return 'play';
  if (doc.kind === 'archive') return 'folderOpen';
  return 'file';
}
function opSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}
function opPathJoin(dest, rel, sep) {
  const s = sep || '/';
  return String(dest || '').replace(/[\\/]+$/, '') + s + String(rel || '').replace(/^[\\/]+/, '');
}

/* ---------------------- megnyitott fájlok listája ------------------------ */
async function refreshOpenedFiles() {
  try {
    const res = await inv('opener:list');
    if (res && res.ok) state.opener.docs = res.docs || [];
  } catch (_) { /* ignore */ }
  try {
    const ed = await inv('editor:list');
    if (ed && ed.ok && Array.isArray(ed.docs)) state.editor = { ...(state.editor || {}), docs: ed.docs };
  } catch (_) { /* ignore */ }
  renderOpenedFiles();
  renderOpenedFileChips();
  if (state.panel.open && state.panel.tab === 'files') { try { renderPanelHeader(); } catch (_) { /* ignore */ } }
}
function renderOpenedFiles() {
  const box = $('#filesOpened'); if (!box) return;
  const edDocs = (state.editor && state.editor.docs) || [];
  const opDocs = state.opener.docs || [];
  const total = edDocs.length + opDocs.length;
  if (!total) {
    box.innerHTML = `<div class="opened-empty">${I('file', 13)}<span>Nincs megnyitott fájl. A „Fájl megnyitása…” gombbal nyiss meg egy fájlt – az AI a chatben látja és szerkeszti.</span></div>`;
    return;
  }
  const rows = [];
  for (const d of edDocs) {
    rows.push(`<div class="opened-row" data-opened-editor="${esc(d.id)}" title="Megnyitás a szerkesztőben">
      <span class="opened-ico">${I('filePlus', 13)}</span>
      <span class="opened-meta"><span class="opened-name truncate">${esc(d.name || 'dokumentum')}</span><span class="opened-sub truncate">Megnyitott fájl · szerkesztő · ${Number(d.lines) || 0} sor${d.dirty ? ' · mentetlen' : ''}</span></span>
      ${d.dirty ? '<span class="opened-dirty" title="Mentetlen változás"></span>' : ''}
    </div>`);
  }
  for (const d of opDocs) {
    rows.push(`<div class="opened-row ${state.opener.activeId === d.id && !$('#openerOverlay')?.classList.contains('hidden') ? 'active' : ''}" data-opened-opener="${esc(d.id)}" title="${esc(d.path || d.name)}">
      <span class="opened-ico">${I(opKindIcon(d), 13)}</span>
      <span class="opened-meta"><span class="opened-name truncate">${esc(d.name || 'fájl')}</span><span class="opened-sub truncate">Megnyitott fájl · ${esc(opKindLabel(d))}${d.fromArchive ? ' · archívumból' : ''}${d.dirty ? ' · mentetlen' : ''}</span></span>
      ${d.dirty ? '<span class="opened-dirty" title="Mentetlen változás"></span>' : ''}
      <button class="icon-btn sm opened-close" data-opened-close="${esc(d.id)}" title="Megnyitott fájl bezárása">${I('x', 12)}</button>
    </div>`);
  }
  box.innerHTML = `<div class="opened-head"><span class="opened-title">Megnyitott fájl</span><span class="opened-count">${total}</span></div>${rows.join('')}`;
}
function renderOpenedFileChips() {
  const box = $('#openedFileChips'); if (!box) return;
  const edDocs = (state.editor && state.editor.docs) || [];
  const opDocs = state.opener.docs || [];
  const all = [
    ...opDocs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, dirty: d.dirty, svg: d.svg, opener: true })),
    ...edDocs.map((d) => ({ id: d.id, name: d.name, kind: 'text', dirty: d.dirty, opener: false }))
  ];
  if (!all.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<span class="ofc-label">${I('file', 12)} Megnyitott fájl:</span>${all.slice(0, 6).map((d) => `<button class="ofc-chip ${d.opener ? 'opener' : 'editor'}${d.dirty ? ' dirty' : ''}" data-opened-chip="${esc(d.id)}" data-opened-chip-kind="${d.opener ? 'opener' : 'editor'}" title="${d.opener ? 'Megnyitott fájl megnyitása' : 'Megnyitás a szerkesztőben'}">${I(d.opener ? opKindIcon(d) : 'filePlus', 12)}<span class="truncate">${esc(d.name || 'fájl')}</span>${d.dirty ? ' •' : ''}</button>`).join('')}${all.length > 6 ? `<span class="ofc-more">+${all.length - 6}</span>` : ''}`;
  $$('[data-opened-chip]', box).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.openedChipKind === 'editor') openPanel('editor', { docId: b.dataset.openedChip });
    else openerOpenDoc(b.dataset.openedChip);
  }));
}

/* --------------------------- megnyitás / bezárás -------------------------- */
async function pickAndOpenFiles() {
  const res = await inv('opener:pickOpen');
  if (!res || res.canceled) return;
  if (!res.ok) { toast(res.error || 'Nem sikerült a fájlválasztó.', 'error'); return; }
  const paths = res.paths || [];
  if (!paths.length) return;
  let lastEditor = null; let lastOpener = null;
  for (const p of paths) {
    const r = await openFileInTreeAI(p, { silent: true });
    if (r && r.editor && r.doc) lastEditor = r.doc.id;
    else if (r && r.ok && r.doc) lastOpener = r.doc.id;
  }
  if (lastEditor) openPanel('editor', { docId: lastEditor });
  else if (lastOpener) openerOpenDoc(lastOpener);
}
async function openFileInTreeAI(path, { silent = false } = {}) {
  const res = await inv('opener:openPath', { path });
  if (!res || !res.ok) { if (!silent) toast((res && res.error) || 'A fájl nem nyitható meg.', 'error'); return res || { ok: false }; }
  await refreshOpenedFiles();
  if (res.editor && res.doc) {
    if (!silent) openPanel('editor', { docId: res.doc.id });
  } else if (res.doc) {
    if (!silent) openerOpenDoc(res.doc.id);
  }
  return res;
}
async function openerOpenDoc(id) {
  const res = await inv('opener:get', { id });
  if (!res || !res.ok) { toast((res && res.error) || 'A megnyitott fájl nem érhető el.', 'error'); return; }
  const doc = res.doc;
  const st = state.opener;
  st.activeId = id; st.doc = doc;
  st.zoom = 1; st.fit = false; st.sheet = (doc.view && doc.view.active) || 0; st.sheetTextMode = false; st.pdfTextOpen = false; st.ocrBusy = false;
  st.selected = new Set(); st.slideTimers = {};
  st.extracted = doc.lastExtract ? { dest: doc.lastExtract.dest, count: doc.lastExtract.count, extracted: [] } : null;
  ensureOpenerOverlay();
  renderOpener();
  const ov = $('#openerOverlay');
  ov.classList.remove('hidden'); ov.setAttribute('aria-hidden', 'false');
  renderOpenedFiles();
}
async function openerCloseDoc(id, { fromList = false } = {}) {
  const doc = state.opener.doc;
  const isActive = state.opener.activeId === id && doc && doc.id === id;
  if (isActive && doc.dirty) {
    const ok = await confirmDialog({ title: 'Mentetlen változások', message: `A(z) „${doc.name}” fájlban mentetlen változások vannak. Bezárlod mentés nélkül?`, confirmLabel: 'Bezárás mentés nélkül' });
    if (!ok) return;
  }
  const res = await inv('opener:close', { id });
  if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült bezárni.', 'error'); return; }
  if (isActive) hideOpenerOverlay();
  await refreshOpenedFiles();
  if (!fromList) toast('Megnyitott fájl bezárva.');
}
function hideOpenerOverlay() {
  const ov = $('#openerOverlay'); if (!ov) return;
  ov.classList.add('hidden'); ov.setAttribute('aria-hidden', 'true');
  state.opener.activeId = null; state.opener.doc = null;
  renderOpenedFiles();
}
function ensureOpenerOverlay() {
  if ($('#openerOverlay')) return;
  const ov = document.createElement('div');
  ov.id = 'openerOverlay'; ov.className = 'opener-overlay hidden'; ov.setAttribute('aria-hidden', 'true');
  ov.innerHTML = `<div class="opener-card" role="dialog" aria-modal="true" aria-label="Megnyitott fájl">
    <div class="opener-head">
      <span class="opener-ico" id="openerIco"></span>
      <div class="opener-titlewrap"><div class="opener-title truncate" id="openerTitle"></div><div class="opener-sub truncate" id="openerSub"></div></div>
      <div class="opener-actions" id="openerActions"></div>
      <button class="icon-btn sm" id="openerCloseBtn" title="Bezárás (Esc)">${I('x', 16)}</button>
    </div>
    <div class="opener-toolbar" id="openerToolbar"></div>
    <div class="opener-body" id="openerBody"></div>
    <div class="opener-foot" id="openerFoot"></div>
  </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', (e) => {
    if (e.target === ov) { requestOpenerClose(); return; }
    if (e.target.closest('#openerCloseBtn')) { requestOpenerClose(); return; }
    const btn = e.target.closest('[data-op]');
    if (btn) { onOpAction(btn.dataset.op, btn.dataset); return; }
    const folder = e.target.closest('[data-op-folder]');
    if (folder) { toggleOpFolder(folder.dataset.opFolder); return; }
    const entryBtn = e.target.closest('[data-op-open-entry]');
    if (entryBtn) { openArchiveEntry(entryBtn.dataset.opOpenEntry); return; }
    const arcRow = e.target.closest('.op-arc-row:not(.dir)');
    if (arcRow && !e.target.closest('input') && !e.target.closest('button')) {
      const chk = arcRow.querySelector('[data-op-entry]');
      if (chk) { openArchiveEntry(chk.dataset.opEntry); return; }
    }
    const ex = e.target.closest('[data-op-extracted]');
    if (ex) { const doc = state.opener.doc; const exd = state.opener.extracted; if (!doc || !exd) return; const sep = doc.path && doc.path.includes('\\') ? '\\' : '/'; openFileInTreeAI(opPathJoin(exd.dest, ex.dataset.opExtracted, sep)); return; }
  });
  ov.addEventListener('input', onOpInput);
  ov.addEventListener('change', onOpChange);
  document.addEventListener('keydown', (e) => {
    const o = $('#openerOverlay'); if (!o || o.classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); requestOpenerClose(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.opener.doc && state.opener.doc.editable) onOpAction('save'); }
  });
}
async function requestOpenerClose() {
  const doc = state.opener.doc;
  if (doc && doc.dirty) {
    const ok = await confirmDialog({ title: 'Mentetlen változások', message: `A(z) „${doc.name}” fájlban mentetlen változások vannak. Bezárlod a nézetet mentés nélkül? (A fájl nyitva marad a Fájlok panelen.)`, confirmLabel: 'Bezárás mentés nélkül' });
    if (!ok) return;
  }
  hideOpenerOverlay();
}

/* ------------------------------ események -------------------------------- */
window.__openerChanged = (payload = {}) => {
  refreshOpenedFiles();
  const st = state.opener;
  if (payload.reason === 'close' && payload.docId === st.activeId) { hideOpenerOverlay(); return; }
  const ov = $('#openerOverlay');
  const open = ov && !ov.classList.contains('hidden');
  if (!open || payload.docId !== st.activeId) return;
  const selfReasons = ['edit', 'cell', 'sheettext', 'slide'];
  if (selfReasons.includes(payload.reason)) {
    if (st.doc && payload.docId === st.doc.id) st.doc.dirty = true;
    renderOpenerHeaderOnly();
    return;
  }
  if (payload.reason === 'extract') { renderOpener(); return; }
  if (['ai', 'save', 'ocr', 'open', 'reload'].includes(payload.reason)) refreshActiveOpener();
};
async function refreshActiveOpener() {
  const id = state.opener.activeId; if (!id) return;
  const res = await inv('opener:get', { id });
  if (!res || !res.ok) return;
  const doc = res.doc;
  const st = state.opener;
  const prev = st.doc;
  st.doc = doc;
  if (prev && doc.view) {
    // Táblázatnál a kiválasztott munkalap marad, ha még létezik.
    if (st.sheet >= (doc.view.sheets || []).length) st.sheet = doc.view.active || 0;
  }
  renderOpener();
}
window.__openerOpen = async (res = {}) => {
  await refreshOpenedFiles();
  if (!res || !res.ok) { if (res && res.error) toast(res.error, 'error'); return; }
  if (res.editor && res.doc) { openPanel('editor', { docId: res.doc.id }); return; }
  if (res.doc) { openPanel('files', { openDocId: res.doc.id }); }
};

/* ------------------------------- renderelés ------------------------------ */
function renderOpenerHeaderOnly() {
  const doc = state.opener.doc; if (!doc) return;
  const sub = $('#openerSub');
  if (sub) sub.textContent = opSubtitle(doc);
  // A pötty csak akkor létezik a fejlécben, ha a dokumentum piszkos volt a teljes rendereléskor,
  // ezért itt pótoljuk (a textContent felülírása után), és csak a piszkos állapotban látszik.
  let dirty = $('#openerDirtyDot');
  if (doc.dirty) {
    if (!dirty && sub) { sub.insertAdjacentHTML('afterbegin', '<span class="op-dirty-dot" id="openerDirtyDot" title="Mentetlen változás"></span>'); dirty = $('#openerDirtyDot'); }
    if (dirty) dirty.classList.remove('hidden');
  } else if (dirty) dirty.classList.add('hidden');
}
function opSubtitle(doc) {
  const parts = [opKindLabel(doc)];
  if (doc.size) parts.push(opSize(doc.size));
  parts.push(doc.path || '');
  if (doc.dirty) parts.push('MENTETLEN változás');
  if (doc.convertedFrom) parts.push(`${doc.convertedFrom} → JPEG`);
  return parts.join(' · ');
}
function opActiveSheet(doc) {
  const sheets = (doc.view && doc.view.sheets) || [];
  const idx = Math.max(0, Math.min(state.opener.sheet || 0, sheets.length - 1));
  return { idx, sheet: sheets[idx] || null, sheets };
}
function renderOpener() {
  const doc = state.opener.doc; if (!doc) return;
  const st = state.opener;
  const ico = $('#openerIco'); if (ico) ico.innerHTML = I(opKindIcon(doc), 18);
  const title = $('#openerTitle'); if (title) { title.textContent = doc.name || 'fájl'; title.title = doc.path || doc.name || ''; }
  const sub = $('#openerSub'); if (sub) sub.textContent = opSubtitle(doc);
  const actions = $('#openerActions'); if (actions) actions.innerHTML = opHeaderActions(doc);
  const tb = $('#openerToolbar'); if (tb) { tb.innerHTML = opToolbarHtml(doc); tb.classList.toggle('hidden', !tb.innerHTML.trim()); }
  const body = $('#openerBody'); if (body) body.innerHTML = opBodyHtml(doc);
  const foot = $('#openerFoot'); if (foot) foot.innerHTML = opFooterHtml(doc);
  // A fejlécben a mentetlen jelzés.
  const subEl = $('#openerSub');
  if (subEl && doc.dirty) subEl.insertAdjacentHTML('afterbegin', '<span class="op-dirty-dot" id="openerDirtyDot" title="Mentetlen változás"></span>');
  renderOpenedFiles();
}
function opHeaderActions(doc) {
  const st = state.opener;
  const out = [];
  if (doc.editable && doc.kind !== 'archive') out.push(`<button class="btn btn-primary btn-sm" data-op="save" title="Mentés a lemezre (Ctrl+S)">${I('download', 13)}<span>Mentés</span></button>`);
  if (doc.kind === 'archive') {
    out.push(`<button class="btn btn-primary btn-sm" data-op="extract" title="Kijelölt fájlok (vagy minden) kibontása egy mappába">${I('folderOpen', 13)}<span>Kibontás mappába…</span></button>`);
    out.push(`<button class="btn btn-soft btn-sm" data-op="arcNewFile" title="Új szövegfájl az archívumban (szerkeszthető, mentéskor visszaíródik)">${I('file', 13)}<span>Új fájl</span></button>`);
    out.push(`<button class="btn btn-soft btn-sm" data-op="arcNewFolder" title="Új mappa az archívumban">${I('folder', 13)}<span>Új mappa</span></button>`);
    out.push(`<button class="btn btn-soft btn-sm" data-op="arcRename" title="A kijelölt bejegyzés átnevezése">${I('edit', 13)}<span>Átnevezés</span></button>`);
    out.push(`<button class="btn btn-soft btn-sm" data-op="arcDelete" title="A kijelölt bejegyzés(ek) törlése">${I('trash', 13)}<span>Törlés</span></button>`);
    if (doc.archiveFormat !== 'zip') out.push(`<button class="btn btn-soft btn-sm" data-op="arcToZip" title="A RAR/7Z kibontása után ZIP-ként folytatható a szerkesztés">${I('layers', 13)}<span>ZIP-ként folytatás</span></button>`);
  }
  if (doc.editable || doc.kind === 'archive') out.push(`<button class="btn btn-soft btn-sm" data-op="saveAs" title="Mentés másként…">${I('download', 13)}<span>Mentés másként…</span></button>`);
  if (doc.svg) out.push(`<button class="btn btn-soft btn-sm" data-op="editText" title="Az SVG szöveges szerkesztése a „+ File” szerkesztőben">${I('edit', 13)}<span>Szerkesztés szövegként</span></button>`);
  if (doc.kind === 'image') out.push(`<button class="btn btn-soft btn-sm" data-op="paint" title="A kép szerkesztése a Festés panelen (ecset, radír, alakzatok, mentés)">${I('edit', 13)}<span>Szerkesztés a festőben</span></button>`);
  if (doc.kind === 'pdf' || doc.kind === 'image') out.push(`<button class="btn btn-soft btn-sm" data-op="ocr" title="Szöveg kiolvasása helyi OCR-rel" ${st.ocrBusy ? 'disabled' : ''}>${I('search', 13)}<span>${st.ocrBusy ? 'OCR fut…' : 'OCR'}</span></button>`);
  out.push(`<button class="icon-btn sm" data-op="reveal" title="Megjelenítés a mappában">${I('folderOpen', 15)}</button>`);
  out.push(`<button class="icon-btn sm" data-op="external" title="Megnyitás külső programmal">${I('external', 15)}</button>`);
  return out.join('');
}
function opToolbarHtml(doc) {
  const st = state.opener;
  const out = [];
  if (doc.kind === 'raw') {
    out.push(`<span class="op-hint">${esc(doc.message || doc.note || 'RAW kép előnézete')}</span>`);
  } else if (doc.kind === 'image') {
    out.push(`<div class="op-tb-group"><button class="btn btn-soft btn-sm" data-op="zoomOut" title="Kicsinyítés">−</button><span class="op-zoom-label">${st.fit ? 'Illesztve' : Math.round(st.zoom * 100) + '%'}</span><button class="btn btn-soft btn-sm" data-op="zoomIn" title="Nagyítás">+</button><button class="btn btn-soft btn-sm" data-op="zoomFit" title="A nézetbe illesztés">Illesztés</button></div>`);
    if (doc.note) out.push(`<span class="op-hint">${esc(doc.note)}</span>`);
  } else if (doc.kind === 'pdf') {
    out.push(`<div class="op-tb-group"><button class="btn btn-soft btn-sm" data-op="togglePdfText">${I('note', 13)}<span>${st.pdfTextOpen ? 'Szöveg elrejtése' : 'Kiolvasott szöveg'}</span></button></div>`);
    out.push(`<span class="op-hint">${doc.scanned ? 'Szennelt PDF – az OCR gombbal olvasható ki a szövege.' : 'Oldalak és nagyítás: a beépített PDF néző eszköztárán.'}</span>`);
  } else if (doc.kind === 'spreadsheet') {
    const { idx, sheets, sheet } = opActiveSheet(doc);
    out.push(`<div class="op-tb-group op-sheet-tabs">${sheets.map((s, i) => `<button class="op-sheet-tab ${i === idx ? 'active' : ''}" data-op="sheet" data-sheet="${i}" title="${esc(s.name)}">${esc(s.name)}</button>`).join('')}</div>`);
    out.push(`<div class="op-tb-group"><button class="btn btn-soft btn-sm" data-op="sheetText">${I('edit', 13)}<span>${st.sheetTextMode ? 'Táblázat nézet' : 'Munkalap szerkesztése szövegként'}</span></button></div>`);
    if (sheet && sheet.truncated) out.push(`<span class="op-hint">A nézet az első ${sheet.rows.length} sort és legfeljebb 26 oszlopot mutat; a teljes munkalapot az AI látja.</span>`);
  } else if (doc.kind === 'document') {
    if (doc.editable) out.push(`<span class="op-hint">Soronként egy bekezdés. A Mentés visszaírja a dokumentumba${doc.ext === '.docx' ? ' (a képek és táblázatok érintetlenül maradnak)' : ''}.</span>`);
  } else if (doc.kind === 'presentation') {
    out.push(`<span class="op-hint">A szövegmezők közvetlenül szerkeszthetők; a Mentés visszaírja a diákba.</span>`);
  } else if (doc.kind === 'archive') {
    const files = (doc.entries || []).filter((e) => !e.dir);
    const n = st.selected.size;
    out.push(`<div class="op-tb-group"><button class="btn btn-soft btn-sm" data-op="arcSelectAll">Mind kijelölése</button><button class="btn btn-soft btn-sm" data-op="arcClear">Kijelölés törlése</button><span class="op-sel-count">${n ? `${n} kijelölt fájl` : `${files.length} fájl`}</span></div>`);
    out.push(`<span class="op-hint">Kattints egy fájlra a megnyitáshoz, pipáld ki a kibontáshoz, vagy kattints egy mappára az egész mappa kijelöléséhez.</span>`);
  } else if (doc.kind === 'audio' || doc.kind === 'video') {
    out.push(`<span class="op-hint">${esc(doc.note || '')}</span>`);
  }
  if (doc.warnings && doc.warnings.length) out.push(`<div class="op-warnings">${doc.warnings.map((w) => `<div>${I('alert', 12)}<span>${esc(w)}</span></div>`).join('')}</div>`);
  return out.join('');
}
function opFooterHtml(doc) {
  const st = state.opener;
  let left = '';
  if (doc.kind === 'archive' && st.extracted && st.extracted.dest) {
    const ex = st.extracted;
    const list = (ex.extracted || []).slice(0, 40);
    left = `<div class="op-extract-result"><div class="op-extract-line">${I('check', 13)}<span>Kibontva: ${ex.count || (ex.extracted || []).length} fájl ide: <code>${esc(ex.dest)}</code></span></div>${list.length ? `<div class="op-extract-files">${list.map((rel) => `<button class="ofc-chip" data-op-extracted="${esc(rel)}" title="Kibontott fájl megnyitása a TreeAI-ban">${I('file', 12)}<span class="truncate">${esc(rel)}</span></button>`).join('')}</div>` : ''}</div>`;
  }
  return `<div class="op-foot-left">${left || `${I('info', 13)}<span>Az AI a chatben látja és szerkeszti ezt a fájlt – írd be például: „ebben a fájlban …”.</span>`}</div><button class="btn btn-soft btn-sm" data-op="askAi" title="Vissza a chathez, a fájl nevével a beírómezőben">${I('sparkles', 13)}<span>Kérés az AI-nak</span></button>`;
}
function opBodyHtml(doc) {
  const st = state.opener;
  if (doc.kind === 'raw') {
    if (!doc.dataUrl) return `<div class="op-empty">${I('image', 28)}<span>${esc(doc.message || 'A RAW fájl nem jeleníthető meg.')}</span></div>`;
    return `<div class="op-image-wrap"><img class="op-image" src="${doc.dataUrl}" style="max-width:100%;height:auto;" alt="${esc(doc.name || 'RAW kép')}"></div>`;
  }
  if (doc.kind === 'image') {
    if (!doc.dataUrl) return `<div class="op-empty">${I('image', 28)}<span>A kép nem jeleníthető meg.</span></div>`;
    const style = st.fit ? 'max-width:100%;height:auto;' : `width:${Math.round(st.zoom * 100)}%;height:auto;`;
    return `<div class="op-image-wrap"><img class="op-image" src="${doc.dataUrl}" style="${style}" alt="${esc(doc.name || 'kép')}"></div>`;
  }
  if (doc.kind === 'pdf') {
    const text = doc.ocrText || doc.text || '';
    return `${doc.dataUrl ? `<iframe class="op-pdf" src="${doc.dataUrl}#toolbar=1&navpanes=0" title="${esc(doc.name || 'PDF')}"></iframe>` : `<div class="op-empty">${I('file', 28)}<span>A PDF nem jeleníthető meg.</span></div>`}
      ${st.pdfTextOpen ? `<div class="op-pdf-text"><div class="op-pdf-text-head">${doc.scanned ? 'OCR szöveg' : 'Kiolvasott szöveg'}</div><pre>${esc(text || 'Még nincs kiolvasott szöveg. Szennelt PDF esetén nyomd meg az OCR gombot.')}</pre></div>` : ''}`;
  }
  if (doc.kind === 'document') {
    if (doc.editable) return `<textarea class="op-doc-text" data-op-text spellcheck="true" aria-label="Dokumentum szövege">${esc(doc.text || '')}</textarea>`;
    return `<div class="op-readonly"><pre>${esc(doc.text || '(üres dokumentum)')}</pre></div>`;
  }
  if (doc.kind === 'spreadsheet') {
    const { idx, sheet, sheets } = opActiveSheet(doc);
    if (!sheets.length) return `<div class="op-empty">${I('chart', 28)}<span>A táblázat nem tartalmaz munkalapot.</span></div>`;
    if (st.sheetTextMode) {
      const text = (sheet.rows || []).map((r) => (Array.isArray(r) ? r : [r]).map((v) => (v === null || v === undefined ? '' : String(v))).join('\t')).join('\n');
      return `<div class="op-sheet-text-wrap"><div class="op-hint" style="margin:8px 12px">A(z) „${esc(sheet.name)}” munkalap tartalma tabulátorral elválasztott sorokként. A szerkesztés után kattints a „Táblázat nézet” gombra; a Mentés a fájlba írja.</div><textarea class="op-sheet-text" data-op-sheettext spellcheck="false" aria-label="Munkalap szövege">${esc(text)}</textarea></div>`;
    }
    const rows = (sheet.rows || []).slice(0, 200);
    const maxCols = Math.min(26, rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 1), 1));
    if (!rows.length) return `<div class="op-empty">${I('chart', 28)}<span>Ez a munkalap üres.</span></div>`;
    const colName = (c) => { let s = ''; let n = c; do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0); return s; };
    const head = `<tr><th class="op-rn"></th>${Array.from({ length: maxCols }, (_, c) => `<th class="op-col">${colName(c)}</th>`).join('')}</tr>`;
    const bodyRows = rows.map((r, ri) => `<tr><th class="op-rn">${ri + 1}</th>${Array.from({ length: maxCols }, (_, ci) => { const v = Array.isArray(r) && r[ci] !== undefined && r[ci] !== null ? String(r[ci]) : ''; return `<td><input class="op-cell" data-op-cell data-r="${ri}" data-c="${ci}" value="${esc(v)}" aria-label="${colName(ci)}${ri + 1}" spellcheck="false"></td>`; }).join('')}</tr>`).join('');
    return `<div class="op-sheet-wrap"><table class="op-sheet"><thead>${head}</thead><tbody>${bodyRows}</tbody></table></div>`;
  }
  if (doc.kind === 'presentation') {
    const slides = doc.slides || [];
    if (!slides.length) return `<div class="op-empty">${I('monitor', 28)}<span>A prezentáció nem tartalmaz diát.</span></div>`;
    return `<div class="op-slides">${slides.map((s, si) => `<div class="op-slide"><div class="op-slide-head">${s.index}. dia</div>${s.bodies.length ? s.bodies.map((b, bi) => `<label class="op-slide-body"><span class="op-slide-body-label">${bi + 1}. szövegmező</span><textarea data-op-slide="${si}" data-op-body="${bi}" rows="${Math.max(2, Math.min(8, b.paragraphs.length || 2))}" spellcheck="true">${esc((b.paragraphs || []).join('\n'))}</textarea></label>`).join('') : '<div class="op-hint" style="margin:8px 12px">Ezen a dián nincs szerkeszthető szövegmező.</div>'}</div>`).join('')}</div>`;
  }
  if (doc.kind === 'audio') return `<div class="op-media"><div class="op-media-ico">${I('volume', 34)}</div><audio controls class="op-audio" src="${esc(doc.url || '')}"></audio><div class="op-hint">${esc(doc.note || '')}</div></div>`;
  if (doc.kind === 'video') return `<div class="op-media"><video controls class="op-video" src="${esc(doc.url || '')}"></video><div class="op-hint">${esc(doc.note || '')}</div></div>`;
  if (doc.kind === 'archive') return opArchiveHtml(doc);
  return `<div class="op-empty">${I('file', 28)}<span>${esc(doc.message || doc.note || 'Ez a fájltípus nem jeleníthető meg a TreeAI-ban.')}</span></div>`;
}
function opArchiveItems(doc) {
  const map = new Map();
  for (const e of doc.entries || []) {
    const p = String(e.path || '').replace(/\/+$/, '');
    if (!p) continue;
    if (e.dir) map.set(p + '/', { path: p + '/', dir: true, size: 0 });
    else {
      map.set(p, { path: p, dir: false, size: e.size || 0 });
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) {
        const d = parts.slice(0, i).join('/') + '/';
        if (!map.has(d)) map.set(d, { path: d, dir: true, size: 0 });
      }
    }
  }
  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path, 'hu'));
}
function opArchiveHtml(doc) {
  const items = opArchiveItems(doc);
  if (!items.length) return `<div class="op-empty">${I('folderOpen', 28)}<span>Az archívum üres.</span></div>`;
  const st = state.opener;
  const rows = items.map((it) => {
    const clean = it.path.replace(/\/+$/, '');
    const depth = clean.split('/').length - 1;
    const name = clean.split('/').pop();
    const pad = 10 + depth * 16;
    if (it.dir) {
      const filesUnder = items.filter((x) => !x.dir && x.path.startsWith(clean + '/')).length;
      return `<div class="op-arc-row dir" data-op-folder="${esc(clean)}" style="padding-left:${pad}px" title="Mappa – kattints a benne lévő fájlok kijelöléséhez">${I('folder', 14)}<span class="op-arc-name truncate">${esc(name)}</span><span class="op-arc-size">${filesUnder} fájl</span></div>`;
    }
    const ext = (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '');
    return `<div class="op-arc-row" style="padding-left:${pad}px">
      <input type="checkbox" class="op-arc-check" data-op-entry="${esc(it.path)}" ${st.selected.has(it.path) ? 'checked' : ''} title="Kijelölés kibontáshoz" aria-label="${esc(it.path)} kijelölése">
      <span class="op-arc-ico">${I(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'].includes(ext) ? 'image' : ext === '.pdf' ? 'file' : ['.txt', '.md', '.json', '.js', '.css', '.html', '.xml', '.yml', '.yaml', '.kt', '.py'].includes(ext) ? 'code' : 'file', 14)}</span>
      <span class="op-arc-name truncate" title="${esc(it.path)}">${esc(name)}</span>
      <span class="op-arc-size">${opSize(it.size)}</span>
      <button class="icon-btn sm" data-op-open-entry="${esc(it.path)}" title="Bejegyzés megnyitása a TreeAI-ban">${I('external', 13)}</button>
    </div>`;
  }).join('');
  return `<div class="op-arc"><div class="op-arc-list">${rows}</div></div>`;
}

/* --------------------------- műveletek / szerkesztés --------------------- */
async function onOpAction(act, ds = {}) {
  const doc = state.opener.doc; const st = state.opener;
  if (!doc) return;
  const id = doc.id;
  if (act === 'save') {
    if (!doc.editable) return;
    let res = await inv('opener:save', { id, force: false });
    if (res && res.conflict) {
      const ok = await confirmDialog({ title: 'A fájl módosult', message: res.error || 'A fájl időközben módosult a lemezen. Felülírod a saját változatoddal?', confirmLabel: 'Felülírás' });
      if (!ok) return;
      res = await inv('opener:save', { id, force: true });
    }
    if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni.', 'error'); return; }
    st.doc = res.doc; renderOpener(); await refreshOpenedFiles();
    toast(`Mentve: ${res.doc.path}`, 'ok');
    return;
  }
  if (act === 'saveAs') {
    const pick = await inv('opener:pickSave', { id });
    if (!pick || pick.canceled) return;
    if (!pick.ok) { toast(pick.error || 'Nem sikerült a mentés helyét kiválasztani.', 'error'); return; }
    let res = await inv('opener:saveAs', { id, path: pick.path, force: false });
    if (res && res.exists) {
      const ok = await confirmDialog({ title: 'A fájl már létezik', message: res.error || `A(z) „${pick.path}” már létezik. Felülírod?`, confirmLabel: 'Felülírás' });
      if (!ok) return;
      res = await inv('opener:saveAs', { id, path: pick.path, force: true });
    }
    if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni.', 'error'); return; }
    st.doc = res.doc; renderOpener(); await refreshOpenedFiles();
    toast(`Mentve: ${res.doc.path}`, 'ok');
    return;
  }
  if (act === 'ocr') {
    if (st.ocrBusy) return;
    st.ocrBusy = true; renderOpener();
    toast('OCR fut – ez néhány másodpercig tarthat…');
    const res = await inv('opener:ocr', { id });
    st.ocrBusy = false;
    if (!res || !res.ok) { toast((res && res.error) || 'Az OCR nem sikerült.', 'error'); renderOpener(); return; }
    await refreshActiveOpener();
    st.pdfTextOpen = true; renderOpener();
    toast(`OCR kész: ${res.pages || 0} oldal, bizonyosság ${res.confidence || 0}%.`, 'ok');
    return;
  }
  if (act === 'editText') {
    const res = await inv('editor:open', { path: doc.path });
    if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült megnyitni a szerkesztőben.', 'error'); return; }
    hideOpenerOverlay();
    openPanel('editor', { docId: res.doc.id });
    return;
  }
  if (act === 'paint') {
    if (typeof paintOpenFromPath !== 'function') { toast('A festő nem érhető el.', 'error'); return; }
    hideOpenerOverlay();
    await paintOpenFromPath(doc.path);
    return;
  }
  if (act === 'reveal') { const r = await inv('opener:reveal', { id }); if (r && !r.ok) toast(r.error || 'A mappa nem nyitható meg.', 'error'); return; }
  if (act === 'external') { const r = await inv('opener:openExternal', { id }); if (r && !r.ok) toast(r.error || 'Nem sikerült külső programmal megnyitni.', 'error'); return; }
  if (act === 'zoomIn') { st.fit = false; st.zoom = Math.min(4, (st.zoom || 1) + 0.25); renderOpener(); return; }
  if (act === 'zoomOut') { st.fit = false; st.zoom = Math.max(0.25, (st.zoom || 1) - 0.25); renderOpener(); return; }
  if (act === 'zoomFit') { st.fit = true; st.zoom = 1; renderOpener(); return; }
  if (act === 'togglePdfText') { st.pdfTextOpen = !st.pdfTextOpen; renderOpener(); return; }
  if (act === 'sheet') { st.sheet = Number(ds.sheet) || 0; st.sheetTextMode = false; renderOpener(); return; }
  if (act === 'sheetText') { st.sheetTextMode = !st.sheetTextMode; renderOpener(); return; }
  if (act === 'arcSelectAll') { st.selected = new Set((doc.entries || []).filter((e) => !e.dir).map((e) => e.path)); renderOpener(); return; }
  if (act === 'arcClear') { st.selected = new Set(); renderOpener(); return; }
  if (act === 'arcNewFile' || act === 'arcNewFolder' || act === 'arcRename' || act === 'arcDelete' || act === 'arcToZip') {
    const sel = st.selected && st.selected.size ? [...st.selected] : [];
    const arcCall = async (op, args) => {
      const res = await inv('opener:arcOp', { id, op, args });
      if (!res || !res.ok) { toast((res && res.error) || 'Az archívum-művelet nem sikerült.', 'error'); return null; }
      st.doc = res.doc; st.selected = new Set(); renderOpener(); await refreshOpenedFiles();
      if (res.note) toast(res.note, 'ok');
      return res;
    };
    if (act === 'arcToZip') {
      const res = await arcCall('convert', {});
      if (res) toast(`ZIP-ként folytatva: ${res.doc.name}`, 'ok');
      return;
    }
    if (act === 'arcNewFile' || act === 'arcNewFolder') {
      const name = await promptDialog({ title: act === 'arcNewFile' ? 'Új fájl az archívumban' : 'Új mappa az archívumban', label: act === 'arcNewFile' ? 'Fájlnév (pl. mappa/jegyzet.txt)' : 'Mappanév (pl. kepek)', placeholder: act === 'arcNewFile' ? 'uj-fajl.txt' : 'uj-mappa', confirmLabel: 'Létrehozás' });
      if (!name || !String(name).trim()) return;
      const res = await arcCall(act === 'arcNewFile' ? 'addfile' : 'mkdir', { entry: String(name).trim(), content: '' });
      if (res && act === 'arcNewFile') await openArchiveEntry(String(name).trim().replace(/\\/g, '/').replace(/^\/+/, ''));
      return;
    }
    if (act === 'arcRename') {
      if (sel.length !== 1) { toast('Jelölj ki pontosan egy fájlt az átnevezéshez.', 'error'); return; }
      const to = await promptDialog({ title: 'Átnevezés', label: `Új név (${sel[0]})`, value: sel[0].split('/').pop(), confirmLabel: 'Átnevezés' });
      if (!to || !String(to).trim()) return;
      const dir = sel[0].includes('/') ? sel[0].slice(0, sel[0].lastIndexOf('/') + 1) : '';
      await arcCall('rename', { entry: sel[0], to: dir + String(to).trim() });
      return;
    }
    if (act === 'arcDelete') {
      let targets = sel;
      if (!targets.length) {
        const name = await promptDialog({ title: 'Törlés az archívumból', label: 'A törlendő bejegyzés útvonala', placeholder: 'mappa/fajl.txt', confirmLabel: 'Törlés' });
        if (!name || !String(name).trim()) return;
        targets = [String(name).trim()];
      }
      const ok = await confirmDialog({ title: 'Törlés az archívumból', message: `Törlöd: ${targets.join(', ')}?`, confirmLabel: 'Törlés' });
      if (!ok) return;
      for (const tgt of targets) { const r = await arcCall('delete', { entry: tgt }); if (!r) return; }
      return;
    }
  }
  if (act === 'extract') {
    const pick = await inv('opener:pickFolder');
    if (!pick || pick.canceled) return;
    if (!pick.ok) { toast(pick.error || 'Nem sikerült a kibontás helyét kiválasztani.', 'error'); return; }
    const entries = st.selected && st.selected.size ? [...st.selected] : null;
    toast('Kibontás…');
    const res = await inv('opener:extract', { id, destDir: pick.path, entries });
    if (!res || !res.ok) { toast((res && res.error) || 'A kibontás nem sikerült.', 'error'); return; }
    st.extracted = { dest: res.dest, extracted: res.extracted || [], count: res.count || 0 };
    toast(`${res.count || 0} fájl kibontva ide: ${res.dest}`, 'ok');
    await refreshActiveOpener();
    return;
  }
  if (act === 'askAi') {
    const name = doc.name || 'fájl';
    hideOpenerOverlay();
    closePanel();
    const input = $('#composerInput');
    if (!input) { toast('Nyiss meg egy beszélgetést, és írd be, mit módosítson az AI.', 'ok'); return; }
    const starter = `A(z) „${name}” megnyitott fájlban `;
    input.value = starter; input.focus();
    try { input.setSelectionRange(starter.length, starter.length); } catch (_) { /* ignore */ }
    toast('Írd le, mit szerkesszen az AI a megnyitott fájlban – célzottan módosítja.', 'ok');
    return;
  }
}
function toggleOpFolder(folder) {
  const doc = state.opener.doc; if (!doc) return;
  const st = state.opener;
  const prefix = String(folder || '').replace(/\/+$/, '') + '/';
  const files = (doc.entries || []).filter((e) => !e.dir && String(e.path).startsWith(prefix)).map((e) => e.path);
  const allSel = files.length && files.every((p) => st.selected.has(p));
  for (const p of files) { if (allSel) st.selected.delete(p); else st.selected.add(p); }
  renderOpener();
}
async function openArchiveEntry(entry) {
  const doc = state.opener.doc; if (!doc) return;
  toast(`„${entry}” megnyitása…`);
  const res = await inv('opener:openEntry', { id: doc.id, entry });
  if (!res || !res.ok) { toast((res && res.error) || 'A bejegyzés nem nyitható meg.', 'error'); return; }
  if (res.editor && res.doc) { hideOpenerOverlay(); openPanel('editor', { docId: res.doc.id }); await refreshOpenedFiles(); return; }
  if (res.doc) { await refreshOpenedFiles(); await openerOpenDoc(res.doc.id); toast(`Megnyitva: ${res.doc.name}`, 'ok'); }
}
let opTextTimer = null;
function onOpInput(e) {
  const doc = state.opener.doc; if (!doc) return;
  const t = e.target;
  if (t.matches && t.matches('[data-op-text]')) {
    clearTimeout(opTextTimer);
    const text = t.value;
    opTextTimer = setTimeout(async () => { const r = await inv('opener:setText', { id: doc.id, text }); if (r && r.ok) { doc.text = text; doc.dirty = true; renderOpenerHeaderOnly(); } }, 350);
    return;
  }
  if (t.matches && t.matches('[data-op-slide]')) {
    const si = Number(t.dataset.opSlide); const bi = Number(t.dataset.opBody);
    const key = `${doc.id}:${si}:${bi}`;
    clearTimeout(state.opener.slideTimers[key]);
    const val = t.value;
    state.opener.slideTimers[key] = setTimeout(async () => {
      const r = await inv('opener:updateSlideBody', { id: doc.id, slide: si, body: bi, paragraphs: val.split('\n') });
      if (r && r.ok) { doc.dirty = true; renderOpenerHeaderOnly(); }
    }, 450);
    return;
  }
  if (t.matches && t.matches('[data-op-sheettext]')) {
    clearTimeout(state.opener.sheetTextTimer);
    const sheet = state.opener.sheet || 0; const val = t.value;
    state.opener.sheetTextTimer = setTimeout(async () => {
      const r = await inv('opener:setSheetText', { id: doc.id, sheet, text: val });
      if (r && r.ok) { doc.dirty = true; renderOpenerHeaderOnly(); }
    }, 500);
    return;
  }
}
function onOpChange(e) {
  const doc = state.opener.doc; if (!doc) return;
  const t = e.target;
  if (t.matches && t.matches('[data-op-entry]')) {
    if (t.checked) state.opener.selected.add(t.dataset.opEntry); else state.opener.selected.delete(t.dataset.opEntry);
    renderOpener();
    return;
  }
  if (t.matches && t.matches('.op-cell')) {
    const r = Number(t.dataset.r); const c = Number(t.dataset.c);
    const sheet = state.opener.sheet || 0;
    inv('opener:setCell', { id: doc.id, sheet, r, c, value: t.value }).then((res) => {
      if (res && res.ok) {
        doc.dirty = true;
        const sh = (doc.view && doc.view.sheets || [])[state.opener.sheet || 0];
        if (sh && sh.rows && sh.rows[r]) { const row = sh.rows[r]; while (row.length <= c) row.push(''); row[c] = t.value; }
        renderOpenerHeaderOnly();
      } else toast((res && res.error) || 'A cella mentése nem sikerült.', 'error');
    });
  }
}
