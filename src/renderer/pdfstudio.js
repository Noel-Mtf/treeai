'use strict';

/* TreeAI 0.6.0 – PDF Szerkesztő (jobb oldali panel).
 * A főfolyamat pdfstudio motorjának (src/main/pdfstudio.js) felülete: a felhasználó és az AI
 * ugyanazokat a műveleteket használja (pdf:apply). Minden módosítás a motorban történik, itt
 * csak a kérés összeállítása és az eredmény megjelenítése van – így a szerkesztések mentés
 * előtt visszavonhatók (Vissza / Újra), és az oldalkép mindig a motor állapotából készül.
 * Koordináták: a látható oldal bal felső sarkából, pontban (1 pont = 1/72 hüvelyk). */

const PDS_TOOLS = [
  { id: 'select', label: 'Kijelölés', hint: 'A megnyitott oldal adatai: kattints az oldalra, és itt látod a pont koordinátáit. A többi eszközzel rajzolhatsz, írhatsz, képet és aláírást helyezhetsz el.' },
  { id: 'text', label: 'Szöveg' },
  { id: 'image', label: 'Kép' },
  { id: 'rect', label: 'Téglalap' },
  { id: 'ellipse', label: 'Ellipszis' },
  { id: 'line', label: 'Vonal' },
  { id: 'freehand', label: 'Rajz' },
  { id: 'highlight', label: 'Kiemelés' },
  { id: 'note', label: 'Megjegyzés' },
  { id: 'stamp', label: 'Pecsét' },
  { id: 'signature', label: 'Aláírás' },
  { id: 'redact', label: 'Kitakarás' }
];

const PDS_TABS = [
  { id: 'search', label: 'Keresés' },
  { id: 'pages', label: 'Oldalak' },
  { id: 'form', label: 'Űrlap' },
  { id: 'ocr', label: 'OCR' },
  { id: 'doc', label: 'Dokumentum' },
  { id: 'convert', label: 'Átalakítás' },
  { id: 'hist', label: 'Előzmények' }
];

const PDS_OP_LABEL = {
  rotate: 'forgatás', delete: 'oldal törlése', reorder: 'sorrend módosítása', duplicate: 'oldal megkettőzése',
  insert_blank: 'üres oldal beszúrása', insert_image: 'oldal beszúrása képből', merge: 'egyesítés más PDF-fel',
  text: 'szöveg', image: 'kép', rect: 'téglalap', ellipse: 'ellipszis', line: 'vonal', freehand: 'rajz',
  highlight: 'kiemelés', note: 'megjegyzés', stamp: 'pecsét', signature: 'aláírás', watermark: 'vízjel',
  pagenumbers: 'oldalszámozás', headerfooter: 'fejléc/lábléc', redact: 'kitakarás', form_fill: 'űrlap kitöltése',
  form_flatten: 'űrlap véglegesítése', form_add: 'új űrlapmező', meta: 'metaadat', compress: 'tömörítés'
};

const PDS_SIG_KEY = 'treeai.pdf.signatures.v1';

const PDS = {
  view: null, sid: '', name: '', path: '', dir: '',
  pages: [], count: 0, fields: [], meta: {}, textChars: 0, scanned: false, opList: [],
  page: 1, zoom: 1, fit: true,
  tool: 'select',
  in: {
    text: '', color: '#d93025', fill: '#fff2a8', thickness: 2, font: 'sans', size: 16, opacity: 0.9, filled: true,
    noteSize: 11, stampText: 'JÓVÁHAGYVA', stampSize: 28, angle: -12,
    imgW: 180, imgH: 120, sigW: 150, sigH: 60, sigName: '', sigSel: '',
    wmText: '', wmSize: 54, wmOpacity: 0.18, wmColor: '#8c8c8c', wmPages: 'all',
    pnPos: 'bottom-center', pnFormat: '{n} / {total}', pnStart: 1, pnSize: 10,
    hfHeader: '', hfFooter: '', hfTitle: '',
    mTitle: '', mAuthor: '', mSubject: '', mKeywords: '',
    ocrLang: 'hun+eng', ocrScope: 'current',
    q: '', extractPages: '', extractRemove: false, splitGroups: '', moveTo: '',
    blankMode: 'a4', blankW: 595, blankH: 842, rotAll: false,
    newFieldName: '', newFieldKind: 'text', newFieldValue: ''
  },
  textOut: '', ocrText: '', ocrInfo: '',
  search: { q: '', hits: [], done: true },
  redact: [],
  drag: null, ovDpr: 1,
  dirty: false, ops: 0, canUndo: false, canRedo: false,
  busy: false, tab: 'search', bottomOpen: true,
  imgData: '', imgName: '', sigData: '',
  renderSeq: 0, thumbSeq: 0, resizeT: null, ro: null,
  logs: []
};

/* ------------------------------- kis segédek ------------------------------- */
function pdsEsc(v) { return esc(v === undefined || v === null ? '' : String(v)); }
function pdsNum(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function pdsClamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
function pdsStatus(text) { const el = $('#pdsStatus'); if (el) el.textContent = text || ''; }
function pdsSigs() {
  try { const a = JSON.parse(localStorage.getItem(PDS_SIG_KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => x && x.dataUrl) : []; } catch (_) { return []; }
}
function pdsSaveSigs(list) { try { localStorage.setItem(PDS_SIG_KEY, JSON.stringify(list.slice(0, 12))); } catch (_) { /* ignore */ } }

/* --------------------------------- váz ------------------------------------ */
function pdsShellHtml() {
  const tools = PDS_TOOLS.map((t) => `<button class="pds-tool${t.id === PDS.tool ? ' active' : ''}" data-pds-tool="${t.id}" title="${pdsEsc(t.title || t.label)}">${pdsEsc(t.label)}</button>`).join('');
  const tabs = PDS_TABS.map((t) => `<button class="pds-tab${t.id === PDS.tab ? ' active' : ''}" data-pds="goTab" data-tab="${t.id}">${pdsEsc(t.label)}</button>`).join('');
  return `
  <div class="pds-shell" data-has="0">
    <div class="pds-top">
      <button class="btn btn-sm btn-primary" data-pds="open" title="PDF megnyitása a gépről">${I('folderOpen', 14)}<span>Megnyitás…</span></button>
      <div class="pds-file"><span class="pds-name" id="pdsName">Nincs megnyitott PDF</span><span class="pds-dirty" id="pdsDirty" hidden>● mentetlen</span></div>
      <div class="pds-top-actions">
        <button class="btn btn-sm btn-soft" data-pds="undo" id="pdsUndoBtn" title="Az utolsó művelet visszavonása">↶ Vissza</button>
        <button class="btn btn-sm btn-soft" data-pds="redo" id="pdsRedoBtn" title="A visszavont művelet újraalkalmazása">↷ Újra</button>
        <button class="btn btn-sm btn-primary" data-pds="save" id="pdsSaveBtn" title="Mentés a megnyitott fájlba (eredeti biztonsági másolat készül)">Mentés</button>
        <button class="btn btn-sm btn-soft" data-pds="saveAs" id="pdsSaveAsBtn" title="Mentés más néven, más mappába">Mentés másként…</button>
      </div>
    </div>
    <div class="pds-tools">
      ${tools}
      <span class="pds-sep"></span>
      <div class="pds-nav">
        <button class="pds-ico" data-pds="prev" title="Előző oldal">${I('chevronLeft', 15)}</button>
        <span class="pds-pageinfo"><input class="pds-pageinput" id="pdsPageNo" type="number" min="1" value="1" title="Oldalszám – írd be és Enter"> / <span id="pdsPageCount">0</span></span>
        <button class="pds-ico" data-pds="next" title="Következő oldal">${I('chevronRight', 15)}</button>
      </div>
      <div class="pds-nav">
        <button class="pds-ico" data-pds="zoomOut" title="Kicsinyítés">−</button>
        <button class="pds-zoom" data-pds="fit" id="pdsZoomLbl" title="Igazítás az ablakhoz (kattints: alapméret)">Igazítás</button>
        <button class="pds-ico" data-pds="zoomIn" title="Nagyítás">+</button>
      </div>
      <button class="pds-ico pds-night" data-pds="night" id="pdsNightBtn" title="Éjszakai mód be/ki">${I('moon', 15)}</button>
    </div>
    <div class="pds-ctx" id="pdsCtx"></div>
    <div class="pds-body">
      <aside class="pds-thumbs" id="pdsThumbs" title="Oldalbélyegképek – kattintásra odaugrik"></aside>
      <div class="pds-stage" id="pdsStage">
        <div class="pds-empty" id="pdsEmpty">
          <b>PDF Szerkesztő</b><br>
          Nyiss meg egy PDF-et a <b>Megnyitás…</b> gombbal, vagy húzz ide egy .pdf fájlt.<br>
          Oldalak rendezése, forgatás, szöveg és kép ráírása, aláírás, pecsét, kitakarás, űrlapok, OCR, konvertálás – minden visszavonható a mentésig.
        </div>
        <div class="pds-page" id="pdsPage" hidden><img id="pdsImg" alt="" draggable="false"><canvas id="pdsOv"></canvas></div>
      </div>
    </div>
    <div class="pds-bottom" id="pdsBottom">
      <div class="pds-tabs"><div class="pds-tabrow" id="pdsTabRow">${tabs}</div><button class="pds-tabcollapse" data-pds="tabToggle" id="pdsTabToggle" title="Alsó sáv összecsukása / kinyitása">▾</button></div>
      <div class="pds-pane" id="pdsPane"></div>
    </div>
    <div class="pds-status" id="pdsStatus">Nyiss meg egy PDF-et a Megnyitás… gombbal.</div>
  </div>`;
}

function buildPdfShell(container) {
  PDS.view = container;
  container.innerHTML = pdsShellHtml();
  pdsBind(container);
  pdsSyncTheme();
  pdsRenderCtx();
  pdsRenderPane();
  pdsUpdateUi();
  if (window.ResizeObserver) {
    try {
      PDS.ro = new ResizeObserver(() => { if (!PDS.fit || !PDS.sid) return; clearTimeout(PDS.resizeT); PDS.resizeT = setTimeout(() => { pdsRenderPage(); }, 160); });
      PDS.ro.observe($('#pdsStage'));
    } catch (_) { /* ignore */ }
  }
}

function activatePdfForPanel(opts = {}) {
  if (!PDS.view) return;
  if (opts && opts.path) { pdsOpen(opts.path); return; }
  pdsSyncTheme();
  pdsUpdateUi();
  if (PDS.sid) pdsRenderPage();
}

/* ------------------------------- események -------------------------------- */
function pdsBind(container) {
  container.addEventListener('click', (e) => {
    const th = e.target.closest('[data-pds-thumb]');
    if (th) { pdsSetPage(Number(th.dataset.pdsThumb)); return; }
    const tl = e.target.closest('[data-pds-tool]');
    if (tl) { pdsSetTool(tl.dataset.pdsTool); return; }
    const btn = e.target.closest('[data-pds]');
    if (btn) {
      e.preventDefault();
      if (btn.disabled) return;
      Promise.resolve(pdsAct(btn.dataset.pds, btn)).catch((err) => toast((err && err.message) || String(err), 'error'));
    }
  });
  const onIn = (e) => {
    const el = e.target.closest && e.target.closest('[data-pds-in]');
    if (!el) return;
    const key = el.dataset.pdsIn;
    let val;
    if (el.type === 'checkbox') val = el.checked; else if (el.type === 'number') val = Number(el.value); else val = el.value;
    PDS.in[key] = val;
    if (key === 'color' || key === 'fill' || key === 'wmColor') pdsDrawOverlay();
    if (key === 'sigSel') {
      const s = pdsSigs()[Number(val)];
      if (s) { PDS.sigData = s.dataUrl; PDS.in.sigName = s.name || 'aláírás'; pdsStatus('Aláírás kiválasztva: ' + (s.name || 'aláírás')); }
    }
    if (key === 'blankMode' && PDS.view) pdsRenderPane();
  };
  container.addEventListener('input', onIn);
  container.addEventListener('change', onIn);
  container.addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'pdsPageNo' && e.key === 'Enter') { e.preventDefault(); pdsSetPage(Number(e.target.value)); }
    if (e.target && e.target.id === 'pdsQ' && e.key === 'Enter') { e.preventDefault(); pdsSearch(); }
  });
  const ov = $('#pdsOv');
  if (ov) {
    ov.addEventListener('pointerdown', pdsPointerDown);
    ov.addEventListener('pointermove', pdsPointerMove);
    ov.addEventListener('pointerup', pdsPointerUp);
    ov.addEventListener('pointercancel', () => { PDS.drag = null; pdsDrawOverlay(); });
  }
  const stage = $('#pdsStage');
  if (stage) {
    stage.addEventListener('wheel', (e) => {
      if (!e.ctrlKey || !PDS.sid) return;
      e.preventDefault();
      pdsZoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    stage.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
    stage.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      e.preventDefault();
      if (!/\.pdf$/i.test(f.name || '')) { toast('Csak PDF fájl húzható ide.', 'error'); return; }
      let p = '';
      try { p = api.getPathForFile(f) || (f && f.path) || ''; } catch (_) { p = ''; }
      if (p) pdsOpen(p); else toast('A fájl útvonala nem olvasható – használd a Megnyitás… gombot.', 'error');
    });
  }
  window.addEventListener('resize', () => { if (PDS.fit && PDS.sid) { clearTimeout(PDS.resizeT); PDS.resizeT = setTimeout(() => pdsRenderPage(), 180); } });
}

