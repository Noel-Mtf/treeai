'use strict';
/* 0.4.1 – WebPages panel (Oldalak): AI által épített, azonnal elérhető weboldalak.
 * Szakaszok: „Új létrehozás” (a leírt ötlet promptként az éppen nyitott chat beírómezőjébe kerül),
 * „Inspiráció” (kész ötletek, kattintásra a beírómezőbe), „Projektjeim” (állapot, cím, előnézet,
 * közzététel / újraközzététel, visszavonás, megosztás linkkel és QR-kóddal, törlés).
 * A helyi munkamappák a <dataDir>/pages/<pageId>/ alatt vannak, a közzétett oldal a
 * https://treeai-app.web.app/pages/<pageId> címen érhető el (Firestore + Hosting betöltő). */

const PAGES_UI = { pages: [], root: '', siteBase: 'https://treeai-app.web.app', pagesRoute: '/pages/', loaded: false, busy: {}, qr: null, error: '', idea: '', title: '' };

const PAGE_IDEAS = [
  { emoji: '🌱', title: 'Kerti napló', text: 'Egy letisztult, zöld színű oldal a kertészetemnek: bemutatkozás, szolgáltatások (tervezés, ültetés, metszés), árlista kártyákkal, galéria és kapcsolat űrlap. Legyen mobilon is szép, és a fejlécben egy „Ajánlatot kérek” gomb, ami a kapcsolat szakaszra görget.' },
  { emoji: '🍰', title: 'Cukrászda menü', text: 'Egy meleg, krém színű bemutató oldal a cukrászdámnak: torták és sütemények kártyákon fotóhellyel, árakkal, allergén jelöléssel, nyitvatartás, rendelési információk és egy „Rendelés” szakasz telefonszámmal. Szűrő gombok: torták, sütik, vegán.' },
  { emoji: '💼', title: 'Személyes portfólió', text: 'Egy modern, sötét témájú személyes portfólió oldal: rövid bemutatkozás, szolgáltatások, kiemelt projektek kártyákon (leírással, technológiákkal), ügyfélvélemények, idővonal a tapasztalataimról, és kapcsolat szakasz e-mail címmel. Legyen finom animáció a megjelenéskor.' },
  { emoji: '🎉', title: 'Esküvői meghívó', text: 'Egy elegáns esküvői meghívó oldal: a pár neve, dátum és helyszín, visszaszámláló a nagy napig, menetrend (ceremónia, vacsora, buli), helyszín leírás, ajándékötletek, és egy „Jelzem a részvételt” űrlap, ami összefoglalja a választ. Legyen virágos, letisztult, arany és krém színekkel.' },
  { emoji: '🛠️', title: 'Szolgáltatás-árazás', text: 'Egy profi, világos oldal egy kisvállalkozásnak: fejléc, rövid bemutatkozás, három csomag árazási kártyákkal (Alap, Plusz, Prémium) és kiemelt csomaggal, gyakori kérdések lenyíló válaszokkal, vélemények, és kapcsolat szakasz. Legyen világos/sötét téma váltó gomb.' },
  { emoji: '📚', title: 'Tanulási jegyzet', text: 'Egy oldal, ahol egy témában összefoglalt tananyag olvasható: tartalomjegyzék, fejezetek, kiemelt definíciók, példák, egy kis kvíz 5 kérdéssel (pontszámmal a végén) és egy összefoglaló táblázat. A fejlécben keresőmező, ami a szövegben keres.' },
  { emoji: '🎮', title: 'Kis böngészős játék', text: 'Egy egyszerű, mégis szórakoztató böngészős játék egyetlen oldalon: a játékos egy karaktert irányít nyilakkal vagy érintéssel, akadályokat kerül, pontot gyűjt, van nehézségi szint, rekord mentése és újraindítás. Legyen szép grafikája, hangulat és mobilos vezérlés.' },
  { emoji: '📰', title: 'Esemény oldal', text: 'Egy esemény bemutató oldala: cím, dátum, helyszín, rövid leírás, program idővonal, előadók kártyákon, jegyárak és egy „Jelentkezem” űrlap, ami összefoglalja a jelentkezést. Legyen lendületes, színes, és a visszaszámláló mutassa, mennyi van még hátra.' }
];

