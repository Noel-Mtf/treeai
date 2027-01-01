'use strict';

/* TreeByte böngésző: fülek, perzisztens munkamenet ügynökönként, RPC-vezérlés */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const BROWSER_SHORTCUTS = [
  { label: 'Google', emoji: '🔍', url: 'https://www.google.com/' },
  { label: 'Wikipedia', emoji: '📚', url: 'https://hu.wikipedia.org/' },
  { label: 'YouTube', emoji: '▶️', url: 'https://www.youtube.com/' },
  { label: 'GitHub', emoji: '🐙', url: 'https://github.com/' },
  { label: 'Példa oldal', emoji: '🌐', url: 'https://example.com/' },
  { label: 'Gmail', emoji: '✉️', url: 'https://mail.google.com/' },
  { label: 'Térkép', emoji: '🗺️', url: 'https://www.google.com/maps' },
  { label: 'Hírek', emoji: '📰', url: 'https://telex.hu/' }
];

function browserView() { return ui.panelViews.browser || null; }
function activeBrowserTab() { return state.browser.tabs.find((t) => t.id === state.browser.activeTabId) || null; }
function browserHost(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } }
function makeTab(url = '', title = 'Új lap') {
  state.browser.tabSeq += 1;
  return { id: `tab_${Date.now()}_${state.browser.tabSeq}`, title, url };
}
function browserLocalState(agentId) {
  if (!state.browserStates[agentId]) state.browserStates[agentId] = { tabs: [], activeTabId: null, history: [] };
  if (!Array.isArray(state.browserStates[agentId].history)) state.browserStates[agentId].history = [];
  return state.browserStates[agentId];
}