/* --------------------------- megnyitás, állapot --------------------------- */
async function pdsOpen(givenPath) {
  const r = await inv('pdf:open', givenPath ? { path: givenPath } : {});
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A PDF nem nyitható meg.', 'error'); pdsStatus('Hiba: ' + (r.error || '')); return; }
  if (r.canceled) return;
  if (PDS.sid && PDS.sid !== r.sessionId) { try { await inv('pdf:close', { id: PDS.sid }); } catch (_) { /* ignore */ } }
  PDS.sid = r.sessionId; PDS.name = r.name || 'dokumentum.pdf'; PDS.path = r.path || givenPath || '';
  PDS.page = 1; PDS.fit = true; PDS.redact = []; PDS.textOut = ''; PDS.ocrText = ''; PDS.ocrInfo = '';
  PDS.search = { q: PDS.in.q || '', hits: [], done: true };
  PDS.logs = [];
  pdsTakeState(r, true);
  pdsStatus(`${PDS.name} – ${PDS.count} oldal megnyitva.`);
  pdsRenderCtx(); pdsRenderPane(); pdsUpdateUi();
  await pdsRenderPage();
  pdsRenderThumbs();
  if (PDS.scanned) toast('Ez a PDF beszkennelt kép – a szöveg az OCR fülön olvasható ki.');
}

function pdsTakeState(r, fresh) {
  if (!r) return;
  if (Array.isArray(r.pages)) { PDS.pages = r.pages; PDS.count = r.pages.length; }
  if (typeof r.count === 'number') PDS.count = r.count;
  if (Array.isArray(r.fields)) PDS.fields = r.fields;
  if (r.meta && typeof r.meta === 'object') PDS.meta = r.meta;
  if (typeof r.textChars === 'number') PDS.textChars = r.textChars;
  if (typeof r.scanned === 'boolean') PDS.scanned = r.scanned;
  if (Array.isArray(r.opList)) PDS.opList = r.opList;
  if (typeof r.ops === 'number') PDS.ops = r.ops;
  if (typeof r.canUndo === 'boolean') PDS.canUndo = r.canUndo;
  if (typeof r.canRedo === 'boolean') PDS.canRedo = r.canRedo;
  if (typeof r.dirty === 'boolean') PDS.dirty = r.dirty;
  if (fresh || PDS.tab !== 'doc') {
    PDS.in.mTitle = (PDS.meta && PDS.meta.title) || '';
    PDS.in.mAuthor = (PDS.meta && PDS.meta.author) || '';
    PDS.in.mSubject = (PDS.meta && PDS.meta.subject) || '';
    PDS.in.mKeywords = (PDS.meta && PDS.meta.keywords) || '';
  }
  if (PDS.count && PDS.page > PDS.count) PDS.page = PDS.count;
  if (PDS.page < 1) PDS.page = 1;
}

function pdsUpdateUi() {
  if (!PDS.view) return;
  const shell = PDS.view.querySelector('.pds-shell');
  if (!shell) return;
  const has = !!PDS.sid;
  shell.dataset.has = has ? '1' : '0';
  const nameEl = $('#pdsName'); if (nameEl) nameEl.textContent = has ? PDS.name : 'Nincs megnyitott PDF';
  const dirty = $('#pdsDirty'); if (dirty) dirty.hidden = !(has && PDS.dirty);
  const dis = (id, on) => { const b = $(id); if (b) b.disabled = !!on; };
  dis('#pdsUndoBtn', !has || !PDS.canUndo);
  dis('#pdsRedoBtn', !has || !PDS.canRedo);
  dis('#pdsSaveBtn', !has);
  dis('#pdsSaveAsBtn', !has);
  const pc = $('#pdsPageCount'); if (pc) pc.textContent = String(PDS.count || 0);
  const pn = $('#pdsPageNo'); if (pn) { pn.value = String(PDS.page || 1); pn.max = String(PDS.count || 1); }
  const empty = $('#pdsEmpty'); if (empty) empty.hidden = has;
  const pageEl = $('#pdsPage'); if (pageEl) pageEl.hidden = !has;
  $$('.pds-tool', PDS.view).forEach((b) => b.classList.toggle('active', b.dataset.pdsTool === PDS.tool));
  $$('.pds-tab', PDS.view).forEach((b) => b.classList.toggle('active', b.dataset.tab === PDS.tab));
  $$('.pds-thumb', PDS.view).forEach((b) => b.classList.toggle('active', Number(b.dataset.pdsThumb) === PDS.page));
  const bot = $('#pdsBottom'); if (bot) bot.classList.toggle('closed', !PDS.bottomOpen);
  const tt = $('#pdsTabToggle'); if (tt) tt.textContent = PDS.bottomOpen ? '▾' : '▴';
  const ov = $('#pdsOv'); if (ov) ov.style.cursor = PDS.tool === 'select' ? 'default' : 'crosshair';
  pdsUpdateZoomLabel();
}

function pdsUpdateZoomLabel() {
  const el = $('#pdsZoomLbl'); if (!el) return;
  if (!PDS.sid) { el.textContent = 'Igazítás'; return; }
  const z = pdsZoom();
  el.textContent = PDS.fit ? `Igazítás (${Math.round(z * 100)}%)` : `${Math.round(z * 100)}%`;
}

/* ------------------------- nagyítás, oldalváltás ------------------------- */
function pdsZoom() {
  if (!PDS.sid) return 1;
  if (!PDS.fit) return PDS.zoom;
  const stage = $('#pdsStage'); const pg = PDS.pages[PDS.page - 1] || PDS.pages[0];
  if (!stage || !pg) return 1;
  const availW = Math.max(120, stage.clientWidth - 28);
  const availH = Math.max(120, stage.clientHeight - 28);
  return pdsClamp(Math.min(availW / pg.w, availH / pg.h), 0.12, 3);
}
async function pdsZoomBy(f) {
  if (!PDS.sid) return;
  const cur = pdsZoom();
  PDS.fit = false; PDS.zoom = pdsClamp(cur * f, 0.2, 4);
  await pdsRenderPage();
}
async function pdsZoomFit() {
  if (!PDS.sid) return;
  if (PDS.fit) { PDS.fit = false; PDS.zoom = 1; } else { PDS.fit = true; }
  await pdsRenderPage();
}
async function pdsSetPage(n) {
  if (!PDS.sid) return;
  const p = Math.round(pdsNum(n, PDS.page));
  const np = pdsClamp(p, 1, Math.max(1, PDS.count));
  PDS.page = np;
  PDS.drag = null;
  pdsUpdateUi();
  await pdsRenderPage();
}

async function pdsRenderPage() {
  if (!PDS.sid || !PDS.pages.length) return;
  const pg = PDS.pages[PDS.page - 1] || PDS.pages[0];
  const pageEl = $('#pdsPage'); const img = $('#pdsImg'); const ov = $('#pdsOv');
  if (!pageEl || !img || !ov) return;
  const zoom = pdsZoom();
  const w = Math.max(40, Math.round(pg.w * zoom)); const h = Math.max(40, Math.round(pg.h * zoom));
  pageEl.hidden = false;
  pageEl.style.width = w + 'px'; pageEl.style.height = h + 'px';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const scale = pdsClamp(Math.round(zoom * dpr * 100) / 100, 0.3, 3.2);
  const seq = ++PDS.renderSeq;
  const r = await inv('pdf:render', { id: PDS.sid, page: PDS.page, scale });
  if (seq !== PDS.renderSeq) return;
  if (!r || r.ok === false) { toast((r && r.error) || 'Az oldal nem jeleníthető meg.', 'error'); return; }
  img.src = r.dataUrl;
  ov.width = Math.round(w * dpr); ov.height = Math.round(h * dpr);
  ov.style.width = w + 'px'; ov.style.height = h + 'px';
  PDS.ovDpr = dpr;
  pdsDrawOverlay();
  pdsUpdateZoomLabel();
  pdsStatus(`${PDS.page} / ${PDS.count}. oldal` + (PDS.dirty ? ' · mentetlen változások' : ' · nincs mentetlen változás'));
}

