'use strict';

/* Fájlok panel (0.3.9): projektek (a gép mappái) és az ügynök munkaterülete, igazi mappafával.
 * A fájl megnyitása típus szerint történik (openTreeAIFile): szöveg/kód → Szövegszerkesztő panel,
 * kép → Kép megnyitó, videó → Videó megnyitó, hang → Hanglejátszó (mind a Fájlok panelen),
 * PDF/Word/táblázat/diák/archívum → a Fájlmegnyitó megfelelő nézete. Ugyanezt az útvonalat használja
 * az AI open_file eszköze is (RPC: files:openInTreeAI). */
function filesView() { return ui.panelViews.files || null; }
function filesUI() {
  const f = state.filesUI;
  if (!f.expanded) f.expanded = new Set();
  if (!Array.isArray(f.projects)) f.projects = [];
  if (f.activeProjectId === undefined) f.activeProjectId = null;
  if (f.tree === undefined) f.tree = null;
  if (f.query === undefined) f.query = '';
  if (f.inPanel === undefined) f.inPanel = null;
  if (f.projectsLoaded === undefined) f.projectsLoaded = false;
  return f;
}
const FT_KIND_BY_EXT = {
  txt: 'text', log: 'text', md: 'md', markdown: 'md', json: 'code', xml: 'code', yaml: 'code', yml: 'code', toml: 'code', ini: 'code',
  js: 'code', mjs: 'code', cjs: 'code', ts: 'code', jsx: 'code', tsx: 'code', css: 'code', scss: 'code', html: 'code', htm: 'code', vue: 'code', svelte: 'code',
  py: 'code', kt: 'code', java: 'code', c: 'code', cpp: 'code', h: 'code', cs: 'code', go: 'code', rs: 'code', php: 'code', rb: 'code', sh: 'code', bat: 'code', ps1: 'code', sql: 'code',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', bmp: 'image', ico: 'image', avif: 'image', svg: 'image',
  pdf: 'pdf',
  docx: 'doc', doc: 'doc', rtf: 'doc', odt: 'doc',
  xlsx: 'sheet', xls: 'sheet', csv: 'sheet', tsv: 'sheet',
  pptx: 'slides',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio', aac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', avi: 'video', mkv: 'video', ogv: 'video', m4v: 'video',
  zip: 'archive', rar: 'archive', '7z': 'archive'
};
function ftKindOf(name, fallback) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const k = ext ? FT_KIND_BY_EXT[ext[1]] : null;
  if (k) return k;
  if (fallback === 'dir') return 'dir';
  if (fallback === 'image') return 'image';
  if (fallback === 'pdf') return 'pdf';
  if (fallback === 'text') return 'text';
  return 'other';
}
function ftIcon(kind, open) {
  const name = kind === 'dir' ? (open ? 'folderOpen' : 'folder') : kind === 'image' ? 'image' : kind === 'md' ? 'note' : kind === 'code' ? 'code' : kind === 'pdf' ? 'file' : kind === 'video' ? 'play' : kind === 'audio' ? 'volume' : kind === 'archive' ? 'layers' : kind === 'sheet' ? 'chart' : kind === 'doc' ? 'note' : kind === 'slides' ? 'monitor' : 'file';
  return `<span class="ft-ico k-${kind}">${I(name, 15)}</span>`;
}
function filesSep() { return (state.filesUI.workspace || '').includes('\\') || state.platform === 'win32' ? '\\' : '/'; }
function joinAbs(dir, rel) {
  const sep = String(dir || '').includes('\\') ? '\\' : '/';
  return String(dir || '').replace(/[\\/]+$/, '') + sep + String(rel || '').replace(/[\\/]+/g, sep).replace(new RegExp('^\\' + sep + '+'), '');
}
function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}
function ftSort(nodes) {
  nodes.sort((a, b) => (Number(b.dir) - Number(a.dir)) || String(a.name).localeCompare(String(b.name), 'hu'));
  for (const n of nodes) if (n.dir && n.children) ftSort(n.children);
  return nodes;
}
/* Az ügynök munkaterületének lapos listájából mappafa. */
function workspaceTree(files, workspace) {
  const root = { name: 'Munkaterület', rel: '', path: workspace, dir: true, children: [], map: new Map() };
  const ensureDir = (rel) => {
    const parts = rel.split('/').filter(Boolean);
    let cur = root; let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      let node = cur.map.get(acc);
      if (!node) { node = { name: part, rel: acc, path: joinAbs(workspace, acc), dir: true, children: [], map: new Map() }; cur.map.set(acc, node); cur.children.push(node); }
      cur = node;
    }
    return cur;
  };
  for (const f of files || []) {
    const rel = String(f.path || f.name || '').replace(/\\/g, '/');
    if (!rel) continue;
    if (f.kind === 'dir') { ensureDir(rel); continue; }
    const i = rel.lastIndexOf('/');
    const parent = ensureDir(i >= 0 ? rel.slice(0, i) : '');
    parent.children.push({ name: f.name || rel.slice(i + 1), rel, path: joinAbs(workspace, rel), dir: false, size: f.size, kind: ftKindOf(f.name || rel, f.kind), ext: f.ext || '' });
  }
  ftSort(root.children);
  return root;
}

