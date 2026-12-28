'use strict';

/* Jegyzetfüzet – Cherry Studio stílusú notebook mappákkal, kedvencekkel, Markdown szerkesztővel */
function notesView() { return ui.panelViews.notes || null; }
function notePrefs() {
  if (!state.notes.preferences) state.notes.preferences = { font: 'sans', fontSize: 15, mode: 'edit' };
  return state.notes.preferences;
}
function selectedNote() { return (state.notes.notes || []).find((n) => n.id === state.notesUI.selectedId) || null; }
function noteFolderName(id) { return (state.notes.folders || []).find((f) => f.id === id)?.name || 'Általános'; }

function buildNotesShell(container) {
  container.innerHTML = `<div class="notes-shell">
    <div class="notes-side">
      <div class="notes-side-top">
        <button class="btn btn-soft btn-sm grow" id="noteNewBtn" title="Új jegyzet (a kiválasztott mappába)">${I('plus', 14)} Új jegyzet</button>
        <button class="icon-btn" id="noteFolderBtn" title="Új mappa">${I('folderPlus', 16)}</button>
      </div>
      <div class="notes-search">${I('search', 13)}<input id="noteSearch" type="search" placeholder="Keresés a jegyzetekben…" autocomplete="off"></div>
      <div class="notes-folders" id="notesFolders"></div>
      <div class="notes-list" id="notesList"></div>
    </div>
    <div class="notes-main" id="notesMain"></div>
  </div>`;
  $('#noteNewBtn', container).addEventListener('click', createNote);
  $('#noteFolderBtn', container).addEventListener('click', createNoteFolder);
  $('#noteSearch', container).addEventListener('input', (e) => { state.notesUI.query = e.target.value.trim().toLowerCase(); renderNotesSide(); });
  $('#notesFolders', container).addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-folder]');
    if (del) {
      e.stopPropagation();
      const f = (state.notes.folders || []).find((x) => x.id === del.dataset.delFolder); if (!f) return;
      const ok = await confirmDialog({ title: 'Mappa törlése', message: `Törlöd a(z) „${f.name}” mappát? A benne lévő jegyzetek megmaradnak, „Általános” alá kerülnek.`, confirmLabel: 'Mappa törlése' });
      if (!ok) return;
      if (state.notesUI.folderId === f.id) state.notesUI.folderId = 'all';
      const res = await inv('notes:folder:delete', f.id);
      if (!res.ok) toast(res.error || 'Nem sikerült törölni a mappát.', 'error');
      return;
    }
    const folder = e.target.closest('[data-note-folder]');
    if (folder) { await flushNoteSave(); state.notesUI.folderId = folder.dataset.noteFolder; renderNotesSide(); pickNoteAfterFilterChange(); }
  });
  $('#notesList', container).addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-note]');
    if (del) { e.stopPropagation(); deleteNote(del.dataset.delNote); return; }
    const item = e.target.closest('[data-note-id]');
    if (item) selectNote(item.dataset.noteId);
  });
}
function activateNotesForPanel(opts = {}) {
  if (state.notesUI.mode === null) state.notesUI.mode = notePrefs().mode || 'edit';
  if (opts.noteId && (state.notes.notes || []).some((n) => n.id === opts.noteId)) state.notesUI.selectedId = opts.noteId;
  refreshNotes();
}
function onNotesChanged(payload = {}) {
  if (payload.notes) state.notes = payload.notes;
  if (state.panel.open && state.panel.tab === 'notes') renderPanelHeader();
  if (!notesView()) return;
  if (payload.action === 'created' && payload.noteId) {
    state.notesUI.selectedId = payload.noteId;
    if (state.notesUI.folderId !== 'all' && state.notesUI.folderId !== 'fav' && state.notesUI.folderId !== 'none') state.notesUI.folderId = 'all';
    if (state.notesUI.query) { state.notesUI.query = ''; const s = $('#noteSearch'); if (s) s.value = ''; }
    renderNotesSide(); renderNotesMain();
    return;
  }
  if (payload.silent) { renderNotesSide(); return; }
  refreshNotes();
}
function noteFiltered() {
  const q = state.notesUI.query;
  const folder = state.notesUI.folderId;
  return (state.notes.notes || []).filter((n) => {
    if (folder === 'fav' && !n.favorite) return false;
    if (folder === 'none' && n.folderId) return false;
    if (folder !== 'all' && folder !== 'fav' && folder !== 'none' && n.folderId !== folder) return false;
    if (q && !(`${n.title} ${n.body}`.toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function pickNoteAfterFilterChange() {
  const list = noteFiltered();
  if (!list.some((n) => n.id === state.notesUI.selectedId)) {
    state.notesUI.selectedId = list[0]?.id || null;
    try { localStorage.setItem('treeai.noteId', state.notesUI.selectedId || ''); } catch (_) { /* ignore */ }
  }
  renderNotesMain();
}
// Egy jegyzet kiválasztása a listából: előbb elmentjük a függőben lévő módosítást,
// majd átváltunk, és újrarajzoljuk a listát és a szerkesztőt.
async function selectNote(id) {
  if (!id || id === state.notesUI.selectedId) return;
  if (!(state.notes.notes || []).some((n) => n.id === id)) return;
  await flushNoteSave();
  state.notesUI.selectedId = id;
  try { localStorage.setItem('treeai.noteId', id); } catch (_) { /* ignore */ }
  refreshNotes();
}
function refreshNotes() {
  if (!notesView()) return;
  const notes = state.notes.notes || [];
  if (state.notesUI.selectedId && !notes.some((n) => n.id === state.notesUI.selectedId)) state.notesUI.selectedId = null;
  if (!state.notesUI.selectedId) {
    const list = noteFiltered();
    state.notesUI.selectedId = list[0]?.id || null;
    try { localStorage.setItem('treeai.noteId', state.notesUI.selectedId || ''); } catch (_) { /* ignore */ }
  }
  const search = $('#noteSearch');
  if (search && document.activeElement !== search) search.value = state.notesUI.query || '';
  renderNotesSide();
  renderNotesMain();
}
function renderNotesSide() {
  const v = notesView(); if (!v) return;
  const foldersEl = $('#notesFolders', v); const listEl = $('#notesList', v);
  if (!foldersEl || !listEl) return;
  const notes = state.notes.notes || []; const folders = state.notes.folders || []; const active = state.notesUI.folderId;
  const count = (fn) => notes.filter(fn).length;
  foldersEl.innerHTML = `
    <button class="nfolder ${active === 'all' ? 'active' : ''}" data-note-folder="all">${I('note', 13)}<span>Minden jegyzet</span><span class="nfolder-count">${notes.length}</span></button>
    <button class="nfolder ${active === 'fav' ? 'active' : ''}" data-note-folder="fav">${I('star', 13)}<span>Kedvencek</span><span class="nfolder-count">${count((n) => n.favorite)}</span></button>
    ${folders.map((f) => `<button class="nfolder ${active === f.id ? 'active' : ''}" data-note-folder="${esc(f.id)}">${I('folder', 13)}<span>${esc(f.name)}</span><span class="nfolder-count">${count((n) => n.folderId === f.id)}</span><button class="nf-del" data-del-folder="${esc(f.id)}" title="Mappa törlése">${I('x', 11)}</button></button>`).join('')}
    <button class="nfolder ${active === 'none' ? 'active' : ''}" data-note-folder="none">${I('file', 13)}<span>Mappa nélkül</span><span class="nfolder-count">${count((n) => !n.folderId)}</span></button>`;
  const list = noteFiltered();
  if (!list.length) {
    listEl.innerHTML = `<div class="collab-empty" style="margin:8px 4px">${notes.length ? 'Ebben a nézetben nincs jegyzet. Válts mappát, vagy töröld a keresést.' : 'Még nincs jegyzet. Hozd létre az elsőt, vagy kérd meg az ügynöködet, hogy írjon egyet.'}</div>`;
    return;
  }
  listEl.innerHTML = list.map((n) => {
    const preview = String(n.body || '').replace(/[#>*_`\-\[\]()!]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
    return `<div class="note-item ${n.id === state.notesUI.selectedId ? 'active' : ''}" data-note-id="${esc(n.id)}">
      <div class="note-item-title">${n.favorite ? I('star', 11) : ''}<span class="truncate">${esc(n.title || 'Névtelen jegyzet')}</span></div>
      <div class="note-item-preview">${esc(preview || 'Üres jegyzet')}</div>
      <div class="note-item-meta"><span>${esc(timeShort(n.updatedAt))}${n.folderId ? ' · ' + esc(noteFolderName(n.folderId)) : ''}</span><button class="note-del" data-del-note="${esc(n.id)}" title="Jegyzet törlése">${I('trash', 12)}</button></div>
    </div>`;
  }).join('');
}
function renderNotesMain() {
  const v = notesView(); if (!v) return;
  const main = $('#notesMain', v); if (!main) return;
  const note = selectedNote();
  if (!note) {
    main.innerHTML = `<div class="notes-empty"><div class="empty-ico">${I('note', 24)}</div><strong>${(state.notes.notes || []).length ? 'Válassz egy jegyzetet' : 'Még üres a jegyzetfüzet'}</strong><span>Írj Markdownban, rendezd mappákba, és csillagozd meg a kedvenceidet. Az ügynökök is írhatnak ide.</span><button class="btn btn-primary btn-sm" id="noteEmptyNew">${I('plus', 14)} Új jegyzet</button></div>`;
    const b = $('#noteEmptyNew', main); if (b) b.addEventListener('click', createNote);
    return;
  }
  const prefs = notePrefs();
  const mode = state.notesUI.mode || prefs.mode || 'edit';
  const font = prefs.font || 'sans';
  const size = Number(prefs.fontSize) || 15;
  const folders = state.notes.folders || [];
  const wordCount = String(note.body || '').trim() ? String(note.body).trim().split(/\s+/).length : 0;
  main.innerHTML = `
    <div class="note-toolbar" id="noteToolbar">
      <button class="tb-btn" data-md="bold" title="Félkövér (Ctrl+B)">${I('bold', 15)}</button>
      <button class="tb-btn" data-md="italic" title="Dőlt">${I('italic', 15)}</button>
      <button class="tb-btn" data-md="heading" title="Címsor">${I('heading', 15)}</button>
      <button class="tb-btn" data-md="list" title="Felsorolás">${I('list', 15)}</button>
      <button class="tb-btn" data-md="ordered" title="Számozott lista">${I('listOrdered', 15)}</button>
      <button class="tb-btn" data-md="quote" title="Idézet">${I('quote', 15)}</button>
      <button class="tb-btn" data-md="code" title="Kód">${I('code', 15)}</button>
      <button class="tb-btn" data-md="link" title="Hivatkozás">${I('link', 15)}</button>
      <span class="tb-sep"></span>
      <button class="tb-btn ${mode === 'edit' ? 'active' : ''}" data-note-mode="edit" title="Szerkesztés">${I('edit', 15)}</button>
      <button class="tb-btn ${mode === 'split' ? 'active' : ''}" data-note-mode="split" title="Osztott nézet">${I('panel', 15)}</button>
      <button class="tb-btn ${mode === 'preview' ? 'active' : ''}" data-note-mode="preview" title="Előnézet">${I('eye', 15)}</button>
      <span class="tb-sep"></span>
      <button class="tb-btn" id="noteFontBtn" title="Betűtípus váltása (talpas / talpatlan)"><span style="font-family:var(--font-serif);font-size:15px;font-weight:600">Aa</span></button>
      <select class="note-select" id="noteSizeSel" title="Betűméret">${[12, 13, 14, 15, 16, 17, 18, 20, 22].map((s) => `<option value="${s}" ${s === size ? 'selected' : ''}>${s} px</option>`).join('')}</select>
      <span class="grow"></span>
      <button class="tb-btn ${note.favorite ? 'active' : ''}" id="noteFavBtn" title="Kedvenc">${I('star', 15)}</button>
      <button class="tb-btn" id="noteExportBtn" title="Mentés .md fájlként">${I('download', 15)}</button>
      <button class="tb-btn" id="noteDeleteBtn" title="Jegyzet törlése">${I('trash', 15)}</button>
    </div>
    <input class="note-title-input" id="noteTitleInput" type="text" value="${esc(note.title || '')}" placeholder="A jegyzet címe…" autocomplete="off">
    <div class="note-editor-wrap ${mode === 'split' ? 'split' : ''}" id="noteEditorWrap" style="--note-size:${size}px">
      <textarea class="note-editor font-${font} ${mode === 'preview' ? 'hidden' : ''}" id="noteEditor" placeholder="Írj ide Markdownban…\n\n# Címsor\n**Félkövér** és *dőlt* szöveg\n- felsorolás\n- [ ] teendő" spellcheck="true">${esc(note.body || '')}</textarea>
      <div class="note-preview font-${font} markdown ${mode === 'edit' ? 'hidden' : ''}" id="notePreview">${MD.render(note.body || '')}</div>
    </div>
    <div class="note-foot">
      <span class="saved-state" id="noteSavedState">${I('check', 12)} Mentve</span>
      <span class="row" style="gap:8px"><span id="noteCounts">${(note.body || '').length} karakter · ${wordCount} szó</span>
      <select class="note-select" id="noteFolderSel" title="Mappa"><option value="">Mappa nélkül</option>${folders.map((f) => `<option value="${esc(f.id)}" ${note.folderId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></span>
    </div>`;
  const titleInput = $('#noteTitleInput', main); const editor = $('#noteEditor', main); const preview = $('#notePreview', main);
  const refreshMeta = () => {
    const body = editor.value;
    if (preview) preview.innerHTML = body.trim() ? MD.render(body) : '<p class="muted">Az előnézet itt jelenik meg…</p>';
    const counts = $('#noteCounts', main);
    if (counts) counts.textContent = `${body.length} karakter · ${body.trim() ? body.trim().split(/\s+/).length : 0} szó`;
  };
  titleInput.addEventListener('input', () => {
    note.title = titleInput.value;
    setNoteSaved('Mentés…');
    scheduleNoteSave({ title: note.title });
    scheduleNoteSideRefresh();
  });
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });
  editor.addEventListener('input', () => {
    note.body = editor.value;
    setNoteSaved('Mentés…');
    refreshMeta();
    scheduleNoteSave({ body: note.body });
    scheduleNoteSideRefresh();
  });
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); applyNoteFormat('bold'); }
    else if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); applyNoteFormat('italic'); }
  });
  $('#noteToolbar', main).addEventListener('click', async (e) => {
    const md = e.target.closest('[data-md]');
    if (md) { applyNoteFormat(md.dataset.md); return; }
    const modeBtn = e.target.closest('[data-note-mode]');
    if (modeBtn) {
      state.notesUI.mode = modeBtn.dataset.noteMode; prefs.mode = state.notesUI.mode;
      await inv('notes:preferences', { mode: state.notesUI.mode });
      renderNotesMain();
      if (state.notesUI.mode !== 'preview') { const ed = $('#noteEditor'); if (ed) { ed.focus(); const len = ed.value.length; try { ed.setSelectionRange(len, len); } catch (_) { /* ignore */ } } }
      return;
    }
    if (e.target.closest('#noteFontBtn')) {
      prefs.font = prefs.font === 'serif' ? 'sans' : 'serif';
      await inv('notes:preferences', { font: prefs.font });
      const ed = $('#noteEditor'); const pv = $('#notePreview');
      for (const el of [ed, pv]) { if (!el) continue; el.classList.remove('font-sans', 'font-serif'); el.classList.add(`font-${prefs.font}`); }
      return;
    }
    if (e.target.closest('#noteFavBtn')) {
      note.favorite = !note.favorite;
      scheduleNoteSave({ favorite: note.favorite });
      renderNotesMain(); renderNotesSide();
      return;
    }
    if (e.target.closest('#noteExportBtn')) { exportCurrentNote(); return; }
    if (e.target.closest('#noteDeleteBtn')) { deleteNote(note.id); return; }
  });
  const sizeSel = $('#noteSizeSel', main);
  sizeSel.addEventListener('change', async () => {
    prefs.fontSize = Number(sizeSel.value) || 15;
    const wrap = $('#noteEditorWrap', main); if (wrap) wrap.style.setProperty('--note-size', `${prefs.fontSize}px`);
    await inv('notes:preferences', { fontSize: prefs.fontSize });
  });
  const folderSel = $('#noteFolderSel', main);
  folderSel.addEventListener('change', () => {
    note.folderId = folderSel.value || null;
    scheduleNoteSave({ folderId: note.folderId });
    renderNotesSide();
  });
  // Ha előnézetben vagyunk, a tartalom azonnal látszódjon.
  if (mode === 'preview' && preview) preview.innerHTML = (note.body || '').trim() ? MD.render(note.body) : '<p class="muted">Az előnézet itt jelenik meg…</p>';
  setNoteSaved('Mentve', true);
}
function setNoteSaved(text, saved = false) {
  const el = $('#noteSavedState'); if (!el) return;
  el.innerHTML = `${saved ? I('check', 12) : `<span class="spin">${I('refresh', 12)}</span>`} ${esc(text)}`;
}
function scheduleNoteSideRefresh() {
  clearTimeout(scheduleNoteSideRefresh.timer);
  scheduleNoteSideRefresh.timer = setTimeout(() => { renderNotesSide(); }, 180);
}
function scheduleNoteSave(patch) {
  const id = state.notesUI.selectedId; if (!id) return;
  if (ui.pendingNote && ui.pendingNote.id !== id) flushNoteSave();
  if (!ui.pendingNote) ui.pendingNote = { id, patch: {} };
  Object.assign(ui.pendingNote.patch, patch);
  clearTimeout(ui.noteSaveTimer);
  ui.noteSaveTimer = setTimeout(() => { flushNoteSave(); }, 550);
}
async function flushNoteSave() {
  clearTimeout(ui.noteSaveTimer);
  const pending = ui.pendingNote; if (!pending) return;
  ui.pendingNote = null;
  const res = await inv('notes:update', { id: pending.id, patch: pending.patch });
  if (!res.ok) { toast(res.error || 'A jegyzet mentése nem sikerült.', 'error'); setNoteSaved('Mentési hiba'); return; }
  if (!ui.pendingNote && state.notesUI.selectedId === pending.id) setNoteSaved('Mentve', true);
}
async function createNote() {
  await flushNoteSave();
  const folder = state.notesUI.folderId;
  const folderId = (folder !== 'all' && folder !== 'fav' && folder !== 'none') ? folder : null;
  const res = await inv('notes:create', { title: 'Névtelen jegyzet', body: '', folderId });
  if (!res.ok) { toast(res.error || 'Nem sikerült jegyzetet létrehozni.', 'error'); return; }
  state.notesUI.selectedId = res.note.id;
  if (state.notesUI.folderId === 'fav') state.notesUI.folderId = 'all';
  if (state.notesUI.query) { state.notesUI.query = ''; const s = $('#noteSearch'); if (s) s.value = ''; }
  try { localStorage.setItem('treeai.noteId', res.note.id); } catch (_) { /* ignore */ }
  renderNotesSide(); renderNotesMain();
  const title = $('#noteTitleInput'); if (title) { title.focus(); title.select(); }
}
async function deleteNote(id) {
  const note = (state.notes.notes || []).find((n) => n.id === id); if (!note) return;
  const ok = await confirmDialog({ title: 'Jegyzet törlése', message: `Törlöd a(z) „${note.title || 'Névtelen jegyzet'}” jegyzetet? Ez nem vonható vissza.`, confirmLabel: 'Törlés' });
  if (!ok) return;
  if (ui.pendingNote && ui.pendingNote.id === id) { clearTimeout(ui.noteSaveTimer); ui.pendingNote = null; }
  const res = await inv('notes:delete', id);
  if (!res.ok) { toast(res.error || 'Nem sikerült törölni.', 'error'); return; }
  state.notes.notes = (state.notes.notes || []).filter((n) => n.id !== id);
  if (state.notesUI.selectedId === id) { state.notesUI.selectedId = noteFiltered()[0]?.id || null; }
  refreshNotes();
}
async function createNoteFolder() {
  const name = await promptDialog({ title: 'Új mappa', label: 'Mappa neve', placeholder: 'pl. Munka, Ötletek', confirmLabel: 'Létrehozás' });
  if (!name) return;
  const res = await inv('notes:folder:create', name);
  if (!res.ok) { toast(res.error || 'Nem sikerült mappát létrehozni.', 'error'); return; }
  state.notesUI.folderId = res.folder.id;
  renderNotesSide(); pickNoteAfterFilterChange();
}
async function exportCurrentNote() {
  const note = selectedNote(); if (!note) return;
  const safe = String(note.title || 'jegyzet').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80) || 'jegyzet';
  const res = await inv('dialog:saveText', { defaultName: `${safe}.md`, content: note.body || '' });
  if (res.ok) toast('A jegyzet elmentve.'); else if (!res.canceled) toast(res.error || 'A mentés nem sikerült.', 'error');
}
function applyNoteFormat(kind) {
  const ta = $('#noteEditor'); if (!ta) return;
  const start = ta.selectionStart; const end = ta.selectionEnd;
  const value = ta.value; const sel = value.slice(start, end);
  let before = ''; let after = ''; let placeholder = 'szöveg'; let lineMode = false;
  switch (kind) {
    case 'bold': before = '**'; after = '**'; placeholder = 'félkövér szöveg'; break;
    case 'italic': before = '*'; after = '*'; placeholder = 'dőlt szöveg'; break;
    case 'heading': before = '## '; lineMode = true; break;
    case 'list': before = '- '; lineMode = true; break;
    case 'ordered': before = '1. '; lineMode = true; break;
    case 'quote': before = '> '; lineMode = true; break;
    case 'code': if (sel.includes('\n')) { before = '```\n'; after = '\n```'; } else { before = '`'; after = '`'; } placeholder = 'kód'; break;
    case 'link': before = '['; after = '](https://)'; placeholder = 'hivatkozás szövege'; break;
    default: return;
  }
  let newValue; let newStart; let newEnd;
  if (lineMode) {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = value.indexOf('\n', end); if (lineEnd < 0) lineEnd = value.length;
    const block = value.slice(lineStart, lineEnd) || placeholder;
    const lines = block.split('\n').map((l) => (l.startsWith(before) ? l : before + l));
    const replaced = lines.join('\n');
    newValue = value.slice(0, lineStart) + replaced + value.slice(lineEnd);
    newStart = lineStart + before.length; newEnd = lineStart + replaced.length;
  } else {
    const inner = sel || placeholder;
    newValue = value.slice(0, start) + before + inner + after + value.slice(end);
    newStart = start + before.length; newEnd = newStart + inner.length;
  }
  ta.value = newValue;
  ta.focus();
  try { ta.setSelectionRange(newStart, newEnd); } catch (_) { /* ignore */ }
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
