'use strict';
/* 0.4.2 – TreeDocs (.treedocs) és TreeSlides (.treeslides) stúdió.
 * Közös panel (a bal oldali sávból és a jobb panelről is elérhető):
 *   - „Új létrehozás”: a leírt ötlet promptként az éppen nyitott chat beírómezőjébe kerül (vagy azonnal elmegy),
 *   - „Inspiráció”: kész ötletek, kattintásra a beírómezőbe,
 *   - saját dokumentumok / diasorok: állapot (piszkozat / közzétéve), megnyitás, lejátszás, közzététel,
 *     visszavonás, link másolása, megnyitás a weben, sablon, duplikálás, törlés,
 *   - sablonok: beépített és saját (az AI is tud sablont készíteni),
 *   - titkosított felhőszinkron a treeaiNotes/{syncId}/docs gyűjteményben (ugyanaz a kód, mint a jegyzeteknél).
 * A TreeDocs WYSIWYG szerkesztő és a TreeSlides szerkesztő + lejátszó a fájl alsóbb szakaszaiban van. */

const STUDIOS_UI = {
  docs: [], slides: [], themes: [], templates: { docs: [], slides: [] }, root: '', loaded: false, error: '',
  sync: { enabled: false, hasCode: false, lastSyncAt: 0, lastError: '', syncing: false },
  d: { id: '', rec: null, dirty: false, saving: false, busy: false, aiBusy: false, timer: null, rev: 0, again: false, idea: '', title: '', search: '', showTpl: false, savedAt: 0, selRange: null, docPanel: '', findIdx: -1, dark: false, dict: null },
  s: { id: '', rec: null, dirty: false, saving: false, busy: false, aiBusy: false, timer: null, rev: 0, again: false, idea: '', title: '', search: '', showTpl: false, savedAt: 0, selRange: null, cur: 0, deckPrompt: '', deckCount: 6, instr: '', player: { on: false, i: 0, notes: false, timerOn: false, t0: 0, elapsed: 0, tick: null } }
};

const DOC_IDEAS = [
  { emoji: '✉️', title: 'Üzleti levél', text: 'Írj egy udvarias, hivatalos üzleti levelet egy megbeszélés időpontjának egyeztetéséről: megszólítás, rövid bevezető, két lehetséges időpont, zárás aláírással. Legyen a levél tetején a címzett és a dátum, a végén a feladó neve.' },
  { emoji: '🗒️', title: 'Megbeszélés-jegyzet', text: 'Készíts egy megbeszélés-jegyzetet: napirend felsorolással, a megbeszélés összefoglalója, döntések, feladatok táblázatban (feladat, felelős, határidő), és a következő lépések.' },
  { emoji: '📊', title: 'Jelentés', text: 'Írj egy rövid, igényes negyedéves jelentést: vezetői összefoglaló, eredmények felsorolással, egy táblázat a fontos számokkal, kockázatok és a következő negyedév céljai. Legyen tartalomjegyzék is.' },
  { emoji: '📚', title: 'Tanulmányi jegyzet', text: 'Készíts egy tanulmányi jegyzetet egy általam megadott témából: definíciók, miért fontos, kulcsfogalmak felsorolással, egy egyszerű példa, összefoglaló táblázat és öt ellenőrző kérdés a végén.' },
  { emoji: '🍲', title: 'Recept', text: 'Írj egy részletes receptet: hozzávalók felsorolással, elkészítés számozott lépésekkel, tippek és változatok, valamint egy táblázat az elkészítési időről és az adagokról.' },
  { emoji: '🚀', title: 'Termékleírás', text: 'Készíts egy meggyőző termékleírást: rövid címsor, miért jó ez a termék, fő jellemzők felsorolással, kinek ajánlott, és egy záró bekezdés a vásárlásról.' }
];

const SLIDE_IDEAS = [
  { emoji: '🎤', title: 'Bemutató', text: 'Készíts egy 8 diás bemutatót a vállalkozásomról: cím dia, küldetés, szolgáltatások felsorolással, egy diagram a szolgáltatások arányáról, ügyfeleink, eredmények számokban, egy ügyfélvélemény idézetben, és záró dia elérhetőséggel.' },
  { emoji: '📈', title: 'Éves jelentés', text: 'Készíts egy 10 diás éves jelentést: cím dia, főbb eredmények, árbevétel alakulása vonaldiagramon, költségek megoszlása kördiagramon, mérföldkövek táblázatban, kockázatok, következő évi tervek és zárás.' },
  { emoji: '🎓', title: 'Óra', text: 'Készíts egy 7 diás tanórai diasort a víz körforgásáról: cím dia, mi a körforgás, a folyamat lépései felsorolással, egy egyszerű ábra/kép, kulcsszavak, rövid kvíz 3 kérdéssel, házi feladat.' },
  { emoji: '💡', title: 'Startup pitch', text: 'Készíts egy 10 diás startup bemutatót (pitch deck): probléma, megoldás, miért most, piac mérete diagramon, üzleti modell, termék, versenyelőny, csapat, pénzügyi előrejelzés, ajánlat/kérés.' },
  { emoji: '🧑‍🍳', title: 'Workshop', text: 'Készíts egy 8 diás workshop diasort a csapatmunka alapjairól: cím dia, miért fontos, a jó csapat ismérvei, egy gyakorlat lépései, időbeosztás táblázatban, tippek, összefoglaló, kérdések.' },
  { emoji: '🌱', title: 'Környezet', text: 'Készíts egy 7 diás diasort a fenntarthatóságról: miért fontos, a legnagyobb kihívások, mit tehetünk otthon felsorolással, egy diagram a kibocsátás csökkenéséről, egy idézet, záró gondolat.' }
];

function stKind(kind) { return kind === 'slides' ? 'slides' : 'docs'; }
function stSt(kind) { return stKind(kind) === 'slides' ? STUDIOS_UI.s : STUDIOS_UI.d; }
function stView(kind) { return ui.panelViews[stKind(kind)] || null; }
function stPrefix(kind) { return stKind(kind) === 'slides' ? 'stSlide' : 'stDoc'; }
function stTheme(id) {
  const list = STUDIOS_UI.themes || [];
  return list.find((t) => t.id === id) || list[0] || { id: 'forest', name: 'Erdő', bg: '#0f1f18', fg: '#f2f7f3', accent: '#57c98a', accent2: '#f2c14e', font: 'Inter, Segoe UI, sans-serif', titleFont: 'Georgia, serif' };
}

function stPromptText(kind, idea, title) {
  const k = stKind(kind);
  const t = String(title || '').trim();
  const d = String(idea || '').trim();
  const parts = [k === 'slides' ? 'Készíts egy diasort a TreeSlides stúdióval.' : 'Készíts egy dokumentumot a TreeDocs stúdióval.'];
  if (t) parts.push(k === 'slides' ? `A diasor címe: „${t}”.` : `A dokumentum címe: „${t}”.`);
  if (d) parts.push(`A kérés: ${d}`);
  parts.push(k === 'slides'
    ? 'A tree_slides_create eszközzel hozd létre a diasort, majd a tree_slides_edit eszközzel állítsd össze a diákat (cím, felsorolás, kép, diagram, táblázat, idézet, kód, két oszlop), a tree_slides_ai eszközzel készíts diákat, előadói jegyzetet vagy képet. A végén a tree_slides_publish eszközzel tedd közzé, és add meg a nyilvános címet.'
    : 'A tree_docs_create eszközzel hozd létre a dokumentumot, a tree_docs_edit eszközzel írd meg a tartalmát (címsorok, bekezdések, listák, táblázat, kép, link), a tree_docs_ai eszközzel segítsd a fogalmazást. A végén a tree_docs_publish eszközzel tedd közzé, és add meg a nyilvános címet.');
  return parts.join(' ');
}

/* A prompt beírása az éppen megnyitott chat beírómezőjébe (vagy azonnali elküldés) – ugyanaz, mint a WebPages-nél. */
function stPutPrompt(text, opts = {}) {
  const t = String(text || '').trim();
  if (!t) { toast('Előbb írd le, miről szóljon.', 'error'); return; }
  if (typeof pagesPutPrompt === 'function') { pagesPutPrompt(t, opts || {}); return; }
  const convId = state.convId;
  if (!convId || !state.conversation) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const prev = ui.drafts.get(convId) || '';
  const draft = (prev ? prev.replace(/\s+$/, '') + '\n\n' : '') + t;
  ui.drafts.set(convId, draft);
  if (typeof renderComposer === 'function') renderComposer();
  const ta = $('#composerInput');
  if (ta) { ta.value = draft; try { ta.focus(); } catch (_) { /* ignore */ } }
  toast('A prompt bekerült a chat beírómezőjébe – elküldheted az Enterrel.', 'ok');
}

async function refreshStudios() {
  try {
    const [st, sy] = await Promise.all([inv('studios:state'), inv('docsSync:status')]);
    if (st && st.ok) {
      STUDIOS_UI.docs = Array.isArray(st.docs) ? st.docs : [];
      STUDIOS_UI.slides = Array.isArray(st.slides) ? st.slides : [];
      if (Array.isArray(st.themes) && st.themes.length) STUDIOS_UI.themes = st.themes;
      if (st.templates && typeof st.templates === 'object') STUDIOS_UI.templates = { docs: st.templates.docs || [], slides: st.templates.slides || [] };
      STUDIOS_UI.root = st.root || '';
      STUDIOS_UI.loaded = true;
      STUDIOS_UI.error = '';
    } else if (st && st.error) {
      STUDIOS_UI.error = st.error;
    }
    if (sy && sy.ok && sy.status) STUDIOS_UI.sync = { ...STUDIOS_UI.sync, ...sy.status };
  } catch (err) {
    STUDIOS_UI.error = (err && err.message) || String(err);
  }
  return STUDIOS_UI;
}

/* ------------------------------ szinkronsáv ------------------------------ */
function stSyncBarHtml() {
  return `<div class="notes-sync-bar trs-sync-bar"><span class="notes-sync-dot"></span><span class="notes-sync-text">Felhőszinkron kikapcsolva</span><button class="icon-btn sm" data-st-act="sync" title="Dokumentum-szinkron most / beállítás">${I('refresh', 13)}</button></div>`;
}
function renderStSyncBar() {
  const s = STUDIOS_UI.sync || {};
  const ready = !!s.enabled && !!s.hasCode;
  let text = 'Felhőszinkron kikapcsolva';
  let dot = '';
  if (ready) {
    if (s.syncing) { text = 'Szinkron folyamatban…'; dot = 'ok'; }
    else if (s.lastError) { text = 'Szinkronhiba – nézd meg a beállításokat'; dot = 'err'; }
    else if (s.lastSyncAt) { text = 'Szinkron: ' + timeShort(new Date(Number(s.lastSyncAt)).toISOString()) + (Number(s.lastConflicts) ? ` · ${Number(s.lastConflicts)} ütközési másolat` : ''); dot = 'ok'; }
    else { text = 'Még nem volt szinkron'; }
  } else if (s.enabled && !s.hasCode) { text = 'Add meg a szinkronkódot'; }
  for (const k of ['docs', 'slides']) {
    const v = stView(k); if (!v) continue;
    const bar = v.querySelector('.trs-sync-bar'); if (!bar) continue;
    bar.innerHTML = `<span class="notes-sync-dot ${dot}"></span><span class="notes-sync-text ${dot === 'err' ? 'err' : ''}" title="${esc(s.lastError || text)}">${esc(text)}</span><button class="icon-btn sm" data-st-act="sync" title="${ready ? 'Dokumentum-szinkron most' : 'Felhőszinkron beállítása'}">${I(ready ? 'refresh' : 'settings', 13)}</button>`;
  }
}
async function stSyncNow(btn) {
  const s = STUDIOS_UI.sync || {};
  const ready = !!s.enabled && !!s.hasCode;
  if (!ready) {
    if (typeof openSettings === 'function') openSettings('data');
    toast('A felhőszinkront és a szinkronkódot a Beállításokban lehet beállítani.', '');
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await inv('docsSync:now');
    if (res && res.status) STUDIOS_UI.sync = { ...STUDIOS_UI.sync, ...res.status };
    if (res && res.ok) {
      if (res.pushed || res.pulled || res.removed) toast(`Dokumentum-szinkron kész: felküldve ${res.pushed || 0}, letöltve ${res.pulled || 0}, törölve ${res.removed || 0}.` + (res.conflicts ? ` Ütközés: ${res.conflicts} dokumentum mindkét változata megmaradt – „(ütközés – másik eszköz)” néven.` : ''), 'ok');
      else toast('A dokumentumok már szinkronban vannak.');
    } else {
      toast((res && (res.error || (res.status && res.status.lastError))) || 'A szinkron nem sikerült.', 'error');
    }
    await refreshStudios();
    renderStList('docs'); renderStList('slides'); renderStSyncBar();
    for (const k of ['docs', 'slides']) {
      const st = stSt(k);
      if (st.id && st.rec && !st.dirty && !st.saving) await stReloadOpen(k);
    }
    renderPanelHeader();
  } finally {
    if (btn) btn.disabled = false;
    renderStSyncBar();
  }
}

/* ------------------------------ listák, sablonok ------------------------------ */
function stCardHtml(kind, r) {
  const k = stKind(kind); const isSlides = k === 'slides';
  const pub = !!r.published; const url = r.url || '';
  const meta = [pub ? `v${r.version || 1}` : 'piszkozat'];
  if (isSlides) {
    meta.push(`${Number(r.slideCount) || 0} dia`);
    const th = stTheme(r.themeId);
    if (th && th.name) meta.push(th.name);
  } else if (r.words) meta.push(`${r.words} szó`);
  if (r.size) meta.push(fmtPageBytes(r.size));
  if (r.updatedAt) meta.push(`frissítve ${fmtPageTime(r.updatedAt)}`);
  const desc = isSlides ? (r.firstTitle || '') : (r.excerpt || '');
  const name = r.title || (isSlides ? 'Névtelen diasor' : 'Névtelen dokumentum');
  return `<div class="trs-card${pub ? ' published' : ''}" data-st-card data-id="${esc(r.id)}">
    <div class="trs-card-head">
      <div class="trs-card-title">
        <span class="trs-card-name">${esc(name)}</span>
        <span class="trs-badge ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
      </div>
      <div class="trs-card-meta"><code>${esc(r.id)}</code>${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}</div>
    </div>
    ${desc ? `<div class="trs-card-desc">${esc(desc)}</div>` : ''}
    ${pub && url ? `<div class="trs-card-url"><a href="${esc(url)}" target="_blank" rel="noreferrer" title="Megnyitás a böngészőben">${esc(url)}</a></div>` : ''}
    <div class="trs-card-actions">
      <button class="btn ${pub ? 'btn-primary' : 'btn-soft'} btn-sm" data-st-act="open" data-id="${esc(r.id)}" title="${isSlides ? 'A diasor megnyitása szerkesztésre' : 'A dokumentum megnyitása szerkesztésre'}">${I('edit', 13)} ${isSlides ? 'Szerkesztés' : 'Megnyitás'}</button>
      ${isSlides ? `<button class="btn btn-soft btn-sm" data-st-act="play" data-id="${esc(r.id)}" title="Lejátszás teljes képernyőn">${I('play', 13)} Lejátszás</button>` : ''}
      <button class="btn ${pub ? 'btn-soft' : 'btn-primary'} btn-sm" data-st-act="publish" data-id="${esc(r.id)}" title="${pub ? 'Újraközzététel: a mostani tartalom felülírja a közzétett változatot' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${I('globe', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}</button>
      ${pub ? `<button class="btn btn-soft btn-sm" data-st-act="unpublish" data-id="${esc(r.id)}" title="A közzététel visszavonása – a helyi fájl megmarad">Visszavonás</button>` : ''}
      ${pub ? `<button class="btn btn-soft btn-sm" data-st-act="copy" data-id="${esc(r.id)}" data-url="${esc(url)}" title="A nyilvános link a vágólapra kerül">${I('copy', 13)} Link</button>` : ''}
      ${pub ? `<button class="btn btn-soft btn-sm" data-st-act="openweb" data-id="${esc(r.id)}" title="Megnyitás a rendszer böngészőjében">${I('external', 13)} Web</button>` : ''}
      <button class="btn btn-soft btn-sm" data-st-act="save-template" data-id="${esc(r.id)}" title="Sablon mentése ebből a ${isSlides ? 'diasorból' : 'dokumentumból'}">${I('book', 13)} Sablon</button>
      <button class="btn btn-ghost btn-sm" data-st-act="duplicate" data-id="${esc(r.id)}" title="Másolat készítése">${I('copy', 13)} Duplikálás</button>
      <button class="btn btn-ghost btn-sm danger" data-st-act="delete" data-id="${esc(r.id)}" title="${isSlides ? 'A diasor' : 'A dokumentum'} törlése">${I('trash', 13)} Törlés</button>
    </div>
  </div>`;
}

function stFiltered(kind) {
  const k = stKind(kind); const st = stSt(k);
  const all = (k === 'slides' ? STUDIOS_UI.slides : STUDIOS_UI.docs) || [];
  const q = String(st.search || '').trim().toLowerCase();
  if (!q) return all.slice();
  return all.filter((r) => [r.title, r.id, r.excerpt, r.firstTitle, r.url].filter(Boolean).join(' ').toLowerCase().includes(q));
}

function renderStList(kind) {
  const k = stKind(kind); const v = stView(k); if (!v) return;
  const P = stPrefix(k);
  const list = v.querySelector(`#${P}List`); if (!list) return;
  const count = v.querySelector(`#${P}Count`);
  const all = (k === 'slides' ? STUDIOS_UI.slides : STUDIOS_UI.docs) || [];
  const items = stFiltered(k);
  const noun = k === 'slides' ? 'diasor' : 'dokumentum';
  if (count) count.textContent = all.length ? `${all.length} ${noun} · ${all.filter((p) => p.published).length} közzétéve` : '';
  if (STUDIOS_UI.error) {
    list.innerHTML = `<div class="trs-empty"><div class="trs-empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni a ${noun}okat</strong><span>${esc(STUDIOS_UI.error)}</span><button class="btn btn-soft btn-sm" data-st-act="reload">Újrapróbálás</button></div>`;
    return;
  }
  if (!all.length) {
    list.innerHTML = `<div class="trs-empty"><div class="trs-empty-ico">${I(k === 'slides' ? 'layers' : 'note', 26)}</div><strong>Még nincs ${k === 'slides' ? 'diasorod' : 'dokumentumod'}</strong><span>Írj le egy ötletet fent, vagy válassz az inspirációból – az AI elkészíti, te pedig itt szerkesztheted és közzéteheted. A „Megnyitás” gombbal saját ${k === 'slides' ? '.treeslides' : '.treedocs'} fájlt is beolvashatsz.</span></div>`;
    return;
  }
  if (!items.length) {
    list.innerHTML = `<div class="trs-empty small">Nincs találat a(z) „${esc(st.search)}” keresésre.</div>`;
    return;
  }
  list.innerHTML = items.map((r) => stCardHtml(k, r)).join('');
}

function renderStTpl(kind) {
  const k = stKind(kind); const v = stView(k); if (!v) return;
  const P = stPrefix(k);
  const box = v.querySelector(`#${P}TplBox`); if (!box) return;
  const st = stSt(k);
  box.hidden = !st.showTpl;
  if (!st.showTpl) { box.innerHTML = ''; return; }
  const tpls = (STUDIOS_UI.templates && STUDIOS_UI.templates[k]) || [];
  box.innerHTML = `<div class="trs-tpl-head"><span>${I('layers', 13)} Sablonok</span><span class="trs-tpl-hint">Kattints egy sablonra: abból új ${k === 'slides' ? 'diasor' : 'dokumentum'} készül. Saját sablont a szerkesztő „Sablon” gombjával menthetsz.</span></div>
    <div class="trs-tpl-list">${tpls.length ? tpls.map((t) => `<div class="trs-tpl-item">
      <button type="button" class="trs-tpl-btn" data-st-act="use-tpl" data-id="${esc(t.id)}" title="${esc(t.description || t.name)}">
        <span class="trs-tpl-name">${esc(t.name)}</span>
        <span class="trs-tpl-meta">${t.builtin ? 'beépített' : 'saját'}${t.description ? ' · ' + esc(t.description) : ''}</span>
      </button>
      ${t.builtin ? '' : `<button type="button" class="icon-btn sm" data-st-act="del-tpl" data-id="${esc(t.id)}" title="A sablon törlése">${I('trash', 13)}</button>`}
    </div>`).join('') : '<div class="trs-empty small">Még nincs sablon.</div>'}</div>`;
}