function buildBrowserShell(container) {
  container.innerHTML = `<div class="browser-shell">
    <div class="browser-chrome">
      <div class="browser-tabs" id="browserTabs"></div>
      <div class="browser-nav">
        <button class="nav-btn" id="browserBack" title="Vissza">${I('arrowLeft', 16)}</button>
        <button class="nav-btn" id="browserForward" title="Előre">${I('arrowRight', 16)}</button>
        <button class="nav-btn" id="browserReload" title="Újratöltés">${I('refresh', 15)}</button>
        <button class="nav-btn" id="browserHome" title="Kezdőlap">${I('home', 15)}</button>
        <div class="browser-url">${I('lock', 12)}<input id="browserAddress" type="text" list="browserHistoryList" placeholder="Keress, vagy írj be egy címet…" autocomplete="off" spellcheck="false" aria-label="Címsor"></div>
        <button class="nav-btn" id="browserOpenExternal" title="Megnyitás külső böngészőben">${I('external', 15)}</button>
        <button class="nav-btn bmenu-btn" id="browserMenuBtn" title="Böngésző menü (⋮)" aria-haspopup="menu" aria-expanded="false"><span class="bmenu-dots" aria-hidden="true">⋮</span></button>
      </div>
      <div class="browser-menu hidden" id="browserMenu" role="menu">
        <div class="bmenu-sec">Böngésző</div>
        <button class="bmenu-item" role="menuitem" data-bmenu="history">${I('clock', 14)} Előzmények <span class="bmenu-key">treeai://history</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="password">${I('key', 14)} Jelszavak <span class="bmenu-key">treeai://password</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="account">${I('users', 14)} Fiók <span class="bmenu-key">treeai://account</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="settings">${I('settings', 14)} Beállítások <span class="bmenu-key">treeai://settings</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="downloads">${I('download', 14)} Letöltések <span class="bmenu-key">treeai://downloads</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="bookmarks">${I('star', 14)} Könyvjelzők <span class="bmenu-key">treeai://bookmarks</span></button>
        <div class="bmenu-sep"></div>
        <button class="bmenu-item" role="menuitem" data-bmenu="newtab">${I('plus', 14)} Új lap</button>
        <button class="bmenu-item" role="menuitem" data-bmenu="bookmark">${I('star', 14)} <span id="bmenuBookmarkLabel">Könyvjelző hozzáadása</span></button>
        <button class="bmenu-item" role="menuitem" data-bmenu="savehistory">${I('clock', 14)} Oldal mentése az előzményekbe</button>
        <button class="bmenu-item" role="menuitem" data-bmenu="external">${I('external', 14)} Megnyitás külső böngészőben</button>
        <div class="bmenu-sep"></div>
        <div class="bmenu-zoom"><span>Nagyítás</span>
          <button class="bmenu-zoom-btn" data-bmenu="zoom-out" title="Kisebb">−</button>
          <button class="bmenu-zoom-val" data-bmenu="zoom-reset" title="Alapértelmezett (100%)"><span id="bmenuZoomVal">100%</span></button>
          <button class="bmenu-zoom-btn" data-bmenu="zoom-in" title="Nagyobb">+</button>
        </div>
      </div>
      <datalist id="browserHistoryList"></datalist>
      <div class="browser-progress" id="browserProgress"></div>
    </div>
    <div class="browser-view" id="browserView">
      <div id="browserViews"></div>
      <div class="browser-internal hidden" id="browserInternal"></div>
      <div class="browser-start" id="browserStart">
        <div class="bs-mark">${I('globe', 26)}</div>
        <h3 id="bsTitle">Böngésző</h3>
        <p id="bsDesc">Külön bejelentkezések, sütik és előzmények – csak ennek az ügynöknek. Az ügynök úgy használja, mint a saját Chrome-ját, te pedig bármikor átveheted.</p>
        <div class="bs-search"><input id="bsQuery" type="text" placeholder="Keresés a weben, vagy webcím…" autocomplete="off" spellcheck="false"><button class="btn btn-primary btn-sm" id="bsGo">${I('search', 14)} Keresés</button></div>
        <div class="bs-shortcuts">${BROWSER_SHORTCUTS.map((s) => `<button class="bs-shortcut" data-bs-url="${esc(s.url)}"><span class="bs-ico">${s.emoji}</span>${esc(s.label)}</button>`).join('')}</div>
      </div>
    </div>
    <div class="browser-status" id="browserStatus"></div>
  </div>`;

  $('#browserTabs', container).addEventListener('click', (e) => {
    const close = e.target.closest('[data-btab-close]');
    if (close) { e.stopPropagation(); closeTab(close.dataset.btabClose); return; }
    const tab = e.target.closest('[data-btab]');
    if (tab) { selectTab(tab.dataset.btab); return; }
    if (e.target.closest('#btabAdd')) newTab('', true);
  });
  $('#browserBack', container).addEventListener('click', () => { const wv = state.browser.webviews.get(state.browser.activeTabId); try { if (wv && wv.canGoBack()) wv.goBack(); } catch (_) { /* ignore */ } });
  $('#browserForward', container).addEventListener('click', () => { const wv = state.browser.webviews.get(state.browser.activeTabId); try { if (wv && wv.canGoForward()) wv.goForward(); } catch (_) { /* ignore */ } });
  $('#browserReload', container).addEventListener('click', () => { const tab = activeBrowserTab(); if (!tab || !tab.url) return; if (biIsInternal(tab.url)) { if (typeof biForceRefresh === 'function') biForceRefresh(); return; } const wv = ensureWebview(tab.id); try { wv.reload(); } catch (_) { /* ignore */ } });
  $('#browserHome', container).addEventListener('click', () => { const tab = activeBrowserTab(); if (tab) navigateTab(state.browser.agentId, tab.id, browserHomepage()); });
  $('#browserOpenExternal', container).addEventListener('click', openExternalActive);
  /* 0.4.9: függőleges ⋮ menü (előzmények, jelszavak, fiók, beállítások, letöltések, könyvjelzők, új lap, nagyítás). */
  const menuBtn = $('#browserMenuBtn', container);
  const menuEl = $('#browserMenu', container);
  const closeMenu = () => { if (menuEl) menuEl.classList.add('hidden'); if (menuBtn) { menuBtn.classList.remove('active'); menuBtn.setAttribute('aria-expanded', 'false'); } };
  const openMenu = () => { if (!menuEl) return; updateBrowserMenu(); menuEl.classList.remove('hidden'); if (menuBtn) { menuBtn.classList.add('active'); menuBtn.setAttribute('aria-expanded', 'true'); } };
  if (menuBtn) menuBtn.addEventListener('click', (e) => { e.stopPropagation(); if (menuEl && !menuEl.classList.contains('hidden')) closeMenu(); else openMenu(); });
  document.addEventListener('click', (e) => { if (!menuEl || menuEl.classList.contains('hidden')) return; if (!e.target.closest('#browserMenu') && !e.target.closest('#browserMenuBtn')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  if (menuEl) menuEl.addEventListener('click', (e) => {
    const it = e.target.closest('[data-bmenu]'); if (!it) return;
    e.preventDefault(); e.stopPropagation();
    const act = it.dataset.bmenu;
    if (act === 'zoom-in' || act === 'zoom-out' || act === 'zoom-reset') { browserZoom(act === 'zoom-in' ? 10 : act === 'zoom-out' ? -10 : 0); return; }
    closeMenu();
    if (act === 'newtab') { newTab('', true); return; }
    if (act === 'history' || act === 'password' || act === 'account' || act === 'settings' || act === 'downloads' || act === 'bookmarks') { openInternalPage(act); return; }
    if (act === 'external') { openExternalActive(); return; }
    if (act === 'bookmark') { toggleBookmarkActive(); return; }
    if (act === 'savehistory') { saveActivePageToHistory(); return; }
  });
  const addr = $('#browserAddress', container);
  addr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const tab = activeBrowserTab(); if (!tab) return;
      const norm = normalizeUrlInput(addr.value);
      if (norm === null) { toast('Ezt a címet nem tudom megnyitni. Használj http(s) címet vagy keresőszavakat.', 'error'); return; }
      navigateTab(state.browser.agentId, tab.id, norm);
      addr.blur();
    } else if (e.key === 'Escape') { const tab = activeBrowserTab(); addr.value = tab?.url || ''; addr.blur(); }
  });
  addr.addEventListener('focus', () => { try { addr.select(); } catch (_) { /* ignore */ } });
  const start = $('#browserStart', container);
  const go = () => {
    const q = $('#bsQuery', container); if (!q) return;
    const val = q.value.trim(); if (!val) { q.focus(); return; }
    const norm = normalizeUrlInput(val); if (norm === null) { toast('Ezt a címet nem tudom megnyitni.', 'error'); return; }
    q.value = ''; navigateTab(state.browser.agentId, state.browser.activeTabId, norm);
  };
  $('#bsGo', container).addEventListener('click', go);
  $('#bsQuery', container).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } });
  start.addEventListener('click', (e) => {
    const s = e.target.closest('[data-bs-url]'); if (s) navigateTab(state.browser.agentId, state.browser.activeTabId, s.dataset.bsUrl);
  });
  $('#browserStatus', container).addEventListener('click', (e) => { if (e.target.closest('#browserShareBtn')) shareCurrentPage(); });
  try { if (typeof biBind === 'function') biBind($('#browserInternal', container)); } catch (_) { /* ignore */ }
}

function updateBrowserStart() {
  const v = browserView(); if (!v) return;
  const a = agentById(state.browser.agentId);
  const t = $('#bsTitle', v); const d = $('#bsDesc', v);
  if (t) t.textContent = a ? `${a.name} böngészője` : 'Böngésző';
  if (d) d.textContent = a
    ? `${a.name} saját Chrome-munkamenete: külön bejelentkezések, sütik és előzmények. Az ügynök így dolgozhat, te pedig bármikor átveheted.`
    : 'Válassz TreeByte ügynököt, és nyisd meg a böngészőjét.';
}