function pagesView() { return ui.panelViews.pages || null; }

function pagesPromptText(idea, title) {
  const t = String(title || '').trim();
  const d = String(idea || '').trim();
  const parts = ['Készíts egy weboldalt a WebPages stúdióval.'];
  if (t) parts.push(`Az oldal neve: „${t}”.`);
  if (d) parts.push(`A kérés: ${d}`);
  parts.push('A create_page eszközzel hozd létre a projektet, a write_file eszközzel írd meg az index.html-t és a hozzá tartozó fájlokat (stílus, script, képek a munkamappában, relatív hivatkozásokkal), majd a publish_page eszközzel tedd közzé. Előtte a preview_file eszközzel nézd meg, hogy rendben betölt-e. A végén add meg a nyilvános címet.');
  return parts.join(' ');
}

/* A prompt beírása az éppen megnyitott chat beírómezőjébe (vagy azonnali elküldés). */
function pagesPutPrompt(text, { send = false } = {}) {
  const t = String(text || '').trim();
  if (!t) { toast('Előbb írd le, milyen oldalt szeretnél.', 'error'); return; }
  const convId = state.convId;
  if (!convId || !state.conversation) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const prev = ui.drafts.get(convId) || '';
  if (send) {
    if (typeof sendCurrentText !== 'function') { toast('Most nem küldhető el az üzenet.', 'error'); return; }
    Promise.resolve(sendCurrentText(t)).then(() => {
      // a sendCurrentText törli a piszkozatot – a korábbi szöveget visszatesszük
      if (prev && !ui.drafts.get(convId)) {
        ui.drafts.set(convId, prev);
        if (state.convId === convId && typeof renderComposer === 'function') renderComposer();
      }
    }).catch(() => {});
    toast('A kérés elküldve a chatnek – az AI építi az oldalt.', 'ok');
    return;
  }
  const draft = (prev ? prev.replace(/\s+$/, '') + '\n\n' : '') + t;
  ui.drafts.set(convId, draft);
  if (typeof renderComposer === 'function') renderComposer();
  const ta = $('#composerInput');
  if (ta) {
    ta.value = draft;
    try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ }
  }
  if (typeof autosizeComposer === 'function') autosizeComposer();
  if (typeof updateSendBtn === 'function') updateSendBtn();
  if (typeof updateTokenEst === 'function') updateTokenEst();
  toast('A prompt bekerült a chat beírómezőjébe – elküldheted az Enterrel.', 'ok');
}