/* ------------------------------ a panel váza ------------------------------ */
function buildStudioShell(container, kind) {
  const k = stKind(kind);
  const isSlides = k === 'slides';
  const P = stPrefix(k);
  const st = stSt(k);
  const ideas = isSlides ? SLIDE_IDEAS : DOC_IDEAS;
  const headTitle = isSlides ? 'TreeSlides – diasorok (.treeslides)' : 'TreeDocs – dokumentumok (.treedocs)';
  const headSub = isSlides
    ? 'Diasorok diákkal, képekkel, diagramokkal, táblázattal és témákkal. Szerkeszd a panelen, játszd le teljes képernyőn, exportáld PDF-be vagy PowerPointba (.pptx), és oszd meg linken a <b>treeai-app.web.app/pages/…</b> címen. A saját fájl (<b>.treeslides</b>) szerkeszthető marad.'
    : 'Dokumentumok igazi WYSIWYG szerkesztővel: címsorok, listák, táblázat, kép, link, oldaltörés, fejléc és lábléc. Az AI ír, folytat, átfogalmaz, fordít, táblázatot készít. Exportálható PDF-be és Wordbe (.docx), és megosztható linken a <b>treeai-app.web.app/pages/…</b> címen. A saját fájl (<b>.treedocs</b>) szerkeszthető marad.';
  const ideaPh = isSlides
    ? 'Írd le, milyen diasor legyen… pl. „Bemutató a kertészetemről 8 diában, képekkel és egy diagrammal.”'
    : 'Írd le, milyen dokumentum legyen… pl. „Hivatalos levél a megbeszélés átütemezéséről, udvarias hangnemben.”';
  container.innerHTML = `<div class="trs-shell" data-st-shell="${k}" data-mode="list">
    <div class="trs-list-view">
      <div class="trs-head">
        <div class="trs-head-text">
          <div class="trs-title">${I(isSlides ? 'layers' : 'note', 15)} ${esc(headTitle)}</div>
          <div class="trs-sub">${headSub}</div>
        </div>
      </div>
      <div class="trs-new">
        <div class="trs-sec-title">${I('sparkles', 13)} Új létrehozás</div>
        <textarea id="${P}Idea" class="input trs-idea" rows="3" placeholder="${esc(ideaPh)}"></textarea>
        <div class="trs-new-row">
          <input id="${P}Title" class="input trs-title-input" type="text" placeholder="${isSlides ? 'A diasor címe (opcionális)' : 'A dokumentum címe (opcionális)'}" autocomplete="off">
          <button class="btn btn-primary btn-sm" id="${P}CreateBtn" data-st-act="create" title="A prompt bekerül az éppen megnyitott chat beírómezőjébe">${I('send', 13)} Beírás a chatbe</button>
          <button class="btn btn-soft btn-sm" id="${P}CreateSend" data-st-act="create-send" title="Azonnal elküldi a most nyitott chatnek">Küldés most</button>
        </div>
        <div class="trs-new-hint">A gomb az éppen megnyitott chat beírómezőjébe teszi a promptot – elküldés előtt még módosíthatod. A chatből is indítható: elég annyit írni, hogy „Készíts egy ${isSlides ? 'diasort' : 'dokumentumot'}…”. Ha üresen hagyod, a „${isSlides ? 'Új' : 'Új'}” gombbal üres ${isSlides ? 'diasort' : 'dokumentumot'} is készíthetsz.</div>
      </div>
      <div class="trs-ideas">
        <div class="trs-sec-title">${I('star', 13)} Inspiráció <span class="trs-sec-hint">kattints egy ötletre – bekerül a fenti mezőbe</span></div>
        <div class="trs-idea-grid">
          ${ideas.map((it, i) => `<button type="button" class="trs-idea-card" data-st-idea="${i}" title="${esc(it.text)}">
            <span class="trs-idea-emoji">${esc(it.emoji)}</span>
            <span class="trs-idea-name">${esc(it.title)}</span>
          </button>`).join('')}
        </div>
      </div>
      <div class="trs-list-sec">
        <div class="trs-sec-title">${I(isSlides ? 'layers' : 'note', 13)} ${isSlides ? 'Diasoraim' : 'Dokumentumaim'} <span class="trs-count" id="${P}Count"></span></div>
        <div class="trs-tools">
          <input id="${P}Search" class="input trs-search" type="search" placeholder="Keresés a ${isSlides ? 'diasorokban' : 'dokumentumokban'}…" autocomplete="off">
          <button class="btn btn-primary btn-sm" data-st-act="new" title="Üres ${isSlides ? 'diasor' : 'dokumentum'} létrehozása és megnyitása">${I('plus', 13)} Új</button>
          <button class="btn btn-soft btn-sm" data-st-act="tpl-toggle" title="Sablonok: beépített és saját sablonok">${I('book', 13)} Sablonok</button>
          <button class="btn btn-soft btn-sm" data-st-act="import" title="Saját ${isSlides ? '.treeslides' : '.treedocs'} fájl megnyitása">${I('folderOpen', 13)} Megnyitás</button>
        </div>
        <div class="trs-tpl-box" id="${P}TplBox" hidden></div>
        ${stSyncBarHtml()}
        <div id="${P}List" class="trs-list"></div>
      </div>
    </div>
    <div class="trs-edit-view">${isSlides ? stSlidesEditorHtml() : stDocsEditorHtml()}</div>
  </div>`;

  const ideaEl = container.querySelector(`#${P}Idea`);
  const titleEl = container.querySelector(`#${P}Title`);
  const searchEl = container.querySelector(`#${P}Search`);
  if (ideaEl) { ideaEl.value = st.idea || ''; ideaEl.addEventListener('input', () => { st.idea = ideaEl.value; }); }
  if (titleEl) { titleEl.value = st.title || ''; titleEl.addEventListener('input', () => { st.title = titleEl.value; }); }
  if (searchEl) { searchEl.value = st.search || ''; searchEl.addEventListener('input', () => { st.search = searchEl.value; renderStList(k); }); }

  container.addEventListener('click', (e) => {
    const ic = e.target.closest('[data-st-idea]');
    if (ic) {
      const it = ideas[Number(ic.dataset.stIdea)];
      if (!it) return;
      st.idea = it.text; st.title = it.title;
      const a = container.querySelector(`#${P}Idea`); const b = container.querySelector(`#${P}Title`);
      if (a) { a.value = it.text; a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (_) { /* ignore */ } }
      if (b) b.value = it.title;
      $$('.trs-idea-card', container).forEach((el) => el.classList.toggle('active', el === ic));
      return;
    }
    const btn = e.target.closest('[data-st-act]');
    if (btn) {
      if (btn.tagName === 'A') e.preventDefault();
      onStAction(k, btn.dataset.stAct, btn.dataset.id || '', btn);
    }
  });

  if (isSlides) bindSlidesEditor(container); else bindDocEditor(container);
  renderStList(k); renderStTpl(k); renderStSyncBar();
}
function buildDocsShell(container) { buildStudioShell(container, 'docs'); }
function buildSlidesShell(container) { buildStudioShell(container, 'slides'); }

function activateDocsForPanel(opts = {}) { activateStudioForPanel('docs', opts); }
function activateSlidesForPanel(opts = {}) { activateStudioForPanel('slides', opts); }
function activateStudioForPanel(kind, opts = {}) {
  const k = stKind(kind); const st = stSt(k);
  const openId = String((opts && opts.id) || '').trim();
  const paint = () => { renderStList(k); renderStTpl(k); renderStSyncBar(); };
  refreshStudios().then(() => {
    paint();
    if (openId) { openStudio(k, openId, { play: !!(opts && opts.play) }); return; }
    if (st.id && st.rec) { if (k === 'slides') fillSlidesEditor(); else fillDocEditor(); stRefreshStatus(k); stUpdateMetaButtons(k); }
    renderPanelHeader();
  }).catch(() => { paint(); });
  paint();
}

/* ------------------------------ megnyitás, mentés, állapot ------------------------------ */
async function openStudio(kind, id, opts = {}) {
  const k = stKind(kind); const st = stSt(k); const v = stView(k);
  if (!v || !id) return false;
  const shell = v.querySelector('.trs-shell'); if (!shell) return false;
  const res = await inv('studios:get', { kind: k, id });
  if (!res || !res.ok || !res.doc) { toast((res && res.error) || 'A megnyitás nem sikerült.', 'error'); return false; }
  const same = st.id === id;
  st.id = id;
  st.rec = { id, kind: k, meta: res.meta || {}, doc: res.doc };
  st.dirty = false; st.saving = false; st.busy = false; st.again = false; st.selRange = null;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; }
  st.savedAt = Number(res.doc.updatedAt) || Date.now();
  if (k === 'slides') {
    const n = Math.max(0, (res.doc.slides || []).length - 1);
    st.cur = same ? Math.max(0, Math.min(n, Number(st.cur) || 0)) : 0;
  }
  shell.dataset.mode = 'edit';
  if (k === 'slides') fillSlidesEditor(); else fillDocEditor();
  stRefreshStatus(k); stUpdateMetaButtons(k);
  const scroll = v.querySelector('.trs-doc-scroll'); if (scroll) scroll.scrollTop = 0;
  if (k === 'slides' && opts && opts.play) startPlayer(0);
  renderPanelHeader();
  return true;
}

async function stReloadOpen(kind) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return false;
  if (k === 'slides' && st.player && st.player.on) return false;
  const res = await inv('studios:get', { kind: k, id: st.id });
  if (!res || !res.ok || !res.doc) return false;
  st.rec = { id: st.id, kind: k, meta: res.meta || st.rec.meta, doc: res.doc };
  st.savedAt = Number(res.doc.updatedAt) || Date.now();
  st.dirty = false; st.selRange = null;
  if (k === 'slides') fillSlidesEditor(); else fillDocEditor();
  stRefreshStatus(k); stUpdateMetaButtons(k);
  return true;
}

async function backToList(kind) {
  const k = stKind(kind); const st = stSt(k); const v = stView(k); if (!v) return;
  if (st.id && st.rec) {
    if (st.dirty) { const ok = await stSave(k); if (!ok) return; }
    if (k === 'slides' && st.player && st.player.on) closePlayer();
    st.id = ''; st.rec = null; st.dirty = false; st.selRange = null;
  }
  const shell = v.querySelector('.trs-shell'); if (shell) shell.dataset.mode = 'list';
  await refreshStudios();
  renderStList(k); renderStTpl(k); renderStSyncBar(); renderPanelHeader();
}

function stSetStatus(kind, text, cls = '') {
  const k = stKind(kind); const v = stView(k); if (!v) return;
  const el = v.querySelector(`#${stPrefix(k)}Status`);
  if (el) { el.textContent = text || ''; el.className = `trs-ed-status ${cls}`.trim(); el.title = text || ''; }
}
function stRefreshStatus(kind) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) { stSetStatus(k, ''); return; }
  if (st.saving) { stSetStatus(k, 'Mentés…', 'busy'); return; }
  if (st.dirty) { stSetStatus(k, 'Mentetlen változások', 'dirty'); return; }
  const t = st.savedAt ? timeShort(new Date(Number(st.savedAt)).toISOString()) : '';
  stSetStatus(k, t ? `Mentve ${t}` : 'Mentve', 'ok');
}

function stUpdateMetaButtons(kind) {
  const k = stKind(kind); const st = stSt(k); const v = stView(k); if (!v) return;
  const P = stPrefix(k);
  const meta = (st.rec && st.rec.meta) || {};
  const pub = !!meta.published;
  const url = meta.url || '';
  const pubBtn = v.querySelector(`#${P}PublishBtn`);
  if (pubBtn) {
    pubBtn.innerHTML = `${I('globe', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}`;
    pubBtn.title = pub ? 'Újraközzététel: a mostani tartalom felülírja a közzétett változatot' : 'Közzététel a treeai-app.web.app/pages/ címen';
  }
  const unpub = v.querySelector(`#${P}UnpublishBtn`); if (unpub) unpub.hidden = !pub;
  const openw = v.querySelector(`#${P}OpenWebBtn`);
  if (openw) { openw.hidden = !pub; openw.title = pub && url ? `Megnyitás: ${url}` : 'Megnyitás a böngészőben'; }
  const urlEl = v.querySelector(`#${P}PubUrl`);
  if (urlEl) { urlEl.hidden = !pub; urlEl.textContent = pub ? url : ''; urlEl.title = url || ''; }
}

/* A tartalom „piszkos” jelölése: 1,2 másodperc után magától ment. */
function stMarkDirty(kind) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return;
  st.dirty = true; st.rev = (Number(st.rev) || 0) + 1;
  stRefreshStatus(k);
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => { st.timer = null; stSave(k); }, 1200);
}

async function stSave(kind, opts = {}) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return false;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; }
  if (st.saving) { st.again = true; return true; }
  st.saving = true;
  const myRev = Number(st.rev) || 0;
  stSetStatus(k, 'Mentés…', 'busy');
  let ok = false;
  try {
    const doc = k === 'slides' ? st.rec.doc : stDocCollect();
    const res = await inv('studios:save', { kind: k, id: st.id, doc });
    if (!res || !res.ok) {
      toast((res && res.error) || 'A mentés nem sikerült.', 'error');
    } else {
      ok = true;
      if (res.rec && res.rec.meta) st.rec.meta = res.rec.meta;
      if (res.rec && res.rec.doc && res.rec.doc.updatedAt) st.rec.doc.updatedAt = res.rec.doc.updatedAt;
      st.savedAt = Date.now();
      if ((Number(st.rev) || 0) === myRev) st.dirty = false;
      if (opts && opts.toast) toast('Mentve.', 'ok');
      refreshStudios().then(() => { renderStList(k); renderPanelHeader(); }).catch(() => {});
    }
  } catch (err) {
    toast('A mentés nem sikerült.', 'error');
  }
  st.saving = false;
  stRefreshStatus(k); stUpdateMetaButtons(k);
  if (ok && (st.again || st.dirty)) {
    st.again = false;
    if (!st.timer) st.timer = setTimeout(() => { st.timer = null; stSave(k); }, 300);
  } else {
    st.again = false;
  }
  return ok;
}

/* ------------------------------ export, közzététel, sablon ------------------------------ */
async function stExport(kind, format) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return;
  const fmt = String(format || 'pdf').toLowerCase();
  if (st.dirty) { const ok = await stSave(k); if (!ok) { toast('Előbb mentsd el a változtatásokat.', 'error'); return; } }
  const label = fmt === 'pdf' ? 'PDF' : fmt === 'docx' ? 'Word' : fmt === 'pptx' ? 'PowerPoint' : fmt.toUpperCase();
  toast(`A(z) ${label} készül…`);
  const res = await inv('studios:export', { kind: k, id: st.id, format: fmt });
  if (!res || res.ok === false) { if (res && res.canceled) return; toast((res && res.error) || `A(z) ${label} export nem sikerült.`, 'error'); return; }
  if (res.canceled) return;
  toast(`Elkészült: ${res.path}`, 'ok');
}

async function stExportNative(kind) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return;
  if (st.dirty) { const ok = await stSave(k); if (!ok) { toast('Előbb mentsd el a változtatásokat.', 'error'); return; } }
  const res = await inv('studios:exportNative', { kind: k, id: st.id });
  if (!res || res.ok === false) { if (res && res.canceled) return; toast((res && res.error) || 'A mentés nem sikerült.', 'error'); return; }
  if (res.canceled) return;
  toast(`Elkészült: ${res.path}`, 'ok');
}

/* 0.6.0: átalakítás más formátumba (a szerkesztő natív fájljából: PDF, Word, HTML, Markdown, EPUB, RTF, ODT, PPTX, képek…) */
async function stConvert(kind, id, btn) {
  const k = stKind(kind); const st = stSt(k);
  const targetId = id || st.id; if (!targetId) return;
  const editing = st.id === targetId && !!st.rec;
  if (editing && st.dirty) { const ok = await stSave(k); if (!ok) { toast('Előbb mentsd el a változtatásokat.', 'error'); return; } }
  if (btn) btn.disabled = true;
  let res = null;
  try { res = await inv('studios:convertPick', { kind: k, id: targetId }); } catch (_) { res = null; }
  if (btn) btn.disabled = false;
  if (!res || res.ok === false) { if (res && res.canceled) return; toast((res && res.error) || 'Az átalakítás nem sikerült.', 'error'); return; }
  if (res.canceled) return;
  toast(`Elkészült: ${res.path}`, 'ok');
}

/* 0.6.0: a diasor minden diája külön PNG képként */
async function stExportImages(kind, btn) {
  const k = stKind(kind); const st = stSt(k);
  if (!st.id || !st.rec) return;
  if (st.dirty) { const ok = await stSave(k); if (!ok) { toast('Előbb mentsd el a változtatásokat.', 'error'); return; } }
  if (btn) btn.disabled = true;
  toast('A diák képei készülnek…');
  let res = null;
  try { res = await inv('studios:exportImages', { kind: k, id: st.id }); } catch (_) { res = null; }
  if (btn) btn.disabled = false;
  if (!res || res.ok === false) { if (res && res.canceled) return; toast((res && res.error) || 'A képek exportálása nem sikerült.', 'error'); return; }
  if (res.canceled) return;
  toast(`Elkészült ${res.count || (res.files || []).length || 0} kép: ${res.dir || res.path || ''}`, 'ok');
}

async function stPublish(kind, id, btn) {
  const k = stKind(kind); const st = stSt(k);
  const targetId = id || st.id; if (!targetId) return;
  const editing = st.id === targetId && !!st.rec;
  if (editing && st.dirty) { const ok = await stSave(k); if (!ok) { toast('Előbb mentsd el a változtatásokat.', 'error'); return; } }
  if (btn) btn.disabled = true;
  toast('Közzététel…');
  const res = await inv('studios:publish', { kind: k, id: targetId });
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'A közzététel nem sikerült.', 'error'); return; }
  if (editing && res.rec && res.rec.meta) { st.rec.meta = res.rec.meta; stUpdateMetaButtons(k); }
  toast(`Közzétéve: ${res.url || (res.rec && res.rec.url) || ''}`, 'ok');
  await refreshStudios();
  renderStList(k); renderPanelHeader();
}

async function stUnpublish(kind, id, btn) {
  const k = stKind(kind); const st = stSt(k);
  const targetId = id || st.id; if (!targetId) return;
  if (btn) btn.disabled = true;
  const res = await inv('studios:unpublish', { kind: k, id: targetId });
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'A visszavonás nem sikerült.', 'error'); return; }
  if (st.id === targetId && st.rec && res.rec && res.rec.meta) { st.rec.meta = res.rec.meta; stUpdateMetaButtons(k); }
  toast('A közzététel visszavonva – a helyi fájl megmarad.', 'ok');
  await refreshStudios();
  renderStList(k); renderPanelHeader();
}

