'use strict';
/* „+ File” szövegszerkesztő panel.
 * A jobb oldali sáv „+ File” gombjával és a bal oldalsáv „+ File” gombjával nyílik.
 * A dokumentumok a főfolyamatban élnek (editor.js), így az AI eszközök (editor_list /
 * editor_read / editor_edit / editor_write / editor_save) ugyanazokat látják, amiket a felhasználó.
 * Mentés előtt a Változások nézet (diff) mutatja, mi tér el a mentett állapottól; a mentés
 * megerősítő ablakban is látni a változásokat. A visszavonás (Ctrl+Z) a gépelést és az AI
 * szerkesztéseit is visszaveszi. */
function edUI() {
  if (!ui.edUI) ui.edUI = { doc: null, view: 'edit', inputTimer: null, diffTimer: null, stats: { added: 0, removed: 0 }, saveBusy: false, prev: false, prevTimer: null, prevUrl: '', prevSeq: 0 };
  return ui.edUI;
}
/* Élő előnézet (0.3.9): HTML/Markdown/SVG/JSON/CSV/JSX szerkesztés közben, mentés nélkül. */
const ED_PREVIEW_EXTS = ['.html', '.htm', '.xhtml', '.md', '.markdown', '.svg', '.json', '.csv', '.tsv', '.jsx', '.tsx'];
function edCanPrev(doc) {
  const n = String((doc && (doc.name || doc.path)) || '').toLowerCase();
  const i = n.lastIndexOf('.');
  return i >= 0 && ED_PREVIEW_EXTS.includes(n.slice(i));
}
function edPrevLabel(doc) {
  const n = String((doc && (doc.name || doc.path)) || '').toLowerCase();
  if (/\.(md|markdown)$/.test(n)) return 'Markdown előnézet';
  if (/\.(jsx|tsx)$/.test(n)) return 'React előnézet';
  if (/\.(html?|xhtml)$/.test(n)) return 'HTML előnézet';
  if (/\.svg$/.test(n)) return 'SVG előnézet';
  if (/\.json$/.test(n)) return 'JSON előnézet';
  if (/\.(csv|tsv)$/.test(n)) return 'Táblázat előnézet';
  return 'Élő előnézet';
}
async function edUpdatePreview() {
  const u = edUI(); const ta = $('#edText'); const frame = $('#edPrevFrame');
  if (!u.prev || !u.doc || !ta || !frame || !edCanPrev(u.doc)) return;
  const seq = ++u.prevSeq;
  const dir = u.doc.path ? edDirname(u.doc.path) : '';
  const res = await inv('preview:live', { name: u.doc.name || 'dokumentum', content: ta.value, dir });
  if (seq !== u.prevSeq) return;
  if (res && res.ok && res.url) {
    u.prevUrl = res.url;
    frame.src = res.url;
    const t = $('#edPrevTitle'); if (t) t.textContent = edPrevLabel(u.doc);
  } else {
    const t = $('#edPrevTitle'); if (t) t.textContent = (res && res.error) || 'Az előnézet nem készíthető el.';
  }
}
function edSyncPreviewUI() {
  const u = edUI(); const btn = $('#edPrevBtn'); const prev = $('#edPrev');
  const can = edCanPrev(u.doc);
  if (btn) { btn.hidden = !can; btn.classList.toggle('active', !!(u.prev && can)); btn.setAttribute('aria-pressed', String(!!(u.prev && can))); }
  if (prev) prev.hidden = !(u.prev && can);
}
function edTogglePreview() {
  const u = edUI();
  if (!edCanPrev(u.doc)) return;
  u.prev = !u.prev;
  edSyncPreviewUI();
  if (u.prev) { const t = $('#edPrevTitle'); if (t) t.textContent = edPrevLabel(u.doc); edUpdatePreview(); }
  else { const f = $('#edPrevFrame'); if (f) f.src = 'about:blank'; }
}
function edDocsList() { return (state.editor && state.editor.docs) || []; }
function edSep() { return (state.editor && state.editor.sep) || (state.platform === 'win32' ? '\\' : '/'); }
function edBasename(p) { const s = String(p || ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i >= 0 ? s.slice(i + 1) : s; }
function edDirname(p) { const s = String(p || ''); const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); return i > 0 ? s.slice(0, i) : ''; }
function edJoin(dir, name) { if (!dir) return name; const sep = edSep(); return dir.replace(/[\\/]+$/, '') + sep + name; }