function buildFilesShell(container) {
  container.innerHTML = `<div class="files-shell">
    <div class="files-col">
      <div class="files-head">
        <button class="icon-btn sm" id="filesAddBtn" title="Fájlok hozzáadása a munkaterületre">${I('filePlus', 15)}</button>
        <button class="btn btn-soft btn-sm files-newproj" id="filesNewProjBtn" title="Projekt mappa hozzáadása a gépről (több projekt is lehet, a fülekkel lehet váltani)">${I('folderPlus', 13)}<span>Projekt</span></button>
        <button class="icon-btn sm" id="filesRefreshBtn" title="Frissítés">${I('refresh', 14)}</button>
        <span class="files-ws truncate" id="filesWs"></span>
      </div>
      <div class="files-projects" id="filesProjects" role="tablist" aria-label="Projektek"></div>
      <div class="files-search"><span class="files-search-ico">${I('search', 13)}</span><input class="input files-search-input" id="filesSearch" type="search" placeholder="Keresés a fájlokban…" autocomplete="off"></div>
      <div class="files-open-row"><button class="btn btn-soft btn-sm files-open-btn" id="filesOpenBtn" title="Fájl megnyitása a TreeAI-val – kép, PDF, dokumentum, táblázat, prezentáció, hang, videó, archívum vagy szöveg/kód">${I('filePlus', 14)}<span>Fájl megnyitása…</span></button></div>
      <div class="opened-files" id="filesOpened"></div>
      <div class="files-list files-tree" id="filesList" role="tree" aria-label="Mappafa"></div>
      <div class="file-drop" id="filesDrop">${I('upload', 16)}<div><strong>Húzz ide fájlokat</strong><br>ide kerülnek, és az ügynök is látja őket</div></div>
    </div>
    <div class="files-preview" id="filesPreview"></div>
  </div>`;
  $('#filesAddBtn', container).addEventListener('click', pickWorkspaceFiles);
  const newProj = $('#filesNewProjBtn', container);
  if (newProj) newProj.addEventListener('click', addProjectFromDialog);
  const openBtn = $('#filesOpenBtn', container);
  if (openBtn) openBtn.addEventListener('click', () => { if (typeof pickAndOpenFiles === 'function') pickAndOpenFiles(); });
  $('#filesRefreshBtn', container).addEventListener('click', () => refreshFilesView({ keepSelection: true }));
  const search = $('#filesSearch', container);
  if (search) search.addEventListener('input', () => { filesUI().query = search.value.trim(); renderFilesList(); });
  const projBar = $('#filesProjects', container);
  if (projBar) projBar.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-proj-remove]');
    if (rm) {
      e.stopPropagation();
      const id = rm.dataset.projRemove;
      const p = filesUI().projects.find((x) => x.id === id);
      const ok = await confirmDialog({ title: 'Projekt eltávolítása', message: `Eltávolítod a(z) „${p ? p.name : id}” projektet a listából? (A mappa és a fájlok a gépen megmaradnak.)`, confirmLabel: 'Eltávolítás' });
      if (!ok) return;
      await inv('projects:remove', { id });
      if (filesUI().activeProjectId === id) filesUI().activeProjectId = null;
      await initFilesProjects();
      await refreshFilesView();
      return;
    }
    const chip = e.target.closest('[data-proj]');
    if (chip) await switchProject(chip.dataset.proj === 'workspace' ? null : chip.dataset.proj);
  });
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
    const row = e.target.closest('[data-tree-path]'); if (!row) return;
    const rel = row.dataset.treePath;
    if (row.dataset.treeDir === '1') { toggleTreeDir(rel); return; }
    const node = findTreeNode(rel);
    if (!node) return;
    openTreeNode(node);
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