async function stSaveTemplate(kind, fromId) {
  const k = stKind(kind); const st = stSt(k);
  const id = fromId || st.id; if (!id) return;
  const all = (k === 'slides' ? STUDIOS_UI.slides : STUDIOS_UI.docs) || [];
  const cur = all.find((x) => x.id === id) || {};
  const name = await promptDialog({
    title: 'Sablon mentése',
    sub: 'A sablon a „Sablonok” között jelenik meg, és bármikor új dokumentum alapja lehet.',
    label: 'A sablon neve', value: `${cur.title || (k === 'slides' ? 'Diasor' : 'Dokumentum')} sablon`,
    placeholder: k === 'slides' ? 'pl. Heti értekezlet diasor' : 'pl. Hivatalos levél', confirmLabel: 'Mentés'
  });
  if (!name) return;
  const res = await inv('studios:saveTemplate', { kind: k, name, fromId: id });
  if (!res || !res.ok) { toast((res && res.error) || 'A sablon mentése nem sikerült.', 'error'); return; }
  if (res.templates) STUDIOS_UI.templates[k] = res.templates;
  st.showTpl = true; renderStTpl(k);
  toast(`A(z) „${name}” sablon elmentve.`, 'ok');
}

/* ------------------------------ műveletek (gombok) ------------------------------ */
async function onStAction(kind, act, id, btn) {
  const k = stKind(kind); const st = stSt(k); const v = stView(k);
  if (!act) return;
  const P = stPrefix(k);
  const all = () => (k === 'slides' ? STUDIOS_UI.slides : STUDIOS_UI.docs) || [];

  if (act === 'new') {
    if (btn) btn.disabled = true;
    const res = await inv('studios:create', { kind: k, title: '' });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.rec) { toast((res && res.error) || 'Az új létrehozása nem sikerült.', 'error'); return; }
    await refreshStudios(); renderStList(k);
    await openStudio(k, res.rec.id);
    toast(k === 'slides' ? 'Új diasor létrehozva.' : 'Új dokumentum létrehozva.', 'ok');
    return;
  }
  if (act === 'create' || act === 'create-send') {
    const ideaEl = v && v.querySelector(`#${P}Idea`); const titleEl = v && v.querySelector(`#${P}Title`);
    if (ideaEl) st.idea = ideaEl.value;
    if (titleEl) st.title = titleEl.value;
    if (!String(st.idea || '').trim() && !String(st.title || '').trim()) { toast('Előbb írd le, miről szóljon.', 'error'); if (ideaEl) ideaEl.focus(); return; }
    stPutPrompt(stPromptText(k, st.idea, st.title), { send: act === 'create-send' });
    return;
  }
  if (act === 'tpl-toggle') { st.showTpl = !st.showTpl; renderStTpl(k); return; }
  if (act === 'use-tpl') {
    if (!id) return;
    if (btn) btn.disabled = true;
    const res = await inv('studios:create', { kind: k, templateId: id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.rec) { toast((res && res.error) || 'A sablonból nem sikerült létrehozni.', 'error'); return; }
    await refreshStudios(); renderStList(k);
    await openStudio(k, res.rec.id);
    toast('Az új ' + (k === 'slides' ? 'diasor' : 'dokumentum') + ' elkészült a sablonból.', 'ok');
    return;
  }
  if (act === 'del-tpl') {
    const tpl = ((STUDIOS_UI.templates && STUDIOS_UI.templates[k]) || []).find((t) => t.id === id);
    const ok = await confirmDialog({ title: 'Sablon törlése', message: `Biztosan törlöd a(z) „${(tpl && tpl.name) || id}” sablont? A belőle készült dokumentumok megmaradnak.`, confirmLabel: 'Törlés' });
    if (!ok) return;
    const res = await inv('studios:deleteTemplate', { kind: k, id });
    if (!res || !res.ok) { toast((res && res.error) || 'A sablon törlése nem sikerült.', 'error'); return; }
    if (res.templates) STUDIOS_UI.templates[k] = res.templates;
    renderStTpl(k); toast('A sablon törölve.', 'ok');
    return;
  }
  if (act === 'import') {
    const res = await inv('studios:import', {});
    if (!res || !res.ok) { if (res && res.canceled) return; toast((res && res.error) || 'A megnyitás nem sikerült.', 'error'); return; }
    const rec = res.rec; const ik = stKind(rec.kind);
    await refreshStudios();
    renderStList('docs'); renderStList('slides');
    const title = (rec.doc && rec.doc.title) || rec.id;
    if (ik !== k) openPanel(ik, { id: rec.id });
    else await openStudio(ik, rec.id);
    toast(`Megnyitva: ${title}`, 'ok');
    return;
  }
  if (act === 'sync') { stSyncNow(btn); return; }
  if (act === 'reload') { await refreshStudios(); renderStList(k); renderStTpl(k); renderStSyncBar(); return; }
  if (act === 'open') { await openStudio(k, id); return; }
  if (act === 'play') { await openStudio(k, id, { play: true }); return; }
  if (act === 'back') { await backToList(k); return; }
  if (act === 'save') { await stSave(k, { toast: true }); return; }
  if (act === 'export') { await stExport(k, btn && btn.dataset.format); return; }
  if (act === 'export-native') { await stExportNative(k); return; }
  if (act === 'publish') { await stPublish(k, id, btn); return; }
  if (act === 'unpublish') { await stUnpublish(k, id, btn); return; }
  if (act === 'openweb') {
    const res = await inv('studios:openUrl', { kind: k, id: id || st.id });
    if (!res || !res.ok) toast((res && res.error) || 'A megnyitás nem sikerült.', 'error');
    return;
  }
  if (act === 'copy') {
    const url = (btn && btn.dataset.url) || (all().find((x) => x.id === id) || {}).url || '';
    if (!url) { toast('Ehhez még nincs nyilvános link – előbb tedd közzé.', 'error'); return; }
    const ok = typeof copyText === 'function' ? await copyText(url) : false;
    toast(ok ? `A link a vágólapra került: ${url}` : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
    return;
  }
  if (act === 'save-template') { await stSaveTemplate(k, id); return; }
  if (act === 'duplicate') {
    if (btn) btn.disabled = true;
    const res = await inv('studios:duplicate', { kind: k, id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.rec) { toast((res && res.error) || 'A duplikálás nem sikerült.', 'error'); return; }
    await refreshStudios(); renderStList(k); renderPanelHeader();
    toast('A másolat elkészült.', 'ok');
    return;
  }
  if (act === 'delete') {
    const cur = all().find((x) => x.id === id) || {};
    const noun = k === 'slides' ? 'diasort' : 'dokumentumot';
    const ok = await confirmDialog({
      title: (k === 'slides' ? 'Diasor' : 'Dokumentum') + ' törlése',
      message: `Biztosan törlöd a(z) „${cur.title || id}” ${noun} (${id})? A helyi fájl${cur.published ? ' és a közzétett változat is' : ' és a mentett adatok'} véglegesen törlődnek.`,
      confirmLabel: 'Törlés', danger: true
    });
    if (!ok) return;
    if (btn) btn.disabled = true;
    const res = await inv('studios:delete', { kind: k, id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); return; }
    if (st.id === id) {
      if (k === 'slides' && st.player && st.player.on) closePlayer();
      st.id = ''; st.rec = null; st.dirty = false; st.selRange = null;
      const shell = v && v.querySelector('.trs-shell'); if (shell) shell.dataset.mode = 'list';
    }
    await refreshStudios(); renderStList(k); renderPanelHeader();
    toast('Törölve.', 'ok');
    return;
  }
  if (act === 'ai-doc') { await docAiRun(btn); return; }
  if (act === 'doc-image-gen') { await docImageGen(btn); return; }
  if (act === 'doc-image-up') { const f = v && v.querySelector('#stDocImgFile'); if (f) f.click(); return; }
  if (act === 'doc-dark') {
    st.dark = !st.dark;
    if (btn) btn.classList.toggle('active', !!st.dark);
    applyDocPageStyle();
    return;
  }
  if (typeof docAct061 === 'function' && await docAct061(k, act, btn)) return;
  if (act === 'doc-dictate') { docDictate(btn); return; }
  if (act === 'convert') { await stConvert(kind, id, btn); return; }
  if (act === 'export-images') { await stExportImages(kind, btn); return; }
  if (act === 'play-cur') { if (k === 'slides' && st.rec) startPlayer(st.cur || 0); return; }
  if (k === 'slides') { await onSlidesExtraAction(act, btn); return; }
}

/* ================================ TreeDocs WYSIWYG szerkesztő ================================ */
function stDocsEditorHtml() {
  const taskOpts = [['write', 'Írás a leírásból'], ['continue', 'Folytatás'], ['rewrite', 'Átfogalmazás'], ['shorten', 'Rövidítés'], ['translate', 'Fordítás'], ['table', 'Táblázat készítése'], ['outline', 'Vázlat']]
    .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const langOpts = [['angol', 'Angol'], ['német', 'Német'], ['francia', 'Francia'], ['spanyol', 'Spanyol'], ['olasz', 'Olasz'], ['magyar', 'Magyar'], ['orosz', 'Orosz']]
    .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const tb = (cmd, title, html) => `<button type="button" class="trs-tb" data-st-cmd="${cmd}" title="${esc(title)}">${html}</button>`;
  return `<div class="trs-editor" id="stDocEditor">
    <div class="trs-ed-head">
      <button class="btn btn-ghost btn-sm" data-st-act="back" title="Vissza a dokumentumok listájához">${I('arrowLeft', 13)} Dokumentumok</button>
      <input class="trs-ed-title" id="stDocTitleEdit" type="text" placeholder="A dokumentum címe" autocomplete="off" spellcheck="false">
      <span class="trs-ed-status" id="stDocStatus"></span>
    </div>
    <div class="trs-ed-actions">
      <button class="btn btn-primary btn-sm" data-st-act="save" title="Mentés (Ctrl+S)">${I('check', 13)} Mentés</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-soft btn-sm" data-st-act="export" data-format="pdf" title="Exportálás PDF-be (A4)">${I('download', 13)} PDF</button>
      <button class="btn btn-soft btn-sm" data-st-act="export" data-format="docx" title="Exportálás Wordbe (.docx)">${I('filePlus', 13)} Word</button>
      <button class="btn btn-soft btn-sm" data-st-act="export-native" title="Mentés .treedocs fájlként máshová – a szerkeszthető saját formátum">${I('file', 13)} .treedocs</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-soft btn-sm" id="stDocPublishBtn" data-st-act="publish" title="Közzététel a treeai-app.web.app/pages/ címen">${I('globe', 13)} Közzététel</button>
      <button class="btn btn-soft btn-sm" id="stDocUnpublishBtn" data-st-act="unpublish" hidden title="A közzététel visszavonása – a helyi dokumentum megmarad">Visszavonás</button>
      <button class="btn btn-soft btn-sm" id="stDocOpenWebBtn" data-st-act="openweb" hidden title="A közzétett dokumentum megnyitása a böngészőben">${I('external', 13)} Web</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-ghost btn-sm" data-st-act="save-template" title="A dokumentum mentése sablonként">${I('book', 13)} Sablon</button>
      <button class="btn btn-ghost btn-sm" data-st-act="duplicate" title="Másolat készítése">${I('copy', 13)} Duplikálás</button>
      <button class="btn btn-ghost btn-sm danger" data-st-act="delete" title="A dokumentum törlése">${I('trash', 13)} Törlés</button>
    </div>
    <div class="trs-doc-meta">
      <input class="input" id="stDocHeader" type="text" placeholder="Fejléc (minden oldal tetején – pl. a dokumentum címe vagy a cég neve)" autocomplete="off">
      <input class="input" id="stDocFooter" type="text" placeholder="Lábléc (minden oldal alján – pl. szerző, dátum)" autocomplete="off">
      <span class="trs-pub-url" id="stDocPubUrl" hidden></span>
    </div>
    <div class="trs-toolbar" id="stDocToolbar">
      ${tb('undo', 'Visszavonás (Ctrl+Z)', I('arrowLeft', 13))}
      <span class="trs-tb-sep"></span>
      ${tb('h1', 'Címsor 1', 'H1')}${tb('h2', 'Címsor 2', 'H2')}${tb('h3', 'Címsor 3', 'H3')}${tb('p', 'Bekezdés', '¶')}
      <span class="trs-tb-sep"></span>
      ${tb('bold', 'Félkövér (Ctrl+B)', I('bold', 13))}${tb('italic', 'Dőlt (Ctrl+I)', I('italic', 13))}${tb('underline', 'Aláhúzott (Ctrl+U)', '<u>U</u>')}${tb('strike', 'Áthúzott', '<s>S</s>')}
      <label class="trs-tb trs-color" title="Szövegszín"><input type="color" id="stDocColor" value="#1f6f4a" aria-label="Szövegszín"><span>A</span></label>
      <label class="trs-tb trs-color" title="Kiemelés színnel"><input type="color" id="stDocHi" value="#fff3a3" aria-label="Kiemelés színe"><span class="trs-hi">A</span></label>
      <span class="trs-tb-sep"></span>
      ${tb('ul', 'Felsorolás', I('list', 13))}${tb('ol', 'Számozott lista', I('listOrdered', 13))}${tb('quote', 'Idézet', I('quote', 13))}${tb('code', 'Kódblokk', I('code', 13))}
      <span class="trs-tb-sep"></span>
      ${tb('table', 'Táblázat beszúrása (3 oszlop, fejléc + 3 sor)', 'Táblázat')}
      ${tb('link', 'Hivatkozás beszúrása (Ctrl+K)', `${I('link', 13)} Link`)}
      ${tb('image', 'Kép beszúrása saját gépről', `${I('image', 13)} Kép`)}
      ${tb('pagebreak', 'Oldaltörés', 'Oldaltörés')}
      ${tb('toc', 'Tartalomjegyzék a címsorokból', 'Tartalom')}
      ${tb('clear', 'Formázás törlése a kijelölésről', 'Formázás törlése')}
    </div>
    <div class="trs-toolbar trs-doc-tb2" id="stDocToolbar2">
      <select class="trs-sel" id="stDocFont" title="Betűtípus (a kijelölt szövegre)">
        <option value="">Betűtípus</option>
        <option value="Arial, Helvetica, sans-serif">Arial</option>
        <option value="Calibri, Candara, sans-serif">Calibri</option>
        <option value="Cambria, Georgia, serif">Cambria</option>
        <option value="Georgia, serif">Georgia</option>
        <option value="'Times New Roman', Times, serif">Times New Roman</option>
        <option value="'Courier New', Courier, monospace">Courier New</option>
        <option value="Verdana, Geneva, sans-serif">Verdana</option>
        <option value="Tahoma, Geneva, sans-serif">Tahoma</option>
        <option value="'Trebuchet MS', Helvetica, sans-serif">Trebuchet MS</option>
        <option value="Garamond, Georgia, serif">Garamond</option>
      </select>
      <select class="trs-sel" id="stDocSize" title="Betűméret (a kijelölt szövegre)">
        <option value="">Méret</option>
        ${[10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map((n) => `<option value="${n}">${n} px</option>`).join('')}
      </select>
      <select class="trs-sel" id="stDocLine" title="Sorköz (a bekezdésre vagy a kijelölésre)">
        <option value="">Sorköz</option>
        <option value="1">1,0</option><option value="1.15">1,15</option><option value="1.5">1,5</option><option value="2">2,0</option>
      </select>
      <span class="trs-tb-sep"></span>
      ${tb('alignLeft', 'Balra igazítás', 'Balra')}${tb('alignCenter', 'Középre igazítás', 'Középre')}${tb('alignRight', 'Jobbra igazítás', 'Jobbra')}${tb('justify', 'Sorkizárt igazítás', 'Sorkizárt')}
      <span class="trs-tb-sep"></span>
      ${tb('outdent', 'Behúzás csökkentése', '⇤')}${tb('indent', 'Behúzás növelése', '⇥')}
      ${tb('sup', 'Felső index (x²)', 'x²')}${tb('sub', 'Alsó index (x₂)', 'x₂')}
      ${tb('hr', 'Vízszintes vonal', '―')}
      ${tb('check', 'Jelölőlista (pipálható feladatok)', '☑ Lista')}
      ${tb('eq', 'Egyenlet beszúrása', '∑ Egyenlet')}
      <span class="trs-tb-sep"></span>
      <button type="button" class="trs-tb" data-st-docpanel="find" title="Keresés és csere (Ctrl+F)">${I('search', 13)} Keresés</button>
      <button type="button" class="trs-tb" data-st-docpanel="page" title="Oldalbeállítás: lapméret, margó, vízjel">${I('file', 13)} Oldal</button>
      <button type="button" class="trs-tb" data-st-docpanel="comments" title="Megjegyzések a dokumentumhoz">${I('note', 13)} Megjegyzések</button>
      <button type="button" class="trs-tb" data-st-docpanel="versions" title="Korábbi verziók és visszaállítás">${I('clock', 13)} Verziók</button>
      <span class="trs-tb-sep"></span>
      <button type="button" class="trs-tb" data-st-act="convert" title="Átalakítás más formátumba (PDF, Word, HTML, Markdown, EPUB, RTF, ODT…)">${I('refresh', 13)} Átalakítás…</button>
      <button type="button" class="trs-tb" data-st-act="doc-dictate" title="Diktálás: a beszéded a kurzor helyére kerül">🎤 Diktálás</button>
      <button type="button" class="trs-tb" data-st-act="doc-dark" title="Éjszakai mód a szerkesztőben">${I('moon', 13)} Éjszakai</button>
      <span class="trs-doc-count" id="stDocWords" title="Szó- és karakterszám"></span>
    </div>
    <div class="trs-toolbar trs-doc-tb3" id="stDocToolbar3">
      <button type="button" class="trs-tb" data-st-docpanel="insert" title="Beszúrás: lábjegyzet, könyvjelző, szövegdoboz, alakzat, diagram, SmartArt, egyenlet">➕ Beszúrás</button>
      <button type="button" class="trs-tb" data-st-docpanel="spell" title="Helyesírás-ellenőrzés (magyar/angol) és elválasztás">Helyesírás</button>
      <button type="button" class="trs-tb" data-st-docpanel="track" title="Változások követése: mit módosítottál, elfogadás/elutasítás">Változások</button>
      <button type="button" class="trs-tb" data-st-docpanel="share" title="Megosztás és közös szerkesztés több TreeAI-felhasználóval, megjegyzések">Megosztás</button>
      <button type="button" class="trs-tb" data-st-act="doc-compare" title="Dokumentum-összehasonlítás egy korábbi verzióval">Összehasonlítás</button>
      <span class="trs-tb-sep"></span>
      <button type="button" class="trs-tb" data-st-act="doc-footnote" title="Lábjegyzet beszúrása a kurzor helyére">Lábjegyzet</button>
      <button type="button" class="trs-tb" data-st-act="doc-bookmark" title="Könyvjelző beszúrása a kurzor helyére">Könyvjelző</button>
      <button type="button" class="trs-tb" data-st-act="doc-textbox" title="Szövegdoboz beszúrása">Szövegdoboz</button>
      <button type="button" class="trs-tb" data-st-act="doc-chart" title="Diagram beszúrása (oszlop, vonal, kör)">Diagram</button>
      <button type="button" class="trs-tb" data-st-act="doc-smart" title="SmartArt-szerű folyamatábra">SmartArt</button>
      <span class="trs-doc-count" id="stDocFlags"></span>
    </div>
    <div class="trs-doc-panels" id="stDocPanels">
      <div class="trs-doc-panel" data-doc-panel="find" hidden>
        <input class="input" id="stDocFind" type="text" placeholder="Keresés a dokumentumban…" autocomplete="off" spellcheck="false">
        <input class="input" id="stDocRepl" type="text" placeholder="Csere erre…" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-soft btn-sm" data-doc-find="prev" title="Előző találat (Shift+Enter)">Előző</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-find="next" title="Következő találat (Enter)">Következő</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-find="repl" title="Az aktuális találat cseréje">Csere</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-find="all" title="Minden találat cseréje a dokumentumban">Mindet</button>
        <span class="trs-doc-count" id="stDocFindCount"></span>
      </div>
      <div class="trs-doc-panel" data-doc-panel="page" hidden>
        <label class="trs-inline-label" for="stDocPageSize">Méret</label>
        <select class="trs-sel" id="stDocPageSize"><option value="A4">A4</option><option value="Letter">Letter</option><option value="A5">A5</option><option value="A3">A3</option></select>
        <label class="trs-inline-label" for="stDocPageOrient">Irány</label>
        <select class="trs-sel" id="stDocPageOrient"><option value="portrait">Álló</option><option value="landscape">Fekvő</option></select>
        <label class="trs-inline-label" for="stDocMargin">Margó (mm)</label>
        <input class="input trs-doc-num" id="stDocMargin" type="number" min="5" max="45" step="1" value="18">
        <label class="trs-inline-label" for="stDocWmText">Vízjel</label>
        <input class="input trs-doc-wmin" id="stDocWmText" type="text" maxlength="80" placeholder="pl. PISKOZAT" autocomplete="off">
        <span class="trs-doc-panel-hint">A lapméret, a margó és a vízjel a szerkesztő lapján, a PDF/Word exportban és a nyomtatásban is így jelenik meg.</span>
      </div>
      <div class="trs-doc-panel" data-doc-panel="comments" hidden>
        <button type="button" class="btn btn-soft btn-sm" data-doc-cmt="add" title="Megjegyzés a kijelölt szöveghez">${I('note', 13)} Megjegyzés a kijelöléshez</button>
        <span class="trs-doc-panel-hint">Jelölj ki egy részt a dokumentumban, majd kattints ide – a megjegyzés ahhoz a szöveghez kapcsolódik (sárga kiemeléssel látszik).</span>
        <div class="trs-doc-list" id="stDocCmtList"></div>
      </div>
      <div class="trs-doc-panel" data-doc-panel="versions" hidden>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ver="refresh" title="A pillanatképek listájának frissítése">${I('refresh', 13)} Frissítés</button>
        <span class="trs-doc-panel-hint">Minden mentéskor pillanatkép készül (legfeljebb 15); innen bármelyik korábbi állapot visszaállítható.</span>
        <div class="trs-doc-list" id="stDocVerList"></div>
      </div>
      <div class="trs-doc-panel" data-doc-panel="insert" hidden>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="footnote" title="Lábjegyzet a kurzor helyére">Lábjegyzet</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="bookmark" title="Könyvjelző a kurzor helyére">Könyvjelző</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="textbox" title="Szövegdoboz beszúrása">Szövegdoboz</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="shape" title="Alakzat beszúrása">Alakzat</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="chart" title="Diagram beszúrása">Diagram</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="smart" title="SmartArt-szerű ábra">SmartArt</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-ins="eq" title="Egyenlet (KaTeX)">Egyenlet</button>
        <span class="trs-doc-panel-hint">A lábjegyzet a dokumentum alján jelenik meg (a PDF/Word exportban is), a könyvjelzőkkel a szövegen belül ugorhatsz.</span>
        <div class="trs-doc-list" id="stDocBmList"></div>
      </div>
      <div class="trs-doc-panel" data-doc-panel="spell" hidden>
        <button type="button" class="btn btn-soft btn-sm" id="stDocSpellBtn" data-doc-spell="toggle" title="Helyesírás-ellenőrzés be/ki">Helyesírás: ki</button>
        <label class="trs-inline-label" for="stDocSpellLang">Nyelv</label>
        <select class="trs-sel" id="stDocSpellLang"><option value="hu">Magyar</option><option value="en">Angol</option></select>
        <label class="trs-inline-label" for="stDocHyphChk">Elválasztás a PDF-ben</label>
        <input type="checkbox" id="stDocHyphChk">
        <button type="button" class="btn btn-ghost btn-sm" data-doc-spell="recheck" title="Ellenőrzés újra">Ellenőrzés</button>
        <span class="trs-doc-panel-hint">A hibás szavak hullámos aláhúzást kapnak; kattints rájuk, és a felugró listából kiválaszthatod a helyes alakot, vagy a szótárazd a szót.</span>
        <div class="trs-doc-count" id="stDocSpellInfo"></div>
      </div>
      <div class="trs-doc-panel" data-doc-panel="track" hidden>
        <button type="button" class="btn btn-soft btn-sm" id="stDocTrackBtn" data-doc-track="toggle" title="Változások követése be/ki">Változások követése: ki</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-track="acceptAll" title="Minden változás elfogadása">Minden elfogadása</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-track="rejectAll" title="Minden változás elutasítása">Minden elutasítása</button>
        <span class="trs-doc-panel-hint">Bekapcsolva a beírt szöveg zölddel (beszúrás), a törölt pirossal (törlés, áthúzva) jelenik meg; a mentés a változásokat is megőrzi.</span>
        <div class="trs-doc-list" id="stDocTrkList"></div>
      </div>
      <div class="trs-doc-panel" data-doc-panel="share" hidden>
        <input class="input trs-doc-share-code" id="stDocShareCode" type="text" placeholder="Megosztási kód (pl. ABCD-EFGH)" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-primary btn-sm" data-doc-share="create" title="Megosztási szoba létrehozása és a dokumentum feltöltése">Megosztás</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-share="join" title="Csatlakozás a megadott kódú szobához">Csatlakozás</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-share="push" title="A mostani állapot feltöltése a szobába">Feltöltés</button>
        <button type="button" class="btn btn-soft btn-sm" data-doc-share="pull" title="A mások által feltöltött változatok lekérése">Frissítés</button>
        <button type="button" class="btn btn-ghost btn-sm" data-doc-share="copy" title="A kód a vágólapra">Kód másolása</button>
        <button type="button" class="btn btn-ghost btn-sm danger" data-doc-share="leave" title="Kilépés a szobából">Kilépés</button>
        <span class="trs-doc-panel-hint">A szoba tartalma titkosítva megy a felhőbe (a kódból származó kulccsal). Aki ugyanezt a kódot beírja, látja és szerkesztheti a dokumentumot; a megjegyzések is közösek.</span>
        <div class="trs-doc-count" id="stDocShareInfo"></div>
        <div class="trs-doc-list" id="stDocShareList"></div>
        <div class="trs-doc-list" id="stDocShareCmt"></div>
      </div>
    </div>
    <div class="trs-doc-scroll"><div class="trs-doc-page" id="stDocPage" contenteditable="true" spellcheck="false"></div><div class="trs-doc-fnbar" id="stDocFnBar" hidden></div></div>
    <div class="trs-ai-bar">
      <div class="trs-ai-row">
        <select class="trs-sel" id="stDocAiTask" title="Mit tegyen az AI">${taskOpts}</select>
        <select class="trs-sel" id="stDocAiLang" title="A fordítás célnyelve">${langOpts}</select>
        <button class="btn btn-primary btn-sm" data-st-act="ai-doc" title="Az AI a leírás vagy a kijelölt szöveg alapján dolgozik">${I('sparkles', 13)} AI</button>
        <button class="btn btn-soft btn-sm" data-st-act="doc-image-gen" title="Kép generálása a dokumentumba (az AI a leírásból készít képet)">${I('image', 13)} Kép AI-val</button>
        <button class="btn btn-soft btn-sm" data-st-act="doc-image-up" title="Saját kép beillesztése a dokumentumba">${I('upload', 13)} Kép feltöltés</button>
      </div>
      <textarea class="input trs-ai-instr" id="stDocAiInstr" rows="2" placeholder="Mit írjon vagy változtasson az AI? Pl. „Írj egy udvarias emlékeztető levelet a megbeszélésről”, vagy jelölj ki egy részt a dokumentumban és írd le, hogyan fogalmazza át."></textarea>
      <div class="trs-ai-hint">Ha van kijelölt szöveg, az AI azt alakítja át (átfogalmazás, rövidítés, fordítás); ha nincs, a leírás alapján új tartalmat ír a kurzor helyére. A Ctrl+Z visszavonja.</div>
    </div>
    <input type="file" id="stDocImgFile" accept="image/*" hidden>
  </div>`;
}

function fillDocEditor() {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const doc = st.rec.doc || {};
  const q = (sel) => v.querySelector(sel);
  const tEl = q('#stDocTitleEdit'); if (tEl) tEl.value = doc.title || '';
  const hEl = q('#stDocHeader'); if (hEl) hEl.value = doc.header || '';
  const fEl = q('#stDocFooter'); if (fEl) fEl.value = doc.footer || '';
  const page = q('#stDocPage'); if (page) page.innerHTML = doc.html || '';
  st.selRange = null;
  st.findIdx = -1; st.docPanel = '';
  $$('[data-doc-panel]', v).forEach((p) => { p.hidden = true; });
  $$('[data-st-docpanel]', v).forEach((b) => b.classList.remove('active'));
  const cnt = q('#stDocFindCount'); if (cnt) cnt.textContent = '';
  const darkBtn = q('[data-st-act="doc-dark"]'); if (darkBtn) darkBtn.classList.toggle('active', !!st.dark);
  applyDocPageStyle(); docFillPageForm(); docRenderComments(); docUpdateCount();
  if (typeof docAfterLoad === 'function') docAfterLoad();
  stUpdateMetaButtons('docs'); stRefreshStatus('docs');
}

function stDocCollect() {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return {};
  const doc = st.rec.doc || {};
  const q = (sel) => v.querySelector(sel);
  const tEl = q('#stDocTitleEdit'); const hEl = q('#stDocHeader'); const fEl = q('#stDocFooter'); const page = q('#stDocPage');
  const title = tEl ? String(tEl.value || '').trim() : String(doc.title || '');
  let html = doc.html || '';
  if (page) {
    // a jelölőlista pipái (checked tulajdonság → checked attribútum), hogy a mentés megőrizze őket
    Array.from(page.querySelectorAll('input[type="checkbox"]')).forEach((cb) => { if (cb.checked) cb.setAttribute('checked', ''); else cb.removeAttribute('checked'); });
    const clone = page.cloneNode(true);
    // a szerkesztőben látszó vízjel csak megjelenítés – a mentett HTML-be nem kerül (a főfolyamat a doc.watermark-ból teszi ki)
    Array.from(clone.querySelectorAll('.trs-doc-wm')).forEach((x) => x.remove());
    html = clone.innerHTML;
  }
  return {
    ...doc,
    title: title || 'Névtelen dokumentum',
    header: hEl ? String(hEl.value || '') : (doc.header || ''),
    footer: fEl ? String(fEl.value || '') : (doc.footer || ''),
    html
  };
}

function docSaveSel(ed) {
  try {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    if (ed.contains(r.commonAncestorContainer)) STUDIOS_UI.d.selRange = r.cloneRange();
  } catch (_) { /* ignore */ }
}
function docRestoreSel(ed) {
  try {
    const r = STUDIOS_UI.d.selRange;
    if (!r || !ed.contains(r.commonAncestorContainer)) return false;
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(r);
    return true;
  } catch (_) { return false; }
}
document.addEventListener('selectionchange', () => {
  if (typeof state === 'undefined' || !state.panel || !state.panel.open || state.panel.tab !== 'docs') return;
  const st = STUDIOS_UI.d; if (!st.rec) return;
  const v = stView('docs'); if (!v) return;
  const ed = v.querySelector('#stDocPage'); if (!ed) return;
  const sel = window.getSelection();
  if (sel && sel.anchorNode && ed.contains(sel.anchorNode)) docSaveSel(ed);
});

function docInsertHtml(html) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const ed = v.querySelector('#stDocPage'); if (!ed) return;
  ed.focus();
  const restored = docRestoreSel(ed);
  if (!restored) {
    try {
      const sel = window.getSelection();
      const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
      sel.removeAllRanges(); sel.addRange(r);
    } catch (_) { /* ignore */ }
  }
  let ok = false;
  try { ok = document.execCommand('insertHTML', false, html); } catch (_) { ok = false; }
  if (!ok) {
    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(r.createContextualFragment(html));
      } else ed.insertAdjacentHTML('beforeend', html);
    } catch (_e) { try { ed.insertAdjacentHTML('beforeend', html); } catch (_e2) { /* ignore */ } }
  }
  docSaveSel(ed);
  stMarkDirty('docs');
}