const ED_LANGS = [['.js', 'JavaScript'], ['.mjs', 'JavaScript'], ['.cjs', 'JavaScript'], ['.jsx', 'JavaScript (JSX)'], ['.ts', 'TypeScript'], ['.tsx', 'TypeScript (TSX)'], ['.json', 'JSON'], ['.html', 'HTML'], ['.htm', 'HTML'], ['.css', 'CSS'], ['.scss', 'SCSS'], ['.md', 'Markdown'], ['.markdown', 'Markdown'], ['.txt', 'Szöveg'], ['.py', 'Python'], ['.java', 'Java'], ['.cs', 'C#'], ['.c', 'C'], ['.cpp', 'C++'], ['.go', 'Go'], ['.rs', 'Rust'], ['.php', 'PHP'], ['.sh', 'Shell'], ['.bat', 'Batch'], ['.cmd', 'Batch'], ['.ps1', 'PowerShell'], ['.sql', 'SQL'], ['.xml', 'XML'], ['.svg', 'SVG'], ['.yml', 'YAML'], ['.yaml', 'YAML'], ['.ini', 'INI'], ['.toml', 'TOML'], ['.csv', 'CSV'], ['.env', 'Környezeti változók'], ['.kt', 'Kotlin'], ['.kts', 'Kotlin szkript'], ['.lua', 'Lua'], ['.rb', 'Ruby'], ['.swift', 'Swift'], ['.dart', 'Dart'], ['.vue', 'Vue'], ['.svelte', 'Svelte'], ['.proto', 'Protobuf'], ['.graphql', 'GraphQL'], ['.cmake', 'CMake'], ['.gradle', 'Gradle'], ['.rkt', 'Racket'], ['.lisp', 'Lisp'], ['.scm', 'Scheme'], ['.hs', 'Haskell'], ['.ex', 'Elixir'], ['.zig', 'Zig'], ['.sol', 'Solidity']];
function edLangForName(name) {
  const base = String(name || '').toLowerCase();
  if (base === '.env') return 'Környezeti változók';
  if (base === '.gitignore') return 'Git';
  const i = base.lastIndexOf('.');
  if (i < 0) return 'Szöveg';
  const ext = base.slice(i);
  const hit = ED_LANGS.find(([e]) => e === ext);
  return hit ? hit[1] : ext.slice(1).toUpperCase();
}
function edCountLines(text) { const s = String(text == null ? '' : text); return s ? s.split('\n').length : 1; }

/* Soronkénti diff (LCS) – ugyanaz az elv, mint a főfolyamat editor.js-ében. */
function edDiffLines(aText, bText) {
  // Az üres szövegnek nincs sora: ne jelenjen meg „törölt üres sor” csereként.
  const a = aText == null || aText === '' ? [] : String(aText).split('\n');
  const b = bText == null || bText === '' ? [] : String(bText).split('\n');
  const n = a.length; const m = b.length;
  if (n * m > 2250000) {
    const out = [];
    const max = Math.max(n, m);
    for (let i = 0; i < max; i++) {
      if (i < n && i < m && a[i] === b[i]) out.push({ type: 'same', text: a[i], a: i + 1, b: i + 1 });
      else { if (i < n) out.push({ type: 'del', text: a[i], a: i + 1, b: null }); if (i < m) out.push({ type: 'add', text: b[i], a: null, b: i + 1 }); }
    }
    return out;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i], a: i + 1, b: j + 1 }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i], a: i + 1, b: null }); i++; }
    else { out.push({ type: 'add', text: b[j], a: null, b: j + 1 }); j++; }
  }
  while (i < n) { out.push({ type: 'del', text: a[i], a: i + 1, b: null }); i++; }
  while (j < m) { out.push({ type: 'add', text: b[j], a: null, b: j + 1 }); j++; }
  return out;
}
function edDiffStats(diff) {
  let added = 0; let removed = 0;
  for (const l of diff) { if (l.type === 'add') added++; else if (l.type === 'del') removed++; }
  return { added, removed };
}
/** Diff-táblázat HTML-je. A változatlan sorok hosszú sorozatait összecsukja (context = 2). */
function edDiffHtml(diff, { maxRows = 400, context = 2 } = {}) {
  const rows = [];
  const changed = diff.map((l, i) => (l.type === 'same' ? -1 : i)).filter((i) => i >= 0);
  if (!changed.length) return `<div class="ed-diff-empty">${I('check', 16)} Nincs változás – a tartalom megegyezik a mentett állapottal.</div>`;
  const keep = new Set();
  for (const idx of changed) for (let k = Math.max(0, idx - context); k <= Math.min(diff.length - 1, idx + context); k++) keep.add(k);
  let skipped = 0;
  const flushSkip = () => { if (skipped) { rows.push(`<div class="ed-diff-skip">⋯ ${skipped} változatlan sor</div>`); skipped = 0; } };
  for (let i = 0; i < diff.length; i++) {
    if (!keep.has(i)) { skipped++; continue; }
    flushSkip();
    if (rows.length >= maxRows) { rows.push(`<div class="ed-diff-skip">⋯ további változások elrejtve</div>`); break; }
    const l = diff[i];
    const sign = l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' ';
    const num = l.type === 'add' ? (l.b || '') : (l.a || '');
    rows.push(`<div class="ed-diff-line ${l.type}"><span class="ed-diff-n">${num}</span><span class="ed-diff-sign">${sign}</span><span class="ed-diff-text">${esc(l.text)}</span></div>`);
  }
  flushSkip();
  return rows.join('');
}

