'use strict';

/* Jegyzetfüzet – Cherry Studio stílusú notebook mappákkal, kedvencekkel és WYSIWYG szerkesztővel.
 * A jegyzetbe mindig közvetlenül az előnézetbe írunk (formázottan, mint egy normál jegyzetbe);
 * a Markdown eszköztár a kijelölt szöveget alakítja át, a mentés pedig Markdownként történik. */
function notesView() { return ui.panelViews.notes || null; }
function notePrefs() {
  if (!state.notes.preferences) state.notes.preferences = { font: 'sans', fontSize: 15, mode: 'wysiwyg' };
  if (!state.notes.preferences.mode) state.notes.preferences.mode = 'wysiwyg';
  return state.notes.preferences;
}
function selectedNote() { return (state.notes.notes || []).find((n) => n.id === state.notesUI.selectedId) || null; }
function noteFolderName(id) { return (state.notes.folders || []).find((f) => f.id === id)?.name || 'Általános'; }
/* 0.3.3 – a jegyzetpanel kis szinkronsávja: állapot (kikapcsolva / utolsó szinkron / hiba) és egy gomb
 * a mostani szinkronhoz, illetve a beállításhoz. A jegyzet tartalma titkosítva megy felhőbe,
 * a kód a titkos tárolóban van; a nem tartalmi metadata látható lehet. */
function renderNotesSyncBar() {
  const v = notesView(); if (!v) return;
  const bar = $('#notesSyncBar', v); if (!bar) return;
  const s = (state.settings && state.settings.sync) || {};
  const ready = !!s.enabled && !!s.hasCode;
  let text = 'Felhőszinkron kikapcsolva';
  let dot = '';
  if (ready) {
    if (s.syncing) { text = 'Szinkron folyamatban…'; dot = 'ok'; }
    else if (s.lastError) { text = 'Szinkronhiba – nézd meg a beállításokat'; dot = 'err'; }
    else if (s.lastSyncAt) { text = 'Szinkron: ' + timeShort(new Date(Number(s.lastSyncAt)).toISOString()); dot = 'ok'; }
    else { text = 'Még nem volt szinkron'; }
  } else if (s.enabled && !s.hasCode) { text = 'Add meg a szinkronkódot'; }
  bar.innerHTML = `<span class="notes-sync-dot ${dot}"></span><span class="notes-sync-text ${dot === 'err' ? 'err' : ''}" title="${esc(s.lastError || text)}">${esc(text)}</span><button class="icon-btn" id="notesSyncBarBtn" title="${ready ? 'Szinkron most' : 'Felhőszinkron beállítása'}">${I(ready ? 'refresh' : 'settings', 13)}</button>`;
}
async function notesSyncNow(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await inv('notesSync:now');
    if (res && res.status) state.settings.sync = { ...(state.settings.sync || {}), ...res.status };
    if (res && res.ok) {
      if (res.pushed || res.pulled || res.removed) toast(`Jegyzet-szinkron kész: felküldve ${res.pushed || 0}, letöltve ${res.pulled || 0}, törölve ${res.removed || 0}.`);
      else toast('A jegyzetek már szinkronban vannak.');
    } else {
      toast((res && (res.error || (res.status && res.status.lastError))) || 'A szinkron nem sikerült.', 'error');
    }
  } finally {
    renderNotesSyncBar();
  }
}