function docTableHtml() {
  const th = ['Oszlop 1', 'Oszlop 2', 'Oszlop 3'].map((t) => `<th>${t}</th>`).join('');
  let body = '';
  for (let i = 0; i < 3; i++) body += '<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>';
  return `<table class="doc-table"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table><p><br></p>`;
}

function docTocHtml() {
  const v = stView('docs'); const ed = v && v.querySelector('#stDocPage');
  if (!ed) return '<p><br></p>';
  const hs = Array.from(ed.querySelectorAll('h1, h2, h3'));
  if (!hs.length) return '<p><br></p>';
  let items = '';
  hs.forEach((h, i) => {
    const lvl = Math.max(1, Math.min(3, Number(String(h.tagName).slice(1)) || 1));
    const id = `trs-sec-${i + 1}`;
    try { h.id = id; } catch (_) { /* ignore */ }
    items += `<li class="toc-l${lvl}"><a href="#${id}">${esc(String(h.textContent || '').trim() || `Címsor ${i + 1}`)}</a></li>`;
  });
  return `<div class="toc" contenteditable="false"><div class="toc-title">Tartalomjegyzék</div><ul>${items}</ul></div><p><br></p>`;
}

function docInsertImage(src, caption = '') {
  const alt = String(caption || 'Kép').replace(/"/g, '&quot;');
  const cap = caption ? `<p class="doc-cap"><em>${esc(caption)}</em></p>` : '';
  docInsertHtml(`<p><img src="${src}" alt="${alt}"></p>${cap}<p><br></p>`);
}

function docExec(cmd) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const ed = v.querySelector('#stDocPage'); if (!ed) return;
  ed.focus();
  docRestoreSel(ed);
  const run = (c, val) => { try { document.execCommand(c, false, val == null ? null : val); } catch (_) { /* ignore */ } };
  switch (cmd) {
    case 'h1': run('formatBlock', '<h1>'); break;
    case 'h2': run('formatBlock', '<h2>'); break;
    case 'h3': run('formatBlock', '<h3>'); break;
    case 'p': run('formatBlock', '<p>'); break;
    case 'quote': run('formatBlock', '<blockquote>'); break;
    case 'code': run('formatBlock', '<pre>'); break;
    case 'bold': run('bold'); break;
    case 'italic': run('italic'); break;
    case 'underline': run('underline'); break;
    case 'strike': run('strikeThrough'); break;
    case 'ul': run('insertUnorderedList'); break;
    case 'ol': run('insertOrderedList'); break;
    case 'clear': run('removeFormat'); break;
    case 'undo': run('undo'); break;
    case 'alignLeft': run('justifyLeft'); break;
    case 'alignCenter': run('justifyCenter'); break;
    case 'alignRight': run('justifyRight'); break;
    case 'justify': run('justifyFull'); break;
    case 'indent': run('indent'); break;
    case 'outdent': run('outdent'); break;
    case 'sup': run('superscript'); break;
    case 'sub': run('subscript'); break;
    case 'hr': run('insertHorizontalRule'); break;
    case 'check': docInsertHtml('<ul class="doc-check"><li><input type="checkbox" contenteditable="false">&nbsp;Feladat</li></ul><p><br></p>'); return;
    case 'eq': {
      if (typeof docInsertEquation === 'function') { docInsertEquation(); return; }
      promptDialog({
        title: 'Egyenlet beszúrása',
        sub: 'Írd be az egyenletet egyszerű szövegként (a szerkesztő és az export is dőlt, matematikai betűtípussal jeleníti meg).',
        label: 'Az egyenlet', value: '', placeholder: 'pl. E = mc²  vagy  a² + b² = c²', confirmLabel: 'Beszúrás'
      }).then((eq) => {
        const t = String(eq || '').trim(); if (!t) return;
        docInsertHtml(`<span class="doc-eq" contenteditable="true">${esc(t)}</span>&nbsp;`);
      });
      return;
    }
    case 'table': docInsertHtml(docTableHtml()); return;
    case 'image': { const f = v.querySelector('#stDocImgFile'); if (f) f.click(); return; }
    case 'pagebreak': docInsertHtml('<div class="page-break" contenteditable="false"><span>Oldaltörés</span></div><p><br></p>'); return;
    case 'toc': docInsertHtml(docTocHtml()); return;
    case 'link': {
      const cur = st.selRange ? String(st.selRange.toString() || '').trim() : '';
      promptDialog({
        title: 'Hivatkozás beszúrása',
        sub: cur ? `A kijelölt szöveg („${cur.slice(0, 60)}”) lesz a hivatkozás szövege.` : 'A hivatkozás szövege a link címe lesz.',
        label: 'A link címe (URL)', value: 'https://', placeholder: 'https://pelda.hu', confirmLabel: 'Beszúrás'
      }).then((url) => {
        const u = String(url || '').trim(); if (!u) return;
        const href = /^https?:\/\//i.test(u) ? u : `https://${u.replace(/^\/+/, '')}`;
        const text = (cur || href).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
        docInsertHtml(`<a href="${href.replace(/"/g, '%22')}">${text}</a>&nbsp;`);
      });
      return;
    }
    default: return;
  }
  docSaveSel(ed);
  stMarkDirty('docs');
  docUpdateCount();
}

async function docImageGen(btn) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const ed = v.querySelector('#stDocPage'); if (!ed) return;
  const selText = st.selRange ? String(st.selRange.toString() || '').trim().slice(0, 300) : '';
  const title = String((v.querySelector('#stDocTitleEdit') || {}).value || st.rec.doc.title || '').trim();
  const prompt = await promptDialog({
    title: 'Kép generálása',
    sub: 'Írd le, mi legyen a képen. A kép a dokumentumba kerül a kijelölt helyre (vagy a végére).',
    label: 'A kép leírása', value: selText || title, placeholder: 'pl. Egy naplemente a Balaton felett, akvarell stílusban', confirmLabel: 'Készítés'
  });
  if (!prompt) return;
  if (btn) btn.disabled = true;
  toast('A kép készül…');
  let res = null;
  try { res = await inv('image:generate', { prompt, size: '1024x1024', count: 1 }); } catch (_) { res = null; }
  if (btn) btn.disabled = false;
  if (!res || !res.ok || !res.files || !res.files.length) { toast((res && res.error) || 'Nem sikerült képet készíteni.', 'error'); return; }
  const f = res.files[0];
  if (!f || !f.dataUrl) { toast('A kép adatai nem érkeztek meg.', 'error'); return; }
  ed.focus(); docRestoreSel(ed);
  docInsertImage(f.dataUrl, prompt.slice(0, 120));
  await stSave('docs');
  toast(res.demo ? 'Demó mód: a kép helyben készült, és a dokumentumba került.' : 'A kép elkészült és a dokumentumba került.', 'ok');
}