async function pdsRenderThumbs() {
  const box = $('#pdsThumbs'); if (!box) return;
  const seq = ++PDS.thumbSeq;
  const all = PDS.pages.slice(0, 60);
  if (!all.length) { box.innerHTML = ''; return; }
  box.innerHTML = all.map((p) => `<button class="pds-thumb${p.n === PDS.page ? ' active' : ''}" data-pds-thumb="${p.n}" title="${p.n}. oldal (${Math.round(p.w)}×${Math.round(p.h)} pont${p.rot ? ', ' + p.rot + '°' : ''})"><span class="pds-thumb-img" data-thumb="${p.n}"></span><span class="pds-thumb-n">${p.n}</span></button>`).join('')
    + (PDS.pages.length > 60 ? `<div class="pds-hint">… és még ${PDS.pages.length - 60} oldal</div>` : '');
  const order = [PDS.page, ...all.map((p) => p.n).filter((n) => n !== PDS.page)];
  for (const n of order) {
    if (seq !== PDS.thumbSeq || !PDS.sid) return;
    const slot = box.querySelector(`[data-thumb="${n}"]`); if (!slot) continue;
    const r = await inv('pdf:render', { id: PDS.sid, page: n, scale: 0.24 });
    if (seq !== PDS.thumbSeq) return;
    if (r && r.ok !== false && r.dataUrl) { const im = document.createElement('img'); im.src = r.dataUrl; im.alt = ''; slot.appendChild(im); }
  }
}

