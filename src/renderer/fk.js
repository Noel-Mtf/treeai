'use strict';
/* Fájltudás panel – közös fájltár minden TreeBit és TreeByte chatnek.
 * A felhasználó itt tölt fel vagy hoz létre fájlokat, az AI pedig az
 * fk_list / fk_read / fk_write eszközökkel olvassa és szerkeszti őket.
 * Nem azonos a memóriával: ez egy közös, látható fájlmappa. */
function fkUI() {
  if (!ui.fkUI) ui.fkUI = { selected: null, file: null, dirty: false, query: '', hits: null, searchSeq: 0 };
  return ui.fkUI;
}
function fkHumanSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0).replace('.', ',')} KB`;
  return `${(v / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
function fkIconName(meta) {
  if (!meta) return 'file';
  if (meta.kind === 'image') return 'image';
  if (meta.kind === 'text') return /\.(md|markdown|txt)$/i.test(meta.name || '') ? 'note' : 'code';
  return 'file';
}
function fkKindLabel(meta) {
  if (!meta) return '';
  if (meta.kind === 'image') return 'kép';
  if (meta.kind === 'pdf') return 'PDF';
  if (meta.kind === 'text') return 'szöveg';
  return 'egyéb';
}

function buildFkShell(container) {
  container.innerHTML = `<div class="fk-shell">
    <div class="fk-toolbar">
      <button class="btn btn-primary sm" id="fkUploadBtn" title="Fájlok feltöltése a Fájltudásba">${I('upload', 14)} Feltöltés</button>
      <button class="btn btn-ghost sm" id="fkNewBtn" title="Új szöveges fájl létrehozása">${I('filePlus', 14)} Új fájl</button>
      <div class="fk-search-wrap">${I('search', 14)}<input id="fkSearch" class="fk-search" type="search" placeholder="Keresés név és tartalom szerint…" spellcheck="false" autocomplete="off"></div>
      <button class="icon-btn sm" id="fkRefreshBtn" title="Frissítés">${I('refresh', 14)}</button>
    </div>
    <div class="fk-list" id="fkList"></div>
    <div class="fk-editor" id="fkEditor">
      <div class="fk-editor-head">
        <input id="fkName" class="fk-name" placeholder="fájlnév (pl. jegyzet.md)" spellcheck="false" autocomplete="off" readonly>
        <span class="fk-info" id="fkInfo"></span>
        <button class="btn btn-primary sm" id="fkSaveBtn" title="Mentés (Ctrl+S)">${I('check', 14)} Mentés</button>
        <button class="icon-btn sm" id="fkOpenBtn" title="Megnyitás a rendszer alapértelmezett programjával">${I('external', 14)}</button>
        <button class="icon-btn sm danger" id="fkDeleteBtn" title="Törlés a Fájltudásból">${I('trash', 14)}</button>
      </div>
      <textarea id="fkContent" class="fk-content" spellcheck="false" placeholder="Válassz egy fájlt a listából, vagy hozz létre újat."></textarea>
      <div class="fk-preview" id="fkPreview" hidden></div>
      <div class="fk-hint" id="fkHint">A Fájltudás közös tár: minden TreeBit és TreeByte chat látja és szerkesztheti (fk_list, fk_read, fk_write). Nem azonos a memóriával.</div>
    </div>
  </div>`;
  $('#fkUploadBtn', container).addEventListener('click', onFkUpload);
  $('#fkNewBtn', container).addEventListener('click', onFkNew);
  $('#fkRefreshBtn', container).addEventListener('click', () => refreshFkList());
  $('#fkSearch', container).addEventListener('input', onFkSearchInput);
  $('#fkList', container).addEventListener('click', (e) => {
    const row = e.target.closest('[data-fk-path]');
    if (row) loadFkFile(row.dataset.fkPath);
  });
  $('#fkSaveBtn', container).addEventListener('click', onFkSave);
  $('#fkDeleteBtn', container).addEventListener('click', onFkDelete);
  $('#fkOpenBtn', container).addEventListener('click', onFkOpen);
  $('#fkContent', container).addEventListener('input', () => {
    const u = fkUI();
    if (!u.file) return;
    u.dirty = true;
    const info = $('#fkInfo');
    if (info) info.textContent = `${fkHumanSize(u.file.size)} · ${fkKindLabel(u.file)} · módosítva`;
  });
  $('#fkName', container).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); onFkSave(); }
  });
  $('#fkContent', container).addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onFkSave(); }
  });
  // Fájlok behúzása közvetlenül a listára: a Fájltudásba kerülnek, nem a chat mellékletei közé.
  const drop = $('#fkList', container);
  if (drop) {
    drop.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); e.stopPropagation(); drop.classList.add('drag'); } });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', async (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault(); e.stopPropagation(); drop.classList.remove('drag');
      const overlay = $('#dropOverlay'); if (overlay) overlay.classList.remove('active');
      await importDroppedToFk(Array.from(e.dataTransfer.files || []));
    });
  }
}