/* ------------------------------- felület -------------------------------- */

function buildEditorShell(container) {
  container.innerHTML = `<div class="ed-shell">
    <div class="ed-tabs" id="edTabs" role="tablist" aria-label="Nyitott dokumentumok"></div>
    <div class="ed-toolbar">
      <button class="btn btn-primary sm" id="edNewBtn" title="Új dokumentum">${I('plus', 14)} Új</button>
      <button class="btn btn-ghost sm" id="edOpenBtn" title="Fájl megnyitása a gépről">${I('folderOpen', 14)} Megnyitás…</button>
      <button class="btn btn-ghost sm" id="edSaveBtn" title="Mentés a fájl saját helyére (Ctrl+S)">${I('check', 14)} Mentés</button>
      <button class="btn btn-ghost sm" id="edSaveAsBtn" title="Mentés másként – bárhová, bármilyen névvel és típussal (Ctrl+Shift+S)">Mentés másként…</button>
      <span class="ed-spacer"></span>
      <button class="icon-btn sm" id="edUndoBtn" title="Visszavonás (Ctrl+Z)">${I('arrowLeft', 15)}</button>
      <button class="icon-btn sm" id="edRedoBtn" title="Mégis (Ctrl+Y)">${I('arrowRight', 15)}</button>
      <button class="btn btn-ghost sm ed-view-btn" id="edDiffBtn" title="Változások nézete: mi tér el a mentett állapottól">${I('edit', 14)} Változások <span class="ed-diff-badge" id="edDiffBadge"></span></button>
      <button class="btn btn-ghost sm ed-prev-btn" id="edPrevBtn" title="Élő előnézet: HTML, Markdown, SVG, JSON, CSV, React – mentés nélkül, ahogy gépeled" aria-pressed="false" hidden>${I('monitor', 14)} Előnézet</button>
      <button class="btn btn-ghost sm" id="edAskAi" title="Az AI segítségével szerkesztem: a beszélgetéshez vált, és megírja, mit kér">${I('sparkles', 14)} AI</button>
    </div>
    <div class="ed-filebar">
      <span class="ed-dirty" id="edDirty" title="Mentetlen változás" hidden>●</span>
      <span class="ed-path truncate" id="edPath"></span>
      <span class="ed-lang" id="edLang"></span>
      <span class="ed-spacer"></span>
      <button class="icon-btn sm" id="edRevealBtn" title="Megjelenítés a mappában">${I('folder', 14)}</button>
      <button class="icon-btn sm" id="edReloadBtn" title="Újratöltés a lemezről">${I('refresh', 14)}</button>
      <button class="icon-btn sm danger" id="edCloseBtn" title="Dokumentum bezárása">${I('x', 14)}</button>
    </div>
    <div class="ed-body" id="edBody">
      <div class="ed-main">
        <div class="ed-code" id="edCode">
          <div class="ed-gutter" id="edGutter" aria-hidden="true"></div>
          <textarea id="edText" class="ed-text" spellcheck="false" autocomplete="off" wrap="off" placeholder="Írj ide bármit – szöveget, jegyzetet, kódot…"></textarea>
        </div>
        <div class="ed-diff" id="edDiff" hidden></div>
      </div>
      <div class="ed-prev" id="edPrev" hidden>
        <div class="ed-prev-head">
          <span class="ed-prev-title" id="edPrevTitle">Élő előnézet</span>
          <button class="icon-btn sm" id="edPrevNew" title="Megnyitás a beépített böngészőben">${I('external', 14)}</button>
          <button class="icon-btn sm" id="edPrevClose" title="Előnézet bezárása">${I('x', 14)}</button>
        </div>
        <iframe id="edPrevFrame" title="Élő előnézet"></iframe>
      </div>
    </div>
    <div class="ed-status" id="edStatus"></div>
    <div class="ed-hint" id="edHint">Bármit írhatsz, majd a „Mentés másként” ablakban a gépre bárhová, bármilyen névvel és típussal elmentheted. Az AI a chatből célzottan szerkeszti (nem írja újra az egészet, csak ha kéred); a Változások nézet és a mentés előtti megerősítő ablak mutatja, mi változott, a Ctrl+Z visszavonja.</div>
  </div>`;
  const $c = (sel) => $(sel, container);
  $c('#edNewBtn').addEventListener('click', () => edCreateDoc({}));
  $c('#edOpenBtn').addEventListener('click', openEdOpen);
  $c('#edSaveBtn').addEventListener('click', edSaveFlow);
  $c('#edSaveAsBtn').addEventListener('click', () => { edFlushInput(); openEdSaveAs(); });
  $c('#edUndoBtn').addEventListener('click', edUndo);
  $c('#edRedoBtn').addEventListener('click', edRedo);
  $c('#edDiffBtn').addEventListener('click', edToggleView);
  $c('#edPrevBtn').addEventListener('click', edTogglePreview);
  $c('#edPrevClose').addEventListener('click', () => { const u = edUI(); if (u.prev) edTogglePreview(); });
  $c('#edPrevNew').addEventListener('click', () => {
    const u = edUI();
    if (!u.prevUrl) { toast('Az előnézet még készül.', ''); return; }
    if (typeof openPreviewUrl === 'function') openPreviewUrl(u.prevUrl);
    else inv('preview:openExternal', { url: u.prevUrl });
  });
  $c('#edAskAi').addEventListener('click', edAskAi);
  $c('#edRevealBtn').addEventListener('click', edReveal);
  $c('#edReloadBtn').addEventListener('click', edReload);
  $c('#edCloseBtn').addEventListener('click', edCloseDoc);
  $c('#edTabs').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-ed-doc]');
    if (chip) edSwitchDoc(chip.dataset.edDoc);
  });
  const ta = $c('#edText');
  ta.addEventListener('input', edOnInput);
  ta.addEventListener('scroll', () => { const g = $('#edGutter'); if (g) g.scrollTop = ta.scrollTop; });
  ta.addEventListener('keyup', edUpdateCursor);
  ta.addEventListener('click', edUpdateCursor);
  ta.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 's') { e.preventDefault(); if (e.shiftKey) { edFlushInput(); openEdSaveAs(); } else edSaveFlow(); return; }
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); edUndo(); return; }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); edRedo(); return; }
    if (k === 'tab' && !mod && !e.altKey) {
      e.preventDefault();
      const s = ta.selectionStart; const en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(en);
      ta.selectionStart = ta.selectionEnd = s + 2;
      edOnInput();
    }
  });
}