function buildPagesShell(container) {
  container.innerHTML = `
    <div class="pages-shell">
      <div class="pages-head">
        <div class="pages-head-text">
          <div class="pages-title">${I('globe', 15)} WebPages – saját weboldalak</div>
          <div class="pages-sub">Az AI valódi, többfájlos weboldalt épít a gépeden egy munkamappába. Előnézetben azonnal megnézheted, és egy kattintással közzéteheted a <b>treeai-app.web.app/pages/…</b> címen. A közzétett oldal statikus, bárki megnyithatja a linket.</div>
        </div>
      </div>
      <div class="pages-new">
        <div class="pages-sec-title">${I('sparkles', 13)} Új létrehozás</div>
        <textarea id="pgIdea" class="input pages-idea" rows="3" placeholder="Írd le, milyen oldalt szeretnél… pl. „Egy letisztult oldal a kertészetemnek: bemutatkozás, szolgáltatások, árlista, kapcsolat.”"></textarea>
        <div class="pages-new-row">
          <input id="pgTitle" class="input pages-title-input" type="text" placeholder="Az oldal neve (opcionális)" autocomplete="off">
          <button class="btn btn-primary btn-sm" id="pgCreateBtn" title="A prompt bekerül az éppen megnyitott chat beírómezőjébe">${I('send', 13)} Beírás a chatbe</button>
          <button class="btn btn-soft btn-sm" id="pgCreateSend" title="Azonnal elküldi a most nyitott chatnek">Küldés most</button>
        </div>
        <div class="pages-new-hint">A gomb az éppen megnyitott chat beírómezőjébe teszi a promptot – elküldés előtt még módosíthatod. A chatből is indítható: elég annyit írni, hogy „Készíts egy weboldalt…”</div>
      </div>
      <div class="pages-ideas">
        <div class="pages-sec-title">${I('star', 13)} Inspiráció <span class="pages-sec-hint">kattints egy ötletre – bekerül a fenti mezőbe</span></div>
        <div class="pages-idea-grid">
          ${PAGE_IDEAS.map((it, i) => `<button type="button" class="pages-idea-card" data-pg-idea="${i}" title="${esc(it.text)}">
            <span class="pages-idea-emoji">${esc(it.emoji)}</span>
            <span class="pages-idea-name">${esc(it.title)}</span>
          </button>`).join('')}
        </div>
      </div>
      <div class="pages-list-sec">
        <div class="pages-sec-title">${I('layers', 13)} Projektjeim <span class="pages-count" id="pgCount"></span></div>
        <div id="pgList" class="pages-list"></div>
      </div>
    </div>`;

  const v = container;
  const idea = v.querySelector('#pgIdea');
  const title = v.querySelector('#pgTitle');
  idea.value = PAGES_UI.idea || '';
  title.value = PAGES_UI.title || '';
  idea.addEventListener('input', () => { PAGES_UI.idea = idea.value; });
  title.addEventListener('input', () => { PAGES_UI.title = title.value; });
  v.querySelector('#pgCreateBtn').addEventListener('click', () => {
    PAGES_UI.idea = idea.value; PAGES_UI.title = title.value;
    pagesPutPrompt(pagesPromptText(idea.value, title.value), { send: false });
  });
  v.querySelector('#pgCreateSend').addEventListener('click', () => {
    PAGES_UI.idea = idea.value; PAGES_UI.title = title.value;
    pagesPutPrompt(pagesPromptText(idea.value, title.value), { send: true });
  });
  v.addEventListener('click', (e) => {
    const ic = e.target.closest('[data-pg-idea]');
    if (ic) {
      const it = PAGE_IDEAS[Number(ic.dataset.pgIdea)];
      if (!it) return;
      PAGES_UI.idea = it.text; PAGES_UI.title = it.title;
      const a = v.querySelector('#pgIdea'); const b = v.querySelector('#pgTitle');
      if (a) { a.value = it.text; a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (_) { /* ignore */ } }
      if (b) b.value = it.title;
      $$('.pages-idea-card', v).forEach((el) => el.classList.toggle('active', el === ic));
      return;
    }
    const btn = e.target.closest('[data-pg-act]');
    if (btn) { onPagesAction(btn.dataset.pgAct, btn.dataset.id, btn); }
  });
}

function activatePagesForPanel() {
  refreshPages().then(renderPagesPanel).catch(() => renderPagesPanel());
  renderPagesPanel();
}

async function refreshPages() {
  try {
    const res = await inv('pages:state');
    if (res && res.ok) {
      // 0.4.3: a Játékok stúdió közzétett játékai (kind:'game') a Játékok panelen vannak, nem itt.
      PAGES_UI.pages = (Array.isArray(res.pages) ? res.pages : []).filter((p) => String((p && p.kind) || '') !== 'game');
      PAGES_UI.root = res.root || '';
      PAGES_UI.siteBase = res.siteBase || PAGES_UI.siteBase;
      PAGES_UI.pagesRoute = res.pagesRoute || PAGES_UI.pagesRoute;
      PAGES_UI.loaded = true;
      PAGES_UI.error = '';
    } else if (res && res.error) {
      PAGES_UI.error = res.error;
    }
  } catch (err) {
    PAGES_UI.error = (err && err.message) || String(err);
  }
  return PAGES_UI.pages;
}

function fmtPageBytes(n) {
  const v = Number(n) || 0;
  if (!v) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}
function fmtPageTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}.`;
}
function pageQrSvg(text, size = 168) {
  if (typeof qrcode !== 'function' || !text) return '';
  try {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    const quiet = 2;
    const total = n + quiet * 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Az oldal QR-kódja"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#161512"/></svg>`;
  } catch (_) { return ''; }
}

