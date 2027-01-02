'use strict';
/* Parancspaletta (Ctrl+K), snippetek, export, összehasonlítás, üzenet szerkesztés */

const PALETTE = { open: false, query: '', index: 0, items: [], global: { query: '', loading: false, results: [], counts: null, error: '' }, timer: null, seq: 0 };
function snippetList() { return state.snippets || []; }

/* --------------------------- snippet beszúrás --------------------------- */
function insertIntoComposer(text, { submit = false } = {}) {
  const ta = $('#composerInput');
  if (!ta || !state.convId || !state.conversation) { toast('Előbb válassz egy beszélgetést.', 'error'); return; }
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const before = ta.value.slice(0, start);
  const after = ta.value.slice(end);
  const needsSpace = before && !/\s$/.test(before);
  const ins = (needsSpace ? ' ' : '') + text;
  ta.value = before + ins + after;
  const pos = (before + ins).length;
  ta.focus();
  try { ta.setSelectionRange(pos, pos); } catch (_) { /* ignore */ }
  ui.drafts.set(state.convId, ta.value);
  if (typeof autosizeComposer === 'function') autosizeComposer();
  if (typeof updateSendBtn === 'function') updateSendBtn();
  if (submit) submitComposer();
}

/* 0.2.8: Prompt-könyvtár – kereshető, kategóriákba rendezett, kedvencjelöléssel ellátott
   mentett promptok. A beírómező gombja és a Ctrl+K paletta is ezt nyitja. */