async function refreshFkList() {
  try {
    const res = await inv('fk:list');
    if (res?.ok) state.fk = { files: res.files || [] };
  } catch (_) { /* ignore */ }
  renderFkList();
  if (state.panel.open && state.panel.tab === 'fk') renderPanelHeader();
}

async function activateFkForPanel() {
  await refreshFkList();
  const u = fkUI();
  const files = state.fk.files || [];
  if (u.selected && files.some((f) => f.path === u.selected)) {
    if (!u.file || u.file.path !== u.selected) await loadFkFile(u.selected);
    else renderFkEditor();
  } else if (files.length) {
    await loadFkFile(files[0].path);
  } else {
    clearFkEditor();
  }
}

function fkVisibleItems() {
  const u = fkUI();
  if (u.query && Array.isArray(u.hits)) return u.hits;
  return state.fk.files || [];
}

function renderFkList() {
  const list = $('#fkList'); if (!list) return;
  const u = fkUI();
  const all = state.fk.files || [];
  const items = fkVisibleItems();
  if (!all.length) {
    list.innerHTML = `<div class="fk-empty">${I('folderOpen', 22)}<div><strong>A Fájltudás még üres.</strong><br>Tölts fel fájlokat, vagy hozz létre egy szöveges fájlt. Minden TreeBit és TreeByte chat látja és szerkesztheti őket.</div></div>`;
    return;
  }
  if (!items.length) {
    list.innerHTML = `<div class="fk-empty">${I('search', 20)}<div>Nincs találat erre: „${esc(u.query)}”.</div></div>`;
    return;
  }
  list.innerHTML = items.map((f) => {
    const hit = u.query && Array.isArray(u.hits);
    const snip = hit && f.where === 'content' && f.snippet ? `<div class="fk-snippet">…${esc(f.snippet)}…</div>` : '';
    return `<button class="fk-item ${u.selected === f.path ? 'active' : ''}" data-fk-path="${esc(f.path)}" title="${esc(f.path)}">${I(fkIconName(f), 15)}<span class="fk-item-name truncate">${esc(f.name)}</span>${hit && f.where ? `<span class="fk-item-tag">${f.where === 'name' ? 'név' : 'tartalom'}</span>` : ''}<span class="fk-item-meta">${esc(fkHumanSize(f.size))}</span></button>${snip}`;
  }).join('');
}

function clearFkEditor() {
  const u = fkUI();
  u.selected = null; u.file = null; u.dirty = false;
  renderFkList();
  renderFkEditor();
}