function buildNotesShell(container) {
  container.innerHTML = `<div class="notes-shell">
    <div class="notes-side">
      <div class="notes-side-top">
        <button class="btn btn-soft btn-sm grow" id="noteNewBtn" title="Új jegyzet (a kiválasztott mappába)">${I('plus', 14)} Új jegyzet</button>
        <button class="icon-btn" id="noteFolderBtn" title="Új mappa">${I('folderPlus', 16)}</button>
      </div>
      <div class="notes-sync-bar" id="notesSyncBar"></div>
      <div class="notes-search">${I('search', 13)}<input id="noteSearch" type="search" placeholder="Keresés a jegyzetekben…" autocomplete="off"></div>
      <div class="notes-folders" id="notesFolders"></div>
      <div class="notes-list" id="notesList"></div>
    </div>
    <div class="notes-main" id="notesMain"></div>
  </div>`;
  $('#noteNewBtn', container).addEventListener('click', createNote);
  $('#noteFolderBtn', container).addEventListener('click', createNoteFolder);
  $('#notesSyncBar', container).addEventListener('click', (e) => {
    const btn = e.target.closest('#notesSyncBarBtn');
    if (!btn) return;
    const s = (state.settings && state.settings.sync) || {};
    if (s.enabled && s.hasCode) notesSyncNow(btn);
    else if (typeof openSettings === 'function') openSettings('data');
  });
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
  state.notesUI.mode = 'wysiwyg';
  notePrefs().mode = 'wysiwyg';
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
  // Ha épp van mentésre váró módosítás (pl. gépelés közben érkezett frissítés az ügynöktől),
  // ne veszítsük el: a helyi, még nem mentett mezőket ráírjuk a frissen érkezett jegyzetre.
  const pend = ui.pendingNote;
  if (pend) {
    const pn = notes.find((n) => n.id === pend.id);
    if (pn) Object.assign(pn, pend.patch);
  }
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
  renderNotesSyncBar();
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
    main.innerHTML = `<div class="notes-empty"><div class="empty-ico">${I('note', 24)}</div><strong>${(state.notes.notes || []).length ? 'Válassz egy jegyzetet' : 'Még üres a jegyzetfüzet'}</strong><span>Írj közvetlenül a jegyzetbe, és formázd a fenti eszköztárral. Rendezd mappákba, csillagozd meg a kedvenceidet – az ügynökök is írhatnak ide.</span><button class="btn btn-primary btn-sm" id="noteEmptyNew">${I('plus', 14)} Új jegyzet</button></div>`;
    const b = $('#noteEmptyNew', main); if (b) b.addEventListener('click', createNote);
    return;
  }
  const prefs = notePrefs();
  const font = prefs.font || 'sans';
  const size = Number(prefs.fontSize) || 15;
  const folders = state.notes.folders || [];
  const wordCount = String(note.body || '').trim() ? String(note.body).trim().split(/\s+/).length : 0;
  main.innerHTML = `
    <div class="note-toolbar" id="noteToolbar">
      <button class="tb-btn" data-md="bold" title="Félkövér (Ctrl+B)">${I('bold', 15)}</button>
      <button class="tb-btn" data-md="italic" title="Dőlt (Ctrl+I)">${I('italic', 15)}</button>
      <button class="tb-btn" data-md="heading" title="Címsor">${I('heading', 15)}</button>
      <button class="tb-btn" data-md="list" title="Felsorolás">${I('list', 15)}</button>
      <button class="tb-btn" data-md="ordered" title="Számozott lista">${I('listOrdered', 15)}</button>
      <button class="tb-btn" data-md="quote" title="Idézet">${I('quote', 15)}</button>
      <button class="tb-btn" data-md="code" title="Kód">${I('code', 15)}</button>
      <button class="tb-btn" data-md="link" title="Hivatkozás">${I('link', 15)}</button>
      <span class="tb-sep"></span>
      <button class="tb-btn" id="noteFontBtn" title="Betűtípus váltása (talpas / talpatlan)"><span style="font-family:var(--font-serif);font-size:15px;font-weight:600">Aa</span></button>
      <select class="note-select" id="noteSizeSel" title="Betűméret">${[12, 13, 14, 15, 16, 17, 18, 20, 22].map((s) => `<option value="${s}" ${s === size ? 'selected' : ''}>${s} px</option>`).join('')}</select>
      <span class="grow"></span>
      <button class="tb-btn ${note.favorite ? 'active' : ''}" id="noteFavBtn" title="Kedvenc">${I('star', 15)}</button>
      <button class="tb-btn" id="noteShareBtn" title="Megosztás / továbbítás ügynöknek (Bit, Byte)">${I('send', 15)}</button>
      <button class="tb-btn" id="noteExportBtn" title="Mentés .md fájlként">${I('download', 15)}</button>
      <button class="tb-btn" id="noteDeleteBtn" title="Jegyzet törlése">${I('trash', 15)}</button>
    </div>
    <input class="note-title-input" id="noteTitleInput" type="text" value="${esc(note.title || '')}" placeholder="A jegyzet címe…" autocomplete="off">
    <div class="note-editor-wrap" id="noteEditorWrap" style="--note-size:${size}px">
      <div class="note-editor note-wysiwyg font-${font} markdown" id="noteEditor" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" aria-label="Jegyzet szövege" data-placeholder="Írj ide… A fenti eszköztárral formázhatod a kijelölt szöveget.">${MD.render(note.body || '')}</div>
    </div>
    <div class="note-foot">
      <span class="saved-state" id="noteSavedState">${I('check', 12)} Mentve</span>
      <span class="row" style="gap:8px"><span id="noteCounts">${(note.body || '').length} karakter · ${wordCount} szó</span>
      <select class="note-select" id="noteFolderSel" title="Mappa"><option value="">Mappa nélkül</option>${folders.map((f) => `<option value="${esc(f.id)}" ${note.folderId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></span>
    </div>`;
  const titleInput = $('#noteTitleInput', main);
  const editor = $('#noteEditor', main);
  const toolbar = $('#noteToolbar', main);
  noteSelRange = null;
  const refreshMeta = () => {
    const body = note.body || '';
    const counts = $('#noteCounts', main);
    if (counts) counts.textContent = `${body.length} karakter · ${body.trim() ? body.trim().split(/\s+/).length : 0} szó`;
    editor.classList.toggle('is-empty', !(editor.textContent || '').trim() && !editor.querySelector('img, hr, table, pre, .md-chart'));
  };
  refreshMeta();
  titleInput.addEventListener('input', () => {
    note.title = titleInput.value;
    setNoteSaved('Mentés…');
    scheduleNoteSave({ title: note.title });
    scheduleNoteSideRefresh();
  });
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });
  // A jegyzetbe közvetlenül, formázottan írunk: minden módosításnál Markdownná alakítjuk a tartalmat.
  editor.addEventListener('input', () => {
    note.body = noteDomToMarkdown(editor);
    setNoteSaved('Mentés…');
    refreshMeta();
    scheduleNoteSave({ body: note.body });
    scheduleNoteSideRefresh();
  });
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); applyNoteFormat('bold'); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); applyNoteFormat('italic'); }
  });
  // Beillesztésnél csak a sima szöveget vesszük át, hogy ne kerüljön idegen HTML a jegyzetbe.
  editor.addEventListener('paste', (e) => {
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    document.execCommand('insertText', false, text);
  });
  editor.addEventListener('drop', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) return; e.preventDefault(); });
  // A toolbar gombjai ne vegyék el a fókuszt és a kijelölést a jegyzettől.
  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  toolbar.addEventListener('click', async (e) => {
    const md = e.target.closest('[data-md]');
    if (md) { applyNoteFormat(md.dataset.md); return; }
    if (e.target.closest('#noteFontBtn')) {
      prefs.font = prefs.font === 'serif' ? 'sans' : 'serif';
      await inv('notes:preferences', { font: prefs.font });
      editor.classList.remove('font-sans', 'font-serif'); editor.classList.add(`font-${prefs.font}`);
      return;
    }
    if (e.target.closest('#noteFavBtn')) {
      note.favorite = !note.favorite;
      scheduleNoteSave({ favorite: note.favorite });
      renderNotesMain(); renderNotesSide();
      return;
    }
    if (e.target.closest('#noteShareBtn')) {
      await flushNoteSave();
      if (!window.TreeShare) { toast('A megosztás nem érhető el.', 'error'); return; }
      const md = `${note.title ? `# ${note.title}\n\n` : ''}${note.body || ''}`.trim();
      window.TreeShare.openShareModal({ text: md, source: 'note', label: `Jegyzet: ${note.title || 'Névtelen jegyzet'}` });
      return;
    }
    if (e.target.closest('#noteExportBtn')) { await flushNoteSave(); exportCurrentNote(); return; }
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
/* ------------------- WYSIWYG jegyzet: DOM → Markdown --------------------- */
// A contenteditable jegyzet tartalmát Markdownná alakítjuk, hogy a mentés és az
// ügynökök (note_read / note_update) ugyanazt a Markdown szöveget lássák.
const NOTE_BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR', 'SECTION', 'ARTICLE', 'FIGURE']);
function noteEscapeText(text) {
  let s = String(text == null ? '' : text);
  s = s.replace(/\\/g, '\\\\').replace(/([`*_\[\]~|])/g, '\\$1');
  // Sor eleji Markdown-jelölők (címsor, idézet, lista, vízszintes vonal) escape-elése.
  s = s.replace(/(^|\n)([ \t]*)([#>+\-])(?=[ \t])/g, '$1$2\\$3');
  s = s.replace(/(^|\n)([ \t]*)(\d+)([.)])(?=[ \t])/g, '$1$2$3\\$4');
  return s;
}
function noteInlineNode(node) {
  if (!node) return '';
  if (node.nodeType === 3) return noteEscapeText(node.nodeValue);
  if (node.nodeType !== 1) return '';
  const tag = node.tagName;
  if (tag === 'BR') return '\n';
  if (tag === 'STRONG' || tag === 'B') { const inner = noteInlineChildren(node); return inner ? `**${inner}**` : ''; }
  if (tag === 'EM' || tag === 'I') { const inner = noteInlineChildren(node); return inner ? `*${inner}*` : ''; }
  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') { const inner = noteInlineChildren(node); return inner ? `~~${inner}~~` : ''; }
  if (tag === 'CODE') { const t = node.textContent || ''; return t ? '`' + t + '`' : ''; }
  if (tag === 'A') { const href = node.getAttribute('href') || ''; const inner = noteInlineChildren(node) || noteEscapeText(href); return `[${inner}](${href})`; }
  if (tag === 'IMG') return `![${noteEscapeText(node.getAttribute('alt') || '')}](${node.getAttribute('src') || ''})`;
  if (tag === 'INPUT') return '';
  return noteInlineChildren(node);
}
function noteInlineChildren(parent) {
  let out = '';
  for (const child of Array.from(parent.childNodes)) out += noteInlineNode(child);
  return out;
}
function noteChildrenToBlocks(parent) {
  const blocks = [];
  let buf = '';
  const flush = () => { const t = buf.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); if (t) blocks.push(t); buf = ''; };
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) { buf += noteEscapeText(child.nodeValue); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName;
    if (NOTE_BLOCK_TAGS.has(tag) || child.classList.contains('md-chart')) {
      flush();
      const md = noteBlockToMarkdown(child);
      if (md !== null && md !== undefined && String(md).trim() !== '') blocks.push(String(md).replace(/^\n+|\n+$/g, ''));
      continue;
    }
    buf += noteInlineNode(child);
  }
  flush();
  return blocks;
}
function noteBlockToMarkdown(el) {
  const tag = el.tagName;
  if (el.classList && el.classList.contains('md-chart')) return el.getAttribute('data-md-src') || '';
  if (tag === 'HR') return '---';
  if (/^H[1-6]$/.test(tag)) {
    const lvl = Math.min(4, Number(tag[1]));
    const t = noteInlineChildren(el).replace(/\n+/g, ' ').trim();
    return t ? `${'#'.repeat(lvl)} ${t}` : '';
  }
  if (tag === 'UL' || tag === 'OL') {
    const items = [];
    let n = 0;
    for (const li of Array.from(el.children)) {
      if (li.tagName !== 'LI') continue;
      n += 1;
      let prefix = tag === 'OL' ? `${n}. ` : '- ';
      let inner;
      if (li.classList.contains('md-task')) {
        const cb = li.querySelector('input[type="checkbox"]');
        const span = li.querySelector('span');
        prefix += cb && cb.checked ? '[x] ' : '[ ] ';
        inner = span ? noteInlineChildren(span) : noteInlineChildren(li).replace(/^\s+/, '');
      } else {
        inner = noteChildrenToBlocks(li).join('\n');
      }
      const lines = inner.split('\n');
      items.push(lines.map((l, i) => (i === 0 ? prefix + l : ' '.repeat(prefix.length) + l)).join('\n'));
    }
    return items.join('\n');
  }
  if (tag === 'BLOCKQUOTE') {
    const inner = noteChildrenToBlocks(el).join('\n\n');
    if (!inner.trim()) return '';
    return inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
  }
  if (tag === 'PRE') {
    const codeEl = el.querySelector('code');
    const text = (codeEl ? codeEl.textContent : el.textContent) || '';
    const langEl = el.querySelector('.md-code-lang');
    let lang = langEl ? (langEl.textContent || '').trim() : '';
    if (lang === 'kód') lang = '';
    return '```' + lang + '\n' + text.replace(/\n+$/, '') + '\n```';
  }
  if (tag === 'TABLE') {
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((c) => noteInlineChildren(c).replace(/\n+/g, ' ').trim()));
    if (!rows.length) return '';
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const pad = (r) => { const x = r.slice(0, width); while (x.length < width) x.push(''); return `| ${x.join(' | ')} |`; };
    return [pad(rows[0]), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.slice(1).map(pad)].join('\n');
  }
  return noteChildrenToBlocks(el).join('\n\n');
}
function noteDomToMarkdown(root) { return noteChildrenToBlocks(root).join('\n\n'); }

