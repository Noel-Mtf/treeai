'use strict';
/* TreeAI 0.4.9 – a beépített böngésző saját oldalai (treeai://history, treeai://password,
 * treeai://account, treeai://settings, treeai://downloads, treeai://bookmarks).
 *
 * Ezek nem weboldalak, hanem a TreeAI saját felülete a böngésző fülén belül: ugyanúgy
 * megnyithatók a címbe írva, a ⋮ menüből vagy az AI által (browser_history open).
 * A jelszavakat csak ez a felület mutatja; az AI-eszközök soha nem kapják meg őket. */

const BI_PAGES = [
  { id: 'history', title: 'Előzmények', icon: 'clock', hint: 'A beépített böngésző előzményei, dátum szerint.' },
  { id: 'password', title: 'Jelszavak', icon: 'key', hint: 'Mentett jelszavak – titkosítva, csak a te felületeden.' },
  { id: 'account', title: 'Fiók', icon: 'users', hint: 'TreeAI fiók a beépített böngészőben.' },
  { id: 'settings', title: 'Beállítások', icon: 'settings', hint: 'A böngésző általános beállításai.' },
  { id: 'downloads', title: 'Letöltések', icon: 'download', hint: 'A böngészőben letöltött fájlok.' },
  { id: 'bookmarks', title: 'Könyvjelzők', icon: 'star', hint: 'Elmentett oldalak.' }
];

const BI = {
  page: 'history',
  key: '',
  container: null,
  history: [], passwords: [], bookmarks: [], downloads: [], settings: {}, account: null, sync: null,
  q: '', pwForm: null, pwEdit: null, reveal: {}, busy: false
};

