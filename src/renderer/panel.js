'use strict';

/* Az oldalpanel váza: jobb oldali függőleges sáv (Cherry Studio-szerű), csúszó animáció, átméretezés.
 * A sáv tetején az „AI” gomb bármelyik panelből visszavált a beszélgetéshez; utána jön a
 * Jegyzet, a Festés és a Fájltudás, majd egy elválasztó alatt a többi panel.
 * A fejlécében két gomb van: kinagyítás (a panel a chat és az oldalsáv helyét is átveszi, a chat
 * az oldalsáv helyére kerül, felül visszanyíllal a listához) és alapméretek visszaállítása. */
const RAIL_ITEMS = [
  { id: 'notes', label: 'Jegyzet', icon: 'note', title: 'Jegyzetfüzet (Ctrl+J)' },
  { id: 'paint', label: 'Festés', icon: 'image', title: 'Képfestő' },
  { id: 'fk', label: 'Fájltudás', icon: 'folderOpen', title: 'Fájltudás – közös fájltár minden TreeBit és TreeByte chatnek' },
  { id: 'editor', label: '+ File', icon: 'filePlus', title: 'Szerkesztő (+ File) – írj bármit, mentsd a gépre bárhová, bármilyen névvel és típussal; az AI célzottan szerkeszti' },
  { divider: true },
  { id: 'pages', label: 'Oldalak', icon: 'layers', title: 'WebPages – saját weboldalak: projektjeim, előnézet, közzététel a treeai-app.web.app/pages/ címen' },
  { id: 'docs', label: 'TreeDocs', icon: 'note', title: 'TreeDocs – dokumentumok (.treedocs): WYSIWYG szerkesztő, AI, export PDF/Word, közzététel' },
  { id: 'slides', label: 'Diasorok', icon: 'book', title: 'TreeSlides – diasorok (.treeslides): diák, témák, lejátszás, AI, export PDF/PowerPoint' },
  { id: 'pdf', label: 'PDF', icon: 'file', title: 'PDF Szerkesztő – oldalak, szöveg, kép, aláírás, pecsét, kitakarás, űrlapok, OCR, konvertálás' },
  { id: 'games', label: 'Játékok', icon: 'game', title: 'Játékok – játékstúdió: HTML5 játékok (2D és 3D Three.js), könyvtár borítóképpel, indítás, újraépítés, közzététel a WebPages alá' },
  { id: 'treed', label: 'TreeD', icon: 'layers', title: 'TreeD – 3D stúdió: 3D Web, 3D modell, 3D nyomtatás – Three.js építés, forgatható néző, GLB/STL/3MF/OBJ/.treed export, közzététel a WebPages alá' },
  { id: 'apps', label: 'TreeApps', icon: 'puzzle', title: 'TreeApps – app-stúdió: Android APK, Windows .exe és iOS app (Expo felhőben + SwiftUI) készítése AI-val, fordítás, telepítés a telefonra, közzététel' },
  { id: 'browser', label: 'Böngésző', icon: 'globe', title: 'Böngésző (Ctrl+B)' },
  { id: 'knowledge', label: 'Tudás', icon: 'book', title: 'Tudásbázis (Ctrl+T)' },
  { id: 'files', label: 'Fájlok', icon: 'folder', title: 'Az ügynök munkaterületének fájljai (Ctrl+Shift+F)' },
  { id: 'tasks', label: 'Feladatok', icon: 'tasks', title: 'Feladatok' },
  { id: 'team', label: 'Csapat', icon: 'users', title: 'Byte-csapat – közös feladattábla: a TreeByte-ok párhuzamosan dolgoznak, a csapatvezető osztja szét a munkát' },
  { id: 'schedule', label: 'Ütemezés', icon: 'clock', title: 'Üzemeltetett feladatok' },
  { id: 'automation', label: 'Automa\u00ADtizálás', icon: 'sparkles', title: 'Automatizálás – háttérfeladatok, makrók, mappa-figyelők, visszavonás, zárt appnál futó háttér' },
  { id: 'channels', label: 'Csatornák', icon: 'link', title: 'Csatornák' },
  { id: 'stats', label: 'Statisztika', icon: 'chart', title: 'Statisztika' },
  { id: 'remote', label: 'Távoli', icon: 'smartphone', title: 'Távoli elérés – telefon párosítása kóddal/QR-rel, fájlok, átjáró' }
];
const PANEL_TITLES = { pages: 'WebPages – saját weboldalak', docs: 'TreeDocs – dokumentumok', slides: 'TreeSlides – diasorok', pdf: 'PDF Szerkesztő', games: 'Játékok – játékstúdió', treed: 'TreeD – 3D stúdió', apps: 'TreeApps – app-stúdió', browser: 'Böngésző', notes: 'Jegyzetfüzet', knowledge: 'Tudásbázis', files: 'Fájlok', fk: 'Fájltudás', editor: 'Szerkesztő (+ File)', tasks: 'Feladatok', team: 'Byte-csapat – feladattábla', schedule: 'Üzemeltetett feladatok', automation: 'Automatizálás', paint: 'Képfestő', channels: 'Csatornák', stats: 'Statisztika', remote: 'Távoli elérés' };
const PANEL_ICONS = { pages: 'layers', docs: 'note', slides: 'book', pdf: 'file', games: 'game', treed: 'layers', apps: 'puzzle', browser: 'globe', notes: 'note', knowledge: 'book', files: 'folder', fk: 'folderOpen', editor: 'filePlus', tasks: 'tasks', team: 'users', schedule: 'clock', automation: 'sparkles', paint: 'image', channels: 'link', stats: 'chart', remote: 'smartphone' };