/* ------------------------------ projektek -------------------------------- */
async function initFilesProjects() {
  const f = filesUI();
  const res = await inv('projects:list');
  if (res && res.ok) { f.projects = res.projects || []; f.activeProjectId = res.activeId || null; }
  f.projectsLoaded = true;
  renderProjectsBar();
}
function renderProjectsBar() {
  const v = filesView(); if (!v) return;
  const bar = $('#filesProjects', v); if (!bar) return;
  const f = filesUI();
  const agent = (state.agents || []).find((a) => a.id === f.agentId);
  const chips = [];
  chips.push(`<button class="files-proj-chip ${!f.activeProjectId ? 'active' : ''}" data-proj="workspace" role="tab" aria-selected="${!f.activeProjectId}" title="Az ügynök munkaterülete (${esc(agent ? agent.name : 'munkaterület')})">${I('folderOpen', 13)}<span class="truncate">Munkaterület</span></button>`);
  for (const p of f.projects) {
    chips.push(`<button class="files-proj-chip ${f.activeProjectId === p.id ? 'active' : ''} ${p.exists ? '' : 'missing'}" data-proj="${esc(p.id)}" role="tab" aria-selected="${f.activeProjectId === p.id}" title="${esc(p.path)}${p.exists ? '' : ' (a mappa nem található)'}">${I('folder', 13)}<span class="truncate">${esc(p.name)}</span><span class="files-proj-x" data-proj-remove="${esc(p.id)}" title="Projekt eltávolítása a listából" role="button" aria-label="${esc(p.name)} eltávolítása">${I('x', 11)}</span></button>`);
  }
  bar.innerHTML = chips.join('');
}
/** 0.3.9: a főfolyamat jelezte, hogy a projektek listája változott – a projektsáv és a fa frissül. */
async function onProjectsChanged(st) {
  const f = filesUI();
  let res = st && Array.isArray(st.projects) ? { ok: true, projects: st.projects, activeId: st.activeId || null } : null;
  if (!res) { try { res = await inv('projects:list'); } catch (_) { res = null; } }
  if (res && res.ok) { f.projects = res.projects || []; f.activeProjectId = res.activeId || null; }
  f.projectsLoaded = true;
  renderProjectsBar();
  if (f.agentId && state.panel.open && state.panel.tab === 'files') await refreshFilesView({ keepSelection: true });
}
async function addProjectFromDialog() {
  const res = await inv('projects:add');
  if (!res || res.canceled) return;
  if (!res.ok) { toast(res.error || 'Nem sikerült a projektet hozzáadni.', 'error'); return; }
  await initFilesProjects();
  if (res.project) await switchProject(res.project.id);
  toast(res.existed ? `A projekt már a listában volt: ${res.project.name}` : `Projekt hozzáadva: ${res.project.name}`, 'ok');
}
async function switchProject(id) {
  const f = filesUI();
  await inv('projects:setActive', { id: id || null });
  f.activeProjectId = id || null;
  f.selected = null; f.file = null; f.inPanel = null; f.query = '';
  f.expanded = new Set();
  const s = filesView() && $('#filesSearch', filesView()); if (s) s.value = '';
  renderProjectsBar();
  await loadActiveView();
  renderFilesPreview();
}
async function loadActiveView({ keepSelection = false } = {}) {
  const f = filesUI();
  if (f.activeProjectId) return loadProjectTree(f.activeProjectId);
  return loadFiles(f.agentId, { keepSelection });
}
async function loadProjectTree(id) {
  const f = filesUI();
  f.loading = true;
  if (!f.tree || f.tree.projectId !== id) { f.tree = { projectId: id, root: '', children: [] }; }
  renderFilesList();
  const res = await inv('projects:tree', { id, maxDepth: 6, maxEntries: 1500 });
  f.loading = false;
  if (!res || !res.ok) {
    f.tree = { projectId: id, root: '', children: [], error: (res && res.error) || 'A projekt mappája nem olvasható.' };
    renderFilesList(); return;
  }
  f.tree = { projectId: id, root: res.root, children: ftSort(res.children || []), truncated: !!res.truncated, project: res.project };
  const p = f.projects.find((x) => x.id === id);
  if (p && res.project) { p.name = res.project.name; p.path = res.project.path; }
  renderFilesList();
}
function currentTree() {
  const f = filesUI();
  if (f.activeProjectId) return f.tree && f.tree.projectId === f.activeProjectId ? f.tree : null;
  return f.tree && f.tree.workspace ? f.tree : null;
}
function findTreeNode(rel) {
  const t = currentTree(); if (!t) return null;
  let found = null;
  const walk = (nodes) => { for (const n of nodes || []) { if (found) return; if (n.rel === rel) { found = n; return; } if (n.dir) walk(n.children); } };
  walk(t.children);
  return found;
}
function expandAncestors(rel) {
  const f = filesUI();
  const parts = String(rel || '').split('/'); let acc = '';
  for (let i = 0; i < parts.length - 1; i++) { acc = acc ? `${acc}/${parts[i]}` : parts[i]; f.expanded.add(acc); }
}
function toggleTreeDir(rel) {
  const f = filesUI();
  if (f.expanded.has(rel)) f.expanded.delete(rel); else f.expanded.add(rel);
  renderFilesList();
}