function biIsInternal(url) { return /^treeai:\/\//i.test(String(url || '')); }
function biNormalizeUrl(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/^treeai:\/\/*/, '');
  const page = s.split(/[/?#]/)[0] || 'history';
  return `treeai://${page}`;
}
function biPageOf(url) {
  const p = String(url || '').toLowerCase().replace(/^treeai:\/\/*/, '').split(/[/?#]/)[0];
  return BI_PAGES.some((x) => x.id === p) ? p : (p || 'history');
}
function biHost(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } }
function biFav(url, size = 16) {
  const host = biHost(url) || 'web';
  let h = 0; for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) % 360;
  const letter = (host.replace(/^www\./, '')[0] || '?').toUpperCase();
  return `<span class="bi-fav" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.55)}px;background:hsl(${h} 52% 46%)">${esc(letter)}</span>`;
}
function biDayLabel(ts) {
  const d = new Date(Number(ts) || 0); const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diff === 0) return 'Ma';
  if (diff === 1) return 'Tegnap';
  return d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' });
}
function biTime(ts) { const d = new Date(Number(ts) || 0); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
function biDate(ts) { const d = new Date(Number(ts) || 0); return d.toLocaleString('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
function biSize(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/* A közös böngésző-beállítások (a cím sáv és a nagyítás is ezt használja). */
function biSettings() { return (state.bdata && state.bdata.settings) || {}; }
async function biLoadSummary() {
  try {
    const res = await api.invoke('bdata:summary');
    if (res && res.ok) { state.bdata = { settings: res.settings || {}, counts: res.counts || {}, engines: res.engines || [], sync: res.sync || null }; if (state.settings && res.sync) state.settings.sync = { ...(state.settings.sync || {}), browserSync: res.sync }; }
    try { const b = await api.invoke('bdata:bookmarks:list'); if (b && b.items && state.bdata) state.bdata.bookmarks = b.items; } catch (_) { /* ignore */ }
  } catch (_) { /* ignore */ }
  return biSettings();
}

async function biRefresh(page) {
  if (page) BI.page = page;
  const need = BI.page;
  try {
    if (need === 'history') { const r = await api.invoke('bdata:history:list', { limit: 800 }); BI.history = (r && r.items) || []; }
    else if (need === 'password') { const r = await api.invoke('bdata:passwords:list'); BI.passwords = (r && r.items) || []; }
    else if (need === 'bookmarks') { const r = await api.invoke('bdata:bookmarks:list'); BI.bookmarks = (r && r.items) || []; }
    else if (need === 'downloads') { const r = await api.invoke('bdata:downloads:list'); BI.downloads = (r && r.items) || []; }
    else if (need === 'settings') {
      const r = await api.invoke('bdata:summary'); if (r && r.ok) { BI.settings = r.settings || {}; BI.sync = r.sync || null; state.bdata = { settings: BI.settings, counts: r.counts || {}, engines: r.engines || [], sync: BI.sync }; if (state.settings && BI.sync) state.settings.sync = { ...(state.settings.sync || {}), browserSync: BI.sync }; }
    } else if (need === 'account') {
      try { BI.account = await api.invoke('account:status'); } catch (_) { BI.account = null; }
    }
  } catch (_) { /* az oldal üresen is használható */ }
  biPaint();
}

function biMaybeRender(tab, container) {
  if (!tab || !container) return;
  const key = `${tab.id}|${tab.url}|${BI.key}`;
  if (container.dataset.key === key) return;
  container.dataset.key = key;
  BI.container = container;
  BI.page = biPageOf(tab.url);
  BI.q = '';
  biRefresh(BI.page);
}
function biForceRefresh() { if (BI.container) { BI.container.dataset.key = ''; const tab = typeof activeBrowserTab === 'function' ? activeBrowserTab() : null; if (tab) biMaybeRender(tab, BI.container); } }

function biNav() {
  return `<div class="bi-nav">${BI_PAGES.map((p) => `<button class="bi-nav-btn ${BI.page === p.id ? 'active' : ''}" data-bi="nav" data-page="${p.id}">${I(p.icon, 14)} ${esc(p.title)}</button>`).join('')}</div>`;
}

function biPaint() {
  const c = BI.container; if (!c) return;
  const page = BI_PAGES.find((p) => p.id === BI.page) || BI_PAGES[0];
  let body = '';
  if (page.id === 'history') body = biHistoryHtml();
  else if (page.id === 'password') body = biPasswordHtml();
  else if (page.id === 'account') body = biAccountHtml();
  else if (page.id === 'settings') body = biSettingsHtml();
  else if (page.id === 'downloads') body = biDownloadsHtml();
  else if (page.id === 'bookmarks') body = biBookmarksHtml();
  c.innerHTML = `<div class="bi-page">
    <div class="bi-top"><div class="bi-heading">${I(page.icon, 20)} <div><h3>${esc(page.title)}</h3><p>${esc(page.hint)}</p></div></div>${biNav()}</div>
    ${body}
  </div>`;
}

/* ------------------------------- Előzmények ------------------------------ */
function biHistoryHtml() {
  return `<div class="bi-bar">
      <div class="bi-search">${I('search', 14)}<input id="biHistorySearch" type="text" placeholder="Keresés az előzményekben…" value="${esc(BI.q)}" autocomplete="off" spellcheck="false" aria-label="Keresés az előzményekben"></div>
      <span class="bi-count">${BI.history.length} bejegyzés</span>
      <button class="btn btn-sm" data-bi="history-export" data-fmt="json">JSON</button>
      <button class="btn btn-sm" data-bi="history-export" data-fmt="html">HTML</button>
      <button class="btn btn-sm" data-bi="history-export" data-fmt="csv">CSV</button>
      <button class="btn btn-sm btn-danger" data-bi="history-clear">Összes törlése</button>
    </div>
    <div id="biHistoryList" class="bi-list">${biHistoryListHtml()}</div>`;
}
function biHistoryFiltered() {
  const q = String(BI.q || '').trim().toLowerCase();
  if (!q) return BI.history;
  const parts = q.split(/\s+/).filter(Boolean);
  return BI.history.filter((h) => { const hay = `${h.title || ''} ${h.url || ''} ${h.host || ''}`.toLowerCase(); return parts.every((p) => hay.includes(p)); });
}
function biHistoryListHtml() {
  const items = biHistoryFiltered();
  if (!items.length) return `<div class="bi-empty">${BI.q ? 'Nincs találat a keresésre.' : 'Még nincs előzmény. Az itt megnyitott oldalak automatikusan ide kerülnek.'}</div>`;
  const groups = [];
  const map = new Map();
  for (const h of items) {
    const d = new Date(Number(h.at) || 0);
    const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!map.has(k)) { const g = { key: k, label: biDayLabel(h.at), items: [] }; map.set(k, g); groups.push(g); }
    map.get(k).items.push(h);
  }
  return groups.map((g) => `<div class="bi-group"><div class="bi-group-title">${esc(g.label)} <span>${g.items.length}</span></div>
    ${g.items.map((h) => `<div class="bi-item">
      ${biFav(h.url, 18)}
      <div class="bi-main"><button class="bi-link" data-bi="open" data-url="${esc(h.url)}" title="${esc(h.url)}">${esc(h.title || h.host || h.url)}</button><div class="bi-url">${esc(h.url)}</div></div>
      <span class="bi-time">${biTime(h.at)}</span>
      <button class="bi-x" data-bi="history-del" data-id="${esc(h.id)}" title="Törlés az előzményekből">${I('trash', 13)}</button>
    </div>`).join('')}</div>`).join('');
}

/* -------------------------------- Jelszavak ------------------------------ */
function biPasswordHtml() {
  const f = BI.pwForm;
  const form = f ? `<div class="bi-form">
      <div class="bi-form-title">${f.id ? 'Jelszó szerkesztése' : 'Új jelszó mentése'}</div>
      <div class="bi-form-grid">
        <label>Oldal neve<input id="biPwSite" type="text" value="${esc(f.site || '')}" placeholder="pl. Gmail"></label>
        <label>Cím (URL)<input id="biPwUrl" type="text" value="${esc(f.url || '')}" placeholder="https://mail.google.com"></label>
        <label>Felhasználónév<input id="biPwUser" type="text" value="${esc(f.username || '')}" autocomplete="off" spellcheck="false"></label>
        <label>Jelszó<input id="biPwPass" type="text" value="${esc(f.password || '')}" autocomplete="off" spellcheck="false"></label>
        <label class="wide">Megjegyzés<input id="biPwNote" type="text" value="${esc(f.note || '')}"></label>
      </div>
      <div class="bi-form-actions"><button class="btn btn-primary btn-sm" data-bi="pw-save">Mentés</button><button class="btn btn-sm" data-bi="pw-cancel">Mégse</button></div>
    </div>` : '';
  const list = BI.passwords.length ? BI.passwords.map((p) => {
    const shown = !!BI.reveal[p.id];
    return `<div class="bi-item pw">
      ${biFav(p.url || p.site, 20)}
      <div class="bi-main">
        <div class="bi-pw-title">${esc(p.site || biHost(p.url) || 'Ismeretlen oldal')}</div>
        <div class="bi-url">${esc(p.url || '')}</div>
        <div class="bi-pw-row"><span class="bi-pw-user">${esc(p.username || '–')}</span><span class="bi-pw-sep">·</span><span class="bi-pw-pass" id="biPwVal-${esc(p.id)}">${shown ? esc(p.password || '') : '••••••••'}</span></div>
      </div>
      <button class="btn btn-sm" data-bi="pw-reveal" data-id="${esc(p.id)}" title="${shown ? 'Elrejtés' : 'Mutatás'}">${I('eye', 13)} ${shown ? 'Elrejt' : 'Mutat'}</button>
      <button class="btn btn-sm" data-bi="pw-copy" data-id="${esc(p.id)}" title="Felhasználónév és jelszó másolása">${I('copy', 13)}</button>
      <button class="bi-x" data-bi="pw-edit" data-id="${esc(p.id)}" title="Szerkesztés">${I('edit', 13)}</button>
      <button class="bi-x" data-bi="pw-del" data-id="${esc(p.id)}" title="Törlés">${I('trash', 13)}</button>
    </div>`;
  }).join('') : `<div class="bi-empty">Még nincs mentett jelszó. Importálhatsz Chrome, Edge vagy Bitwarden CSV-t, vagy kézzel is hozzáadhatsz.</div>`;
  return `<div class="bi-bar">
      <button class="btn btn-primary btn-sm" data-bi="pw-new">${I('plus', 13)} Új jelszó</button>
      <button class="btn btn-sm" data-bi="pw-import">${I('upload', 13)} Importálás (CSV)</button>
      <button class="btn btn-sm" data-bi="pw-export" data-fmt="csv">Export CSV</button>
      <button class="btn btn-sm" data-bi="pw-export" data-fmt="json">Export JSON</button>
      <span class="bi-count">${BI.passwords.length} mentett jelszó</span>
    </div>
    ${form}
    <div class="bi-note">${I('shield', 13)} A jelszavak titkosítva tárolódnak (a gép kulcstárolójával), és a szinkronkóddal titkosítva mennek a felhőbe. Az AI soha nem tudja kiolvasni őket – csak te látod ezen az oldalon.</div>
    <div class="bi-list">${list}</div>`;
}

/* ---------------------------------- Fiók --------------------------------- */
function biAccountHtml() {
  const a = BI.account || {};
  if (a.signedIn && a.user) {
    const u = a.user;
    const name = u.displayName || u.name || (u.email || '').split('@')[0] || 'TreeAI fiók';
    const initial = String(name || 'T').trim()[0].toUpperCase();
    return `<div class="bi-account">
      <div class="bi-avatar">${esc(initial)}</div>
      <div class="bi-account-main">
        <div class="bi-account-name">${esc(name)}</div>
        <div class="bi-url">${esc(u.email || '')}</div>
        <div class="bi-badge ok">${I('check', 12)} Bejelentkezve a TreeAI appba</div>
        <p class="bi-muted">A beépített böngészőben ugyanazzal a fiókkal vagy bejelentkezve, mint a TreeAI appban. Az itt megnyitott oldalak külön böngésző-munkamenetet használnak, így a weboldali bejelentkezéseid nem keverednek a TreeAI fiókoddal.</p>
        <button class="btn btn-sm" data-bi="open-settings-account">${I('settings', 13)} Fiók megnyitása a TreeAI Beállításaiban</button>
      </div>
    </div>`;
  }
  return `<div class="bi-account">
      <div class="bi-avatar guest">${I('users', 22)}</div>
      <div class="bi-account-main">
        <div class="bi-account-name">Vendég mód</div>
        <div class="bi-badge">Nincs bejelentkezve a TreeAI appba</div>
        <p class="bi-muted">Nem vagy bejelentkezve a TreeAI appba, ezért vendégként vagy itt. A böngésző ugyanúgy működik: böngészhetsz, menthetsz előzményt és jelszavakat. Ha bejelentkezel a TreeAI appba, itt is automatikusan bejelentkezve látszol.</p>
        <button class="btn btn-primary btn-sm" data-bi="open-settings-account">${I('users', 13)} Bejelentkezés a TreeAI appban</button>
      </div>
    </div>`;
}

/* ------------------------------ Beállítások ------------------------------ */
function biSettingsHtml() {
  const s = BI.settings || {};
  const sync = BI.sync || {};
  const engines = (state.bdata && state.bdata.engines) || [{ id: 'google', name: 'Google' }];
  const opt = (val, cur, label) => `<option value="${esc(val)}" ${String(val) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  const chk = (key, label, hint) => `<label class="bi-set-row"><input type="checkbox" data-bset="${key}" ${s[key] !== false ? 'checked' : ''}><span><b>${esc(label)}</b><small>${esc(hint)}</small></span></label>`;
  return `<div class="bi-settings">
    <section>
      <h4>Általános</h4>
      <label class="bi-set-line"><span>Kezdőlap</span><input type="text" data-bset="homepage" value="${esc(s.homepage || '')}" placeholder="https://www.google.com/" spellcheck="false"></label>
      <label class="bi-set-line"><span>Keresőmotor</span><select data-bset="searchEngine">${engines.map((e) => opt(e.id, s.searchEngine, e.name)).join('')}</select></label>
      <label class="bi-set-line"><span>Letöltések helye</span><span class="bi-path"><input type="text" data-bset="downloadDir" value="${esc(s.downloadDir || '')}" placeholder="Alapértelmezett (Letöltések mappa)" spellcheck="false"><button class="btn btn-sm" data-bi="pick-dir">Tallózás…</button><button class="btn btn-sm" data-bi="clear-dir">Alapértelmezett</button></span></label>
      <label class="bi-set-line"><span>Alapértelmezett nagyítás</span><span class="bi-zoom"><button class="btn btn-sm" data-bi="zoom-out">−</button><input type="number" data-bset="zoom" min="25" max="300" step="5" value="${Number(s.zoom) || 100}"><span>%</span><button class="btn btn-sm" data-bi="zoom-in">+</button></span></label>
      <label class="bi-set-line"><span>Téma</span><select data-bset="theme">${opt('system', s.theme, 'Rendszer szerint')}${opt('light', s.theme, 'Világos')}${opt('dark', s.theme, 'Sötét')}</select></label>
      <label class="bi-set-line"><span>Linkek megnyitása</span><select data-bset="linkOpen">${opt('ask', s.linkOpen, 'Kérdezzen rá')}${opt('internal', s.linkOpen, 'Beépített böngészőben')}${opt('external', s.linkOpen, 'Külső böngészőben')}</select></label>
    </section>
    <section>
      <h4>Adatvédelem és működés</h4>
      ${chk('saveHistory', 'Előzmények mentése', 'Az itt megnyitott oldalak automatikusan bekerülnek az előzményekbe (kézzel is menthető a ⋮ menüből).')}
      ${chk('passwordManager', 'Jelszókezelő', 'Mentett jelszavak felajánlása és tárolása a treeai://password oldalon.')}
      ${chk('popups', 'Felugró ablakok', 'Az oldalak új lapot nyithatnak (különben letiltva).')}
      ${chk('javascript', 'JavaScript', 'Az oldalak futtathatnak parancsfájlt.')}
      ${chk('askDownloadDir', 'Letöltés előtt kérdezzen', 'Minden letöltésnél megkérdezi, hova mentse.')}
      ${chk('restoreTabs', 'Lapok visszaállítása', 'Az app újraindítása után ugyanazok a lapok nyílnak meg.')}
      <label class="bi-set-line"><span>Sütik</span><select data-bset="cookies">${opt('allow', s.cookies, 'Engedélyezve')}${opt('session', s.cookies, 'Csak a munkamenet idejére')}${opt('block', s.cookies, 'Tiltva')}</select></label>
    </section>
    <section>
      <h4>Szinkron a telefon és a laptop között</h4>
      <label class="bi-set-row"><input type="checkbox" id="biSyncEnabled" ${sync.enabled ? 'checked' : ''}><span><b>Böngészőadatok szinkronja</b><small>Előzmények, könyvjelzők, jelszavak és ezek a beállítások – titkosítva, a közös szinkronkóddal.</small></span></label>
      <div class="bi-sync-status">${sync.enabled ? (sync.lastSyncAt ? `Utolsó szinkron: ${esc(biDate(sync.lastSyncAt))}` : 'Még nem volt szinkron.') : 'Ki van kapcsolva.'}${sync.lastError ? ` <span class="bi-err">${esc(sync.lastError)}</span>` : ''}</div>
      <div class="bi-form-actions"><button class="btn btn-sm" data-bi="sync-now">${I('refresh', 13)} Szinkron most</button><button class="btn btn-sm" data-bi="open-settings-sync">${I('settings', 13)} Szinkronkód a Beállításokban</button></div>
    </section>
  </div>`;
}

/* ------------------------------- Letöltések ------------------------------ */
function biDownloadsHtml() {
  const list = BI.downloads.length ? BI.downloads.map((d) => `<div class="bi-item">
      ${I('download', 16)}
      <div class="bi-main"><button class="bi-link" data-bi="dl-open" data-id="${esc(d.id)}">${esc(d.filename || 'Letöltött fájl')}</button><div class="bi-url">${esc(d.url || '')}</div></div>
      <span class="bi-time">${biSize(d.size)}</span>
      <span class="bi-time">${biDate(d.at)}</span>
      <button class="bi-x" data-bi="dl-del" data-id="${esc(d.id)}" title="Eltávolítás a listából">${I('trash', 13)}</button>
    </div>`).join('') : `<div class="bi-empty">Még nincs letöltés. A böngészőben letöltött fájlok itt jelennek meg.</div>`;
  return `<div class="bi-bar"><span class="bi-count">${BI.downloads.length} letöltés</span><button class="btn btn-sm btn-danger" data-bi="dl-clear">Lista törlése</button></div><div class="bi-list">${list}</div>`;
}

/* ------------------------------ Könyvjelzők ------------------------------ */
function biBookmarksHtml() {
  const list = BI.bookmarks.length ? BI.bookmarks.map((b) => `<div class="bi-item">
      ${biFav(b.url, 18)}
      <div class="bi-main"><button class="bi-link" data-bi="open" data-url="${esc(b.url)}">${esc(b.title || b.url)}</button><div class="bi-url">${esc(b.url)}</div></div>
      <button class="bi-x" data-bi="bm-del" data-id="${esc(b.id)}" title="Könyvjelző törlése">${I('trash', 13)}</button>
    </div>`).join('') : `<div class="bi-empty">Még nincs könyvjelző. Nyiss meg egy oldalt, és a ⋮ menüben mentsd el.</div>`;
  return `<div class="bi-bar"><span class="bi-count">${BI.bookmarks.length} könyvjelző</span></div><div class="bi-list">${list}</div>`;
}

/* ------------------------------ Események -------------------------------- */
function biNavigate(url) {
  const tab = typeof activeBrowserTab === 'function' ? activeBrowserTab() : null;
  if (!tab) return;
  if (typeof navigateTab === 'function') navigateTab(state.browser.agentId, tab.id, url);
}
function biCopy(text) {
  try { navigator.clipboard.writeText(String(text || '')); toast('Vágólapra másolva.'); }
  catch (_) { toast('Nem sikerült a vágólapra másolni.', 'error'); }
}
async function biHandleAction(action, el) {
  const id = el.dataset.id || '';
  if (action === 'nav') { biNavigate(`treeai://${el.dataset.page}`); return; }
  if (action === 'open') { biNavigate(el.dataset.url); return; }
  if (action === 'open-settings-account') { if (typeof openSettings === 'function') openSettings('account'); return; }
  if (action === 'open-settings-sync') { if (typeof openSettings === 'function') openSettings('data'); return; }
  if (action === 'history-del') { await api.invoke('bdata:history:remove', id); BI.history = BI.history.filter((h) => h.id !== id); biPaint(); return; }
  if (action === 'history-clear') {
    if (!confirm('Biztosan törlöd az összes előzményt?')) return;
    await api.invoke('bdata:history:clear'); BI.history = []; biPaint(); toast('Az előzmények törölve.'); return;
  }
  if (action === 'history-export') {
    const res = await api.invoke('bdata:history:export', { format: el.dataset.fmt || 'json' });
    if (res && res.ok) toast(`Előzmények exportálva: ${res.path}`); else if (res && !res.canceled) toast(res.error || 'Az export nem sikerült.', 'error');
    return;
  }
  if (action === 'pw-new') { BI.pwForm = { site: '', url: '', username: '', password: '', note: '' }; biPaint(); return; }
  if (action === 'pw-cancel') { BI.pwForm = null; biPaint(); return; }
  if (action === 'pw-save') {
    const g = (sel) => { const e = BI.container && BI.container.querySelector(sel); return e ? e.value : ''; };
    const entry = { site: g('#biPwSite'), url: g('#biPwUrl'), username: g('#biPwUser'), password: g('#biPwPass'), note: g('#biPwNote') };
    if (!entry.password) { toast('A jelszó nem lehet üres.', 'error'); return; }
    if (BI.pwForm && BI.pwForm.id) await api.invoke('bdata:passwords:update', { id: BI.pwForm.id, patch: entry });
    else await api.invoke('bdata:passwords:add', entry);
    BI.pwForm = null;
    await biRefresh('password');
    toast('Jelszó mentve.');
    return;
  }
  if (action === 'pw-reveal') { BI.reveal[id] = !BI.reveal[id]; biPaint(); return; }
  if (action === 'pw-copy') {
    const p = BI.passwords.find((x) => x.id === id);
    if (p) biCopy(`${p.username || ''}\t${p.password || ''}`.trim());
    return;
  }
  if (action === 'pw-edit') { const p = BI.passwords.find((x) => x.id === id); if (p) { BI.pwForm = { ...p }; biPaint(); } return; }
  if (action === 'pw-del') {
    if (!confirm('Törlöd ezt a mentett jelszót?')) return;
    await api.invoke('bdata:passwords:remove', id);
    await biRefresh('password');
    return;
  }
  if (action === 'pw-import') {
    const res = await api.invoke('bdata:passwords:importFile');
    if (res && res.ok) toast(`Importálva: ${res.added} új, ${res.updated} frissített jelszó (${res.format}).`);
    else if (res && !res.canceled) toast(res.error || 'Az import nem sikerült.', 'error');
    await biRefresh('password');
    return;
  }
  if (action === 'pw-export') {
    const res = await api.invoke('bdata:passwords:export', { format: el.dataset.fmt || 'json' });
    if (res && res.ok) toast(`Jelszavak exportálva: ${res.path}`); else if (res && !res.canceled) toast(res.error || 'Az export nem sikerült.', 'error');
    return;
  }
  if (action === 'dl-open') { const res = await api.invoke('bdata:downloads:open', id); if (res && res.ok === false) toast(res.error || 'A fájl nem nyitható meg.', 'error'); return; }
  if (action === 'dl-del') { await api.invoke('bdata:downloads:remove', id); await biRefresh('downloads'); return; }
  if (action === 'dl-clear') { await api.invoke('bdata:downloads:clear'); await biRefresh('downloads'); return; }
  if (action === 'bm-del') { await api.invoke('bdata:bookmarks:remove', id); await biRefresh('bookmarks'); return; }
  if (action === 'pick-dir') {
    const res = await api.invoke('bdata:pickDir');
    if (res && res.ok && res.path) { await biSetSetting('downloadDir', res.path); }
    return;
  }
  if (action === 'clear-dir') { await biSetSetting('downloadDir', ''); return; }
  if (action === 'zoom-in' || action === 'zoom-out') {
    const cur = Number(BI.settings.zoom) || 100;
    const next = Math.max(25, Math.min(300, cur + (action === 'zoom-in' ? 10 : -10)));
    await biSetSetting('zoom', next);
    return;
  }
  if (action === 'sync-now') {
    toast('Szinkron…');
    const res = await api.invoke('browsersync:now');
    if (res && res.ok) toast(`Böngésző-szinkron kész (${res.pushed} fel, ${res.pulled} le).`);
    else toast((res && res.error) || 'A szinkron nem sikerült.', 'error');
    await biRefresh('settings');
    return;
  }
}

async function biSetSetting(key, value) {
  const patch = {}; patch[key] = value;
  const res = await api.invoke('bdata:settings:set', patch);
  if (res && res.ok) {
    BI.settings = res.settings || {};
    if (state.bdata) state.bdata.settings = BI.settings;
    if (typeof applyBrowserSettings === 'function') applyBrowserSettings();
    biPaint();
  } else toast((res && res.error) || 'A beállítás nem menthető.', 'error');
}

function biBind(container) {
  if (!container || container._biBound) return;
  container._biBound = true;
  container.addEventListener('click', (e) => {
    const el = e.target.closest('[data-bi]');
    if (!el || !container.contains(el)) return;
    e.preventDefault();
    biHandleAction(el.dataset.bi, el).catch((err) => toast(err.message || String(err), 'error'));
  });
  container.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.id === 'biHistorySearch') {
      BI.q = t.value || '';
      const list = container.querySelector('#biHistoryList');
      if (list) list.innerHTML = biHistoryListHtml();
      return;
    }
    if (t && t.dataset && t.dataset.bset) {
      const key = t.dataset.bset;
      let val = t.type === 'checkbox' ? !!t.checked : t.value;
      if (key === 'zoom') val = Number(val) || 100;
      biSetSetting(key, val).catch(() => {});
    }
  });
  container.addEventListener('change', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'biSyncEnabled') { api.invoke('browsersync:save', { enabled: !!t.checked }).then(() => biRefresh('settings')).catch(() => {}); return; }
    if (t.dataset && t.dataset.bset) {
      const key = t.dataset.bset;
      let val = t.type === 'checkbox' ? !!t.checked : t.value;
      if (key === 'zoom') val = Number(val) || 100;
      biSetSetting(key, val).catch(() => {});
    }
  });
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.id === 'biHistorySearch') e.preventDefault();
  });
}