/* ------------------------------- overlay --------------------------------- */
function pdsDrawOverlay() {
  const ov = $('#pdsOv'); if (!ov) return;
  const ctx = ov.getContext && ov.getContext('2d'); if (!ctx) return;
  const dpr = PDS.ovDpr || 1;
  const w = ov.width / dpr, h = ov.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const pg = PDS.pages[PDS.page - 1]; if (!pg) return;
  const sx = w / pg.w, sy = h / pg.h;
  for (const r of PDS.redact) {
    if (r.page !== PDS.page) continue;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);
    ctx.strokeStyle = '#d93025'; ctx.lineWidth = 1.4; ctx.setLineDash([5, 3]);
    ctx.strokeRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy); ctx.setLineDash([]);
  }
  const d = PDS.drag;
  if (d && d.page === PDS.page) {
    const col = PDS.in.color || '#d93025';
    const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1), rw = Math.abs(d.x1 - d.x0), rh = Math.abs(d.y1 - d.y0);
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, pdsNum(PDS.in.thickness, 2) * Math.min(1, sx + 0.3)); ctx.setLineDash([5, 3]);
    if (d.tool === 'rect' || d.tool === 'note' || d.tool === 'redact') {
      ctx.fillStyle = d.tool === 'redact' ? 'rgba(0,0,0,0.6)' : (d.tool === 'note' ? 'rgba(255,245,194,0.75)' : col + '33');
      ctx.fillRect(x * sx, y * sy, rw * sx, rh * sy);
      ctx.strokeRect(x * sx, y * sy, rw * sx, rh * sy);
    } else if (d.tool === 'ellipse') {
      ctx.fillStyle = col + '33'; ctx.beginPath();
      ctx.ellipse((x + rw / 2) * sx, (y + rh / 2) * sy, Math.max(1, (rw / 2) * sx), Math.max(1, (rh / 2) * sy), 0, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    } else if (d.tool === 'highlight') {
      ctx.fillStyle = 'rgba(255,236,102,0.5)'; ctx.fillRect(x * sx, y * sy, rw * sx, rh * sy); ctx.strokeRect(x * sx, y * sy, rw * sx, rh * sy);
    } else if (d.tool === 'line') {
      ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(d.x0 * sx, d.y0 * sy); ctx.lineTo(d.x1 * sx, d.y1 * sy); ctx.stroke();
    } else if (d.tool === 'freehand') {
      ctx.setLineDash([]); ctx.beginPath();
      (d.pts || []).forEach((p, i) => { if (i === 0) ctx.moveTo(p[0] * sx, p[1] * sy); else ctx.lineTo(p[0] * sx, p[1] * sy); });
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

function pdsPagePoint(e) {
  const pageEl = $('#pdsPage'); const pg = PDS.pages[PDS.page - 1];
  if (!pageEl || !pg) return { u: 0, v: 0 };
  const rc = pageEl.getBoundingClientRect();
  const u = ((e.clientX - rc.left) / Math.max(1, rc.width)) * pg.w;
  const v = ((e.clientY - rc.top) / Math.max(1, rc.height)) * pg.h;
  return { u: Math.round(u * 10) / 10, v: Math.round(v * 10) / 10 };
}

const PDS_DRAG_TOOLS = ['rect', 'ellipse', 'highlight', 'note', 'line', 'freehand', 'redact'];

function pdsPointerDown(e) {
  if (!PDS.sid || PDS.busy || (e.button !== undefined && e.button !== 0)) return;
  const pg = PDS.pages[PDS.page - 1]; if (!pg) return;
  const p = pdsPagePoint(e);
  const tool = PDS.tool;
  if (tool === 'select') { pdsStatus(`Kijelölés – ${PDS.page}. oldal, pont: (${Math.round(p.u)}, ${Math.round(p.v)}) · oldalméret ${Math.round(pg.w)}×${Math.round(pg.h)} pont`); return; }
  if (tool === 'text') { e.preventDefault(); pdsPlaceText(p); return; }
  if (tool === 'stamp') { e.preventDefault(); pdsPlaceStamp(p); return; }
  if (tool === 'image') { e.preventDefault(); pdsPlaceImage(p); return; }
  if (tool === 'signature') { e.preventDefault(); pdsPlaceSignature(p); return; }
  if (!PDS_DRAG_TOOLS.includes(tool)) return;
  e.preventDefault();
  PDS.drag = { page: PDS.page, tool, x0: p.u, y0: p.v, x1: p.u, y1: p.v, pts: [[p.u, p.v]] };
  try { e.target.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  pdsDrawOverlay();
}
function pdsPointerMove(e) {
  const d = PDS.drag; if (!d) return;
  const p = pdsPagePoint(e);
  d.x1 = p.u; d.y1 = p.v;
  if (d.tool === 'freehand') {
    const last = d.pts[d.pts.length - 1];
    if (Math.hypot(p.u - last[0], p.v - last[1]) >= 1.2) d.pts.push([p.u, p.v]);
  }
  pdsDrawOverlay();
}
async function pdsPointerUp(e) {
  const d = PDS.drag; if (!d) return;
  PDS.drag = null;
  try { e.target.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1), w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
  const col = PDS.in.color || '#d93025';
  const th = pdsClamp(pdsNum(PDS.in.thickness, 2), 0.5, 30);
  if (d.tool === 'redact') {
    if (w < 3 || h < 3) { pdsDrawOverlay(); return; }
    PDS.redact.push({ page: d.page, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
    pdsRenderCtx(); pdsDrawOverlay();
    pdsStatus(`Kitakarandó terület: ${PDS.redact.length} db – a „Kitakarás alkalmazása” gombbal történik meg (a szöveg ténylegesen eltűnik).`);
    return;
  }
  if (d.tool === 'line') {
    if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < 2) { pdsDrawOverlay(); return; }
    await pdsApply({ type: 'line', page: d.page, x1: d.x0, y1: d.y0, x2: d.x1, y2: d.y1, color: col, thickness: th });
    return;
  }
  if (d.tool === 'freehand') {
    if ((d.pts || []).length < 2) { pdsDrawOverlay(); return; }
    await pdsApply({ type: 'freehand', page: d.page, points: d.pts, color: col, thickness: th });
    return;
  }
  if (w < 3 || h < 3) { pdsDrawOverlay(); pdsStatus('Húzz egy nagyobb területet az oldalra (kattints és húzz).'); return; }
  const rx = Math.round(x), ry = Math.round(y), rw = Math.round(w), rh = Math.round(h);
  if (d.tool === 'rect') return pdsApply({ type: 'rect', page: d.page, x: rx, y: ry, w: rw, h: rh, color: col, fill: !!PDS.in.filled, thickness: th, opacity: pdsClamp(pdsNum(PDS.in.opacity, 0.9), 0.05, 1) });
  if (d.tool === 'ellipse') return pdsApply({ type: 'ellipse', page: d.page, x: rx, y: ry, w: rw, h: rh, color: col, fill: !!PDS.in.filled, thickness: th, opacity: pdsClamp(pdsNum(PDS.in.opacity, 0.9), 0.05, 1) });
  if (d.tool === 'highlight') return pdsApply({ type: 'highlight', page: d.page, x: rx, y: ry, w: rw, h: rh, color: PDS.in.fill || '#ffec66', opacity: 0.4 });
  if (d.tool === 'note') {
    const text = String(PDS.in.text || '').trim() || 'Megjegyzés';
    return pdsApply({ type: 'note', page: d.page, x: rx, y: ry, w: rw, h: rh, text, color: col, fill: PDS.in.fill || '#fff5c2', font: PDS.in.font || 'sans', size: pdsClamp(pdsNum(PDS.in.noteSize, 11), 6, 48) });
  }
}

/* ----------------------- kattintásos eszközök ---------------------------- */
async function pdsPlaceText(p) {
  const text = String(PDS.in.text || '').trim();
  if (!text) { toast('Írd be a szöveget a felső sáv „Szöveg” mezőjébe, utána kattints az oldalra.', 'error'); const el = $('#pdsText'); if (el) el.focus(); return; }
  await pdsApply({ type: 'text', page: PDS.page, x: p.u, y: p.v, text, size: pdsClamp(pdsNum(PDS.in.size, 16), 4, 200), font: PDS.in.font || 'sans', color: PDS.in.color || '#1a1a1a', opacity: pdsClamp(pdsNum(PDS.in.opacity, 0.95), 0.05, 1) });
}
async function pdsPlaceStamp(p) {
  const text = String(PDS.in.stampText || '').trim() || 'JÓVÁHAGYVA';
  await pdsApply({ type: 'stamp', page: PDS.page, x: p.u, y: p.v, text, size: pdsClamp(pdsNum(PDS.in.stampSize, 28), 8, 120), color: PDS.in.color || '#c62828', angle: pdsNum(PDS.in.angle, -12) });
}
async function pdsPlaceImage(p) {
  if (!PDS.imgData) { toast('Előbb válassz képet a felső sáv „Kép kiválasztása…” gombjával.', 'error'); return; }
  const w = pdsClamp(pdsNum(PDS.in.imgW, 180), 4, 3000), h = pdsClamp(pdsNum(PDS.in.imgH, 120), 4, 3000);
  await pdsApply({ type: 'image', page: PDS.page, x: p.u, y: p.v, w, h, image: PDS.imgData });
}
async function pdsPlaceSignature(p) {
  if (!PDS.sigData) { toast('Előbb válassz vagy készíts aláírásképet az „Új aláírás kép…” gombbal.', 'error'); return; }
  const w = pdsClamp(pdsNum(PDS.in.sigW, 150), 4, 3000), h = pdsClamp(pdsNum(PDS.in.sigH, 60), 4, 3000);
  await pdsApply({ type: 'signature', page: PDS.page, x: p.u, y: p.v, w, h, image: PDS.sigData });
}

/* --------------------------- műveletek futtatása ------------------------- */
async function pdsApply(op) {
  if (!PDS.sid) { toast('Előbb nyiss meg egy PDF-et.', 'error'); return null; }
  if (PDS.busy) return null;
  PDS.busy = true;
  pdsStatus('Feldolgozás…');
  try {
    const r = await inv('pdf:apply', { id: PDS.sid, op });
    if (!r || r.ok === false) {
      toast((r && r.error) || 'A művelet nem sikerült.', 'error');
      pdsStatus('Hiba: ' + ((r && r.error) || ''));
      pdsDrawOverlay();
      return null;
    }
    pdsTakeState(r);
    PDS.logs.unshift({ t: Date.now(), log: r.log || PDS_OP_LABEL[op.type] || op.type });
    toast(r.log || 'Kész.');
    pdsUpdateUi();
    pdsRenderCtx();
    if (PDS.tab === 'form' || PDS.tab === 'hist' || PDS.tab === 'doc') pdsRenderPane();
    await pdsRenderPage();
    pdsRenderThumbs();
    return r;
  } finally {
    PDS.busy = false;
  }
}

async function pdsUndoRedo(kind) {
  if (!PDS.sid || PDS.busy) return;
  PDS.busy = true;
  try {
    const r = await inv(kind === 'undo' ? 'pdf:undo' : 'pdf:redo', { id: PDS.sid });
    if (!r || r.ok === false) { toast((r && r.error) || 'Nem sikerült.', 'error'); return; }
    pdsTakeState(r);
    if (r.noop) toast(kind === 'undo' ? 'Nincs mit visszavonni.' : 'Nincs mit újraalkalmazni.');
    else toast(kind === 'undo' ? 'Visszavonva.' : 'Újra alkalmazva.');
    pdsUpdateUi(); pdsRenderCtx();
    if (PDS.tab === 'form' || PDS.tab === 'hist' || PDS.tab === 'doc') pdsRenderPane();
    await pdsRenderPage(); pdsRenderThumbs();
  } finally { PDS.busy = false; }
}

async function pdsSave(saveAs) {
  if (!PDS.sid) return;
  const r = await inv('pdf:save', saveAs ? { id: PDS.sid, saveAs: true } : { id: PDS.sid });
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A mentés nem sikerült.', 'error'); return; }
  if (r.canceled) return;
  if (r.path) { PDS.dirty = false; PDS.path = r.path; }
  if (r.name) PDS.name = r.name;
  toast(`Mentve: ${r.path}` + (r.bytes ? ` (${Math.round(r.bytes / 1024)} kB)` : ''));
  pdsStatus('Mentve: ' + r.path);
  pdsUpdateUi();
}

async function pdsReset() {
  if (!PDS.sid) return;
  const r = await inv('pdf:reset', { id: PDS.sid });
  if (!r || r.ok === false) { toast((r && r.error) || 'Nem sikerült.', 'error'); return; }
  pdsTakeState(r); PDS.redact = []; PDS.logs = [];
  toast('Minden módosítás elvetve – az eredeti állapot áll vissza.');
  pdsUpdateUi(); pdsRenderCtx(); pdsRenderPane();
  await pdsRenderPage(); pdsRenderThumbs();
}

/* ---------------------------------- eszközök ------------------------------ */
function pdsSetTool(id) {
  if (!PDS_TOOLS.some((t) => t.id === id)) return;
  PDS.tool = id;
  PDS.drag = null;
  $$('.pds-tool', PDS.view).forEach((b) => b.classList.toggle('active', b.dataset.pdsTool === id));
  const ov = $('#pdsOv'); if (ov) ov.style.cursor = id === 'select' ? 'default' : 'crosshair';
  pdsRenderCtx();
  pdsDrawOverlay();
  const t = PDS_TOOLS.find((x) => x.id === id);
  if (t) pdsStatus(pdsToolHint(t));
}
function pdsToolHint(t) {
  if (t.hint) return t.hint;
  const h = {
    text: 'Szöveg: írd be a felső sávba, majd kattints az oldalra – oda kerül. A betűtípus (sans/serif/mono), méret és szín állítható; az ékezetek hibátlanok.',
    image: 'Kép: válassz képet a „Kép kiválasztása…” gombbal, állítsd be a méretet, majd kattints az oldalra.',
    rect: 'Téglalap: kattints és húzz az oldalon. A „Kitöltés” be/ki, a szín és a vastagság állítható.',
    ellipse: 'Ellipszis: kattints és húzz az oldalon.',
    line: 'Vonal: kattints és húzz a kezdőponttól a végpontig.',
    freehand: 'Rajz: tartsd lenyomva az egérgombot és rajzolj – a vonal követi az egeret.',
    highlight: 'Kiemelés: húzz egy téglalapot a kiemelendő részre (átlátszó színes sáv).',
    note: 'Megjegyzés: húzz egy téglalapot, és a felső sáv „Szöveg” mezőjének tartalma kerül a cetlire.',
    stamp: 'Pecsét: kattints az oldalra – a felső sáv szövege kerül oda dőlt, keretes pecsétként.',
    signature: 'Aláírás: válassz mentett aláírást vagy készíts újat (kép), majd kattints az oldalra.',
    redact: 'Kitakarás: húzz fekete téglalapokat a kitakarandó részekre, majd a felső sáv „Kitakarás alkalmazása” gombjával véglegesítsd – a szöveg ténylegesen törlődik.'
  };
  return h[t.id] || t.label;
}

/* ------------------------------ eszköz sáv -------------------------------- */
function pdsCtxHtml() {
  const v = (k) => PDS.in[k];
  const color = (k, label) => `<label class="pds-opt"><span>${label}</span><input type="color" data-pds-in="${k}" value="${pdsEsc(v(k) || '#000000')}"></label>`;
  const num = (k, label, min, max, step) => `<label class="pds-opt"><span>${label}</span><input class="input pds-num" type="number" data-pds-in="${k}" value="${pdsEsc(v(k))}" min="${min}" max="${max}" step="${step || 1}"></label>`;
  const sel = (k, label, opts) => `<label class="pds-opt"><span>${label}</span><select class="input pds-sel" data-pds-in="${k}">${opts.map(([val, txt]) => `<option value="${pdsEsc(val)}"${String(v(k)) === String(val) ? ' selected' : ''}>${pdsEsc(txt)}</option>`).join('')}</select></label>`;
  const fontSel = () => sel('font', 'Betűtípus', [['sans', 'Sans (DejaVu)'], ['serif', 'Serif (DejaVu)'], ['mono', 'Mono (DejaVu)']]);
  const t = PDS.tool;
  const noDoc = !PDS.sid ? '<span class="pds-hint">Nyiss meg egy PDF-et.</span>' : '';
  if (!PDS.sid) return `<span class="pds-hint">Az eszközök a PDF megnyitása után használhatók.</span>`;
  if (t === 'select') {
    const t0 = PDS_TOOLS.find((x) => x.id === 'select');
    return `<span class="pds-hint">${pdsEsc(t0.hint)}</span>`;
  }
  if (t === 'text') {
    return `<input class="input pds-grow" id="pdsText" data-pds-in="text" placeholder="A beszúrandó szöveg – utána kattints az oldalra" value="${pdsEsc(v('text'))}">${fontSel()}${num('size', 'Méret', 4, 200)}${color('color', 'Szín')}${num('opacity', 'Átlátszó', 0.05, 1, 0.05)}`;
  }
  if (t === 'image') {
    return `<button class="btn btn-sm btn-soft" data-pds="pickImage">Kép kiválasztása…</button><span class="pds-hint">${PDS.imgData ? pdsEsc(PDS.imgName || 'kép kiválasztva') : 'nincs kép'}</span>${num('imgW', 'Szélesség', 4, 3000)}${num('imgH', 'Magasság', 4, 3000)}<span class="pds-hint">Kattints az oldalra, oda kerül a kép bal felső sarka.</span>`;
  }
  if (t === 'rect' || t === 'ellipse') {
    return `${color('color', 'Szín')}${num('thickness', 'Vastagság', 0.5, 30, 0.5)}<label class="pds-opt"><input type="checkbox" data-pds-in="filled"${PDS.in.filled ? ' checked' : ''}><span>Kitöltés</span></label>${num('opacity', 'Átlátszó', 0.05, 1, 0.05)}<span class="pds-hint">Húzz az oldalon.</span>`;
  }
  if (t === 'line' || t === 'freehand') {
    return `${color('color', 'Szín')}${num('thickness', 'Vastagság', 0.5, 30, 0.5)}<span class="pds-hint">${t === 'line' ? 'Húzz a kezdőponttól a végpontig.' : 'Tartsd lenyomva és rajzolj.'}</span>`;
  }
  if (t === 'highlight') {
    return `${color('fill', 'Szín')}<span class="pds-hint">Húzz egy téglalapot a kiemelendő szövegre.</span>`;
  }
  if (t === 'note') {
    return `<input class="input pds-grow" id="pdsText" data-pds-in="text" placeholder="A megjegyzés szövege (a cetlire kerül)" value="${pdsEsc(v('text'))}">${fontSel()}${num('noteSize', 'Méret', 6, 48)}${color('color', 'Keret')}${color('fill', 'Cetli színe')}<span class="pds-hint">Húzz egy téglalapot az oldalon.</span>`;
  }
  if (t === 'stamp') {
    return `<input class="input pds-grow" data-pds-in="stampText" placeholder="Pecsét szövege" value="${pdsEsc(v('stampText'))}">${num('stampSize', 'Méret', 8, 120)}${num('angle', 'Dőlésszög', -45, 45)}${color('color', 'Szín')}<span class="pds-hint">Kattints az oldalra.</span>`;
  }
  if (t === 'signature') {
    const sigs = pdsSigs();
    const sigOpts = sigs.length ? sigs.map((s, i) => `<option value="${i}"${String(v('sigSel')) === String(i) ? ' selected' : ''}>${pdsEsc(s.name || 'aláírás ' + (i + 1))}</option>`).join('') : '<option value="">– nincs mentett aláírás –</option>';
    return `<label class="pds-opt"><span>Mentett</span><select class="input pds-sel" data-pds-in="sigSel">${sigOpts}</select></label><button class="btn btn-sm btn-soft" data-pds="pickSig">Új aláírás kép…</button><button class="btn btn-sm btn-soft" data-pds="saveSig"${PDS.sigData ? '' : ' disabled'}>Mentés a listába</button>${num('sigW', 'Szélesség', 4, 3000)}${num('sigH', 'Magasság', 4, 3000)}<span class="pds-hint">${PDS.sigData ? pdsEsc(PDS.in.sigName || 'aláírás kész') + ' – kattints az oldalra' : 'válassz vagy készíts aláírásképet'}</span>`;
  }
  if (t === 'redact') {
    const mine = PDS.redact.filter((r) => r.page === PDS.page).length;
    const all = PDS.redact.length;
    return `<button class="btn btn-sm btn-primary" data-pds="redactApply"${all ? '' : ' disabled'}>Kitakarás alkalmazása (${all})</button><button class="btn btn-sm btn-soft" data-pds="redactClear"${all ? '' : ' disabled'}>Jelölők törlése</button><span class="pds-hint">${all ? `${all} terület (ebből ${mine} ezen az oldalon).` : 'Húzz fekete téglalapokat a kitakarandó részekre.'} Alkalmazás után az oldal képeként újul meg, a takart szöveg ténylegesen eltűnik.</span>`;
  }
  return noDoc;
}

function pdsRenderCtx() {
  const el = $('#pdsCtx'); if (!el) return;
  el.innerHTML = pdsCtxHtml();
}

/* ------------------------------ alsó fülek -------------------------------- */
function pdsSetTab(tab) {
  if (!PDS_TABS.some((t) => t.id === tab)) return;
  PDS.tab = tab;
  PDS.bottomOpen = true;
  pdsUpdateUi();
  pdsRenderPane();
}
function pdsToggleBottom() {
  PDS.bottomOpen = !PDS.bottomOpen;
  pdsUpdateUi();
}

function pdsRenderPane() {
  const el = $('#pdsPane'); if (!el) return;
  const fn = { search: pdsPaneSearch, pages: pdsPanePages, form: pdsPaneForm, ocr: pdsPaneOcr, doc: pdsPaneDoc, convert: pdsPaneConvert, hist: pdsPaneHist }[PDS.tab] || pdsPaneSearch;
  el.innerHTML = fn();
}

function pdsPaneSearch() {
  const t = PDS.textOut || '';
  return `
  <div class="pds-row">
    <input class="input pds-grow" id="pdsQ" data-pds-in="q" placeholder="Keresett szó vagy kifejezés a PDF szövegében…" value="${pdsEsc(PDS.in.q)}">
    <button class="btn btn-sm btn-primary" data-pds="search">Keresés</button>
  </div>
  <div class="pds-hits" id="pdsHits">${pdsHitsHtml()}</div>
  <div class="pds-row">
    <button class="btn btn-sm btn-soft" data-pds="getText">Teljes szöveg kiolvasása</button>
    <button class="btn btn-sm btn-soft" data-pds="copyText">Szöveg másolása</button>
    <span class="pds-hint">${PDS.textChars ? `Szöveges réteg: ${PDS.textChars} karakter.` : ''}${PDS.scanned ? ' Ez a PDF beszkennelt kép – az OCR fülön olvasható ki a szövege.' : ''}</span>
  </div>
  <textarea class="input pds-textarea" id="pdsTextOut" readonly placeholder="A kiolvasott szöveg itt jelenik meg; kijelölheted és másolhatod (Ctrl+C).">${pdsEsc(t)}</textarea>`;
}
function pdsHitsHtml() {
  const s = PDS.search;
  if (!s.q) return '<div class="pds-hint">Írj be egy szót vagy kifejezést, és kattints a Keresés gombra. A találatra kattintva az az oldal jelenik meg.</div>';
  if (!s.done) return '<div class="pds-hint">Keresés…</div>';
  if (!s.hits.length) return `<div class="pds-hint">Nincs találat: „${pdsEsc(s.q)}”.${PDS.scanned ? ' A PDF beszkennelt kép, előbb futtass OCR-t.' : ''}</div>`;
  return s.hits.slice(0, 150).map((h, i) => `<button class="pds-hit" data-pds="gotoHit" data-i="${i}"><b>${h.page}. oldal</b><span>…${pdsEsc(h.context)}…</span></button>`).join('');
}

function pdsPanePages() {
  const cur = PDS.pages[PDS.page - 1] || { w: 595, h: 842 };
  const rotAll = !!PDS.in.rotAll;
  return `
  <div class="pds-row">
    <span class="pds-sub">Forgatás</span>
    <button class="btn btn-sm btn-soft" data-pds="rotL" title="90° balra">⟲ 90°</button>
    <button class="btn btn-sm btn-soft" data-pds="rotR" title="90° jobbra">⟳ 90°</button>
    <label class="pds-opt"><input type="checkbox" data-pds-in="rotAll"${rotAll ? ' checked' : ''}><span>minden oldal</span></label>
    <span class="pds-hint">${rotAll ? 'Minden oldal fordul.' : `Csak a(z) ${PDS.page}. oldal fordul.`}</span>
  </div>
  <div class="pds-row">
    <span class="pds-sub">Oldal</span>
    <button class="btn btn-sm btn-soft" data-pds="dup" title="Az aktuális oldal megkettőzése közvetlenül utána">Megkettőzés</button>
    <button class="btn btn-sm btn-soft" data-pds="del" title="Az aktuális oldal törlése (visszavonható)">Törlés</button>
    <button class="btn btn-sm btn-soft" data-pds="up" title="Az aktuális oldal feljebb">${I('arrowUp', 13)} Feljebb</button>
    <button class="btn btn-sm btn-soft" data-pds="down" title="Az aktuális oldal lejjebb"><span style="display:inline-flex;transform:rotate(180deg)">${I('arrowUp', 13)}</span> Lejjebb</button>
    <label class="pds-opt"><span>Áthelyezés ide:</span><input class="input pds-num" type="number" data-pds-in="moveTo" value="${pdsEsc(PDS.in.moveTo)}" min="1" max="${PDS.count || 1}"></label>
    <button class="btn btn-sm btn-soft" data-pds="move">Áthelyezés</button>
  </div>
  <div class="pds-row">
    <span class="pds-sub">Beszúrás</span>
    <select class="input pds-sel" data-pds-in="blankMode">
      <option value="a4"${PDS.in.blankMode === 'a4' ? ' selected' : ''}>A4 álló (595×842)</option>
      <option value="a4l"${PDS.in.blankMode === 'a4l' ? ' selected' : ''}>A4 fekvő (842×595)</option>
      <option value="current"${PDS.in.blankMode === 'current' ? ' selected' : ''}>Aktuális oldal mérete (${Math.round(cur.w)}×${Math.round(cur.h)})</option>
      <option value="custom"${PDS.in.blankMode === 'custom' ? ' selected' : ''}>Egyéni méret</option>
    </select>
    ${PDS.in.blankMode === 'custom' ? `<label class="pds-opt"><span>Szélesség</span><input class="input pds-num" type="number" data-pds-in="blankW" value="${pdsEsc(PDS.in.blankW)}" min="40" max="5000"></label><label class="pds-opt"><span>Magasság</span><input class="input pds-num" type="number" data-pds-in="blankH" value="${pdsEsc(PDS.in.blankH)}" min="40" max="5000"></label>` : ''}
    <button class="btn btn-sm btn-soft" data-pds="blank">Üres oldal beszúrása</button>
    <button class="btn btn-sm btn-soft" data-pds="imgPage" title="Kiválasztott képből új oldal készül, a kép méretében">Oldal képből…</button>
  </div>
  <div class="pds-row">
    <span class="pds-sub">Kinyerés</span>
    <input class="input pds-grow" data-pds-in="extractPages" placeholder="Oldalak, pl. 1-3,5 (üres = aktuális oldal)" value="${pdsEsc(PDS.in.extractPages)}">
    <label class="pds-opt"><input type="checkbox" data-pds-in="extractRemove"${PDS.in.extractRemove ? ' checked' : ''}><span>kivétel a forrásból</span></label>
    <button class="btn btn-sm btn-soft" data-pds="extract">Kinyerés…</button>
  </div>
  <div class="pds-row">
    <span class="pds-sub">Egyesítés</span>
    <button class="btn btn-sm btn-soft" data-pds="merge" title="Más PDF fájlok oldalai az aktuális dokumentum végére kerülnek">Egyesítés más PDF-ekkel…</button>
    <span class="pds-hint">A kiválasztott PDF-ek a jelenlegi dokumentum végére kerülnek (visszavonható).</span>
  </div>
  <div class="pds-row">
    <span class="pds-sub">Szétvágás</span>
    <input class="input pds-grow" data-pds-in="splitGroups" placeholder="Csoportok ;-vel, pl. 1-2;3-5 (üres = oldalanként)" value="${pdsEsc(PDS.in.splitGroups)}">
    <button class="btn btn-sm btn-soft" data-pds="split">Szétvágás mappába…</button>
  </div>
  <div class="pds-row">
    <button class="btn btn-sm btn-soft" data-pds="reset" title="Minden módosítás elvetése, az eredeti fájl tartalma áll vissza">Minden módosítás elvetése</button>
    <span class="pds-hint">Az eredeti fájl a lemezen nem változik, amíg nem mentesz.</span>
  </div>`;
}

function pdsPaneForm() {
  const fs = PDS.fields || [];
  const list = fs.length ? fs.map((f) => {
    const n = pdsEsc(f.name);
    if (f.type === 'checkbox') return `<div class="pds-fieldrow"><label title="${n}">${n}</label><input type="checkbox" data-pds-field="${n}"${f.value ? ' checked' : ''}></div>`;
    if (f.type === 'radio' || f.type === 'dropdown' || f.type === 'list') {
      const opts = (f.options || []).map((o) => `<option value="${pdsEsc(o)}"${String(o) === String(f.value) ? ' selected' : ''}>${pdsEsc(o)}</option>`).join('');
      return `<div class="pds-fieldrow"><label title="${n}">${n}</label><select class="input pds-grow" data-pds-field="${n}">${opts}</select></div>`;
    }
    return `<div class="pds-fieldrow"><label title="${n}">${n}</label><input class="input pds-grow" data-pds-field="${n}" value="${pdsEsc(f.value || '')}"></div>`;
  }).join('') : '<div class="pds-hint">Ebben a PDF-ben nincsenek kitölthető űrlapmezők. Lent újat is létrehozhatsz – azok a PDF-et megnyitó programokban (böngésző, Acrobat) is kitölthető űrlapmezők lesznek.</div>';
  return `
  <div class="pds-formlist">${list}</div>
  <div class="pds-row">
    <button class="btn btn-sm btn-primary" data-pds="formFill"${fs.length ? '' : ' disabled'}>Mezők kitöltése</button>
    <button class="btn btn-sm btn-soft" data-pds="formFlatten"${fs.length ? '' : ' disabled'} title="Az értékek a lapra égnek, a mezők többé nem szerkeszthetők">Véglegesítés (rögzítés)</button>
    <button class="btn btn-sm btn-soft" data-pds="formCopy"${fs.length ? '' : ' disabled'}>Mezők listájának másolása</button>
    <span class="pds-hint">${fs.length} mező</span>
  </div>
  <div class="pds-sub">Új űrlapmező létrehozása (az aktuális oldal közepére)</div>
  <div class="pds-row">
    <input class="input" data-pds-in="newFieldName" placeholder="Mező neve (pl. nev)" value="${pdsEsc(PDS.in.newFieldName)}">
    <select class="input pds-sel" data-pds-in="newFieldKind"><option value="text"${PDS.in.newFieldKind === 'text' ? ' selected' : ''}>Szövegmező</option><option value="checkbox"${PDS.in.newFieldKind === 'checkbox' ? ' selected' : ''}>Jelölőnégyzet</option></select>
    <input class="input" data-pds-in="newFieldValue" placeholder="Előre kitöltött érték (opcionális)" value="${pdsEsc(PDS.in.newFieldValue)}">
    <button class="btn btn-sm btn-soft" data-pds="formAdd">Mező hozzáadása</button>
  </div>
  <div class="pds-hint">A mező neve egyedi legyen; a létrehozás után a kitöltés és a véglegesítés ugyanúgy működik rá, mint a meglévőkre. A magyar ékezetes értékek (ő, ű) hibátlanul mentődnek.</div>`;
}

function pdsPaneOcr() {
  return `
  <div class="pds-row">
    <label class="pds-opt"><span>Nyelv</span><select class="input pds-sel" data-pds-in="ocrLang">
      <option value="hun+eng"${PDS.in.ocrLang === 'hun+eng' ? ' selected' : ''}>Magyar + angol</option>
      <option value="hun"${PDS.in.ocrLang === 'hun' ? ' selected' : ''}>Magyar</option>
      <option value="eng"${PDS.in.ocrLang === 'eng' ? ' selected' : ''}>Angol</option>
    </select></label>
    <label class="pds-opt"><span>Terjedelem</span><select class="input pds-sel" data-pds-in="ocrScope">
      <option value="current"${PDS.in.ocrScope === 'current' ? ' selected' : ''}>Csak az aktuális oldal</option>
      <option value="12"${PDS.in.ocrScope === '12' ? ' selected' : ''}>Az első 12 oldal</option>
      <option value="30"${PDS.in.ocrScope === '30' ? ' selected' : ''}>Az első 30 oldal</option>
    </select></label>
    <button class="btn btn-sm btn-primary" data-pds="ocr">OCR indítása</button>
    <button class="btn btn-sm btn-soft" data-pds="ocrCopy">Szöveg másolása</button>
  </div>
  <div class="pds-hint">${PDS.ocrInfo ? pdsEsc(PDS.ocrInfo) : 'Szkennelt (kép) oldalak szövegének felismerése magyar és angol nyelven. Az OCR az oldal képét olvassa, nem módosítja a PDF-et.'}</div>
  <textarea class="input pds-textarea" id="pdsOcrOut" readonly placeholder="A felismert szöveg itt jelenik meg…">${pdsEsc(PDS.ocrText)}</textarea>`;
}

function pdsPaneDoc() {
  const notes = (PDS.opList || []).filter((o) => o.type === 'note');
  const notesHtml = notes.length ? notes.map((o, i) => `<button class="pds-hit" data-pds="noteGo" data-page="${o.page || 1}"><b>${o.page || 1}. oldal</b><span>${pdsEsc(o.text || '')}</span></button>`).join('') : '<div class="pds-hint">Még nincs megjegyzés. A „Megjegyzés” eszközzel húzhatsz cetlit az oldalra.</div>';
  return `
  <div class="pds-sub">Vízjel</div>
  <div class="pds-row">
    <input class="input pds-grow" data-pds-in="wmText" placeholder="Vízjel szövege (pl. PISZKOZAT)" value="${pdsEsc(PDS.in.wmText)}">
    <label class="pds-opt"><span>Méret</span><input class="input pds-num" type="number" data-pds-in="wmSize" min="8" max="200" value="${pdsEsc(PDS.in.wmSize)}"></label>
    <label class="pds-opt"><span>Átlátszó</span><input class="input pds-num" type="number" data-pds-in="wmOpacity" min="0.05" max="1" step="0.05" value="${pdsEsc(PDS.in.wmOpacity)}"></label>
    <input type="color" data-pds-in="wmColor" value="${pdsEsc(PDS.in.wmColor)}" title="Vízjel színe">
    <select class="input pds-sel" data-pds-in="wmPages"><option value="all"${PDS.in.wmPages === 'all' ? ' selected' : ''}>Minden oldal</option><option value="current"${PDS.in.wmPages === 'current' ? ' selected' : ''}>Csak az aktuális</option></select>
    <button class="btn btn-sm btn-primary" data-pds="watermark">Vízjel ráírása</button>
  </div>
  <div class="pds-sub">Oldalszámozás</div>
  <div class="pds-row">
    <select class="input pds-sel" data-pds-in="pnPos">${[['bottom-center', 'Alul középen'], ['bottom-right', 'Alul jobbra'], ['bottom-left', 'Alul balra'], ['top-center', 'Felül középen'], ['top-right', 'Felül jobbra'], ['top-left', 'Felül balra']].map(([val, txt]) => `<option value="${val}"${PDS.in.pnPos === val ? ' selected' : ''}>${txt}</option>`).join('')}</select>
    <input class="input pds-grow" data-pds-in="pnFormat" placeholder="{n} / {total}" value="${pdsEsc(PDS.in.pnFormat)}">
    <label class="pds-opt"><span>Kezdő</span><input class="input pds-num" type="number" data-pds-in="pnStart" min="0" max="9999" value="${pdsEsc(PDS.in.pnStart)}"></label>
    <label class="pds-opt"><span>Méret</span><input class="input pds-num" type="number" data-pds-in="pnSize" min="5" max="60" value="${pdsEsc(PDS.in.pnSize)}"></label>
    <button class="btn btn-sm btn-primary" data-pds="pagenumbers">Oldalszámozás</button>
    <span class="pds-hint">Helyőrzők: {n}, {total}</span>
  </div>
  <div class="pds-sub">Fejléc és lábléc</div>
  <div class="pds-row">
    <input class="input pds-grow" data-pds-in="hfHeader" placeholder="Fejléc – pl. {title}" value="${pdsEsc(PDS.in.hfHeader)}">
    <input class="input pds-grow" data-pds-in="hfFooter" placeholder="Lábléc – pl. {date} · {n}/{total}" value="${pdsEsc(PDS.in.hfFooter)}">
    <input class="input" data-pds-in="hfTitle" placeholder="Cím a {title} helyőrzőhöz" value="${pdsEsc(PDS.in.hfTitle)}">
    <button class="btn btn-sm btn-primary" data-pds="headerfooter">Fejléc/lábléc ráírása</button>
    <span class="pds-hint">Helyőrzők: {n}, {total}, {date}, {title}</span>
  </div>
  <div class="pds-sub">Dokumentum tulajdonságai (metaadatok)</div>
  <div class="pds-grid2">
    <label class="pds-opt"><span>Cím</span><input class="input" data-pds-in="mTitle" value="${pdsEsc(PDS.in.mTitle)}"></label>
    <label class="pds-opt"><span>Szerző</span><input class="input" data-pds-in="mAuthor" value="${pdsEsc(PDS.in.mAuthor)}"></label>
    <label class="pds-opt"><span>Téma</span><input class="input" data-pds-in="mSubject" value="${pdsEsc(PDS.in.mSubject)}"></label>
    <label class="pds-opt"><span>Kulcsszavak</span><input class="input" data-pds-in="mKeywords" value="${pdsEsc(PDS.in.mKeywords)}" placeholder="vesszővel elválasztva"></label>
  </div>
  <div class="pds-row">
    <button class="btn btn-sm btn-primary" data-pds="metaSave">Metaadatok mentése</button>
    <button class="btn btn-sm btn-soft" data-pds="metaRemove" title="Cím, szerző, téma, kulcsszavak, készítő törlése">Metaadatok törlése</button>
    <button class="btn btn-sm btn-soft" data-pds="compress" title="Tömörített objektumszerkezettel mentés – kisebb fájl">Tömörítés</button>
    <span class="pds-hint">${PDS.meta && PDS.meta.pages ? `${PDS.meta.pages} oldal` : ''}${PDS.meta && PDS.meta.producer ? ` · készítő: ${pdsEsc(PDS.meta.producer)}` : ''}</span>
  </div>
  <div class="pds-sub">Megjegyzések (${notes.length})</div>
  <div class="pds-hits">${notesHtml}</div>`;
}

function pdsPaneConvert() {
  const btns = [['docx', 'Word (.docx)'], ['txt', 'Szöveg (.txt)'], ['html', 'HTML (.html)'], ['md', 'Markdown (.md)'], ['png', 'Kép (.png)'], ['pptx', 'PowerPoint (.pptx)'], ['xlsx', 'Excel (.xlsx)']];
  return `
  <div class="pds-row">
    <span class="pds-sub">Átalakítás más formátumba</span>
    ${btns.map(([t, l]) => `<button class="btn btn-sm btn-soft" data-pds="conv" data-target="${t}">${l}</button>`).join('')}
  </div>
  <div class="pds-hint">A konvertált fájl új néven, az eredeti PDF melletti mappába mentődik (az eredeti érintetlen marad), és a jelenlegi, módosított állapotot tartalmazza. A Word, a kép, a PowerPoint és az Excel a PDF szövegéből és oldalképeiből készül; a szöveg, HTML és Markdown a kiolvasható szöveget adja vissza.</div>
  <div class="pds-hint">További átalakítások (PDF-ből és PDF-be) a Fájlok panelen vagy a megnyitott fájl nézetében az „Átalakítás…” gombbal érhetők el.</div>`;
}

function pdsPaneHist() {
  const list = (PDS.opList || []).map((o, i) => ({ ...o, i })).reverse();
  const rows = list.length ? list.map((o) => `<div class="pds-histrow"><span class="pds-histn">${o.i + 1}.</span><span class="pds-histl">${pdsEsc(PDS_OP_LABEL[o.type] || o.type)}${o.page ? ` · ${o.page}. oldal` : (o.pages && o.pages.length ? ` · ${o.pages.join(', ')}. oldal` : '')}${o.text ? ` – „${pdsEsc(o.text.slice(0, 60))}”` : ''}${o.name ? ` (${pdsEsc(o.name)})` : ''}</span></div>`).join('') : '<div class="pds-hint">Még nincs módosítás ezen a PDF-en.</div>';
  return `
  <div class="pds-row">
    <button class="btn btn-sm btn-soft" data-pds="undo"${PDS.canUndo ? '' : ' disabled'}>↶ Visszavonás</button>
    <button class="btn btn-sm btn-soft" data-pds="redo"${PDS.canRedo ? '' : ' disabled'}>↷ Újra</button>
    <button class="btn btn-sm btn-soft" data-pds="reset"${PDS.ops ? '' : ' disabled'}>Minden módosítás elvetése</button>
    <span class="pds-hint">${PDS.ops || 0} művelet a megnyitás óta – a Vissza lépésenként von vissza.</span>
  </div>
  <div class="pds-histlist">${rows}</div>`;
}

/* --------------------------- keresés, szöveg, OCR -------------------------- */
async function pdsSearch() {
  if (!PDS.sid) return;
  const q = String(PDS.in.q || '').trim();
  if (!q) { toast('Írj be keresett szöveget.', 'error'); return; }
  PDS.search = { q, hits: [], done: false };
  const hitsEl = $('#pdsHits'); if (hitsEl) hitsEl.innerHTML = pdsHitsHtml();
  const r = await inv('pdf:search', { id: PDS.sid, query: q });
  if (!r || r.ok === false) { PDS.search = { q, hits: [], done: true }; if (hitsEl) hitsEl.innerHTML = pdsHitsHtml(); toast((r && r.error) || 'A keresés nem sikerült.', 'error'); return; }
  PDS.search = { q, hits: r.hits || [], done: true };
  if (hitsEl) hitsEl.innerHTML = pdsHitsHtml();
  pdsStatus(`${(r.hits || []).length} találat: „${q}”` + ((r.hits || []).length ? ` – első: ${r.hits[0].page}. oldal` : ''));
  if ((r.hits || []).length) await pdsSetPage(r.hits[0].page);
}

async function pdsGetText() {
  if (!PDS.sid) return;
  pdsStatus('Szöveg kiolvasása…');
  const r = await inv('pdf:texts', { id: PDS.sid, maxPages: 400 });
  if (!r || r.ok === false) { toast((r && r.error) || 'A szöveg nem olvasható ki.', 'error'); return; }
  const texts = r.texts || [];
  PDS.textOut = texts.map((t, i) => `--- ${i + 1}. oldal ---\n${t || ''}`).join('\n\n');
  const ta = $('#pdsTextOut'); if (ta) ta.value = PDS.textOut;
  pdsStatus(`${texts.length} oldal szövege kiolvasva${r.limited ? ' (az első oldalak)' : ''}.` + (PDS.scanned ? ' A PDF beszkennelt kép – OCR füllel olvasható ki.' : ''));
}
async function pdsCopyText() {
  if (!PDS.textOut) await pdsGetText();
  if (!PDS.textOut) return;
  const ok = await copyText(PDS.textOut);
  toast(ok ? 'A szöveg a vágólapra került.' : 'A másolás nem sikerült.', ok ? '' : 'error');
}
async function pdsOcr() {
  if (!PDS.sid) return;
  if (PDS.busy) return;
  PDS.busy = true;
  const lang = PDS.in.ocrLang || 'hun+eng';
  const scope = String(PDS.in.ocrScope || 'current');
  pdsStatus('OCR fut – ez néhány másodpercet igénybe vehet…');
  const out = $('#pdsOcrOut'); if (out) out.placeholder = 'OCR fut…';
  try {
    const payload = { id: PDS.sid, lang };
    if (scope === 'current') payload.page = PDS.page; else payload.maxPages = Number(scope) || 12;
    const r = await inv('pdf:ocr', payload);
    if (!r || r.ok === false) { toast((r && r.error) || 'Az OCR nem sikerült.', 'error'); pdsStatus('OCR hiba.'); return; }
    PDS.ocrText = r.text || '';
    PDS.ocrInfo = `Kész – ${r.lang || lang}${typeof r.confidence === 'number' ? `, biztonság ${Math.round(r.confidence * 100)}%` : ''}${r.page ? `, ${r.page}. oldal` : ''}${r.pages ? `, ${r.pages} oldal` : ''}.`;
    if (out) { out.value = PDS.ocrText; out.placeholder = 'A felismert szöveg itt jelenik meg…'; }
    pdsRenderPane();
    pdsStatus(PDS.ocrInfo);
    toast('OCR kész: ' + (PDS.ocrText ? `${PDS.ocrText.length} karakter` : 'nem talált szöveget'));
  } finally { PDS.busy = false; }
}

/* ------------------------------ oldal műveletek ---------------------------- */
async function pdsRotate(deg) {
  const all = !!PDS.in.rotAll;
  await pdsApply({ type: 'rotate', pages: all ? [] : [PDS.page], degrees: deg });
}
function pdsParsePages(spec, def) {
  const s = String(spec || '').trim();
  if (!s) return def;
  const out = [];
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
    if (m) { const a = Number(m[1]), b = Number(m[2]); for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i); }
    else if (/^\d+$/.test(part)) out.push(Number(part));
    else throw new Error('Hibás oldallista: ' + part + ' (pl. 1-3,5)');
  }
  return out;
}
async function pdsDeletePage() {
  if (PDS.count <= 1) { toast('Az utolsó oldal nem törölhető.', 'error'); return; }
  await pdsApply({ type: 'delete', pages: [PDS.page] });
  if (PDS.page > PDS.count) PDS.page = PDS.count;
}
async function pdsMovePage(dir) {
  const to = PDS.page + dir;
  if (to < 1 || to > PDS.count) return;
  const order = PDS.pages.map((p) => p.n);
  order.splice(PDS.page - 1, 1);
  order.splice(to - 1, 0, PDS.page);
  const r = await pdsApply({ type: 'reorder', order });
  if (r) { PDS.page = to; pdsUpdateUi(); await pdsRenderPage(); }
}
async function pdsMoveTo() {
  const to = Math.round(pdsNum(PDS.in.moveTo, 0));
  if (!to || to < 1 || to > PDS.count) { toast(`Írj be egy oldalszámot 1 és ${PDS.count} között.`, 'error'); return; }
  if (to === PDS.page) return;
  const order = PDS.pages.map((p) => p.n);
  order.splice(PDS.page - 1, 1);
  order.splice(to - 1, 0, PDS.page);
  const r = await pdsApply({ type: 'reorder', order });
  if (r) { PDS.page = to; pdsUpdateUi(); await pdsRenderPage(); }
}
async function pdsInsertBlank() {
  const mode = PDS.in.blankMode || 'a4';
  let w = 595.28, h = 841.89;
  if (mode === 'a4l') { w = 841.89; h = 595.28; }
  else if (mode === 'current') { const cur = PDS.pages[PDS.page - 1]; if (cur) { w = cur.w; h = cur.h; } }
  else if (mode === 'custom') { w = pdsClamp(pdsNum(PDS.in.blankW, 595), 40, 5000); h = pdsClamp(pdsNum(PDS.in.blankH, 842), 40, 5000); }
  const at = PDS.page;
  const r = await pdsApply({ type: 'insert_blank', at, width: Math.round(w * 100) / 100, height: Math.round(h * 100) / 100 });
  if (r) { PDS.page = at + 1; pdsUpdateUi(); await pdsRenderPage(); }
}
async function pdsInsertImagePage() {
  const img = await inv('pdf:pickImage', {});
  if (!img || img.ok === false) { toast((img && img.error) || 'A kép nem választható ki.', 'error'); return; }
  if (img.canceled) return;
  const at = PDS.page;
  const r = await pdsApply({ type: 'insert_image', at, image: img.dataUrl });
  if (r) { PDS.page = Math.min(PDS.count, at + 1); pdsUpdateUi(); await pdsRenderPage(); }
}
async function pdsExtract() {
  let pages;
  try { pages = pdsParsePages(PDS.in.extractPages, [PDS.page]); } catch (err) { toast(err.message, 'error'); return; }
  const r = await inv('pdf:extract', { id: PDS.sid, pages, removeAfter: !!PDS.in.extractRemove });
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A kinyerés nem sikerült.', 'error'); return; }
  if (r.canceled) return;
  toast(`Kinyerve: ${r.path} (${r.pages} oldal)`);
  pdsStatus('Kinyerve: ' + r.path);
  if (r.session) {
    pdsTakeState(r.session); pdsUpdateUi(); pdsRenderCtx();
    if (PDS.page > PDS.count) PDS.page = PDS.count;
    await pdsRenderPage(); pdsRenderThumbs();
  }
}
async function pdsMerge() {
  const r = await inv('pdf:merge', { id: PDS.sid });
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'Az egyesítés nem sikerült.', 'error'); return; }
  if (r.canceled) return;
  toast(`Egyesített PDF mentve: ${r.path} (${r.pages} oldal)`);
  pdsStatus('Egyesítve: ' + r.path);
}
async function pdsSplit() {
  let groups;
  try {
    const s = String(PDS.in.splitGroups || '').trim();
    groups = s ? s.split(/[;|]+/).map((g) => pdsParsePages(g, [])).filter((g) => g.length) : undefined;
  } catch (err) { toast(err.message, 'error'); return; }
  const r = await inv('pdf:split', { id: PDS.sid, groups });
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A szétvágás nem sikerült.', 'error'); return; }
  if (r.canceled) return;
  toast(`Szétvágva ${r.count} fájlba: ${r.dir}`);
  pdsStatus('Szétvágva: ' + r.dir);
}

