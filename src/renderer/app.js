'use strict';

/* TreeAI – a felület magja: állapot, oldalsáv, beszélgetés, események */
const api = window.treeai;
const I = window.TreeIcons.icon;
const MD = window.TreeMarkdown;
const esc = MD.escapeHtml;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const DEFAULT_SELECTION = { type: 'agent', id: 'byte' };
function loadSelection() {
  try {
    const raw = JSON.parse(localStorage.getItem('treeai.selection') || 'null');
    if (raw && (raw.type === 'agent' || raw.type === 'group') && raw.id) return raw;
  } catch (_) { /* ignore */ }
  return { ...DEFAULT_SELECTION };
}

const state = {
  settings: { theme: 'light', autoOpenPanel: true, sidebarWidth: 270, panelWidth: 520, provider: { type: 'demo', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', temperature: 0.7 } },
  agents: [], groups: [], notes: { notes: [], folders: [], preferences: { font: 'sans', fontSize: 15, mode: 'wysiwyg' } },
  collab: { tasks: [], pages: [], messages: [] }, conversations: [], browserStates: {}, vaultInfo: { providerKeySet: false, secrets: [] }, mcp: { servers: [] }, schedule: { tasks: [] }, kb: { bases: [] }, fk: { files: [] }, snippets: [], paint: { prompt: '', size: '1024x1024', count: 1, model: '', busy: false, files: [], errors: [], lastPrompt: '', demo: true },
  dataDir: '', protection: null, version: '', platform: '', encryptionAvailable: false,
  selection: loadSelection(), kindFilter: localStorage.getItem('treeai.kindFilter') || 'byte', search: '', searchHits: [], searchSeq: 0,
  convId: null, conversation: null, loadingConv: false,
  runs: new Map(), streaming: new Map(), streamingAgents: new Map(), taskRuns: new Map(),
  panel: { open: false, tab: 'browser', width: 520, zoom: false },
  browser: { agentId: null, tabs: [], activeTabId: null, webviews: new Map(), tabSeq: 0, saving: false, using: null },
  notesUI: { selectedId: localStorage.getItem('treeai.noteId') || null, folderId: 'all', query: '', mode: null },
  filesUI: { agentId: null, files: [], workspace: '', selected: null, file: null, loading: false, readSeq: 0 },
  tasksUI: {},
  editor: { docs: [], defaultDir: '', quickDirs: [], sep: '/' },
  opener: { docs: [], activeId: null, doc: null, zoom: 1, fit: false, sheet: 0, sheetTextMode: false, docTextMode: false, pdfTextOpen: false, pdfEditOpen: false, pdfDraft: {}, ocrBusy: false, selected: new Set(), extracted: null, slideTimers: {} },
  bdata: { settings: {}, counts: {}, engines: [], sync: null, bookmarks: [] }, browsersync: null, moredatasync: null,
  jobs: { jobs: [], counts: {}, total: 0 }, macros: { macros: [], recordings: [], total: 0 }, watchers: { watchers: [], total: 0, active: 0 }, undo: { entries: [], total: 0, active: 0 }, background: { supported: false, registered: false }, budget: null
};
const ui = {
  modal: null, approval: null, drafts: new Map(), attachments: new Map(), openActivities: new Set(), liveShell: new Map(), liveThumbs: new Map(),
  sending: false, panelViews: {}, noteSaveTimer: null, pendingNote: null, noteSavedAt: null, dragDepth: 0, approvalBusy: false,
  planEdit: null
};
// Az exportáló (exportimg.js) innen olvassa az ügynökök nevét és típusát.
window.TreeState = state;

/* ------------------------------- segédek -------------------------------- */
const agentById = (id) => state.agents.find((a) => a.id === id) || null;
const groupById = (id) => state.groups.find((g) => g.id === id) || null;
const convMetaById = (id) => state.conversations.find((c) => c.id === id) || null;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const timeShort = (iso) => {
  try {
    const d = new Date(iso); const now = new Date();
    const hm = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return hm;
    return d.toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' }) + ' ' + hm;
  } catch (_) { return ''; }
};
const fmtSize = (n) => {
  if (n === null || n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
const kindLabel = (kind) => (kind === 'bit' ? 'TreeBit' : 'TreeByte');
const avatarHtml = (agent, size = '', extra = '') => {
  if (!agent) return `<span class="avatar ${size} ${extra}">🤖</span>`;
  const inner = agent.avatarData ? `<img src="${agent.avatarData}" alt="">` : esc(agent.emoji || '🤖');
  return `<span class="avatar ${size} acc-${esc(agent.accent || 'sage')} ${extra}">${inner}</span>`;
};
const groupAvatarHtml = (group, size = '') => {
  const members = (group?.memberIds || []).map(agentById).filter(Boolean);
  if (!members.length) return `<span class="avatar ${size} acc-violet">🧩</span>`;
  const shown = members.slice(0, 3);
  return `<span class="group-avatars ${size === 'lg' ? 'ga-lg' : ''}">${shown.map((m) => avatarHtml(m, '')).join('')}${members.length > 3 ? `<span class="more">+${members.length - 3}</span>` : ''}</span>`;
};
const currentOwner = () => {
  if (state.selection.type === 'agent') {
    const agent = agentById(state.selection.id);
    return agent ? { type: 'agent', agent } : null;
  }
  const group = groupById(state.selection.id);
  if (!group) return null;
  const members = (group.memberIds || []).map(agentById).filter(Boolean);
  const lead = agentById(group.leadId) || members.find((m) => m.kind === 'byte') || members[0] || null;
  return { type: 'group', group, members, lead };
};
const workspaceAgentIdForSelection = () => {
  const owner = currentOwner();
  if (!owner) return null;
  if (owner.type === 'agent') return owner.agent.id;
  return owner.lead ? owner.lead.id : (owner.members[0]?.id || null);
};
const ownerExists = (sel) => (sel.type === 'agent' ? !!agentById(sel.id) : !!groupById(sel.id));
const conversationsForOwner = (type, id) => state.conversations
  .filter((c) => c.ownerType === type && c.ownerId === id)
  .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
const unreadCount = (agentId) => (state.collab.messages || []).filter((m) => m.to === agentId && !m.read).length;
const isConvRunning = (convId) => state.runs.has(convId);

function toast(message, type = '') {
  const root = $('#toastRoot');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${I(type === 'error' ? 'alert' : 'check', 15)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, type === 'error' ? 5200 : 3200);
}

async function inv(channel, payload) {
  try {
    const res = await api.invoke(channel, payload);
    if (res && res.ok === false && res.error) return res;
    return res;
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) {
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); return true;
    } catch (_e) { return false; }
  }
}

/* ---------------------------- modál segédek ----------------------------- */
function modalHeader(title, sub = '') {
  return `<div class="modal-head"><div><h2>${esc(title)}</h2>${sub ? `<div class="modal-sub">${esc(sub)}</div>` : ''}</div><button class="icon-btn" data-close-modal title="Bezárás">${I('x', 18)}</button></div>`;
}
function openModal(html, { wide = false, medium = false, onClose = null, isStatic = false } = {}) {
  ui.modal = { onClose, isStatic };
  const cls = wide ? 'wide' : (medium ? 'medium' : '');
  $('#modalRoot').innerHTML = `<div class="modal-backdrop" data-modal-backdrop><div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  const backdrop = $('[data-modal-backdrop]');
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeModal(); });
  $$('[data-close-modal]', backdrop).forEach((b) => b.addEventListener('click', () => closeModal()));
  const first = $('[autofocus]', backdrop) || $('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select', backdrop);
  // Az első mezőt azonnal fókuszáljuk, a késleltetett utánfókusz pedig csak akkor, ha a felhasználó még
  // nem választott mezőt a modálban (különben a 40 ms-os időzítő visszavenné a fókuszt egy másik mezőről).
  const focusFirst = () => {
    if (!first || !document.body.contains(first) || !ui.modal) return;
    const ae = document.activeElement;
    if (ae && ae !== document.body && backdrop.contains(ae) && ae !== first) return;
    try { first.focus(); if (first.select && first.tagName === 'INPUT' && first.type !== 'file') first.select(); } catch (_) { /* ignore */ }
  };
  if (first) { focusFirst(); setTimeout(focusFirst, 40); }
}
// Késleltetett fókusz: csak akkor lép életbe, ha a felhasználó (vagy egy teszt) még nem egy másik látható mezőben gépel.
function safeFocus(el, { select = false, caretEnd = false } = {}) {
  if (!el || !document.body.contains(el) || el.disabled) return false;
  const ae = document.activeElement;
  const isField = (n) => !!n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable);
  if (ae && ae !== el && isField(ae) && ae.getClientRects().length > 0) return false;
  try {
    el.focus();
    if (select && typeof el.select === 'function') el.select();
    else if (caretEnd && typeof el.setSelectionRange === 'function') el.setSelectionRange(el.value.length, el.value.length);
    return true;
  } catch (_) { return false; }
}
function closeModal(force = false) {
  if (!ui.modal) return;
  if (ui.modal.isStatic && !force) return;
  const cb = ui.modal.onClose;
  ui.modal = null;
  $('#modalRoot').innerHTML = '';
  if (cb) { try { cb(); } catch (_) { /* ignore */ } }
}
function confirmDialog({ title, message, confirmLabel = 'Törlés', cancelLabel = 'Mégse', danger = true }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val) => { if (done) return; done = true; resolve(val); };
    openModal(`${modalHeader(title)}<div class="modal-body"><div class="modal-note">${esc(message)}</div></div><div class="modal-foot"><button class="btn btn-ghost" data-cancel>${esc(cancelLabel)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm>${esc(confirmLabel)}</button></div>`, { onClose: () => finish(false) });
    // Előbb oldjuk fel a Promise-t, mert a closeModal az onClose-on át finish(false)-t/null-t hívna.
    $('[data-cancel]').onclick = () => { finish(false); closeModal(true); };
    $('[data-confirm]').onclick = () => { finish(true); closeModal(true); };
  });
}
function promptDialog({ title, sub = '', label = '', value = '', placeholder = '', confirmLabel = 'Mentés', multiline = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (val) => { if (done) return; done = true; resolve(val); };
    const field = multiline
      ? `<textarea class="input" id="promptInput" rows="4" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input class="input" id="promptInput" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" autofocus>`;
    openModal(`${modalHeader(title, sub)}<div class="modal-body"><div class="field">${label ? `<label for="promptInput">${esc(label)}</label>` : ''}${field}</div></div><div class="modal-foot"><button class="btn btn-ghost" data-cancel>Mégse</button><button class="btn btn-primary" data-confirm>${esc(confirmLabel)}</button></div>`, { onClose: () => finish(null) });
    const input = $('#promptInput');
    const submit = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } finish(v); closeModal(true); };
    $('[data-cancel]').onclick = () => { finish(null); closeModal(true); };
    $('[data-confirm]').onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  });
}

/* --------------------------- témák, beállítások ------------------------- */
function resolvedTheme() {
  const t = state.settings.theme || 'light';
  if (t === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return t === 'dark' ? 'dark' : 'light';
}
function applyTheme() { document.documentElement.dataset.theme = resolvedTheme(); }
const DEFAULT_SIDEBAR_W = 270;
const DEFAULT_PANEL_W = 520;
function railWidthPx() { const r = $('#rightRail'); const w = r ? r.getBoundingClientRect().width : 0; return w || 60; }
/* A három oszlop szélességét a --sidebar-w és a --panel-w változók adják; a chat a maradékot kapja. */
function applyPaneWidths() {
  const vw = window.innerWidth || 1440;
  const rail = railWidthPx();
  const sidebarW = clamp(Math.round(Number(state.settings.sidebarWidth) || DEFAULT_SIDEBAR_W), 200, 520);
  const maxPanel = Math.max(340, Math.min(900, vw - sidebarW - rail - 240));
  const panelW = clamp(Math.round(Number(state.settings.panelWidth) || DEFAULT_PANEL_W), 340, maxPanel);
  state.panel.width = panelW;
  document.documentElement.style.setProperty('--sidebar-w', `${sidebarW}px`);
  document.documentElement.style.setProperty('--panel-w', `${panelW}px`);
  const sp = $('#sidepanel'); if (sp) sp.style.setProperty('--panel-w', `${panelW}px`);
}
function applyPanelWidth() { applyPaneWidths(); }
/* Húzható választók: oldalsáv (bal), oldalpanel (jobb). Dupla kattintás = alapméret. */
function initPaneResizers() {
  const sideRes = $('#sidebarResizer');
  const panelRes = $('#panelResizer');
  const sidepanel = $('#sidepanel');
  const startDrag = (el, e, onMove, onEnd) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    el.classList.add('dragging'); document.body.classList.add('pane-resizing');
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    const move = (ev) => onMove(ev);
    const end = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      el.classList.remove('dragging'); document.body.classList.remove('pane-resizing');
      try { el.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (onEnd) onEnd();
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  if (sideRes) {
    sideRes.addEventListener('pointerdown', (e) => startDrag(sideRes, e, (ev) => {
      const vw = window.innerWidth; const rail = railWidthPx();
      const zoom = document.body.classList.contains('panel-zoom');
      const maxW = state.panel.open && !zoom ? vw - state.panel.width - rail - 240 : vw - rail - 320;
      const w = clamp(Math.round(ev.clientX), 200, Math.max(200, Math.min(520, maxW)));
      state.settings.sidebarWidth = w; applyPaneWidths();
    }, () => inv('settings:update', { patch: { sidebarWidth: state.settings.sidebarWidth } })));
    sideRes.addEventListener('dblclick', () => { state.settings.sidebarWidth = DEFAULT_SIDEBAR_W; applyPaneWidths(); inv('settings:update', { patch: { sidebarWidth: DEFAULT_SIDEBAR_W } }); });
  }
  if (panelRes) {
    panelRes.addEventListener('pointerdown', (e) => {
      if (!state.panel.open) return;
      const zoom = document.body.classList.contains('panel-zoom');
      startDrag(panelRes, e, (ev) => {
        const vw = window.innerWidth; const rail = railWidthPx();
        if (zoom) {
          // nagyítás módban a választó a chat oszlop szélét húzza (a chat az oldalsáv helyén van)
          const w = clamp(Math.round(ev.clientX), 220, Math.max(220, Math.min(620, vw - rail - 360)));
          state.settings.sidebarWidth = w; applyPaneWidths();
        } else {
          const rect = sidepanel.getBoundingClientRect();
          const maxW = Math.max(340, Math.min(900, vw - (Number(state.settings.sidebarWidth) || DEFAULT_SIDEBAR_W) - rail - 240));
          const w = clamp(Math.round(rect.right - ev.clientX), 340, maxW);
          state.settings.panelWidth = w; applyPaneWidths();
        }
      }, () => inv('settings:update', { patch: zoom ? { sidebarWidth: state.settings.sidebarWidth } : { panelWidth: state.settings.panelWidth } }));
    });
    panelRes.addEventListener('dblclick', () => {
      if (!state.panel.open) return;
      if (document.body.classList.contains('panel-zoom')) { state.settings.sidebarWidth = DEFAULT_SIDEBAR_W; applyPaneWidths(); inv('settings:update', { patch: { sidebarWidth: DEFAULT_SIDEBAR_W } }); }
      else { state.settings.panelWidth = DEFAULT_PANEL_W; applyPaneWidths(); inv('settings:update', { patch: { panelWidth: DEFAULT_PANEL_W } }); }
    });
  }
}
function applyState(st) {
  state.settings = { ...state.settings, ...(st.settings || {}) };
  state.settings.provider = { ...state.settings.provider, ...((st.settings || {}).provider || {}) };
  state.agents = st.agents || [];
  state.groups = st.groups || [];
  state.notes = st.notes || { notes: [], folders: [], preferences: { font: 'sans', fontSize: 15, mode: 'wysiwyg' } };
  state.collab = st.collab || { tasks: [], pages: [], messages: [] };
  state.conversations = st.conversations || [];
  state.browserStates = st.browserStates || {};
  state.vaultInfo = st.vaultInfo || { providerKeySet: false, secrets: [] };
  state.mcp = st.mcp || { servers: [] };
  state.schedule = st.schedule || { tasks: [] };
  state.team = st.team || { tasks: [], stats: {}, members: [], leadId: '' };
  state.dataDir = st.dataDir || '';
  state.protection = st.protection || null;
  state.version = st.version || '';
  state.platform = st.platform || '';
  state.encryptionAvailable = !!st.encryptionAvailable;
  state.kb = st.kb || { bases: [] };
  state.fk = st.fk || { files: [] };
  state.editor = st.editor || { docs: [], defaultDir: '', quickDirs: [], sep: '/' };
  state.snippets = st.snippets || [];
  state.account = st.account || { configured: false, signedIn: false, user: null };
  state.channels = st.channels || { channels: [], types: {}, webhookPort: 3950, webhookBase: '' };
  state.jobs = st.jobs || { jobs: [], counts: {}, total: 0 };
  state.macros = st.macros || { macros: [], recordings: [], total: 0 };
  state.watchers = st.watchers || { watchers: [], total: 0, active: 0 };
  state.undo = st.undo || { entries: [], total: 0, active: 0 };
  state.background = st.background || { supported: false, registered: false };
  state.budget = st.budget || null;
  for (const r of st.activeRuns || []) {
    state.runs.set(r.conversationId, r.runId);
    if (!state.streaming.has(r.conversationId)) state.streaming.set(r.conversationId, '');
  }
  applyTheme();
  applyPanelWidth();
}

/* ------------------------------ oldalsáv -------------------------------- */
function initSidebarShell() {
  $('#sidebar').innerHTML = `
    <div class="brand-row">
      <div class="brand">
        <div class="brand-mark">T</div>
        <div><div class="brand-name">TreeAI</div><div class="brand-sub">a te AI-csapatod</div></div>
      </div>
      <button class="icon-btn" id="newAgentBtn" title="Új ügynök létrehozása">${I('plus', 18)}</button>
    </div>
    <div class="sidebar-pad">
      <div class="kind-switch" id="kindSwitch" role="tablist" aria-label="Ügynök típusa">
        <button data-kind="bit" role="tab"><span data-kind-label="bit">TreeBit</span><span class="seg-count" data-kind-count="bit">0</span></button>
        <button data-kind="byte" role="tab"><span data-kind-label="byte">TreeByte</span><span class="seg-count" data-kind-count="byte">0</span></button>
      </div>
      <div class="sidebar-search">${I('search', 15)}<input id="sidebarSearch" type="search" placeholder="Keresés a TreeByte között…" autocomplete="off" spellcheck="false"></div>
    </div>
    <div class="sidebar-scroll" id="sidebarScroll">
      <div id="searchResults" class="search-results" style="display:none"></div>
      <div id="sidebarLists">
        <div class="section-label"><span id="agentsLabel">TreeByte</span></div>
        <div id="agentList"></div>
        <div id="groupsSection">
          <div class="section-label"><span>Csapatok</span><button class="label-add" id="newGroupBtn">${I('plus', 12)} Új csapat</button></div>
          <div id="groupList"></div>
        </div>
        <div id="sidebarTip" class="collab-empty" style="margin-top:14px">A TreeByte önálló munkatársak: saját böngészővel, munkaterülettel és memóriával. A TreeBit mindenes asszisztensek.</div>
      </div>
    </div>
    <div class="sidebar-foot">
      <button class="sidebar-foot-btn" id="openEditorBtn" title="Szerkesztő (+ File): írj bármit, és mentsd a gépre bárhová">${I('filePlus', 16)} + File szerkesztő</button>
      <button class="sidebar-foot-btn" id="openNotesBtn">${I('note', 16)} Jegyzetfüzet <span class="kbd kbd-hint">Ctrl+J</span></button>
      <div class="sidebar-foot-row">
        <button class="data-chip" id="dataChip" title="Adatmappa megnyitása">${I('shield', 13)}<span>${esc(state.dataDir || 'Helyi adatmappa')}</span></button>
        <button class="icon-btn" id="settingsBtn" title="Beállítások (Ctrl+,)">${I('settings', 17)}</button>
      </div>
    </div>`;
  $('#kindSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-kind]');
    if (btn) setKindFilter(btn.dataset.kind);
  });
  const searchInput = $('#sidebarSearch');
  searchInput.addEventListener('input', () => { state.search = searchInput.value.trim(); state.searchHits = []; onSidebarSearch(); });
  $('#searchResults').addEventListener('click', onSearchResultClick);
  $('#newAgentBtn').addEventListener('click', () => openAgentModal(null, state.kindFilter));
  $('#newGroupBtn').addEventListener('click', () => openGroupModal(null));
  $('#openNotesBtn').addEventListener('click', () => openPanel('notes'));
  $('#openEditorBtn').addEventListener('click', () => openPanel('editor'));
  $('#dataChip').addEventListener('click', () => api.invoke('app:openDataDir').then((r) => { if (r && r.ok === false) toast(r.error || 'A mappa nem nyitható meg.', 'error'); }));
  $('#settingsBtn').addEventListener('click', () => openSettings('model'));
  $('#agentList').addEventListener('click', onSidebarAgentClick);
  $('#groupList').addEventListener('click', onSidebarGroupClick);
}

/* A bal oldali egyetlen kereső: az aktuális fül (TreeBit / TreeByte) ügynökei,
 * a TreeByte fülön a csapatok, és a fülhöz tartozó beszélgetések üzenetei. */
function sidebarSearchPlaceholder() {
  return state.kindFilter === 'bit' ? 'Keresés a TreeBit között…' : 'Keresés a TreeByte között…';
}
let sidebarSearchTimer = null;
function onSidebarSearch() {
  const raw = (state.search || '').trim();
  if (!raw) { state.searchHits = []; state.searchSeq += 1; renderSidebarLists(); return; }
  renderSidebarLists();
  clearTimeout(sidebarSearchTimer);
  const seq = ++state.searchSeq;
  const kind = state.kindFilter;
  sidebarSearchTimer = setTimeout(async () => {
    const res = await inv('search:conversations', { query: raw, kind });
    if (seq !== state.searchSeq) return;
    if ((state.search || '').trim() !== raw || state.kindFilter !== kind) return;
    state.searchHits = (res && res.ok && Array.isArray(res.hits)) ? res.hits : [];
    renderSidebarLists();
  }, 110);
}
function clearSidebarSearch() {
  state.search = ''; state.searchHits = []; state.searchSeq += 1;
  clearTimeout(sidebarSearchTimer);
  const inp = $('#sidebarSearch'); if (inp) inp.value = '';
}
function applyOwnerSelection(type, id) {
  if (type === 'group') {
    if (!groupById(id)) return false;
    state.selection = { type: 'group', id };
    state.kindFilter = 'byte';
  } else {
    const a = agentById(id);
    if (!a) return false;
    state.selection = { type: 'agent', id: a.id };
    state.kindFilter = a.kind;
  }
  try { localStorage.setItem('treeai.kindFilter', state.kindFilter); } catch (_) { /* ignore */ }
  persistSelection();
  state.convId = null; state.conversation = null; state.loadingConv = false;
  renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
  if (state.panel.open) onSelectionChangedForPanel();
  return true;
}
function onSearchResultClick(e) {
  const convEl = e.target.closest('[data-hit-conv]');
  if (convEl) {
    const id = convEl.dataset.hitConv;
    const hit = state.searchHits.find((h) => h.conversationId === id);
    clearSidebarSearch();
    if (hit) applyOwnerSelection(hit.ownerType, hit.ownerId);
    renderSidebarLists();
    openConversation(id);
    return;
  }
  const agentEl = e.target.closest('[data-hit-agent]');
  if (agentEl) { const id = agentEl.dataset.hitAgent; clearSidebarSearch(); selectOwner('agent', id); return; }
  const groupEl = e.target.closest('[data-hit-group]');
  if (groupEl) { const id = groupEl.dataset.hitGroup; clearSidebarSearch(); selectOwner('group', id); return; }
}
function renderSearchResults(q, rawQ) {
  const kind = state.kindFilter;
  const label = kind === 'bit' ? 'TreeBit' : 'TreeByte';
  const agents = state.agents.filter((a) => a.kind === kind && `${a.name} ${a.tagline || ''} ${a.description || ''}`.toLowerCase().includes(q));
  const groups = kind === 'byte' ? state.groups.filter((g) => `${g.name} ${g.description || ''}`.toLowerCase().includes(q)) : [];
  const hits = (state.searchHits || []).filter((h) => h.kind === kind);
  const parts = [];
  if (agents.length) {
    parts.push(`<div class="section-label"><span>${label} (${agents.length})</span></div>`);
    for (const a of agents) {
      parts.push(`<button class="search-hit agent-hit" data-hit-agent="${esc(a.id)}" title="${esc(a.name)}">${avatarHtml(a, 'sm')}<span class="search-hit-main"><span class="conv-hit-title">${esc(a.name)}</span><span class="conv-hit-meta">${esc(a.tagline || kindLabel(a.kind))}</span></span></button>`);
    }
  }
  if (groups.length) {
    parts.push(`<div class="section-label"><span>Csapatok (${groups.length})</span></div>`);
    for (const g of groups) {
      parts.push(`<button class="search-hit group-hit" data-hit-group="${esc(g.id)}" title="${esc(g.name)}">${groupAvatarHtml(g)}<span class="search-hit-main"><span class="conv-hit-title">${esc(g.name)}</span><span class="conv-hit-meta">${(g.memberIds || []).length} tag</span></span></button>`);
    }
  }
  if (hits.length) {
    parts.push(`<div class="section-label"><span>Beszélgetések (${hits.length})</span></div>`);
    const whereLabel = { title: 'cím', user: 'kérdés', assistant: 'válasz' };
    for (const h of hits) {
      parts.push(`<button class="conv-hit" data-hit-conv="${esc(h.conversationId)}" title="${esc(h.title || '')}"><span class="conv-hit-title">${esc(h.title || 'Új beszélgetés')}</span><span class="conv-hit-meta">${esc(h.ownerName || '')} · ${whereLabel[h.where] || 'találat'}</span>${h.snippet ? `<span class="conv-hit-preview">${esc(h.snippet)}</span>` : ''}</button>`);
    }
  }
  if (!parts.length) return `<div class="collab-empty">Nincs találat erre a keresésre: „${esc(rawQ)}”.</div>`;
  return parts.join('');
}