async function docAiRun(btn) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const ed = v.querySelector('#stDocPage'); if (!ed) return;
  const taskEl = v.querySelector('#stDocAiTask'); const langEl = v.querySelector('#stDocAiLang'); const instrEl = v.querySelector('#stDocAiInstr');
  const task = String((taskEl && taskEl.value) || 'write');
  const targetLang = String((langEl && langEl.value) || 'angol');
  const instruction = String((instrEl && instrEl.value) || '').trim();
  const wholeText = String(ed.innerText || ed.textContent || '').trim();
  const sel = st.selRange && ed.contains(st.selRange.commonAncestorContainer) ? String(st.selRange.toString() || '').trim() : '';
  const wholeTasks = ['write', 'table', 'outline'];
  if (wholeTasks.includes(task) && !instruction) { toast('Írd le a fenti mezőbe, miről szóljon a tartalom.', 'error'); if (instrEl) instrEl.focus(); return; }
  if (!wholeTasks.includes(task) && !sel && !wholeText) { toast('Előbb írj valamit a dokumentumba, vagy jelölj ki egy részt.', 'error'); return; }
  const payload = {
    op: 'doc', task, instruction, targetLang,
    title: String((v.querySelector('#stDocTitleEdit') || {}).value || st.rec.doc.title || ''),
    context: wholeText.slice(-6000)
  };
  if (wholeTasks.includes(task)) payload.text = '';
  else if (task === 'continue') payload.text = sel || wholeText.slice(-6000);
  else payload.text = sel || wholeText.slice(0, 12000);
  const replaceSel = !wholeTasks.includes(task) && !!sel && !!st.selRange;
  const replaceWhole = ['rewrite', 'shorten', 'translate'].includes(task) && !sel && !!wholeText;
  if (replaceWhole) {
    const ok = await confirmDialog({
      title: 'A teljes dokumentum átírása',
      message: 'Nincs kijelölt szöveg, ezért az AI a teljes dokumentumot fogja átírni. A régit a Ctrl+Z visszahozza. Folytatod?',
      confirmLabel: 'Folytatás', cancelLabel: 'Mégse', danger: false
    });
    if (!ok) return;
  }
  if (btn) btn.disabled = true;
  stSetStatus('docs', 'Az AI dolgozik…', 'busy');
  let res = null;
  try { res = await inv('studios:ai', payload); } catch (_) { res = null; }
  if (btn) btn.disabled = false;
  stRefreshStatus('docs');
  if (!res || !res.ok || !res.html) { toast((res && res.error) || 'Az AI nem tudott válaszolni.', 'error'); return; }
  const html = String(res.html);
  ed.focus();
  if (replaceWhole) {
    ed.innerHTML = html;
    docSaveSel(ed);
  } else if (replaceSel) {
    docRestoreSel(ed);
    let done = false;
    try { done = document.execCommand('insertHTML', false, html); } catch (_) { done = false; }
    if (!done) docInsertHtml(html); else { docSaveSel(ed); stMarkDirty('docs'); }
  } else {
    docInsertHtml(html);
  }
  stMarkDirty('docs');
  await stSave('docs');
  toast(res.source === 'demo' ? (res.notice || 'Demó mód: a tartalom helyben készült.') : 'Az AI elkészült.', 'ok');
}