async function refreshEditorList() {
  try {
    const res = await inv('editor:list');
    if (res && res.ok) state.editor = { docs: res.docs || [], defaultDir: res.defaultDir || '', quickDirs: res.quickDirs || [], sep: res.sep || '/' };
  } catch (_) { /* ignore */ }
  renderEdTabs();
}

let edActivateSeq = 0;
async function activateEditorForPanel(opts = {}) {
  // Sorozatszám: ha közben másik aktiválás (pl. egy kártyára kattintva megadott dokumentum) indult, az elavult
  // lista-lekérés ne írja felül a frissen kért dokumentumot.
  const seq = ++edActivateSeq;
  await refreshEditorList();
  if (seq !== edActivateSeq) return;
  const u = edUI();
  const docs = edDocsList();
  if (!docs.length) { await edCreateDoc({ silent: true }); return; }
  if (opts.docId && docs.some((d) => d.id === opts.docId)) { await loadEdDoc(opts.docId); return; }
  if (u.doc && docs.some((d) => d.id === u.doc.id)) { await loadEdDoc(u.doc.id); return; }
  await loadEdDoc(docs[0].id);
}

function renderEdTabs() {
  const host = $('#edTabs'); if (!host) return;
  const u = edUI();
  const docs = edDocsList();
  if (!docs.length) { host.innerHTML = '<span class="ed-tabs-empty">Nincs nyitott dokumentum</span>'; return; }
  host.innerHTML = docs.map((d) => `<button class="ed-tab ${u.doc && u.doc.id === d.id ? 'active' : ''} ${d.dirty ? 'dirty' : ''}" data-ed-doc="${esc(d.id)}" role="tab" title="${esc(d.path || d.name)}${d.dirty ? ' · mentetlen' : ''}">${I('file', 13)}<span class="ed-tab-name truncate">${esc(d.name)}</span>${d.dirty ? '<span class="ed-tab-dot" title="Mentetlen változás">●</span>' : ''}</button>`).join('');
}

function edApplyContent() {
  const u = edUI(); const ta = $('#edText'); if (!ta) return;
  const text = u.doc ? (u.doc.content || '') : '';
  if (ta.value !== text) ta.value = text;
  ta.scrollTop = 0;
  const g = $('#edGutter'); if (g) g.scrollTop = 0;
  edUpdateGutter();
}

function edUpdateGutter() {
  const ta = $('#edText'); const g = $('#edGutter'); if (!ta || !g) return;
  const n = edCountLines(ta.value);
  const cur = ta.value.slice(0, ta.selectionStart || 0).split('\n').length;
  const parts = [];
  for (let i = 1; i <= n; i++) parts.push(`<div class="ed-ln${i === cur ? ' cur' : ''}">${i}</div>`);
  g.innerHTML = parts.join('');
  g.scrollTop = ta.scrollTop;
}

function edIsDirtyLocal() {
  const u = edUI(); const ta = $('#edText');
  if (!u.doc || !ta) return false;
  if (u.doc.path) return ta.value !== (u.doc.saved === null ? '' : u.doc.saved);
  return ta.value.length > 0;
}