function renderSidebarLists() {
  if (!$('#agentList')) return;
  const bits = state.agents.filter((a) => a.kind === 'bit');
  const bytes = state.agents.filter((a) => a.kind === 'byte');
  $$('#kindSwitch [data-kind]').forEach((b) => {
    const k = b.dataset.kind;
    b.classList.toggle('active', k === state.kindFilter);
    b.setAttribute('aria-selected', k === state.kindFilter ? 'true' : 'false');
    const count = $('[data-kind-count]', b); if (count) count.textContent = String(k === 'bit' ? bits.length : bytes.length);
  });
  const label = $('#agentsLabel');
  if (label) label.textContent = state.kindFilter === 'bit' ? 'TreeBit' : 'TreeByte';
  const tip = $('#sidebarTip');
  if (tip) tip.textContent = state.kindFilter === 'bit'
    ? 'A TreeBit mindenes asszisztensek: beszélgetés, jegyzetek, memória. Egy TreeByte ügynöknél többet is tudnak, de nincs saját böngészőjük vagy parancssoruk.'
    : 'A TreeByte önálló munkatársak: saját böngészővel, munkaterülettel és memóriával. Egymásnak is átadhatnak feladatot.';
  const searchInput = $('#sidebarSearch');
  if (searchInput) searchInput.placeholder = sidebarSearchPlaceholder();
  const groupsSection = $('#groupsSection');
  if (groupsSection) groupsSection.style.display = state.kindFilter === 'byte' ? '' : 'none';
  const rawQ = (state.search || '').trim();
  const q = rawQ.toLowerCase();
  const searchResults = $('#searchResults');
  const listsWrap = $('#sidebarLists');
  if (searchResults) {
    if (rawQ) {
      searchResults.innerHTML = renderSearchResults(q, rawQ);
      searchResults.style.display = '';
    } else { searchResults.innerHTML = ''; searchResults.style.display = 'none'; }
    if (listsWrap) listsWrap.style.display = rawQ ? 'none' : '';
  }
  const list = state.kindFilter === 'bit' ? bits : bytes;
  const runningConvIds = new Set(state.runs.keys());
  const html = [];
  if (!list.length) {
    html.push(`<div class="collab-empty">Még nincs ${state.kindFilter === 'bit' ? 'TreeBit' : 'TreeByte'} ebben a csoportban. Hozz létre egyet a bal felső + gombbal.</div>`);
  }
  for (const a of list) {
    const active = state.selection.type === 'agent' && state.selection.id === a.id;
    const convs = active ? conversationsForOwner('agent', a.id) : [];
    const unread = unreadCount(a.id);
    const hasRunning = state.conversations.some((c) => c.ownerType === 'agent' && c.ownerId === a.id && runningConvIds.has(c.id));
    html.push(`<div class="agent-block">
      <div class="agent-item ${active ? 'active' : ''}" data-agent-id="${esc(a.id)}" title="${esc(a.tagline || a.name)}">
        ${avatarHtml(a)}
        <div class="agent-info">
          <div class="agent-name-row"><span class="agent-name">${esc(a.name)}</span></div>
          <div class="agent-tagline">${esc(a.tagline || kindLabel(a.kind))}</div>
        </div>
        <div class="agent-side">
          ${hasRunning ? '<span class="running-dot" title="Dolgozik"></span>' : ''}
          ${unread ? `<span class="unread-dot" title="Olvasatlan üzenet">${unread}</span>` : ''}
          <button class="agent-edit-btn" data-edit-agent="${esc(a.id)}" title="Ügynök szerkesztése">${I('edit', 14)}</button>
        </div>
      </div>
      ${active ? renderConvSublist('agent', a.id, convs) : ''}
    </div>`);
  }
  $('#agentList').innerHTML = html.join('');

  const groups = state.groups;
  const ghtml = [];
  if (!groups.length) {
    ghtml.push(`<div class="collab-empty">Még nincs csapat. Hozz létre egyet, és a TreeByte tagok együtt dolgozhatnak benne.</div>`);
  }
  for (const g of groups) {
    const active = state.selection.type === 'group' && state.selection.id === g.id;
    const convs = active ? conversationsForOwner('group', g.id) : [];
    const members = (g.memberIds || []).map(agentById).filter(Boolean);
    const hasRunning = state.conversations.some((c) => c.ownerType === 'group' && c.ownerId === g.id && runningConvIds.has(c.id));
    ghtml.push(`<div class="agent-block">
      <div class="group-item ${active ? 'active' : ''}" data-group-id="${esc(g.id)}" title="${esc(g.description || g.name)}">
        ${groupAvatarHtml(g)}
        <div class="agent-info">
          <div class="agent-name-row"><span class="agent-name">${esc(g.name)}</span></div>
          <div class="agent-tagline">${members.length} tag${g.leadId && agentById(g.leadId) ? ` · ${esc(agentById(g.leadId).name)} vezeti` : ''}</div>
        </div>
        <div class="agent-side">
          ${hasRunning ? '<span class="running-dot" title="Dolgozik"></span>' : ''}
          <button class="agent-edit-btn" data-edit-group="${esc(g.id)}" title="Csapat szerkesztése">${I('edit', 14)}</button>
        </div>
      </div>
      ${active ? renderConvSublist('group', g.id, convs) : ''}
    </div>`);
  }
  $('#groupList').innerHTML = ghtml.join('');
}

function renderConvSublist(type, id, convs) {
  const items = convs.map((c) => `<button class="conv-sub ${c.id === state.convId ? 'active' : ''}" data-conv-id="${esc(c.id)}" title="${esc(c.title)}">
      <span class="conv-sub-title">${esc(c.title || 'Új beszélgetés')}</span>
      ${c.kind === 'group' ? `<span class="conv-group-chip" title="Csoportos chat meghívókóddal – többen és az AI együtt">${I('users', 10)}<span>Csoport</span></span>` : ''}
      ${c.model ? `<span class="conv-model-chip" title="Saját AI-modell: ${esc(c.model)}">${I('cpu', 10)}<span>${esc(c.model)}</span></span>` : ''}
      <span class="conv-del" data-del-conv="${esc(c.id)}" title="Beszélgetés törlése">${I('x', 12)}</span>
    </button>`).join('');
  // Ha már van üres (0 üzenetes) beszélgetés, nem kell külön „+ Új beszélgetés” gomb.
  const hasEmpty = convs.some((c) => (c.messageCount || 0) === 0);
  return `<div class="conv-sublist">${items}
    ${hasEmpty ? '' : `<button class="conv-sub new" data-new-conv="${esc(type)}:${esc(id)}">${I('plus', 12)} Új beszélgetés</button>`}
  </div>`;
}

function onSidebarAgentClick(e) {
  const edit = e.target.closest('[data-edit-agent]');
  if (edit) { e.stopPropagation(); const a = agentById(edit.dataset.editAgent); if (a) openAgentModal(a); return; }
  const delConv = e.target.closest('[data-del-conv]');
  if (delConv) { e.stopPropagation(); deleteConversation(delConv.dataset.delConv); return; }
  const newConv = e.target.closest('[data-new-conv]');
  if (newConv) { e.stopPropagation(); newConversationForSelection(); return; }
  const conv = e.target.closest('[data-conv-id]');
  if (conv) { e.stopPropagation(); openConversation(conv.dataset.convId); return; }
  const item = e.target.closest('[data-agent-id]');
  if (item) selectOwner('agent', item.dataset.agentId);
}
function onSidebarGroupClick(e) {
  const edit = e.target.closest('[data-edit-group]');
  if (edit) { e.stopPropagation(); const g = groupById(edit.dataset.editGroup); if (g) openGroupModal(g); return; }
  const delConv = e.target.closest('[data-del-conv]');
  if (delConv) { e.stopPropagation(); deleteConversation(delConv.dataset.delConv); return; }
  const newConv = e.target.closest('[data-new-conv]');
  if (newConv) { e.stopPropagation(); newConversationForSelection(); return; }
  const conv = e.target.closest('[data-conv-id]');
  if (conv) { e.stopPropagation(); openConversation(conv.dataset.convId); return; }
  const item = e.target.closest('[data-group-id]');
  if (item) selectOwner('group', item.dataset.groupId);
}

function persistSelection() {
  try { localStorage.setItem('treeai.selection', JSON.stringify(state.selection)); } catch (_) { /* ignore */ }
}
function setKindFilter(kind) {
  if (kind !== 'bit' && kind !== 'byte') return;
  state.kindFilter = kind;
  try { localStorage.setItem('treeai.kindFilter', kind); } catch (_) { /* ignore */ }
  if ((state.search || '').trim()) { state.searchHits = []; onSidebarSearch(); }
  const current = currentOwner();
  const currentMatches = current && current.type === 'agent' && current.agent.kind === kind;
  if (!currentMatches) {
    const first = state.agents.find((a) => a.kind === kind);
    if (first) { selectOwner('agent', first.id); return; }
    state.selection = { type: 'none', id: null }; state.convId = null; state.conversation = null;
    renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
  } else {
    renderSidebarLists();
  }
}
function selectOwner(type, id, opts = {}) {
  if (type === 'agent' && !agentById(id)) return;
  if (type === 'group' && !groupById(id)) return;
  if (typeof closeZoomList === 'function') closeZoomList();
  state.selection = { type, id };
  if (type === 'agent') {
    const a = agentById(id);
    if (a && a.kind !== state.kindFilter) { state.kindFilter = a.kind; try { localStorage.setItem('treeai.kindFilter', a.kind); } catch (_) { /* ignore */ } }
  }
  persistSelection();
  state.convId = null; state.conversation = null; state.loadingConv = false;
  renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
  if (state.panel.open) onSelectionChangedForPanel();
  if (!opts.skipEnsure) ensureConversationForSelection();
}

/* ------------------------- beszélgetés kezelés -------------------------- */
async function ensureConversationForSelection() {
  const owner = currentOwner();
  if (!owner) { state.convId = null; state.conversation = null; renderChat(); renderComposer(); return; }
  const type = owner.type; const id = owner.type === 'agent' ? owner.agent.id : owner.group.id;
  const existing = conversationsForOwner(type, id)[0];
  if (existing) { await openConversation(existing.id); return; }
  if (type === 'group' && !owner.members.length) {
    state.conversation = null; renderChat(); renderComposer();
    return;
  }
  const res = await inv('conversation:create', { ownerType: type, ownerId: id });
  if (!res.ok) { toast(res.error || 'Nem sikerült beszélgetést létrehozni.', 'error'); state.conversation = null; renderChat(); renderComposer(); return; }
  const conv = res.conversation;
  if (!state.conversations.some((c) => c.id === conv.id)) {
    state.conversations.unshift({ id: conv.id, ownerType: conv.ownerType, ownerId: conv.ownerId, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt, messageCount: 0, preview: '' });
  }
  // Ha közben másra váltott a felhasználó, ne nyissuk meg felül.
  const stillOwner = state.selection.type === type && state.selection.id === id;
  if (!stillOwner) return;
  await openConversation(conv.id);
}
async function openConversation(id) {
  if (!id) return;
  if (state.convId === id && state.conversation && state.conversation.id === id) return;
  if (typeof closeZoomList === 'function') closeZoomList();
  state.convId = id; state.loadingConv = true; state.conversation = null;
  renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
  const res = await inv('conversation:get', id);
  if (state.convId !== id) return;
  state.loadingConv = false;
  if (!res.ok) { toast(res.error || 'A beszélgetés nem található.', 'error'); state.convId = null; state.conversation = null; renderTopbar(); renderChat(); renderComposer(); return; }
  state.conversation = res.conversation;
  // 0.3.5: csoportos chatnél jelezzük a főfolyamatnak, hogy ez a beszélgetés látszik (sűrűbb szinkron).
  try { inv('group:visible', res.conversation.kind === 'group' ? id : null); } catch (_) { /* ignore */ }
  // A meta adatokat is frissítjük (pl. cím).
  const meta = convMetaById(id);
  if (meta) { meta.title = res.conversation.title; meta.messageCount = (res.conversation.messages || []).length; }
  renderSidebarLists(); renderTopbar(); renderChat(true); renderComposer();
  if (state.panel.open && state.panel.tab === 'tasks') renderTasksView();
  // 0.4.0: másik beszélgetésben a kereső üresen kezd.
  if (typeof chatSearch !== 'undefined' && chatSearch.open) {
    chatSearch.query = ''; chatSearch.hits = []; chatSearch.idx = -1; chatSearch.lastQuery = '';
    const inp = $('#chatSearchInput'); if (inp) { inp.value = ''; try { inp.focus(); } catch (_) { /* ignore */ } }
    updateChatSearchCount();
  }
}
async function newConversationForSelection() {
  const owner = currentOwner(); if (!owner) return;
  const type = owner.type; const id = owner.type === 'agent' ? owner.agent.id : owner.group.id;
  if (type === 'group' && !owner.members.length) { toast('A csapatnak még nincs tagja. Szerkeszd a csapatot.', 'error'); return; }
  const res = await inv('conversation:create', { ownerType: type, ownerId: id });
  if (!res.ok) { toast(res.error || 'Nem sikerült létrehozni.', 'error'); return; }
  const conv = res.conversation;
  if (!state.conversations.some((c) => c.id === conv.id)) state.conversations.unshift({ id: conv.id, ownerType: conv.ownerType, ownerId: conv.ownerId, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt, messageCount: 0, preview: '' });
  await openConversation(conv.id);
  const input = $('#composerInput'); if (input) input.focus();
}
async function renameCurrentConversation() {
  if (!state.convId) return;
  const current = state.conversation?.title || convMetaById(state.convId)?.title || 'Új beszélgetés';
  const title = await promptDialog({ title: 'Beszélgetés átnevezése', label: 'Cím', value: current, placeholder: 'Beszélgetés címe', confirmLabel: 'Átnevezés' });
  if (!title) return;
  const res = await inv('conversation:rename', { id: state.convId, title });
  if (!res.ok) { toast(res.error || 'Nem sikerült átnevezni.', 'error'); return; }
  if (state.conversation) state.conversation.title = title;
  const meta = convMetaById(state.convId); if (meta) meta.title = title;
  renderSidebarLists(); renderTopbar();
}
async function deleteConversation(id) {
  const meta = convMetaById(id);
  const ok = await confirmDialog({ title: 'Beszélgetés törlése', message: `Biztosan törlöd a(z) „${meta?.title || 'Beszélgetés'}” beszélgetést? Az üzenetei véglegesen törlődnek.`, confirmLabel: 'Törlés' });
  if (!ok) return;
  if (state.runs.has(id)) { const runId = state.runs.get(id); await api.invoke('chat:stop', runId); }
  const res = await inv('conversation:delete', id);
  if (!res.ok) { toast(res.error || 'Nem sikerült törölni.', 'error'); return; }
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.convId === id) {
    state.convId = null; state.conversation = null; state.loadingConv = false;
    state.runs.delete(id); state.streaming.delete(id);
    await ensureConversationForSelection();
  } else {
    renderSidebarLists(); renderTopbar();
  }
}

