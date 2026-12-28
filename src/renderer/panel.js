'use strict';

/* Az oldalpanel váza: jobb oldali függőleges sáv (Cherry Studio-szerű), csúszó animáció, átméretezés.
 * A sáv tetején az „AI” gomb bármelyik panelből visszavált a beszélgetéshez; utána jön a
 * Jegyzet, a Festés és a Fájltudás, majd egy elválasztó alatt a többi panel. */
const RAIL_ITEMS = [
  { id: 'notes', label: 'Jegyzet', icon: 'note', title: 'Jegyzetfüzet (Ctrl+J)' },
  { id: 'paint', label: 'Festés', icon: 'image', title: 'Képfestő' },
  { id: 'fk', label: 'Fájltudás', icon: 'folderOpen', title: 'Fájltudás – közös fájltár minden TreeBit és TreeByte chatnek' },
  { id: 'editor', label: '+ File', icon: 'filePlus', title: 'Szerkesztő (+ File) – írj bármit, mentsd a gépre bárhová, bármilyen névvel és típussal; az AI célzottan szerkeszti' },
  { divider: true },
  { id: 'browser', label: 'Böngésző', icon: 'globe', title: 'Böngésző (Ctrl+B)' },
  { id: 'knowledge', label: 'Tudás', icon: 'book', title: 'Tudásbázis (Ctrl+T)' },
  { id: 'files', label: 'Fájlok', icon: 'folder', title: 'Az ügynök munkaterületének fájljai (Ctrl+Shift+F)' },
  { id: 'tasks', label: 'Feladatok', icon: 'tasks', title: 'Feladatok' },
  { id: 'schedule', label: 'Ütemezés', icon: 'clock', title: 'Üzemeltetett feladatok' },
  { id: 'channels', label: 'Csatornák', icon: 'link', title: 'Csatornák' },
  { id: 'stats', label: 'Statisztika', icon: 'chart', title: 'Statisztika' }
];
const PANEL_TITLES = { browser: 'Böngésző', notes: 'Jegyzetfüzet', knowledge: 'Tudásbázis', files: 'Fájlok', fk: 'Fájltudás', editor: 'Szerkesztő (+ File)', tasks: 'Feladatok', schedule: 'Üzemeltetett feladatok', paint: 'Képfestő', channels: 'Csatornák', stats: 'Statisztika' };
const PANEL_ICONS = { browser: 'globe', notes: 'note', knowledge: 'book', files: 'folder', fk: 'folderOpen', editor: 'filePlus', tasks: 'tasks', schedule: 'clock', paint: 'image', channels: 'link', stats: 'chart' };

function renderRail() {
  const rail = $('#rightRail');
  if (!rail) return;
  const chatActive = !state.panel.open;
  rail.innerHTML = `
    <button class="rail-btn rail-ai ${chatActive ? 'active' : ''}" data-rail-chat title="Vissza a beszélgetéshez (AI)">${I('sparkles', 18)}<span class="rail-label">AI</span></button>
    <div class="rail-sep"></div>
    ${RAIL_ITEMS.map((it) => it.divider
      ? '<div class="rail-divider"></div>'
      : `<button class="rail-btn panel-toggle ${state.panel.open && state.panel.tab === it.id ? 'active' : ''}" data-panel="${it.id}" title="${esc(it.title)}">${I(it.icon, 18)}<span class="rail-label">${esc(it.label)}</span></button>`).join('')}`;
}

function initPanelShell() {
  const panel = $('#sidepanel');
  $('#panelHeader').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-panel-tab]');
    if (tab) { switchPanelTab(tab.dataset.panelTab); return; }
    if (e.target.closest('#panelCloseBtn')) closePanel();
  });
  const rail = $('#rightRail');
  if (rail) {
    rail.addEventListener('click', (e) => {
      if (e.target.closest('[data-rail-chat]')) { closePanel(); return; }
      const btn = e.target.closest('[data-panel]');
      if (btn) togglePanel(btn.dataset.panel);
    });
  }
  renderRail();
  const resizer = $('#panelResizer');
  let dragging = false;
  resizer.addEventListener('pointerdown', (e) => {
    dragging = true; resizer.setPointerCapture(e.pointerId); document.body.style.userSelect = 'none'; e.preventDefault();
  });
  resizer.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const railW = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--rail-w'), 10) || 60;
    const w = clamp(Math.round(window.innerWidth - e.clientX - 10 - railW), 400, Math.min(820, window.innerWidth - 140));
    state.panel.width = w; panel.style.setProperty('--panel-w', `${w}px`); document.documentElement.style.setProperty('--panel-w', `${w}px`);
  });
  const endDrag = async (e) => {
    if (!dragging) return; dragging = false; document.body.style.userSelect = '';
    try { resizer.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    const w = state.panel.width;
    state.settings.panelWidth = w;
    await inv('settings:update', { patch: { panelWidth: w } });
  };
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);
}