function ensureBrowserForAgent(agentId) {
  const agent = agentById(agentId);
  if (!agent || agent.kind !== 'byte') return;
  if (state.browser.agentId === agentId && state.browser.tabs.length) { updateBrowserStart(); renderBrowserChrome(); return; }
  if (state.browser.agentId && state.browser.agentId !== agentId) saveBrowserStateNow(state.browser.agentId);
  destroyAllWebviews();
  const saved = state.browserStates[agentId] || {};
  let tabs = (Array.isArray(saved.tabs) ? saved.tabs : [])
    .filter((t) => t && t.id)
    .map((t) => ({ id: String(t.id), title: String(t.title || 'Új lap'), url: String(t.url || '') }));
  if (!tabs.length) tabs = [makeTab('', 'Új lap')];
  let active = tabs.some((t) => t.id === saved.activeTabId) ? saved.activeTabId : tabs[tabs.length - 1].id;
  state.browser.agentId = agentId;
  state.browser.tabs = tabs;
  state.browser.activeTabId = active;
  state.browser.webviews = new Map();
  state.browser.using = null;
  updateBrowserStart();
  renderBrowserChrome();
  const tab = activeBrowserTab();
  if (tab && tab.url) ensureWebview(tab.id);
}

function renderBrowserChrome() {
  const v = browserView(); if (!v) return;
  const agent = agentById(state.browser.agentId);
  if (!agent) return;
  const tabsEl = $('#browserTabs', v);
  if (tabsEl) {
    tabsEl.innerHTML = state.browser.tabs.map((t) => `<div class="btab ${t.id === state.browser.activeTabId ? 'active' : ''}" data-btab="${esc(t.id)}" title="${esc(t.title || t.url || 'Új lap')}">
        <span class="btab-fav">${t.url ? I('globe', 12) : I('plus', 12)}</span>
        <span class="btab-title">${esc(t.title || browserHost(t.url) || 'Új lap')}</span>
        <button class="btab-close" data-btab-close="${esc(t.id)}" title="Lap bezárása">${I('x', 11)}</button>
      </div>`).join('') + `<button class="btab-add" id="btabAdd" title="Új lap">${I('plus', 15)}</button>`;
  }
  const tab = activeBrowserTab();
  const addr = $('#browserAddress', v);
  if (addr && document.activeElement !== addr) addr.value = tab?.url || '';
  const hist = browserLocalState(state.browser.agentId).history || [];
  const dl = $('#browserHistoryList', v);
  if (dl) dl.innerHTML = hist.slice(0, 60).map((h) => `<option value="${esc(h.url)}">${esc(h.title || h.url)}</option>`).join('');
  const start = $('#browserStart', v);
  /* 0.4.9: a treeai:// oldalak (előzmények, jelszavak, fiók, beállítások, letöltések, könyvjelzők)
   * saját felületként jelennek meg a böngésző fülén belül, webview nélkül. */
  const internal = !!(tab && tab.url && typeof biIsInternal === 'function' && biIsInternal(tab.url));
  const intEl = $('#browserInternal', v);
  if (intEl) intEl.classList.toggle('hidden', !internal);
  /* 0.4.9: ha közben weboldalt néztünk, a visszatéréskor (pl. a ⋮ menüből) friss adat jöjjön,
   * ne a korábban kirajzolt, elavult lista maradjon. */
  if (intEl && !internal && intEl.dataset.key) intEl.dataset.key = '';
  if (internal && intEl && typeof biMaybeRender === 'function') biMaybeRender(tab, intEl);
  if (start) start.classList.toggle('hidden', internal || !!(tab && tab.url));
  for (const [tabId, wv] of state.browser.webviews.entries()) wv.classList.toggle('active', tabId === state.browser.activeTabId && !internal);
  const zv0 = $('#bmenuZoomVal', v); if (zv0) zv0.textContent = `${Math.round(Number((typeof biSettings === 'function' ? biSettings().zoom : 100)) || 100)}%`;
  const wv = tab ? state.browser.webviews.get(tab.id) : null;
  const back = $('#browserBack', v); const fwd = $('#browserForward', v); const rel = $('#browserReload', v); const ext = $('#browserOpenExternal', v);
  let canBack = false; let canFwd = false;
  try { canBack = !!(wv && wv.canGoBack()); canFwd = !!(wv && wv.canGoForward()); } catch (_) { /* ignore */ }
  if (back) back.disabled = !canBack;
  if (fwd) fwd.disabled = !canFwd;
  if (rel) rel.disabled = !(tab && tab.url);
  if (ext) ext.disabled = !(tab && tab.url);
  const prog = $('#browserProgress', v);
  if (prog) {
    let loading = false; try { loading = !!(wv && wv.isLoading()); } catch (_) { /* ignore */ }
    prog.classList.toggle('loading', loading);
  }
  renderBrowserStatus();
  updateBrowserStart();
}

function renderBrowserStatus() {
  const v = browserView(); if (!v) return;
  const el = $('#browserStatus', v); if (!el) return;
  const tab = activeBrowserTab();
  const host = tab?.url ? browserHost(tab.url) : '';
  const using = state.browser.using && state.browser.using.agentId === state.browser.agentId ? state.browser.using : null;
  el.innerHTML = `<span>${tab?.url ? esc(host || tab.url.slice(0, 48)) : 'Kezdőlap'}</span>
    <span class="row" style="gap:5px">
      ${using ? `<span class="agent-using">${I('sparkles', 12)} Az ügynök dolgozik: ${esc(using.label || using.action)}</span>` : `<span>${I('shield', 11)} Saját munkamenet</span>`}
      ${tab?.url ? `<button class="icon-btn sm" id="browserShareBtn" title="Oldal megosztása a közös táblán">${I('link', 13)}</button>` : ''}
    </span>`;
}