function renderFkEditor() {
  const u = fkUI(); const f = u.file;
  const nameEl = $('#fkName'), info = $('#fkInfo'), ta = $('#fkContent'), prev = $('#fkPreview'), save = $('#fkSaveBtn'), del = $('#fkDeleteBtn'), open = $('#fkOpenBtn');
  if (!nameEl || !ta || !info) return;
  if (!f) {
    nameEl.value = ''; nameEl.readOnly = true;
    info.textContent = 'Nincs megnyitott fájl';
    ta.value = ''; ta.disabled = true; ta.hidden = false;
    ta.placeholder = 'Válassz egy fájlt a listából, vagy hozz létre újat.';
    prev.hidden = true; prev.innerHTML = '';
    save.disabled = true; del.disabled = true; open.disabled = true;
    return;
  }
  nameEl.readOnly = false;
  nameEl.value = f.path;
  info.textContent = `${fkHumanSize(f.size)} · ${fkKindLabel(f)}${u.dirty ? ' · módosítva' : ''}`;
  del.disabled = false; open.disabled = false;
  if (f.kind === 'text') {
    ta.hidden = false; ta.disabled = false; ta.placeholder = 'Írd ide a fájl tartalmát…';
    if (ta.value !== (f.text || '')) ta.value = f.text || '';
    prev.hidden = true; prev.innerHTML = '';
    save.disabled = false;
  } else {
    ta.hidden = true; ta.disabled = true; ta.value = '';
    save.disabled = true;
    prev.hidden = false;
    if (f.kind === 'image' && f.dataUrl) {
      prev.innerHTML = `<img class="fk-img" src="${f.dataUrl}" alt="${esc(f.name)}"><div class="fk-hint">${esc(f.name)} · ${esc(fkHumanSize(f.size))} – kép, szövegként nem szerkeszthető. Az AI az fk_read eszközzel látja.</div>`;
    } else {
      prev.innerHTML = `<div class="fk-empty">${I('file', 22)}<div>${esc(f.note || 'Ez a fájl nem szerkeszthető szövegként.')}<br>Az AI az fk_read eszközzel olvashatja, PDF-nél az ocr_file eszközzel is.</div></div>`;
    }
  }
}

async function loadFkFile(path) {
  const u = fkUI();
  if (u.dirty && u.file && u.file.path === u.selected && path !== u.selected) {
    const ok = await confirmDialog({ title: 'Nem mentett módosítás', message: `A(z) „${u.file.path}” fájlban nem mentett módosításaid vannak. Eldobod őket?`, confirmLabel: 'Eldobom', danger: true });
    if (!ok) return;
  }
  const res = await inv('fk:read', { path });
  if (!res?.ok) { toast(res?.error || 'A fájl nem olvasható.', 'error'); return; }
  u.selected = path; u.file = res.file; u.dirty = false;
  renderFkList();
  renderFkEditor();
}

async function onFkUpload() {
  const res = await inv('fk:import');
  if (!res?.ok) { toast(res?.error || 'A feltöltés nem sikerült.', 'error'); return; }
  if (res.canceled) return;
  state.fk = { files: res.all || [] };
  fkUI().query = ''; fkUI().hits = null;
  const s = $('#fkSearch'); if (s) s.value = '';
  renderFkList();
  const first = (res.files || [])[0];
  if (first) { await loadFkFile(first.path); toast(`${(res.files || []).length} fájl bekerült a Fájltudásba.`, 'ok'); }
}

async function importDroppedToFk(files) {
  let last = null, count = 0;
  for (const file of files) {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = await inv('fk:importBuffer', { name: file.name, data: buf });
      if (res?.ok) { last = res; count++; }
      else if (res?.error) toast(res.error, 'error');
    } catch (_) { /* egy fájl kimarad */ }
  }
  if (!count) return;
  try { const l = await inv('fk:list'); if (l?.ok) state.fk = { files: l.files || [] }; } catch (_) {}
  renderFkList();
  if (last?.file) await loadFkFile(last.file.path);
  toast(`${count} fájl bekerült a Fájltudásba.`, 'ok');
}

async function onFkNew() {
  const name = await promptDialog({ title: 'Új fájl a Fájltudásba', sub: 'Szöveges fájl, amelyet itt és az AI is szerkeszthet.', label: 'Fájlnév', value: 'jegyzet.md', placeholder: 'pl. jegyzet.md, terv.txt', confirmLabel: 'Létrehozás' });
  if (!name) return;
  const res = await inv('fk:create', { name, content: '' });
  if (!res?.ok) { toast(res?.error || 'Nem sikerült létrehozni a fájlt.', 'error'); return; }
  state.fk = { files: res.files || [] };
  const u = fkUI(); u.query = ''; u.hits = null;
  const s = $('#fkSearch'); if (s) s.value = '';
  await loadFkFile(res.file.path);
  const ta = $('#fkContent'); if (ta && !ta.disabled) ta.focus();
  toast(`Létrehozva: ${res.file.path}. Írd a tartalmát, majd Mentés.`, 'ok');
}