/* --------------------------------- űrlap --------------------------------- */
async function pdsFormFill() {
  const pane = $('#pdsPane'); if (!pane) return;
  const fields = {};
  $$('[data-pds-field]', pane).forEach((el) => {
    const name = el.dataset.pdsField;
    fields[name] = el.type === 'checkbox' ? !!el.checked : String(el.value || '');
  });
  if (!Object.keys(fields).length) { toast('Nincs kitölthető mező.', 'error'); return; }
  await pdsApply({ type: 'form_fill', fields });
}
async function pdsFormAdd() {
  const name = String(PDS.in.newFieldName || '').trim();
  if (!name) { toast('Add meg az új mező nevét (pl. nev).', 'error'); return; }
  const cur = PDS.pages[PDS.page - 1] || { w: 595, h: 842 };
  const w = Math.min(200, Math.max(80, Math.round(cur.w * 0.32))), h = 24;
  const kind = PDS.in.newFieldKind === 'checkbox' ? 'checkbox' : 'text';
  const val = String(PDS.in.newFieldValue || '');
  const r = await pdsApply({ type: 'form_add', page: PDS.page, name, kind, value: kind === 'checkbox' ? (val === '1' || /^(igen|true|igen)$/i.test(val)) : val, x: Math.round((cur.w - w) / 2), y: Math.round(cur.h / 2), w: kind === 'checkbox' ? 18 : w, h: kind === 'checkbox' ? 18 : h });
  if (r) { PDS.in.newFieldName = ''; PDS.in.newFieldValue = ''; pdsRenderCtx(); }
}
async function pdsFormCopy() {
  const txt = (PDS.fields || []).map((f) => `${f.name} (${f.type})${f.options ? ' – ' + f.options.join(', ') : ''}${f.value !== undefined && f.value !== '' && f.value !== false ? ' = ' + f.value : ''}`).join('\n');
  if (!txt) { toast('Nincs űrlapmező.', 'error'); return; }
  const ok = await copyText(txt);
  toast(ok ? 'A mezők listája a vágólapra került.' : 'A másolás nem sikerült.', ok ? '' : 'error');
}