async function activateFilesForPanel(opts = {}) {
  if (typeof refreshOpenedFiles === 'function') await refreshOpenedFiles();
  let agentId = opts.agentId;
  if (!agentId || !(state.agents || []).some((a) => a.id === agentId)) agentId = workspaceAgentIdForSelection();
  if (!agentId) agentId = (state.agents || [])[0]?.id;
  if (!agentId) return;
  const f = filesUI();
  f.agentId = agentId;
  if (!f.projectsLoaded) await initFilesProjects();
  renderProjectsBar();
  if (opts.openDocId && typeof openerOpenDoc === 'function') { await openerOpenDoc(opts.openDocId); }
  if (opts.inPanel) {
    f.inPanel = { ...opts.inPanel, zoom: 1 };
    renderFilesPreview();
    return;
  }
  if (opts.path) {
    // Egy konkrét fájl megnyitása a panelen: a fájl mappáját tartalmazó projektet választjuk (ha van ilyen).
    const abs = String(opts.path);
    const isAbs = /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(abs);
    if (!isAbs) {
      // A munkaterület (ügynök) fájlja: ha épp egy projekt van kiválasztva, visszaváltunk a munkaterületre.
      if (f.activeProjectId !== null) { await inv('projects:setActive', { id: null }); f.activeProjectId = null; f.expanded = new Set(); renderProjectsBar(); }
      await loadActiveView();
      const relW = abs.replace(/\\/g, '/').replace(/^\/+/, '');
      expandAncestors(relW);
      await selectFile(relW);
      return;
    }
    const proj = f.projects.find((p) => p.exists && abs.toLowerCase().startsWith(String(p.path).toLowerCase().replace(/[\\/]+$/, '') + (p.path.includes('\\') ? '\\' : '/')));
    if (proj && f.activeProjectId !== proj.id) {
      await inv('projects:setActive', { id: proj.id });
      f.activeProjectId = proj.id;
      f.expanded = new Set();
      renderProjectsBar();
    }
    await loadActiveView();
    const rel = proj ? abs.slice(String(proj.path).replace(/[\\/]+$/, '').length + 1).replace(/\\/g, '/') : null;
    if (rel) {
      expandAncestors(rel);
      f.selected = rel;
      const node = findTreeNode(rel);
      if (node) { f.inPanel = null; renderFilesList(); await openTreeNode(node, { forcePanel: true }); return; }
    }
    renderFilesList();
    return;
  }
  await loadActiveView();
  if (!opts.keepSelection && f.selected && !f.inPanel) renderFilesPreview();
}
async function refreshFilesView({ keepSelection = true } = {}) {
  const f = filesUI();
  if (!f.agentId) return;
  if (f.activeProjectId) await loadProjectTree(f.activeProjectId);
  else await loadFiles(f.agentId, { keepSelection });
  if (f.inPanel) renderFilesPreview();
}
async function loadFiles(agentId, { keepSelection = false } = {}) {
  if (!agentId) return;
  const f = filesUI();
  f.agentId = agentId;
  if (!keepSelection) { f.selected = null; f.file = null; }
  f.loading = true;
  renderFilesList();
  const res = await inv('files:list', agentId);
  if (f.agentId !== agentId) return;
  f.loading = false;
  if (!res.ok) { f.files = []; f.tree = { workspace: true, root: '', children: [] }; toast(res.error || 'Nem sikerült listázni a fájlokat.', 'error'); renderFilesList(); renderFilesPreview(); return; }
  f.files = res.files || [];
  f.workspace = res.workspace || '';
  f.tree = { workspace: true, root: f.workspace, children: workspaceTree(f.files, f.workspace).children };
  if (f.selected && !f.files.some((x) => x.path === f.selected)) { f.selected = null; f.file = null; }
  renderFilesList();
  if (f.selected && !f.file) renderFilesPreview();
  else if (f.file) renderFilesPreview();
}
function renderTreeRows(nodes, depth, out, query) {
  const f = filesUI();
  for (const n of nodes || []) {
    if (n.dir) {
      const open = f.expanded.has(n.rel);
      out.push(`<div class="ft-row dir ${open ? 'open' : ''}" role="treeitem" aria-expanded="${open}" data-tree-path="${esc(n.rel)}" data-tree-dir="1" title="${esc(n.rel)}" style="padding-left:${6 + depth * 14}px">
        <span class="ft-caret">${open ? '▾' : '▸'}</span>${ftIcon('dir', open)}<span class="ft-name truncate">${esc(n.name)}</span><span class="ft-count">${(n.children || []).length || ''}</span>
      </div>`);
      if (open) renderTreeRows(n.children || [], depth + 1, out, query);
    } else {
      out.push(`<div class="ft-row file ${f.selected === n.rel ? 'active' : ''}" role="treeitem" data-tree-path="${esc(n.rel)}" data-tree-kind="${esc(n.kind)}" title="${esc(n.rel)}" style="padding-left:${6 + depth * 14 + 14}px">
        ${ftIcon(n.kind, false)}<span class="ft-name truncate">${esc(n.name)}</span><span class="ft-size">${n.size != null ? formatBytes(n.size) : ''}</span>
      </div>`);
    }
  }
}
function collectMatches(nodes, query, out) {
  for (const n of nodes || []) {
    if (n.dir) collectMatches(n.children, query, out);
    else if (String(n.name).toLowerCase().includes(query) || String(n.rel).toLowerCase().includes(query)) out.push(n);
  }
}
function renderFilesList() {
  const v = filesView(); if (!v) return;
  const f = filesUI();
  const list = $('#filesList', v); const ws = $('#filesWs', v);
  if (!list) return;
  if (typeof renderOpenedFiles === 'function') renderOpenedFiles();
  const agent = (state.agents || []).find((a) => a.id === f.agentId);
  const proj = f.activeProjectId ? f.projects.find((p) => p.id === f.activeProjectId) : null;
  if (ws) ws.textContent = proj ? proj.path : (agent ? `${agent.emoji || ''} ${agent.name}` : '');
  renderProjectsBar();
  if (f.loading && !currentTree()) { list.innerHTML = `<div class="collab-empty">Betöltés…</div>`; return; }
  const t = currentTree();
  if (!t) { list.innerHTML = `<div class="collab-empty">Betöltés…</div>`; return; }
  if (t.error) { list.innerHTML = `<div class="collab-empty" style="margin:10px 4px">${esc(t.error)}</div>`; return; }
  const q = String(f.query || '').toLowerCase();
  const out = [];
  if (q) {
    const matches = [];
    collectMatches(t.children, q, matches);
    if (!matches.length) { list.innerHTML = `<div class="collab-empty" style="margin:10px 4px">Nincs találat a(z) „${esc(f.query)}” keresésre.</div>`; return; }
    for (const n of matches.slice(0, 300)) {
      out.push(`<div class="ft-row file ${f.selected === n.rel ? 'active' : ''}" role="treeitem" data-tree-path="${esc(n.rel)}" data-tree-kind="${esc(n.kind)}" title="${esc(n.rel)}" style="padding-left:8px">
        ${ftIcon(n.kind, false)}<span class="ft-name truncate">${esc(n.name)}<span class="ft-sub"> · ${esc(n.rel.includes('/') ? n.rel.slice(0, n.rel.lastIndexOf('/')) : '')}</span></span><span class="ft-size">${n.size != null ? formatBytes(n.size) : ''}</span>
      </div>`);
    }
    list.innerHTML = out.join('');
    return;
  }
  renderTreeRows(t.children, 0, out, q);
  if (!out.length) {
    list.innerHTML = `<div class="collab-empty" style="margin:10px 4px">${proj ? 'Ez a projekt mappa üres.' : 'Még nincs fájl a munkaterületen. Az ügynök által készített fájlok itt jelennek meg, vagy húzz ide fájlokat.'}</div>`;
    return;
  }
  if (t.truncated) out.push(`<div class="ft-more">… a lista csonkolva (túl sok bejegyzés)</div>`);
  list.innerHTML = out.join('');
}