function renderRail() {
  const rail = $('#rightRail');
  if (!rail) return;
  const chatActive = !state.panel.open;
  rail.innerHTML = `
    <button class="rail-btn rail-ai ${chatActive ? 'active' : ''}" data-rail-chat title="Vissza a beszélgetéshez (AI)">${I('sparkles', 16)}<span class="rail-label">AI</span></button>
    <div class="rail-sep"></div>
    ${RAIL_ITEMS.map((it) => it.divider
      ? '<div class="rail-divider"></div>'
      : `<button class="rail-btn panel-toggle ${state.panel.open && state.panel.tab === it.id ? 'active' : ''}" data-panel="${it.id}" title="${esc(it.title)}">${I(it.icon, 16)}<span class="rail-label">${esc(it.label)}</span></button>`).join('')}`;
}

function initPanelShell() {
  const panel = $('#sidepanel');
  $('#panelHeader').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-panel-tab]');
    if (tab) { switchPanelTab(tab.dataset.panelTab); return; }
    if (e.target.closest('#panelZoomBtn')) { togglePanelZoom(); return; }
    if (e.target.closest('#panelRestoreBtn')) { restoreDefaultLayout(); return; }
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
  if (tab === 'team') {
    const st = (state.team && state.team.stats) || {};
    const open = (Number(st.todo) || 0) + (Number(st.doing) || 0);
    const done = Number(st.done) || 0;
    if (!open && !done) return 'nincs feladat';
    return done ? `${open} nyitott · ${done} kész` : `${open} nyitott`;
  }
  if (tab === 'schedule') {
    const active = (state.schedule?.tasks || []).filter((t) => t.enabled).length;
    return `${active} aktív`;
  }
  if (tab === 'automation') {
    const c = state.jobs?.counts || {};
    const active = (c.running || 0) + (c.needs_user || 0) + (c.interrupted || 0);
    const m = state.macros?.total || 0;
    if (active) return `${active} aktív feladat`;
    if (m) return `${m} makró`;
    return 'háttérfeladatok';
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
  if (tab === 'pages') {
    const list = (typeof PAGES_UI !== 'undefined' && PAGES_UI.pages) || [];
    const pub = list.filter((p) => p.published).length;
    if (!list.length) return 'nincs oldal';
    return pub ? `${list.length} oldal · ${pub} közzétéve` : `${list.length} piszkozat`;
  }
  if (tab === 'docs' || tab === 'slides') {
    const isSl = tab === 'slides';
    const list = (typeof STUDIOS_UI !== 'undefined' && (isSl ? STUDIOS_UI.slides : STUDIOS_UI.docs)) || [];
    const pub = list.filter((p) => p.published).length;
    if (!list.length) return isSl ? 'nincs diasor' : 'nincs dokumentum';
    return pub ? `${list.length} ${isSl ? 'diasor' : 'dokumentum'} · ${pub} közzétéve` : `${list.length} ${isSl ? 'diasor' : 'dokumentum'}`;
  }
  if (tab === 'games') {
    const list = (typeof GAMES_UI !== 'undefined' && GAMES_UI.games) || [];
    const pub = list.filter((p) => p.published).length;
    if (!list.length) return 'nincs játék';
    return pub ? `${list.length} játék · ${pub} közzétéve` : `${list.length} játék`;
  }
  if (tab === 'treed') {
    const list = (typeof TRD_UI !== 'undefined' && TRD_UI.projects) || [];
    const pub = list.filter((p) => p.published).length;
    if (!list.length) return 'nincs 3D projekt';
    return pub ? `${list.length} projekt · ${pub} közzétéve` : `${list.length} projekt`;
  }
  if (tab === 'apps') {
    const list = (typeof APPS_UI !== 'undefined' && APPS_UI.projects) || [];
    const pub = list.filter((p) => p.published).length;
    if (!list.length) return 'nincs app';
    return pub ? `${list.length} app · ${pub} közzétéve` : `${list.length} app`;
  }
  if (tab === 'channels') {
    const list = state.channels?.channels || [];
    const on = list.filter((c) => c.enabled).length;
    return list.length ? `${on} / ${list.length} aktív` : 'nincs beállítva';
  }
  if (tab === 'pdf') {
    if (typeof PDS === 'undefined' || !PDS.sid) return 'nincs megnyitva';
    return `${PDS.count} oldal`;
  }
  return '';
}
function renderPanelHeader() {
  const head = $('#panelHeader'); if (!head) return;
  const tab = state.panel.tab;
  const zoom = !!state.panel.zoom;
  head.innerHTML = `
    <div class="panel-head-top">
      <div class="panel-title">${I(PANEL_ICONS[tab] || 'panel', 16)}<span>${esc(PANEL_TITLES[tab] || 'Panel')}</span><span class="panel-context">${esc(panelContext(tab))}</span></div>
      <div class="panel-head-actions">
        <button class="icon-btn sm ${zoom ? 'active' : ''}" id="panelZoomBtn" title="${zoom ? 'Vissza a beszélgetéshez (kicsinyítés)' : 'Kinagyítás: a panel a chat és az oldalsáv helyét is átveszi'}" aria-pressed="${zoom}">${I(zoom ? 'minimize' : 'maximize', 15)}</button>
        <button class="icon-btn sm" id="panelRestoreBtn" title="Alapméretek visszaállítása (bal oldalt a TreeBit/TreeByte lista, középen a chat, jobb oldalt a panel)">${I('panel', 15)}</button>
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
  if (tab === 'pages') buildPagesShell(view);
  else if (tab === 'docs') buildDocsShell(view);
  else if (tab === 'slides') buildSlidesShell(view);
  else if (tab === 'pdf') buildPdfShell(view);
  else if (tab === 'games') buildGamesShell(view);
  else if (tab === 'treed') buildTreedShell(view);
  else if (tab === 'apps') buildAppsShell(view);
  else if (tab === 'browser') buildBrowserShell(view);
  else if (tab === 'notes') buildNotesShell(view);
  else if (tab === 'knowledge') buildKnowledgeShell(view);
  else if (tab === 'files') buildFilesShell(view);
  else if (tab === 'fk') buildFkShell(view);
  else if (tab === 'editor') buildEditorShell(view);
  else if (tab === 'tasks') buildTasksShell(view);
  else if (tab === 'team') buildTeamShell(view);
  else if (tab === 'schedule') buildScheduleShell(view);
  else if (tab === 'automation') buildAutomationShell(view);
  else if (tab === 'paint') buildPaintShell(view);
  else if (tab === 'channels') buildChannelsShell(view);
  else if (tab === 'stats') buildStatsShell(view);
  else if (tab === 'remote') buildRemoteShell(view);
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
  panel.classList.add('open'); panel.setAttribute('aria-hidden', 'false');
  document.body.classList.add('panel-open');
  applyPaneWidths();
  ensurePanelView(tab); showPanelView(tab);
  renderPanelHeader(); updatePanelToggleStates();
  if (tab === 'pages') activatePagesForPanel(opts);
  else if (tab === 'docs') activateDocsForPanel(opts);
  else if (tab === 'slides') activateSlidesForPanel(opts);
  else if (tab === 'pdf') activatePdfForPanel(opts);
  else if (tab === 'games') activateGamesForPanel(opts);
  else if (tab === 'treed') activateTreedForPanel(opts);
  else if (tab === 'apps') activateAppsForPanel(opts);
  else if (tab === 'browser') activateBrowserForPanel(opts);
  else if (tab === 'notes') activateNotesForPanel(opts);
  else if (tab === 'knowledge') activateKnowledgeForPanel();
  else if (tab === 'files') activateFilesForPanel(opts);
  else if (tab === 'fk') activateFkForPanel();
  else if (tab === 'editor') activateEditorForPanel(opts);
  else if (tab === 'tasks') renderTasksView();
  else if (tab === 'team') activateTeamForPanel();
  else if (tab === 'schedule') activateScheduleForPanel();
  else if (tab === 'automation') activateAutomationForPanel(opts);
  else if (tab === 'paint') activatePaintForPanel();
  else if (tab === 'channels') activateChannelsForPanel();
  else if (tab === 'stats') activateStatsForPanel();
  else if (tab === 'remote') activateRemoteForPanel();
}
function closePanel() {
  if (!state.panel.open) return;
  state.panel.open = false;
  if (state.panel.zoom) setPanelZoom(false);
  const panel = $('#sidepanel'); panel.classList.remove('open'); panel.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('panel-open');
  updatePanelToggleStates();
  if (state.browser.agentId) saveBrowserStateNow(state.browser.agentId);
}
/* ------------------------ oldalpanel nagyítás mód ------------------------- */
/* Nagyítás módban a panel a chat és az oldalsáv helyét is átveszi; a chat az oldalsáv
 * helyére kerül, felül visszanyíllal a TreeBit/TreeByte listához. A lista a chat helyén
 * jelenik meg (body.zoom-list), másik chatre kattintva az ugyanebben a nagy méretben nyílik meg. */
function setPanelZoom(on) {
  const zoom = !!on && state.panel.open;
  state.panel.zoom = zoom;
  document.body.classList.toggle('panel-zoom', zoom);
  if (!zoom) document.body.classList.remove('zoom-list');
  if (typeof renderTopbar === 'function') renderTopbar();
  renderPanelHeader();
  if (typeof applyPaneWidths === 'function') applyPaneWidths();
}
function togglePanelZoom() {
  if (!state.panel.open) return;
  setPanelZoom(!state.panel.zoom);
}
function toggleZoomList(force) {
  if (!state.panel.zoom) return;
  const on = force === undefined ? !document.body.classList.contains('zoom-list') : !!force;
  document.body.classList.toggle('zoom-list', on);
  const btn = $('#zoomBackBtn'); if (btn) btn.classList.toggle('active', on);
}
function closeZoomList() {
  if (!document.body.classList.contains('zoom-list')) return;
  document.body.classList.remove('zoom-list');
  const btn = $('#zoomBackBtn'); if (btn) btn.classList.remove('active');
}
/* Visszaállítja az alap háromoszlopos elrendezést és az alapméreteket. */
function restoreDefaultLayout() {
  const sw = typeof DEFAULT_SIDEBAR_W === 'number' ? DEFAULT_SIDEBAR_W : 270;
  const pw = typeof DEFAULT_PANEL_W === 'number' ? DEFAULT_PANEL_W : 520;
  state.settings.sidebarWidth = sw;
  state.settings.panelWidth = pw;
  state.panel.width = pw;
  setPanelZoom(false);
  applyPaneWidths();
  inv('settings:update', { patch: { sidebarWidth: sw, panelWidth: pw } });
  toast('Alapméretek visszaállítva.');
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