/* ------------------------- dokumentum szintű műveletek -------------------- */
async function pdsWatermark() {
  const text = String(PDS.in.wmText || '').trim();
  if (!text) { toast('Írd be a vízjel szövegét.', 'error'); return; }
  await pdsApply({ type: 'watermark', text, size: pdsClamp(pdsNum(PDS.in.wmSize, 54), 8, 200), opacity: pdsClamp(pdsNum(PDS.in.wmOpacity, 0.18), 0.05, 1), color: PDS.in.wmColor || '#8c8c8c', pages: PDS.in.wmPages === 'current' ? [PDS.page] : [] });
}
async function pdsPageNumbers() {
  await pdsApply({ type: 'pagenumbers', position: PDS.in.pnPos || 'bottom-center', format: String(PDS.in.pnFormat || '{n} / {total}'), start: Math.max(0, Math.round(pdsNum(PDS.in.pnStart, 1))), size: pdsClamp(pdsNum(PDS.in.pnSize, 10), 5, 60) });
}
async function pdsHeaderFooter() {
  const header = String(PDS.in.hfHeader || ''); const footer = String(PDS.in.hfFooter || '');
  if (!header.trim() && !footer.trim()) { toast('Írj be fejléc- vagy láblécszöveget.', 'error'); return; }
  await pdsApply({ type: 'headerfooter', header, footer, title: String(PDS.in.hfTitle || '') });
}
async function pdsMetaSave() {
  await pdsApply({ type: 'meta', meta: { title: PDS.in.mTitle || '', author: PDS.in.mAuthor || '', subject: PDS.in.mSubject || '', keywords: PDS.in.mKeywords || '' } });
}
async function pdsMetaRemove() {
  await pdsApply({ type: 'meta', remove: true });
}
async function pdsCompress() {
  await pdsApply({ type: 'compress' });
}