/* ------------------------- típus szerinti megnyitás ---------------------- */
/* Mindenhonnan ez az útvonal nyitja a fájlt: a mappafából, a chatből és az AI open_file eszközéből is. */
async function openTreeAIFile(absPath, { silent = false } = {}) {
  const f = filesUI();
  const res = await inv('opener:openPath', { path: absPath });
  if (!res || !res.ok) {
    const msg = (res && res.error) || 'A fájl nem nyitható meg a TreeAI-ban.';
    if (!silent) toast(msg, 'error');
    return { ok: false, error: msg, where: null };
  }
  if (typeof refreshOpenedFiles === 'function') await refreshOpenedFiles();
  // 0.4.2: .treedocs / .treeslides – a stúdió importálta, a TreeDocs / TreeSlides szerkesztő nyílik meg.
  if (res.kind === 'studio' && res.studioId) {
    const sk = res.studioKind === 'slides' ? 'slides' : 'docs';
    if (typeof window.__studiosOpen === 'function') window.__studiosOpen(sk, res.studioId);
    else openPanel(sk, { id: res.studioId });
    return { ok: true, where: sk === 'slides' ? 'TreeSlides szerkesztő' : 'TreeDocs szerkesztő', kind: 'studio', studioId: res.studioId };
  }
  if (res.editor && res.doc) {
    openPanel('editor', { docId: res.doc.id });
    return { ok: true, where: 'Szövegszerkesztő', editor: true, docId: res.doc.id, kind: 'text' };
  }
  const doc = res.doc || {};
  const kind = doc.kind;
  if (['image', 'video', 'audio'].includes(kind)) {
    f.inPanel = { path: doc.path || absPath, name: doc.name || String(absPath).split(/[\\/]/).pop(), kind, docId: doc.id, zoom: 1 };
    openPanel('files', { agentId: f.agentId, inPanel: f.inPanel });
    const where = kind === 'image' ? 'Kép megnyitó (Fájlok panel)' : kind === 'video' ? 'Videó megnyitó (Fájlok panel)' : 'Hanglejátszó (Fájlok panel)';
    return { ok: true, where, docId: doc.id, kind };
  }
  const where = { pdf: 'PDF nézet', document: 'Word/dokumentum szerkesztő', spreadsheet: 'Táblázat nézet', presentation: 'Diák nézet', archive: 'Archívum-szerkesztő' }[kind] || 'Fájlmegnyitó';
  if (typeof openerOpenDoc === 'function') await openerOpenDoc(doc.id);
  return { ok: true, where, docId: doc.id, kind };
}
async function openTreeNode(node, { forcePanel = false } = {}) {
  const f = filesUI();
  if (!node || node.dir) return;
  f.selected = node.rel;
  f.inPanel = null;
  renderFilesList();
  const res = await openTreeAIFile(node.path, { silent: true });
  if (!res.ok) {
    // Ha nem nyitható meg a megfelelő nézetben, a Fájlok panelen megpróbáljuk előnézetben megmutatni.
    if (typeof selectWorkspaceFile === 'function') { /* workspace fájl */ }
    f.error = res.error; renderFilesPreview(); toast(res.error, 'error');
  }
}