/* -------------------- TreeDocs 0.6.0: Word-szintű eszközök -------------------- */
function docEd() { const v = stView('docs'); return v ? v.querySelector('#stDocPage') : null; }
function docWordCount(text) {
  const raw = String(text || ''); const t = raw.replace(/\s+/g, ' ').trim();
  return { words: t ? t.split(' ').length : 0, chars: raw.replace(/\s+/g, '').length };
}
function docUpdateCount() {
  const v = stView('docs'); if (!v) return;
  const el = v.querySelector('#stDocWords'); const ed = docEd(); if (!el || !ed) return;
  const c = docWordCount(ed.innerText || ed.textContent || '');
  el.textContent = `${c.words} szó · ${c.chars} karakter`;
}
/* A kijelölésben érintett bekezdés-szintű blokkok (a legbelső blokk-elemek). */
function docBlocksInSelection(ed) {
  const sel = window.getSelection(); if (!sel || !sel.rangeCount) return [];
  const r = sel.getRangeAt(0);
  if (!ed.contains(r.commonAncestorContainer)) return [];
  const BLK = 'p, li, h1, h2, h3, h4, blockquote, pre, td, th, div';
  return Array.from(ed.querySelectorAll(BLK)).filter((b) => {
    try { return r.intersectsNode(b) && !b.querySelector(BLK) && !b.closest('.trs-doc-wm') && !b.classList.contains('toc'); } catch (_) { return false; }
  });
}
function docBlockStyle(prop, value) {
  const st = STUDIOS_UI.d; const ed = docEd(); if (!ed) return;
  ed.focus(); docRestoreSel(ed);
  const bs = docBlocksInSelection(ed);
  if (!bs.length) { toast('Előbb állj egy bekezdésre vagy jelölj ki szöveget.', 'error'); return; }
  bs.forEach((b) => { b.style[prop] = value; });
  docSaveSel(ed); stMarkDirty('docs');
}
function docSetFont(name) {
  const st = STUDIOS_UI.d; const ed = docEd(); if (!ed) return;
  ed.focus(); docRestoreSel(ed);
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) { toast('Előbb jelölj ki egy szöveget.', 'error'); return; }
  try { document.execCommand('styleWithCSS', false, true); document.execCommand('fontName', false, name); } catch (_) { /* ignore */ }
  docSaveSel(ed); stMarkDirty('docs');
}
/* Betűméret pixelben: az execCommand csak 1–7-es méretet ismer, ezért a 7-est cseréljük valódi px méretre. */
function docSetFontSize(px) {
  const st = STUDIOS_UI.d; const ed = docEd(); if (!ed) return;
  ed.focus(); docRestoreSel(ed);
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) { toast('Előbb jelölj ki egy szöveget.', 'error'); return; }
  try {
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontSize', false, '7');
    Array.from(ed.querySelectorAll('font[size="7"]')).forEach((f) => {
      const sp = document.createElement('span'); sp.style.fontSize = Number(px) + 'px';
      while (f.firstChild) sp.appendChild(f.firstChild);
      f.replaceWith(sp);
    });
  } catch (_) { /* ignore */ }
  docSaveSel(ed); stMarkDirty('docs');
}
/* ----- keresés és csere ----- */
function docTextNodes() {
  const ed = docEd(); if (!ed) return [];
  const out = [];
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.length) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement;
      if (p && p.closest('.trs-doc-wm')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let n; while ((n = w.nextNode())) out.push(n);
  return out;
}
function docFindMatches(q) {
  const query = String(q || ''); if (!query) return [];
  const lower = query.toLowerCase(); const res = [];
  docTextNodes().forEach((n) => {
    const s = n.nodeValue.toLowerCase(); let i = s.indexOf(lower);
    while (i >= 0) { res.push({ node: n, start: i, end: i + query.length }); i = s.indexOf(lower, i + query.length); }
  });
  return res;
}
function docSelectRange(node, start, end) {
  const r = document.createRange(); r.setStart(node, start); r.setEnd(node, end);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  const el = node.parentElement;
  if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { /* ignore */ } }
  STUDIOS_UI.d.selRange = r.cloneRange();
}
function docFindStep(dir) {
  const st = STUDIOS_UI.d; const v = stView('docs'); const ed = docEd(); if (!v || !ed) return null;
  const qEl = v.querySelector('#stDocFind'); const query = String((qEl && qEl.value) || ''); const cnt = v.querySelector('#stDocFindCount');
  if (!query) { if (cnt) cnt.textContent = ''; return null; }
  const ms = docFindMatches(query);
  if (!ms.length) { if (cnt) cnt.textContent = 'Nincs találat'; return null; }
  let idx = Number(st.findIdx); if (!Number.isFinite(idx)) idx = -1;
  if (dir < 0) idx = idx <= 0 ? ms.length - 1 : idx - 1; else idx = (idx + 1) % ms.length;
  st.findIdx = idx;
  ed.focus();
  docSelectRange(ms[idx].node, ms[idx].start, ms[idx].end);
  if (cnt) cnt.textContent = `${idx + 1} / ${ms.length}`;
  return ms[idx];
}
function docReplaceCurrent() {
  const st = STUDIOS_UI.d; const v = stView('docs'); const ed = docEd(); if (!v || !ed) return;
  const query = String((v.querySelector('#stDocFind') || {}).value || ''); const repl = String((v.querySelector('#stDocRepl') || {}).value || '');
  if (!query) return;
  const sel = window.getSelection();
  const cur = sel && sel.rangeCount ? String(sel.toString() || '') : '';
  if (cur.toLowerCase() !== query.toLowerCase()) { docFindStep(1); return; }
  ed.focus();
  let ok = false;
  try { ok = document.execCommand('insertText', false, repl); } catch (_) { ok = false; }
  if (!ok) { try { const r = sel.getRangeAt(0); r.deleteContents(); r.insertNode(document.createTextNode(repl)); } catch (_e) { /* ignore */ } }
  st.findIdx = Math.max(-1, Number(st.findIdx) - 1);
  stMarkDirty('docs'); docUpdateCount();
  docFindStep(1);
}
function docReplaceAll() {
  const st = STUDIOS_UI.d; const v = stView('docs'); const ed = docEd(); if (!v || !ed) return;
  const query = String((v.querySelector('#stDocFind') || {}).value || ''); const repl = String((v.querySelector('#stDocRepl') || {}).value || '');
  const cnt = v.querySelector('#stDocFindCount');
  if (!query) return;
  const rx = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  let total = 0;
  docTextNodes().forEach((n) => {
    const before = n.nodeValue;
    const after = before.replace(rx, () => { total++; return repl; });
    if (after !== before) n.nodeValue = after;
  });
  if (cnt) cnt.textContent = total ? `${total} találat kicserélve` : 'Nincs találat';
  if (total) { st.findIdx = -1; stMarkDirty('docs'); docUpdateCount(); }
}
/* ----- oldalbeállítás és vízjel (élő lap-előnézet a szerkesztőben) ----- */
function applyDocPageStyle() {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const doc = st.rec.doc || {};
  const ps = Object.assign({ size: 'A4', orientation: 'portrait', margin: 18 }, doc.pageSetup || {});
  const page = v.querySelector('#stDocPage'); const scroll = v.querySelector('.trs-doc-scroll'); if (!page || !scroll) return;
  const SIZES = { A4: [210, 297], Letter: [216, 279], A5: [148, 210], A3: [297, 420] };
  const wh = SIZES[ps.size] || SIZES.A4;
  const wmm = ps.orientation === 'landscape' ? wh[1] : wh[0]; const hmm = ps.orientation === 'landscape' ? wh[0] : wh[1];
  const pxW = Math.round(wmm * 3.7795); const pxH = Math.round(hmm * 3.7795);
  const pad = Math.round(Math.max(5, Math.min(45, Number(ps.margin) || 18)) * 3.7795);
  const avail = Math.max(240, (scroll.clientWidth || 700) - 24);
  const scale = Math.min(1, avail / pxW);
  page.style.width = pxW + 'px'; page.style.maxWidth = 'none'; page.style.minHeight = pxH + 'px';
  page.style.padding = `${pad}px ${pad}px`;
  page.style.zoom = String(Math.round(scale * 1000) / 1000);
  let wm = page.querySelector('.trs-doc-wm');
  const text = String(doc.watermark || '').trim();
  if (text) {
    if (!wm) { wm = document.createElement('div'); wm.className = 'trs-doc-wm'; wm.contentEditable = 'false'; page.appendChild(wm); }
    wm.textContent = text;
    wm.style.fontSize = Math.round(Math.max(28, Math.min(160, pxW * 0.11))) + 'px';
  } else if (wm) wm.remove();
  scroll.classList.toggle('trs-doc-dark', !!st.dark);
}
function docFillPageForm() {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const doc = st.rec.doc || {}; const ps = Object.assign({ size: 'A4', orientation: 'portrait', margin: 18 }, doc.pageSetup || {});
  const set = (sel, val) => { const el = v.querySelector(sel); if (el && String(el.value) !== String(val)) el.value = val; };
  set('#stDocPageSize', ps.size); set('#stDocPageOrient', ps.orientation); set('#stDocMargin', ps.margin); set('#stDocWmText', doc.watermark || '');
}
function docSetPageField(field, value) {
  const st = STUDIOS_UI.d; if (!st.rec) return;
  const doc = st.rec.doc;
  const ps = Object.assign({ size: 'A4', orientation: 'portrait', margin: 18 }, doc.pageSetup || {});
  if (field === 'size') ps.size = ['A4', 'Letter', 'A5', 'A3'].includes(value) ? value : 'A4';
  else if (field === 'orientation') ps.orientation = value === 'landscape' ? 'landscape' : 'portrait';
  else if (field === 'margin') { let n = Number(value); if (!Number.isFinite(n)) n = 18; ps.margin = Math.max(5, Math.min(45, Math.round(n))); }
  doc.pageSetup = ps;
  applyDocPageStyle(); stMarkDirty('docs');
}
function docSetWatermark(value) {
  const st = STUDIOS_UI.d; if (!st.rec) return;
  st.rec.doc.watermark = String(value || '').slice(0, 80);
  applyDocPageStyle(); stMarkDirty('docs');
}
/* ----- megjegyzések ----- */
function docRenderComments() {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const list = v.querySelector('#stDocCmtList'); if (!list) return;
  const cs = (st.rec.doc.comments || []);
  if (!cs.length) { list.innerHTML = '<div class="trs-doc-empty">Még nincs megjegyzés.</div>'; return; }
  list.innerHTML = cs.map((c) => `<div class="trs-doc-item${c.resolved ? ' resolved' : ''}" data-cmt-id="${esc(c.id)}">
      ${c.quote ? `<div class="trs-doc-item-q">„${esc(String(c.quote).slice(0, 160))}”</div>` : ''}
      <div class="trs-doc-item-t">${esc(c.text)}</div>
      <div class="trs-doc-item-meta">${esc(c.author || 'Te')} · ${esc(c.at ? new Date(Number(c.at)).toLocaleString('hu-HU') : '')}${c.resolved ? ' · megoldva' : ''}</div>
      <div class="trs-doc-item-acts">
        ${c.quote ? `<button type="button" class="btn btn-ghost btn-sm" data-doc-cmt="go" data-id="${esc(c.id)}" title="Ugrás a szövegre">Ugrás</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-doc-cmt="toggle" data-id="${esc(c.id)}" title="Megoldottnak jelölés / újranyitás">${c.resolved ? 'Újranyitás' : 'Megoldva'}</button>
        <button type="button" class="btn btn-ghost btn-sm danger" data-doc-cmt="del" data-id="${esc(c.id)}" title="A megjegyzés törlése">Törlés</button>
      </div></div>`).join('');
}
function docMarkSelection(id) {
  const ed = docEd(); if (!ed) return false;
  const sel = window.getSelection(); if (!sel || !sel.rangeCount) return false;
  const r = sel.getRangeAt(0); if (r.collapsed || !ed.contains(r.commonAncestorContainer)) return false;
  try {
    const mark = document.createElement('mark'); mark.className = 'doc-cmt'; mark.dataset.cid = id;
    r.surroundContents(mark); return true;
  } catch (_) {
    try {
      const frag = r.extractContents(); const mark = document.createElement('mark'); mark.className = 'doc-cmt'; mark.dataset.cid = id;
      mark.appendChild(frag); r.insertNode(mark); return true;
    } catch (_e) { return false; }
  }
}
function docUnmark(id) {
  const ed = docEd(); if (!ed) return;
  Array.from(ed.querySelectorAll(`mark.doc-cmt[data-cid="${id}"]`)).forEach((m) => {
    const p = m.parentNode; if (!p) return;
    while (m.firstChild) p.insertBefore(m.firstChild, m);
    p.removeChild(m);
    try { p.normalize(); } catch (_) { /* ignore */ }
  });
}
function docGoToComment(c) {
  const v = stView('docs'); const ed = docEd(); if (!v || !ed || !c) return;
  const mark = ed.querySelector(`mark.doc-cmt[data-cid="${c.id}"]`);
  if (mark) {
    try {
      mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const r = document.createRange(); r.selectNodeContents(mark);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    } catch (_) { /* ignore */ }
    return;
  }
  const q = String(c.quote || '').slice(0, 60); if (!q) { toast('A megjegyzés szövege már nincs a dokumentumban.', 'error'); return; }
  const ms = docFindMatches(q);
  if (ms.length) { ed.focus(); docSelectRange(ms[0].node, ms[0].start, ms[0].end); toast('A hivatkozott szöveg megjelölve a dokumentumban.'); }
  else toast('A megjegyzés szövege már nincs a dokumentumban.', 'error');
}
async function docAddComment() {
  const st = STUDIOS_UI.d; const v = stView('docs'); const ed = docEd(); if (!v || !ed || !st.rec) return;
  const sel = window.getSelection();
  let quote = sel && sel.rangeCount && ed.contains(sel.anchorNode) ? String(sel.toString() || '').trim() : '';
  if (!quote && st.selRange) quote = String(st.selRange.toString() || '').trim();
  if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) docSaveSel(ed);
  const text = await promptDialog({
    title: 'Megjegyzés hozzáadása',
    sub: quote ? `A kijelölt szöveghez: „${quote.slice(0, 80)}”` : 'Írd le a megjegyzést. Ha előbb kijelölsz egy részt a dokumentumban, a megjegyzés ahhoz a szöveghez kapcsolódik.',
    label: 'A megjegyzés szövege', value: '', placeholder: 'pl. Ezt a bekezdést még pontosítani kell', confirmLabel: 'Hozzáadás'
  });
  if (!text) return;
  const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), quote: quote.slice(0, 300), text: String(text).slice(0, 2000), author: 'Te', at: Date.now(), resolved: false };
  st.rec.doc.comments = [...(st.rec.doc.comments || []), c];
  if (quote) { ed.focus(); docRestoreSel(ed); docMarkSelection(c.id); }
  docRenderComments(); stMarkDirty('docs');
  toast('A megjegyzés hozzáadva.', 'ok');
}
function docCommentAction(act, id) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v || !st.rec) return;
  const cs = st.rec.doc.comments || [];
  const c = cs.find((x) => x.id === id);
  if (act === 'add') { docAddComment(); return; }
  if (!c) return;
  if (act === 'go') { docGoToComment(c); return; }
  if (act === 'toggle') {
    c.resolved = !c.resolved;
    Array.from((docEd() || { querySelectorAll: () => [] }).querySelectorAll(`mark.doc-cmt[data-cid="${id}"]`)).forEach((m) => m.classList.toggle('resolved', c.resolved));
    docRenderComments(); stMarkDirty('docs');
    return;
  }
  if (act === 'del') {
    docUnmark(id);
    st.rec.doc.comments = cs.filter((x) => x.id !== id);
    docRenderComments(); stMarkDirty('docs');
    toast('A megjegyzés törölve.', 'ok');
  }
}
/* ----- korábbi verziók (TreeDocs és TreeSlides) ----- */
async function loadStudioVersions(kind) {
  const k = stKind(kind); const st = stSt(k); const v = stView(k); if (!v || !st.id) return;
  const list = v.querySelector(k === 'slides' ? '#stSlideVerList' : '#stDocVerList'); if (!list) return;
  list.innerHTML = '<div class="trs-doc-empty">Betöltés…</div>';
  let res = null; try { res = await inv('studios:versions', { kind: k, id: st.id }); } catch (_) { res = null; }
  if (!res || !res.ok) { list.innerHTML = `<div class="trs-doc-empty">${esc((res && res.error) || 'A verziók listája nem érhető el.')}</div>`; return; }
  const vs = res.versions || [];
  if (!vs.length) { list.innerHTML = '<div class="trs-doc-empty">Még nincs korábbi verzió – az első mentéskor készül.</div>'; return; }
  list.innerHTML = vs.map((x) => `<div class="trs-doc-item">
      <div class="trs-doc-item-t"><b>${esc(x.at ? new Date(Number(x.at)).toLocaleString('hu-HU') : x.name)}</b></div>
      <div class="trs-doc-item-meta">${esc(x.title || 'Névtelen')} · ${k === 'slides' ? `${Number(x.slides) || 0} dia` : `${Number(x.words) || 0} szó`} · ${Math.max(1, Math.round((Number(x.size) || 0) / 1024))} kB</div>
      <div class="trs-doc-item-acts"><button type="button" class="btn btn-ghost btn-sm" data-doc-ver="restore" data-name="${esc(x.name)}" title="A dokumentum visszaállítása erre a verzióra">Visszaállítás</button></div>
    </div>`).join('');
}
async function restoreStudioVersion(kind, name) {
  const k = stKind(kind); const st = stSt(k); if (!st.id || !name) return;
  const ok = await confirmDialog({
    title: 'Korábbi verzió visszaállítása',
    message: 'A dokumentum tartalma erre a korábbi állapotra áll vissza. A mostani állapot is megmarad korábbi verzióként, így bármikor visszatérhetsz hozzá. Folytatod?',
    confirmLabel: 'Visszaállítás', cancelLabel: 'Mégse', danger: false
  });
  if (!ok) return;
  const res = await inv('studios:restoreVersion', { kind: k, id: st.id, name });
  if (!res || !res.ok) { toast((res && res.error) || 'A visszaállítás nem sikerült.', 'error'); return; }
  await stReloadOpen(k);
  if (st.docPanel === 'versions') loadStudioVersions(k);
  toast('A korábbi verzió visszaállítva.', 'ok');
}
/* ----- panelváltás a TreeDocs szerkesztőben ----- */
function docTogglePanel(name) {
  const st = STUDIOS_UI.d; const v = stView('docs'); if (!v) return;
  const next = (st.docPanel || '') === name ? '' : name;
  st.docPanel = next;
  $$('[data-doc-panel]', v).forEach((p) => { p.hidden = p.dataset.docPanel !== next; });
  $$('[data-st-docpanel]', v).forEach((b) => b.classList.toggle('active', b.dataset.stDocpanel === next));
  if (next === 'page') docFillPageForm();
  if (next === 'comments') docRenderComments();
  if (next === 'versions') loadStudioVersions('docs');
  if (next === 'find') { const f = v.querySelector('#stDocFind'); if (f) { f.focus(); f.select(); } }
  if (next === 'insert' && typeof docRenderBookmarks === 'function') docRenderBookmarks();
  if (next === 'spell' && typeof docSpellPanel === 'function') docSpellPanel();
  if (next === 'track' && typeof docRenderTrackList === 'function') docRenderTrackList();
  if (next === 'share' && typeof docSharePanel === 'function') docSharePanel();
}
/* ----- diktálás (a böngésző beépített beszédfelismerése, ha van) ----- */
function docDictate(btn) {
  const st = STUDIOS_UI.d; const ed = docEd(); if (!ed) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('A diktálás ezen a gépen nem érhető el (a beszédfelismerés hiányzik).', 'error'); return; }
  if (st.dict) { try { st.dict.stop(); } catch (_) { /* ignore */ } return; }
  let rec;
  try { rec = new SR(); } catch (_) { toast('A diktálás nem indítható.', 'error'); return; }
  rec.lang = 'hu-HU'; rec.continuous = true; rec.interimResults = true;
  st.dict = rec;
  if (btn) { btn.dataset.label = btn.innerHTML; btn.classList.add('active'); btn.innerHTML = '⏹ Diktálás leállítása'; }
  ed.focus(); docRestoreSel(ed);
  const stop = (msg, cls) => {
    if (st.dict === rec) st.dict = null;
    if (btn) { btn.classList.remove('active'); if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
    if (msg) toast(msg, cls || '');
  };
  rec.onresult = (ev) => {
    let finalText = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) finalText += r[0].transcript; }
    if (finalText.trim()) docInsertHtml(esc(finalText.trim()) + ' ');
  };
  rec.onerror = (ev) => {
    const code = ev && ev.error;
    stop(code === 'not-allowed' ? 'A mikrofon használatát nem engedélyezted.' : code === 'network' ? 'A diktáláshoz internetes beszédfelismerés kell, ami most nem érhető el.' : 'A diktálás megszakadt (' + (code || 'hiba') + ').', 'error');
  };
  rec.onend = () => { if (st.dict === rec) stop(''); };
  try { rec.start(); toast('Diktálás… beszélj, a szöveg a kurzor helyére kerül.'); } catch (_) { stop('A diktálás nem indítható.', 'error'); }
}

function bindDocEditor(v) {
  const tb = v.querySelector('#stDocToolbar');
  if (tb) {
    tb.addEventListener('mousedown', (e) => { if (e.target.closest('input, select, .trs-color')) return; e.preventDefault(); });
    tb.addEventListener('click', (e) => {
      const b = e.target.closest('[data-st-cmd]');
      if (!b) return;
      e.preventDefault();
      docExec(b.dataset.stCmd);
    });
  }
  const color = v.querySelector('#stDocColor');
  if (color) color.addEventListener('input', () => {
    const st = STUDIOS_UI.d; const vv = stView('docs'); if (!vv || !st.rec) return;
    const ed = vv.querySelector('#stDocPage'); if (!ed) return;
    ed.focus(); docRestoreSel(ed);
    try { document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, color.value); document.execCommand('styleWithCSS', false, false); } catch (_) { /* ignore */ }
    docSaveSel(ed); stMarkDirty('docs');
  });
  const hi = v.querySelector('#stDocHi');
  if (hi) hi.addEventListener('input', () => {
    const st = STUDIOS_UI.d; const vv = stView('docs'); if (!vv || !st.rec) return;
    const ed = vv.querySelector('#stDocPage'); if (!ed) return;
    ed.focus(); docRestoreSel(ed);
    try { document.execCommand('styleWithCSS', false, true); document.execCommand('hiliteColor', false, hi.value); document.execCommand('styleWithCSS', false, false); } catch (_) { /* ignore */ }
    docSaveSel(ed); stMarkDirty('docs');
  });
  const page = v.querySelector('#stDocPage');
  if (page) {
    page.addEventListener('input', () => { stMarkDirty('docs'); docUpdateCount(); });
    page.addEventListener('keyup', () => docSaveSel(page));
    page.addEventListener('mouseup', () => docSaveSel(page));
    page.addEventListener('blur', () => docSaveSel(page));
    page.addEventListener('click', (e) => {
      const cb = e.target && e.target.closest ? e.target.closest('input[type="checkbox"]') : null;
      if (cb) { setTimeout(() => { if (cb.checked) cb.setAttribute('checked', ''); else cb.removeAttribute('checked'); stMarkDirty('docs'); }, 0); }
    });
    page.addEventListener('paste', (e) => {
      const cd = e.clipboardData; if (!cd) return;
      const items = cd.items ? Array.from(cd.items) : [];
      const img = items.find((it) => it.kind === 'file' && /^image\//.test(it.type || ''));
      if (img) {
        e.preventDefault();
        const f = img.getAsFile(); if (!f) return;
        const fr = new FileReader();
        fr.onload = async () => {
          docInsertImage(String(fr.result || ''), String(f.name || '').replace(/\.[a-z0-9]+$/i, ''));
          await stSave('docs');
          toast('A kép beillesztve a dokumentumba.', 'ok');
        };
        fr.onerror = () => toast('A kép beolvasása nem sikerült.', 'error');
        fr.readAsDataURL(f);
        return;
      }
      const text = cd.getData('text/plain');
      if (typeof text === 'string' && text.length) {
        e.preventDefault();
        docInsertHtml(esc(text).replace(/\r?\n/g, '<br>'));
      }
    });
  }
  const tEl = v.querySelector('#stDocTitleEdit');
  if (tEl) tEl.addEventListener('input', () => { const st = STUDIOS_UI.d; if (!st.rec) return; st.rec.doc.title = tEl.value; stMarkDirty('docs'); });
  const hEl = v.querySelector('#stDocHeader');
  if (hEl) hEl.addEventListener('input', () => { const st = STUDIOS_UI.d; if (!st.rec) return; st.rec.doc.header = hEl.value; stMarkDirty('docs'); });
  const fEl = v.querySelector('#stDocFooter');
  if (fEl) fEl.addEventListener('input', () => { const st = STUDIOS_UI.d; if (!st.rec) return; st.rec.doc.footer = fEl.value; stMarkDirty('docs'); });
  const file = v.querySelector('#stDocImgFile');
  if (file) file.addEventListener('change', () => {
    const st = STUDIOS_UI.d; const f = file.files && file.files[0]; if (!f || !st.rec) return;
    const fr = new FileReader();
    fr.onload = async () => {
      docInsertImage(String(fr.result || ''), String(f.name || '').replace(/\.[a-z0-9]+$/i, ''));
      await stSave('docs');
      toast('A kép beillesztve a dokumentumba.', 'ok');
    };
    fr.onerror = () => toast('A kép beolvasása nem sikerült.', 'error');
    fr.readAsDataURL(f);
    file.value = '';
  });
  const ed = v.querySelector('#stDocEditor');
  if (ed) ed.addEventListener('keydown', (e) => {
    const key = String(e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === 's') { e.preventDefault(); stSave('docs', { toast: true }); return; }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === 'f') { e.preventDefault(); docTogglePanel('find'); return; }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key === 'k') {
      const p = v.querySelector('#stDocPage');
      if (p && p.contains(document.activeElement)) { e.preventDefault(); docExec('link'); }
    }
  });
  /* --- 0.6.0: második eszköztár, panelek (keresés, oldal, megjegyzések, verziók) --- */
  const tb2 = v.querySelector('#stDocToolbar2');
  if (tb2) {
    tb2.addEventListener('mousedown', (e) => { if (e.target.closest('input, select')) return; e.preventDefault(); });
    tb2.addEventListener('click', (e) => {
      const p = e.target.closest('[data-st-docpanel]');
      if (!p) return;
      e.preventDefault();
      docTogglePanel(p.dataset.stDocpanel);
    });
  }
  const fontSel = v.querySelector('#stDocFont');
  if (fontSel) fontSel.addEventListener('change', () => {
    const name = fontSel.value; fontSel.value = '';
    if (name) docSetFont(name);
  });
  const sizeSel = v.querySelector('#stDocSize');
  if (sizeSel) sizeSel.addEventListener('change', () => {
    const px = sizeSel.value; sizeSel.value = '';
    if (px) docSetFontSize(px);
  });
  const lineSel = v.querySelector('#stDocLine');
  if (lineSel) lineSel.addEventListener('change', () => {
    const val = lineSel.value; lineSel.value = '';
    if (val) docBlockStyle('lineHeight', val);
  });
  const panels = v.querySelector('#stDocPanels');
  if (panels) {
    panels.addEventListener('click', (e) => {
      const fb = e.target.closest('[data-doc-find]');
      if (fb) {
        const a = fb.dataset.docFind;
        if (a === 'prev') docFindStep(-1); else if (a === 'next') docFindStep(1);
        else if (a === 'repl') docReplaceCurrent(); else if (a === 'all') docReplaceAll();
        return;
      }
      const cb = e.target.closest('[data-doc-cmt]');
      if (cb) { docCommentAction(cb.dataset.docCmt, cb.dataset.id); return; }
      const vb = e.target.closest('[data-doc-ver]');
      if (vb) {
        if (vb.dataset.docVer === 'refresh') loadStudioVersions('docs');
        else if (vb.dataset.docVer === 'restore') restoreStudioVersion('docs', vb.dataset.name);
      }
    });
    panels.addEventListener('keydown', (e) => {
      if (e.target && e.target.id === 'stDocFind') {
        if (e.key === 'Enter') { e.preventDefault(); docFindStep(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); docTogglePanel('find'); const edd = docEd(); if (edd) edd.focus(); }
      } else if (e.target && e.target.id === 'stDocRepl' && e.key === 'Enter') { e.preventDefault(); docReplaceCurrent(); }
    });
    panels.addEventListener('input', (e) => {
      const id = e.target && e.target.id;
      if (id === 'stDocFind') {
        const st = STUDIOS_UI.d; st.findIdx = -1;
        const q = String(e.target.value || ''); const cnt = v.querySelector('#stDocFindCount');
        if (q) docFindStep(1); else if (cnt) cnt.textContent = '';
      } else if (id === 'stDocMargin') {
        if (String(e.target.value || '') !== '') docSetPageField('margin', e.target.value);
      } else if (id === 'stDocWmText') {
        docSetWatermark(e.target.value);
      }
    });
    panels.addEventListener('change', (e) => {
      const id = e.target && e.target.id;
      if (id === 'stDocPageSize') docSetPageField('size', e.target.value);
      else if (id === 'stDocPageOrient') docSetPageField('orientation', e.target.value);
      else if (id === 'stDocMargin') { docSetPageField('margin', e.target.value); const el = v.querySelector('#stDocMargin'); const st = STUDIOS_UI.d; if (el && st.rec) el.value = String((st.rec.doc.pageSetup || {}).margin || 18); }
    });
  }
  const scroll = v.querySelector('.trs-doc-scroll');
  if (scroll && typeof ResizeObserver !== 'undefined') {
    let lastW = 0;
    try {
      const ro = new ResizeObserver(() => {
        const w = scroll.clientWidth || 0;
        if (Math.abs(w - lastW) > 4) { lastW = w; applyDocPageStyle(); }
      });
      ro.observe(scroll);
    } catch (_) { /* ignore */ }
  }
  if (typeof docBind061 === 'function') { try { docBind061(v); } catch (_) { /* ignore */ } }
}

/* ================================ TreeSlides szerkesztő váza ================================ */
function stSlidesEditorHtml() {
  const fld = (forList, label, inner) => `<div class="trs-field" data-for="${forList}"><label class="trs-label">${label}</label>${inner}</div>`;
  const layoutOpts = [['title', 'Címdia'], ['section', 'Szakasz-elválasztó'], ['bullets', 'Felsorolás'], ['image', 'Kép'], ['two-col', 'Két oszlop'], ['quote', 'Idézet'], ['code', 'Kód'], ['table', 'Táblázat'], ['chart', 'Diagram'], ['blank', 'Üres']]
    .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const countOpts = [4, 5, 6, 7, 8, 10, 12].map((n) => `<option value="${n}"${n === 6 ? ' selected' : ''}>${n} dia</option>`).join('');
  const chartOpts = [['bar', 'Oszlopdiagram'], ['line', 'Vonaldiagram'], ['pie', 'Kördiagram']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const ALL = 'title section bullets image two-col quote code table chart blank';
  return `<div class="trs-editor" id="stSlideEditor">
    <div class="trs-ed-head">
      <button class="btn btn-ghost btn-sm" data-st-act="back" title="Vissza a diasorok listájához">${I('arrowLeft', 13)} Diasorok</button>
      <input class="trs-ed-title" id="stSlideTitleEdit" type="text" placeholder="A diasor címe" autocomplete="off" spellcheck="false">
      <span class="trs-ed-status" id="stSlideStatus"></span>
    </div>
    <div class="trs-ed-actions">
      <button class="btn btn-primary btn-sm" data-st-act="save" title="Mentés (Ctrl+S)">${I('check', 13)} Mentés</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-soft btn-sm" id="stSlidePlayBtn" data-st-act="play-cur" title="Lejátszás teljes képernyőn az aktuális diáktól">${I('play', 13)} Lejátszás</button>
      <button class="btn btn-soft btn-sm" data-st-act="export" data-format="pdf" title="Exportálás PDF-be (minden dia egy oldal)">${I('download', 13)} PDF</button>
      <button class="btn btn-soft btn-sm" data-st-act="export" data-format="pptx" title="Exportálás PowerPointba (.pptx)">${I('filePlus', 13)} PowerPoint</button>
      <button class="btn btn-soft btn-sm" data-st-act="export-images" title="Minden dia külön képként (PNG, 1280×720) egy mappába">${I('image', 13)} Képek</button>
      <button class="btn btn-soft btn-sm" data-st-act="export-native" title="Mentés .treeslides fájlként máshová – a szerkeszthető saját formátum">${I('file', 13)} .treeslides</button>
      <button class="btn btn-soft btn-sm" data-st-act="convert" title="Átalakítás más formátumba (PDF, PPTX, képek, HTML, videó…)">${I('refresh', 13)} Átalakítás…</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-soft btn-sm" id="stSlidePublishBtn" data-st-act="publish" title="Közzététel a treeai-app.web.app/pages/ címen">${I('globe', 13)} Közzététel</button>
      <button class="btn btn-soft btn-sm" id="stSlideUnpublishBtn" data-st-act="unpublish" hidden title="A közzététel visszavonása – a helyi diasor megmarad">Visszavonás</button>
      <button class="btn btn-soft btn-sm" id="stSlideOpenWebBtn" data-st-act="openweb" hidden title="A közzétett diasor megnyitása a böngészőben">${I('external', 13)} Web</button>
      <span class="trs-ed-sep"></span>
      <button class="btn btn-ghost btn-sm" data-st-act="save-template" title="A diasor mentése sablonként">${I('book', 13)} Sablon</button>
      <button class="btn btn-ghost btn-sm" data-st-act="duplicate" title="Másolat készítése">${I('copy', 13)} Duplikálás</button>
      <button class="btn btn-ghost btn-sm danger" data-st-act="delete" title="A diasor törlése">${I('trash', 13)} Törlés</button>
    </div>
    <div class="trs-deck-tools">
      <label class="trs-inline-label" for="stSlideTheme">Téma</label>
      <select class="trs-sel" id="stSlideTheme"><option value="forest">Erdő</option></select>
      <button class="btn btn-soft btn-sm" data-st-act="slide-add" title="Új dia beszúrása az aktuális után">${I('plus', 13)} Dia</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-dup" title="Az aktuális dia duplikálása">${I('copy', 13)} Duplikálás</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-up" title="A dia feljebb mozgatása">${I('arrowUp', 13)} Fel</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-down" title="A dia lejjebb mozgatása">${I('chevronDown', 13)} Le</button>
      <button class="btn btn-ghost btn-sm danger" data-st-act="slide-del" title="Az aktuális dia törlése">${I('trash', 13)} Dia törlése</button>
      <label class="trs-inline-label trs-check-label" title="Diaszámok megjelenítése a diák jobb alsó sarkában"><input type="checkbox" id="stSlideShowNumbers" checked> Diaszámozás</label>
      <button class="btn btn-ghost btn-sm" data-st-act="slide-versions" title="Korábbi verziók és visszaállítás">${I('clock', 13)} Verziók</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-video" title="Videó beszúrása a diára (hivatkozás vagy saját videófájl)">${I('play', 13)} Videó</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-el-add" title="Szabad pozíciójú elem: szöveg, kép, alakzat vagy videó – húzható, átméretezhető, mágneses vonalakkal">${I('plus', 13)} Elem</button>
      <label class="trs-inline-label trs-check-label" title="Mágneses segédvonalak: az elemek a dia közepéhez, széleihez és egymáshoz igazodnak"><input type="checkbox" id="stSlideSnap" checked> Mágneses vonalak</label>
      <button class="btn btn-soft btn-sm" data-st-act="slide-video-export" title="Videó export: a diasor lejátszva, WebM videóként (minden dia a megadott ideig)">${I('download', 13)} Videó export</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-remote" title="Telefonos távvezérlő: a telefon lépteti a diákat, látja a következő diát és a jegyzeteket">${I('smartphone', 13)} Távvezérlő</button>
      <button class="btn btn-soft btn-sm" data-st-act="slide-share" title="Megosztás és közös szerkesztés több TreeAI-felhasználóval, megjegyzésekkel">${I('users', 13)} Megosztás</button>
      <span class="trs-pub-url" id="stSlidePubUrl" hidden></span>
    </div>
    <div class="trs-doc-panels" id="stSlideVerPanel" hidden>
      <div class="trs-doc-panel">
        <button type="button" class="btn btn-soft btn-sm" data-doc-ver="refresh" title="A pillanatképek listájának frissítése">${I('refresh', 13)} Frissítés</button>
        <span class="trs-doc-panel-hint">Minden mentéskor pillanatkép készül (legfeljebb 15); innen bármelyik korábbi állapot visszaállítható.</span>
        <div class="trs-doc-list" id="stSlideVerList"></div>
      </div>
    </div>
    <div class="trs-slide-scroll">
      <div class="trs-thumbs" id="stSlideThumbs"></div>
      <div class="trs-preview-wrap"><div class="trs-preview" id="stSlidePreview"></div></div>
      <div class="trs-ai-deck">
        <div class="trs-sec-title">${I('sparkles', 13)} Diasor készítése AI-val</div>
        <textarea class="input trs-ai-instr" id="stDeckPrompt" rows="2" placeholder="Miről szóljon a diasor? Pl. „Éves beszámoló a 2026-os eredményekről, 8 dia, diagrammal és táblázattal.”"></textarea>
        <div class="trs-ai-row">
          <select class="trs-sel" id="stDeckCount" title="Hány dia legyen">${countOpts}</select>
          <button class="btn btn-primary btn-sm" data-st-act="ai-deck" title="Az AI teljes diasort készít a leírásból (a mostani diákat lecseréli)">${I('sparkles', 13)} Diasor készítése</button>
        </div>
        <div class="trs-ai-hint">Az AI a leírásból teljes diasort készít: cím, felsorolások, diagram, táblázat, idézet – a mostani diákat lecseréli. Egy diát a lenti mezőkkel, az „AI átírja” gombbal, vagy a „Kép AI-val” gombbal alakíthatsz.</div>
      </div>
      <div class="trs-form" id="stSlideForm">
        ${fld(ALL, 'Elrendezés', `<select class="trs-sel" id="stSlLayout">${layoutOpts}</select>`)}
        ${fld(ALL, 'Cím', '<input class="input" id="stSlTitle" type="text" placeholder="A dia címe" autocomplete="off">')}
        ${fld('title section blank', 'Alcím', '<input class="input" id="stSlSubtitle" type="text" placeholder="Alcím vagy rövid leírás" autocomplete="off">')}
        ${fld('bullets', 'Felsorolás', '<textarea class="input" id="stSlBullets" rows="5" placeholder="Soronként egy pont…"></textarea>')}
        ${fld('image', 'Kép', `<div class="trs-img-box"><img id="stSlImagePreview" alt="A dia képe" hidden><div class="trs-img-actions"><button type="button" class="btn btn-soft btn-sm" data-st-act="slide-image-up" title="Saját kép feltöltése a diára">${I('upload', 13)} Kép feltöltése</button><button type="button" class="btn btn-soft btn-sm" data-st-act="slide-image-gen" title="Az AI képet generál a dia tartalmából">${I('sparkles', 13)} Kép generálása AI-val</button></div></div>`)}
        ${fld('image', 'Képaláírás', '<input class="input" id="stSlCaption" type="text" placeholder="A kép alá kerülő rövid felirat" autocomplete="off">')}
        ${fld('two-col', 'Bal oszlop – cím', '<input class="input" id="stSlLeftTitle" type="text" placeholder="Bal oszlop címe" autocomplete="off">')}
        ${fld('two-col', 'Bal oszlop – szöveg', '<textarea class="input" id="stSlLeftText" rows="3" placeholder="Rövid bekezdés a bal oszlopba"></textarea>')}
        ${fld('two-col', 'Bal oszlop – felsorolás', '<textarea class="input" id="stSlLeftBullets" rows="3" placeholder="Soronként egy pont…"></textarea>')}
        ${fld('two-col', 'Jobb oszlop – cím', '<input class="input" id="stSlRightTitle" type="text" placeholder="Jobb oszlop címe" autocomplete="off">')}
        ${fld('two-col', 'Jobb oszlop – szöveg', '<textarea class="input" id="stSlRightText" rows="3" placeholder="Rövid bekezdés a jobb oszlopba"></textarea>')}
        ${fld('two-col', 'Jobb oszlop – felsorolás', '<textarea class="input" id="stSlRightBullets" rows="3" placeholder="Soronként egy pont…"></textarea>')}
        ${fld('quote', 'Idézet szövege', '<textarea class="input" id="stSlQuoteText" rows="3" placeholder="Az idézet szövege"></textarea>')}
        ${fld('quote', 'Idézet szerzője', '<input class="input" id="stSlQuoteBy" type="text" placeholder="Ki mondta?" autocomplete="off">')}
        ${fld('code', 'Kód nyelve', '<input class="input" id="stSlCodeLang" type="text" placeholder="pl. javascript" autocomplete="off">')}
        ${fld('code', 'Kód', '<textarea class="input trs-mono" id="stSlCodeText" rows="6" placeholder="A kódrészlet…"></textarea>')}
        ${fld('table', 'Táblázat sorai', '<textarea class="input trs-mono" id="stSlTableRows" rows="5" placeholder="Fejléc 1 | Fejléc 2&#10;érték | érték"></textarea>')}
        ${fld('chart', 'Diagram típusa', `<select class="trs-sel" id="stSlChartType">${chartOpts}</select>`)}
        ${fld('chart', 'Diagram címe', '<input class="input" id="stSlChartTitle" type="text" placeholder="A diagram címe" autocomplete="off">')}
        ${fld('chart', 'Címkék (vesszővel)', '<input class="input" id="stSlChartLabels" type="text" placeholder="Január, Február, Március" autocomplete="off">')}
        ${fld('chart', 'Értékek (vesszővel)', '<input class="input" id="stSlChartValues" type="text" placeholder="12, 18, 9" autocomplete="off">')}
        ${fld(ALL, 'Áttűnés (lejátszásban)', `<select class="trs-sel" id="stSlTransition"><option value="none">Nincs</option><option value="fade">Elhalványulás</option><option value="slide">Csúszás</option><option value="zoom">Nagyítás</option><option value="flip">Megfordulás</option><option value="push">Betolás</option></select>`)}
        ${fld(ALL, 'Animáció (a dia tartalma)', `<select class="trs-sel" id="stSlAnim"><option value="none">Nincs</option><option value="fade">Elhalványulás</option><option value="up">Felfelé beúszás</option><option value="left">Balról beúszás</option><option value="zoom">Felnagyítva megjelenik</option></select>`)}
        ${fld(ALL, 'Háttérszín', `<div class="trs-inline-row"><input type="color" id="stSlBgPick" value="#0b0f0d" aria-label="A dia háttérszíne"><input class="input trs-mono" id="stSlBg" type="text" placeholder="Téma szerinti (pl. #10241a)" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-ghost btn-sm" data-st-act="slide-bg-clear" title="A téma háttérszínének visszaállítása">Téma szerinti</button></div>`)}
        ${fld(ALL, 'Előadói jegyzet', '<textarea class="input" id="stSlNotes" rows="3" placeholder="Csak a lejátszásban látszik (N gomb) – mit mondj ehhez a diához?"></textarea>')}
        ${fld(ALL, 'AI – mit változtasson a dián?', '<textarea class="input trs-ai-instr" id="stSlInstr" rows="2" placeholder="Pl. „Rövidítsd a pontokat”, „Legyen egy diagram a növekedésről”, „Írj egy meggyőző címet”"></textarea>')}
        <div class="trs-ai-row">
          <button class="btn btn-primary btn-sm" data-st-act="ai-slide" title="Az AI a fenti utasítás szerint átírja az aktuális diát">${I('sparkles', 13)} AI átírja a diát</button>
          <button class="btn btn-soft btn-sm" data-st-act="ai-notes" title="Az AI előadói jegyzetet ír az aktuális diához">${I('note', 13)} Jegyzet AI-val</button>
        </div>
      </div>
    </div>
    <div class="trs-doc-panels" id="stSlidePanel061" hidden>
      <div class="trs-doc-panel" id="stSlidePanel061Body"></div>
    </div>
    <input type="file" id="stSlImageFile" accept="image/*" hidden>
    <input type="file" id="stSlVideoFile" accept="video/mp4,video/webm,video/ogg,video/quicktime,video/*" hidden>
    <input type="file" id="stSlElFile" accept="image/*,video/mp4,video/webm,video/*" hidden>
  </div>`;
}

/* ================================ TreeSlides szerkesztő ================================ */
function stDeckTheme(doc) {
  const base = stTheme(doc && doc.theme && doc.theme.id);
  return { ...base, ...((doc && doc.theme) || {}) };
}

function stChartSvg(chart, t) {
  const type = (chart && chart.type) || 'bar';
  const labels = (chart && chart.labels) || [];
  const values = (chart && chart.values) || [];
  const n = Math.max(labels.length, values.length);
  if (!n) return '<svg viewBox="0 0 800 400" width="100%" height="100%"></svg>';
  const max = Math.max(1, ...values.map((v) => Math.abs(Number(v) || 0)));
  const W = 800; const H = 400; const pad = 40;
  const cols = ['#57c98a', '#6aa9ff', '#f2c14e', '#ff8fab', '#b197fc', '#66d9e8', '#ffa94d', '#a9e34b'];
  const fg = esc(t.fg || '#fff'); const accent = esc(t.accent || '#57c98a'); const accent2 = esc(t.accent2 || '#f2c14e');
  if (type === 'pie') {
    const total = values.reduce((s, v) => s + Math.max(0, Number(v) || 0), 0) || 1;
    const cx = 190; const cy = 200; const r = 150; let a0 = -Math.PI / 2; let paths = ''; let legend = '';
    values.forEach((v, i) => {
      const frac = Math.max(0, Number(v) || 0) / total; const a1 = a0 + frac * Math.PI * 2;
      const x0 = cx + r * Math.cos(a0); const y0 = cy + r * Math.sin(a0); const x1 = cx + r * Math.cos(a1); const y1 = cy + r * Math.sin(a1);
      const large = frac > 0.5 ? 1 : 0;
      if (frac >= 0.999) paths += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cols[i % cols.length]}"/>`;
      else paths += `<path d="M ${cx} ${cy} L ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${cols[i % cols.length]}"/>`;
      legend += `<rect x="420" y="${60 + i * 34}" width="20" height="20" rx="4" fill="${cols[i % cols.length]}"/><text x="450" y="${77 + i * 34}" font-size="21" fill="${fg}">${esc(labels[i] || '')} – ${esc(String(v))} (${Math.round(frac * 100)}%)</text>`;
      a0 = a1;
    });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${paths}${legend}</svg>`;
  }
  const left = pad + 30; const right = W - 30; const top = 24; const bottom = H - 52;
  const bw = (right - left) / n;
  let grid = '';
  for (let g = 0; g <= 4; g++) {
    const y = top + ((bottom - top) * g) / 4;
    grid += `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="${fg}" stroke-opacity="0.18" stroke-width="1"/><text x="${left - 8}" y="${y + 6}" font-size="16" text-anchor="end" fill="${fg}" fill-opacity="0.7">${Math.round(max * (1 - g / 4))}</text>`;
  }
  let body = '';
  if (type === 'line') {
    const pts = values.map((v, i) => [left + bw * (i + 0.5), bottom - ((Number(v) || 0) / max) * (bottom - top)]);
    body += `<polyline points="${pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${accent}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p, i) => { body += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="7" fill="${accent}"/><text x="${p[0].toFixed(1)}" y="${(p[1] - 14).toFixed(1)}" font-size="18" text-anchor="middle" fill="${fg}">${esc(String(values[i]))}</text>`; });
  } else {
    values.forEach((v, i) => {
      const h = ((Number(v) || 0) / max) * (bottom - top); const x = left + bw * i + bw * 0.2; const w = bw * 0.6;
      body += `<rect x="${x.toFixed(1)}" y="${(bottom - h).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="6" fill="${i % 2 ? accent2 : accent}"/><text x="${(x + w / 2).toFixed(1)}" y="${(bottom - h - 8).toFixed(1)}" font-size="18" text-anchor="middle" fill="${fg}">${esc(String(v))}</text>`;
    });
  }
  let xl = '';
  labels.forEach((lb, i) => { xl += `<text x="${(left + bw * (i + 0.5)).toFixed(1)}" y="${bottom + 30}" font-size="19" text-anchor="middle" fill="${fg}">${esc(String(lb).slice(0, 14))}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${grid}${body}${xl}</svg>`;
}

function stSlideInner(s, t) {
  const titleFont = esc(t.titleFont || '');
  const title = s.title ? `<div class="stc-title" style="font-family:${titleFont}">${esc(s.title)}</div>` : '';
  const ul = (arr) => {
    const items = (arr || []).filter((x) => String(x).trim());
    return items.length ? `<ul class="stc-ul">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  };
  switch (s.layout) {
    case 'title':
      return `<div class="stc-center"><h1 class="stc-h1" style="font-family:${titleFont}">${esc(s.title || '')}</h1>${s.subtitle ? `<p class="stc-sub">${esc(s.subtitle)}</p>` : ''}</div>`;
    case 'section':
      return `<div class="stc-center"><h1 class="stc-h1" style="font-family:${titleFont};color:${esc(t.accent)}">${esc(s.title || '')}</h1>${s.subtitle ? `<p class="stc-sub">${esc(s.subtitle)}</p>` : ''}</div>`;
    case 'bullets':
      return title + ul(s.bullets);
    case 'image':
      return title + `<div class="stc-img">${s.image && s.image.src ? `<img src="${esc(s.image.src)}" alt="">` : '<div class="stc-img-empty">Nincs kép – tölts fel vagy generálj képet</div>'}${s.image && s.image.caption ? `<div class="stc-cap">${esc(s.image.caption)}</div>` : ''}</div>`;
    case 'two-col': {
      const col = (c) => `<div class="stc-col">${c && c.title ? `<h3 style="color:${esc(t.accent)};font-family:${titleFont}">${esc(c.title)}</h3>` : ''}${c && c.text ? `<p>${esc(c.text)}</p>` : ''}${ul(c && c.bullets)}</div>`;
      return title + `<div class="stc-cols">${col(s.left || {})}${col(s.right || {})}</div>`;
    }
    case 'quote':
      return `<div class="stc-center"><blockquote class="stc-quote" style="font-family:${titleFont}">${esc((s.quote && s.quote.text) || '')}</blockquote>${s.quote && s.quote.by ? `<p class="stc-by">– ${esc(s.quote.by)}</p>` : ''}</div>`;
    case 'code':
      return title + `<pre class="stc-code"><code>${esc((s.code && s.code.text) || '')}</code></pre>`;
    case 'table': {
      const rows = (s.table && s.table.rows) || [];
      return title + `<table class="stc-table">${rows.map((r, i) => `<tr>${(r || []).map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table>`;
    }
    case 'chart':
      return title + `${s.chart && s.chart.title ? `<div class="stc-chart-title">${esc(s.chart.title)}</div>` : ''}<div class="stc-chart">${stChartSvg(s.chart || {}, t)}</div>`;
    default:
      return title + (s.subtitle ? `<p class="stc-sub">${esc(s.subtitle)}</p>` : '');
  }
}

function stCanvasHtml(s, t, idx, total) {
  const th = t || stTheme('forest');
  const bg = (s && s.bg) ? s.bg : th.bg;
  return `<div class="trs-canvas" style="background:${esc(bg)};color:${esc(th.fg)};font-family:${esc(th.font || '')}">
    <div class="stc-bar" style="background:linear-gradient(90deg,${esc(th.accent)},${esc(th.accent2)})"></div>
    <div class="stc-body">${stSlideInner(s || {}, th)}</div>
    ${typeof stSlideVideoHtml === 'function' ? stSlideVideoHtml(s || {}) : ''}${typeof stSlideElementsHtml === 'function' ? stSlideElementsHtml(s || {}) : ''}
    <div class="stc-num">${idx + 1} / ${total}</div>
  </div>`;
}

function stBlankSlide(layout = 'bullets') {
  return {
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, layout,
    title: '', subtitle: '', bullets: layout === 'bullets' ? [''] : [],
    image: { src: '', caption: '' }, left: { title: '', bullets: [], text: '' }, right: { title: '', bullets: [], text: '' },
    quote: { text: '', by: '' }, code: { lang: '', text: '' }, table: { rows: [] },
    chart: { type: 'bar', title: '', labels: [], values: [] }, notes: ''
  };
}

function fillSlidesEditor() {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const doc = st.rec.doc || {}; const slides = doc.slides || [];
  const tEl = v.querySelector('#stSlideTitleEdit'); if (tEl) tEl.value = doc.title || '';
  const thEl = v.querySelector('#stSlideTheme');
  if (thEl) {
    const list = STUDIOS_UI.themes && STUDIOS_UI.themes.length ? STUDIOS_UI.themes : [{ id: 'forest', name: 'Erdő' }];
    thEl.innerHTML = list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    thEl.value = (doc.theme && doc.theme.id) || 'forest';
  }
  st.cur = Math.max(0, Math.min(Math.max(0, slides.length - 1), Number(st.cur) || 0));
  const sn = v.querySelector('#stSlideShowNumbers'); if (sn) sn.checked = doc.showNumbers !== false;
  renderSlideThumbs(); renderSlideForm(); renderSlidePreview();
  stUpdateMetaButtons('slides');
}

function renderSlideThumbs() {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const box = v.querySelector('#stSlideThumbs'); if (!box) return;
  const doc = st.rec.doc; const slides = doc.slides || []; const theme = stDeckTheme(doc);
  box.innerHTML = slides.map((s, i) => `<button type="button" class="trs-thumb${i === st.cur ? ' active' : ''}" data-st-thumb="${i}" title="Dia ${i + 1}">
    <span class="trs-thumb-num">${i + 1}</span><span class="trs-thumb-canvas">${stCanvasHtml(s, theme, i, slides.length)}</span></button>`).join('');
}

function renderSlidePreview() {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const box = v.querySelector('#stSlidePreview'); if (!box) return;
  const doc = st.rec.doc; const slides = doc.slides || []; const s = slides[st.cur]; if (!s) { box.innerHTML = ''; return; }
  const theme = stDeckTheme(doc);
  const html = stCanvasHtml(s, theme, st.cur, slides.length);
  box.innerHTML = html;
  const th = v.querySelector('.trs-thumb.active .trs-thumb-canvas');
  if (th) th.innerHTML = html;
}

function renderSlideForm() {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const slides = st.rec.doc.slides || []; const s = slides[st.cur] || slides[0]; if (!s) return;
  const q = (sel) => v.querySelector(sel);
  const set = (sel, val) => { const el = q(sel); if (el && el.value !== String(val == null ? '' : val)) el.value = val == null ? '' : val; };
  const layout = s.layout || 'bullets';
  set('#stSlLayout', layout);
  set('#stSlTitle', s.title || ''); set('#stSlSubtitle', s.subtitle || '');
  set('#stSlBullets', (s.bullets || []).join('\n'));
  set('#stSlCaption', (s.image && s.image.caption) || '');
  const img = q('#stSlImagePreview');
  if (img) { if (s.image && s.image.src) { img.src = s.image.src; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; } }
  set('#stSlLeftTitle', (s.left && s.left.title) || ''); set('#stSlLeftText', (s.left && s.left.text) || ''); set('#stSlLeftBullets', ((s.left && s.left.bullets) || []).join('\n'));
  set('#stSlRightTitle', (s.right && s.right.title) || ''); set('#stSlRightText', (s.right && s.right.text) || ''); set('#stSlRightBullets', ((s.right && s.right.bullets) || []).join('\n'));
  set('#stSlQuoteText', (s.quote && s.quote.text) || ''); set('#stSlQuoteBy', (s.quote && s.quote.by) || '');
  set('#stSlCodeLang', (s.code && s.code.lang) || ''); set('#stSlCodeText', (s.code && s.code.text) || '');
  set('#stSlTableRows', ((s.table && s.table.rows) || []).map((r) => (r || []).join(' | ')).join('\n'));
  set('#stSlChartType', (s.chart && s.chart.type) || 'bar'); set('#stSlChartTitle', (s.chart && s.chart.title) || '');
  set('#stSlChartLabels', ((s.chart && s.chart.labels) || []).join(', ')); set('#stSlChartValues', ((s.chart && s.chart.values) || []).join(', '));
  set('#stSlNotes', s.notes || '');
  set('#stSlTransition', s.transition || 'none'); set('#stSlAnim', s.anim || 'none');
  set('#stSlBg', s.bg || '');
  const bgPick = q('#stSlBgPick'); if (bgPick) { const c = /^#[0-9a-fA-F]{6}$/.test(String(s.bg || '')) ? s.bg : (stDeckTheme(st.rec.doc).bg || '#0b0f0d'); if (/^#[0-9a-fA-F]{6}$/.test(String(c))) bgPick.value = String(c); }
  $$('.trs-field[data-for]', v).forEach((f) => { const list = String(f.dataset.for || '').split(/\s+/); f.hidden = !list.includes(layout); });
}

function updateSlideFromForm() {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const slides = st.rec.doc.slides || []; const s = slides[st.cur]; if (!s) return;
  const val = (sel) => { const el = v.querySelector(sel); return el ? String(el.value || '') : ''; };
  const lines = (sel) => val(sel).split(/\r?\n/).map((x) => x.trim()).filter((x) => x.length);
  s.layout = val('#stSlLayout') || 'bullets';
  s.title = val('#stSlTitle'); s.subtitle = val('#stSlSubtitle');
  s.bullets = lines('#stSlBullets');
  s.image = { ...(s.image || {}), caption: val('#stSlCaption') };
  s.left = { title: val('#stSlLeftTitle'), text: val('#stSlLeftText'), bullets: lines('#stSlLeftBullets') };
  s.right = { title: val('#stSlRightTitle'), text: val('#stSlRightText'), bullets: lines('#stSlRightBullets') };
  s.quote = { text: val('#stSlQuoteText'), by: val('#stSlQuoteBy') };
  s.code = { lang: val('#stSlCodeLang'), text: val('#stSlCodeText') };
  s.table = { rows: val('#stSlTableRows').split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map((r) => r.split('|').map((c) => c.trim())) };
  s.chart = {
    type: val('#stSlChartType') || 'bar', title: val('#stSlChartTitle'),
    labels: val('#stSlChartLabels').split(',').map((x) => x.trim()).filter(Boolean),
    values: val('#stSlChartValues').split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const n = Number(x.replace(',', '.')); return Number.isFinite(n) ? n : 0; })
  };
  s.notes = val('#stSlNotes');
  s.transition = val('#stSlTransition') || 'none';
  s.anim = val('#stSlAnim') || 'none';
  const bgVal = val('#stSlBg').trim();
  s.bg = /^#[0-9a-fA-F]{3,8}$/.test(bgVal) ? bgVal : '';
  stMarkDirty('slides');
  renderSlidePreview();
}

function selectSlide(i) {
  const st = STUDIOS_UI.s; if (!st.rec) return;
  const slides = st.rec.doc.slides || []; if (!slides.length) return;
  st.cur = Math.max(0, Math.min(slides.length - 1, Number(i) || 0));
  renderSlideThumbs(); renderSlideForm(); renderSlidePreview();
}

async function onSlidesExtraAction(act, btn) {
  const st = STUDIOS_UI.s; const v = stView('slides'); if (!v || !st.rec) return;
  const doc = st.rec.doc; const slides = doc.slides || [];
  const cur = Math.max(0, Math.min(slides.length - 1, st.cur));
  if (act === 'slide-add') {
    slides.splice(cur + 1, 0, stBlankSlide('bullets'));
    st.cur = cur + 1; st.dirty = true; renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    return;
  }
  if (act === 'slide-dup') {
    const src = slides[cur]; if (!src) return;
    const copy = JSON.parse(JSON.stringify(src)); copy.id = stBlankSlide().id;
    slides.splice(cur + 1, 0, copy);
    st.cur = cur + 1; st.dirty = true; renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    toast('A dia duplikálva.', 'ok');
    return;
  }
  if (act === 'slide-del') {
    if (slides.length <= 1) { toast('Az utolsó dia nem törölhető.', 'error'); return; }
    slides.splice(cur, 1);
    st.cur = Math.max(0, Math.min(slides.length - 1, cur));
    st.dirty = true; renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    return;
  }
  if (act === 'slide-up' || act === 'slide-down') {
    const d = act === 'slide-up' ? -1 : 1; const j = cur + d;
    if (j < 0 || j >= slides.length) return;
    const tmp = slides[cur]; slides[cur] = slides[j]; slides[j] = tmp;
    st.cur = j; st.dirty = true; renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    return;
  }
  if (act === 'slide-bg-clear') {
    const s = slides[cur]; if (!s) return;
    s.bg = ''; st.dirty = true; renderSlideForm(); renderSlidePreview(); renderSlideThumbs(); stMarkDirty('slides');
    return;
  }
  if (act === 'slide-versions') {
    const p = v.querySelector('#stSlideVerPanel'); if (!p) return;
    p.hidden = !p.hidden;
    if (!p.hidden) loadStudioVersions('slides');
    return;
  }
  if (act === 'slide-image-up') {
    const f = v.querySelector('#stSlImageFile'); if (f) f.click();
    return;
  }
  if (act === 'slide-image-gen') {
    const s = slides[cur]; if (!s) return;
    if (btn) btn.disabled = true;
    toast('A képleírás és a kép készül…', '');
    const pr = await inv('studios:ai', { op: 'imagePrompt', slide: s });
    if (btn) btn.disabled = false;
    const prompt = (pr && pr.ok && pr.prompt) || [s.title, s.subtitle, s.image && s.image.caption].filter(Boolean).join(', ') || 'Modern bemutató dia illusztráció';
    const res = await inv('image:generate', { prompt, size: '1536x1024', count: 1 });
    if (!res || !res.ok || !res.files || !res.files.length) { toast((res && res.error) || 'Nem sikerült képet készíteni.', 'error'); return; }
    s.image = { ...(s.image || {}), src: res.files[0].dataUrl };
    if (s.layout !== 'image') s.layout = 'image';
    st.dirty = true; renderSlideForm(); renderSlidePreview(); renderSlideThumbs(); await stSave('slides');
    toast('A kép elkészült és a diára került.', 'ok');
    return;
  }
  if (act === 'ai-deck') {
    const promptEl = v.querySelector('#stDeckPrompt'); const countEl = v.querySelector('#stDeckCount');
    const prompt = String((promptEl && promptEl.value) || '').trim();
    if (!prompt) { toast('Előbb írd le, miről szóljon a diasor.', 'error'); if (promptEl) promptEl.focus(); return; }
    const count = Math.max(2, Math.min(20, Number(countEl && countEl.value) || 6));
    st.deckPrompt = prompt; st.deckCount = count;
    if (btn) btn.disabled = true;
    stSetStatus('slides', 'Az AI diasort készít…');
    const res = await inv('studios:ai', { op: 'deck', prompt, count });
    if (btn) btn.disabled = false;
    stRefreshStatus('slides');
    if (!res || !res.ok || !Array.isArray(res.slides) || !res.slides.length) { toast((res && res.error) || 'Az AI nem tudott diasort készíteni.', 'error'); return; }
    doc.slides = res.slides.map((x) => ({ ...stBlankSlide(x && x.layout), ...x }));
    if (!doc.title || doc.title === 'Névtelen diasor') doc.title = res.title || doc.title;
    const tEl = v.querySelector('#stSlideTitleEdit'); if (tEl) tEl.value = doc.title;
    st.cur = 0; st.dirty = true;
    renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    toast(res.source === 'demo' ? (res.notice || 'Demó mód: a diasor helyben készült.') : 'Az AI elkészítette a diasort.', 'ok');
    return;
  }
  if (act === 'ai-slide') {
    const s = slides[cur]; if (!s) return;
    const instrEl = v.querySelector('#stSlInstr'); const instr = String((instrEl && instrEl.value) || '').trim();
    if (btn) btn.disabled = true;
    stSetStatus('slides', 'Az AI átírja a diát…');
    const res = await inv('studios:ai', { op: 'slide', slide: s, instruction: instr });
    if (btn) btn.disabled = false;
    stRefreshStatus('slides');
    if (!res || !res.ok || !res.slide) { toast((res && res.error) || 'Az AI nem tudta átírni a diát.', 'error'); return; }
    doc.slides[cur] = { ...stBlankSlide(res.slide.layout), ...res.slide, id: s.id };
    st.dirty = true; renderSlideThumbs(); renderSlideForm(); renderSlidePreview(); await stSave('slides');
    toast(res.source === 'demo' ? (res.notice || 'Demó mód: a dia helyben készült.') : 'Az AI átírta a diát.', 'ok');
    return;
  }
  if (act === 'ai-notes') {
    const s = slides[cur]; if (!s) return;
    if (btn) btn.disabled = true;
    const res = await inv('studios:ai', { op: 'notes', slide: s });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.notes) { toast((res && res.error) || 'Az AI nem tudott jegyzetet írni.', 'error'); return; }
    s.notes = String(res.notes).slice(0, 4000);
    st.dirty = true; renderSlideForm(); await stSave('slides');
    toast(res.source === 'demo' ? (res.notice || 'Demó mód: a jegyzet helyben készült.') : 'Az előadói jegyzet elkészült.', 'ok');
    return;
  }
}