function pageCardHtml(p) {
  const busy = !!PAGES_UI.busy[p.id];
  const pub = !!p.published;
  const url = pub ? (p.url || (PAGES_UI.siteBase + PAGES_UI.pagesRoute + p.id)) : '';
  const meta = [];
  meta.push(pub ? `v${p.version || 1}` : 'piszkozat');
  if (p.size) meta.push(fmtPageBytes(p.size));
  if (pub && p.chunks) meta.push(`${p.chunks} darab`);
  if (p.updatedAt) meta.push(`frissítve ${fmtPageTime(p.updatedAt)}`);
  const qrOpen = PAGES_UI.qr === p.id && pub;
  return `<div class="pgcard${pub ? ' published' : ''}${busy ? ' busy' : ''}" data-page-id="${esc(p.id)}">
    <div class="pgcard-head">
      <div class="pgcard-title">
        <span class="pgcard-name">${esc(p.title || 'Névtelen oldal')}</span>
        <span class="pgbadge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
      </div>
      <div class="pgcard-meta"><code>${esc(p.id)}</code>${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}${p.exists === false ? ' · a mappa hiányzik' : ''}</div>
    </div>
    ${p.description ? `<div class="pgcard-desc">${esc(p.description)}</div>` : ''}
    ${pub ? `<div class="pgcard-url"><a href="${esc(url)}" target="_blank" rel="noreferrer" title="Megnyitás a böngészőben">${esc(url)}</a></div>` : ''}
    ${qrOpen ? `<div class="pgcard-qr"><div class="pgcard-qr-code">${pageQrSvg(url, 168)}</div><div class="pgcard-qr-text"><b>Megosztás QR-kóddal</b><span>Olvasd be telefonnal, és megnyílik az oldal.</span><code>${esc(url)}</code></div></div>` : ''}
    <div class="pgcard-actions">
      ${pub ? `<button class="btn btn-primary btn-sm" data-pg-act="open" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''} title="Az oldal megnyitása a rendszer böngészőjében">${I('external', 13)} Megnyitás</button>` : ''}
      <button class="btn btn-soft btn-sm" data-pg-act="preview" data-id="${esc(p.id)}" ${busy || p.exists === false ? 'disabled' : ''} title="Helyi előnézet a beépített böngészőben">${I('eye', 13)} Előnézet</button>
      <button class="btn ${pub ? 'btn-soft' : 'btn-primary'} btn-sm" data-pg-act="publish" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''} title="${pub ? 'A munkamappa fájljaiból új csomag készül, és felülírja a közzétett oldalt' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${I('refresh', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}</button>
      ${pub ? `<button class="btn btn-soft btn-sm" data-pg-act="unpublish" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''} title="Az oldal eltűnik a nyilvános címről, a munkamappa megmarad">Visszavonás</button>` : ''}
      ${pub ? `<button class="btn btn-soft btn-sm" data-pg-act="copy" data-id="${esc(p.id)}" title="A nyilvános link a vágólapra kerül">${I('copy', 13)} Link</button>` : ''}
      ${pub ? `<button class="btn btn-soft btn-sm${qrOpen ? ' active' : ''}" data-pg-act="qr" data-id="${esc(p.id)}" title="Megosztás QR-kóddal">${I('qr', 13)} QR</button>` : ''}
      <button class="btn btn-ghost btn-sm" data-pg-act="folder" data-id="${esc(p.id)}" ${p.exists === false ? 'disabled' : ''} title="A munkamappa megnyitása az Intézőben">${I('folder', 13)} Mappa</button>
      <button class="btn btn-ghost btn-sm danger" data-pg-act="delete" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''} title="Az oldal és a munkamappa törlése">${I('trash', 13)} Törlés</button>
    </div>
  </div>`;
}