/* ---------------- WYSIWYG jegyzet: kijelölés és eszköztár ----------------- */
let noteSelRange = null;
document.addEventListener('selectionchange', () => {
  const ed = document.getElementById('noteEditor');
  if (!ed) { noteSelRange = null; return; }
  const sel = window.getSelection();
  if (sel && sel.rangeCount && ed.contains(sel.anchorNode) && ed.contains(sel.focusNode)) noteSelRange = sel.getRangeAt(0).cloneRange();
});
function noteActiveRange(ed) {
  const sel = window.getSelection();
  if (!sel) return null;
  if (sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer)) return sel.getRangeAt(0);
  if (noteSelRange && ed.contains(noteSelRange.commonAncestorContainer)) {
    sel.removeAllRanges(); sel.addRange(noteSelRange);
    return sel.getRangeAt(0);
  }
  return null;
}
function noteTopBlock(ed, node) {
  let n = node && node.nodeType === 3 ? node.parentNode : node;
  while (n && n.parentNode && n.parentNode !== ed) n = n.parentNode;
  return n && n.parentNode === ed ? n : null;
}
function noteClosestTag(ed, node, tag) {
  let n = node && node.nodeType === 3 ? node.parentNode : node;
  while (n && n !== ed) { if (n.nodeType === 1 && n.tagName === tag) return n; n = n.parentNode; }
  return null;
}
function notePlaceCaret(node, atEnd = true) {
  const sel = window.getSelection(); if (!sel) return;
  const r = document.createRange();
  if (node.nodeType === 3) { r.setStart(node, atEnd ? node.nodeValue.length : 0); r.collapse(true); }
  else if (atEnd) { r.setStartAfter(node); r.collapse(true); }
  else { r.setStart(node, 0); r.collapse(true); }
  sel.removeAllRanges(); sel.addRange(r);
}
function noteSelectNode(node) {
  const sel = window.getSelection(); if (!sel) return;
  const r = document.createRange(); r.selectNodeContents(node);
  sel.removeAllRanges(); sel.addRange(r);
}
function noteWrapInline(range, tag, placeholder) {
  const el = document.createElement(tag);
  if (range.collapsed) { el.textContent = placeholder; range.insertNode(el); noteSelectNode(el); return; }
  try { range.surroundContents(el); } catch (_) { el.appendChild(range.extractContents()); range.insertNode(el); }
  noteSelectNode(el);
}
// A Markdown eszköztár: a kijelölt szöveget alakítja át (a jegyzet a tartalom, nem a Markdown forrás).
async function applyNoteFormat(kind) {
  const ed = $('#noteEditor'); if (!ed) return;
  let range = noteActiveRange(ed);
  // A kijelölést megőrizzük a fókuszváltáson (pl. a hivatkozás-bekérő ablak) át is.
  const keep = range ? range.cloneRange() : null;
  if (document.activeElement !== ed) { try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); } }
  if (keep && ed.contains(keep.commonAncestorContainer)) {
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(keep); range = s.getRangeAt(0);
  }
  if (!range) {
    range = document.createRange(); range.selectNodeContents(ed); range.collapse(false);
    const s0 = window.getSelection(); s0.removeAllRanges(); s0.addRange(range);
  }
  const sel = window.getSelection();
  const done = () => {
    noteSelRange = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    ed.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (kind === 'link') {
    const saved = range.cloneRange();
    const url = await promptDialog({ title: 'Hivatkozás', label: 'Cím (URL)', value: 'https://', placeholder: 'https://pelda.hu', confirmLabel: 'Beszúrás' });
    if (!url) return;
    ed.focus();
    if (!ed.contains(saved.commonAncestorContainer)) return;
    const s1 = window.getSelection(); s1.removeAllRanges(); s1.addRange(saved);
    range = s1.getRangeAt(0);
    const a = document.createElement('a');
    a.setAttribute('href', url.trim());
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noreferrer');
    a.textContent = range.toString() || url.trim();
    range.deleteContents();
    range.insertNode(a);
    notePlaceCaret(a, true);
    done();
    return;
  }
  if (kind === 'bold' || kind === 'italic') {
    document.execCommand('styleWithCSS', false, false);
    const ok = document.execCommand(kind === 'bold' ? 'bold' : 'italic', false, null);
    if (!ok) noteWrapInline(range, kind === 'bold' ? 'strong' : 'em', kind === 'bold' ? 'félkövér szöveg' : 'dőlt szöveg');
    done();
    return;
  }
  if (kind === 'heading') {
    const block = noteTopBlock(ed, range.startContainer);
    const isHeading = !!(block && /^H[1-4]$/.test(block.tagName));
    document.execCommand('formatBlock', false, isHeading ? 'p' : 'h2');
    done();
    return;
  }
  if (kind === 'quote') {
    const block = noteTopBlock(ed, range.startContainer);
    const isQuote = !!(block && block.tagName === 'BLOCKQUOTE');
    document.execCommand('formatBlock', false, isQuote ? 'p' : 'blockquote');
    done();
    return;
  }
  if (kind === 'list' || kind === 'ordered') {
    document.execCommand(kind === 'list' ? 'insertUnorderedList' : 'insertOrderedList', false, null);
    done();
    return;
  }
  if (kind === 'code') {
    const existing = noteClosestTag(ed, range.commonAncestorContainer, 'CODE');
    if (existing) {
      const text = document.createTextNode(existing.textContent || '');
      existing.parentNode.replaceChild(text, existing);
      notePlaceCaret(text, true);
      done();
      return;
    }
    if (range.collapsed) {
      const code = document.createElement('code');
      code.textContent = 'kód';
      range.insertNode(code);
      noteSelectNode(code);
      done();
      return;
    }
    const text = range.toString();
    if (text.includes('\n')) {
      const pre = document.createElement('pre');
      pre.className = 'md-code';
      const code = document.createElement('code');
      code.textContent = text;
      pre.appendChild(code);
      range.deleteContents();
      range.insertNode(pre);
      notePlaceCaret(pre, true);
      done();
      return;
    }
    const code = document.createElement('code');
    try { range.surroundContents(code); } catch (_) { code.appendChild(range.extractContents()); range.insertNode(code); }
    noteSelectNode(code);
    done();
    return;
  }
}