async function onFkSave() {
  const u = fkUI(); const f = u.file; if (!f) return;
  const nameEl = $('#fkName'); const ta = $('#fkContent');
  if (!ta || ta.disabled) return;
  let newPath = String(nameEl?.value || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/').trim();
  if (!newPath) { toast('Adj nevet a fájlnak.', 'error'); nameEl?.focus(); return; }
  if (!/\.[a-z0-9]{1,8}$/i.test(newPath)) newPath += '.md';
  const others = (state.fk.files || []).filter((x) => x.path !== f.path);
  if (newPath !== f.path && others.some((x) => x.path.toLowerCase() === newPath.toLowerCase())) {
    toast(`Már van „${newPath}” nevű fájl a Fájltudásban.`, 'error'); return;
  }
  const content = ta.value;
  const res = await inv('fk:save', { path: newPath, content });
  if (!res?.ok) { toast(res?.error || 'A mentés nem sikerült.', 'error'); return; }
  const renamed = newPath !== f.path;
  if (renamed) {
    try { await inv('fk:delete', { path: f.path }); } catch (_) { /* ignore */ }
    try { const l = await inv('fk:list'); if (l?.ok) state.fk = { files: l.files || [] }; } catch (_) { /* ignore */ }
  } else {
    state.fk = { files: res.files || [] };
  }
  u.selected = res.file.path;
  u.file = { ...res.file, text: content };
  u.dirty = false;
  renderFkList();
  renderFkEditor();
  toast(renamed ? `Mentve: ${res.file.path}` : `Mentve a Fájltudásba: ${res.file.path}`, 'ok');
}

async function onFkDelete() {
  const u = fkUI(); const f = u.file; if (!f) return;
  const ok = await confirmDialog({ title: 'Fájl törlése a Fájltudásból', message: `Törlöd a(z) „${f.path}” fájlt? Minden TreeBit és TreeByte chat elveszíti. Ez nem vonható vissza.`, confirmLabel: 'Törlés' });
  if (!ok) return;
  const res = await inv('fk:delete', { path: f.path });
  if (!res?.ok) { toast(res?.error || 'A törlés nem sikerült.', 'error'); return; }
  state.fk = { files: res.files || [] };
  const rest = state.fk.files;
  u.selected = null; u.file = null; u.dirty = false;
  renderFkList();
  if (rest.length) await loadFkFile(rest[0].path); else renderFkEditor();
  toast(`Törölve: ${f.path}`, 'ok');
}

async function onFkOpen() {
  const u = fkUI(); if (!u.file) return;
  const res = await inv('fk:open', { path: u.file.path });
  if (!res?.ok) toast(res?.error || 'A fájl nem nyitható meg.', 'error');
}

let fkSearchTimer = null;
function onFkSearchInput(e) {
  const u = fkUI();
  u.query = String(e.target.value || '').trim();
  if (fkSearchTimer) clearTimeout(fkSearchTimer);
  const seq = ++u.searchSeq;
  if (!u.query) { u.hits = null; renderFkList(); return; }
  fkSearchTimer = setTimeout(async () => {
    try {
      const res = await inv('fk:search', { query: u.query });
      if (seq !== u.searchSeq) return;
      u.hits = res?.ok ? (res.hits || []) : [];
      renderFkList();
    } catch (_) { /* ignore */ }
  }, 160);
}

/* Az AI írása (fk_write) vagy más változás után a főfolyamat fk:changed eseménye hívja. */
window.__fkChanged = (payload = {}) => {
  const u = fkUI();
  if (!ui.panelViews || !ui.panelViews.fk) return;
  renderFkList();
  const p = payload.path;
  if (payload.action === 'deleted' && p && (u.selected === p || u.file?.path === p)) {
    const rest = state.fk.files || [];
    u.selected = null; u.file = null; u.dirty = false;
    if (rest.length && state.panel.open && state.panel.tab === 'fk') loadFkFile(rest[0].path); else renderFkEditor();
    return;
  }
  if (p && u.selected === p && u.file && !u.dirty && (payload.action === 'ai-write' || payload.action === 'saved')) {
    loadFkFile(p);
  }
};