function normalizeUrlInput(input) {
  let s = String(input == null ? '' : input).trim();
  if (!s) return '';
  if (/^about:blank$/i.test(s)) return '';
  if (/^treeai:\/\//i.test(s) && typeof biNormalizeUrl === 'function') return biNormalizeUrl(s);
  if (/^https?:\/\//i.test(s)) { try { return new URL(s).toString(); } catch (_) { return null; } }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[\w.-]+:\d+/.test(s)) return null;
  if (/^[\w-]+(\.[\w-]+)+(\:\d+)?([/?#].*)?$/i.test(s) && !/\s/.test(s)) return `https://${s}`;
  const eng = (typeof biSettings === 'function' && biSettings().searchEngine) || 'google';
  const bases = { google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=', duckduckgo: 'https://duckduckgo.com/?q=', brave: 'https://search.brave.com/search?q=', ecosia: 'https://www.ecosia.org/search?q=', startpage: 'https://www.startpage.com/sp/search?query=' };
  return (bases[eng] || bases.google) + encodeURIComponent(s);
}

function destroyWebview(tabId) {
  const wv = state.browser.webviews.get(tabId);
  if (wv) { try { wv.remove(); } catch (_) { /* ignore */ } }
  state.browser.webviews.delete(tabId);
}
function destroyAllWebviews() {
  for (const id of Array.from(state.browser.webviews.keys())) destroyWebview(id);
  state.browser.webviews = new Map();
}
function setBrowserUsing(agentId, action) {
  state.browser.using = action ? { agentId, action, label: browserActionLabel(action) } : null;
  renderBrowserStatus();
}
function browserActionLabel(action) {
  const map = { navigate: 'oldal megnyitása', read: 'oldal olvasása', click: 'kattintás', type: 'beírás', scroll: 'görgetés', screenshot: 'képernyőkép', back: 'vissza', forward: 'előre', reload: 'újratöltés', new_tab: 'új lap', close_tab: 'lap bezárása', tabs: 'lapok listázása' };
  return map[action] || action;
}

function loadInWebview(wv, url) {
  if (!wv) return;
  if (!wv._ready) { wv._pendingUrl = url; try { wv.src = url; } catch (_) { /* ignore */ } return; }
  try { wv.loadURL(url); } catch (_) { wv._pendingUrl = url; try { wv.src = url; } catch (_e) { /* ignore */ } }
}
function waitForDomReady(wv, timeout = 20000) {
  if (!wv) return Promise.reject(new Error('Nincs böngészőlap.'));
  if (wv._ready) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let done = false;
    const onReady = () => { if (done) return; done = true; cleanup(); resolve(); };
    const timer = setTimeout(() => { if (done) return; done = true; cleanup(); reject(new Error('A böngészőlap nem állt készen időben.')); }, timeout);
    const cleanup = () => { clearTimeout(timer); wv.removeEventListener('dom-ready', onReady); };
    wv.addEventListener('dom-ready', onReady);
  });
}
function waitForLoad(wv, timeout = 30000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok, error) => {
      if (done) return; done = true;
      clearTimeout(timer);
      wv.removeEventListener('did-finish-load', onFinish);
      wv.removeEventListener('did-fail-load', onFail);
      resolve({ ok, error: error || null });
    };
    const onFinish = () => finish(true);
    const onFail = (e) => {
      if (e && e.isMainFrame === false) return;
      if (e && e.errorCode === -3) return;
      finish(false, (e && (e.errorDescription || e.errorCode)) || 'Betöltési hiba');
    };
    const timer = setTimeout(() => finish(true), timeout);
    wv.addEventListener('did-finish-load', onFinish);
    wv.addEventListener('did-fail-load', onFail);
  });
}

function ensureWebview(tabId) {
  const existing = state.browser.webviews.get(tabId);
  if (existing) return existing;
  const tab = state.browser.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  if (tab.url && typeof biIsInternal === 'function' && biIsInternal(tab.url)) return null;
  const agentId = state.browser.agentId;
  const views = $('#browserViews', browserView()); if (!views) return null;
  const wv = document.createElement('webview');
  const bset = typeof biSettings === 'function' ? biSettings() : {};
  wv.setAttribute('partition', `persist:treebyte-${agentId}`);
  wv.setAttribute('useragent', BROWSER_UA);
  if (bset.popups !== false) wv.setAttribute('allowpopups', '');
  if (bset.javascript === false) wv.setAttribute('webpreferences', 'javascript=no');
  wv.setAttribute('src', tab.url || 'about:blank');
  wv.dataset.tabId = tabId;
  wv._ready = false; wv._pendingUrl = null;
  wv.classList.toggle('active', tabId === state.browser.activeTabId);
  state.browser.webviews.set(tabId, wv);
  views.appendChild(wv);

  wv.addEventListener('dom-ready', () => {
    wv._ready = true;
    try { const z = Number((typeof biSettings === 'function' ? biSettings().zoom : 100)) || 100; wv.setZoomFactor(Math.max(0.25, Math.min(3, z / 100))); } catch (_) { /* ignore */ }
    if (wv._pendingUrl) { const u = wv._pendingUrl; wv._pendingUrl = null; try { wv.loadURL(u); } catch (_) { /* ignore */ } }
  });
  wv.addEventListener('did-start-loading', () => {
    if (tabId === state.browser.activeTabId) { const p = $('#browserProgress', browserView()); if (p) p.classList.add('loading'); }
  });
  wv.addEventListener('did-stop-loading', () => {
    if (state.browser.agentId !== agentId) return;
    try {
      const url = wv.getURL();
      if (url && url !== 'about:blank') { tab.url = url; }
      const title = wv.getTitle();
      if (title) tab.title = title;
    } catch (_) { /* ignore */ }
    if (tabId === state.browser.activeTabId) {
      const p = $('#browserProgress', browserView()); if (p) p.classList.remove('loading');
      if (document.activeElement !== $('#browserAddress', browserView() || document)) { const a = $('#browserAddress', browserView()); if (a) a.value = tab.url || ''; }
    }
    renderBrowserChrome(); scheduleBrowserSave();
  });
  wv.addEventListener('did-navigate', (e) => {
    if (state.browser.agentId !== agentId) return;
    const raw = e.url || ''; tab.url = raw === 'about:blank' ? '' : raw;
    try { const t = wv.getTitle(); if (t) tab.title = t; } catch (_) { /* ignore */ }
    if (tab.url) addHistoryLocal(agentId, { url: tab.url, title: tab.title || tab.url });
    renderBrowserChrome(); scheduleBrowserSave();
  });
  wv.addEventListener('did-navigate-in-page', (e) => {
    if (state.browser.agentId !== agentId || !e.isMainFrame) return;
    const raw = e.url || ''; if (!raw || raw === 'about:blank') return;
    tab.url = raw; renderBrowserChrome(); scheduleBrowserSave();
  });
  wv.addEventListener('page-title-updated', (e) => {
    if (state.browser.agentId !== agentId) return;
    if (e.title) { tab.title = e.title; renderBrowserChrome(); scheduleBrowserSave(); }
  });
  wv.addEventListener('did-fail-load', (e) => {
    if (state.browser.agentId !== agentId) return;
    if (e.isMainFrame === false || e.errorCode === -3) return;
    const p = $('#browserProgress', browserView()); if (p) p.classList.remove('loading');
  });
  return wv;
}

function addHistoryLocal(agentId, entry) {
  if (!entry || !entry.url || /^(about|treeai):/i.test(entry.url)) return;
  const local = browserLocalState(agentId);
  const last = local.history[0];
  const title = String(entry.title || entry.url).slice(0, 200);
  if (!last || last.url !== entry.url) {
    local.history.unshift({ url: entry.url, title, at: new Date().toISOString() });
    local.history = local.history.slice(0, 200);
    api.invoke('browser:historyAdd', { agentId, entry: { url: entry.url, title: entry.title || entry.url } }).catch(() => {});
    /* 0.4.9: a közös (minden ügynök és treeai://history által látott) előzményekbe is. */
    if (/^https?:\/\//i.test(entry.url)) api.invoke('bdata:history:add', { url: entry.url, title: entry.title || entry.url }).catch(() => {});
  } else if (title && title !== last.title && !/^https?:\/\//i.test(title)) {
    /* Az oldal betöltése után megjön az igazi cím: a közös előzményben is frissítjük (ne a hosztnév maradjon). */
    last.title = title;
    if (/^https?:\/\//i.test(entry.url)) api.invoke('bdata:history:add', { url: entry.url, title }).catch(() => {});
  }
  const dl = $('#browserHistoryList', browserView() || document);
  if (dl && state.browser.agentId === agentId) dl.innerHTML = local.history.slice(0, 60).map((h) => `<option value="${esc(h.url)}">${esc(h.title || h.url)}</option>`).join('');
}
function scheduleBrowserSave() {
  if (!state.browser.agentId) return;
  clearTimeout(state.browserSaveTimer);
  state.browserSaveTimer = setTimeout(() => saveBrowserStateNow(state.browser.agentId), 400);
}
function saveBrowserStateNow(agentId) {
  if (!agentId || agentId !== state.browser.agentId) return;
  const local = browserLocalState(agentId);
  local.tabs = state.browser.tabs.map((t) => ({ id: t.id, title: t.title || 'Új lap', url: t.url || '' }));
  local.activeTabId = state.browser.activeTabId;
  api.invoke('browser:saveState', { agentId, state: { tabs: local.tabs, activeTabId: local.activeTabId, history: local.history } }).catch(() => {});
}

function selectTab(tabId, opts = {}) {
  if (!state.browser.tabs.some((t) => t.id === tabId)) return;
  if (state.browser.activeTabId === tabId) { const wv = state.browser.webviews.get(tabId) || (activeBrowserTab()?.url ? ensureWebview(tabId) : null); renderBrowserChrome(); if (opts.focusAddress) { const a = $('#browserAddress', browserView() || document); if (a) { a.focus(); a.select(); } } return; }
  state.browser.activeTabId = tabId;
  const tab = activeBrowserTab();
  if (tab && tab.url) ensureWebview(tabId);
  renderBrowserChrome(); scheduleBrowserSave();
  if (opts.focusAddress) { const a = $('#browserAddress', browserView() || document); if (a) { a.focus(); a.select(); } }
}
function newTab(url = '', focusAddress = false) {
  const internalUrl = !!(url && typeof biIsInternal === 'function' && biIsInternal(url));
  const tab = makeTab(url, url ? (internalUrl ? internalPageTitle(url) : (browserHost(url) || 'Betöltés…')) : 'Új lap');
  state.browser.tabs.push(tab); state.browser.activeTabId = tab.id;
  if (url) { const wv = ensureWebview(tab.id); } else { ensureWebview(tab.id); }
  renderBrowserChrome(); scheduleBrowserSave();
  if (focusAddress) { const a = $('#browserAddress', browserView() || document); if (a) { a.focus(); a.select(); } }
  return tab;
}
function closeTab(tabId) {
  const idx = state.browser.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) return;
  const wasActive = state.browser.activeTabId === tabId;
  state.browser.tabs.splice(idx, 1);
  destroyWebview(tabId);
  if (!state.browser.tabs.length) {
    const tab = makeTab('', 'Új lap'); state.browser.tabs.push(tab); state.browser.activeTabId = tab.id; ensureWebview(tab.id);
  } else if (wasActive) {
    const next = state.browser.tabs[Math.min(idx, state.browser.tabs.length - 1)];
    state.browser.activeTabId = next.id; if (next.url) ensureWebview(next.id);
  }
  renderBrowserChrome(); scheduleBrowserSave();
}

function navigateTab(agentId, tabId, input) {
  const norm = normalizeUrlInput(input);
  if (norm === null) { toast('Érvénytelen cím.', 'error'); return false; }
  if (agentId !== state.browser.agentId) ensureBrowserForAgent(agentId);
  let tab = state.browser.tabs.find((t) => t.id === tabId);
  if (!tab) { tab = newTab(norm); return true; }
  if (state.browser.activeTabId !== tab.id) { state.browser.activeTabId = tab.id; }
  /* 0.4.9: a treeai:// oldalak a TreeAI saját felületei – nem weboldalak, ezért a webview-t
   * NEM irányítjuk treeai:// címre (az ERR_FAILED lenne); a felület a #browserInternal rétegben jelenik meg. */
  if (norm && typeof biIsInternal === 'function' && biIsInternal(norm)) {
    tab.url = norm; tab.title = internalPageTitle(norm);
    const oldWv = state.browser.webviews.get(tab.id);
    if (oldWv) { try { oldWv.classList.remove('active'); } catch (_) { /* ignore */ } }
    renderBrowserChrome(); scheduleBrowserSave();
    return true;
  }
  tab.url = norm; tab.title = norm ? (browserHost(norm) || 'Betöltés…') : 'Új lap';
  const wv = ensureWebview(tab.id);
  if (!norm) { loadInWebview(wv, 'about:blank'); }
  else { loadInWebview(wv, norm); addHistoryLocal(agentId, { url: norm, title: tab.title }); }
  renderBrowserChrome(); scheduleBrowserSave();
  return true;
}
/* 0.4.9: a treeai:// oldal címe a fül címéhez (pl. „Előzmények”). */
function internalPageTitle(url) {
  try {
    const id = typeof biPageOf === 'function' ? biPageOf(url) : '';
    const p = (typeof BI_PAGES !== 'undefined' && Array.isArray(BI_PAGES)) ? BI_PAGES.find((x) => x.id === id) : null;
    return p ? p.title : 'TreeAI';
  } catch (_) { return 'TreeAI'; }
}

/* ------------------- 0.4.9: treeai:// oldalak, menü, nagyítás ------------------- */
function browserHomepage() {
  const s = typeof biSettings === 'function' ? biSettings() : {};
  return String(s.homepage || '').trim();
}
function openInternalPage(page) {
  const tab = activeBrowserTab();
  if (!tab) { newTab(`treeai://${page}`, false); return; }
  navigateTab(state.browser.agentId, tab.id, `treeai://${page}`);
}
function updateBrowserMenu() {
  const v = browserView(); if (!v) return;
  const tab = activeBrowserTab();
  const lbl = $('#bmenuBookmarkLabel', v);
  const bms = (state.bdata && Array.isArray(state.bdata.bookmarks)) ? state.bdata.bookmarks : [];
  const bm = !!(tab && tab.url && /^https?:\/\//i.test(tab.url) && bms.some((b) => b.url === tab.url));
  if (lbl) lbl.textContent = bm ? 'Könyvjelző törlése' : 'Könyvjelző hozzáadása';
  const zv = $('#bmenuZoomVal', v); if (zv) zv.textContent = `${Math.round(Number((typeof biSettings === 'function' ? biSettings().zoom : 100)) || 100)}%`;
}
async function toggleBookmarkActive() {
  const tab = activeBrowserTab();
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) { toast('Ez az oldal nem menthető könyvjelzőként.', 'error'); return; }
  const bms = (state.bdata && Array.isArray(state.bdata.bookmarks)) ? state.bdata.bookmarks : [];
  const ex = bms.find((b) => b.url === tab.url);
  if (ex) { await api.invoke('bdata:bookmarks:remove', ex.id); toast('Könyvjelző törölve.'); }
  else { await api.invoke('bdata:bookmarks:add', { url: tab.url, title: tab.title || tab.url }); toast('Könyvjelző elmentve.'); }
  try { if (typeof biLoadSummary === 'function') await biLoadSummary(); } catch (_) { /* ignore */ }
  renderBrowserChrome();
}
async function saveActivePageToHistory() {
  const tab = activeBrowserTab();
  if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) { toast('Ez az oldal nem menthető az előzményekbe.', 'error'); return; }
  const res = await api.invoke('bdata:history:add', { url: tab.url, title: tab.title || tab.url, manual: true });
  if (res && res.ok) toast('Oldal elmentve az előzményekbe.'); else toast('Nem sikerült elmenteni.', 'error');
}
function browserZoom(delta) {
  const cur = Number((typeof biSettings === 'function' ? biSettings().zoom : 100)) || 100;
  const next = delta === 0 ? 100 : Math.max(25, Math.min(300, cur + delta));
  api.invoke('bdata:settings:set', { zoom: next }).then((res) => {
    if (res && res.ok) { if (state.bdata) state.bdata.settings = { ...(state.bdata.settings || {}), ...(res.settings || {}) }; applyBrowserSettings(); }
  }).catch(() => {});
}
function applyBrowserSettings() {
  const z = Math.max(0.25, Math.min(3, (Number((typeof biSettings === 'function' ? biSettings().zoom : 100)) || 100) / 100));
  for (const [, wv] of state.browser.webviews.entries()) { try { wv.setZoomFactor(z); } catch (_) { /* ignore */ } }
  const v = browserView(); if (v) { const zv = $('#bmenuZoomVal', v); if (zv) zv.textContent = `${Math.round(z * 100)}%`; }
}

function openExternalActive() {
  const tab = activeBrowserTab();
  if (!tab || !tab.url) return;
  api.invoke('app:openExternal', tab.url).then((r) => { if (r && r.ok === false) toast(r.error || 'Nem sikerült megnyitni.', 'error'); });
}
async function shareCurrentPage() {
  const tab = activeBrowserTab(); if (!tab || !tab.url) return;
  const res = await inv('page:add', { title: tab.title || browserHost(tab.url) || tab.url, url: tab.url, note: '', agentId: state.browser.agentId });
  if (res.ok) toast('Oldal megosztva a közös táblán (Feladatok panel).'); else toast(res.error || 'Nem sikerült megosztani.', 'error');
}

function activateBrowserForPanel(opts = {}) {
  const agentId = opts.agentId || state.browser.agentId || state.agents.find((a) => a.kind === 'byte')?.id;
  if (!agentId) return;
  ensureBrowserForAgent(agentId);
  if (opts.tabId && state.browser.tabs.some((t) => t.id === opts.tabId)) selectTab(opts.tabId);
  if (opts.url) navigateTab(agentId, state.browser.activeTabId, opts.url);
}

function handleWebviewNewWindow({ url, wcId } = {}) {
  if (!url) return;
  let agentId = null;
  for (const [tabId, wv] of state.browser.webviews.entries()) {
    try { if (wcId && wv.getWebContentsId() === wcId) { agentId = state.browser.agentId; break; } } catch (_) { /* ignore */ }
  }
  if (!agentId) return;
  openPanel('browser', { agentId });
  newTab(url, false);
}

/* ------------------------------ RPC rész --------------------------------- */
async function browserRpcGetTarget({ agentId } = {}) {
  const agent = agentById(agentId);
  if (!agent || agent.kind !== 'byte') throw new Error('Az ügynöknek nincs böngészője.');
  openPanel('browser', { agentId });
  ensureBrowserForAgent(agentId);
  const tab = activeBrowserTab();
  if (!tab || !tab.url) return { wcId: null, url: '', title: '' };
  const wv = ensureWebview(tab.id);
  await waitForDomReady(wv);
  let wcId = null;
  try { wcId = wv.getWebContentsId(); } catch (_) { wcId = null; }
  return { wcId, url: tab.url, title: tab.title || '', tabId: tab.id };
}

function rpcTab(agentId, tabId) {
  if (agentId !== state.browser.agentId) ensureBrowserForAgent(agentId);
  let tab = tabId ? state.browser.tabs.find((t) => t.id === tabId) : activeBrowserTab();
  if (tabId && !tab) throw new Error('A megadott böngészőlap nem található.');
  if (!tab) { tab = newTab('', false); }
  if (state.browser.activeTabId !== tab.id) { state.browser.activeTabId = tab.id; renderBrowserChrome(); }
  return tab;
}
async function rpcNavigateAndWait(agentId, tabId, urlInput) {
  const norm = normalizeUrlInput(urlInput);
  if (norm === null || !norm) throw new Error('Érvénytelen cím.');
  if (typeof biIsInternal === 'function' && biIsInternal(norm)) {
    if (agentId !== state.browser.agentId) ensureBrowserForAgent(agentId);
    navigateTab(agentId, tabId, norm); renderBrowserChrome();
    return { res: { ok: true }, tab: activeBrowserTab(), wv: null, internal: true };
  }
  if (agentId !== state.browser.agentId) ensureBrowserForAgent(agentId);
  let tab = tabId ? state.browser.tabs.find((t) => t.id === tabId) : activeBrowserTab();
  if (tabId && !tab) throw new Error('A megadott böngészőlap nem található.');
  if (!tab) tab = newTab('', false);
  if (state.browser.activeTabId !== tab.id) { state.browser.activeTabId = tab.id; renderBrowserChrome(); }
  tab.url = norm; tab.title = browserHost(norm) || 'Betöltés…';
  const wv = ensureWebview(tab.id);
  await waitForDomReady(wv);
  const p = waitForLoad(wv, 32000);
  loadInWebview(wv, norm);
  addHistoryLocal(agentId, { url: norm, title: tab.title });
  renderBrowserChrome();
  const res = await p;
  try {
    const cur = wv.getURL(); if (cur && cur !== 'about:blank') tab.url = cur;
    const title = wv.getTitle(); if (title) tab.title = title;
  } catch (_) { /* ignore */ }
  renderBrowserChrome(); scheduleBrowserSave();
  return { res, tab, wv };
}
async function execInTab(wv, script) {
  await waitForDomReady(wv);
  try { return await wv.executeJavaScript(script, true); }
  catch (err) { throw new Error(err.message || 'A parancsfuttatás az oldalon nem sikerült.'); }
}
async function browserRpcAction(params = {}) {
  const { agentId, action } = params;
  const agent = agentById(agentId);
  if (!agent || agent.kind !== 'byte') throw new Error('Ehhez az ügynökhöz nem tartozik böngésző.');
  openPanel('browser', { agentId });
  ensureBrowserForAgent(agentId);
  setBrowserUsing(agentId, action);
  try {
    if (action === 'tabs') {
      return { tabs: state.browser.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.id === state.browser.activeTabId })), activeTabId: state.browser.activeTabId };
    }
    if (action === 'new_tab') {
      const tab = newTab('', false);
      if (params.url) {
        const r = await rpcNavigateAndWait(agentId, tab.id, params.url);
        return { ok: true, tabId: tab.id, url: tab.url, title: tab.title, warning: r.res.ok ? undefined : r.res.error };
      }
      return { ok: true, tabId: tab.id, url: '', title: tab.title };
    }
    if (action === 'close_tab') {
      const target = params.tabId || state.browser.activeTabId;
      if (!state.browser.tabs.some((t) => t.id === target)) throw new Error('A bezárandó lap nem található.');
      closeTab(target);
      return { ok: true, tabs: state.browser.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.id === state.browser.activeTabId })) };
    }
    if (action === 'navigate') {
      const r = await rpcNavigateAndWait(agentId, params.tabId, params.url);
      return { ok: true, tabId: r.tab.id, url: r.tab.url, title: r.tab.title, warning: r.res.ok ? undefined : r.res.error };
    }
    if (action === 'back' || action === 'forward') {
      const tab = rpcTab(agentId, params.tabId);
      const wv = ensureWebview(tab.id); await waitForDomReady(wv);
      const can = action === 'back' ? wv.canGoBack() : wv.canGoForward();
      if (!can) return { ok: false, error: action === 'back' ? 'Nincs korábbi oldal az előzményekben.' : 'Nincs következő oldal az előzményekben.' };
      const p = waitForLoad(wv, 20000);
      if (action === 'back') wv.goBack(); else wv.goForward();
      await p;
      try { const cur = wv.getURL(); if (cur && cur !== 'about:blank') tab.url = cur; const t = wv.getTitle(); if (t) tab.title = t; } catch (_) { /* ignore */ }
      renderBrowserChrome();
      return { ok: true, url: tab.url, title: tab.title };
    }
    if (action === 'reload') {
      const tab = rpcTab(agentId, params.tabId);
      if (!tab.url) return { ok: false, error: 'A lap a kezdőlapon van, nincs mit újratölteni.' };
      const wv = ensureWebview(tab.id); await waitForDomReady(wv);
      const p = waitForLoad(wv, 25000); wv.reload(); await p;
      return { ok: true, url: tab.url, title: tab.title };
    }
    if (action === 'read') {
      let tab; let wv;
      if (params.url) {
        const r = await rpcNavigateAndWait(agentId, params.tabId, params.url);
        if (!r.res.ok) throw new Error(`Az oldal nem tölthető be: ${r.res.error || 'ismeretlen hiba'}`);
        tab = r.tab; wv = r.wv;
      } else {
        tab = rpcTab(agentId, params.tabId);
        if (!tab.url) throw new Error('A böngészőlap üres. Adj meg egy URL-t, vagy nyiss meg egy oldalt.');
        wv = ensureWebview(tab.id); await waitForDomReady(wv);
        await new Promise((r) => setTimeout(r, 350));
      }
      const script = `(() => {
        const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
        const text = String(document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim();
        const links = Array.from(document.querySelectorAll('a[href]')).map((a) => ({ text: clean(a.innerText || a.getAttribute('aria-label') || a.title || '').slice(0, 140), href: a.href })).filter((l) => /^https?:/i.test(l.href));
        const seen = new Set(); const uniq = [];
        for (const l of links) { if (seen.has(l.href)) continue; seen.add(l.href); uniq.push(l); if (uniq.length >= 40) break; }
        return { url: location.href, title: document.title, text: text.slice(0, 12000), links: uniq };
      })()`;
      let data;
      try { data = await execInTab(wv, script); }
      catch (err) { throw new Error(`Az oldal tartalma nem olvasható: ${err.message}`); }
      return { url: data.url || tab.url, title: data.title || tab.title, text: data.text || '', links: data.links || [] };
    }
    if (action === 'click') {
      if (!params.selector) throw new Error('Hiányzik a selector.');
      const tab = rpcTab(agentId, params.tabId);
      if (!tab.url) throw new Error('A böngészőlap üres.');
      const wv = ensureWebview(tab.id);
      const script = `((sel) => {
        let el = null;
        try { el = document.querySelector(sel); } catch (e) { el = null; }
        if (!el) {
          const all = Array.from(document.querySelectorAll('a,button,input[type=submit],input[type=button],[role=button],summary,[onclick]'));
          const q = String(sel).trim().toLowerCase();
          el = all.find((x) => String(x.innerText || x.value || x.getAttribute('aria-label') || '').trim().toLowerCase() === q) || all.find((x) => String(x.innerText || x.value || x.getAttribute('aria-label') || '').trim().toLowerCase().includes(q)) || null;
        }
        if (!el) return { error: 'Nem található kattintható elem: ' + sel };
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const label = String(el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 100);
        el.click();
        return { ok: true, clicked: label };
      })(${JSON.stringify(params.selector)})`;
      const res = await execInTab(wv, script);
      if (res && res.error) return { ok: false, error: res.error };
      await new Promise((r) => setTimeout(r, 900));
      try { const cur = wv.getURL(); if (cur && cur !== 'about:blank') tab.url = cur; const t = wv.getTitle(); if (t) tab.title = t; } catch (_) { /* ignore */ }
      renderBrowserChrome();
      return { ok: true, clicked: res?.clicked || '', url: tab.url, title: tab.title };
    }
    if (action === 'type') {
      if (!params.selector) throw new Error('Hiányzik a selector.');
      const tab = rpcTab(agentId, params.tabId);
      if (!tab.url) throw new Error('A böngészőlap üres.');
      const wv = ensureWebview(tab.id);
      const script = `((sel, text, submit) => {
        let el = null;
        try { el = document.querySelector(sel); } catch (e) { el = null; }
        if (!el) {
          const all = Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,[contenteditable=true]'));
          const q = String(sel).trim().toLowerCase();
          el = all.find((x) => String((x.getAttribute('aria-label') || '') + ' ' + (x.placeholder || '') + ' ' + (x.name || '') + ' ' + (x.id || '')).toLowerCase().includes(q)) || null;
        }
        if (!el) return { error: 'Nem található beviteli mező: ' + sel };
        el.focus();
        if (el.isContentEditable) { el.innerText = text; }
        else {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
          if (setter) setter.call(el, text); else el.value = text;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (submit) {
          if (el.form && el.tagName === 'INPUT') { try { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); } catch (e) { try { el.form.submit(); } catch (e2) {} } }
          else {
            for (const type of ['keydown', 'keypress', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
          }
        }
        return { ok: true };
      })(${JSON.stringify(params.selector)}, ${JSON.stringify(String(params.text == null ? '' : params.text))}, ${params.submit ? 'true' : 'false'})`;
      let res;
      try { res = await execInTab(wv, script); } catch (err) { if (!params.submit) throw err; res = { ok: true, navigated: true }; }
      if (res && res.error) return { ok: false, error: res.error };
      await new Promise((r) => setTimeout(r, 500));
      try { const cur = wv.getURL(); if (cur && cur !== 'about:blank') tab.url = cur; const t = wv.getTitle(); if (t) tab.title = t; } catch (_) { /* ignore */ }
      renderBrowserChrome();
      return { ok: true, url: tab.url, title: tab.title };
    }
    if (action === 'scroll') {
      const tab = rpcTab(agentId, params.tabId);
      if (!tab.url) throw new Error('A böngészőlap üres.');
      const wv = ensureWebview(tab.id);
      const dir = params.direction || 'down';
      const script = `(() => { const d = ${JSON.stringify(dir)}; if (d === 'top') window.scrollTo({ top: 0, behavior: 'smooth' }); else if (d === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); else window.scrollBy({ top: d === 'up' ? -700 : 700, behavior: 'smooth' }); return { ok: true, y: Math.round(window.scrollY), height: document.body.scrollHeight }; })()`;
      const res = await execInTab(wv, script);
      await new Promise((r) => setTimeout(r, 450));
      return { ok: true, ...(res || {}) };
    }
    if (action === 'screenshot') {
      const tab = rpcTab(agentId, params.tabId);
      if (!tab.url) throw new Error('A böngészőlap üres.');
      const wv = ensureWebview(tab.id); await waitForDomReady(wv);
      await new Promise((r) => setTimeout(r, 350));
      const img = await wv.capturePage();
      if (!img) throw new Error('A képernyőkép nem készült el.');
      let dataUrl = '';
      if (typeof img.toDataURL === 'function') dataUrl = img.toDataURL();
      else if (typeof img.toPNG === 'function') {
        const png = img.toPNG();
        let bin = ''; const arr = new Uint8Array(png); for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
        dataUrl = `data:image/png;base64,${btoa(bin)}`;
      }
      if (!dataUrl) throw new Error('A képernyőkép nem alakítható át.');
      return { ok: true, dataUrl, url: tab.url, title: tab.title };
    }
    throw new Error(`Ismeretlen böngészőművelet: ${action}`);
  } finally {
    setBrowserUsing(null);
  }
}