/* ------------------------------- előnézet -------------------------------- */
async function selectFile(relPath) {
  const v = filesView(); if (!v) return;
  const f = filesUI();
  f.selected = relPath; f.inPanel = null;
  renderFilesList();
  const seq = ++f.readSeq;
  f.file = { path: relPath, loading: true };
  renderFilesPreview();
  const res = await inv('files:read', { agentId: f.agentId, path: relPath });
  if (seq !== f.readSeq || f.selected !== relPath) return;
  if (!res.ok) { f.file = { path: relPath, error: res.error || 'A fájl nem olvasható.' }; renderFilesPreview(); return; }
  f.file = res;
  renderFilesPreview();
}
function renderFilesPreview() {
  const v = filesView(); if (!v) return;
  const box = $('#filesPreview', v); if (!box) return;
  const f = filesUI();
  if (f.inPanel) { renderInPanelViewer(box, f.inPanel); return; }
  const file = f.file;
  if (!file) {
    const proj = f.activeProjectId ? f.projects.find((p) => p.id === f.activeProjectId) : null;
    const agent = (state.agents || []).find((a) => a.id === f.agentId);
    box.innerHTML = `<div class="files-empty-preview">${I('folderOpen', 26)}<strong>${proj ? esc(proj.name) : (agent ? esc(agent.name) + ' munkaterülete' : 'Munkaterület')}</strong><span>Válassz egy fájlt a mappafában: szöveg és kód a Szövegszerkesztőben nyílik meg, a kép, videó és hang itt a Fájlok panelen, a PDF, Word, táblázat és archívum a saját nézetében.</span><span class="muted" style="font-size:11.5px">${esc(proj ? proj.path : (f.workspace || ''))}</span></div>`;
    return;
  }
  if (file.loading) { box.innerHTML = `<div class="files-empty-preview">${I('refresh', 22)}<span>Betöltés…</span></div>`; return; }
  if (file.error) { box.innerHTML = `<div class="files-empty-preview">${I('alert', 24)}<strong>Nem sikerült megnyitni</strong><span>${esc(file.error)}</span></div>`; return; }
  const meta = { ...file, ...(file.meta || {}) }; const kind = ftKindOf(meta.name, meta.kind);
  let body = '';
  if (file.dataUrl) {
    if (kind === 'pdf') body = `<iframe class="pdf-frame" src="${file.dataUrl}" title="${esc(meta.name)}"></iframe>`;
    else body = `<div class="file-image-wrap"><img src="${file.dataUrl}" alt="${esc(meta.name)}" /></div>`;
  } else if (kind === 'md') {
    body = `<div class="md-preview">${MD.render(file.text || '')}</div>`;
  } else if (typeof file.text === 'string') {
    body = `<pre class="file-code"><code>${esc(file.text)}</code></pre>`;
  } else {
    body = `<div class="files-empty-preview">${I('file', 24)}<strong>Ez a fájltípus nem jeleníthető meg itt</strong><span>Nyisd meg a TreeAI megnyitójával vagy a géped alapértelmezett programjával.</span></div>`;
  }
  box.innerHTML = `
    <div class="files-preview-head">
      <span class="file-badge">${esc((meta.ext || kind).replace('.', '').toUpperCase() || 'FÁJL')}</span>
      <div class="files-preview-title truncate" title="${esc(file.path || meta.name)}">${esc(meta.name || file.path || '')}</div>
      <div class="files-preview-actions">
        ${file.abs ? `<button class="btn btn-soft btn-sm" data-file-action="treeai" title="Megnyitás a megfelelő nézetben (szöveg → szerkesztő, kép → festő, PDF → PDF nézet stb.)">${I('external', 13)} Megnyitás</button>` : ''}
        <button class="icon-btn sm" data-file-action="open" title="Megnyitás külső programmal">${I('external', 15)}</button>
        <button class="icon-btn sm" data-file-action="reveal" title="Megjelenítés mappában">${I('folderOpen', 15)}</button>
        <button class="icon-btn sm" data-file-action="delete" title="Törlés">${I('trash', 15)}</button>
      </div>
    </div>
    <div class="files-preview-body">${body}</div>`;
  try { if (window.TreeMarkdown && window.TreeMarkdown.enhance) window.TreeMarkdown.enhance(box); } catch (_) { /* ignore */ }
  box.querySelectorAll('[data-file-action]').forEach((btn) => btn.addEventListener('click', async () => {
    const act = btn.dataset.fileAction; const path = file.path;
    if (act === 'open') { const r = await inv('files:open', { agentId: f.agentId, path }); if (!r.ok) toast(r.error || 'Nem sikerült megnyitni.', 'error'); }
    else if (act === 'treeai') { if (file.abs && typeof openTreeAIFile === 'function') openTreeAIFile(file.abs); else toast('A fájl útvonala nem érhető el.', 'error'); }
    else if (act === 'reveal') { const r = await inv('files:reveal', { agentId: f.agentId, path }); if (!r.ok) toast(r.error || 'Nem sikerült megjeleníteni.', 'error'); }
    else if (act === 'delete') {
      const ok = await confirmDialog({ title: 'Fájl törlése', message: `Törlöd a(z) „${meta.name}” fájlt a munkaterületről?`, confirmLabel: 'Törlés' });
      if (!ok) return;
      const r = await inv('files:delete', { agentId: f.agentId, path });
      if (!r.ok) { toast(r.error || 'Nem sikerült törölni.', 'error'); return; }
      f.files = (f.files || []).filter((x) => x.path !== path);
      if (f.selected === path) { f.selected = null; f.file = null; }
      await refreshFilesView();
      renderFilesPreview(); toast('Fájl törölve.');
    }
  }));
}
/* A Fájlok panel saját megnyitói: kép (nagyítás), videó, hang – helyi kiszolgálóról (127.0.0.1). */
function renderInPanelViewer(box, ip) {
  const f = filesUI();
  if (!ip.url && !ip.error) {
    box.innerHTML = `<div class="files-empty-preview">${I('refresh', 22)}<span>Megnyitás…</span></div>`;
    const key = `${ip.path}|${ip.kind}`;
    if (ip.loadingKey !== key) {
      ip.loadingKey = key;
      inv('preview:file', { path: ip.path }).then((res) => {
        if (filesUI().inPanel !== ip) return;
        if (res && res.ok) { ip.url = res.url; ip.title = res.title || ip.name; }
        else { ip.error = (res && res.error) || 'A fájl nem nyitható meg.'; }
        renderFilesPreview();
      });
    }
    return;
  }
  if (ip.error) {
    box.innerHTML = `<div class="files-empty-preview">${I('alert', 24)}<strong>Nem sikerült megnyitni</strong><span>${esc(ip.error)}</span></div>`;
    return;
  }
  const zoom = Number(ip.zoom) || 1;
  const head = `<div class="files-preview-head">
      <span class="file-badge">${ip.kind === 'image' ? 'KÉP' : ip.kind === 'video' ? 'VIDEÓ' : 'HANG'}</span>
      <div class="files-preview-title truncate" title="${esc(ip.path)}">${esc(ip.name || ip.title || '')}</div>
      <div class="files-preview-actions">
        ${ip.kind === 'image' ? `<button class="icon-btn sm" data-ip-zoom="out" title="Kicsinyítés">−</button><span class="ip-zoom-label">${Math.round(zoom * 100)}%</span><button class="icon-btn sm" data-ip-zoom="in" title="Nagyítás">+</button><button class="btn btn-soft btn-sm" data-ip-zoom="fit" title="A nézetbe illesztés">Illesztés</button>` : ''}
        ${ip.kind === 'image' ? `<button class="btn btn-soft btn-sm" data-ip-paint title="Szerkesztés a festőben">${I('edit', 13)} Festő</button>` : ''}
        <button class="btn btn-soft btn-sm" data-ip-preview title="Előnézet a beépített böngészőben">${I('monitor', 13)} Előnézet</button>
        ${ip.docId ? `<button class="icon-btn sm" data-ip-opener title="Megnyitás a Fájlmegnyitóban">${I('maximize', 15)}</button>` : ''}
        <button class="icon-btn sm" data-ip-close title="Bezárás">${I('x', 15)}</button>
      </div>
    </div>`;
  let body = '';
  if (ip.kind === 'image') body = `<div class="ip-stage"><img class="ip-img" src="${esc(ip.url)}" alt="${esc(ip.name || '')}" style="transform:scale(${zoom})" /></div>`;
  else if (ip.kind === 'video') body = `<div class="ip-stage"><video class="ip-video" src="${esc(ip.url)}" controls playsinline></video></div>`;
  else body = `<div class="ip-stage ip-audio"><div class="ip-audio-card">${I('volume', 28)}<div class="ip-audio-name">${esc(ip.name || '')}</div><audio src="${esc(ip.url)}" controls></audio></div></div>`;
  box.innerHTML = `${head}<div class="files-preview-body">${body}</div>`;
  box.querySelectorAll('[data-ip-zoom]').forEach((b) => b.addEventListener('click', () => {
    const z = b.dataset.ipZoom;
    if (z === 'in') ip.zoom = Math.min(8, Math.round((zoom + 0.25) * 100) / 100);
    else if (z === 'out') ip.zoom = Math.max(0.1, Math.round((zoom - 0.25) * 100) / 100);
    else ip.zoom = 1;
    renderFilesPreview();
  }));
  const paintBtn = box.querySelector('[data-ip-paint]');
  if (paintBtn) paintBtn.addEventListener('click', async () => { if (typeof paintOpenFromPath === 'function') { await paintOpenFromPath(ip.path); } else toast('A festő nem érhető el.', 'error'); });
  const prevBtn = box.querySelector('[data-ip-preview]');
  if (prevBtn) prevBtn.addEventListener('click', () => { if (typeof openPreviewUrl === 'function') openPreviewUrl(ip.url); });
  const opBtn = box.querySelector('[data-ip-opener]');
  if (opBtn) opBtn.addEventListener('click', () => { if (typeof openerOpenDoc === 'function') openerOpenDoc(ip.docId); });
  const closeBtn = box.querySelector('[data-ip-close]');
  if (closeBtn) closeBtn.addEventListener('click', () => { filesUI().inPanel = null; renderFilesPreview(); });
}
async function pickWorkspaceFiles() {
  const agentId = filesUI().agentId; if (!agentId) return;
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
  const agentId = workspaceAgentIdForSelection() || filesUI().agentId || (state.agents || [])[0]?.id;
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