function renderPagesPanel() {
  const v = pagesView(); if (!v) return;
  const list = v.querySelector('#pgList'); if (!list) return;
  const count = v.querySelector('#pgCount');
  const pages = PAGES_UI.pages || [];
  if (count) count.textContent = pages.length ? `${pages.length} oldal · ${pages.filter((p) => p.published).length} közzétéve` : '';
  if (PAGES_UI.error) {
    list.innerHTML = `<div class="pages-empty"><div class="pages-empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni az oldalakat</strong><span>${esc(PAGES_UI.error)}</span><button class="btn btn-soft btn-sm" data-pg-act="reload">Újrapróbálás</button></div>`;
    return;
  }
  if (!pages.length) {
    list.innerHTML = `<div class="pages-empty"><div class="pages-empty-ico">${I('globe', 26)}</div><strong>Még nincs weboldalad</strong><span>Írj le egy ötletet fent, vagy válassz az inspirációból – az AI elkészíti a munkamappában, te pedig egy kattintással közzéteheted.</span></div>`;
    return;
  }
  list.innerHTML = pages.map(pageCardHtml).join('');
}

async function onPagesAction(act, id, btn) {
  if (act === 'reload') { await refreshPages(); renderPagesPanel(); return; }
  const p = (PAGES_UI.pages || []).find((x) => x.id === id);
  if (!p && act !== 'reload') return;
  const v = pagesView();
  if (act === 'qr') { PAGES_UI.qr = PAGES_UI.qr === id ? null : id; renderPagesPanel(); return; }
  if (act === 'copy') {
    const url = p.url || (PAGES_UI.siteBase + PAGES_UI.pagesRoute + p.id);
    const ok = typeof copyText === 'function' ? await copyText(url) : false;
    toast(ok ? `A link a vágólapra került: ${url}` : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
    return;
  }
  if (act === 'open') {
    const res = await inv('pages:openUrl', { id });
    if (!res || !res.ok) toast((res && res.error) || 'Az oldal megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'preview') {
    if (btn) btn.disabled = true;
    const res = await inv('pages:preview', { id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.url) { toast((res && res.error) || 'Az előnézet nem nyílt meg.', 'error'); return; }
    if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
    else inv('preview:openExternal', { url: res.url });
    return;
  }
  if (act === 'folder') {
    const res = await inv('pages:openFolder', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A mappa megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'delete') {
    const ok = await confirmDialog({
      title: 'Weboldal törlése',
      message: `Biztosan törlöd a(z) „${p.title}” oldalt (${p.id})? A munkamappa a fájljaival és${p.published ? ' a közzétett változat is' : ' a helyi adatok'} véglegesen törlődnek.`,
      confirmLabel: 'Törlés', danger: true
    });
    if (!ok) return;
    PAGES_UI.busy[id] = true; renderPagesPanel();
    const res = await inv('pages:delete', { id });
    delete PAGES_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); renderPagesPanel(); return; }
    if (res.remoteOk === false && res.remoteError) toast(`A helyi mappa törölve, de a közzétett változat megmaradt: ${res.remoteError}`, 'error');
    else toast(`A(z) „${p.title}” oldal törölve.`, 'ok');
    if (PAGES_UI.qr === id) PAGES_UI.qr = null;
    await refreshPages(); renderPagesPanel();
    if (state.panel.open && state.panel.tab === 'pages') renderPanelHeader();
    return;
  }
  if (act === 'publish' || act === 'unpublish') {
    PAGES_UI.busy[id] = true; renderPagesPanel();
    const res = await inv(act === 'publish' ? 'pages:publish' : 'pages:unpublish', { id });
    delete PAGES_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || (act === 'publish' ? 'A közzététel nem sikerült.' : 'A visszavonás nem sikerült.'), 'error');
      renderPagesPanel();
      return;
    }
    if (act === 'publish') {
      toast(`Közzétéve: ${(res.page && res.page.url) || res.url || ''}`, 'ok');
      if (res.page && res.page.published) { /* a frissített lista a válaszból is jön */ }
    } else {
      toast(`A(z) „${p.title}” oldal közzététele visszavonva – a munkamappa megmaradt.`, 'ok');
      if (PAGES_UI.qr === id) PAGES_UI.qr = null;
    }
    await refreshPages(); renderPagesPanel();
    if (state.panel.open && state.panel.tab === 'pages') renderPanelHeader();
    return;
  }
}

/* A főfolyamatból érkező pages:changed esemény (AI-eszköz, másik ablak, közzététel). */
window.__pagesChanged = () => {
  refreshPages().then(() => {
    if (state.panel.open && state.panel.tab === 'pages') { renderPagesPanel(); renderPanelHeader(); }
  }).catch(() => {});
};