/* -------------------------------- topbar -------------------------------- */
function renderTopbar() {
  const top = $('#topbar');
  // 0.4.5: ha a „…” menü nyitva van, és közben a fejléc újrarendelődik (pl. üzenet érkezik, költség frissül),
  // a menü maradjon nyitva – ne csukódjon be a felhasználó orra előtt.
  const prevMenuEl = top ? $('#topbarMoreMenu', top) : null;
  const keepMenuOpen = !!(prevMenuEl && !prevMenuEl.hidden);
  const owner = currentOwner();
  if (!owner) {
    top.innerHTML = `<div class="topbar-left"><button class="icon-btn zoom-back-btn" id="zoomBackBtn" title="Vissza a TreeBit / TreeByte listához">${I('arrowLeft', 17)}</button><div class="topbar-titles"><div class="topbar-title">TreeAI</div><div class="topbar-sub">Válassz vagy hozz létre ügynököt</div></div></div>
      <div class="topbar-right"></div>`;
    bindTopbar();
    return;
  }
  const isGroup = owner.type === 'group';
  const agent = isGroup ? owner.lead : owner.agent;
  const type = owner.type; const id = isGroup ? owner.group.id : owner.agent.id;
  const convs = conversationsForOwner(type, id);
  const title = isGroup ? owner.group.name : owner.agent.name;
  const sub = isGroup
    ? `${owner.members.length} tag · ${owner.lead ? owner.lead.name + ' vezeti' : 'nincs vezető'}`
    : (owner.agent.tagline || (owner.agent.kind === 'bit' ? 'Mindenes asszisztens' : 'Önálló munkatárs'));
  const badge = isGroup ? '<span class="badge group">Csapat</span>' : `<span class="badge ${owner.agent.kind}">${kindLabel(owner.agent.kind)}</span>`;
  // 0.3.5: csoportos chat (meghívókóddal, több ember + az AI együtt) – a beszélgetés jellege számít, nem a tulajdonos.
  const convIsGroup = !isGroup && ((state.conversation && state.conversation.id === state.convId && state.conversation.kind === 'group') || convMetaById(state.convId)?.kind === 'group');
  const convBadge = convIsGroup ? ' <span class="badge group" title="Csoportos chat: a tagok és az AI ugyanabban a beszélgetésben dolgoznak">Csoport</span>' : '';
  const groupBtn = convIsGroup
    ? `<button class="pill-btn accent" id="groupInviteBtn" aria-label="Meghívás" title="Csoportos chat: meghívókód, tagok, új kód, kilépés">${I('users', 15)}<span class="btn-label compact-hide">Meghívás</span></button>`
    : `<button class="icon-btn" id="groupInviteBtn" title="Csoportos chat: hozz létre csoportot, vagy csatlakozz meghívókóddal">${I('users', 16)}</button>`;
  const convOptions = convs.map((c) => `<option value="${esc(c.id)}" ${c.id === state.convId ? 'selected' : ''}>${esc(c.title || 'Új beszélgetés')}</option>`).join('');
  const compareCount = isGroup ? 0 : ((state.conversation?.id === state.convId ? state.conversation?.compareAgents : convMetaById(state.convId)?.compareAgents) || []).filter((id) => agentById(id)).length;
  // 0.3.1: havi költségkeret jelző (csak ha van beállított keret).
  const b = state.budget;
  const budgetPill = (b && Number(b.limitUsd) > 0)
    ? `<button class="budget-pill ${esc(b.level || 'ok')}" id="budgetPill" title="Havi becsült költség (${esc(b.monthLabel || '')}): ${fmtUsd(b.spentUsd)} / ${fmtUsd(b.limitUsd)} – ${Math.round(Number(b.pct) || 0)}%. Kattints a keret beállításához.">${I('wallet', 13)}<span>${Math.round(Number(b.pct) || 0)}%</span></button>`
    : '';
  // 0.3.5: a beszélgetés saját AI-modellje (ha nincs, a globális érvényes).
  const globalModel = (state.settings && state.settings.provider && state.settings.provider.model) || '';
  const convModel = ((state.conversation && state.conversation.id === state.convId ? state.conversation.model : convMetaById(state.convId)?.model) || '').trim();
  const shownModel = convModel || globalModel || 'Nincs modell';
  const modelPill = `<button class="pill-btn model-pill ${convModel ? 'accent' : ''}" id="chatModelBtn" title="A beszélgetés AI-modellje: ${esc(shownModel)}${convModel ? ' – saját modell ehhez a beszélgetéshez' : ' – a globális alapértelmezett'}. Kattints a váltáshoz.">${I('cpu', 14)}<span class="btn-label model-name">${esc(shownModel)}</span></button>`;
  // 0.3.9: chatenkénti gondolkodási szint választó (a modellválasztó mellett).
  const convReasoning = ((state.conversation && state.conversation.id === state.convId ? state.conversation.reasoning : convMetaById(state.convId)?.reasoning) || '').trim();
  const rsModel = convModel || globalModel;
  const rsSupported = reasoningSupportedModel(rsModel);
  // 0.4.0: a fejléc adaptív – a hosszú „Gondolkodás” felirat és a „nem támogatott” szöveg csak a „…” menüben
  // látszik teljes szövegként; a fejlécben a fogaskerék-ikon melletti rövid választó és egy figyelmeztető jel marad.
  const reasoningPill = `<label class="reasoning-pill ${convReasoning ? 'accent' : ''} ${rsSupported ? '' : 'unsupported'}" data-tb-prio="58" title="${rsSupported ? `A beszélgetés gondolkodási szintje: ${esc(REASONING_LABELS[convReasoning] || 'Alap')} – a modell a szolgáltató szokásos módján (reasoning effort / thinking / thinkingBudget) gondolkodik.` : `Ez a modell (${esc(rsModel || 'nincs beállítva')}) nem támogatja a gondolkodási szintet. A választás akkor is mentődik, és támogató modellnél érvényes.`}">${I('brain', 14)}<span class="btn-label reasoning-label">Gondolkodás</span><select id="chatReasoningSel" aria-label="Gondolkodási szint">${REASONING_OPTIONS.map(([v, l]) => `<option value="${v}" ${convReasoning === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${rsSupported ? '' : `<span class="reasoning-note">${I('alert', 12)}<span class="rn-text">nem támogatott</span></span>`}</label>`;
  top.innerHTML = `
    <div class="topbar-left">
      <button class="icon-btn zoom-back-btn" id="zoomBackBtn" title="Vissza a TreeBit / TreeByte listához">${I('arrowLeft', 17)}</button>
      ${isGroup ? groupAvatarHtml(owner.group, 'lg') : avatarHtml(owner.agent, 'lg')}
      <div class="topbar-titles">
        <div class="topbar-title">${esc(title)} ${badge}${convBadge}</div>
        <div class="topbar-sub">${esc(sub)}</div>
      </div>
    </div>
    <div class="topbar-right">
      <button class="icon-btn" id="globalSearchBtn" data-tb-prio="70" data-tb-label="Keresés az egész appban" title="Keresés az egész appban (Ctrl+K): üzenetek, jegyzetek, fájltudás, fájlnevek">${I('search', 16)}</button>
      <button class="icon-btn" id="chatSearchBtn" data-tb-prio="66" data-tb-label="Keresés a beszélgetésben" title="Keresés ebben a beszélgetésben (Ctrl+F): üzenetek, csoportos chat tagjainak üzenetei is">${I('search', 15)}</button>
      ${budgetPill.replace('<button ', '<button data-tb-prio="62" data-tb-label="Havi költségkeret" ')}
      ${groupBtn.replace('<button ', '<button data-tb-prio="80" data-tb-label="Csoportos chat" ')}
      <div class="conv-select-wrap" data-tb-prio="100" data-tb-keep="1">
        <select class="conv-select" id="convSelect" title="Beszélgetés választása">${convOptions || '<option value="">Új beszélgetés</option>'}</select>
        ${I('chevronDown', 13)}
      </div>
      ${modelPill.replace('<button ', '<button data-tb-prio="92" ')}
      ${reasoningPill}
      ${(isGroup || convIsGroup) ? '' : `<button class="pill-btn accent call-pill" id="chatCallBtn" data-tb-prio="97" data-tb-label="TreeAI Live hívás" title="TreeAI Live: hanghívás a TreeAI-jal – beszélj hozzá, és ő a te nyelveden válaszol. Kamera és melléklet is kapcsolható.">${I('phone', 15)}<span class="btn-label compact-hide">Hívás</span></button>`}
      <button class="icon-btn" id="newConvBtn" data-tb-prio="96" data-tb-label="Új beszélgetés" title="Új beszélgetés (Ctrl+N)">${I('plus', 17)}</button>
      <button class="icon-btn" id="renameConvBtn" data-tb-prio="40" data-tb-label="Beszélgetés átnevezése" title="Beszélgetés átnevezése">${I('edit', 15)}</button>
      ${isGroup ? '' : `<button class="pill-btn ${compareCount ? 'accent' : ''}" id="compareBtn" data-tb-prio="46" data-tb-label="Összehasonlítás" title="Összehasonlítás: ugyanarra a kérdésre más ügynökök is válaszolnak">${I('users', 15)}<span class="btn-label compact-hide">Összehasonlítás${compareCount ? ` · ${compareCount}` : ''}</span></button>`}
      <button class="icon-btn" id="exportImgBtn" data-tb-prio="34" data-tb-label="Mentés képként (PNG)" title="Beszélgetés mentése képként (PNG)">${I('image', 15)}</button>
      <button class="icon-btn" id="exportPdfBtn" data-tb-prio="35" data-tb-label="Mentés PDF-be" title="Beszélgetés mentése PDF-be (A4 oldalak)">${I('file', 15)}</button>
      <button class="icon-btn" id="exportConvBtn" data-tb-prio="36" data-tb-label="Exportálás Markdownba" title="Beszélgetés exportálása Markdownba">${I('download', 15)}</button>
      ${isGroup
        ? `<button class="icon-btn" id="editGroupBtn" data-tb-prio="50" data-tb-label="Csapat szerkesztése" title="Csapat szerkesztése">${I('users', 16)}</button>`
        : `<button class="pill-btn accent" id="memoryBtn" data-tb-prio="50" data-tb-label="Memória" title="Az ügynök memóriájának szerkesztése">${I('brain', 15)}<span class="btn-label compact-hide">Memória${(owner.agent.memory || []).length ? ` · ${owner.agent.memory.length}` : ''}</span></button>`}
      <button class="icon-btn tb-more-btn" id="topbarMoreBtn" title="További műveletek" aria-haspopup="true" aria-expanded="false" hidden>${I('more', 16)}</button>
    </div>
    <div class="tb-more-menu" id="topbarMoreMenu" role="menu" hidden></div>`;
  topbarOrder = null;
  bindTopbar();
  fitTopbar();
  if (keepMenuOpen) {
    const m = $('#topbarMoreMenu', top); const b = $('#topbarMoreBtn', top);
    if (m && b && !b.hidden) { m.hidden = false; b.classList.add('active'); b.setAttribute('aria-expanded', 'true'); }
  }
}
function bindTopbar() {
  const top = $('#topbar');
  const sel = $('#convSelect', top);
  if (sel) sel.addEventListener('change', () => { if (sel.value) openConversation(sel.value); });
  const on = (id, fn) => { const el = $('#' + id, top); if (el) el.addEventListener('click', fn); };
  on('zoomBackBtn', () => { if (typeof toggleZoomList === 'function') toggleZoomList(); });
  on('newConvBtn', () => newConversationForSelection());
  on('renameConvBtn', () => renameCurrentConversation());
  on('editGroupBtn', () => { const owner = currentOwner(); if (owner?.type === 'group') openGroupModal(owner.group); });
  on('memoryBtn', () => { const owner = currentOwner(); if (owner?.type === 'agent') openMemoryModal(owner.agent); });
  on('compareBtn', () => openCompareModal());
  on('exportConvBtn', () => exportCurrentConversation());
  on('exportImgBtn', () => exportConversationAsImage());
  on('exportPdfBtn', () => exportConversationAsPdf());
  on('chatSearchBtn', () => toggleChatSearch());
  on('globalSearchBtn', () => { if (typeof openPalette === 'function') openPalette(); });
  on('budgetPill', () => openSettings('behavior'));
  on('chatModelBtn', () => { if (typeof openModelPicker === 'function') openModelPicker(); });
  // 0.7.0: TreeAI Live – hanghívás a TreeAI-jal (teljes képernyős hívásnézet, a chatben folytatódik).
  on('chatCallBtn', () => { if (window.TreeLive && typeof window.TreeLive.start === 'function') window.TreeLive.start(); });
  const rsSel = $('#chatReasoningSel', top);
  if (rsSel) rsSel.addEventListener('change', (e) => { e.stopPropagation(); setChatReasoning(e.target.value); });
  on('groupInviteBtn', () => {
    if (typeof openGroupInviteModal !== 'function') return;
    const conv = state.conversation && state.conversation.id === state.convId && state.conversation.kind === 'group' ? state.conversation : null;
    openGroupInviteModal(conv);
  });
  // 0.4.0: a „…” gomb a szűk helyen a menübe került gombokat nyitja meg.
  const moreBtn = $('#topbarMoreBtn', top);
  if (moreBtn) moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('#topbarMoreMenu', top); if (!m) return;
    const willOpen = m.hidden;
    closeTopbarMenu();
    if (willOpen) { m.hidden = false; moreBtn.classList.add('active'); moreBtn.setAttribute('aria-expanded', 'true'); }
  });
  const moreMenu = $('#topbarMoreMenu', top);
  if (moreMenu) moreMenu.addEventListener('click', (e) => {
    // a gondolkodás-választó legördülője maradjon nyitva, amíg a felhasználó választ
    if (e.target && e.target.closest && e.target.closest('.reasoning-pill')) return;
    setTimeout(closeTopbarMenu, 0);
  });
  if (!window.__treeaiTbBound) {
    window.__treeaiTbBound = true;
    document.addEventListener('mousedown', (e) => {
      const t = $('#topbar'); if (!t) return;
      const m = $('#topbarMoreMenu', t); if (!m || m.hidden) return;
      const b = $('#topbarMoreBtn', t);
      if ((b && b.contains(e.target)) || m.contains(e.target)) return;
      closeTopbarMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTopbarMenu(); }, true);
    window.addEventListener('resize', () => fitTopbar());
  }
  if (!window.__treeaiTbRO && top && typeof ResizeObserver === 'function') {
    window.__treeaiTbRO = new ResizeObserver(() => fitTopbar());
    window.__treeaiTbRO.observe(top);
  }
}
/* 0.4.0: adaptív fejléc. A .topbar-right gombjai prioritással (data-tb-prio) rendelkeznek. Ha nem férnek el,
 * előbb a másodlagos feliratok tűnnek el (tb-compact), majd a legkisebb prioritású gombok a „…” menübe kerülnek.
 * Így nyitott oldalpanellel vagy keskeny ablakban sem lóg ki semmi, és a gombok nem fedik egymást. */
let topbarOrder = null;
const TOPBAR_MIN_LEFT = 120;
function topbarTight() {
  const top = $('#topbar'); if (!top) return false;
  const right = $('.topbar-right', top); const left = $('.topbar-left', top);
  if (!right || getComputedStyle(right).display === 'none') return false;
  if (top.scrollWidth > top.clientWidth + 1) return true;
  const lw = left ? left.getBoundingClientRect().width : 0;
  return lw > 0 && lw < TOPBAR_MIN_LEFT;
}
function closeTopbarMenu() {
  const top = $('#topbar'); if (!top) return;
  const menu = $('#topbarMoreMenu', top); const more = $('#topbarMoreBtn', top);
  if (menu) menu.hidden = true;
  if (more) { more.classList.remove('active'); more.setAttribute('aria-expanded', 'false'); }
}
function fitTopbar() {
  const top = $('#topbar'); if (!top) return;
  const right = $('.topbar-right', top); const more = $('#topbarMoreBtn', top); const menu = $('#topbarMoreMenu', top);
  if (!right || !more || !menu) return;
  const keepOpen = !menu.hidden; // 0.4.5: újrarendezéskor a nyitott „…” menü maradjon nyitva
  closeTopbarMenu();
  if (!topbarOrder || !topbarOrder.length) topbarOrder = $$('.topbar-right > [data-tb-prio]', top);
  // 1) alaphelyzet: minden gomb a fejlécben, a feliratok láthatók
  for (const el of topbarOrder) right.insertBefore(el, more);
  menu.innerHTML = '';
  more.hidden = true;
  top.classList.remove('tb-compact');
  if (!topbarTight()) return;
  // 2) szűk hely: a másodlagos feliratok (Összehasonlítás, Memória) elrejtődnek
  top.classList.add('tb-compact');
  // 3) ha még így sem fér el, a legkisebb prioritású gombok a „…” menübe kerülnek
  let guard = 0;
  while (topbarTight() && guard++ < 30) {
    const inline = topbarOrder.filter((el) => el.parentElement === right && el.getAttribute('data-tb-keep') !== '1');
    if (!inline.length) break;
    const victim = inline.reduce((a, b) => (Number(b.getAttribute('data-tb-prio')) < Number(a.getAttribute('data-tb-prio')) ? b : a));
    menu.appendChild(victim);
    more.hidden = false;
  }
  if (!menu.children.length) { more.hidden = true; return; }
  // a menü sorai a fejléc eredeti sorrendjében jelenjenek meg
  for (const el of topbarOrder) if (el.parentElement === menu) menu.appendChild(el);
  if (keepOpen) { menu.hidden = false; more.classList.add('active'); more.setAttribute('aria-expanded', 'true'); }
}
/* 0.3.9: chatenkénti gondolkodási szint (reasoning effort) – a szolgáltatók szokásos módján. */
const REASONING_OPTIONS = [['', 'Alap'], ['off', 'Ki'], ['low', 'Alacsony'], ['medium', 'Közepes'], ['high', 'Magas']];
const REASONING_LABELS = { '': 'Alap', off: 'Ki', low: 'Alacsony', medium: 'Közepes', high: 'Magas' };
/** Támogatja-e a modell a gondolkodási szintet? (ugyanaz a névszűrő, mint a főfolyamatban) */
function reasoningSupportedModel(model, providerType) {
  const m = String(model || '').toLowerCase();
  if (!m) return false;
  const type = providerType || (state.settings && state.settings.provider && state.settings.provider.type) || 'openai';
  if (type === 'gemini') return /gemini-(2\.5|3)|gemini-2\.0-flash-thinking/.test(m);
  if (type === 'anthropic') return /claude-(3[-.]7|sonnet-4|opus-4|haiku-4|4[-.])/.test(m) && !/claude-3-(haiku|sonnet|opus)/.test(m);
  return /(^|[\/:])(o1|o3|o4|gpt-5|gpt-oss|deepseek-r1|deepseek-reasoner|qwq|qwen3|magistral|kimi-k2-thinking|glm-4\.[56]|ernie-x1|minimax-m2|grok-4|grok-3-mini|grok-code|reasoner|thinking)/.test(m) || /(deepseek-r1|reasoner|thinking)/.test(m);
}
async function setChatReasoning(value) {
  if (!state.convId) return;
  const v = ['off', 'low', 'medium', 'high'].includes(value) ? value : '';
  const res = await inv('chat:setReasoning', { conversationId: state.convId, reasoning: v });
  if (!res || !res.ok) { toast((res && res.error) || 'A gondolkodási szint mentése nem sikerült.', 'error'); return; }
  if (state.conversation && state.conversation.id === state.convId) { if (v) state.conversation.reasoning = v; else delete state.conversation.reasoning; }
  const meta = convMetaById(state.convId); if (meta) { if (v) meta.reasoning = v; else delete meta.reasoning; }
  renderTopbar();
  toast(v ? `Gondolkodási szint: ${REASONING_LABELS[v]}` : 'Gondolkodási szint: Alap (a modell döntése)');
}
function reasoningBlockHtml(text, streaming = false) {
  const t = String(text || '').trim();
  if (!t) return '';
  return `<details class="reasoning-block"${streaming ? ' open' : ''}><summary>${I('brain', 13)}<span>Gondolatmenet</span>${streaming ? '<span class="reasoning-live">gondolkodik…</span>' : ''}</summary><div class="reasoning-text">${esc(t)}</div></details>`;
}
/* 0.3.1: a beszélgetés mentése képként (PNG). */
async function exportConversationAsImage() {
  if (!state.conversation || !state.conversation.id) { toast('Nincs megnyitott beszélgetés.', 'error'); return; }
  if (!window.TreeExport) { toast('A képmentés nem érhető el.', 'error'); return; }
  try { await window.TreeExport.exportConversation(state.conversation, {}); }
  catch (err) { toast('A kép mentése nem sikerült: ' + (err && err.message ? err.message : err), 'error'); }
}
/* 0.4.0: a beszélgetés mentése PDF-be (A4 oldalak, oldalanként egy kép – a főfolyamat pdf-lib-bel fűzi össze). */
async function exportConversationAsPdf() {
  if (!state.conversation || !state.conversation.id) { toast('Nincs megnyitott beszélgetés.', 'error'); return; }
  if (!window.TreeExport || !window.TreeExport.exportConversationPdf) { toast('A PDF mentés nem érhető el.', 'error'); return; }
  try { await window.TreeExport.exportConversationPdf(state.conversation, {}); }
  catch (err) { toast('A PDF mentése nem sikerült: ' + (err && err.message ? err.message : err), 'error'); }
}

/* ------------------- 0.4.0: keresés a beszélgetésben -------------------- */
/* A fejléc keresője: az aktuális beszélgetés (csoportos chat esetén minden tag üzenetei is)
 * között keres, találatra ugrik és kiemeli az üzenetet. Ctrl+F nyitja. */
const chatSearch = { open: false, query: '', hits: [], idx: -1, timer: null, lastQuery: '' };
const foldText = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function chatSearchMessages() {
  const msgs = (state.conversation && Array.isArray(state.conversation.messages)) ? state.conversation.messages : [];
  const out = [];
  for (const m of msgs) {
    if (!m || !m.id) continue;
    if (m.role === 'activity' || m.role === 'plan') continue;
    const text = String(m.content || '');
    if (!text.trim()) continue;
    out.push({ id: m.id, role: m.role, sender: m.senderName || '', text });
  }
  return out;
}
function chatSearchSnippet(text, at, len) {
  const start = Math.max(0, at - 36);
  const end = Math.min(text.length, at + len + 70);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}
function updateChatSearchCount() {
  const el = $('#chatSearchCount'); if (!el) return;
  if (!chatSearch.query.trim()) { el.textContent = ''; return; }
  el.textContent = chatSearch.hits.length ? `${chatSearch.idx + 1} / ${chatSearch.hits.length}` : '0 / 0';
  el.classList.toggle('none', !chatSearch.hits.length);
}
function highlightChatHit(scroll = true) {
  $$('.msg.chat-hit').forEach((el) => el.classList.remove('chat-hit'));
  const hit = chatSearch.hits[chatSearch.idx];
  if (!hit) return;
  const el = document.querySelector(`.msg[data-msg-id="${CSS.escape(hit.id)}"]`);
  if (!el) return;
  el.classList.add('chat-hit');
  if (scroll) { try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { el.scrollIntoView(); } }
}
function runChatSearch(scroll = true) {
  const raw = chatSearch.query.trim();
  const q = foldText(raw);
  // 0.4.3: ha a kifejezés nem változott, csak az üzenetlista rajzolódott újra (pl. csoportos chatben
  // új üzenet érkezett), az aktuális találaton maradunk – nem ugrunk vissza az elsőre.
  const prevHit = (q === chatSearch.lastQuery && chatSearch.hits[chatSearch.idx]) ? chatSearch.hits[chatSearch.idx] : null;
  chatSearch.hits = [];
  chatSearch.idx = -1;
  chatSearch.lastQuery = q;
  if (q) {
    for (const m of chatSearchMessages()) {
      const hay = foldText(m.text);
      let at = hay.indexOf(q);
      const byText = at >= 0;
      if (!byText && m.sender && foldText(m.sender).includes(q)) at = 0;
      if (!byText && at < 0) continue;
      chatSearch.hits.push({ id: m.id, role: m.role, sender: m.sender, byText, snippet: byText ? chatSearchSnippet(m.text, at, q.length) : `${m.sender} üzenete` });
    }
  }
  if (chatSearch.hits.length) {
    const keep = prevHit ? chatSearch.hits.findIndex((h) => h.id === prevHit.id) : -1;
    chatSearch.idx = keep >= 0 ? keep : 0;
  }
  updateChatSearchCount();
  highlightChatHit(scroll);
}
function stepChatSearch(dir) {
  if (!chatSearch.hits.length) return;
  const n = chatSearch.hits.length;
  chatSearch.idx = (chatSearch.idx + dir + n) % n;
  updateChatSearchCount();
  highlightChatHit(true);
}
function ensureChatSearchBar() {
  const area = $('#chatArea'); if (!area) return null;
  let bar = $('#chatSearchBar');
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'chatSearchBar';
  bar.className = 'chat-search-bar';
  bar.innerHTML = `<span class="cs-ico">${I('search', 14)}</span>
    <input id="chatSearchInput" class="cs-input" type="text" placeholder="Keresés a beszélgetés üzenetei között…" aria-label="Keresés a beszélgetésben" autocomplete="off" spellcheck="false">
    <span id="chatSearchCount" class="cs-count"></span>
    <button class="icon-btn cs-btn cs-up" id="chatSearchPrev" title="Előző találat (Shift+Enter)">${I('chevronDown', 15)}</button>
    <button class="icon-btn cs-btn" id="chatSearchNext" title="Következő találat (Enter)">${I('chevronDown', 15)}</button>
    <button class="icon-btn cs-btn" id="chatSearchClose" title="Keresés bezárása (Esc)">${I('x', 15)}</button>`;
  area.insertBefore(bar, area.firstChild);
  const input = $('#chatSearchInput', bar);
  input.addEventListener('input', () => {
    chatSearch.query = input.value;
    if (chatSearch.timer) clearTimeout(chatSearch.timer);
    chatSearch.timer = setTimeout(() => { chatSearch.timer = null; runChatSearch(true); }, 140);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (chatSearch.timer) { clearTimeout(chatSearch.timer); chatSearch.timer = null; runChatSearch(true); } else stepChatSearch(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChatSearch(); }
  });
  $('#chatSearchPrev', bar).addEventListener('click', () => stepChatSearch(-1));
  $('#chatSearchNext', bar).addEventListener('click', () => stepChatSearch(1));
  $('#chatSearchClose', bar).addEventListener('click', () => closeChatSearch());
  return bar;
}
function openChatSearch() {
  if (!state.conversation || !state.conversation.id) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const bar = ensureChatSearchBar(); if (!bar) return;
  chatSearch.open = true;
  // 0.4.0: minden megnyitás tiszta lappal indul – a korábbi kifejezés nem marad a mezőben.
  chatSearch.query = ''; chatSearch.hits = []; chatSearch.idx = -1; chatSearch.lastQuery = '';
  bar.classList.add('open');
  const input = $('#chatSearchInput', bar);
  input.value = '';
  input.focus(); try { input.select(); } catch (_) { /* ignore */ }
  runChatSearch(false);
  highlightChatHit(false);
}
function closeChatSearch() {
  chatSearch.open = false;
  if (chatSearch.timer) { clearTimeout(chatSearch.timer); chatSearch.timer = null; }
  const bar = $('#chatSearchBar'); if (bar) bar.classList.remove('open');
  $$('.msg.chat-hit').forEach((el) => el.classList.remove('chat-hit'));
  const ta = $('#composerInput'); if (ta) ta.focus();
}
function toggleChatSearch() {
  if (chatSearch.open) closeChatSearch(); else openChatSearch();
}

/* ------------- 0.4.0: böngésző-kiterjesztésből érkező tartalom ------------ */
function extPromptText(p) {
  const title = String(p.title || 'Névtelen oldal').replace(/\s+/g, ' ').trim();
  const url = String(p.url || '').trim();
  const mode = p.mode === 'selection' ? 'selection' : (p.mode === 'link' ? 'link' : 'page');
  if (mode === 'link') return `Link a böngészőből: ${title}\n${url}\n\n`;
  if (mode === 'selection') {
    const sel = String(p.selection || p.text || '').trim();
    const quoted = sel.split(/\r?\n/).slice(0, 120).map((l) => '> ' + l).join('\n');
    return `Kijelölt szöveg a(z) „${title}” oldalról${url ? ` (${url})` : ''}:\n\n${quoted}\n\n`;
  }
  let text = String(p.text || '').trim();
  if (text.length > 8000) text = text.slice(0, 8000).replace(/\s+\S*$/, '') + '\n… (rövidítve)';
  return `Megnyitott oldal a böngészőből: „${title}”\nURL: ${url}\n\n${text}\n\n`;
}
async function receiveExtensionContent(p = {}) {
  try { if (ui.modal) closeModal(true); } catch (_) { /* ignore */ }
  const text = extPromptText(p);
  if (!text.trim()) { toast('Üres tartalom érkezett a böngészőből.', 'error'); return; }
  // A tartalom a TreeBit chatjébe kerül: ha épp TreeBit van kiválasztva, ott maradunk, különben a TreeBitet választjuk.
  let owner = currentOwner();
  if (!owner || owner.type !== 'agent' || owner.agent.kind !== 'bit') {
    const bit = state.agents.find((a) => a.kind === 'bit');
    if (!bit) { toast('Nincs TreeBit ügynök, ahova a tartalom kerülhetne.', 'error'); return; }
    selectOwner('agent', bit.id);
    // A kiválasztás aszinkron nyitja meg a beszélgetést – megvárjuk, amíg kész.
    for (let i = 0; i < 80 && !(state.convId && state.conversation && state.conversation.id === state.convId); i++) await new Promise((r) => setTimeout(r, 50));
  }
  if (!state.convId || !state.conversation) { toast('Nem sikerült megnyitni a TreeBit beszélgetését.', 'error'); return; }
  const convId = state.convId;
  const prev = ui.drafts.get(convId) || '';
  const draft = (prev ? prev.replace(/\s+$/, '') + '\n\n' : '') + text;
  ui.drafts.set(convId, draft);
  renderComposer();
  const ta = $('#composerInput');
  if (ta) { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ } }
  if (typeof autosizeComposer === 'function') autosizeComposer();
  if (typeof updateSendBtn === 'function') updateSendBtn();
  toast(p.mode === 'selection' ? 'Kijelölt szöveg megérkezett a böngészőből.' : (p.mode === 'link' ? 'Link megérkezett a böngészőből.' : 'Az oldal tartalma megérkezett a böngészőből.'), 'success');
}

/* ------------------------------ welcome --------------------------------- */
const BIT_SUGGESTIONS = [
  { icon: 'edit', title: 'Fogalmazz egy udvarias e-mailt', sub: 'Piszkozat egy fontos üzenethez', prompt: 'Fogalmazz egy udvarias e-mailt egy kollégámnak, amiért csúszik egy határidő.' },
  { icon: 'sparkles', title: 'Magyarázd el egyszerűen', sub: 'Bonyolult dolgok hétköznapi nyelven', prompt: 'Magyarázd el egyszerűen, hogyan működik a mesterséges intelligencia.' },
  { icon: 'note', title: 'Rendezzük jegyzetbe', sub: 'Ötletek és teendők struktúrában', prompt: 'Készíts egy jegyzetet az ötleteimből egy következő hétvégére.' },
  { icon: 'brain', title: 'Jegyezz meg valamit', sub: 'Tartós memória, amit bármikor szerkeszthetsz', prompt: 'Jegyezz meg, hogy a kedvenc italom a zöld tea.' }
];
function byteSuggestions(agent) {
  return [
    { icon: 'filePlus', title: 'Készíts egy fájlt', sub: 'A saját munkaterületén jön létre', prompt: 'Készíts egy fájlt a munkaterületemre!' },
    { icon: 'folderOpen', title: 'Írj a Fájltudásba', sub: 'Közös fájltár, minden TreeBit és TreeByte eléri', prompt: 'Írj egy fájlt a fájltudásba: jegyzet.md' },
    { icon: 'note', title: 'Készíts egy jegyzetet', sub: 'A notebookban jelenik meg', prompt: 'Készíts egy jegyzetet a mai teendőimről.' },
    { icon: 'globe', title: 'Nyiss meg egy weboldalt', sub: 'A saját böngészőjében dolgozik', prompt: 'Nyisd meg a https://example.com oldalt, és foglald össze, mi van rajta.' },
    { icon: 'brain', title: 'Jegyezz meg egy tényt', sub: 'Tartós memória, bármikor szerkesztheted', prompt: 'Jegyezz meg, hogy szeretem a zöld teát.' }
  ];
}
function welcomeHtml(owner) {
  if (owner.type === 'group') {
    const g = owner.group;
    const suggestions = [
      { icon: 'users', title: 'Osszátok meg a munkát', sub: 'A csapatvezető részfeladatot delegálhat a tagoknak', prompt: 'Osszátok meg egymás között a feladatot: készítsetek egy rövid összefoglalót a munkaterületünkről.' },
      { icon: 'note', title: 'Közös jegyzet készítése', sub: 'A notebook közös, mindenki odaír', prompt: 'Készítsetek egy közös jegyzetet a mai ötletekből.' },
      { icon: 'tasks', title: 'Feladat a közös táblára', sub: 'A Feladatok panelen követhető', prompt: 'Adj feladatot a közös táblára: heti összefoglaló elkészítése.' },
      { icon: 'globe', title: 'Kutassatok együtt', sub: 'A TreeByte tagok a saját böngészőjükben dolgoznak', prompt: 'Nézzetek utána a https://example.com oldalnak, és foglaljátok össze.' }
    ];
    return `<div class="welcome">
      <div class="welcome-avatar">${groupAvatarHtml(g, 'xl')}</div>
      <h1>${esc(g.name)}</h1>
      <div class="welcome-tagline">${esc(g.description || 'Közös munkatér a TreeByte csapatnak.')}</div>
      <div class="welcome-tags">${owner.members.map((m) => `<span class="cap-chip">${avatarHtml(m, 'xs')} ${esc(m.name)}${m.id === g.leadId ? ' · vezető' : ''}</span>`).join('')}</div>
      <div class="welcome-desc">Írj a csapatnak, és a vezető válaszol – vagy jelölj meg valakit <strong>@névvel</strong>. A csapat tagjai részfeladatot is kaphatnak egymástól, és mindenki a saját memóriájával, munkaterületével és böngészőjével dolgozik.</div>
      <div class="suggestion-grid">${suggestions.map((s) => `<button class="suggestion-card" data-suggest="${esc(s.prompt)}"><span class="suggestion-ico">${I(s.icon, 15)}</span><span><span class="suggestion-title">${esc(s.title)}</span><span class="suggestion-sub">${esc(s.sub)}</span></span></button>`).join('')}</div>
    </div>`;
  }
  const a = owner.agent;
  const caps = a.capabilities || {};
  const chips = [];
  chips.push(`<span class="cap-chip">${I('note', 12)} Jegyzetek</span>`);
  chips.push(`<span class="cap-chip">${I('brain', 12)} Memória</span>`);
  if (caps.files) chips.push(`<span class="cap-chip">${I('folder', 12)} Saját munkaterület</span>`);
  if (caps.browser) chips.push(`<span class="cap-chip">${I('globe', 12)} Saját böngésző</span>`);
  if (caps.shell) chips.push(`<span class="cap-chip">${I('terminal', 12)} Parancssor engedéllyel</span>`);
  if (caps.collaboration) chips.push(`<span class="cap-chip">${I('users', 12)} Csapatmunka</span>`);
  const access = a.access?.mode;
  if (access === 'computer') chips.push(`<span class="cap-chip">${I('eye', 12)} Egész gép olvasása</span>`);
  else if (access === 'folders' && (a.access.folders || []).length) chips.push(`<span class="cap-chip">${I('eye', 12)} ${a.access.folders.length} engedélyezett mappa</span>`);
  const suggestions = a.kind === 'bit' ? BIT_SUGGESTIONS : byteSuggestions(a);
  return `<div class="welcome">
    <div class="welcome-avatar">${avatarHtml(a, 'xxl')}</div>
    <h1>${esc(a.name)}</h1>
    <div class="welcome-tagline">${esc(a.tagline || (a.kind === 'bit' ? 'Mindenes asszisztens' : 'Önálló TreeByte munkatárs'))}</div>
    ${a.description ? `<div class="welcome-desc">${esc(a.description)}</div>` : ''}
    <div class="welcome-tags">${chips.join('')}</div>
    <div class="suggestion-grid">${suggestions.map((s) => `<button class="suggestion-card" data-suggest="${esc(s.prompt)}"><span class="suggestion-ico">${I(s.icon, 15)}</span><span><span class="suggestion-title">${esc(s.title)}</span><span class="suggestion-sub">${esc(s.sub)}</span></span></button>`).join('')}</div>
  </div>`;
}

/* ------------------------------ üzenetek -------------------------------- */
const ACTIVITY_ICONS = { running: 'refresh', done: 'check', error: 'alert', blocked: 'alert' };
const ACTIVITY_VIEW_LABEL = {
  browser: 'Böngésző megnyitása', editor: 'Szerkesztő megnyitása', fk: 'Fájltudás megnyitása', files: 'Fájlok megnyitása',
  notes: 'Jegyzet megnyitása', knowledge: 'Tudásbázis megnyitása', tasks: 'Feladatok megnyitása', memory: 'Memória megnyitása',
  automation: 'Háttérfeladat megnyitása az Automatizálás panelen'
};
// A run_shell kártya alapból nyitva van (a parancs és a kimenet rögtön látszik); a többi kártya alapból összecsukva.
function activityDefaultOpen(t) { return t.name === 'run_shell'; }
function isActivityOpen(id, t) {
  if (ui.openActivities.has(id)) return true;
  if (ui.openActivities.has('c:' + id)) return false;
  return activityDefaultOpen(t);
}
function activityHtml(msg) {
  const t = msg.tool || {};
  const status = t.status || 'done';
  const isOpen = isActivityOpen(msg.id, t);
  const tcid = t.toolCallId || '';
  const live = tcid ? ui.liveShell.get(tcid) : '';
  const view = t.view || '';
  const isBrowser = t.name === 'browser';
  const thumb = tcid ? ui.liveThumbs.get(tcid) : null;
  const cmd = t.name === 'run_shell' ? String((t.args && t.args.command) || '') : '';
  let argsText = '';
  try {
    const a = t.args || {};
    if (t.name === 'run_shell') argsText = '';
    else if (t.name === 'send_message') argsText = '';
    else if (t.name === 'request_secret') argsText = `Típus: ${a.kind || 'titok'} · Cím: ${a.label || ''}`;
    else argsText = JSON.stringify(a).slice(0, 240);
  } catch (_) { argsText = ''; }
  const result = String(t.result || '');
  let shot = '';
  if (isBrowser) {
    if (thumb) shot = `<div class="activity-shot"><img class="activity-thumb" data-thumb-for="${esc(tcid)}" src="${thumb}" alt="Élő kép a böngészőből"></div>`;
    else if (status === 'running') shot = `<div class="activity-shot"><div class="activity-thumb-ph" data-thumb-ph="${esc(tcid)}">${I('globe', 16)}<span>Élő kép a böngészőből…</span></div></div>`;
    else shot = `<div class="activity-shot"><div class="activity-thumb-ph static">${I('globe', 16)}<span>Ehhez a lépéshez nem készült kép</span></div></div>`;
  }
  const blocked = t.blocked || null;
  const chk = t.check || null;
  const undoId = t.undoId || '';
  const checkLine = chk && (chk.attempts > 1 || !chk.ok)
    ? `<div class="activity-check ${chk.ok ? 'ok' : 'bad'}">${I(chk.ok ? 'check' : 'alert', 12)}<span>${chk.ok ? `Önellenőrzés: ${chk.attempts}. próbálkozásra rendben` : `Önellenőrzés: ${chk.attempts} próbálkozás után sem sikerült${chk.reason ? ` – ${esc(String(chk.reason).slice(0, 200))}` : ''}`}</span></div>`
    : '';
  return `<div class="activity ${status} ${isOpen ? 'open' : ''}" data-activity-id="${esc(msg.id)}" data-tool="${esc(t.name || '')}" data-tool-call-id="${esc(tcid)}" data-view="${esc(view)}" data-agent="${esc(msg.senderId || '')}">
    <div class="activity-head" role="button" tabindex="0" title="${view ? esc(ACTIVITY_VIEW_LABEL[view] || 'Megnyitás') + ' – a részletekhez a nyílra kattints' : 'Részletek'}">
      <span class="activity-ico">${I(ACTIVITY_ICONS[status] || 'check', 13)}</span>
      <span class="activity-label">${esc(t.label || t.name || 'Művelet')}</span>
      <span class="activity-detail">${esc(t.detail || '')}</span>
      ${view ? `<span class="activity-open" data-activity-open="${esc(msg.id)}">${I('external', 12)} Megnyitás</span>` : ''}
      <span class="activity-chevron">${I('chevronDown', 13)}</span>
    </div>
    <div class="activity-body">
      ${blocked ? `<div class="activity-blocked"><div class="activity-blocked-title">${I('alert', 13)} Segítségedre van szükség</div><div class="activity-blocked-text">${esc(String(blocked.reason || 'A művelet megállt, és a folytatáshoz a te segítséged kell.'))}</div>${blocked.url ? `<div class="activity-blocked-url">${esc(String(blocked.url).slice(0, 300))}</div>` : ''}<div class="activity-blocked-hint">Végezd el, amit kér (pl. CAPTCHA vagy bejelentkezés), majd írd meg a chatben: „kész, folytasd”.</div></div>` : ''}
      ${checkLine}
      ${cmd ? `<div class="activity-cmd"><span class="activity-cmd-ico">${I('terminal', 12)}</span><code>${esc(cmd)}</code></div>` : ''}
      ${shot}
      ${argsText ? `<div class="activity-args">${esc(argsText)}</div>` : ''}
      ${t.name === 'run_shell' ? `<div class="shell-live ${live ? '' : 'hidden'}" data-tool-call-id="${esc(tcid)}">${esc(live || '')}</div>` : ''}
      ${result ? `<pre>${esc(result)}</pre>` : (status === 'running' ? '<div class="muted">Folyamatban…</div>' : '')}
      ${status === 'error' ? '<div class="activity-result-status">A művelet hibával zárult.</div>' : ''}
      ${status === 'blocked' ? '<div class="activity-result-status">A művelet megállt – a folytatáshoz a te segítséged kell.</div>' : ''}
      ${undoId && !t.undoReverted ? `<div class="activity-undo"><button class="btn btn-soft btn-sm" data-activity-undo="${esc(undoId)}" title="Az előző állapot visszaállítása">${I('arrowLeft', 12)} Visszavonás (mégis vissza)</button></div>` : ''}
    </div>
  </div>`;
}
/* A lépéskártyára kattintva a megfelelő nézet nyílik meg (ugyanaz, mint amit az eszköz használt). */
function openActivityView(msg) {
  const t = msg.tool || {}; const view = t.view; if (!view) return false;
  const agentId = msg.senderId || t.agentId || null;
  try {
    if (view === 'memory') { const ag = agentById(agentId); if (!ag) return false; openMemoryModal(ag); return true; }
    if (view === 'browser') { openPanel('browser', { agentId }); return true; }
    if (view === 'editor') { openPanel('editor', t.docId ? { docId: t.docId } : {}); return true; }
    if (view === 'fk') { if (t.path && typeof fkUI === 'function') { const u = fkUI(); u.selected = t.path; } openPanel('fk'); return true; }
    if (view === 'notes') { openPanel('notes', t.noteId ? { noteId: t.noteId } : {}); return true; }
    if (view === 'files') { openPanel('files', { agentId, path: t.path || null, openDocId: t.docId || null }); return true; }
    if (view === 'knowledge') { openPanel('knowledge'); return true; }
    if (view === 'tasks') { openPanel('tasks'); return true; }
    if (view === 'automation') { openPanel('automation', { tab: 'jobs', jobId: t.jobId || null }); return true; }
  } catch (err) { toast('A nézet megnyitása nem sikerült: ' + (err.message || err), 'error'); }
  return false;
}
/* Fájlkártyák a chatben: az ügynök által létrehozott/módosított fájlok az üzenet alatt jelennek meg. */
function chatFilesHtml(files) {
  if (!files || !files.length) return '';
  const kindText = { editor: 'Szerkesztő dokumentum', fk: 'Fájltudás', image: 'Kép', workspace: 'Fájl', opener: 'Megnyitott fájl' };
  return `<div class="chat-files">${files.map((f) => {
    const ico = f.kind === 'editor' ? 'edit' : f.kind === 'fk' ? 'book' : f.kind === 'image' ? 'image' : f.kind === 'opener' ? 'filePlus' : 'file';
    const sub = [kindText[f.kind] || 'Fájl', f.sizeText || '', f.path ? String(f.path).split(/[\\/]/).slice(-2).join('/') : ''].filter(Boolean).join(' · ');
    const fid = esc(f.id || '');
    return `<div class="chat-file" data-file-id="${fid}" data-file-kind="${esc(f.kind || '')}">
      <span class="chat-file-ico">${I(ico, 16)}</span>
      <span class="chat-file-info"><span class="chat-file-name">${esc(f.name || 'fájl')}</span><span class="chat-file-sub">${esc(sub)}</span></span>
      <button class="btn btn-soft btn-sm chat-file-btn" data-file-open="${fid}" title="Megnyitás a megfelelő nézetben">${I('external', 12)} Megnyitás</button>
      ${f.kind === 'image' ? `<button class="btn btn-soft btn-sm chat-file-btn" data-file-paint="${fid}" title="A generált kép megnyitása a Festés panelen szerkesztésre (ecset, alakzatok, mentés)">${I('edit', 12)} Megnyitás a festőben</button>` : ''}
      <button class="btn btn-ghost btn-sm chat-file-btn" data-file-save="${fid}" title="Mentés a gépre…">${I('download', 12)} Mentés…</button>
      ${f.path ? `<button class="icon-btn sm" data-file-reveal="${fid}" title="Megjelenítés a mappában">${I('folderOpen', 13)}</button>` : ''}
      ${f.undoId ? `<button class="icon-btn sm" data-file-undo="${esc(f.undoId)}" title="Visszavonás: az AI módosítása előtti állapot visszaállítása">${I('arrowLeft', 13)}</button>` : ''}
    </div>`;
  }).join('')}</div>`;
}
function findChatFile(id) {
  if (!id) return null;
  for (const m of (state.conversation?.messages || [])) {
    if (Array.isArray(m.files)) { const f = m.files.find((x) => x.id === id); if (f) return f; }
  }
  return null;
}
/* Válaszkártyák (időjárás, diagram, útvonal, helyzet): a msg.cards mezőből. */
function cardsHtml(cards) {
  if (!cards || !cards.length || !window.TreeCards) return '';
  try { return window.TreeCards.render(cards); } catch (err) { console.error('[cards]', err); return ''; }
}
function openChatFile(f) {
  if (!f) return;
  if (f.kind === 'editor') { openPanel('editor', f.docId ? { docId: f.docId } : {}); return; }
  if (f.kind === 'fk') { if (typeof fkUI === 'function') { const u = fkUI(); u.selected = f.path; } openPanel('fk'); return; }
  if (f.kind === 'opener') {
    if (f.docId) openPanel('files', { agentId: f.agentId, openDocId: f.docId });
    else if (f.path && typeof openFileInTreeAI === 'function') openFileInTreeAI(f.path);
    return;
  }
  openPanel('files', { agentId: f.agentId, path: f.path || null });
}
function attachmentsHtml(attachments) {
  if (!attachments || !attachments.length) return '';
  return `<div class="msg-attachments">${attachments.map((a) => `<span class="attachment-pill">${I(a.kind === 'image' ? 'image' : 'file', 12)}<span>${esc(a.name || 'fájl')}</span></span>`).join('')}</div>`;
}
// 0.2.8: tokenhasználat és hozzávetőleges költség a válasz mellett (a szolgáltató által küldött
// usage alapján; ha nem küld, becsült érték, ezt a felirat is jelzi).
function fmtInt(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
function fmtUsd(v) {
  const n = Number(v) || 0;
  const dec = n > 0 && n < 0.01 ? 4 : (n < 1 ? 3 : 2);
  return '$' + n.toFixed(dec).replace('.', ',');
}
function usageHtml(u) {
  if (!u || (!Number(u.input) && !Number(u.output))) return '';
  const parts = [`${fmtInt(u.input)} be`, `${fmtInt(u.output)} ki`];
  let cost = '';
  if (u.costUsd !== undefined && u.costUsd !== null && Number.isFinite(Number(u.costUsd))) cost = `≈ ${fmtUsd(u.costUsd)}`;
  const label = (u.estimated ? '≈ ' : '') + parts.join(' · ') + (cost ? ` · ${cost}` : '');
  const tip = [];
  if (u.model) tip.push(`Modell: ${u.model}`);
  tip.push(`Tokenek: ${fmtInt(u.input)} bemenet, ${fmtInt(u.output)} kimenet${u.estimated ? ' (becsült)' : ''}`);
  if (cost) tip.push(`Hozzávetőleges költség: ${fmtUsd(u.costUsd)}${u.costSource === 'custom' ? ' (saját ár)' : ' (listaár)'}`);
  else tip.push('A modellhez nincs ár a listában – a Beállításokban megadható saját ár.');
  return `<span class="meta-usage" title="${esc(tip.join('\n'))}">${I('chart', 11)}<span>${esc(label)}</span></span>`;
}
/* 0.3.1: terv kártya – a nagyobb kérés előtti lépések listája. Jóváhagyásra vár
 * („Terv jóváhagyása” / „Módosítom” / „Mégse”), és csak jóváhagyás után indul a munka. */
const PLAN_STATUS_LABEL = { pending: 'Jóváhagyásra vár', approved: 'Jóváhagyva', cancelled: 'Elvetve', superseded: 'Elavult' };
function planCardHtml(msg) {
  const p = msg.plan || {};
  const steps = Array.isArray(p.steps) ? p.steps : [];
  const status = p.status || 'pending';
  const editing = ui.planEdit === msg.id && status === 'pending';
  const owner = currentOwner();
  const isGroup = owner && owner.type === 'group';
  const busy = state.runs.has(state.convId);
  const canAct = status === 'pending' && !isGroup;
  const stepLines = steps.map((x, i) => `${i + 1}. ${x}`).join('\n');
  let body;
  if (editing) {
    body = `<div class="plan-edit">
      <div class="plan-edit-hint">Soronként egy lépés – írd át, töröld vagy egészítsd ki, majd indítsd el.</div>
      <textarea class="plan-edit-input" id="planEditInput" rows="${Math.min(14, Math.max(4, steps.length + 1))}" spellcheck="false" aria-label="A terv lépései">${esc(stepLines)}</textarea>
      <input class="plan-edit-note" id="planReviseNote" type="text" placeholder="Vagy: mit változtasson az ágens? (pl. „előbb nézd meg a weboldalt”)" aria-label="Megjegyzés az új tervhez">
      <div class="plan-edit-actions">
        <button class="btn btn-primary btn-sm" data-plan-save="${esc(msg.id)}" ${busy ? 'disabled' : ''}>${I('play', 13)} Mentés és indítás</button>
        <button class="btn btn-ghost btn-sm" data-plan-revise="${esc(msg.id)}" ${busy ? 'disabled' : ''} title="Az ágens új tervet készít a megjegyzéseddel">${I('refresh', 13)} Kérek új tervet</button>
        <button class="btn btn-ghost btn-sm" data-plan-edit-close="${esc(msg.id)}">Vissza</button>
      </div>
    </div>`;
  } else {
    // 0.4.7: a lépések mellett a becsült eszközök; jóváhagyás után pipák (✔ kész, ○ hátravan) és
    // folyamatjelző – a végrehajtás közben töltődnek ki.
    const progress = Array.isArray(p.progress) ? p.progress : [];
    const tools = Array.isArray(p.tools) ? p.tools : [];
    const approved = status === 'approved';
    const tracked = approved && progress.length > 0;
    const doneCount = progress.filter(Boolean).length;
    const curIdx = progress.indexOf(false);
    const chips = (i) => {
      const tl = Array.isArray(tools[i]) ? tools[i] : [];
      return tl.length ? `<span class="plan-tools">${tl.map((t) => `<span class="plan-tool" title="Becsült eszköz">${esc(t)}</span>`).join('')}</span>` : '';
    };
    if (tracked) {
      const pctDone = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;
      body = `<div class="plan-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${doneCount}" title="${doneCount} / ${steps.length} lépés kész"><div class="plan-progress-bar" style="width:${pctDone}%"></div></div>
      <ul class="plan-steps tracked">${steps.map((x, i) => {
        const done = progress[i] === true;
        const cur = !done && i === curIdx;
        return `<li class="${done ? 'done' : ''}${cur ? ' current' : ''}"><span class="plan-mark" aria-hidden="true">${done ? '✔' : '○'}</span><span class="plan-step-text">${esc(x)}</span>${chips(i)}${cur ? '<span class="plan-now">most</span>' : ''}</li>`;
      }).join('')}</ul>`;
    } else {
      body = `<ol class="plan-steps">${steps.map((x, i) => `<li><span class="plan-step-text">${esc(x)}</span>${chips(i)}</li>`).join('')}</ol>`;
    }
  }
  const actions = (canAct && !editing) ? `<div class="plan-actions">
      <button class="btn btn-primary btn-sm" data-plan-approve="${esc(msg.id)}" ${busy ? 'disabled' : ''}>${I('check', 13)} Terv jóváhagyása</button>
      <button class="btn btn-ghost btn-sm" data-plan-edit="${esc(msg.id)}" ${busy ? 'disabled' : ''}>${I('edit', 13)} Módosítom</button>
      <button class="btn btn-ghost btn-sm" data-plan-cancel="${esc(msg.id)}" ${busy ? 'disabled' : ''}>${I('x', 13)} Mégse</button>
    </div>` : '';
  const statusNote = status === 'approved' ? `<div class="plan-note ok">${I('check', 12)} Jóváhagyva${p.approvedAt ? ' · ' + esc(timeShort(p.approvedAt)) : ''} – ${p.completedAt ? 'minden lépés kész ✔' : 'az ágens ezekkel a lépésekkel dolgozik.'}</div>`
    : status === 'cancelled' ? `<div class="plan-note">Elvetve – nem indult munka. Írhatsz újat, vagy új kérést küldhetsz.</div>`
    : status === 'superseded' ? `<div class="plan-note">Elavult – újabb terv váltotta fel.</div>` : '';
  return `<div class="msg plan-msg" data-msg-id="${esc(msg.id)}">
    <div class="msg-body">
      <div class="plan-card ${esc(status)}${editing ? ' editing' : ''}">
        <div class="plan-head">
          <span class="plan-ico">${I('plan', 16)}</span>
          <div class="plan-titles">
            <div class="plan-title">${esc(p.title || 'Terv')}</div>
            <div class="plan-sub">Terv mód · ${steps.length} lépés${p.source === 'demo' ? ' · heurisztikus vázlat' : ''}${p.reason ? ' · ' + esc(p.reason) : ''}${status === 'approved' && Array.isArray(p.progress) && p.progress.length ? ` · ${p.progress.filter(Boolean).length}/${steps.length} kész` : ''}</div>
          </div>
          <span class="plan-status ${esc(status)}">${esc(PLAN_STATUS_LABEL[status] || status)}</span>
        </div>
        ${body}
        ${actions}
        ${statusNote}
        ${msg.usage ? `<div class="plan-usage">${usageHtml(msg.usage)}</div>` : ''}
      </div>
    </div>
  </div>`;
}
function messageHtml(msg, owner, canRegen = false) {
  if (msg.role === 'plan') return planCardHtml(msg);
  // 0.7.0: TreeAI Live hívásból származó üzenet jelölése (a chatben és a hívásnézetben is).
  const liveTag = msg.via === 'live' ? `<span class="meta-tag live-tag" title="TreeAI Live hívásban hangzott el">${I('phone', 11)} TreeAI Live</span>` : '';
  if (msg.role === 'user') {
    // 0.3.5: csoportos chatben a küldő neve látszik (nem mindenki „Te”).
    const myName = (state.conversation && state.conversation.kind === 'group' && msg.senderName) ? msg.senderName : 'Te';
    return `<div class="msg user" data-msg-id="${esc(msg.id)}">
      <span class="avatar sm" style="font-size:10px;font-weight:700;--avatar-bg:var(--surface-3);margin-top:18px">${esc(String(myName).slice(0, 2))}</span>
      <div class="msg-body">
        <div class="msg-meta"><span class="meta-name">${esc(myName)}</span>${liveTag}<span>${esc(timeShort(msg.createdAt))}</span></div>
        <div class="msg-bubble">${msg.content ? `<div class="plain">${esc(msg.content)}</div>` : ''}${attachmentsHtml(msg.attachments)}</div>
        <div class="msg-actions"><button class="msg-action" data-copy-msg="${esc(msg.id)}">${I('copy', 12)} Másolás</button><button class="msg-action" data-edit-msg="${esc(msg.id)}" title="Az üzenet szerkesztése és újraküldése">${I('edit', 12)} Szerkesztés${msg.editedAt ? ' · módosítva' : ''}</button><button class="msg-action" data-branch-msg="${esc(msg.id)}" title="Új beszélgetés ág ettől az üzenettől: az addigi rész átkerül az új ágba, az eredeti megmarad">${I('branch', 12)} Elágazás innen</button><button class="msg-action" data-export-msg="${esc(msg.id)}" title="Az üzenet mentése képként (PNG)">${I('image', 12)} Képként</button><button class="msg-action" data-share-msg="${esc(msg.id)}" title="Továbbítás / megosztás: a személyek között ott van a Bit és minden Byte ügynök is">${I('send', 12)} Továbbítás</button></div>
      </div>
    </div>`;
  }
  if (msg.role === 'info') {
    // 0.4.7: rendszer-megjegyzés a chatben (pl. automatikusan megjegyzett memória, költségkeret-figyelmeztetés).
    return `<div class="msg info" data-msg-id="${esc(msg.id)}"><div class="msg-body"><div class="info-note${msg.meta && msg.meta.budget ? ' budget' : ''}${msg.meta && msg.meta.live ? ' live-note' : ''}">${esc(msg.content)}</div></div></div>`;
  }
  if (msg.role === 'error') {
    return `<div class="msg error" data-msg-id="${esc(msg.id)}"><div class="msg-body"><div class="msg-bubble error"><strong>Hiba történt</strong><div style="margin-top:4px">${esc(msg.content)}</div></div></div></div>`;
  }
  if (msg.role === 'assistant') {
    const sender = msg.senderId ? agentById(msg.senderId) : (owner.type === 'agent' ? owner.agent : owner.lead);
    const isDelegated = !!msg.delegatedBy;
    return `<div class="msg assistant" data-msg-id="${esc(msg.id)}">
      ${sender ? avatarHtml(sender, 'sm', 'msg-avatar') : `<span class="avatar sm msg-avatar">🤖</span>`}
      <div class="msg-body">
        <div class="msg-meta">
          <span class="meta-name">${esc(msg.senderName || sender?.name || 'Asszisztens')}</span>
          ${isDelegated ? '<span class="meta-tag">részfeladat</span>' : (sender ? `<span class="meta-tag">${kindLabel(sender.kind)}</span>` : '')}${liveTag}
          <span>${esc(timeShort(msg.createdAt))}</span>
          ${usageHtml(msg.usage)}
        </div>
        ${reasoningBlockHtml(msg.reasoning)}
        <div class="msg-bubble"><div class="markdown">${MD.render(msg.content || '')}</div></div>
        ${cardsHtml(msg.cards)}
        ${chatFilesHtml(msg.files)}
        <div class="msg-actions"><button class="msg-action" data-copy-msg="${esc(msg.id)}">${I('copy', 12)} Másolás</button><button class="msg-action" data-speak-msg="${esc(msg.id)}" title="A válasz felolvasása (a gép hangjával)">${I('volume', 12)} Felolvasás</button>${canRegen ? `<button class="msg-action" data-regen-msg="${esc(msg.id)}" title="A válasz újragenerálása ugyanerre a kérdésre">${I('refresh', 12)} Újra</button>` : ''}<button class="msg-action" data-branch-msg="${esc(msg.id)}" title="Új beszélgetés ág ettől az üzenettől: az addigi rész átkerül az új ágba, az eredeti megmarad">${I('branch', 12)} Elágazás innen</button><button class="msg-action" data-export-msg="${esc(msg.id)}" title="A válasz mentése képként (PNG)">${I('image', 12)} Képként</button><button class="msg-action" data-share-msg="${esc(msg.id)}" title="Továbbítás / megosztás: a személyek között ott van a Bit és minden Byte ügynök is">${I('send', 12)} Továbbítás</button></div>
      </div>
    </div>`;
  }
  return '';
}
function messagesHtml(messages, owner) {
  const out = [];
  let lastAssistant = -1;
  for (let k = messages.length - 1; k >= 0; k--) { if (messages[k].role === 'assistant') { lastAssistant = k; break; } }
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (m.role === 'activity') {
      const group = [];
      while (i < messages.length && messages[i].role === 'activity') { group.push(messages[i]); i++; }
      out.push(`<div class="msg assistant activity-msg"><div class="msg-body"><div class="activity-list">${group.map(activityHtml).join('')}</div></div></div>`);
      continue;
    }
    out.push(messageHtml(m, owner, i === lastAssistant));
    i++;
  }
  return out.join('');
}
function typingHtml() { return '<span class="typing"><i></i><i></i><i></i></span>'; }
function streamingHtml(text, agentId = null) {
  const owner = currentOwner();
  const sender = (agentId && agentById(agentId)) || (owner?.type === 'group' ? owner.lead : owner?.agent);
  return `<div class="msg assistant streaming" id="streamingMsg" data-stream-agent="${esc(sender?.id || '')}">
    ${sender ? avatarHtml(sender, 'sm', 'msg-avatar') : `<span class="avatar sm msg-avatar">🤖</span>`}
    <div class="msg-body">
      <div class="msg-meta"><span class="meta-name">${esc(sender?.name || 'Asszisztens')}</span><span class="meta-tag">${sender ? kindLabel(sender.kind) : ''}</span><span>most</span></div>
      ${reasoningBlockHtml((state.streamingReasoning && state.streamingReasoning.get(state.convId)) || '', true)}
      <div class="msg-bubble"><div class="streaming-bubble">${text ? `<div class="markdown">${MD.render(text)}</div><span class="streaming-caret"></span>` : typingHtml()}</div></div>
    </div>
  </div>`;
}
/* A Mermaid-diagramok utólagos megrajzolása (a KaTeX már a render() alatt készül). */
function enhanceMarkdown(root) {
  try { if (window.TreeMarkdown && typeof window.TreeMarkdown.enhance === 'function') window.TreeMarkdown.enhance(root); } catch (_) { /* a szöveg ettől még látszik */ }
}
const isNearBottom = () => { const el = $('#chatScroll'); return el.scrollHeight - el.scrollTop - el.clientHeight < 140; };
function scrollBottom() { const el = $('#chatScroll'); if (el) el.scrollTop = el.scrollHeight; }

function renderChat(forceBottom = false) {
  const el = $('#chatScroll'); if (!el) return;
  try { hideSelBar(); } catch (_) { /* ignore */ }
  const owner = currentOwner();
  if (!owner) { el.innerHTML = `<div class="chat-inner"><div class="empty-state"><div class="empty-ico">${I('sparkles', 24)}</div><strong>Kezdjük egy ügynökkel</strong><span>Válassz egy TreeByte vagy TreeBit ügynököt az oldalsávon, vagy hozz létre egy újat.</span></div></div>`; return; }
  if (state.loadingConv) { el.innerHTML = `<div class="chat-inner"><div class="empty-state"><div class="empty-ico"><span class="spin">${I('refresh', 22)}</span></div><span>Beszélgetés betöltése…</span></div></div>`; return; }
  const near = isNearBottom();
  const messages = state.conversation?.messages || [];
  let html;
  if (!messages.length) html = welcomeHtml(owner);
  else html = messagesHtml(messages, owner);
  if (state.convId && state.streaming.has(state.convId) && state.runs.has(state.convId)) html += streamingHtml(state.streaming.get(state.convId) || '', state.streamingAgents.get(state.convId) || null);
  // 0.4.7: csoportos chatben a csapattábla állapota egy sávban, egy kattintással megnyitható.
  const teamBar = (state.conversation && state.conversation.kind === 'group') ? teamBarHtml() : '';
  el.innerHTML = `<div class="chat-inner">${teamBar}${html}</div>`;
  const teamBarBtn = $('#chatTeamBarBtn', el);
  if (teamBarBtn) teamBarBtn.addEventListener('click', () => openPanel('team'));
  if (forceBottom || near) scrollBottom();
  enhanceMarkdown(el);
  // 0.4.0: ha nyitva van a beszélgetés-kereső, az újratöltött üzenetekre ismét kijelöljük az aktuális találatot.
  if (typeof chatSearch !== 'undefined' && chatSearch.open && chatSearch.query.trim()) runChatSearch(false);
}
function teamBarHtml() {
  const b = state.team || {}; const st = b.stats || {};
  const open = (Number(st.todo) || 0) + (Number(st.doing) || 0);
  const done = Number(st.done) || 0;
  const err = Number(st.error) || 0;
  if (!open && !done && !err) return '';
  return `<div class="team-bar"><span>${I('users', 13)} <strong>Csapattábla:</strong> ${open} nyitott · ${done} kész${err ? ` · ${err} hiba` : ''}</span><button class="btn btn-soft btn-sm" id="chatTeamBarBtn">${I('arrowRight', 12)} Megnyitás</button></div>`;
}
function updateStreamingBubble() {
  const convId = state.convId; if (!convId) return;
  if (!state.runs.has(convId)) return;
  const text = state.streaming.get(convId) || '';
  const el = $('#streamingMsg');
  if (!el) { renderChat(); return; }
  const wantAgent = state.streamingAgents.get(convId) || '';
  if ((el.dataset.streamAgent || '') !== wantAgent) { renderChat(); return; }
  const bubble = $('.streaming-bubble', el);
  if (!bubble) return;
  const near = isNearBottom();
  // 0.3.9: a gondolatmenet a válasz fölött, összecsukható blokkban jelenik meg.
  const rsText = (state.streamingReasoning && state.streamingReasoning.get(convId)) || '';
  const bodyEl = bubble.closest('.msg-body');
  if (bodyEl) {
    let rb = $('.reasoning-block', bodyEl);
    if (rsText) {
      if (!rb) { bodyEl.insertAdjacentHTML('afterbegin', reasoningBlockHtml(rsText, true)); rb = $('.reasoning-block', bodyEl); }
      else { const rt = $('.reasoning-text', rb); if (rt) rt.textContent = rsText; }
    } else if (rb) rb.remove();
  }
  bubble.innerHTML = text ? `<div class="markdown">${MD.render(text)}</div><span class="streaming-caret"></span>` : typingHtml();
  enhanceMarkdown(bubble);
  if (near) scrollBottom();
}
function replaceActivityDom(msg) {
  const existing = document.querySelector(`.activity[data-activity-id="${CSS.escape(msg.id)}"]`);
  if (!existing) { renderChat(); return; }
  // A nyitott/összecsukott állapot a ui.openActivities halmazban él, ezért az új HTML ugyanazt tükrözi.
  const temp = document.createElement('div');
  temp.innerHTML = activityHtml(msg);
  const fresh = temp.firstElementChild;
  if (fresh) { existing.replaceWith(fresh); enhanceMarkdown(fresh); }
}

function toggleActivity(act) {
  const id = act.dataset.activityId; if (!id) return;
  if (act.classList.contains('open')) {
    ui.openActivities.delete(id); ui.openActivities.add('c:' + id);
    act.classList.remove('open');
  } else {
    ui.openActivities.delete('c:' + id); ui.openActivities.add(id);
    act.classList.add('open');
  }
}

/* 0.2.8: kijelölt szöveg gyors műveletei – a chatben kijelölt részletre felugró sáv
   (Magyarázd el / Fordítsd le / Fogalmazd át). A kijelölt szöveget idézetként küldi el. */
let selBarEl = null;
const SEL_ACTIONS = [
  { id: 'explain', label: 'Magyarázd el', icon: 'sparkles', prompt: (t) => `Magyarázd el egyszerűen, érthetően az alábbi részletet:\n\n> ${t}` },
  { id: 'translate', label: 'Fordítsd le', icon: 'globe', prompt: (t) => `Fordítsd le az alábbi részletet: ha magyar, természetes, gördülékeny angolra; ha nem magyar, természetes magyarra. Csak a fordítást add vissza:\n\n> ${t}` },
  { id: 'rephrase', label: 'Fogalmazd át', icon: 'edit', prompt: (t) => `Fogalmazd át világosabban, gördülékenyebben az alábbi részletet, a jelentést megtartva:\n\n> ${t}` }
];
function hideSelBar() { if (selBarEl) selBarEl.classList.remove('show'); }
function ensureSelBar() {
  if (selBarEl) return selBarEl;
  const el = document.createElement('div');
  el.id = 'selBar'; el.className = 'sel-bar'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Gyors műveletek a kijelölt szöveggel');
  el.innerHTML = SEL_ACTIONS.map((a) => `<button type="button" class="sel-bar-btn" data-sel-act="${a.id}">${I(a.icon, 12)} ${esc(a.label)}</button>`).join('');
  el.addEventListener('mousedown', (e) => e.preventDefault()); // a kijelölés ne vesszen el kattintáskor
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sel-act]'); if (!b) return;
    const act = SEL_ACTIONS.find((a) => a.id === b.dataset.selAct); if (!act) return;
    const text = el.dataset.text || '';
    hideSelBar();
    try { window.getSelection().removeAllRanges(); } catch (_) { /* ignore */ }
    if (!text) return;
    sendCurrentText(act.prompt(text));
  });
  document.body.appendChild(el);
  selBarEl = el;
  return el;
}
function showSelBar(text, rect) {
  const el = ensureSelBar();
  el.dataset.text = text;
  el.classList.add('show');
  const bw = el.offsetWidth || 260; const bh = el.offsetHeight || 32;
  const cx = rect.left + rect.width / 2;
  let left = cx - bw / 2;
  left = Math.max(8, Math.min(window.innerWidth - bw - 8, left));
  let top = rect.top - bh - 8;
  if (top < 8) top = Math.min(window.innerHeight - bh - 8, rect.bottom + 8);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}
function evaluateSelection() {
  try {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelBar(); return; }
    const text = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
    if (text.length < 4 || text.length > 6000) { hideSelBar(); return; }
    const node = sel.anchorNode;
    const host = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!host || !host.closest) { hideSelBar(); return; }
    if (!host.closest('.msg-bubble .markdown, .msg-bubble .plain')) { hideSelBar(); return; }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hideSelBar(); return; }
    showSelBar(text, rect);
  } catch (_) { hideSelBar(); }
}
function initSelectionActions() {
  const scroll = $('#chatScroll'); if (!scroll) return;
  const later = () => setTimeout(evaluateSelection, 0);
  scroll.addEventListener('mouseup', later);
  scroll.addEventListener('keyup', (e) => { if (e.shiftKey || e.key === 'Shift' || e.ctrlKey || e.metaKey) later(); });
  scroll.addEventListener('scroll', hideSelBar, true);
  document.addEventListener('mousedown', (e) => { if (selBarEl && selBarEl.classList.contains('show') && !selBarEl.contains(e.target)) hideSelBar(); }, true);
  window.addEventListener('resize', hideSelBar);
  window.addEventListener('blur', hideSelBar);
}

function bindChatDelegation() {
  $('#chatScroll').addEventListener('click', async (e) => {
    const openBtn = e.target.closest('[data-activity-open]');
    if (openBtn) {
      e.stopPropagation();
      const act = openBtn.closest('.activity');
      const mid = openBtn.dataset.activityOpen || (act && act.dataset.activityId);
      const msg = (state.conversation?.messages || []).find((m) => m.id === mid);
      if (msg) openActivityView(msg);
      return;
    }
    const chev = e.target.closest('.activity-chevron');
    if (chev) {
      e.stopPropagation();
      const act = chev.closest('.activity'); if (!act) return;
      toggleActivity(act);
      return;
    }
    const head = e.target.closest('.activity-head');
    if (head) {
      const act = head.closest('.activity'); if (!act) return;
      const id = act.dataset.activityId;
      const msg = (state.conversation?.messages || []).find((m) => m.id === id);
      // Ha a lépéshez van megfelelő nézet (böngésző, szerkesztő, Fájltudás, Fájlok, Jegyzet, Tudásbázis, Feladatok, Memória),
      // a kártyára kattintva az nyílik meg. A részletek a nyílra kattintva nyithatók.
      if (msg && msg.tool && msg.tool.view && openActivityView(msg)) return;
      toggleActivity(act);
      return;
    }
    const actUndo = e.target.closest('[data-activity-undo]');
    if (actUndo) {
      const id = actUndo.dataset.activityUndo;
      actUndo.disabled = true;
      const res = await inv('undo:revert', id);
      if (res && res.state) state.undo = res.state;
      toast(res && res.ok ? (res.message || 'Visszavonva.') : ((res && res.error) || 'Nem sikerült visszavonni.'), res && res.ok ? 'ok' : 'error');
      if (res && res.ok) { actUndo.closest('.activity-undo')?.remove(); }
      return;
    }
    const fileUndo = e.target.closest('[data-file-undo]');
    if (fileUndo) {
      const id = fileUndo.dataset.fileUndo;
      fileUndo.disabled = true;
      const res = await inv('undo:revert', id);
      if (res && res.state) state.undo = res.state;
      toast(res && res.ok ? (res.message || 'Visszavonva.') : ((res && res.error) || 'Nem sikerült visszavonni.'), res && res.ok ? 'ok' : 'error');
      if (res && res.ok) { fileUndo.remove(); }
      return;
    }
    const filePaint = e.target.closest('[data-file-paint]');
    if (filePaint) {
      const f = findChatFile(filePaint.dataset.filePaint);
      if (!f) return;
      if (typeof paintOpenFromPath === 'function') paintOpenFromPath(f.path, { agentId: f.agentId || '' });
      else toast('A festő nem érhető el.', 'error');
      return;
    }
    const fileOpen = e.target.closest('[data-file-open]');
    if (fileOpen) { openChatFile(findChatFile(fileOpen.dataset.fileOpen)); return; }
    // 0.4.1: WebPages kártya a chatben – Megnyitás, (Újra)közzététel, link másolása, panel
    const pageOpen = e.target.closest('[data-page-open]');
    if (pageOpen) {
      const res = await inv('pages:openUrl', { id: pageOpen.dataset.pageOpen });
      if (!res || !res.ok) toast((res && res.error) || 'Az oldal megnyitása nem sikerült.', 'error');
      return;
    }
    // 0.4.2: TreeDocs / TreeSlides kártya a chatben
    const stBtn = e.target.closest('[data-doc-open],[data-slides-open],[data-slides-play],[data-doc-publish],[data-slides-publish],[data-doc-copy],[data-slides-copy],[data-doc-panel],[data-slides-panel]');
    if (stBtn) {
      const d = stBtn.dataset;
      if (d.docOpen || d.slidesOpen || d.slidesPlay) {
        const kind = d.docOpen ? 'docs' : 'slides';
        const id = d.docOpen || d.slidesOpen || d.slidesPlay;
        if (typeof window.__studiosOpen === 'function') window.__studiosOpen(kind, id, { play: !!d.slidesPlay });
        else openPanel(kind, { id, play: !!d.slidesPlay });
        return;
      }
      if (d.docPublish || d.slidesPublish) {
        const kind = d.docPublish ? 'docs' : 'slides';
        const id = d.docPublish || d.slidesPublish;
        if (stBtn.disabled) return;
        stBtn.disabled = true;
        const res = await inv('studios:publish', { kind, id });
        if (res && res.ok) {
          const url = res.url || (res.rec && res.rec.meta && res.rec.meta.url) || '';
          toast(`Közzétéve: ${url}`, 'ok');
          if (typeof refreshStudios === 'function') refreshStudios().then(() => { renderStList(kind); renderPanelHeader(); }).catch(() => {});
        } else toast((res && res.error) || 'A közzététel nem sikerült.', 'error');
        stBtn.disabled = false;
        return;
      }
      if (d.docCopy || d.slidesCopy) { await copyText(d.docCopy || d.slidesCopy); toast('A link a vágólapon van.', 'ok'); return; }
      if (d.docPanel) { openPanel('docs'); return; }
      if (d.slidesPanel) { openPanel('slides'); return; }
    }
    const pageRepub = e.target.closest('[data-page-republish]');
    if (pageRepub) {
      if (pageRepub.disabled) return;
      pageRepub.disabled = true;
      const res = await inv('pages:publish', { id: pageRepub.dataset.pageRepublish });
      if (res && res.ok) toast(`Közzétéve: ${(res.page && res.page.url) || res.url || ''}`, 'ok');
      else toast((res && res.error) || 'A közzététel nem sikerült.', 'error');
      pageRepub.disabled = false;
      return;
    }
    const pageCopy = e.target.closest('[data-page-copy]');
    if (pageCopy) {
      const ok = await copyText(pageCopy.dataset.pageCopy || '');
      toast(ok ? 'A link a vágólapra került.' : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
      return;
    }
    const pagePanel = e.target.closest('[data-page-panel]');
    if (pagePanel) { openPanel('pages'); return; }
    // 0.4.3: Játékok kártya a chatben – Játék (előnézet), (Újra)közzététel, link másolása, panel
    const gameBtn = e.target.closest('[data-game-play],[data-game-publish],[data-game-copy],[data-game-panel]');
    if (gameBtn) {
      const d = gameBtn.dataset;
      if (d.gamePanel) { openPanel('games'); return; }
      if (d.gameCopy) {
        const ok = await copyText(d.gameCopy || '');
        toast(ok ? 'A link a vágólapra került.' : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
        return;
      }
      if (d.gamePlay) {
        if (gameBtn.disabled) return;
        gameBtn.disabled = true;
        const res = await inv('games:preview', { id: d.gamePlay });
        gameBtn.disabled = false;
        if (res && res.ok && res.url) {
          if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
          else inv('preview:openExternal', { url: res.url });
        } else toast((res && res.error) || 'A játék nem indult el.', 'error');
        return;
      }
      if (d.gamePublish) {
        if (gameBtn.disabled) return;
        gameBtn.disabled = true;
        const res = await inv('games:publish', { id: d.gamePublish });
        if (res && res.ok) {
          toast(`Közzétéve: ${(res.game && res.game.url) || res.url || ''}`, 'ok');
          if (typeof refreshGames === 'function') refreshGames().then(() => { renderGamesPanel(); renderPanelHeader(); }).catch(() => {});
        } else toast((res && res.error) || 'A közzététel nem sikerült.', 'error');
        gameBtn.disabled = false;
        return;
      }
    }
    // 0.4.4: TreeD kártya a chatben – Néző (forgatható néző), (Újra)közzététel, link másolása, panel
    const treedBtn = e.target.closest('[data-treed-open],[data-treed-publish],[data-treed-copy],[data-treed-panel]');
    if (treedBtn) {
      const d = treedBtn.dataset;
      if (d.treedPanel) { openPanel('treed'); return; }
      if (d.treedCopy) {
        const ok = await copyText(d.treedCopy || '');
        toast(ok ? 'A link a vágólapra került.' : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
        return;
      }
      if (d.treedOpen) {
        if (treedBtn.disabled) return;
        treedBtn.disabled = true;
        const res = await inv('treed:preview', { id: d.treedOpen });
        treedBtn.disabled = false;
        if (res && res.ok && res.url) {
          if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
          else inv('preview:openExternal', { url: res.url });
        } else toast((res && res.error) || 'A néző nem indult el.', 'error');
        return;
      }
      if (d.treedPublish) {
        if (treedBtn.disabled) return;
        treedBtn.disabled = true;
        const res = await inv('treed:publish', { id: d.treedPublish });
        if (res && res.ok) {
          toast(`Közzétéve: ${(res.treed && res.treed.url) || res.url || ''}`, 'ok');
          if (typeof refreshTreed === 'function') refreshTreed().then(() => { renderTreedPanel(); renderPanelHeader(); }).catch(() => {});
        } else toast((res && res.error) || 'A közzététel nem sikerült.', 'error');
        treedBtn.disabled = false;
        return;
      }
    }
    // 0.4.6: TreeApps kártya a chatben – Megnyitás (előnézet), (Újra)közzététel, link másolása, panel
    const appBtn = e.target.closest('[data-apps-open],[data-apps-publish],[data-apps-copy],[data-apps-panel]');
    if (appBtn) {
      const d = appBtn.dataset;
      if (d.appsPanel) { openPanel('apps'); return; }
      if (d.appsCopy) {
        const ok = await copyText(d.appsCopy || '');
        toast(ok ? 'A link a vágólapra került.' : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
        return;
      }
      if (d.appsOpen) {
        if (appBtn.disabled) return;
        appBtn.disabled = true;
        const res = await inv('apps:preview', { id: d.appsOpen });
        appBtn.disabled = false;
        if (res && res.ok && res.url) {
          if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
          else inv('preview:openExternal', { url: res.url });
        } else toast((res && res.error) || 'Az előnézet nem indult el.', 'error');
        return;
      }
      if (d.appsPublish) {
        if (appBtn.disabled) return;
        appBtn.disabled = true;
        const res = await inv('apps:publish', { id: d.appsPublish });
        if (res && res.ok) {
          toast(`Közzétéve: ${(res.app && res.app.url) || res.url || ''}`, 'ok');
          if (typeof refreshApps === 'function') refreshApps().then(() => { renderAppsPanel(); renderPanelHeader(); }).catch(() => {});
        } else toast((res && res.error) || 'A közzététel nem sikerült.', 'error');
        appBtn.disabled = false;
        return;
      }
    }
    const fileSave = e.target.closest('[data-file-save]');
    if (fileSave) {
      const f = findChatFile(fileSave.dataset.fileSave); if (!f) return;
      const res = await inv('chatfile:saveAs', { kind: f.kind, path: f.path, docId: f.docId, agentId: f.agentId, name: f.name });
      if (res && res.ok && !res.canceled) toast(`Mentve: ${res.savedPath}`, 'ok');
      else if (res && res.error) toast(res.error, 'error');
      return;
    }
    const fileReveal = e.target.closest('[data-file-reveal]');
    if (fileReveal) {
      const f = findChatFile(fileReveal.dataset.fileReveal); if (!f) return;
      const res = await inv('chatfile:reveal', { kind: f.kind, path: f.path, docId: f.docId, agentId: f.agentId });
      if (res && !res.ok) toast(res.error || 'A mappa nem nyitható meg.', 'error');
      return;
    }
    const copy = e.target.closest('[data-copy-msg]');
    if (copy) {
      const id = copy.dataset.copyMsg;
      const msg = (state.conversation?.messages || []).find((m) => m.id === id);
      if (msg) { const ok = await copyText(msg.content || ''); toast(ok ? 'Vágólapra másolva.' : 'A másolás nem sikerült.', ok ? '' : 'error'); }
      return;
    }
    const edit = e.target.closest('[data-edit-msg]');
    if (edit) {
      const msg = (state.conversation?.messages || []).find((m) => m.id === edit.dataset.editMsg);
      if (msg) openEditMessageModal(msg);
      return;
    }
    const regen = e.target.closest('[data-regen-msg]');
    if (regen) {
      const convId = state.convId;
      if (!convId) return;
      if (state.runs.has(convId)) { toast('Előbb várd meg a folyamatban lévő választ, vagy állítsd le.'); return; }
      const res = await inv('chat:regenerate', { conversationId: convId });
      if (!res.ok) toast(res.error || 'Nem sikerült újragenerálni a választ.', 'error');
      return;
    }
    const speakBtn = e.target.closest('[data-speak-msg]');
    if (speakBtn) {
      const TS = window.TreeSpeech;
      if (!TS) { toast('A felolvasás nem érhető el.', 'error'); return; }
      if (speakBtn.classList.contains('speaking')) { TS.stopSpeaking(); return; }
      const smsg = (state.conversation?.messages || []).find((m) => m.id === speakBtn.dataset.speakMsg);
      if (!smsg) return;
      $$('[data-speak-msg].speaking').forEach((b) => b.classList.remove('speaking'));
      const sp = state.settings.speech || {};
      const started = TS.speak(smsg.content || '', {
        lang: sp.ttsLang || 'hu-HU', rate: Number(sp.ttsRate) || 1,
        onStart: () => speakBtn.classList.add('speaking'),
        onEnd: () => speakBtn.classList.remove('speaking'),
        onError: (m) => toast(m, 'error')
      });
      if (!started) toast('A gép beszédszintézise nem érhető el.', 'error');
      return;
    }
    const sug = e.target.closest('[data-suggest]');
    if (sug) { sendCurrentText(sug.dataset.suggest); return; }
    /* ---------------------- 0.3.1: terv kártya gombjai ---------------------- */
    const planApprove = e.target.closest('[data-plan-approve]');
    if (planApprove) {
      const convId = state.convId; if (!convId) return;
      if (state.runs.has(convId)) { toast('Előbb várd meg a folyamatban lévő választ, vagy állítsd le.'); return; }
      planApprove.disabled = true;
      const res = await inv('plan:approve', { conversationId: convId, messageId: planApprove.dataset.planApprove });
      if (!res || !res.ok) { planApprove.disabled = false; toast((res && res.error) || 'A terv jóváhagyása nem sikerült.', 'error'); return; }
      ui.planEdit = null;
      toast('Terv jóváhagyva – indulok.', 'ok');
      return;
    }
    const planEdit = e.target.closest('[data-plan-edit]');
    if (planEdit) {
      ui.planEdit = planEdit.dataset.planEdit;
      renderChat();
      const ta = $('#planEditInput'); if (ta) { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ } }
      return;
    }
    const planEditClose = e.target.closest('[data-plan-edit-close]');
    if (planEditClose) { ui.planEdit = null; renderChat(); return; }
    const planSave = e.target.closest('[data-plan-save]');
    if (planSave) {
      const convId = state.convId; if (!convId) return;
      const ta = $('#planEditInput');
      const steps = String(ta ? ta.value : '').split(/\n+/).map((l) => l.replace(/^\s*(?:\d+[.)]\s*|[-*•]\s*)/, '').trim()).filter(Boolean).slice(0, 20);
      if (!steps.length) { toast('A tervnek legalább egy lépés kell legyen.', 'error'); return; }
      if (state.runs.has(convId)) { toast('Előbb várd meg a folyamatban lévő választ, vagy állítsd le.'); return; }
      planSave.disabled = true;
      const res = await inv('plan:approve', { conversationId: convId, messageId: planSave.dataset.planSave, steps });
      if (!res || !res.ok) { planSave.disabled = false; toast((res && res.error) || 'A terv indítása nem sikerült.', 'error'); return; }
      ui.planEdit = null; renderChat();
      toast(`Terv mentve (${steps.length} lépés) – indulok.`, 'ok');
      return;
    }
    const planCancel = e.target.closest('[data-plan-cancel]');
    if (planCancel) {
      const convId = state.convId; if (!convId) return;
      planCancel.disabled = true;
      const res = await inv('plan:cancel', { conversationId: convId, messageId: planCancel.dataset.planCancel });
      if (!res || !res.ok) { planCancel.disabled = false; toast((res && res.error) || 'Nem sikerült elvetni a tervet.', 'error'); return; }
      ui.planEdit = null;
      toast('Terv elvetve – nem indítok semmit.');
      return;
    }
    const planRevise = e.target.closest('[data-plan-revise]');
    if (planRevise) {
      const convId = state.convId; if (!convId) return;
      const noteEl = $('#planReviseNote'); const ta = $('#planEditInput');
      const steps = String(ta ? ta.value : '').split(/\n+/).map((l) => l.replace(/^\s*(?:\d+[.)]\s*|[-*•]\s*)/, '').trim()).filter(Boolean);
      const note = String(noteEl ? noteEl.value : '').trim();
      planRevise.disabled = true;
      toast('Új tervet készítek…');
      const res = await inv('plan:revise', { conversationId: convId, messageId: planRevise.dataset.planRevise, note: note || steps.map((x, i) => `${i + 1}. ${x}`).join('\n') });
      if (!res || !res.ok) { planRevise.disabled = false; toast((res && res.error) || 'Az új terv nem készült el.', 'error'); return; }
      ui.planEdit = null; renderChat(true);
      toast('Elkészült az új terv – nézd át, és hagyd jóvá.', 'ok');
      return;
    }
    /* ------------------- 0.3.1: elágazás és képként mentés ------------------ */
    const branchBtn = e.target.closest('[data-branch-msg]');
    if (branchBtn) {
      const convId = state.convId; if (!convId) return;
      branchBtn.disabled = true;
      const res = await inv('conversation:branch', { conversationId: convId, messageId: branchBtn.dataset.branchMsg });
      if (!res || !res.ok) { branchBtn.disabled = false; toast((res && res.error) || 'Az elágazás nem sikerült.', 'error'); return; }
      const nc = res.conversation;
      if (nc && !convMetaById(nc.id)) state.conversations.unshift({ id: nc.id, ownerType: nc.ownerType, ownerId: nc.ownerId, title: nc.title, createdAt: nc.createdAt, updatedAt: nc.updatedAt, messageCount: (nc.messages || []).length, preview: '', planMode: nc.planMode === true ? true : (nc.planMode === false ? false : null) });
      await openConversation(res.conversationId);
      toast(`Új ág kész: „${nc ? nc.title : 'Beszélgetés – ág'}” (${res.messageCount} üzenet). Az eredeti beszélgetés megmaradt.`, 'ok');
      return;
    }
    /* 0.3.1: továbbítás / megosztás – a személyek között ott van a Bit és minden Byte ügynök is */
    const shareBtn = e.target.closest('[data-share-msg]');
    if (shareBtn) {
      const smsg = (state.conversation?.messages || []).find((m) => m.id === shareBtn.dataset.shareMsg);
      if (!smsg) return;
      if (!window.TreeShare) { toast('A megosztás nem érhető el.', 'error'); return; }
      window.TreeShare.openShareModal({ text: String(smsg.content || ''), source: 'message', label: smsg.role === 'user' ? 'Saját üzenet továbbítása' : 'Válasz továbbítása' });
      return;
    }
    const exportBtn = e.target.closest('[data-export-msg]');
    if (exportBtn) {
      const emsg = (state.conversation?.messages || []).find((m) => m.id === exportBtn.dataset.exportMsg);
      if (!emsg) return;
      if (!window.TreeExport) { toast('A képmentés nem érhető el.', 'error'); return; }
      exportBtn.disabled = true;
      try { await window.TreeExport.exportConversation(state.conversation, { singleMessageId: emsg.id }); }
      catch (err) { toast('A kép mentése nem sikerült: ' + (err && err.message ? err.message : err), 'error'); }
      finally { exportBtn.disabled = false; }
      return;
    }
  });
  $('#chatScroll').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('activity-head')) { e.preventDefault(); e.target.click(); }
  });
}

/* ------------------------------- composer -------------------------------- */
function autosizeComposer() {
  const ta = $('#composerInput'); if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(170, Math.max(38, ta.scrollHeight))}px`;
}
function renderComposer() {
  const host = $('#composerHost'); if (!host) return;
  const owner = currentOwner();
  if (!owner || !state.convId || !state.conversation) { host.innerHTML = ''; return; }
  const convId = state.convId;
  const running = state.runs.has(convId);
  const draft = ui.drafts.get(convId) || '';
  const atts = ui.attachments.get(convId) || [];
  const isGroup = owner.type === 'group';
  // 0.3.5: csoportos chat meghívókóddal (a beszélgetés jellege, nem a tulajdonos típusa).
  const chatGroup = !!(state.conversation && state.conversation.kind === 'group');
  const agent = isGroup ? owner.lead : owner.agent;
  const placeholder = isGroup
    ? 'Írj a csapatnak, vagy jelölj meg valakit @névvel…'
    : chatGroup ? 'Írj a csoportnak – @ai, @bit vagy @byte esetén az AI is válaszol…'
    : (owner.agent.kind === 'bit' ? `Kérdezz bármit ${owner.agent.name}től…` : `Írj ${owner.agent.name}nak…`);
  // 0.3.1: Terv mód kapcsoló a beírómező mellett (a beszélgetésre érvényes; az alapérték a Beállításokból jön).
  const convPlan = state.conversation ? state.conversation.planMode : null;
  const basePlan = state.settings.planMode || 'auto';
  const planActive = convPlan === true || ((convPlan === null || convPlan === undefined) && basePlan === 'always');
  const planHint = convPlan === true ? 'Terv mód: mindig (ebben a beszélgetésben)'
    : convPlan === false ? 'Terv mód: kikapcsolva (ebben a beszélgetésben)'
    : basePlan === 'always' ? 'Terv mód: mindig (alapérték)'
    : basePlan === 'off' ? 'Terv mód: kikapcsolva (alapérték)'
    : 'Terv mód: automatikus – a nagyobb kéréseknél előbb tervet mutat';
  const planToggle = `<button class="plan-toggle ${planActive ? 'active' : ''}" id="planToggle" aria-pressed="${planActive ? 'true' : 'false'}" title="${esc(planHint)} – kattints a váltáshoz">${I('plan', 15)}<span>Terv mód</span></button>`;
  // 0.4.7: „ne kérdezz, csak csináld” mód kapcsoló a beírómező mellett (a beszélgetésre érvényes; alap: Beállítások).
  const convJustDo = state.conversation ? state.conversation.justDo : null;
  const justDoActive = convJustDo === true || ((convJustDo === null || convJustDo === undefined) && state.settings.justDo === true);
  const justDoHint = justDoActive
    ? '„Ne kérdezz, csak csináld” mód: be – a kérések kérdés nélkül mennek (fizetés és titkos adat kivétel)'
    : '„Ne kérdezz, csak csináld” mód: ki – a kockázatos lépések előtt engedélyt kér';
  const justDoToggle = `<button class="plan-toggle justdo ${justDoActive ? 'active' : ''}" id="justDoToggle" aria-pressed="${justDoActive ? 'true' : 'false'}" title="${esc(justDoHint)} – kattints a váltáshoz">${I('play', 15)}<span>Csak csináld</span></button>`;
  const demo = state.settings.provider?.type === 'demo';
  const banner = demo ? `<div class="demo-banner"><span class="banner-main">${I('info', 14)}<span><strong>Demó mód:</strong> API-kulcs nélkül, beépített mintaválaszokkal működik minden.</span></span><button id="demoSettingsBtn">Valódi modell beállítása</button></div>` : '';
  host.innerHTML = `<div class="composer-wrap">
    ${banner}
    <div id="openedFileChips" class="opened-file-chips"></div>
    <div class="composer" id="composerBox">
      ${atts.length ? `<div class="attach-row">${atts.map((a, idx) => `<span class="attach-chip">${I(a.kind === 'image' ? 'image' : 'file', 12)}<span>${esc(a.name)}</span><button data-remove-att="${idx}" title="Eltávolítás">${I('x', 11)}</button></span>`).join('')}</div>` : ''}
      <div class="composer-top">
        <textarea id="composerInput" rows="1" placeholder="${esc(placeholder)}" spellcheck="true" aria-label="Üzenet">${esc(draft)}</textarea>
      </div>
      <div class="composer-actions">
        <div class="composer-left">
          <button class="icon-btn" id="snippetBtn" title="Prompt-könyvtár">${I('note', 17)}</button>
          <button class="icon-btn" id="attachBtn" title="Fájl csatolása a munkaterületről">${I('paperclip', 17)}</button>
          <button class="icon-btn" id="micBtn" title="Diktálás hangból (a beállított beszédleírás-modellel)">${I('mic', 17)}</button>
          ${(isGroup || chatGroup) ? '' : planToggle}
          ${(isGroup || chatGroup) ? '' : justDoToggle}
          <span class="composer-hint">${isGroup ? '@név megjelöli a válaszadót' : chatGroup ? '@ai említésre válaszol az AI' : running ? 'Közbeszólás: az új üzenetet a futó válasz is figyelembe veszi' : 'Enter küldés · Shift+Enter új sor'}</span>
          <span class="composer-hint token-est" id="tokenEst" title="Becsült hossz – a valódi tokenizálás modellenként kissé eltér"></span>
        </div>
        <button class="send-btn" id="sendBtn" title="Küldés">${I('send', 16)}</button>
      </div>
    </div>
  </div>`;
  const ta = $('#composerInput');
  if (typeof renderOpenedFileChips === 'function') { try { renderOpenedFileChips(); } catch (_) { /* ignore */ } }
  autosizeComposer();
  updateSendBtn();
  updateTokenEst();
  ta.addEventListener('input', () => {
    ui.drafts.set(convId, ta.value); autosizeComposer(); updateSendBtn(); updateTokenEst();
  });
  ta.addEventListener('keydown', (e) => {
    // 0.3.9: futó válasznál az Enter szöveggel közbeszólást küld (a futó válasz átáll az új üzenetre).
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (state.runs.has(convId) && !ta.value.trim()) return; submitComposer(); }
  });
  $('#sendBtn').addEventListener('click', () => {
    const btn = $('#sendBtn');
    if (btn && btn.classList.contains('stop')) { stopCurrentRun(); return; }
    submitComposer();
  });
  $('#attachBtn').addEventListener('click', attachFilesToComposer);
  const micBtn = $('#micBtn'); if (micBtn) micBtn.addEventListener('click', () => toggleDictation(ta, micBtn, convId));
  const snb = $('#snippetBtn'); if (snb) snb.addEventListener('click', () => openSnippetPicker());
  const ptb = $('#planToggle');
  if (ptb) ptb.addEventListener('click', async () => {
    const cur = state.conversation ? state.conversation.planMode : null;
    const active = cur === true || ((cur === null || cur === undefined) && (state.settings.planMode || 'auto') === 'always');
    const next = !active;
    const res = await inv('conversation:setPlanMode', { conversationId: convId, planMode: next });
    if (!res || !res.ok) { toast((res && res.error) || 'A terv mód váltása nem sikerült.', 'error'); return; }
    if (state.conversation) state.conversation.planMode = res.planMode;
    const meta = convMetaById(convId); if (meta) meta.planMode = res.planMode;
    renderComposer();
    toast(next ? 'Terv mód be: a nagyobb kéréseknél előbb tervet mutatok, és csak a jóváhagyásod után kezdek.' : 'Terv mód ki: rögtön dolgozom (kifejezett „terv” kérésre még mutathatok tervet).');
  });
  const jdb = $('#justDoToggle');
  if (jdb) jdb.addEventListener('click', async () => {
    const cur = state.conversation ? state.conversation.justDo : null;
    const active = cur === true || ((cur === null || cur === undefined) && state.settings.justDo === true);
    const next = !active;
    const res = await inv('conversation:setJustDo', { conversationId: convId, value: next });
    if (!res || !res.ok) { toast((res && res.error) || 'A mód váltása nem sikerült.', 'error'); return; }
    if (state.conversation) state.conversation.justDo = res.justDo;
    renderComposer();
    toast(next ? '„Ne kérdezz, csak csináld” mód be: a kéréseket kérdés nélkül végrehajtom (fizetés és titkos adat előtt továbbra is engedélyt kérek).' : '„Ne kérdezz, csak csináld” mód ki: a kockázatos lépések előtt újra engedélyt kérek.');
  });
  $$('[data-remove-att]', host).forEach((b) => b.addEventListener('click', () => {
    const list = ui.attachments.get(convId) || []; list.splice(Number(b.dataset.removeAtt), 1); ui.attachments.set(convId, list); renderComposer();
  }));
  const dsb = $('#demoSettingsBtn'); if (dsb) dsb.addEventListener('click', () => openSettings('model'));
  if (document.activeElement === document.body) { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ } }
}
function estimateTokens(text) {
  const t = String(text || '').trim();
  if (!t) return 0;
  return Math.max(1, Math.round(t.length / 3.5));
}
function updateTokenEst() {
  const el = $('#tokenEst'); if (!el) return;
  const ta = $('#composerInput');
  const n = estimateTokens(ta ? ta.value : '');
  el.textContent = n ? `≈ ${n} token` : '';
}
function updateSendBtn() {
  const btn = $('#sendBtn'); if (!btn) return;
  const ta = $('#composerInput');
  const running = state.runs.has(state.convId);
  const atts = ui.attachments.get(state.convId) || [];
  const hasText = !!(ta && ta.value.trim()) || atts.length > 0;
  // 0.3.9: futó válasznál a gomb „Leállítás”, amíg nincs mit közbeszólni; szöveggel „Küldés”,
  // és az üzenet közbeszólásként kerül a futó válaszba (nem indul új válasz mellé).
  if (running && !hasText) {
    btn.classList.add('stop'); btn.disabled = false; btn.title = 'Válasz leállítása';
    btn.innerHTML = I('stop', 16);
    return;
  }
  btn.classList.remove('stop');
  btn.title = running ? 'Közbeszólás küldése – a futó válasz figyelembe veszi' : 'Küldés';
  btn.innerHTML = I('send', 16);
  btn.disabled = !hasText;
}
async function submitComposer() {
  const ta = $('#composerInput'); if (!ta) return;
  const text = ta.value.trim();
  const atts = ui.attachments.get(state.convId) || [];
  if (!text && !atts.length) return;
  if (ui.sending || !state.convId) return;
  ui.sending = true;
  const convId = state.convId;
  const prevDraft = ui.drafts.get(convId) || '';
  const prevAtts = atts.slice();
  ui.drafts.delete(convId); ui.attachments.delete(convId);
  ta.value = ''; renderComposer();
  const res = await sendTextToConversation(convId, text, atts);
  ui.sending = false;
  if (!res.ok) {
    ui.drafts.set(convId, prevDraft); ui.attachments.set(convId, prevAtts);
    if (state.convId === convId) renderComposer();
    toast(res.error || 'Az üzenet elküldése nem sikerült.', 'error');
  }
}
async function sendCurrentText(text) {
  const convId = state.convId;
  if (!convId || !state.conversation) return;
  ui.drafts.delete(convId);
  if (state.convId === convId) renderComposer();
  const res = await sendTextToConversation(convId, text, []);
  if (!res.ok) toast(res.error || 'Az üzenet elküldése nem sikerült.', 'error');
}
async function sendTextToConversation(convId, text, attachments = []) {
  // 0.3.5: csoportos chat – az üzenet a csoportba megy (mindenki látja), és @ai / @bit / @byte / /ai esetén az AI válaszol.
  const isGroupConv = !!(state.conversation && state.conversation.id === convId && state.conversation.kind === 'group');
  if (isGroupConv) {
    const res = await inv('group:post', { conversationId: convId, text });
    if (res && res.ok && res.note) toast(res.note, 'error');
    return res || { ok: false, error: 'Az üzenet elküldése nem sikerült.' };
  }
  const res = await inv('chat:send', { conversationId: convId, text, attachments });
  return res;
}
async function stopCurrentRun() {
  const convId = state.convId; if (!convId) return;
  const runId = state.runs.get(convId);
  if (!runId) return;
  const res = await inv('chat:stop', runId);
  if (!res.ok) toast('A válasz leállítása nem sikerült.', 'error');
}
/* Diktálás: mikrofon gomb. Felvétel közben pulzál, leállítás után a szöveg a beviteli mező végére kerül. */
async function toggleDictation(ta, btn, convId) {
  const TS = window.TreeSpeech;
  if (!TS) { toast('A diktálás nem érhető el.', 'error'); return; }
  if (TS.isRecording()) { TS.stopDictation(); return; }
  if (!ta) return;
  const sp = state.settings.speech || {};
  const lang = String(sp.ttsLang || 'hu-HU').slice(0, 2);
  btn.classList.remove('busy');
  const res = await TS.startDictation({
    language: lang,
    onState: (phase) => {
      btn.classList.toggle('rec', phase === 'recording');
      btn.classList.toggle('busy', phase === 'transcribing');
      btn.title = phase === 'recording' ? 'Felvétel… kattints a leállításhoz' : phase === 'transcribing' ? 'Beszédleírás folyamatban…' : 'Diktálás hangból (a beállított beszédleírás-modellel)';
      if (phase === 'transcribing') toast('Beszédleírás…');
    },
    onText: (text) => {
      const cur = ta.value || '';
      const sep = cur && !/\s$/.test(cur) ? ' ' : '';
      ta.value = `${cur}${sep}${text}`;
      ui.drafts.set(convId, ta.value); autosizeComposer(); updateSendBtn(); updateTokenEst();
      try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ }
    },
    onError: (msg) => { btn.classList.remove('rec', 'busy'); btn.title = 'Diktálás hangból (a beállított beszédleírás-modellel)'; toast(msg, 'error'); }
  });
  if (res && res.started === false && res.error) {
    btn.classList.remove('rec', 'busy'); btn.title = 'Diktálás hangból (a beállított beszédleírás-modellel)';
    toast(res.error, 'error');
  }
}
async function attachFilesToComposer() {
  const ws = workspaceAgentIdForSelection(); const convId = state.convId;
  if (!ws || !convId) return;
  const res = await inv('files:pick', ws);
  if (!res.ok) { toast(res.error || 'Nem sikerült fájlt kiválasztani.', 'error'); return; }
  if (!res.files || !res.files.length) return;
  const atts = ui.attachments.get(convId) || [];
  for (const f of res.files) {
    if (atts.length >= 10) break;
    atts.push({ name: f.name, path: f.path, size: f.size, kind: f.kind });
  }
  ui.attachments.set(convId, atts);
  if (state.convId === convId) renderComposer();
}