function panelContext(tab) {
  if (tab === 'browser') {
    const a = agentById(state.browser.agentId);
    return a ? a.name : '';
  }
  if (tab === 'notes') {
    const n = state.notes.notes?.length || 0;
    return `${n} jegyzet`;
  }
  if (tab === 'knowledge') {
    const n = (state.kb?.bases || []).length;
    return n ? `${n} bázis` : 'üres';
  }
  if (tab === 'files') {
    const a = agentById(state.filesUI.agentId || workspaceAgentIdForSelection());
    return a ? a.name : '';
  }
  if (tab === 'tasks') {
    const open = (state.collab.tasks || []).filter((t) => t.status !== 'done').length;
    return `${open} nyitott`;
  }
  if (tab === 'schedule') {
    const active = (state.schedule?.tasks || []).filter((t) => t.enabled).length;
    return `${active} aktív`;
  }
  if (tab === 'paint') return (state.settings?.provider?.type === 'demo') ? 'demó mód' : 'AI képek';
  if (tab === 'fk') {
    const n = (state.fk?.files || []).length;
    return n ? `${n} fájl` : 'üres';
  }
  if (tab === 'editor') {
    const docs = state.editor?.docs || [];
    const dirty = docs.filter((d) => d.dirty).length;
    if (!docs.length) return 'nincs dokumentum';
    return dirty ? `${docs.length} dokumentum · ${dirty} mentetlen` : `${docs.length} dokumentum`;
  }
  if (tab === 'channels') {
    const list = state.channels?.channels || [];
    const on = list.filter((c) => c.enabled).length;
    return list.length ? `${on} / ${list.length} aktív` : 'nincs beállítva';
  }
  return '';
}
function renderPanelHeader() {
  const head = $('#panelHeader'); if (!head) return;
  const tab = state.panel.tab;
  head.innerHTML = `
    <div class="panel-head-top">
      <div class="panel-title">${I(PANEL_ICONS[tab] || 'panel', 16)}<span>${esc(PANEL_TITLES[tab] || 'Panel')}</span><span class="panel-context">${esc(panelContext(tab))}</span></div>
      <div class="panel-head-actions">
        <button class="icon-btn sm" id="panelCloseBtn" title="Vissza a beszélgetéshez (AI)">${I('x', 16)}</button>
      </div>
    </div>`;
}
function ensurePanelView(tab) {
  if (ui.panelViews[tab]) return ui.panelViews[tab];
  const body = $('#panelBody');
  const view = document.createElement('div');
  view.className = 'panel-view';
  view.dataset.panelView = tab;
  body.appendChild(view);
  ui.panelViews[tab] = view;
  if (tab === 'browser') buildBrowserShell(view);
  else if (tab === 'notes') buildNotesShell(view);
  else if (tab === 'knowledge') buildKnowledgeShell(view);
  else if (tab === 'files') buildFilesShell(view);
  else if (tab === 'fk') buildFkShell(view);
  else if (tab === 'editor') buildEditorShell(view);
  else if (tab === 'tasks') buildTasksShell(view);
  else if (tab === 'schedule') buildScheduleShell(view);
  else if (tab === 'paint') buildPaintShell(view);
  else if (tab === 'channels') buildChannelsShell(view);
  else if (tab === 'stats') buildStatsShell(view);
  return view;
}
function showPanelView(tab) {
  for (const [id, view] of Object.entries(ui.panelViews)) view.classList.toggle('active', id === tab);
}
function updatePanelToggleStates() {
  $$('.panel-toggle').forEach((b) => b.classList.toggle('active', state.panel.open && b.dataset.panel === state.panel.tab));
  const ai = $('[data-rail-chat]');
  if (ai) ai.classList.toggle('active', !state.panel.open);
}
function openPanel(tab = 'browser', opts = {}) {
  if (!PANEL_TITLES[tab]) tab = 'browser';
  if (tab === 'browser') {
    let agentId = opts.agentId;
    if (!agentId || !agentById(agentId) || agentById(agentId).kind !== 'byte') {
      const owner = currentOwner();
      if (owner?.type === 'agent' && owner.agent.kind === 'byte') agentId = owner.agent.id;
      else if (state.browser.agentId && agentById(state.browser.agentId)?.kind === 'byte') agentId = state.browser.agentId;
      else agentId = state.agents.find((a) => a.kind === 'byte')?.id || null;
    }
    if (!agentId) { toast('Még nincs TreeByte, akinek saját böngészője lehetne. Hozz létre egyet!', 'error'); return; }
    opts = { ...opts, agentId };
  }
  state.panel.open = true; state.panel.tab = tab;
  const panel = $('#sidepanel');
  panel.style.setProperty('--panel-w', `${state.panel.width}px`);
  document.documentElement.style.setProperty('--panel-w', `${state.panel.width}px`);
  panel.classList.add('open'); panel.setAttribute('aria-hidden', 'false');
  document.body.classList.add('panel-open');
  ensurePanelView(tab); showPanelView(tab);
  renderPanelHeader(); updatePanelToggleStates();
  if (tab === 'browser') activateBrowserForPanel(opts);
  else if (tab === 'notes') activateNotesForPanel(opts);
  else if (tab === 'knowledge') activateKnowledgeForPanel();
  else if (tab === 'files') activateFilesForPanel(opts);
  else if (tab === 'fk') activateFkForPanel();
  else if (tab === 'editor') activateEditorForPanel(opts);
  else if (tab === 'tasks') renderTasksView();
  else if (tab === 'schedule') activateScheduleForPanel();
  else if (tab === 'paint') activatePaintForPanel();
  else if (tab === 'channels') activateChannelsForPanel();
  else if (tab === 'stats') activateStatsForPanel();
}
function closePanel() {
  if (!state.panel.open) return;
  state.panel.open = false;
  const panel = $('#sidepanel'); panel.classList.remove('open'); panel.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('panel-open');
  updatePanelToggleStates();
  if (state.browser.agentId) saveBrowserStateNow(state.browser.agentId);
}
function togglePanel(tab) {
  if (state.panel.open && state.panel.tab === tab) closePanel(); else openPanel(tab);
}
function switchPanelTab(tab) { if (state.panel.open && state.panel.tab === tab) return; openPanel(tab); }
function onSelectionChangedForPanel() {
  if (!state.panel.open) return;
  renderPanelHeader();
  if (state.panel.tab === 'browser') activateBrowserForPanel({});
  else if (state.panel.tab === 'files') activateFilesForPanel({ agentId: workspaceAgentIdForSelection() });
}