/* ----------------------------- kép, aláírás ------------------------------- */
function pdsNatural(dataUrl) {
  return new Promise((resolve) => {
    try {
      const im = new Image();
      im.onload = () => resolve({ w: im.naturalWidth || 0, h: im.naturalHeight || 0 });
      im.onerror = () => resolve({ w: 0, h: 0 });
      im.src = dataUrl;
    } catch (_) { resolve({ w: 0, h: 0 }); }
  });
}
async function pdsPickImage() {
  const r = await inv('pdf:pickImage', {});
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A kép nem választható ki.', 'error'); return; }
  if (r.canceled) return;
  PDS.imgData = r.dataUrl; PDS.imgName = r.name || 'kép';
  const d = await pdsNatural(r.dataUrl);
  if (d.w && d.h) { const w = Math.min(220, d.w); PDS.in.imgW = Math.round(w); PDS.in.imgH = Math.round((w * d.h) / d.w); }
  pdsRenderCtx();
  pdsStatus(`Kép kiválasztva: ${PDS.imgName} (${d.w}×${d.h}) – kattints az oldalra, oda kerül.`);
}
async function pdsPickSig() {
  const r = await inv('pdf:pickImage', {});
  if (!r) return;
  if (r.ok === false) { toast(r.error || 'A kép nem választható ki.', 'error'); return; }
  if (r.canceled) return;
  PDS.sigData = r.dataUrl; PDS.in.sigName = r.name || 'aláírás';
  const d = await pdsNatural(r.dataUrl);
  if (d.w && d.h) { const w = Math.min(180, d.w); PDS.in.sigW = Math.round(w); PDS.in.sigH = Math.round((w * d.h) / d.w); }
  pdsRenderCtx();
  pdsStatus(`Aláírás kép kiválasztva: ${PDS.in.sigName} – kattints az oldalra, oda kerül.`);
}
function pdsSaveSig() {
  if (!PDS.sigData) { toast('Előbb válassz aláírásképet.', 'error'); return; }
  const list = pdsSigs();
  const name = String(PDS.in.sigName || 'aláírás').slice(0, 40) || 'aláírás';
  list.unshift({ name, dataUrl: PDS.sigData });
  pdsSaveSigs(list);
  PDS.in.sigSel = '0';
  toast('Az aláírás elmentve – legközelebb a listából választható.');
  pdsRenderCtx();
}