function bindSlidesEditor(v) {
  const thumbs = v.querySelector('#stSlideThumbs');
  if (thumbs) thumbs.addEventListener('click', (e) => {
    const t = e.target.closest('[data-st-thumb]');
    if (t) selectSlide(Number(t.dataset.stThumb));
  });
  const form = v.querySelector('#stSlideForm');
  if (form) {
    form.addEventListener('input', (e) => { if (e.target && e.target.id === 'stSlInstr') return; updateSlideFromForm(); });
    form.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'stSlLayout') { updateSlideFromForm(); renderSlideForm(); }
      else if (e.target && e.target.id !== 'stSlInstr') updateSlideFromForm();
    });
  }
  const theme = v.querySelector('#stSlideTheme');
  if (theme) theme.addEventListener('change', async () => {
    const st = STUDIOS_UI.s; if (!st.rec) return;
    st.rec.doc.theme = { id: theme.value };
    st.dirty = true; renderSlideThumbs(); renderSlidePreview(); await stSave('slides');
  });
  const dp = v.querySelector('#stDeckPrompt'); if (dp) dp.value = STUDIOS_UI.s.deckPrompt || '';
  const dc = v.querySelector('#stDeckCount'); if (dc) dc.value = String(STUDIOS_UI.s.deckCount || 6);
  const sn = v.querySelector('#stSlideShowNumbers');
  if (sn) sn.addEventListener('change', async () => {
    const st = STUDIOS_UI.s; if (!st.rec) return;
    st.rec.doc.showNumbers = !!sn.checked; st.dirty = true;
    renderSlideThumbs(); renderSlidePreview(); await stSave('slides');
  });
  const bgPick = v.querySelector('#stSlBgPick');
  if (bgPick) bgPick.addEventListener('input', () => {
    const bg = v.querySelector('#stSlBg'); if (bg) bg.value = bgPick.value;
    updateSlideFromForm();
  });
  const verPanel = v.querySelector('#stSlideVerPanel');
  if (verPanel) verPanel.addEventListener('click', (e) => {
    const vb = e.target.closest('[data-doc-ver]');
    if (!vb) return;
    if (vb.dataset.docVer === 'refresh') loadStudioVersions('slides');
    else if (vb.dataset.docVer === 'restore') restoreStudioVersion('slides', vb.dataset.name);
  });
  const tEl = v.querySelector('#stSlideTitleEdit');
  if (tEl) tEl.addEventListener('input', () => {
    const st = STUDIOS_UI.s; if (!st.rec) return;
    st.rec.doc.title = tEl.value;
    stMarkDirty('slides');
  });
  const file = v.querySelector('#stSlImageFile');
  if (file) file.addEventListener('change', async () => {
    const st = STUDIOS_UI.s; const f = file.files && file.files[0]; if (!f || !st.rec) return;
    const fr = new FileReader();
    fr.onload = async () => {
      const slides = st.rec.doc.slides || []; const s = slides[st.cur]; if (!s) return;
      s.image = { ...(s.image || {}), src: String(fr.result || '') };
      if (s.layout !== 'image') s.layout = 'image';
      st.dirty = true; renderSlideForm(); renderSlidePreview(); renderSlideThumbs(); await stSave('slides');
      toast('A kép feltöltve a diára.', 'ok');
    };
    fr.onerror = () => toast('A kép beolvasása nem sikerült.', 'error');
    fr.readAsDataURL(f);
    file.value = '';
  });
  const ed = v.querySelector('#stSlideEditor');
  if (ed) ed.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && String(e.key || '').toLowerCase() === 's') { e.preventDefault(); stSave('slides', { toast: true }); }
  });
}