const SNIPLIB = { query: '', cat: 'all' };
function snipCategories() {
  const out = [];
  for (const s of snippetList()) { const c = String(s.category || '').trim(); if (c && !out.includes(c)) out.push(c); }
  return out;
}
function snipFiltered() {
  const q = SNIPLIB.query.trim().toLowerCase();
  const cat = SNIPLIB.cat;
  return snippetList().filter((s) => {
    if (cat === 'fav' && !s.favorite) return false;
    if (cat !== 'all' && cat !== 'fav' && String(s.category || '') !== cat) return false;
    if (q && !(`${s.title || ''} ${s.text || ''} ${s.category || ''}`.toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0));
}
function snipChipsHtml() {
  const cats = snipCategories();
  const chip = (id, label) => `<button type="button" class="snip-chip ${SNIPLIB.cat === id ? 'active' : ''}" data-snip-cat="${esc(id)}">${esc(label)}</button>`;
  return [chip('all', 'Mind'), chip('fav', '★ Kedvencek'), ...cats.map((c) => chip(c, c))].join('');
}
function snipLibListHtml(manage) {
  const list = snipFiltered();
  if (!list.length) return `<div class="kb-docs-empty">${snippetList().length ? 'Nincs a keresésnek megfelelő prompt.' : 'Még nincs mentett prompt. Hozz létre egyet az „Új prompt” gombbal.'}</div>`;
  return list.map((s) => `<div class="snip-row" data-snip="${esc(s.id)}">
      <button type="button" class="snip-main snip-main-btn" data-snip-pick="${esc(s.id)}" title="Beszúrás a beírómezőbe">
        <span class="snip-title">${esc(s.title)}${s.category ? `<span class="snip-cat">${esc(s.category)}</span>` : ''}</span>
        <span class="snip-text">${esc(String(s.text || '').replace(/\s+/g, ' ').slice(0, 160))}</span>
      </button>
      <div class="snip-actions">
        <button type="button" class="icon-btn sm snip-star ${s.favorite ? 'on' : ''}" data-snip-star="${esc(s.id)}" title="${s.favorite ? 'Kedvenc – kattints a levételhez' : 'Jelöld kedvencnek'}">${I('star', 14)}</button>
        ${manage ? `<button type="button" class="icon-btn sm" data-snip-edit="${esc(s.id)}" title="Szerkesztés">${I('edit', 13)}</button><button type="button" class="icon-btn sm danger" data-snip-del="${esc(s.id)}" title="Törlés">${I('trash', 13)}</button>` : ''}
      </div>
    </div>`).join('');
}
function openSnippetPicker() { SNIPLIB.query = ''; SNIPLIB.cat = 'all'; openPromptLibrary(false); }
function openSnippetManager() { SNIPLIB.query = ''; SNIPLIB.cat = 'all'; openPromptLibrary(true); }
function openPromptLibrary(manage) {
  const cats = snipCategories();
  openModal(`${modalHeader('Prompt-könyvtár', manage ? 'Mentett promptok rendezése, szerkesztése és kedvencek jelölése.' : 'Kattints egy promptra, és a beírómezőbe kerül. A csillaggal kedvencnek jelölheted.')}
    <div class="modal-body">
      <div class="snip-toolbar">
        <div class="input-group snip-search-wrap"><input id="snipSearch" class="input" type="search" placeholder="Keresés a promptok között…" value="${esc(SNIPLIB.query)}" autocomplete="off" aria-label="Keresés a promptok között"></div>
        <button class="btn btn-primary btn-sm" id="snipNew">${I('plus', 14)} Új prompt</button>
      </div>
      <div class="snip-chips" id="snipChips">${snipChipsHtml()}</div>
      <div class="snip-list" id="snipList">${snipLibListHtml(manage)}</div>
      <div class="field-hint" style="margin-top:8px">${snippetList().length} mentett prompt · a beírómező toll ikonjával vagy Ctrl+K-val is elérhető</div>
    </div>
    <div class="modal-foot">${manage ? '' : `<button class="btn btn-ghost" id="snipPickManage">${I('settings', 14)} Könyvtár kezelése</button>`}<button class="btn ${manage ? 'btn-primary' : 'btn-ghost'}" data-close-modal>Bezárás</button></div>`, { wide: manage, medium: !manage });
  const bind = () => {
    $$('[data-snip-pick]').forEach((b) => b.addEventListener('click', () => {
      const s = snippetList().find((x) => x.id === b.dataset.snipPick);
      closeModal(true);
      if (s) { insertIntoComposer(s.text); toast(`„${s.title}” beszúrva.`); }
    }));
    $$('[data-snip-star]').forEach((b) => b.addEventListener('click', async () => {
      const s = snippetList().find((x) => x.id === b.dataset.snipStar);
      if (!s) return;
      const res = await inv('snippet:update', { id: s.id, patch: { favorite: !s.favorite } });
      if (!res.ok) { toast(res.error || 'A módosítás nem sikerült.', 'error'); return; }
      state.snippets = res.snippets || [];
      refresh();
    }));
    $$('[data-snip-edit]').forEach((b) => b.addEventListener('click', () => {
      const s = snippetList().find((x) => x.id === b.dataset.snipEdit);
      if (s) openSnippetForm(s);
    }));
    $$('[data-snip-del]').forEach((b) => b.addEventListener('click', async () => {
      const s = snippetList().find((x) => x.id === b.dataset.snipDel);
      if (!s) return;
      const res = await inv('snippet:delete', s.id);
      if (!res.ok) { toast('A törlés nem sikerült.', 'error'); return; }
      state.snippets = res.snippets || [];
      toast(`„${s.title}” törölve.`);
      refresh();
    }));
  };
  const refresh = () => {
    const chips = $('#snipChips'); if (chips) chips.innerHTML = snipChipsHtml();
    const list = $('#snipList'); if (list) list.innerHTML = snipLibListHtml(manage);
    const hint = $('#snipCount'); if (hint) hint.textContent = String(snippetList().length);
    bindChips(); bind();
  };
  const bindChips = () => {
    $$('[data-snip-cat]').forEach((b) => b.addEventListener('click', () => { SNIPLIB.cat = b.dataset.snipCat; refresh(); }));
  };
  const search = $('#snipSearch');
  if (search) search.addEventListener('input', () => { SNIPLIB.query = search.value; refresh(); });
  const n = $('#snipNew'); if (n) n.addEventListener('click', () => openSnippetForm(null));
  const m = $('#snipPickManage'); if (m) m.addEventListener('click', () => { closeModal(true); openSnippetManager(); });
  bindChips(); bind();
  if (search) setTimeout(() => safeFocus(search), 50);
}

function openSnippetForm(snippet) {
  const isEdit = !!snippet;
  const cats = snipCategories();
  openModal(`${modalHeader(isEdit ? 'Prompt szerkesztése' : 'Új prompt', 'A prompt egy kattintással a beírómezőbe kerül.')}
    <div class="modal-body">
      <div class="field"><label for="snipTitle">Cím</label><input id="snipTitle" class="input" type="text" maxlength="80" placeholder="pl. Udvarias elutasítás" value="${esc(snippet?.title || '')}" autocomplete="off"></div>
      <div class="field-row" style="margin-top:10px">
        <div class="field"><label for="snipCat">Kategória</label><input id="snipCat" class="input" type="text" maxlength="30" list="snipCatList" placeholder="pl. Írás, Fordítás…" value="${esc(snippet?.category || '')}" autocomplete="off"><datalist id="snipCatList">${cats.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist></div>
        <div class="field"><label>Kedvenc</label><label class="switch" style="padding-top:5px"><input type="checkbox" id="snipFav" ${snippet?.favorite ? 'checked' : ''}><span class="track"></span>Kedvencek közé</label></div>
      </div>
      <div class="field" style="margin-top:10px"><label for="snipText">Szöveg</label><textarea id="snipText" class="input" rows="7" placeholder="A beszúrandó prompt szövege…">${esc(snippet?.text || '')}</textarea></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="snipBack">Vissza</button><button class="btn btn-primary" id="snipSave">${I('check', 14)} Mentés</button></div>`, { medium: true });
  setTimeout(() => safeFocus($('#snipTitle')), 50);
  $('#snipBack').addEventListener('click', () => openSnippetManager());
  $('#snipSave').addEventListener('click', async () => {
    const title = $('#snipTitle').value.trim();
    const text = $('#snipText').value;
    const category = $('#snipCat').value.trim();
    const favorite = $('#snipFav').checked;
    if (!title) { toast('Adj címet a promptnak.', 'error'); return; }
    if (!text.trim()) { toast('A prompt szövege nem lehet üres.', 'error'); return; }
    const res = isEdit ? await inv('snippet:update', { id: snippet.id, patch: { title, text, category, favorite } }) : await inv('snippet:create', { title, text, category, favorite });
    if (!res.ok) { toast(res.error || 'A mentés nem sikerült.', 'error'); return; }
    state.snippets = res.snippets || [];
    toast(isEdit ? 'Prompt mentve.' : 'Prompt létrehozva.');
    openSnippetManager();
  });
}

/* ------------------------- beszélgetés exportálás ----------------------- */
async function exportCurrentConversation() {
  if (!state.convId) { toast('Nincs exportálható beszélgetés.', 'error'); return; }
  const res = await inv('conversation:export', { conversationId: state.convId });
  if (!res.ok) { toast(res.error || 'Az export nem sikerült.', 'error'); return; }
  openModal(`${modalHeader('Beszélgetés exportálva', 'Markdown fájlba mentve az adatmappában.')}
    <div class="modal-body">
      <div class="export-path">${esc(res.path)}</div>
      <div class="field-hint" style="margin-top:8px">${res.chars} karakter. Az export a beszélgetés minden üzenetét, az eszközhívásokat és a hibákat is tartalmazza.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Bezárás</button><button class="btn btn-primary" id="exportReveal">${I('folderOpen', 14)} Mappa megnyitása</button></div>`, { medium: true });
  const rev = $('#exportReveal');
  if (rev) rev.addEventListener('click', async () => {
    const r = await inv('app:revealPath', res.path);
    if (!r.ok) toast(r.error || 'Nem sikerült megnyitni a mappát.', 'error');
  });
}

/* ----------------------- összehasonlítás beállítása --------------------- */
function openCompareModal() {
  const owner = currentOwner();
  if (!owner) { toast('Előbb válassz egy ügynököt.', 'error'); return; }
  if (owner.type !== 'agent') { toast('Az összehasonlítás egyéni ügynöknél érhető el.', 'error'); return; }
  if (!state.convId || !state.conversation) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const baseId = owner.agent.id;
  const current = (state.conversation.compareAgents || []).filter((id) => id && id !== baseId && agentById(id));
  const others = state.agents.filter((a) => a.id !== baseId);
  openModal(`${modalHeader('Összehasonlítás', `A kérdésedre egyszerre válaszol ${owner.agent.name} és a kiválasztott ügynökök (legfeljebb 4).`)}
    <div class="modal-body">
      <div class="compare-base"><span class="compare-base-label">Alap ügynök</span>${avatarHtml(owner.agent, 'sm')}<strong>${esc(owner.agent.name)}</strong><span class="badge ${owner.agent.kind}">${kindLabel(owner.agent.kind)}</span></div>
      <div class="field-hint" style="margin:10px 0 6px">Válaszd ki, kivel hasonlítsa össze a válaszait:</div>
      <div class="compare-list">
        ${others.length ? others.map((a) => `<label class="compare-row ${current.includes(a.id) ? 'checked' : ''}">
          <input type="checkbox" data-compare-agent="${esc(a.id)}" ${current.includes(a.id) ? 'checked' : ''}>
          ${avatarHtml(a, 'sm')}
          <span class="compare-main"><span class="compare-name">${esc(a.name)} <span class="meta-tag">${kindLabel(a.kind)}</span></span><span class="compare-sub">${esc(a.tagline || '')}</span></span>
        </label>`).join('') : '<div class="kb-docs-empty">Nincs másik ügynök. Hozz létre egyet az oldalsávon.</div>'}
      </div>
      <div class="field-hint" style="margin-top:8px">Legfeljebb 4 ügynök válaszolhat egyszerre. A válaszok egymás után, külön üzenetben érkeznek, a nevükkel jelölve.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="compareClear">Kikapcsolás</button><button class="btn btn-primary" id="compareSave">${I('check', 14)} Mentés</button></div>`, { medium: true });
  $$('[data-compare-agent]').forEach((cb) => cb.addEventListener('change', () => {
    const checked = $$('[data-compare-agent]').filter((x) => x.checked);
    if (checked.length > 4) { cb.checked = false; toast('Legfeljebb 4 ügynök választható.', 'error'); }
    $$('.compare-row').forEach((row) => { const box = $('input', row); row.classList.toggle('checked', !!box.checked); });
  }));
  const save = async (agentIds) => {
    const res = await inv('conversation:setCompare', { id: state.convId, agentIds });
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni.', 'error'); return; }
    if (state.conversation) state.conversation.compareAgents = res.compareAgents || [];
    const meta = convMetaById(state.convId); if (meta) meta.compareAgents = res.compareAgents || [];
    closeModal(true); renderTopbar();
    toast((res.compareAgents || []).length ? `Összehasonlítás bekapcsolva (${res.compareAgents.length} további ügynök).` : 'Összehasonlítás kikapcsolva.');
  };
  $('#compareClear').addEventListener('click', () => save([]));
  $('#compareSave').addEventListener('click', () => save($$('[data-compare-agent]').filter((x) => x.checked).map((x) => x.dataset.compareAgent)));
}

/* --------------------------- üzenet szerkesztés ------------------------- */
function openEditMessageModal(msg) {
  openModal(`${modalHeader('Üzenet szerkesztése', 'A szerkesztett üzenet új választ indít, a későbbi üzenetek törlődnek ebből a beszélgetésből.')}
    <div class="modal-body">
      <div class="field"><textarea id="editMsgText" class="input" rows="6" placeholder="Az üzenet szövege…">${esc(msg.content || '')}</textarea></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="editMsgSave">${I('refresh', 14)} Mentés és újraküldés</button></div>`, { medium: true });
  setTimeout(() => safeFocus($('#editMsgText'), { caretEnd: true }), 50);
  $('#editMsgSave').addEventListener('click', async () => {
    const text = $('#editMsgText').value.trim();
    if (!text) { toast('Az üzenet nem lehet üres.', 'error'); return; }
    if (state.runs.has(state.convId)) { toast('Előbb várd meg a folyamatban lévő választ, vagy állítsd le.', 'error'); return; }
    const res = await inv('chat:edit', { conversationId: state.convId, messageId: msg.id, text });
    if (!res.ok) { toast(res.error || 'A szerkesztés nem sikerült.', 'error'); return; }
    closeModal(true);
  });
}

/* ---------------------------- parancspaletta ---------------------------- */
/* 0.3.1: globális keresés – a paletta a főfolyamattól kér találatokat (beszélgetések üzenetei,
 * jegyzetek, fájltudás, fájlnevek), és a találatra kattintva odaugrik. */
function paletteGlobalItems(q) {
  const g = PALETTE.global;
  // A keresőmező kisbetűs szűrőszöveggel dolgozik, a globális találatokat viszont a beírt (eredeti) szöveggel kérjük le,
  // ezért itt kis-nagybetűtől függetlenül kell egyeztetni – különben a nagybetűs kezdetű keresésre (pl. „Zebrapapagáj”) nem lenne találat.
  if (!g || String(g.query || '').trim().toLowerCase() !== String(q || '').toLowerCase() || !g.results || !g.results.length) return [];
  const out = [];
  for (const r of g.results) {
    if (r.kind === 'message') {
      out.push({ group: 'Üzenet · beszélgetés', icon: 'note', title: r.title || 'Beszélgetés', sub: `${r.sub || ''}${r.sub && r.snippet ? ' · ' : ''}${r.snippet || ''}`, action: () => jumpToSearchResult(r), hint: 'Ugrás', global: true });
    } else if (r.kind === 'note') {
      out.push({ group: 'Jegyzet', icon: 'note', title: r.title || 'Névtelen jegyzet', sub: r.snippet || '', action: () => openNoteFromPalette({ id: r.noteId }), hint: 'Megnyitás', global: true });
    } else if (r.kind === 'fk') {
      out.push({ group: 'Fájltudás', icon: 'book', title: r.title || r.name || r.path, sub: r.snippet || r.path || '', action: () => { if (typeof fkUI === 'function') { const u = fkUI(); u.selected = r.path; } openPanel('fk'); }, hint: 'Megnyitás', global: true });
    } else if (r.kind === 'file') {
      out.push({ group: 'Fájl', icon: 'file', title: r.name || r.title || r.path, sub: r.sub || r.path || '', action: () => openPanel('files', { agentId: r.agentId, path: r.path }), hint: 'Megnyitás', global: true });
    } else if (r.kind === 'studio') {
      out.push({ group: r.sub || 'Stúdió', icon: studioIcon(r.studio), title: r.title || 'Névtelen', sub: r.snippet || r.sub || '', action: () => openStudioHit(r), hint: 'Megnyitás', global: true });
    }
  }
  return out;
}
/* 0.4.5 – stúdió-találat (TreeDocs, TreeSlides, Játékok, TreeD, WebPages) megnyitása: a panel megnyitása,
 * majd a dokumentum/diasor közvetlen megnyitása (a többi stúdiónál a panel a találatot legfelül mutatja). */
function studioIcon(studio) {
  return studio === 'doc' || studio === 'slide' ? 'note' : studio === 'game' ? 'globe' : studio === 'treed' ? 'layers' : studio === 'app' ? 'puzzle' : studio === 'page' ? 'globe' : 'file';
}
function openStudioHit(r) {
  const panel = r.studio === 'doc' ? 'docs' : r.studio === 'slide' ? 'slides' : r.studio === 'game' ? 'games' : r.studio === 'treed' ? 'treed' : r.studio === 'app' ? 'apps' : 'pages';
  openPanel(panel);
  if ((r.studio === 'doc' || r.studio === 'slide') && typeof openStudio === 'function') {
    setTimeout(() => { try { openStudio(r.studio, r.itemId); } catch (_) { /* a panel a listát mutatja */ } }, 260);
  }
}
/* Találatra ugrás: a beszélgetés megnyitása, az üzenethez görgetés és rövid kiemelés. */
async function jumpToSearchResult(r) {
  const meta = convMetaById(r.conversationId);
  const ownerType = (meta && meta.ownerType) || r.ownerType;
  const ownerId = (meta && meta.ownerId) || r.ownerId;
  if (!ownerType || !ownerId || !ownerExists({ type: ownerType, id: ownerId })) { toast('A találat beszélgetése már nem érhető el.', 'error'); return; }
  if (!(state.selection.type === ownerType && state.selection.id === ownerId)) selectOwner(ownerType, ownerId, { skipEnsure: true });
  await openConversation(r.conversationId);
  let tries = 0;
  const tick = () => {
    const el = r.messageId ? document.querySelector(`[data-msg-id="${CSS.escape(r.messageId)}"]`) : null;
    if (el) {
      try { el.scrollIntoView({ block: 'center' }); } catch (_) { /* ignore */ }
      el.classList.add('msg-flash');
      setTimeout(() => el.classList.remove('msg-flash'), 2600);
      return;
    }
    if (tries++ < 25) setTimeout(tick, 120);
  };
  setTimeout(tick, 120);
}
function paletteScheduleGlobal(raw) {
  const q = String(raw || '').trim();
  clearTimeout(PALETTE.timer);
  PALETTE.seq++;
  if (q.length < 2) { PALETTE.global = { query: '', loading: false, results: [], counts: null, error: '' }; paletteRefresh(); return; }
  PALETTE.global = { query: q, loading: true, results: [], counts: null, error: '' };
  paletteRefresh();
  const seq = PALETTE.seq;
  PALETTE.timer = setTimeout(async () => {
    let res = null;
    try { res = await inv('search:global', { query: q, limit: 40 }); } catch (_) { res = null; }
    if (seq !== PALETTE.seq || !PALETTE.open) return;
    if (PALETTE.query.trim() !== q) return;
    // A globális találatok a lista elé kerülnek: a kijelölést (nyíllal vagy egérrel kiválasztott tételt) megtartjuk,
    // hogy a felhasználó alatt ne ugorjon el a választás, amikor a találatok megérkeznek.
    const prevSel = PALETTE.items[PALETTE.index] ? { t: PALETTE.items[PALETTE.index].title, g: PALETTE.items[PALETTE.index].group, h: PALETTE.items[PALETTE.index].hint || '' } : null;
    PALETTE.global = { query: q, loading: false, results: (res && res.results) || [], counts: (res && res.counts) || null, error: (res && res.ok === false) ? (res.error || '') : '' };
    PALETTE.index = 0;
    paletteRefresh();
    if (prevSel) {
      const ni = PALETTE.items.findIndex((it) => it.title === prevSel.t && it.group === prevSel.g && (it.hint || '') === prevSel.h);
      if (ni >= 0 && ni !== PALETTE.index) { PALETTE.index = ni; paletteRender(); }
    }
  }, 170);
}

function paletteItems() {
  const q = PALETTE.query.trim().toLowerCase();
  const all = [];
  const add = (group, icon, title, sub, action, hint = '') => all.push({ group, icon, title, sub, action, hint });

  add('Művelet', 'plus', 'Új beszélgetés', 'Az aktuális ügynökkel', () => newConversationForSelection(), 'Ctrl+N');
  add('Művelet', 'settings', 'Beállítások', 'Szolgáltató, API kulcsok, megjelenés', () => openSettings('model'), 'Ctrl+,');
  add('Művelet', 'download', 'Beszélgetés exportálása', 'Markdown fájlba az adatmappába', () => exportCurrentConversation());
  add('Művelet', 'send', 'Megosztás vagy továbbítás…', 'Szöveg, fájl vagy link küldése a Bitnek és a Byte ügynököknek', () => { if (window.TreeShare) window.TreeShare.openShareModal({ source: 'share' }); });
  add('Művelet', 'users', 'Összehasonlítás', 'Több ügynök válaszol ugyanarra', () => openCompareModal());
  add('Művelet', 'quote', 'Prompt-könyvtár kezelése', 'Mentett promptok szerkesztése, kategóriák, kedvencek', () => openSnippetManager());
  add('Művelet', 'quote', 'Prompt beszúrása', 'Mentett prompt a beírómezőbe', () => openSnippetPicker());
  add('Művelet', 'globe', 'Fordítás', 'Szöveg fordítása a beállított modellel', () => openTranslateModal(), 'Ctrl+Shift+T');
  add('Művelet', 'book', 'Tudásbázis', 'Dokumentumok és keresés', () => togglePanel('knowledge'));
  add('Művelet', 'layers', 'WebPages – saját weboldalak', 'Oldalak, előnézet, közzététel a treeai-app.web.app/pages/ címen', () => togglePanel('pages'));
  add('Művelet', 'note', 'TreeDocs – dokumentumok', 'WYSIWYG dokumentumok (.treedocs), AI, export PDF/Word, közzététel', () => togglePanel('docs'));
  add('Művelet', 'book', 'TreeSlides – diasorok', 'Diasorok (.treeslides): diák, témák, lejátszás, AI, export PDF/PowerPoint', () => togglePanel('slides'));
  add('Művelet', 'globe', 'Böngésző', 'Az ügynök böngészője', () => togglePanel('browser'), 'Ctrl+B');
  add('Művelet', 'note', 'Jegyzetek', 'Jegyzetfüzet', () => togglePanel('notes'), 'Ctrl+J');
  add('Művelet', 'folder', 'Fájlok', 'Munkaterület fájljai', () => togglePanel('files'), 'Ctrl+Shift+F');
  add('Művelet', 'tasks', 'Feladatok', 'Csapatfeladatok és megosztott oldalak', () => togglePanel('tasks'));
  add('Művelet', 'clock', 'Üzemeltetett feladatok', 'Ütemezett futások', () => togglePanel('schedule'));
  add('Művelet', 'image', 'Képfestő', 'Képgenerálás', () => togglePanel('paint'));
  add('Művelet', 'smartphone', 'Távoli elérés', 'Telefon párosítása kóddal vagy QR-rel, fájlok, átjáró', () => togglePanel('remote'));
  add('Művelet', 'book', 'Új tudásbázis', 'Dokumentumtár létrehozása', () => { openPanel('knowledge'); setTimeout(() => { if (typeof openKbNewBaseModal === 'function') openKbNewBaseModal(); }, 120); });
  add('Művelet', 'brain', 'Memória szerkesztése', 'Az aktuális ügynök memóriája', () => { const o = currentOwner(); if (o?.type === 'agent') openMemoryModal(o.agent); else toast('Csapatnál nincs memória.', 'error'); });
  add('Művelet', 'edit', 'Beszélgetés átnevezése', '', () => renameCurrentConversation());

  for (const a of state.agents) {
    add(kindLabel(a.kind), a.kind === 'bit' ? 'sparkles' : 'bot', a.name, a.tagline || (a.kind === 'bit' ? 'Mindenes asszisztens' : 'Önálló munkatárs'), () => selectOwner('agent', a.id), kindLabel(a.kind));
  }
  for (const g of state.groups) {
    const members = (g.members || []).map((id) => agentById(id)?.name).filter(Boolean);
    add('Csapat', 'users', g.name, members.length ? members.join(', ') : 'Nincs tag', () => selectOwner('group', g.id), 'Csapat');
  }
  for (const c of state.conversations) {
    const owner = c.ownerType === 'group' ? groupById(c.ownerId) : agentById(c.ownerId);
    add('Beszélgetés', 'note', c.title || 'Új beszélgetés', owner ? owner.name : '', () => openOwnerConversation(c), c.ownerType === 'group' ? 'Csapat' : kindLabel(owner?.kind));
  }
  for (const n of (state.notes?.notes || [])) {
    add('Jegyzet', 'note', n.title || 'Névtelen jegyzet', String(n.body || '').replace(/[#*_`>\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80), () => openNoteFromPalette(n), 'Jegyzet');
  }
  for (const s of snippetList()) {
    add('Snippet', 'quote', s.title, String(s.text || '').replace(/\s+/g, ' ').slice(0, 80), () => insertIntoComposer(s.text), 'Beszúrás');
  }
  if (!q) return all;
  const words = q.split(/\s+/).filter(Boolean);
  const local = all.filter((it) => {
    const hay = `${it.title} ${it.sub || ''} ${it.group} ${it.hint || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const globalItems = q.length >= 2 ? paletteGlobalItems(q) : [];
  // A globális keresés a jegyzeteket is megtalálja, ezért a helyi jegyzettalálatokat kivesszük, ha már ott vannak.
  const gNotes = new Set(globalItems.filter((it) => it.group === 'Jegyzet').map((it) => it.title));
  const rest = local.filter((it) => !(it.group === 'Jegyzet' && gNotes.has(it.title)));
  return [...globalItems, ...rest];
}

async function openOwnerConversation(c) {
  if (!ownerExists({ type: c.ownerType, id: c.ownerId })) { toast('A beszélgetés ügynöke már nem létezik.', 'error'); return; }
  selectOwner(c.ownerType, c.ownerId, { skipEnsure: true });
  await openConversation(c.id);
}

function openNoteFromPalette(n) {
  if (typeof openPanel !== 'function') return;
  state.notesUI.selectedId = n.id;
  if (state.notesUI.query) state.notesUI.query = '';
  openPanel('notes', { noteId: n.id });
}

function paletteRender() {
  const list = $('#paletteList'); if (!list) return;
  const items = PALETTE.items;
  if (!items.length) {
    const g = PALETTE.global;
    const loading = g && g.loading && g.query === PALETTE.query.trim();
    list.innerHTML = loading
      ? `<div class="palette-empty"><span class="spin">${I('refresh', 15)}</span> Keresés az egész appban…</div>`
      : `<div class="palette-empty">Nincs találat${PALETTE.query ? ` a(z) „${esc(PALETTE.query)}” keresésre` : ''}.</div>`;
    const gi0 = $('#paletteGlobalInfo'); if (gi0) gi0.textContent = loading ? 'Keresés mindenhol…' : '';
    const cnt0 = $('#paletteCount'); if (cnt0) cnt0.textContent = '';
    return;
  }
  let html = ''; let lastGroup = '';
  items.forEach((it, idx) => {
    if (it.group !== lastGroup) { lastGroup = it.group; html += `<div class="palette-group">${esc(it.group)}</div>`; }
    html += `<button type="button" class="palette-item ${idx === PALETTE.index ? 'active' : ''}" data-palette-idx="${idx}">
      <span class="palette-item-ico">${I(it.icon, 15)}</span>
      <span class="palette-item-main"><span class="palette-item-title">${esc(it.title)}</span>${it.sub ? `<span class="palette-item-sub">${esc(it.sub)}</span>` : ''}</span>
      <span class="palette-item-hint">${esc(it.hint || '')}</span>
    </button>`;
  });
  list.innerHTML = html;
  const cnt = $('#paletteCount'); if (cnt) cnt.textContent = `${items.length} találat`;
  const gi = $('#paletteGlobalInfo');
  if (gi) {
    const g = PALETTE.global;
    if (g && g.query === PALETTE.query.trim() && g.counts) gi.textContent = `Mindenhol: ${g.counts.message || 0} üzenet · ${g.counts.note || 0} jegyzet · ${g.counts.fk || 0} fájltudás · ${g.counts.file || 0} fájl · ${g.counts.studio || 0} stúdió`;
    else if (g && g.loading && g.query === PALETTE.query.trim()) gi.textContent = 'Keresés mindenhol…';
    else gi.textContent = '';
  }
  $$('[data-palette-idx]', list).forEach((b) => b.addEventListener('click', () => paletteRun(Number(b.dataset.paletteIdx))));
  const act = $('.palette-item.active', list);
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
}

function paletteRefresh() {
  PALETTE.items = paletteItems();
  if (PALETTE.index >= PALETTE.items.length) PALETTE.index = 0;
  if (PALETTE.index < 0) PALETTE.index = Math.max(0, PALETTE.items.length - 1);
  paletteRender();
}

function paletteRun(idx) {
  const it = PALETTE.items[idx];
  closePalette();
  if (!it) return;
  setTimeout(() => { try { const r = it.action(); if (r && r.catch) r.catch((err) => toast(err.message || String(err), 'error')); } catch (err) { toast(err.message || String(err), 'error'); } }, 30);
}

function openPalette() {
  if (PALETTE.open) { const i = $('#paletteInput'); if (i) i.focus(); return; }
  PALETTE.open = true; PALETTE.query = ''; PALETTE.index = 0;
  clearTimeout(PALETTE.timer); PALETTE.seq++;
  PALETTE.global = { query: '', loading: false, results: [], counts: null, error: '' };
  const root = document.createElement('div');
  root.id = 'paletteRoot';
  root.className = 'palette-backdrop';
  root.innerHTML = `<div class="palette" role="dialog" aria-modal="true" aria-label="Parancspaletta">
    <div class="palette-input-row">${I('search', 17)}<input id="paletteInput" type="text" placeholder="Keress mindenhol: üzenet, jegyzet, fájltudás, fájl – vagy ügynök, művelet…" autocomplete="off" spellcheck="false"><span class="palette-kbd">Esc</span></div>
    <div class="palette-list" id="paletteList"></div>
    <div class="palette-foot"><span><b>↑</b> <b>↓</b> választás</span><span><b>Enter</b> futtatás</span><span><b>Esc</b> bezárás</span><span class="palette-global" id="paletteGlobalInfo"></span><span class="palette-count" id="paletteCount"></span></div>
  </div>`;
  document.body.appendChild(root);
  root.addEventListener('mousedown', (e) => { if (e.target === root) closePalette(); });
  const input = $('#paletteInput');
  input.addEventListener('input', () => { PALETTE.query = input.value; PALETTE.index = 0; paletteRefresh(); paletteScheduleGlobal(input.value); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); PALETTE.index = Math.min(PALETTE.items.length - 1, PALETTE.index + 1); paletteRender(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); PALETTE.index = Math.max(0, PALETTE.index - 1); paletteRender(); }
    else if (e.key === 'Enter') { e.preventDefault(); paletteRun(PALETTE.index); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  });
  paletteRefresh();
  setTimeout(() => safeFocus(input), 30);
}

function closePalette() {
  if (!PALETTE.open) return;
  PALETTE.open = false;
  const root = $('#paletteRoot'); if (root) root.remove();
}

window.TreePalette = { openPalette, closePalette, openSnippetManager, openSnippetPicker, openCompareModal, openEditMessageModal, exportCurrentConversation, insertIntoComposer };