function edUpdateCursor() {
  const u = edUI(); const ta = $('#edText'); const st = $('#edStatus'); if (!ta || !st) return;
  const pos = ta.selectionStart || 0;
  const before = ta.value.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  const lines = edCountLines(ta.value);
  const lang = u.doc ? (u.doc.lang || edLangForName(u.doc.name)) : 'Szöveg';
  st.textContent = `Sor ${line}, oszlop ${col} · ${lines} sor · ${ta.value.length} karakter · ${lang}${edIsDirtyLocal() ? ' · módosítva' : ''}`;
  const g = $('#edGutter');
  if (g) $$('.ed-ln.cur', g).forEach((x) => x.classList.remove('cur'));
  const cur = g && g.children[line - 1];
  if (cur) cur.classList.add('cur');
}

function edRefreshDiffBadge() {
  const u = edUI(); const ta = $('#edText'); const badge = $('#edDiffBadge'); if (!badge || !ta || !u.doc) return;
  const base = u.doc.saved === null ? '' : u.doc.saved;
  const st = edDiffStats(edDiffLines(base, ta.value));
  u.stats = st;
  badge.textContent = (st.added || st.removed) ? `+${st.added} −${st.removed}` : '';
  badge.classList.toggle('has', !!(st.added || st.removed));
}

function edRenderDiff() {
  const u = edUI(); const host = $('#edDiff'); if (!host || !u.doc) return;
  const ta = $('#edText');
  const base = u.doc.saved === null ? '' : u.doc.saved;
  const diff = edDiffLines(base, ta ? ta.value : (u.doc.content || ''));
  const st = edDiffStats(diff);
  const head = `<div class="ed-diff-head">${u.doc.saved === null ? 'A dokumentum még nincs mentve a lemezre – az első mentéskor ez a teljes tartalom kerül a fájlba.' : (st.added || st.removed ? `Mentetlen változások a lemezen lévő állapothoz képest: <strong>+${st.added}</strong> sor hozzáadva, <strong>−${st.removed}</strong> sor törölve.` : 'Nincs mentetlen változás.')}</div>`;
  host.innerHTML = head + `<div class="ed-diff-body">${edDiffHtml(diff, { maxRows: 600 })}</div>`;
}

function renderEdDoc() {
  const u = edUI(); const doc = u.doc;
  const ta = $('#edText'); if (!ta) return;
  const tabsHost = $('#edTabs'); if (tabsHost) renderEdTabs();
  if (!doc) {
    ta.disabled = true; ta.value = '';
    const p = $('#edPath'); if (p) p.textContent = 'Nincs megnyitott dokumentum';
    const l = $('#edLang'); if (l) l.textContent = '';
    const d = $('#edDirty'); if (d) d.hidden = true;
    edUpdateGutter(); edUpdateCursor();
    return;
  }
  ta.disabled = false;
  const dirty = edIsDirtyLocal();
  const pathEl = $('#edPath'); if (pathEl) { pathEl.textContent = doc.path || 'Még nincs mentve a lemezre'; pathEl.title = doc.path || ''; pathEl.classList.toggle('unsaved', !doc.path); }
  const langEl = $('#edLang'); if (langEl) langEl.textContent = doc.lang || edLangForName(doc.name);
  const dirtyEl = $('#edDirty'); if (dirtyEl) dirtyEl.hidden = !dirty;
  const undoBtn = $('#edUndoBtn'); if (undoBtn) undoBtn.disabled = !(doc.canUndo || (doc.content || '') !== '');
  const redoBtn = $('#edRedoBtn'); if (redoBtn) redoBtn.disabled = !doc.canRedo;
  const diffBtn = $('#edDiffBtn'); if (diffBtn) diffBtn.classList.toggle('active', u.view === 'diff');
  const code = $('#edCode'); const diff = $('#edDiff');
  if (code) code.hidden = u.view === 'diff';
  if (diff) diff.hidden = u.view !== 'diff';
  if (u.view === 'diff') edRenderDiff();
  edRefreshDiffBadge();
  edUpdateGutter();
  edUpdateCursor();
  edSyncPreviewUI();
  if (u.prev && edCanPrev(doc)) {
    if (u.prevTimer) clearTimeout(u.prevTimer);
    u.prevTimer = setTimeout(() => { u.prevTimer = null; edUpdatePreview(); }, 180);
  } else if (!u.prev) {
    const f = $('#edPrevFrame'); if (f && f.getAttribute('src') && f.getAttribute('src') !== 'about:blank') f.src = 'about:blank';
  }
}