/* --------------------------------- lejátszás --------------------------------- */
function playerEl() {
  let el = document.getElementById('stPlayer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'stPlayer'; el.className = 'trs-player'; el.hidden = true;
    el.innerHTML = `<div class="trs-player-top"><div class="trs-player-brand">${I('play', 14)} TreeSlides – lejátszás</div>
        <div class="trs-player-timerbox"><span class="trs-player-clock" id="stPlayerClock"></span><span class="trs-player-timer" id="stPlayerTimer" title="Eltelt idő">00:00</span><button class="btn btn-ghost btn-sm" data-st-pact="timer" title="Az előadás időzítőjének indítása / megállítása (T)">Időzítő indítása</button><button class="btn btn-ghost btn-sm" data-st-pact="timer-reset" title="Az időzítő nullázása (R)">Nullázás</button><button class="btn btn-ghost btn-sm" data-st-pact="exit">Kilépés (Esc)</button></div></div>
      <div class="trs-player-main"><div class="trs-player-stage"></div><div class="trs-player-notes"><div class="trs-player-notes-body"></div></div></div>
      <div class="trs-player-bar">
        <button class="btn btn-soft btn-sm" data-st-pact="prev">${I('arrowLeft', 13)} Előző</button>
        <span class="trs-player-count" id="stPlayerCount"></span>
        <button class="btn btn-soft btn-sm" data-st-pact="next">Következő ${I('arrowRight', 13)}</button>
        <button class="btn btn-soft btn-sm" data-st-pact="notes">Jegyzetek (N)</button>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-st-pact]'); if (!a) return;
      const act = a.dataset.stPact;
      if (act === 'prev') playerStep(-1);
      else if (act === 'next') playerStep(1);
      else if (act === 'notes') togglePlayerNotes();
      else if (act === 'timer') playerTimerToggle();
      else if (act === 'timer-reset') playerTimerReset();
      else if (act === 'exit') closePlayer();
    });
  }
  return el;
}
function renderPlayer() {
  const st = STUDIOS_UI.s; const p = st.player; const el = document.getElementById('stPlayer');
  if (!el || !st.rec) return;
  const doc = st.rec.doc; const slides = doc.slides || []; const s = slides[p.i] || slides[0]; if (!s) return;
  const stage = el.querySelector('.trs-player-stage');
  if (stage) {
    // 0.6.0: áttűnés (a dia belépése) és animáció (a tartalom megjelenése) a lejátszásban
    const tr = ['fade', 'slide', 'zoom', 'flip', 'push'].includes(s.transition) ? s.transition : 'none';
    const an = ['fade', 'up', 'left', 'zoom'].includes(s.anim) ? s.anim : 'none';
    let inner = stCanvasHtml(s, stDeckTheme(doc), p.i, slides.length);
    if (an !== 'none') inner = inner.replace('class="trs-canvas"', `class="trs-canvas trs-an-${an}"`);
    stage.innerHTML = `<div class="trs-tr${tr !== 'none' ? ` trs-tr-${tr}` : ''}">${inner}</div>`;
  }
  const cnt = el.querySelector('#stPlayerCount'); if (cnt) cnt.textContent = `${p.i + 1} / ${slides.length}`;
  const nb = el.querySelector('.trs-player-notes-body');
  if (nb) {
    const next = p.i + 1 < slides.length ? (slides[p.i + 1].title || `Dia ${p.i + 2}`) : '— (a diasor vége)';
    nb.innerHTML = `<div class="trs-player-notes-title">Előadói jegyzet – ${p.i + 1}. dia</div>
      <div class="trs-player-notes-text">${s.notes ? esc(s.notes) : '<span class="trs-player-muted">Ehhez a diához még nincs jegyzet.</span>'}</div>
      <div class="trs-player-next"><b>Következő:</b> ${esc(next)}</div>`;
  }
  playerTick();
}
function startPlayer(start = 0) {
  const st = STUDIOS_UI.s; if (!st.rec) return;
  const slides = st.rec.doc.slides || []; if (!slides.length) return;
  const p = st.player; p.on = true; p.i = Math.max(0, Math.min(slides.length - 1, Number(start) || 0));
  const el = playerEl(); el.hidden = false; el.classList.toggle('with-notes', !!p.notes);
  document.body.classList.add('trs-playing');
  renderPlayer();
}
function closePlayer() {
  const p = STUDIOS_UI.s.player; p.on = false;
  if (p.timerOn) { p.elapsed = Date.now() - p.t0; p.timerOn = false; }
  if (p.tick) { clearInterval(p.tick); p.tick = null; }
  const el = document.getElementById('stPlayer'); if (el) el.hidden = true;
  document.body.classList.remove('trs-playing');
}
function playerTick() {
  const el = document.getElementById('stPlayer'); if (!el) return;
  const p = STUDIOS_UI.s.player;
  const ms = p.timerOn ? Date.now() - p.t0 : (p.elapsed || 0);
  const sec = Math.max(0, Math.floor(ms / 1000));
  const txt = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const t = el.querySelector('#stPlayerTimer'); if (t) t.textContent = txt;
  const b = el.querySelector('[data-st-pact="timer"]'); if (b) b.textContent = p.timerOn ? 'Időzítő megállítása' : (p.elapsed ? 'Időzítő folytatása' : 'Időzítő indítása');
  const c = el.querySelector('#stPlayerClock'); if (c) c.textContent = new Date().toLocaleTimeString('hu-HU');
}
function playerTimerToggle() {
  const p = STUDIOS_UI.s.player; if (!p.on) return;
  if (p.timerOn) { p.elapsed = Date.now() - p.t0; p.timerOn = false; if (p.tick) { clearInterval(p.tick); p.tick = null; } }
  else { p.timerOn = true; p.t0 = Date.now() - (p.elapsed || 0); if (p.tick) clearInterval(p.tick); p.tick = setInterval(playerTick, 250); }
  playerTick();
}
function playerTimerReset() {
  const p = STUDIOS_UI.s.player; p.elapsed = 0; if (p.timerOn) p.t0 = Date.now();
  playerTick();
}
function playerStep(d) {
  const p = STUDIOS_UI.s.player; const slides = (STUDIOS_UI.s.rec && STUDIOS_UI.s.rec.doc.slides) || [];
  if (!p.on || !slides.length) return;
  p.i = Math.max(0, Math.min(slides.length - 1, p.i + d));
  renderPlayer();
}
function togglePlayerNotes() {
  const p = STUDIOS_UI.s.player; p.notes = !p.notes;
  const el = document.getElementById('stPlayer'); if (el) el.classList.toggle('with-notes', p.notes);
  renderPlayer();
}
document.addEventListener('keydown', (e) => {
  if (typeof STUDIOS_UI === 'undefined' || !STUDIOS_UI.s || !STUDIOS_UI.s.player || !STUDIOS_UI.s.player.on) return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); closePlayer(); }
  else if (k === 'ArrowRight' || k === 'PageDown' || k === ' ') { e.preventDefault(); playerStep(1); }
  else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); playerStep(-1); }
  else if (k === 'n' || k === 'N') { e.preventDefault(); togglePlayerNotes(); }
  else if (k === 't' || k === 'T') { e.preventDefault(); playerTimerToggle(); }
  else if (k === 'r' || k === 'R') { e.preventDefault(); playerTimerReset(); }
});

/* --------------------------- főfolyamat eseményei, belépési pontok --------------------------- */
window.__studiosOpen = (kind, id, opts = {}) => { openPanel(stKind(kind), { id, ...(opts || {}) }); };
window.__studiosChanged = (payload = {}) => {
  const pk = payload && payload.kind ? stKind(payload.kind) : '';
  const pid = payload && payload.id ? String(payload.id) : '';
  refreshStudios().then(async () => {
    for (const k of ['docs', 'slides']) {
      renderStList(k);
      if (state.panel.open && state.panel.tab === k) renderPanelHeader();
    }
    if (pk) renderStTpl(pk);
    // Ha az AI-eszköz (vagy egy másik ablak) módosította az éppen nyitott, tiszta szerkesztőt, töltsük újra.
    if (pid && pk) {
      const st = stSt(pk);
      if (st.id === pid && st.rec && !st.dirty && !st.saving) await stReloadOpen(pk);
    }
  }).catch(() => {});
};
window.__studiosSyncChanged = (status) => {
  if (status && typeof status === 'object') STUDIOS_UI.sync = { ...STUDIOS_UI.sync, ...status };
  renderStSyncBar();
  if (status && status.ok !== false) {
    refreshStudios().then(() => { renderStList('docs'); renderStList('slides'); }).catch(() => {});
  }
};