/* -------------------------------- kitakarás ------------------------------- */
async function pdsRedactApply() {
  if (!PDS.redact.length) return;
  const byPage = new Map();
  for (const r of PDS.redact) { if (!byPage.has(r.page)) byPage.set(r.page, []); byPage.get(r.page).push([r.x, r.y, r.w, r.h]); }
  const pages = [...byPage.keys()].sort((a, b) => a - b);
  let done = 0;
  for (const pg of pages) {
    const r = await pdsApply({ type: 'redact', page: pg, rects: byPage.get(pg) });
    if (!r) break;
    done++;
  }
  if (done === pages.length) {
    PDS.redact = [];
    toast(`Kitakarás kész: ${pages.length} oldal, a takart tartalom a PDF-ből törölve. (Vissza gombbal visszavonható a mentésig.)`);
    pdsRenderCtx(); pdsDrawOverlay();
  }
}

/* ------------------------------ átalakítás -------------------------------- */
async function pdsConvert(target) {
  if (!PDS.sid) return;
  if (PDS.busy) return;
  PDS.busy = true;
  pdsStatus(`Átalakítás (${target})…`);
  try {
    const r = await inv('pdf:convert', { id: PDS.sid, target });
    if (!r || r.ok === false) { toast((r && r.error) || 'Az átalakítás nem sikerült.', 'error'); pdsStatus('Átalakítás hiba.'); return; }
    toast(`Elkészült: ${r.path}` + (r.bytes ? ` (${Math.round(r.bytes / 1024)} kB)` : ''));
    pdsStatus('Átalakítva: ' + r.path);
  } finally { PDS.busy = false; }
}

/* --------------------------------- éjszaka -------------------------------- */
function pdsSyncTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const b = $('#pdsNightBtn'); if (b) { b.classList.toggle('active', dark); b.title = dark ? 'Világos mód be' : 'Éjszakai mód be'; }
}
function pdsToggleNight() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const next = dark ? 'light' : 'dark';
  try {
    if (typeof state !== 'undefined' && state.settings) state.settings.theme = next;
    if (typeof applyTheme === 'function') applyTheme();
    inv('settings:update', { patch: { theme: next } });
  } catch (_) { document.documentElement.dataset.theme = next; }
  pdsSyncTheme();
  pdsStatus(next === 'dark' ? 'Éjszakai mód bekapcsolva.' : 'Világos mód.');
}

/* --------------------------- művelet központ ------------------------------- */
async function pdsAct(act, el) {
  switch (act) {
    case 'open': return pdsOpen('');
    case 'save': return pdsSave(false);
    case 'saveAs': return pdsSave(true);
    case 'undo': return pdsUndoRedo('undo');
    case 'redo': return pdsUndoRedo('redo');
    case 'prev': return pdsSetPage(PDS.page - 1);
    case 'next': return pdsSetPage(PDS.page + 1);
    case 'zoomIn': return pdsZoomBy(1.2);
    case 'zoomOut': return pdsZoomBy(1 / 1.2);
    case 'fit': return pdsZoomFit();
    case 'night': return pdsToggleNight();
    case 'goTab': return pdsSetTab(el.dataset.tab);
    case 'tabToggle': return pdsToggleBottom();
    case 'search': return pdsSearch();
    case 'gotoHit': { const h = (PDS.search.hits || [])[Number(el.dataset.i)]; if (h) return pdsSetPage(h.page); return; }
    case 'getText': return pdsGetText();
    case 'copyText': return pdsCopyText();
    case 'rotL': return pdsRotate(-90);
    case 'rotR': return pdsRotate(90);
    case 'dup': return pdsApply({ type: 'duplicate', page: PDS.page });
    case 'del': return pdsDeletePage();
    case 'up': return pdsMovePage(-1);
    case 'down': return pdsMovePage(1);
    case 'move': return pdsMoveTo();
    case 'blank': return pdsInsertBlank();
    case 'imgPage': return pdsInsertImagePage();
    case 'extract': return pdsExtract();
    case 'merge': return pdsMerge();
    case 'split': return pdsSplit();
    case 'reset': return pdsReset();
    case 'formFill': return pdsFormFill();
    case 'formFlatten': return pdsApply({ type: 'form_flatten' });
    case 'formCopy': return pdsFormCopy();
    case 'formAdd': return pdsFormAdd();
    case 'ocr': return pdsOcr();
    case 'ocrCopy': { const ok = await copyText(PDS.ocrText || ''); toast(ok && PDS.ocrText ? 'Az OCR szövege a vágólapra került.' : 'Még nincs OCR szöveg.', ok && PDS.ocrText ? '' : 'error'); return; }
    case 'watermark': return pdsWatermark();
    case 'pagenumbers': return pdsPageNumbers();
    case 'headerfooter': return pdsHeaderFooter();
    case 'metaSave': return pdsMetaSave();
    case 'metaRemove': return pdsMetaRemove();
    case 'compress': return pdsCompress();
    case 'noteGo': { const p = Number(el.dataset.page) || 1; return pdsSetPage(p); }
    case 'conv': return pdsConvert(el.dataset.target);
    case 'redactApply': return pdsRedactApply();
    case 'redactClear': PDS.redact = []; pdsRenderCtx(); pdsDrawOverlay(); pdsStatus('A kitakarás jelölők törölve.'); return;
    case 'pickImage': return pdsPickImage();
    case 'pickSig': return pdsPickSig();
    case 'saveSig': return pdsSaveSig();
    default: return undefined;
  }
}

/* --------------------- főfolyamat értesítései, ablak-hookok ---------------- */
window.__pdfChanged = async (payload = {}) => {
  // a főfolyamat jelezte, hogy ez a munkamenet mentődött vagy más (pl. AI-eszköz) módosította
  if (!PDS.sid || !payload || payload.id !== PDS.sid) return;
  if (payload.path) PDS.path = payload.path;
  if (payload.saved) { PDS.dirty = false; pdsUpdateUi(); return; }
  try {
    const r = await inv('pdf:info', { id: PDS.sid });
    if (r && r.ok !== false && Array.isArray(r.pages)) {
      pdsTakeState({ ...r, dirty: true, ops: PDS.ops + 1 });
      pdsUpdateUi(); pdsRenderCtx();
      if (PDS.tab === 'form' || PDS.tab === 'hist' || PDS.tab === 'doc') pdsRenderPane();
      await pdsRenderPage(); pdsRenderThumbs();
      pdsStatus('A PDF-et közben módosították (pl. AI-eszköz) – a nézet frissült.');
    }
  } catch (_) { /* ignore */ }
};
window.__pdfOpen = (path) => { if (path) pdsOpen(path); };
window.__pdfStudio = PDS;