/* ------------------------------ események -------------------------------- */
function updateAgentInState(agent) {
  const idx = state.agents.findIndex((a) => a.id === agent.id);
  if (idx >= 0) state.agents[idx] = agent; else state.agents.push(agent);
}
const handlers = {
  'agents:changed': ({ agents }) => {
    state.agents = agents || [];
    if (!ownerExists(state.selection)) {
      const fallback = state.agents.find((a) => a.kind === state.kindFilter) || state.agents[0];
      if (fallback) { state.kindFilter = fallback.kind; selectOwner('agent', fallback.id); return; }
      state.selection = { type: 'none', id: null }; state.convId = null; state.conversation = null;
    }
    renderSidebarLists(); renderTopbar(); renderChat(); if (state.panel.open) renderPanelHeader();
  },
  'groups:changed': ({ groups }) => {
    state.groups = groups || [];
    if (!ownerExists(state.selection)) {
      const fallback = state.agents.find((a) => a.kind === state.kindFilter) || state.agents[0];
      if (fallback) { selectOwner('agent', fallback.id); return; }
      state.selection = { type: 'none', id: null }; state.convId = null; state.conversation = null;
    }
    renderSidebarLists(); renderTopbar(); renderChat(); if (state.panel.open) renderPanelHeader();
  },
  'team:changed': (board) => {
    state.team = board || { tasks: [], stats: {}, members: [], leadId: '' };
    if (state.panel.open && state.panel.tab === 'team') renderTeamView();
    if (typeof renderChat === 'function' && state.conversation && state.conversation.kind === 'group') renderChat();
  },
  'team:run': (payload = {}) => {
    if (!payload || !payload.title) return;
    if (payload.status === 'done') toast(`Csapatfeladat kész: ${payload.title}`);
    else if (payload.status === 'error') toast(`Csapatfeladat hiba: ${payload.title}${payload.error ? ' – ' + String(payload.error).slice(0, 120) : ''}`, 'error');
  },
  'schedule:changed': (payload) => {
    state.schedule = payload || { tasks: [] };
    if (state.panel.open && state.panel.tab === 'schedule') renderScheduleView();
  },
  'schedule:run': (payload = {}) => {
    if (!payload || !payload.title) return;
    if (payload.status === 'ok') toast(`Ütemezett feladat kész: ${payload.title}`);
    else toast(`Az ütemezett feladat hibázott: ${payload.title}${payload.error ? ' – ' + String(payload.error).slice(0, 120) : ''}`, 'error');
  },
  'jobs:changed': (payload = {}) => {
    state.jobs = payload.jobs || payload;
    if (state.panel.open && state.panel.tab === 'automation') renderAutomationView();
  },
  'macros:changed': (payload = {}) => {
    state.macros = payload.macros || payload;
    if (state.panel.open && state.panel.tab === 'automation') renderAutomationView();
  },
  'watchers:changed': (payload = {}) => {
    state.watchers = payload.watchers || payload;
    if (state.panel.open && state.panel.tab === 'automation') renderAutomationView();
  },
  'undo:changed': (payload = {}) => {
    state.undo = payload.undo || payload;
    if (state.panel.open && state.panel.tab === 'automation') renderAutomationView();
  },
  'background:changed': (payload = {}) => {
    state.background = payload.background || payload;
    if (state.panel.open && state.panel.tab === 'automation') renderAutomationView();
  },
  'background:done': (summary = {}) => {
    if (!summary || summary.skipped === 'app-running') return;
    if (summary.error) toast(`A csendes háttérfutás hibával zárult: ${String(summary.error).slice(0, 140)}`, 'error');
    else {
      const n = (summary.watchers || 0) + (summary.resumed || 0) + (summary.scheduled || 0);
      if (n) toast(`A csendes háttérfutás végzett: ${n} művelet.`);
    }
    inv('background:status').then((res) => { if (res && res.background) state.background = res.background; }).catch(() => {});
  },
  'mcp:changed': (payload) => {
    state.mcp = payload || { servers: [] };
    if (typeof window.__settingsMcpRefresh === 'function') { try { window.__settingsMcpRefresh(); } catch (_) { /* ignore */ } }
  },
  'mcp:auth-url': (payload) => {
    if (typeof window.__settingsConnAuthUrl === 'function') { try { window.__settingsConnAuthUrl(payload); } catch (_) { /* ignore */ } }
  },
  'settings:changed': ({ settings, vaultInfo }) => {
    state.settings = { ...state.settings, ...(settings || {}) };
    if (settings?.provider) state.settings.provider = { ...state.settings.provider, ...settings.provider };
    if (vaultInfo) state.vaultInfo = vaultInfo;
    applyTheme(); applyPanelWidth();
    renderComposer(); renderPanelHeader();
  },
  'settings:open': ({ tab } = {}) => { try { openSettings(tab || 'model'); } catch (_) { /* ignore */ } },
  'account:changed': (payload) => {
    state.account = payload || state.account;
    if (typeof window.__settingsAccountRefresh === 'function') { try { window.__settingsAccountRefresh(); } catch (_) { /* ignore */ } }
  },
  'channels:changed': (payload) => {
    state.channels = payload || state.channels;
    if (typeof window.__channelsRefresh === 'function') { try { window.__channelsRefresh(); } catch (_) { /* ignore */ } }
  },
  'conversations:changed': ({ conversations, conversationId }) => {
    state.conversations = conversations || [];
    if (state.convId && !convMetaById(state.convId)) {
      // A mostani beszélgetést törölték.
      const old = state.convId;
      state.convId = null; state.conversation = null; state.loadingConv = false;
      state.runs.delete(old); state.streaming.delete(old);
      renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
      if (currentOwner()) ensureConversationForSelection();
      return;
    }
    const meta = state.convId ? convMetaById(state.convId) : null;
    if (meta && state.conversation) state.conversation.title = meta.title;
    renderSidebarLists(); renderTopbar();
    if (state.panel.open && state.panel.tab === 'tasks') renderTasksView();
  },
  'conversation:reload': async ({ conversationId }) => {
    if (conversationId !== state.convId) return;
    const res = await inv('conversation:get', conversationId);
    if (res.ok && state.convId === conversationId) { state.conversation = res.conversation; const meta0 = convMetaById(conversationId); if (meta0) meta0.compareAgents = res.conversation.compareAgents || []; renderTopbar(); renderChat(); renderComposer(); }
  },
  'chat:started': ({ runId, conversationId }) => {
    state.runs.set(conversationId, runId);
    if (!state.streaming.has(conversationId)) state.streaming.set(conversationId, '');
    if (!state.streamingReasoning) state.streamingReasoning = new Map();
    state.streamingReasoning.delete(conversationId);
    state.streamingAgents.delete(conversationId);
    renderSidebarLists();
    if (conversationId === state.convId) { renderComposer(); if (!$('#streamingMsg')) renderChat(true); }
  },
  'chat:delta': ({ conversationId, agentId, delta }) => {
    if (agentId) state.streamingAgents.set(conversationId, agentId);
    state.streaming.set(conversationId, (state.streaming.get(conversationId) || '') + (delta || ''));
    if (conversationId === state.convId) updateStreamingBubble();
  },
  'chat:reasoning': ({ conversationId, delta }) => {
    if (!state.streamingReasoning) state.streamingReasoning = new Map();
    state.streamingReasoning.set(conversationId, (state.streamingReasoning.get(conversationId) || '') + (delta || ''));
    if (conversationId === state.convId) updateStreamingBubble();
  },
  'chat:round-end': ({ conversationId }) => {
    state.streaming.set(conversationId, '');
    if (state.streamingReasoning) state.streamingReasoning.delete(conversationId);
    state.streamingAgents.delete(conversationId);
    if (conversationId === state.convId) updateStreamingBubble();
  },
  'chat:end': ({ runId, conversationId, status, error, job }) => {
    state.runs.delete(conversationId); state.streaming.delete(conversationId); state.streamingAgents.delete(conversationId);
    if (state.streamingReasoning) state.streamingReasoning.delete(conversationId);
    renderSidebarLists();
    if (status === 'planned') {
      // 0.3.1: terv mód – a futás egy jóváhagyásra váró terv kártyával zárult (nincs háttérfeladat, nincs hiba).
      if (conversationId === state.convId) { renderComposer(); renderChat(true); }
      return;
    }
    if (conversationId === state.convId) { renderComposer(); renderChat(); }
    if (status === 'error' && error) toast(`Hiba: ${error}`, 'error');
    if (job) {
      // Háttérfeladat lett a futásból: frissítjük az állapotát, és ha segítség kell vagy megszakadt, szólunk.
      inv('jobs:list').then((res) => { if (res && res.state) { state.jobs = res.state; if (state.panel.open && state.panel.tab === 'automation') renderAutomationView(); } }).catch(() => {});
      if (job.status === 'needs_user' && status !== 'error') toast(`Háttérfeladat: segítségedre van szükség – „${job.title || 'feladat'}”. Az Automatizálás panelen folytatható.`);
      else if (job.status === 'interrupted' && status !== 'error') toast(`Háttérfeladat megszakadt – „${job.title || 'feladat'}”. Az Automatizálás panelen folytatható.`);
    }
    handleTaskRunEnd(conversationId, status);
  },
  // 0.3.1: értesítésre kattintva a feladat beszélgetése nyílik meg.
  'notification:open': async ({ conversationId, jobId } = {}) => {
    if (conversationId) {
      const meta = convMetaById(conversationId);
      if (meta && ownerExists({ type: meta.ownerType, id: meta.ownerId })) {
        if (!(state.selection.type === meta.ownerType && state.selection.id === meta.ownerId)) selectOwner(meta.ownerType, meta.ownerId, { skipEnsure: true });
        await openConversation(conversationId);
        return;
      }
    }
    if (jobId && typeof openPanel === 'function') openPanel('automation', { jobId });
  },
  // 0.3.1: megosztás a Windows felületéről (jobb klikk / SendTo) – a megosztás ablak előre kitöltve megnyílik.
  'share:incoming': ({ items } = {}) => { if (window.TreeShare && Array.isArray(items) && items.length) window.TreeShare.openShareModal({ incoming: items }); },
  // 0.3.1: havi költségkeret változott (új költség, új limit) vagy figyelmeztetés érkezett.
  'budget:changed': ({ budget: b, warning } = {}) => {
    if (b) state.budget = b;
    renderTopbar();
    if (typeof window.__settingsBudgetRefresh === 'function') { try { window.__settingsBudgetRefresh(); } catch (_) { /* ignore */ } }
    if (warning) toast(`${warning.title || 'Havi költségkeret'} – ${warning.body || ''}`, warning.level === 'over' ? 'error' : '');
  },
  // 0.3.1: terv mód – a válasz helyett terv kártya készül.
  'chat:planning': ({ conversationId } = {}) => {
    if (conversationId === state.convId) toast('Tervet készítek – jóváhagyás után kezdek.');
  },
  'message:added': ({ conversationId, message }) => {
    const meta = convMetaById(conversationId);
    if (meta) { meta.messageCount = (meta.messageCount || 0) + 1; meta.updatedAt = new Date().toISOString(); if (message.role === 'user' || message.role === 'assistant') meta.preview = String(message.content || '').replace(/\s+/g, ' ').slice(0, 90); }
    if (conversationId === state.convId && state.conversation) {
      if (!state.conversation.messages.some((m) => m.id === message.id)) state.conversation.messages.push(message);
      const near = isNearBottom();
      renderChat();
      if (message.role === 'user' || message.role === 'plan' || near) scrollBottom();
    }
    renderSidebarLists();
  },
  // 0.3.5: csoportos chat változás (új tag, új üzenet a többiektől, kód újragenerálás, eltávolítás).
  'group:changed': async (payload = {}) => {
    const id = payload.conversationId;
    if (payload.rotated) toast('A meghívókód megváltozott – a régi kód már nem érvényes.');
    const g = payload.group || {};
    if (g.removed) toast('Eltávolítottak a csoportból – a beszélgetés helyben megmarad.', 'error');
    else if (payload.added > 0 && !payload.rotated) toast(payload.added === 1 ? 'Új üzenet érkezett a csoportba.' : `${payload.added} új üzenet érkezett a csoportba.`);
    if (typeof window.__groupModalRefresh === 'function') { try { window.__groupModalRefresh(); } catch (_) { /* ignore */ } }
    if (!id || state.convId !== id) return;
    const res = await inv('conversation:get', id);
    if (res && res.ok && state.convId === id) {
      state.conversation = res.conversation;
      const near = isNearBottom();
      renderTopbar(); renderChat(near); renderComposer();
    }
  },
  'message:updated': ({ conversationId, message }) => {
    if (conversationId === state.convId && state.conversation) {
      const idx = state.conversation.messages.findIndex((m) => m.id === message.id);
      if (idx >= 0) state.conversation.messages[idx] = message;
      if (message.role === 'activity') replaceActivityDom(message); else renderChat();
    }
  },
  'shell:output': ({ toolCallId, chunk }) => {
    if (!toolCallId) return;
    ui.liveShell.set(toolCallId, (ui.liveShell.get(toolCallId) || '') + (chunk || ''));
    const el = document.querySelector(`.shell-live[data-tool-call-id="${CSS.escape(toolCallId)}"]`);
    if (el) { el.classList.remove('hidden'); el.textContent = ui.liveShell.get(toolCallId); el.scrollTop = el.scrollHeight; const body = el.closest('.activity'); if (body && !body.classList.contains('open')) { ui.openActivities.delete('c:' + body.dataset.activityId); ui.openActivities.add(body.dataset.activityId); body.classList.add('open'); } }
  },
  // Élő kép egy futó böngésző-műveletről: a lépéskártyán jelenik meg, és a kártya kinyílik, hogy látszódjon.
  'activity:thumb': ({ toolCallId, dataUrl } = {}) => {
    if (!toolCallId || !dataUrl) return;
    ui.liveThumbs.set(toolCallId, dataUrl);
    const sel = CSS.escape(toolCallId);
    const img = document.querySelector(`img.activity-thumb[data-thumb-for="${sel}"]`);
    if (img) { img.src = dataUrl; return; }
    const ph = document.querySelector(`.activity-thumb-ph[data-thumb-ph="${sel}"]`);
    if (!ph) return;
    const wrap = document.createElement('div');
    wrap.className = 'activity-shot';
    wrap.innerHTML = `<img class="activity-thumb" data-thumb-for="${esc(toolCallId)}" src="${dataUrl}" alt="Élő kép a böngészőből">`;
    ph.replaceWith(wrap);
    const act = document.querySelector(`.activity[data-tool-call-id="${sel}"]`);
    if (act && act.classList.contains('running') && !act.classList.contains('open')) {
      const id = act.dataset.activityId;
      if (!ui.openActivities.has('c:' + id)) { ui.openActivities.add(id); act.classList.add('open'); }
    }
  },
  // A Quick Chat fájlkártyájának „Megnyitás” gombja: a főablak a megfelelő nézetet nyitja meg.
  'chatfile:open': (payload = {}) => {
    if (payload.view) openActivityView({ tool: { view: payload.view, path: payload.path, docId: payload.docId, agentId: payload.agentId }, senderId: payload.agentId });
  },
  'notes:changed': (payload) => onNotesChanged(payload),
  // 0.3.3: jegyzet-felhőszinkron állapota változott – a beállítások ablaka és a jegyzetpanel sávja is frissül.
  'notes:sync': (st = {}) => {
    state.settings.sync = { ...(state.settings.sync || {}), ...(st || {}) };
    if (typeof window.__notesSyncRefresh === 'function') { try { window.__notesSyncRefresh(); } catch (_) { /* ignore */ } }
    if (typeof renderNotesSyncBar === 'function') { try { renderNotesSyncBar(); } catch (_) { /* ignore */ } }
  },
  // 0.3.8: chat- és beállítás-szinkron állapota változott.
  'chatsync:status': (st = {}) => {
    state.settings.sync = { ...(state.settings.sync || {}), chat: st || {} };
    if (typeof window.__cloudSyncRefresh === 'function') { try { window.__cloudSyncRefresh(); } catch (_) { /* ignore */ } }
  },
  'settingssync:status': (st = {}) => {
    state.settings.sync = { ...(state.settings.sync || {}), settingsSync: st || {} };
    if (typeof window.__cloudSyncRefresh === 'function') { try { window.__cloudSyncRefresh(); } catch (_) { /* ignore */ } }
  },
  'kb:changed': (payload = {}) => {
    if (payload.kb) state.kb = payload.kb;
    if (state.panel.open && state.panel.tab === 'knowledge') {
      if (typeof refreshKbDocs === 'function') refreshKbDocs().then(() => { if (typeof renderKnowledgePanel === 'function') renderKnowledgePanel(); });
      if (typeof renderKnowledgePanel === 'function') renderKnowledgePanel();
      renderPanelHeader();
    }
  },
  'fk:changed': (payload = {}) => {
    if (payload.fk) state.fk = payload.fk;
    if (typeof window.__fkChanged === 'function') { try { window.__fkChanged(payload); } catch (_) { /* ignore */ } }
    if (state.panel.open && state.panel.tab === 'fk') renderPanelHeader();
  },
  'editor:changed': (payload = {}) => {
    if (typeof window.__editorChanged === 'function') { try { window.__editorChanged(payload); } catch (_) { /* ignore */ } }
  },
  'opener:changed': (payload = {}) => {
    if (typeof window.__openerChanged === 'function') { try { window.__openerChanged(payload); } catch (_) { /* ignore */ } }
  },
  'opener:open': (payload = {}) => {
    if (typeof window.__openerOpen === 'function') { try { window.__openerOpen(payload); } catch (_) { /* ignore */ } }
  },
  'collab:changed': ({ collab }) => { state.collab = collab || { tasks: [], pages: [], messages: [] }; renderSidebarLists(); if (state.panel.open && state.panel.tab === 'tasks') renderTasksView(); },
  'files:changed': ({ agentId }) => {
    if (!agentId) return;
    if (state.filesUI.agentId === agentId || !state.filesUI.agentId) {
      if (typeof refreshFilesView === 'function' && state.filesUI.agentId) refreshFilesView({ keepSelection: true });
      else loadFiles(agentId, { keepSelection: true });
    }
  },
  // 0.3.9: a projektek listája a főfolyamatban változott (pl. AI-eszköz vagy másik ablak miatt)
  'projects:changed': (st) => { if (typeof onProjectsChanged === 'function') onProjectsChanged(st); },
  // 0.4.1: WebPages – az oldalak listája vagy állapota változott (AI-eszköz, közzététel, törlés)
  'pages:changed': (payload = {}) => { if (typeof window.__pagesChanged === 'function') { try { window.__pagesChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.4.2: TreeDocs / TreeSlides – a dokumentumok/sablonok listája változott (AI-eszköz, közzététel, törlés, szinkron)
  'studios:changed': (payload = {}) => { if (typeof window.__studiosChanged === 'function') { try { window.__studiosChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.6.0: PDF Szerkesztő – a megnyitott PDF mentése/módosítása (pl. AI-eszköz)
  'pdf:changed': (payload = {}) => { if (typeof window.__pdfChanged === 'function') { try { window.__pdfChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.6.1: PDF fájlszinkron állapota változott
  'pdfsync:status': (payload = {}) => { if (typeof window.__pdfSyncChanged === 'function') { try { window.__pdfSyncChanged(payload); } catch (_) { /* ignore */ } } },
  'pdfsync:changed': (payload = {}) => { if (typeof window.__pdfSyncChanged === 'function') { try { window.__pdfSyncChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.6.1: kötegelt PDF-feldolgozás kész (a főfolyamat eseménye)
  'pdf:batchDone': (payload = {}) => { if (typeof window.__pdfBatchDone === 'function') { try { window.__pdfBatchDone(payload); } catch (_) { /* ignore */ } } },
  // 0.4.2: dokumentum-szinkron állapota változott
  'docs:sync': (payload = {}) => { if (typeof window.__studiosSyncChanged === 'function') { try { window.__studiosSyncChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.4.3: Játékok – a játékkönyvtár változott (AI-eszköz, újraépítés, közzététel, törlés)
  'games:changed': (payload = {}) => { if (typeof window.__gamesChanged === 'function') { try { window.__gamesChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.4.4: TreeD – a 3D projektek listája változott (AI-eszköz, újraépítés, közzététel, törlés)
  'treed:changed': (payload = {}) => { if (typeof window.__treedChanged === 'function') { try { window.__treedChanged(payload); } catch (_) { /* ignore */ } } },
  'apps:changed': (payload = {}) => { if (typeof window.__appsChanged === 'function') { try { window.__appsChanged(payload); } catch (_) { /* ignore */ } } },
  // 0.4.8: iOS ingyenes útjai – az Expo/Codemagic/xtool állapot változott
  'ios:changed': (payload = {}) => { if (typeof window.__iosChanged === 'function') { try { window.__iosChanged(payload); } catch (_) { /* ignore */ } } },
  /* 0.4.9: a böngésző adattár (előzmények, jelszavak, könyvjelzők, beállítások) változott. */
  'bdata:changed': (payload = {}) => {
    if (typeof biLoadSummary !== 'function') return;
    biLoadSummary().then(() => {
      try { if (typeof renderBrowserChrome === 'function' && state.browser.tabs.length) renderBrowserChrome(); } catch (_) { /* ignore */ }
      if (payload && payload.what === 'settings' && typeof applyBrowserSettings === 'function') { try { applyBrowserSettings(); } catch (_) { /* ignore */ } }
      /* Ha épp a változott adat saját oldalát nézzük (pl. treeai://bookmarks), azonnal frissüljön a lista. */
      try {
        const map = { history: 'history', bookmarks: 'bookmarks', downloads: 'downloads', passwords: 'password' };
        const page = map[payload && payload.what];
        const tab = typeof activeBrowserTab === 'function' ? activeBrowserTab() : null;
        if (page && tab && typeof biIsInternal === 'function' && biIsInternal(tab.url) && biPageOf(tab.url) === page && typeof biForceRefresh === 'function') biForceRefresh();
      } catch (_) { /* ignore */ }
    }).catch(() => {});
  },
  'browsersync:status': (payload = {}) => { state.browsersync = payload; if (typeof window.__browsersyncChanged === 'function') { try { window.__browsersyncChanged(payload); } catch (_) { /* ignore */ } } },
  /* 0.5.0: a több adat (ügynökök, ütemezés, tudásbázis…) szinkronjának állapota változott. */
  'moredatasync:status': (payload = {}) => {
    state.moredatasync = payload || {};
    state.settings.sync = { ...(state.settings.sync || {}), moreData: payload || {} };
    if (typeof window.__cloudSyncRefresh === 'function') { try { window.__cloudSyncRefresh(); } catch (_) { /* ignore */ } }
  },
  /* 0.5.0: a szinkron a másik eszközről új adatot hozott – a nyitott nézetek frissülnek (az egyes modulok a saját eseményüket is kiküldik). */
  'moredata:changed': (payload = {}) => {
    if (typeof window.__moredataChanged === 'function') { try { window.__moredataChanged(payload); } catch (_) { /* ignore */ } }
    if (typeof window.__cloudSyncRefresh === 'function') { try { window.__cloudSyncRefresh(); } catch (_) { /* ignore */ } }
  },
  // 0.4.0: a böngésző-kiterjesztésből érkezett oldal, kijelölés vagy link – a TreeBit chatjébe kerül, beírómező előtöltve.
  'ext:received': (payload = {}) => { receiveExtensionContent(payload); },
  'panel:open': (payload = {}) => { openPanel(payload.tab || 'files', payload); },
  'group:delegate': ({ from, to, instruction }) => {
    const a = agentById(from); const b = agentById(to);
    if (a && b) toast(`${a.name} részfeladatot adott ${b.name}nak.`);
  },
  'webview:new-window': (payload) => handleWebviewNewWindow(payload),
  'rpc:request': (payload) => enqueueRpc(payload),
  'approval:request': (payload) => showApproval(payload),
  'approval:resolved': ({ id }) => { if (ui.approval && ui.approval.id === id) hideApproval(); },
  'update:status': (s) => {
    // Ha a háttérben automatikusan letöltődött egy új verzió, egyszer jelezzük – telepítés a következő induláskor.
    if (s && s.state === 'downloaded' && !ui.updateNotified) {
      ui.updateNotified = true;
      toast('Új TreeAI verzió töltődött le – a következő újraindításkor települ.', 'success');
    }
  },
  'quick:open': async ({ conversationId, agentId, text }) => {
    try {
      // A Quick Chat nagyítása vagy ügynökválasztása: előbb az ügynököt jelöljük ki,
      // hogy a fejléc és az oldalsáv a megfelelő ügynök beszélgetéseit mutassa.
      if (agentId && agentById(agentId)) {
        state.selection = { type: 'agent', id: agentId };
        const a = agentById(agentId);
        if (a && a.kind !== state.kindFilter) { state.kindFilter = a.kind; try { localStorage.setItem('treeai.kindFilter', a.kind); } catch (_) { /* ignore */ } }
        persistSelection();
        renderSidebarLists();
      }
      if (!conversationId) return;
      if (!text) {
        // Csak megnyitás (a Quick Chat nagyítása): ugyanaz a beszélgetés a főablak chatjén.
        if (state.convId !== conversationId || !state.conversation) await openConversation(conversationId);
        else renderTopbar();
        return;
      }
      await openConversation(conversationId);
      await sendTextToConversation(conversationId, text, []);
    } catch (err) { toast('A gyorskérdés nem indult el: ' + (err.message || err), 'error'); }
  }
};
function registerEvents() {
  for (const [channel, fn] of Object.entries(handlers)) {
    api.on(channel, (data) => { try { fn(data || {}); } catch (err) { console.error(`[${channel}]`, err); } });
  }
}

/* -------------------------------- RPC ------------------------------------ */
let rpcChain = Promise.resolve();
function enqueueRpc(payload) {
  rpcChain = rpcChain.then(async () => {
    let result; let error = null;
    try { result = await handleRpcRequest(payload.method, payload.params || {}); }
    catch (err) { error = err.message || String(err); }
    try {
      if (error) await api.invoke('rpc:reply', { requestId: payload.requestId, error });
      else await api.invoke('rpc:reply', { requestId: payload.requestId, result });
    } catch (_) { /* ignore */ }
  }).catch((err) => console.error('RPC hiba', err));
}
async function handleRpcRequest(method, params) {
  if (method === 'browser:getTarget') return await browserRpcGetTarget(params);
  if (method === 'browser:action') return await browserRpcAction(params);
  if (method === 'preview:open') {
    const url = params && params.url;
    if (!url) throw new Error('Hiányzik az előnézet címe.');
    const opened = typeof openPreviewUrl === 'function' ? openPreviewUrl(url, { hideOverlay: false }) : false;
    return { ok: true, url, where: opened ? 'a beépített böngészőben' : 'a rendszer böngészőjében' };
  }
  if (method === 'files:openInTreeAI') {
    const target = params && (params.path || params.file);
    if (!target) throw new Error('Hiányzik a megnyitandó fájl útvonala.');
    if (typeof openTreeAIFile !== 'function') throw new Error('A fájlmegnyitó most nem érhető el.');
    return await openTreeAIFile(target);
  }
  throw new Error(`Ismeretlen művelet: ${method}`);
}

/* ------------------------------ jóváhagyás ------------------------------- */
function approvalKindMeta(req) {
  switch (req.kind) {
    case 'shell': return { icon: 'terminal', cls: 'accent', title: req.title || 'Parancs futtatása', intro: 'A parancs a gépeden futna le. Csak akkor engedélyezd, ha ismered és rendben van.' };
    case 'read': return { icon: 'eye', cls: '', title: req.title || 'Hozzáférés egy mappához', intro: 'Az ügynök olvasni szeretne egy helyen, amely nincs a munkaterületén.' };
    case 'write': return { icon: 'edit', cls: '', title: req.title || 'Módosítás a munkaterületen kívül', intro: 'Az ügynök egy fájlt szeretne módosítani a munkaterületén kívül.' };
    case 'delete': return { icon: 'trash', cls: 'danger', title: req.title || 'Fájl törlése', intro: 'Az ügynök törölni szeretne egy fájlt.' };
    case 'open': return { icon: 'external', cls: '', title: req.title || 'Alkalmazás megnyitása', intro: 'Az ügynök megnyitna valamit a gépeden.' };
    case 'mcp': return { icon: 'plug', cls: 'accent', title: req.title || 'MCP eszköz futtatása', intro: 'Az ügynök egy külső MCP szerver eszközét hívná meg.' };
    case 'location': return { icon: 'pin', cls: 'accent', title: req.title || 'Helyadat-hozzáférés', intro: 'Az ügynök a pontos helyzetedet kéri, hogy időjárást vagy útvonalat adjon.' };
    case 'payment': return { icon: 'cart', cls: 'accent', title: req.title || 'Fizetés jóváhagyása', intro: 'Az ügynök a teljes kosarat és a végösszeget jóváhagyásra eléd tárja. Jóváhagyás után megnyitja az áruház checkout oldalát, és kitölti a címet meg a kártyát a titkos tárolóból – a Megrendelés gombot nem nyomja meg.' };
    default: return { icon: 'shield', cls: '', title: req.title || 'Engedélykérés', intro: 'Az ügynök a jóváhagyásodat kéri.' };
  }
}
function showApproval(req) {
  ui.approval = req; ui.approvalBusy = false;
  const meta = approvalKindMeta(req);
  let body = '';
  if (req.kind === 'shell') {
    body += `<div class="approval-command">${esc(req.command || '')}</div>`;
    if (req.cwd) body += `<div class="approval-detail">Munkamappa: <strong>${esc(req.cwd)}</strong></div>`;
    body += `<div class="approval-detail">${esc(req.detail || meta.intro)} ${req.visible ? 'Látható terminálablakban fut.' : 'Rejtett ablakban fut.'}</div>`;
    if (req.allowRememberCommand) body += `<div class="approval-opts"><label class="check"><input type="checkbox" id="apprRemember"><span>Ne kérdezzem újra ennél az ügynöknél, ha ugyanezt a parancsot futtatja ebben a mappában</span></label></div>`;
  } else if (req.kind === 'read') {
    body += `<div class="approval-command">${esc(req.path || '')}</div><div class="approval-detail">${esc(req.detail || meta.intro)}</div>`;
    if (req.allowRememberFolder) body += `<div class="approval-opts"><label class="check"><input type="checkbox" id="apprRememberFolder"><span>Engedélyezem ezt a mappát tartósan, csak olvasásra (később a szerkesztőben visszavonható)</span></label></div>`;
  } else if (req.kind === 'open') {
    body += `<div class="approval-command">${esc(req.target || '')}</div><div class="approval-detail">${esc(req.detail || meta.intro)}</div>`;
  } else if (req.kind === 'location') {
    body += `<div class="approval-command">${esc(req.target || 'A pontos helyzeted')}</div><div class="approval-detail">${esc(req.detail || meta.intro)}</div>`;
    if (req.allowRememberLocation) body += `<div class="approval-opts"><label class="check"><input type="checkbox" id="apprRememberLocation" checked><span>Engedélyezem tartósan a helyadat-hozzáférést (a Beállítások › Hely fülön kikapcsolható)</span></label></div>`;
  } else if (req.kind === 'payment') {
    const basketHtml = req.basket && window.TreeCards && window.TreeCards.basketCard ? window.TreeCards.basketCard(req.basket) : '';
    if (basketHtml) body += `<div class="approval-basket">${basketHtml}</div>`;
    if (req.detail) body += `<div class="approval-detail">${esc(req.detail)}</div>`;
    body += `<div class="approval-detail">${esc(req.hasAddress ? 'A mentett szállítási címet a titkos tárolóból töltöm ki.' : 'Nincs mentett szállítási cím: a checkoutot kézzel kell kitöltened, vagy előbb kérd be a címeket.')} ${esc(req.hasCard ? 'A mentett bankkártyát a titkos tárolóból töltöm ki.' : 'Nincs mentett bankkártya: a fizetési adatokat kézzel kell megadnod.')}</div>`;
    body += '<div class="approval-detail">Jóváhagyás után megnyitom az áruház kosár/checkout oldalát a böngészőben, és kitöltöm az űrlapot. A <strong>Megrendelés / Fizetés</strong> gombot nem nyomom meg: azt neked kell megnyomnod.</div>';
  } else {
    body += `<div class="approval-command">${esc(req.path || req.target || '')}</div><div class="approval-detail">${esc(req.detail || meta.intro)}</div>`;
  }
  $('#approvalRoot').innerHTML = `<div class="approval-backdrop">
    <div class="approval-card" role="alertdialog" aria-modal="true">
      <div class="approval-top">
        <div class="approval-ico ${meta.cls}">${I(meta.icon, 21)}</div>
        <div class="grow">
          <h3>${esc(meta.title)}</h3>
          <p>${esc(req.agentName || 'Egy ügynök')} kéri a jóváhagyásodat</p>
        </div>
        ${req.agentAvatarData ? `<span class="avatar sm"><img src="${req.agentAvatarData}" alt=""></span>` : `<span class="avatar sm acc-sage">${esc(req.agentEmoji || '🤖')}</span>`}
      </div>
      <div class="approval-body">${body}</div>
      <div class="approval-foot">
        <button class="btn btn-ghost" id="apprDeny">Elutasítom</button>
        <button class="btn btn-primary" id="apprAllow">${I('check', 15)} ${req.kind === 'payment' ? 'Jóváhagyom a fizetést' : 'Engedélyezem'}</button>
      </div>
    </div>
  </div>`;
  $('#apprDeny').addEventListener('click', () => respondApproval(false));
  $('#apprAllow').addEventListener('click', () => respondApproval(true));
  setTimeout(() => { const b = $('#apprAllow'); if (b) b.focus(); }, 60);
}
function hideApproval() { ui.approval = null; ui.approvalBusy = false; $('#approvalRoot').innerHTML = ''; }
async function respondApproval(approved) {
  if (!ui.approval || ui.approvalBusy) return;
  ui.approvalBusy = true;
  const req = ui.approval;
  const remember = approved && !!$('#apprRemember')?.checked;
  const rememberFolder = approved && !!$('#apprRememberFolder')?.checked;
  const rememberLocation = approved && !!$('#apprRememberLocation')?.checked;
  $('#apprAllow').disabled = true; $('#apprDeny').disabled = true;
  const res = await inv('approval:respond', { id: req.id, approved, remember, rememberFolder, rememberLocation });
  if (!res.ok) { ui.approvalBusy = false; $('#apprAllow').disabled = false; $('#apprDeny').disabled = false; toast('A válasz nem érkezett meg az alkalmazáshoz.', 'error'); }
  // A tényleges eltakarítást az approval:resolved esemény végzi.
}

/* --------------------------- cseppentés (drag) --------------------------- */
function bindDragAndDrop() {
  let depth = 0;
  const overlay = $('#dropOverlay');
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.classList.add('active'); });
  window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove('active'); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return; e.preventDefault(); depth = 0; overlay.classList.remove('active');
    const files = Array.from(e.dataTransfer.files || []); if (!files.length) return;
    const overComposer = $('#composerHost').contains(e.target) || e.target.closest?.('#composerHost');
    await importDroppedFiles(files, { toComposer: !!overComposer });
  });
  // A webview és az appon belüli dragstart ne zavarja a cseppentést.
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
}

/* ----------------------------- billentyűk -------------------------------- */
function bindKeyboard() {
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (typeof PALETTE !== 'undefined' && PALETTE.open) { closePalette(); return; }
      if ($('#modalRoot').innerHTML) { closeModal(); return; }
      if (state.panel.open && document.activeElement === document.body) { closePanel(); return; }
    }
    if (mod && e.key === ',') { e.preventDefault(); openSettings('model'); return; }
    if (mod && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); newConversationForSelection(); return; }
    if (mod && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); togglePanel('browser'); return; }
    if (mod && (e.key === 'j' || e.key === 'J')) { e.preventDefault(); togglePanel('notes'); return; }
    if (mod && e.shiftKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); togglePanel('files'); return; }
    if (mod && !e.shiftKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); toggleChatSearch(); return; }
    if (mod && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (typeof openPalette === 'function') openPalette(); else { const s = $('#sidebarSearch'); if (s) { s.focus(); s.select(); } } return; }
    if (mod && e.shiftKey && (e.key === 'e' || e.key === 'E')) { e.preventDefault(); exportCurrentConversation(); return; }
    if (mod && !e.shiftKey && (e.key === 't' || e.key === 'T')) { e.preventDefault(); togglePanel('knowledge'); return; }
    if (mod && e.shiftKey && (e.key === 't' || e.key === 'T')) { e.preventDefault(); if (typeof openTranslateModal === 'function') openTranslateModal(); return; }
    if (mod && e.shiftKey && (e.code === 'Space' || e.key === ' ')) { e.preventDefault(); inv('quick:show'); return; }
  });
}

/* --------------------------------- init ---------------------------------- */
function bindStaticEvents() {
  bindChatDelegation();
  initSelectionActions();
  bindKeyboard();
  bindDragAndDrop();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state.settings.theme === 'system') applyTheme(); });
  window.addEventListener('resize', () => { applyPaneWidths(); });
}
function normalizeSelection() {
  if (!ownerExists(state.selection)) {
    const first = state.agents.find((a) => a.kind === 'byte') || state.agents.find((a) => a.kind === state.kindFilter) || state.agents[0];
    state.selection = first ? { type: 'agent', id: first.id } : { type: 'none', id: null };
  }
  if (state.selection.type === 'agent') {
    const a = agentById(state.selection.id);
    if (a && a.kind !== state.kindFilter) state.kindFilter = a.kind;
  }
  try { localStorage.setItem('treeai.kindFilter', state.kindFilter); } catch (_) { /* ignore */ }
  persistSelection();
}
/* --------------------------- első indítás -------------------------------- */
function onboardingDoneMark() {
  state.settings.onboardingDone = true;
  try { api.invoke('settings:update', { patch: { onboardingDone: true } }); } catch (_) { /* ignore */ }
}
function maybeShowOnboarding() {
  if (!state.settings || state.settings.onboardingDone) return;
  const feats = [
    { ico: 'bot', t: 'Bit és Byte', d: 'A <strong>Bit</strong> mindenes asszisztens, a <strong>Byte</strong> önálló munkatárs saját memóriával, böngészővel és fájlokkal. A bal felső kapcsolóval váltasz köztük.' },
    { ico: 'cloud', t: 'Időjárás, útvonal, árfolyam', d: 'Kérdezd: „Milyen az időjárás most a pontos helyzetem alapján?” – először engedélyt kér, utána szép kártyán mutatja. Az árfolyamhoz diagram és táblázat is jön.' },
    { ico: 'sparkles', t: 'Demó mód azonnal', d: 'API kulcs nélkül is kipróbálható minden: a válaszok demó motorral készülnek. Saját kulcsot a <strong>Beállítások → Modell</strong> fülön adhatsz meg később.' },
    { ico: 'terminal', t: 'Látszik, mit tesz', d: 'Minden lépés kártyát kap a chatben (böngészés élő képpel, fájlszerkesztés, parancs és kimenete), a <strong>Ctrl+Shift+Space</strong> pedig bárhonnan előhozza a Quick Chatet.' }
  ];
  const html = `
    <div class="modal-head onboard-head"><div><h2>Üdvözöl a TreeAI</h2><div class="modal-sub">Ez az első indítás – minden készen áll, kezdhetjük.</div></div><button class="icon-btn" data-close-modal title="Bezárás">${I('x', 18)}</button></div>
    <div class="modal-body">
      <div class="onboard-grid">${feats.map((f) => `<div class="onboard-card"><span class="onboard-ico">${I(f.ico, 18)}</span><div><b>${esc(f.t)}</b><p>${f.d}</p></div></div>`).join('')}</div>
      <div class="modal-note">Az adataid a gépeden maradnak (${esc(state.dataDir || 'TreeAI-Data')}). A fájlokhoz, parancsokhoz és a helyadathoz az app engedélyt kér, mielőtt hozzáférne.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="obSettings">${I('settings', 15)} API kulcs beállítása</button><button class="btn btn-primary" id="obStart">Kezdjük el ${I('arrowRight', 15)}</button></div>`;
  openModal(html, { medium: true, onClose: () => onboardingDoneMark() });
  const start = $('#obStart');
  if (start) { start.focus(); start.addEventListener('click', () => { onboardingDoneMark(); closeModal(true); }); }
  const set = $('#obSettings');
  if (set) set.addEventListener('click', () => { onboardingDoneMark(); closeModal(true); openSettings('model'); });
}
/* --------------- 0.4.9: linkkattintás – külső vagy beépített böngésző? ---------------- */
function linkOpenPref() { return String((state.bdata && state.bdata.settings && state.bdata.settings.linkOpen) || 'ask'); }
function openLinkExternal(url) { api.invoke('app:openExternal', url).catch(() => {}); }
function openLinkInternal(url) {
  if (typeof openPanel !== 'function') { openLinkExternal(url); return; }
  try { openPanel('browser', { url }); } catch (_) { openLinkExternal(url); }
}
function linkChooserModal(url) {
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) { /* ignore */ }
  openModal(`${modalHeader('Hova nyissuk a linket?', host)}
    <div class="modal-body">
      <div class="link-chooser-url">${esc(url)}</div>
      <button class="link-choice" data-link-choice="internal">${I('globe', 18)}<span><b>Beépített böngészőben</b><small>A TreeAI saját böngészőjében nyílik meg, a lapjai és előzményei között marad.</small></span></button>
      <button class="link-choice" data-link-choice="external">${I('external', 18)}<span><b>Külső böngészőben</b><small>A rendszer alapértelmezett böngészője nyílik meg (Chrome, Edge…).</small></span></button>
      <label class="link-remember"><input type="checkbox" id="linkRemember"> Ne kérdezze többet (a Beállításokban visszaállítható)</label>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button></div>`);
  const root = $('#modalRoot');
  root.querySelectorAll('[data-link-choice]').forEach((b) => b.addEventListener('click', async () => {
    const how = b.dataset.linkChoice;
    const rem = $('#linkRemember');
    if (rem && rem.checked) {
      try {
        await api.invoke('bdata:settings:set', { linkOpen: how });
        if (typeof biLoadSummary === 'function') await biLoadSummary();
      } catch (_) { /* ignore */ }
    }
    closeModal(true);
    if (how === 'internal') openLinkInternal(url); else openLinkExternal(url);
  }));
}
function handleLinkClick(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!a) return;
  const href = String(a.getAttribute('href') || '').trim();
  if (!href || href.startsWith('#') || /^(mailto|tel):/i.test(href)) return;
  if (a.hasAttribute('download')) return;
  if (/^treeai:\/\//i.test(href)) { e.preventDefault(); e.stopPropagation(); openLinkInternal(href); return; }
  if (!/^https?:\/\//i.test(href)) return;
  e.preventDefault(); e.stopPropagation();
  const pref = linkOpenPref();
  if (pref === 'internal') { openLinkInternal(href); return; }
  if (pref === 'external') { openLinkExternal(href); return; }
  linkChooserModal(href);
}

async function init() {
  bindStaticEvents();
  initSidebarShell();
  initPanelShell();
  initPaneResizers();
  let st;
  try { st = await api.invoke('app:getState'); }
  catch (err) {
    $('#chatScroll').innerHTML = `<div class="chat-inner"><div class="empty-state"><div class="empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni az adatokat</strong><span>${esc(err.message || String(err))}</span></div></div>`;
    return;
  }
  applyState(st);
  normalizeSelection();
  registerEvents();
  document.addEventListener('click', handleLinkClick, true);
  try { if (typeof biLoadSummary === 'function') await biLoadSummary(); } catch (_) { /* ignore */ }
  try { const bs = await api.invoke('browsersync:status'); if (bs && bs.status) state.browsersync = bs.status; } catch (_) { /* ignore */ }
  try { const ms = await api.invoke('moredatasync:status'); if (ms && ms.status) { state.moredatasync = ms.status; state.settings.sync = { ...(state.settings.sync || {}), moreData: ms.status }; } } catch (_) { /* ignore */ }
  renderSidebarLists(); renderTopbar(); renderChat(); renderComposer();
  await ensureConversationForSelection();
  maybeShowOnboarding();
  // 0.3.1: ha a Windows megosztási felületről indult az app (fájl útvonallal), nyissa meg a megosztás ablakot.
  try {
    const inc = await inv('share:incoming');
    if (inc && inc.ok && Array.isArray(inc.items) && inc.items.length && window.TreeShare) window.TreeShare.openShareModal({ incoming: inc.items });
  } catch (_) { /* ignore */ }
}
document.addEventListener('DOMContentLoaded', init);