async function loadEdDoc(id) {
  const res = await inv('editor:get', { id });
  if (!res || !res.ok) { toast((res && res.error) || 'A dokumentum nem nyitható meg.', 'error'); return; }
  const u = edUI();
  if (res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  u.doc = res.doc;
  edApplyContent();
  renderEdDoc();
}

async function edSwitchDoc(id) {
  const u = edUI();
  if (u.doc && u.doc.id === id) return;
  await edFlushInput();
  await loadEdDoc(id);
}

async function edCreateDoc({ silent = false } = {}) {
  await edFlushInput();
  const res = await inv('editor:create', { name: 'nincs-nev.txt', content: '' });
  if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült új dokumentumot létrehozni.', 'error'); return; }
  if (res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  const u = edUI();
  u.doc = res.doc; u.view = 'edit';
  edApplyContent();
  renderEdDoc();
  if (!silent) { const ta = $('#edText'); if (ta) ta.focus(); }
}

function edOnInput() {
  const u = edUI(); const ta = $('#edText'); if (!u.doc || !ta) return;
  u.doc.content = ta.value;
  edUpdateGutter();
  edUpdateCursor();
  if (u.diffTimer) clearTimeout(u.diffTimer);
  u.diffTimer = setTimeout(() => { u.diffTimer = null; edRefreshDiffBadge(); if (u.view === 'diff') edRenderDiff(); }, 200);
  if (u.inputTimer) clearTimeout(u.inputTimer);
  u.inputTimer = setTimeout(() => { u.inputTimer = null; edSendInput(); }, 320);
  if (u.prev && edCanPrev(u.doc)) {
    if (u.prevTimer) clearTimeout(u.prevTimer);
    u.prevTimer = setTimeout(() => { u.prevTimer = null; edUpdatePreview(); }, 650);
  }
}

async function edSendInput() {
  const u = edUI(); const ta = $('#edText');
  if (!u.doc || !ta) return { ok: false };
  const res = await inv('editor:input', { id: u.doc.id, content: ta.value });
  if (res && res.ok && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  return res;
}

/** A még el nem küldött gépelés átadása a főfolyamatnak (mentés/undo/újratöltés előtt kötelező). */
async function edFlushInput() {
  const u = edUI();
  if (u.inputTimer) { clearTimeout(u.inputTimer); u.inputTimer = null; await edSendInput(); }
}

async function edUndo() {
  const u = edUI(); if (!u.doc) return;
  await edFlushInput();
  const res = await inv('editor:undo', { id: u.doc.id });
  if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült visszavonni.', 'error'); return; }
  if (res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  if (!res.changed) { toast('Nincs mit visszavonni.'); return; }
  u.doc = res.doc;
  edApplyContent(); renderEdDoc();
}

async function edRedo() {
  const u = edUI(); if (!u.doc) return;
  await edFlushInput();
  const res = await inv('editor:redo', { id: u.doc.id });
  if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült visszaállítani.', 'error'); return; }
  if (res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  if (!res.changed) { toast('Nincs mit visszaállítani.'); return; }
  u.doc = res.doc;
  edApplyContent(); renderEdDoc();
}

function edToggleView() {
  const u = edUI();
  u.view = u.view === 'diff' ? 'edit' : 'diff';
  renderEdDoc();
}

/** Mentés előtti megerősítő ablak: mutatja, mi változott a lemezen lévő állapothoz képest. */
function edConfirmSaveModal(targetPath) {
  return new Promise((resolve) => {
    const u = edUI(); const ta = $('#edText');
    const base = u.doc.saved === null ? '' : u.doc.saved;
    const diff = edDiffLines(base, ta ? ta.value : '');
    const st = edDiffStats(diff);
    openModal(`${modalHeader('Mentés – változások', `Ez fog bekerülni ide: ${targetPath}`)}
      <div class="modal-body">
        <div class="ed-diff-summary"><span class="ed-stat add">+${st.added} sor</span><span class="ed-stat del">−${st.removed} sor</span><span class="ed-stat">${edCountLines(ta ? ta.value : '')} sor összesen</span></div>
        <div class="ed-diff ed-diff-modal"><div class="ed-diff-body">${edDiffHtml(diff, { maxRows: 220 })}</div></div>
        <div class="modal-note">A fájl csak a „Mentés a lemezre” után íródik ki. A visszavonás (Ctrl+Z) ezután is működik.</div>
      </div>
      <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="edConfirmSave">${I('check', 14)} Mentés a lemezre</button></div>`, { wide: true, onClose: () => resolve(false) });
    $('#edConfirmSave').onclick = () => { resolve(true); closeModal(true); };
  });
}

async function edSaveFlow() {
  const u = edUI(); const ta = $('#edText');
  if (!u.doc || !ta || u.saveBusy) return;
  await edFlushInput();
  if (!u.doc.path) { openEdSaveAs(); return; }
  if (!edIsDirtyLocal()) { toast('Nincs mentetlen változás – a fájl naprakész.'); return; }
  u.saveBusy = true;
  try {
    const ok = await edConfirmSaveModal(u.doc.path);
    if (!ok) return;
    await edDoSave({ force: false });
  } finally { u.saveBusy = false; }
}

async function edDoSave({ force = false } = {}) {
  const u = edUI(); if (!u.doc) return;
  const res = await inv('editor:save', { id: u.doc.id, force });
  if (res && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  if (!res || !res.ok) {
    if (res && res.needPath) { openEdSaveAs(); return; }
    if (res && (res.conflict || res.exists)) {
      const ok = await confirmDialog({ title: 'Felülírás megerősítése', message: res.error, confirmLabel: 'Felülírás', danger: true });
      if (ok) await edDoSave({ force: true });
      return;
    }
    toast((res && res.error) || 'A mentés nem sikerült.', 'error');
    return;
  }
  u.doc = res.doc;
  edApplyContent(); renderEdDoc();
  if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
  toast(`Mentve: ${res.doc.path}`, 'ok');
}

/* --------------------------- Mentés másként ablak ------------------------ */

function openEdSaveAs() {
  const u = edUI(); const doc = u.doc; if (!doc) return;
  const dir = state.editor && state.editor.defaultDir ? state.editor.defaultDir : '';
  const def = doc.path || edJoin(dir, doc.name || 'nincs-nev.txt');
  const quick = (state.editor && state.editor.quickDirs) || [];
  openModal(`${modalHeader('Mentés másként', 'Írd be, hová kerüljön a fájl. Bármelyik mappa, bármilyen név és kiterjesztés lehet.')}
    <div class="modal-body">
      <div class="field"><label for="edSavePath">Útvonal és fájlnév</label>
        <input id="edSavePath" class="input" type="text" value="${esc(def)}" spellcheck="false" autocomplete="off" placeholder="pl. ${esc(edJoin(dir, 'jegyzet.md'))}">
        <span class="hint" id="edSaveType"></span></div>
      <div class="ed-quickdirs" id="edQuickDirs">${quick.map((q) => `<button class="btn btn-ghost sm" data-ed-dir="${esc(q.dir)}">${I('folder', 13)} ${esc(q.label)}</button>`).join('')}</div>
      <div class="modal-note">Ha a fájl már létezik, a mentés előtt megerősítést kérünk, és megmutatjuk a változásokat.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="edBrowseBtn">${I('folderOpen', 14)} Tallózás…</button><span class="ed-spacer"></span><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="edSaveGoBtn">${I('check', 14)} Mentés</button></div>`, { medium: true });
  const input = $('#edSavePath');
  const hint = $('#edSaveType');
  const updateHint = () => {
    const v = String(input.value || '').trim();
    const base = edBasename(v) || 'nincs-nev.txt';
    const d = edDirname(v);
    hint.textContent = `Típus a kiterjesztés alapján: ${edLangForName(base)} · Mentés ide: ${d || '(alapértelmezett mappa)'}`;
  };
  updateHint();
  input.addEventListener('input', updateHint);
  $('#edQuickDirs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ed-dir]'); if (!b) return;
    const name = edBasename(input.value) || doc.name || 'nincs-nev.txt';
    input.value = edJoin(b.dataset.edDir, name);
    updateHint(); input.focus();
  });
  $('#edBrowseBtn').addEventListener('click', async () => {
    const r = await inv('editor:pickSave', { id: doc.id });
    if (r && r.ok && !r.canceled && r.path) { input.value = r.path; updateHint(); }
  });
  const go = async () => {
    const target = String(input.value || '').trim();
    if (!target) { toast('Adj meg egy útvonalat vagy fájlnevet.', 'error'); input.focus(); return; }
    await edFlushInput();
    const res = await inv('editor:saveAs', { id: doc.id, path: target, force: false });
    if (res && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
    if (res && res.ok) {
      closeModal(true);
      u.doc = res.doc; u.view = 'edit';
      edApplyContent(); renderEdDoc();
      if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
      toast(`Mentve: ${res.doc.path}`, 'ok');
      return;
    }
    if (res && (res.exists || res.conflict)) {
      const ok = await confirmDialog({ title: 'Felülírás megerősítése', message: res.error, confirmLabel: 'Felülírás', danger: true });
      if (!ok) return;
      const res2 = await inv('editor:saveAs', { id: doc.id, path: target, force: true });
      if (res2 && res2.docs) state.editor = { ...(state.editor || {}), docs: res2.docs };
      if (res2 && res2.ok) {
        closeModal(true);
        u.doc = res2.doc; u.view = 'edit';
        edApplyContent(); renderEdDoc();
        if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
        toast(`Mentve: ${res2.doc.path}`, 'ok');
      } else toast((res2 && res2.error) || 'A mentés nem sikerült.', 'error');
      return;
    }
    toast((res && res.error) || 'A mentés nem sikerült.', 'error');
  };
  $('#edSaveGoBtn').addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
}

/* ------------------------------ Megnyitás ------------------------------- */

function openEdOpen() {
  const dir = state.editor && state.editor.defaultDir ? state.editor.defaultDir : '';
  openModal(`${modalHeader('Fájl megnyitása a szerkesztőben', 'Szöveges fájl a gépről. A megnyitott fájl a szerkesztő egyik lapján jelenik meg.')}
    <div class="modal-body">
      <div class="field"><label for="edOpenPath">Fájl útvonala</label>
        <input id="edOpenPath" class="input" type="text" value="" spellcheck="false" autocomplete="off" placeholder="pl. ${esc(edJoin(dir, 'jegyzet.md'))}"></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="edOpenBrowse">${I('folderOpen', 14)} Tallózás…</button><span class="ed-spacer"></span><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="edOpenGoBtn">${I('folderOpen', 14)} Megnyitás</button></div>`, { medium: true });
  const input = $('#edOpenPath');
  $('#edOpenBrowse').addEventListener('click', async () => {
    const r = await inv('editor:pickOpen');
    if (r && r.ok && !r.canceled && r.path) { input.value = r.path; input.focus(); }
  });
  const go = async () => {
    const target = String(input.value || '').trim();
    if (!target) { toast('Adj meg egy fájlútvonalat.', 'error'); input.focus(); return; }
    const res = await inv('editor:open', { path: target });
    if (res && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
    if (!res || !res.ok) { toast((res && res.error) || 'A fájl nem nyitható meg.', 'error'); return; }
    closeModal(true);
    const u = edUI();
    u.doc = res.doc; u.view = 'edit';
    edApplyContent(); renderEdDoc();
    if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
    toast(res.alreadyOpen ? `Már nyitva van: ${res.doc.name}` : `Megnyitva: ${res.doc.path}`, 'ok');
  };
  $('#edOpenGoBtn').addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
}

async function edReveal() {
  const u = edUI(); if (!u.doc) return;
  const res = await inv('editor:reveal', { id: u.doc.id });
  if (!res || !res.ok) toast((res && res.error) || 'A fájl nem jeleníthető meg.', 'error');
}

async function edReload() {
  const u = edUI(); if (!u.doc) return;
  if (edIsDirtyLocal()) {
    const ok = await confirmDialog({ title: 'Újratöltés a lemezről', message: `A(z) „${u.doc.name}” dokumentumban mentetlen változásaid vannak. Újratöltéskor ezek elvesznek. Folytatod?`, confirmLabel: 'Újratöltés', danger: true });
    if (!ok) return;
  }
  if (u.inputTimer) { clearTimeout(u.inputTimer); u.inputTimer = null; }
  const res = await inv('editor:reload', { id: u.doc.id });
  if (res && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült újratölteni.', 'error'); return; }
  u.doc = res.doc;
  edApplyContent(); renderEdDoc();
  toast('Újratöltve a lemezről.', 'ok');
}

async function edCloseDoc() {
  const u = edUI(); if (!u.doc) return;
  if (edIsDirtyLocal()) {
    const ok = await confirmDialog({ title: 'Dokumentum bezárása', message: `A(z) „${u.doc.name}” dokumentumban mentetlen változások vannak. Bezáráskor ezek elvesznek (ha nem mentetted). Folytatod?`, confirmLabel: 'Bezárás mentés nélkül', danger: true });
    if (!ok) return;
  }
  if (u.inputTimer) { clearTimeout(u.inputTimer); u.inputTimer = null; }
  const res = await inv('editor:close', { id: u.doc.id });
  if (res && res.docs) state.editor = { ...(state.editor || {}), docs: res.docs };
  u.doc = null;
  const docs = edDocsList();
  if (docs.length) await loadEdDoc(docs[0].id);
  else { edApplyContent(); renderEdDoc(); }
  if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
}

/** „AI” gomb: visszavált a beszélgetéshez, és a beviteli mezőbe előkészíti a kérést a nyitott dokumentumról. */
function edAskAi() {
  const u = edUI(); const doc = u.doc;
  if (!doc) return;
  closePanel();
  const input = $('#composerInput');
  if (!input) return;
  const starter = `A(z) „${doc.name}” szerkesztő dokumentumában `;
  input.value = starter;
  input.focus();
  try { input.setSelectionRange(starter.length, starter.length); } catch (_) { /* ignore */ }
  toast('Írd le, mit szerkesszen az AI – csak a szükséges részt fogja módosítani.', 'ok');
}

/* A főfolyamat editor:changed eseménye (AI szerkesztés, mentés, undo/redo, új dokumentum stb.). */
window.__editorChanged = (payload = {}) => {
  if (payload.editor) state.editor = { ...(state.editor || {}), ...payload.editor };
  if (!ui.panelViews || !ui.panelViews.editor) { if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader(); return; }
  const u = edUI();
  const active = !!(u.doc && payload.docId && u.doc.id === payload.docId);
  const contentReasons = ['ai', 'undo', 'redo', 'reload', 'save', 'open', 'create'];
  if (active && payload.doc && contentReasons.includes(payload.reason)) {
    const ta = $('#edText');
    const same = ta && ta.value === payload.doc.content;
    if (!same) { u.doc = payload.doc; edApplyContent(); }
    else u.doc = { ...payload.doc };
    renderEdDoc();
  } else {
    renderEdTabs();
  }
  if (state.panel.open && state.panel.tab === 'editor') renderPanelHeader();
};
