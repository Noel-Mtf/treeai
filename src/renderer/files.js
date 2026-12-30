'use strict';

/* Fájlok panel – az ügynök munkaterülete: létrehozott és behúzott fájlok, előnézettel */
function filesView() { return ui.panelViews.files || null; }
function fileDisplayKind(meta) {
  if (!meta) return 'other';
  if (meta.kind === 'dir') return 'dir';
  const ext = String(meta.ext || (meta.name || '').slice((meta.name || '').lastIndexOf('.'))).toLowerCase();
  if (['.md', '.markdown'].includes(ext)) return 'md';
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif'].includes(ext) || meta.kind === 'image') return 'image';
  if (ext === '.pdf' || meta.kind === 'pdf') return 'pdf';
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.html', '.htm', '.css', '.scss', '.py', '.rb', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.cs', '.php', '.sh', '.ps1', '.bat', '.cmd', '.yml', '.yaml', '.toml', '.xml', '.sql', '.svg'].includes(ext)) return 'code';
  if (meta.kind === 'text') return 'text';
  return 'other';
}
function fileIconHtml(meta) {
  const k = fileDisplayKind(meta);
  const name = k === 'dir' ? 'folder' : k === 'image' ? 'image' : k === 'md' ? 'note' : k === 'code' ? 'code' : k === 'pdf' ? 'file' : 'file';
  return `<span class="file-ico ${k}">${I(name, 16)}</span>`;
}
function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}
function buildFilesShell(container) {
  container.innerHTML = `<div class="files-shell">
    <div class="files-col">
      <div class="files-head">
        <button class="icon-btn sm" id="filesAddBtn" title="Fájlok hozzáadása a munkaterületre">${I('filePlus', 15)}</button>
        <button class="icon-btn sm" id="filesRefreshBtn" title="Frissítés">${I('refresh', 14)}</button>
        <span class="files-ws truncate" id="filesWs"></span>
      </div>
      <div class="files-open-row"><button class="btn btn-soft btn-sm files-open-btn" id="filesOpenBtn" title="Fájl megnyitása a TreeAI-val – kép, PDF, dokumentum, táblázat, prezentáció, hang, videó, archívum vagy szöveg/kód">${I('filePlus', 14)}<span>Fájl megnyitása…</span></button></div>
      <div class="opened-files" id="filesOpened"></div>
      <div class="files-list" id="filesList"></div>
      <div class="file-drop" id="filesDrop">${I('upload', 16)}<div><strong>Húzz ide fájlokat</strong><br>ide kerülnek, és az ügynök is látja őket</div></div>
    </div>
    <div class="files-preview" id="filesPreview"></div>
  </div>`;
  $('#filesAddBtn', container).addEventListener('click', pickWorkspaceFiles);
  const openBtn = $('#filesOpenBtn', container);
  if (openBtn) openBtn.addEventListener('click', () => { if (typeof pickAndOpenFiles === 'function') pickAndOpenFiles(); });
  $('#filesRefreshBtn', container).addEventListener('click', () => loadFiles(state.filesUI.agentId, { keepSelection: true }));
  const openedBox = $('#filesOpened', container);
  if (openedBox) {
    openedBox.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-opened-close]');
      if (closeBtn) { e.stopPropagation(); if (typeof openerCloseDoc === 'function') openerCloseDoc(closeBtn.dataset.openedClose, { fromList: true }); return; }
      const edRow = e.target.closest('[data-opened-editor]');
      if (edRow) { openPanel('editor', { docId: edRow.dataset.openedEditor }); return; }
      const opRow = e.target.closest('[data-opened-opener]');
      if (opRow) { if (typeof openerOpenDoc === 'function') openerOpenDoc(opRow.dataset.openedOpener); return; }
    });
  }
  $('#filesList', container).addEventListener('click', (e) => {
    const row = e.target.closest('[data-file-path]'); if (!row) return;
    const meta = (state.filesUI.files || []).find((f) => f.path === row.dataset.filePath);
    if (!meta || meta.kind === 'dir') return;
    selectFile(meta.path);
  });
  const drop = $('#filesDrop', container);
  if (drop) {
    drop.addEventListener('click', pickWorkspaceFiles);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault(); e.stopPropagation(); drop.classList.remove('drag');
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length) await importDroppedFiles(files, { toComposer: false });
    });
  }
}
async function activateFilesForPanel(opts = {}) {
  if (typeof refreshOpenedFiles === 'function') await refreshOpenedFiles();
  if (opts.openDocId && typeof openerOpenDoc === 'function') { await openerOpenDoc(opts.openDocId); }
  let agentId = opts.agentId;
  if (!agentId || !(state.agents || []).some((a) => a.id === agentId)) agentId = workspaceAgentIdForSelection();
  if (!agentId) agentId = (state.agents || [])[0]?.id;
  if (!agentId) return;
  state.filesUI.agentId = agentId;
  await loadFiles(agentId, { keepSelection: false });
  if (opts.openDocId) return;
  if (opts.path) await selectFile(opts.path);
  else if (state.filesUI.selected) renderFilesPreview();
}
async function loadFiles(agentId, { keepSelection = false } = {}) {
  if (!agentId) return;
  state.filesUI.agentId = agentId;
  if (!keepSelection) { state.filesUI.selected = null; state.filesUI.file = null; }
  state.filesUI.loading = true;
  renderFilesList();
  const res = await inv('files:list', agentId);
  if (state.filesUI.agentId !== agentId) return;
  state.filesUI.loading = false;
  if (!res.ok) { state.filesUI.files = []; toast(res.error || 'Nem sikerült listázni a fájlokat.', 'error'); renderFilesList(); renderFilesPreview(); return; }
  state.filesUI.files = res.files || [];
  state.filesUI.workspace = res.workspace || '';
  if (state.filesUI.selected && !state.filesUI.files.some((f) => f.path === state.filesUI.selected)) {
    state.filesUI.selected = null; state.filesUI.file = null;
  }
  renderFilesList();
  if (state.filesUI.selected && !state.filesUI.file) renderFilesPreview();
  else if (state.filesUI.file) renderFilesPreview();
}
function renderFilesList() {
  const v = filesView(); if (!v) return;
  const list = $('#filesList', v); const ws = $('#filesWs', v);
  if (!list) return;
  if (typeof renderOpenedFiles === 'function') renderOpenedFiles();
  const agent = (state.agents || []).find((a) => a.id === state.filesUI.agentId);
  if (ws) ws.textContent = agent ? `${agent.emoji || ''} ${agent.name}` : '';
  if (state.filesUI.loading && !(state.filesUI.files || []).length) {
    list.innerHTML = `<div class="collab-empty">Betöltés…</div>`; return;
  }
  const files = state.filesUI.files || [];
  if (!files.length) {
    list.innerHTML = `<div class="collab-empty" style="margin:10px 4px">Még nincs fájl ezen a munkaterületen. Az ügynök által készített fájlok itt jelennek meg, vagy húzz ide fájlokat.</div>`;
    return;
  }
  list.innerHTML = files.map((f) => `<div class="file-row ${state.filesUI.selected === f.path ? 'active' : ''} ${f.kind === 'dir' ? 'dir' : ''}" data-file-path="${esc(f.path)}" title="${esc(f.path)}">
      ${fileIconHtml(f)}
      <div class="file-meta"><div class="file-name truncate">${esc(f.name)}</div><div class="file-sub truncate">${esc(f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : 'munkaterület')} · ${formatBytes(f.size)}</div></div>
    </div>`).join('');
}
async function selectFile(relPath) {
  const v = filesView(); if (!v) return;
  state.filesUI.selected = relPath;
  renderFilesList();
  const seq = ++state.filesUI.readSeq;
  state.filesUI.file = { path: relPath, loading: true };
  renderFilesPreview();
  const res = await inv('files:read', { agentId: state.filesUI.agentId, path: relPath });
  if (seq !== state.filesUI.readSeq || state.filesUI.selected !== relPath) return;
  if (!res.ok) {
    state.filesUI.file = { path: relPath, error: res.error || 'A fájl nem olvasható.' };
    renderFilesPreview(); return;
  }
  state.filesUI.file = res;
  renderFilesPreview();
}
function renderFilesPreview() {
  const v = filesView(); if (!v) return;
  const box = $('#filesPreview', v); if (!box) return;
  const f = state.filesUI.file;
  if (!f) {
    const agent = (state.agents || []).find((a) => a.id === state.filesUI.agentId);
    box.innerHTML = `<div class="files-empty-preview">${I('folderOpen', 26)}<strong>${agent ? esc(agent.name) + ' munkaterülete' : 'Munkaterület'}</strong><span>Válassz egy fájlt a bal oldalon az előnézethez. Az ügynök itt megnyitja, amit készített vagy talált.</span><span class="muted" style="font-size:11.5px">${esc(state.filesUI.workspace || '')}</span></div>`;
    return;
  }
  if (f.loading) { box.innerHTML = `<div class="files-empty-preview">${I('refresh', 22)}<span>Betöltés…</span></div>`; return; }
  if (f.error) { box.innerHTML = `<div class="files-empty-preview">${I('alert', 24)}<strong>Nem sikerült megnyitni</strong><span>${esc(f.error)}</span></div>`; return; }
  const meta = { ...f, ...(f.meta || {}) }; const kind = fileDisplayKind(meta);
  let body = '';
  if (f.dataUrl) {
    if (kind === 'pdf') body = `<iframe class="pdf-frame" src="${f.dataUrl}" title="${esc(meta.name)}"></iframe>`;
    else body = `<div class="file-image-wrap"><img src="${f.dataUrl}" alt="${esc(meta.name)}" /></div>`;
  } else if (kind === 'md') {
    body = `<div class="md-preview">${MD.render(f.text || '')}</div>`;
  } else if (typeof f.text === 'string') {
    body = `<pre class="file-code"><code>${esc(f.text)}</code></pre>`;
  } else {
    body = `<div class="files-empty-preview">${I('file', 24)}<strong>Ez a fájltípus nem jeleníthető meg itt</strong><span>Nyisd meg a géped alapértelmezett programjával.</span></div>`;
  }
  box.innerHTML = `
    <div class="files-preview-head">
      <span class="file-badge">${esc((meta.ext || kind).replace('.', '').toUpperCase() || 'FÁJL')}</span>
      <div class="files-preview-title truncate" title="${esc(f.path || meta.name)}">${esc(meta.name || f.path || '')}</div>
      <div class="files-preview-actions">
        ${f.abs ? `<button class="btn btn-soft btn-sm" data-file-action="treeai" title="Megnyitás a TreeAI nézetében vagy szerkesztőjében (0.3.4)">${I('external', 13)} Megnyitás</button>` : ''}
        <button class="icon-btn sm" data-file-action="open" title="Megnyitás külső programmal">${I('external', 15)}</button>
        <button class="icon-btn sm" data-file-action="reveal" title="Megjelenítés mappában">${I('folderOpen', 15)}</button>
        <button class="icon-btn sm" data-file-action="delete" title="Törlés">${I('trash', 15)}</button>
      </div>
    </div>
    <div class="files-preview-body">${body}</div>`;
  try { if (window.TreeMarkdown && window.TreeMarkdown.enhance) window.TreeMarkdown.enhance(box); } catch (_) { /* ignore */ }
  box.querySelectorAll('[data-file-action]').forEach((btn) => btn.addEventListener('click', async () => {
    const act = btn.dataset.fileAction; const path = f.path;
    if (act === 'open') { const r = await inv('files:open', { agentId: state.filesUI.agentId, path }); if (!r.ok) toast(r.error || 'Nem sikerült megnyitni.', 'error'); }
    else if (act === 'treeai') { if (f.abs && typeof openFileInTreeAI === 'function') openFileInTreeAI(f.abs); else toast('A fájl útvonala nem érhető el.', 'error'); }
    else if (act === 'reveal') { const r = await inv('files:reveal', { agentId: state.filesUI.agentId, path }); if (!r.ok) toast(r.error || 'Nem sikerült megjeleníteni.', 'error'); }
    else if (act === 'delete') {
      const ok = await confirmDialog({ title: 'Fájl törlése', message: `Törlöd a(z) „${meta.name}” fájlt a munkaterületről?`, confirmLabel: 'Törlés' });
      if (!ok) return;
      const r = await inv('files:delete', { agentId: state.filesUI.agentId, path });
      if (!r.ok) { toast(r.error || 'Nem sikerült törölni.', 'error'); return; }
      state.filesUI.files = (state.filesUI.files || []).filter((x) => x.path !== path);
      if (state.filesUI.selected === path) { state.filesUI.selected = null; state.filesUI.file = null; }
      renderFilesList(); renderFilesPreview(); toast('Fájl törölve.');
    }
  }));
}
async function pickWorkspaceFiles() {
  const agentId = state.filesUI.agentId; if (!agentId) return;
  const res = await inv('files:pick', agentId);
  if (!res.ok) { toast(res.error || 'Nem sikerült fájlt hozzáadni.', 'error'); return; }
  const files = res.files || [];
  if (!files.length) return;
  await loadFiles(agentId, { keepSelection: true });
  if (files[0]?.path) await selectFile(files[0].path);
  toast(files.length === 1 ? 'Fájl hozzáadva.' : `${files.length} fájl hozzáadva.`);
}
async function importDroppedFiles(files, { toComposer = false } = {}) {
  const list = Array.from(files || []); if (!list.length) return;
  if (toComposer) {
    const conv = state.conversation; if (!conv) return;
    const arr = ui.attachments.get(conv.id) || [];
    let added = 0;
    for (const file of list) {
      const p = file.treeaiPath || file.path;
      if (!p) continue;
      arr.push({ name: file.name, path: p, size: file.size || 0, kind: (file.type || '').startsWith('image/') ? 'image' : 'file' });
      added++;
    }
    if (added) {
      ui.attachments.set(conv.id, arr); renderComposer();
      if (state.settings.autoOpenPanel !== false) openPanel('files', { agentId: workspaceAgentIdForSelection() });
      toast(added === 1 ? 'Fájl a beszélgetéshez csatolva.' : `${added} fájl csatolva.`);
    }
    return;
  }
  const agentId = workspaceAgentIdForSelection() || state.filesUI.agentId || (state.agents || [])[0]?.id;
  if (!agentId) { toast('Nincs ügynök, amelynek a munkaterületére tehetnénk a fájlt.', 'error'); return; }
  let last = null; let count = 0;
  for (const file of list) {
    try {
      const buf = await file.arrayBuffer();
      const res = await inv('files:importBuffer', { agentId, name: file.name || 'fajl', data: new Uint8Array(buf) });
      if (res.ok) { last = res.file; count++; } else toast(res.error || `A(z) ${file.name} nem importálható.`, 'error');
    } catch (err) { toast(`A(z) ${file.name} beolvasása nem sikerült.`, 'error'); }
  }
  if (!count) return;
  toast(count === 1 ? 'Fájl a munkaterületre mentve.' : `${count} fájl a munkaterületre mentve.`);
  if (state.settings.autoOpenPanel !== false || state.panel.open) openPanel('files', { agentId, path: last?.path });
  else if (state.panel.open && state.panel.tab === 'files') { await loadFiles(agentId, { keepSelection: false }); if (last?.path) await selectFile(last.path); }
}
