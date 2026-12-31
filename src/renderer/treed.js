'use strict';
/* 0.4.4 – TreeD (3D stúdió) panel.
 * Szakaszok: „Új létrehozás” (típusválasztó, cím, leírás, kérés, referenciakép – a kérés a chatbe is
 * bekerülhet, vagy egy kattintással azonnal elkészül), „Sablonok” kategóriákban (egy kattintásra kész
 * modell, illetve Remix: a sablon teljes promptja a chat beírómezőjébe), „Inspiráció”, „Projektjeim”
 * (borító, Néző, AI módosítás, Export GLB/STL/3MF/OBJ/.treed, nyomtatási ellenőrzés, közzététel a
 * WebPages alá, megosztás linkkel és QR-kóddal, mappa, törlés, .treed megnyitás).
 * A projektek a <dataDir>/treed/<id>/ munkamappákban vannak (index.html néző, scene.js, three.min.js,
 * treed-runtime.js, cover.svg, exports/, ref/). A közzétett modell a https://treeai-app.web.app/pages/<pageId>
 * címen érhető el (kind:'treed'), az Android app a TreeD listában mutatja. */

const TRD_UI = {
  projects: [], templates: [], categories: [], ideas: [], typeLabels: {}, root: '', siteBase: 'https://treeai-app.web.app', pagesRoute: '/pages/',
  loaded: false, busy: {}, tplBusy: {}, qr: null, error: '', idea: '', title: '', desc: '', type: '', cat: 'all', ref: null, notice: '', check: {}
};

const TRD_TYPES = [
  { id: '', label: 'Automatikus', emoji: '✨', hint: 'A leírásból következtetjük (3D modell, nyomtatás vagy 3D web).' },
  { id: 'web', label: '3D Web', emoji: '🌐', hint: 'Interaktív 3D oldal, mini-játék a böngészőben (forgatható, kattintható).' },
  { id: 'model', label: '3D Modell', emoji: '🧊', hint: 'Tárgy 360°-ban forgatható, nagyítható nézőben, GLB/OBJ exporttal.' },
  { id: 'print', label: '3D Nyomtatás', emoji: '🖨️', hint: 'Nyomtatható tárgy: STL/3MF export, méret mm-ben, falvastagság és vízzáróság ellenőrzése.' }
];

function treedView() { return ui.panelViews.treed || null; }
function treedTypeLabel(t) { return TRD_UI.typeLabels[t] || (t === 'web' ? '3D Web – interaktív oldal' : t === 'print' ? '3D Nyomtatás – STL / 3MF' : '3D Modell – forgatható tárgy'); }
function treedTypeShort(t) { return t === 'web' ? '3D Web' : t === 'print' ? '3D nyomtatás' : '3D modell'; }

function treedPromptText({ idea, title, type, desc, refName }) {
  const t = String(title || '').trim();
  const d = String(idea || '').trim();
  const x = String(desc || '').trim();
  const parts = ['Készíts egy 3D modellt a TreeD stúdióval.'];
  if (type) parts.push(`Típus: ${treedTypeLabel(type)}.`);
  if (t) parts.push(`A neve: „${t}”.`);
  if (x) parts.push(`Leírás: ${x}`);
  if (d) parts.push(`A kérés: ${d}`);
  if (refName) parts.push(`Referenciakép: ${refName} (a TreeD panel „Új létrehozás” mezőjében csatolva – a „Készítés most” gombbal a kép leírásából épül a modell).`);
  parts.push('A create_3d eszközzel készítsd el a jelenetet (Three.js, a TreeD runtime TD primitívjeivel), majd a preview_3d eszközzel nyisd meg a forgatható nézőben, hogy megnézhessem. Ha 3D nyomtatásra szánt, figyelj a vízzáróságra és a falvastagságra, és mondd el az export_3d check eredményét. A végén a publish_3d eszközzel tedd közzé, és add meg a nyilvános címet.');
  return parts.join(' ');
}

/* A prompt beírása az éppen megnyitott chat beírómezőjébe (vagy azonnali elküldés). */
function treedPutPrompt(text, { send = false } = {}) {
  const t = String(text || '').trim();
  if (!t) { toast('Előbb írd le, milyen 3D modellt szeretnél.', 'error'); return; }
  const convId = state.convId;
  if (!convId || !state.conversation) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const prev = ui.drafts.get(convId) || '';
  if (send) {
    if (typeof sendCurrentText !== 'function') { toast('Most nem küldhető el az üzenet.', 'error'); return; }
    Promise.resolve(sendCurrentText(t)).then(() => {
      if (prev && !ui.drafts.get(convId)) {
        ui.drafts.set(convId, prev);
        if (state.convId === convId && typeof renderComposer === 'function') renderComposer();
      }
    }).catch(() => {});
    toast('A kérés elküldve a chatnek – az AI építi a 3D modellt.', 'ok');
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

function buildTreedShell(container) {
  container.innerHTML = `
    <div class="games-shell trd-shell">
      <div class="games-head">
        <div class="games-head-text">
          <div class="games-title">${I('layers', 15)} TreeD – 3D stúdió</div>
          <div class="games-sub">Az AI Three.js-szel valódi 3D modellt épít a gépeden egy munkamappába – három típusban: <b>3D Web</b> (interaktív oldal), <b>3D Modell</b> (360°-ban forgatható, nagyítható tárgy) és <b>3D Nyomtatás</b> (STL/3MF, méret és falvastagság ellenőrzéssel). A saját forgatható nézőben nyílik meg, exportálható GLB/STL/3MF/OBJ/.treed formátumba, és egy kattintással közzétehető a <b>treeai-app.web.app/pages/…</b> címen.</div>
        </div>
      </div>
      <div class="games-new trd-new">
        <div class="games-sec-title">${I('sparkles', 13)} Új létrehozás</div>
        <div class="trd-types" id="tdTypes"></div>
        <div class="trd-type-hint" id="tdTypeHint"></div>
        <textarea id="tdIdea" class="input games-idea" rows="3" placeholder="Írd le, mit szeretnél… pl. „Elegáns kerámia váza arany gyűrűkkel” vagy „Nyomtatható kulcstartó csillag alakban”."></textarea>
        <div class="games-new-row">
          <input id="tdTitle" class="input games-title-input" type="text" placeholder="A modell neve (opcionális)" autocomplete="off">
          <input id="tdDesc" class="input games-title-input trd-desc-input" type="text" placeholder="Rövid leírás (opcionális)" autocomplete="off">
        </div>
        <div class="trd-ref-row">
          <label class="btn btn-soft btn-sm trd-ref-pick" for="tdRefFile" title="Referenciakép feltöltése: a látóképes modell leírja, és abból épül a 3D modell">${I('image', 13)} Referenciakép</label>
          <input id="tdRefFile" type="file" accept="image/*" hidden>
          <span id="tdRefName" class="trd-ref-name">nincs referenciakép</span>
          <button type="button" class="btn btn-ghost btn-sm" id="tdRefClear" title="A referenciakép eltávolítása" hidden>${I('x', 13)}</button>
          <img id="tdRefPrev" class="trd-ref-prev" alt="" hidden>
        </div>
        <div class="games-new-row">
          <button class="btn btn-primary btn-sm" id="tdCreateBtn" title="Azonnal elkészíti a 3D modellt (AI-val, vagy demó módban a témához illő sablonnal)">${I('sparkles', 13)} Készítés most</button>
          <button class="btn btn-soft btn-sm" id="tdChatBtn" title="A prompt bekerül az éppen megnyitott chat beírómezőjébe">${I('send', 13)} Beírás a chatbe</button>
          <button class="btn btn-soft btn-sm" id="tdChatSend" title="Azonnal elküldi a most nyitott chatnek">Küldés most</button>
        </div>
        <div class="games-new-hint">A „Készítés most” egy kattintással elkészíti a modellt (valódi AI szolgáltatónál a modell írja a Three.js kódot, demó módban a leírásból felismert témához illő sablon készül). A „Beírás a chatbe” a nyitott chat beírómezőjébe teszi a promptot – ott tovább is beszélhetsz róla, és többkörös módosítást kérhetsz („ez maradjon, az változzon”). A referenciaképet a „Készítés most” használja: a látóképes modell leírja, és abból épül a modell.</div>
        <div id="tdNotice" class="trd-notice" hidden></div>
      </div>
      <div class="games-templates trd-templates">
        <div class="games-sec-title">${I('layers', 13)} Sablonok kategóriákban <span class="games-sec-hint">kattints – azonnal elkészül; a Remix a promptot a chatbe teszi</span></div>
        <div id="tdCats" class="trd-cats"></div>
        <div id="tdTemplates" class="games-tpl-grid"></div>
      </div>
      <div class="games-ideas">
        <div class="games-sec-title">${I('star', 13)} Inspiráció <span class="games-sec-hint">kattints egy ötletre – bekerül a fenti mezőbe</span></div>
        <div id="tdIdeas" class="games-idea-grid"></div>
      </div>
      <div class="games-list-sec">
        <div class="games-sec-title">${I('layers', 13)} Projektjeim <span class="games-count" id="tdCount"></span>
          <button class="btn btn-ghost btn-sm trd-import-btn" data-td-act="import" title=".treed projektfájl megnyitása a gépről">${I('folderOpen', 13)} .treed megnyitás</button>
        </div>
        <div id="tdList" class="games-list"></div>
      </div>
    </div>`;

  const v = container;
  const idea = v.querySelector('#tdIdea');
  const title = v.querySelector('#tdTitle');
  const desc = v.querySelector('#tdDesc');
  idea.value = TRD_UI.idea || '';
  title.value = TRD_UI.title || '';
  desc.value = TRD_UI.desc || '';
  idea.addEventListener('input', () => { TRD_UI.idea = idea.value; });
  title.addEventListener('input', () => { TRD_UI.title = title.value; });
  desc.addEventListener('input', () => { TRD_UI.desc = desc.value; });
  v.querySelector('#tdCreateBtn').addEventListener('click', () => {
    TRD_UI.idea = idea.value; TRD_UI.title = title.value; TRD_UI.desc = desc.value;
    createTreedNow(v.querySelector('#tdCreateBtn'));
  });
  v.querySelector('#tdChatBtn').addEventListener('click', () => {
    TRD_UI.idea = idea.value; TRD_UI.title = title.value; TRD_UI.desc = desc.value;
    treedPutPrompt(treedPromptText({ idea: idea.value, title: title.value, desc: desc.value, type: TRD_UI.type, refName: TRD_UI.ref && TRD_UI.ref.name }), { send: false });
  });
  v.querySelector('#tdChatSend').addEventListener('click', () => {
    TRD_UI.idea = idea.value; TRD_UI.title = title.value; TRD_UI.desc = desc.value;
    treedPutPrompt(treedPromptText({ idea: idea.value, title: title.value, desc: desc.value, type: TRD_UI.type, refName: TRD_UI.ref && TRD_UI.ref.name }), { send: true });
  });
  const fileIn = v.querySelector('#tdRefFile');
  fileIn.addEventListener('change', () => {
    const f = fileIn.files && fileIn.files[0];
    if (!f) return;
    if (!/^image\//i.test(f.type || '')) { toast('Csak képfájlt (PNG, JPG, WebP…) lehet referenciaként feltölteni.', 'error'); fileIn.value = ''; return; }
    if (f.size > 12 * 1024 * 1024) { toast('A referenciakép legfeljebb 12 MB lehet.', 'error'); fileIn.value = ''; return; }
    const rd = new FileReader();
    rd.onload = () => {
      const dataUrl = String(rd.result || '');
      if (!/^data:image\//i.test(dataUrl)) { toast('A kép beolvasása nem sikerült.', 'error'); return; }
      TRD_UI.ref = { name: f.name || 'referencia.png', mime: f.type || 'image/png', data: dataUrl };
      renderTreedRef();
    };
    rd.onerror = () => toast('A kép beolvasása nem sikerült.', 'error');
    rd.readAsDataURL(f);
  });
  v.querySelector('#tdRefClear').addEventListener('click', () => {
    TRD_UI.ref = null;
    if (fileIn) fileIn.value = '';
    renderTreedRef();
  });
  v.addEventListener('click', (e) => {
    const ty = e.target.closest('[data-td-type]');
    if (ty) { TRD_UI.type = ty.dataset.tdType || ''; renderTreedTypes(); return; }
    const cat = e.target.closest('[data-td-cat]');
    if (cat) { TRD_UI.cat = cat.dataset.tdCat || 'all'; renderTreedTemplates(); return; }
    const id = e.target.closest('[data-td-idea]');
    if (id) {
      const it = (TRD_UI.ideas || [])[Number(id.dataset.tdIdea)];
      if (!it) return;
      TRD_UI.idea = it.prompt || it.text || ''; TRD_UI.title = it.title || ''; TRD_UI.type = it.type || '';
      const a = v.querySelector('#tdIdea'); const b = v.querySelector('#tdTitle');
      if (a) { a.value = TRD_UI.idea; a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (_) { /* ignore */ } }
      if (b) b.value = TRD_UI.title;
      $$('.games-idea-card', v).forEach((el) => el.classList.toggle('active', el === id));
      renderTreedTypes();
      return;
    }
    const remix = e.target.closest('[data-td-remix]');
    if (remix) {
      const tpl = (TRD_UI.templates || []).find((t) => t.id === remix.dataset.tdRemix);
      if (!tpl) return;
      treedPutPrompt(treedPromptText({ idea: tpl.prompt || tpl.desc || tpl.title, title: tpl.title, type: tpl.type }), { send: false });
      return;
    }
    const tplBtn = e.target.closest('[data-td-tpl]');
    if (tplBtn) { createTreedFromTemplate(tplBtn.dataset.tdTpl, tplBtn); return; }
    const btn = e.target.closest('[data-td-act]');
    if (btn) { onTreedAction(btn.dataset.tdAct, btn.dataset.id, btn); }
  });
  renderTreedTypes();
  renderTreedRef();
  renderTreedNotice();
  renderTreedCats();
  renderTreedTemplates();
  renderTreedIdeas();
}

function renderTreedTypes() {
  const v = treedView(); if (!v) return;
  const box = v.querySelector('#tdTypes'); if (!box) return;
  box.innerHTML = TRD_TYPES.map((t) => `<button type="button" class="trd-type${TRD_UI.type === t.id ? ' active' : ''}" data-td-type="${esc(t.id)}" title="${esc(t.hint)}">
      <span class="trd-type-emoji">${esc(t.emoji)}</span><span class="trd-type-label">${esc(t.label)}</span>
    </button>`).join('');
  const hint = v.querySelector('#tdTypeHint');
  if (hint) {
    const cur = TRD_TYPES.find((t) => t.id === TRD_UI.type) || TRD_TYPES[0];
    hint.textContent = cur.hint;
  }
}

function renderTreedRef() {
  const v = treedView(); if (!v) return;
  const name = v.querySelector('#tdRefName');
  const prev = v.querySelector('#tdRefPrev');
  const clear = v.querySelector('#tdRefClear');
  const ref = TRD_UI.ref;
  if (name) name.textContent = ref ? `${ref.name} – a kép leírásából épül a modell` : 'nincs referenciakép';
  if (prev) {
    if (ref && ref.data) { prev.src = ref.data; prev.hidden = false; } else { prev.removeAttribute('src'); prev.hidden = true; }
  }
  if (clear) clear.hidden = !ref;
}

function renderTreedNotice() {
  const v = treedView(); if (!v) return;
  const box = v.querySelector('#tdNotice'); if (!box) return;
  if (!TRD_UI.notice) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false;
  box.textContent = TRD_UI.notice;
}

function renderTreedCats() {
  const v = treedView(); if (!v) return;
  const box = v.querySelector('#tdCats'); if (!box) return;
  const cats = [{ id: 'all', label: 'Mind', emoji: '🧩' }].concat(TRD_UI.categories || []);
  box.innerHTML = cats.map((c) => {
    const n = c.id === 'all' ? (TRD_UI.templates || []).length : (TRD_UI.templates || []).filter((t) => t.category === c.id).length;
    return `<button type="button" class="trd-cat${TRD_UI.cat === c.id ? ' active' : ''}" data-td-cat="${esc(c.id)}" title="${esc(c.label)}">${esc(c.emoji || '')} ${esc(c.label)} <span>${n}</span></button>`;
  }).join('');
}

function renderTreedIdeas() {
  const v = treedView(); if (!v) return;
  const box = v.querySelector('#tdIdeas'); if (!box) return;
  const list = TRD_UI.ideas || [];
  if (!list.length) { box.innerHTML = '<div class="games-tpl-empty">Az ötletek betöltése…</div>'; return; }
  box.innerHTML = list.map((it, i) => `<button type="button" class="games-idea-card" data-td-idea="${i}" title="${esc(it.prompt || it.text || '')}">
      <span class="games-idea-emoji">${esc(it.emoji || '✨')}</span>
      <span class="games-idea-name">${esc(it.title || 'Ötlet')}</span>
    </button>`).join('');
}

function renderTreedTemplates() {
  const v = treedView(); if (!v) return;
  renderTreedCats();
  const box = v.querySelector('#tdTemplates'); if (!box) return;
  const all = TRD_UI.templates || [];
  const list = TRD_UI.cat === 'all' ? all : all.filter((t) => t.category === TRD_UI.cat);
  if (!all.length) { box.innerHTML = '<div class="games-tpl-empty">A sablonok betöltése…</div>'; return; }
  if (!list.length) { box.innerHTML = '<div class="games-tpl-empty">Ebben a kategóriában nincs sablon.</div>'; return; }
  box.innerHTML = list.map((t) => {
    const g1 = esc(t.accent || '#22355c'); const g2 = esc(t.accent2 || '#7fd8ff');
    const busy = !!TRD_UI.tplBusy[t.id];
    const cat = (TRD_UI.categories || []).find((c) => c.id === t.category);
    const catLabel = cat ? cat.label : (t.category || '');
    return `<div class="trd-tpl-wrap">
      <button type="button" class="games-tpl-card${busy ? ' busy' : ''}" data-td-tpl="${esc(t.id)}" ${busy ? 'disabled' : ''} title="${esc(t.desc || t.title)} – kattints az azonnali létrehozáshoz">
        <span class="games-tpl-art" style="background:linear-gradient(135deg, ${g1}, ${g2})"><span>${esc(t.emoji || '🧊')}</span></span>
        <span class="games-tpl-body">
          <span class="games-tpl-name">${esc(t.title)}</span>
          <span class="games-tpl-desc">${esc(t.desc || '')}</span>
          <span class="games-tpl-tags"><span class="gtag m3d">${esc(treedTypeShort(t.type))}</span><span class="gtag">${esc(catLabel)}</span></span>
        </span>
      </button>
      <button type="button" class="trd-remix-btn" data-td-remix="${esc(t.id)}" title="Remix: a sablon teljes promptja a chat beírómezőjébe kerül, ott módosíthatod">${I('sparkles', 12)} Remix</button>
    </div>`;
  }).join('');
}

/* Kész sablonból azonnali modell (a cím a fenti mezőből, ha van). */
async function createTreedFromTemplate(tplId, btn) {
  const tpl = (TRD_UI.templates || []).find((t) => t.id === tplId);
  if (!tpl) return;
  if (TRD_UI.tplBusy[tplId]) return;
  const v = treedView();
  const typed = v && v.querySelector('#tdTitle') ? String(v.querySelector('#tdTitle').value || '').trim() : '';
  const title = typed || tpl.title;
  TRD_UI.tplBusy[tplId] = true;
  if (btn) btn.disabled = true;
  const res = await inv('treed:create', { title, template: tplId, type: tpl.type, description: tpl.desc || '', prompt: tpl.prompt || '' });
  delete TRD_UI.tplBusy[tplId];
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'A 3D modell létrehozása nem sikerült.', 'error'); renderTreedTemplates(); return; }
  toast(`Elkészült: „${res.treed.title}” – a Néző gombbal forgathatod.`, 'ok');
  if (v) { const t = v.querySelector('#tdTitle'); if (t && typed) { t.value = ''; TRD_UI.title = ''; } }
  await refreshTreed();
  renderTreedPanel();
  if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
}

/* „Készítés most”: a megadott kérésből, típusból és referenciaképből azonnal modell készül. */
async function createTreedNow(btn) {
  const v = treedView(); if (!v) return;
  const idea = String((v.querySelector('#tdIdea') || {}).value || '').trim();
  const title = String((v.querySelector('#tdTitle') || {}).value || '').trim();
  const desc = String((v.querySelector('#tdDesc') || {}).value || '').trim();
  const ref = TRD_UI.ref;
  if (!idea && !title && !ref) { toast('Írd le, milyen 3D modellt szeretnél (vagy válassz referenciaképet / sablont).', 'error'); return; }
  if (TRD_UI.busy.__create) return;
  TRD_UI.busy.__create = true;
  if (btn) btn.disabled = true;
  const payload = { title: title || (idea ? idea.slice(0, 60) : '3D modell'), prompt: idea, description: desc, type: TRD_UI.type || undefined };
  if (ref) payload.reference = { name: ref.name, mime: ref.mime, data: ref.data };
  const res = await inv('treed:create', payload);
  delete TRD_UI.busy.__create;
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'A 3D modell létrehozása nem sikerült.', 'error'); return; }
  TRD_UI.notice = res.notice || '';
  renderTreedNotice();
  const r = res.treed;
  toast(`Elkészült: „${r.title}” (${r.triangles || 0} háromszög) – a Néző gombbal forgathatod.`, 'ok');
  if (v) {
    const a = v.querySelector('#tdIdea'); const b = v.querySelector('#tdTitle'); const c = v.querySelector('#tdDesc');
    if (a) { a.value = ''; TRD_UI.idea = ''; }
    if (b) { b.value = ''; TRD_UI.title = ''; }
    if (c) { c.value = ''; TRD_UI.desc = ''; }
  }
  TRD_UI.ref = null;
  const fi = v.querySelector('#tdRefFile'); if (fi) fi.value = '';
  renderTreedRef();
  await refreshTreed();
  renderTreedPanel();
  if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
}

function activateTreedForPanel() {
  refreshTreed().then(renderTreedPanel).catch(() => renderTreedPanel());
  renderTreedPanel();
}

async function refreshTreed() {
  try {
    const res = await inv('treed:state');
    if (res && res.ok) {
      TRD_UI.projects = Array.isArray(res.projects) ? res.projects : [];
      TRD_UI.templates = Array.isArray(res.templates) ? res.templates : [];
      TRD_UI.categories = Array.isArray(res.categories) ? res.categories : [];
      TRD_UI.ideas = Array.isArray(res.ideas) ? res.ideas : [];
      TRD_UI.typeLabels = res.typeLabels || {};
      TRD_UI.root = res.root || '';
      TRD_UI.siteBase = res.siteBase || TRD_UI.siteBase;
      TRD_UI.loaded = true;
      TRD_UI.error = '';
    } else if (res && res.error) {
      TRD_UI.error = res.error;
    }
  } catch (err) {
    TRD_UI.error = (err && err.message) || String(err);
  }
  return TRD_UI.projects;
}

function fmtTreedBytes(n) {
  const v = Number(n) || 0;
  if (!v) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}
function fmtTreedTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}.`;
}
function treedQrSvg(text, size = 168) {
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="A 3D modell QR-kódja"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#161512"/></svg>`;
  } catch (_) { return ''; }
}

function treedCheckHtml(chk) {
  if (!chk) return '';
  const mm = (chk.sizeMm || []).map((x) => Math.round(Number(x) || 0)).join(' × ');
  const wt = !!chk.watertight;
  const rows = [];
  rows.push(`<div class="trd-check-line"><b>${wt ? 'Vízzáró – nyomtatható' : 'Nem vízzáró'}</b>${mm ? ` · méret ${esc(mm)} mm` : ''}${chk.volumeCm3 ? ` · ${esc(String(chk.volumeCm3))} cm³` : ''}${chk.grams ? ` · ~${esc(String(chk.grams))} g` : ''}${chk.filamentM ? ` · ~${esc(String(chk.filamentM))} m filament` : ''} · ${esc(String(chk.triangles || 0))} háromszög</div>`);
  const warns = Array.isArray(chk.warnings) ? chk.warnings : [];
  if (warns.length) rows.push(`<ul class="trd-check-warns">${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`);
  return `<div class="trd-check${wt ? ' ok' : ' warn'}">
      <div class="trd-check-title">${I('shield', 13)} Nyomtatási ellenőrzés</div>
      ${rows.join('')}
    </div>`;
}

function treedCardHtml(g) {
  const busy = !!TRD_UI.busy[g.id];
  const pub = !!g.published;
  const url = pub ? (g.url || (TRD_UI.siteBase + TRD_UI.pagesRoute + (g.pageId || g.id))) : '';
  const meta = [];
  meta.push(treedTypeShort(g.type));
  meta.push(pub ? `v${g.version || 1}` : 'piszkozat');
  if (g.template) meta.push(`sablon: ${g.template}`); else if (g.source === 'ai') meta.push('AI-val írt'); else if (g.source === 'demo') meta.push('sablon (demó)');
  if (g.triangles) meta.push(`${Number(g.triangles).toLocaleString('hu-HU')} háromszög`);
  if (Array.isArray(g.sizeCm) && g.sizeCm[0]) meta.push(`${g.sizeCm.map((x) => Math.round((Number(x) || 0) * 10)).join(' × ')} mm`);
  if (Array.isArray(g.turns) && g.turns.length) meta.push(`${g.turns.length} módosítás`);
  if (g.reference && g.reference.name) meta.push(`referencia: ${g.reference.name}`);
  if (g.updatedAt) meta.push(`frissítve ${fmtTreedTime(g.updatedAt)}`);
  const qrOpen = TRD_UI.qr === g.id && pub;
  const cover = g.coverUrl ? `<img class="gcard-cover-img" src="${esc(g.coverUrl)}" alt="" loading="lazy">` : '';
  const g1 = esc(g.accent || '#22355c'); const g2 = esc(g.accent2 || '#7fd8ff');
  const chk = TRD_UI.check[g.id];
  const isPrint = g.type === 'print';
  return `<div class="gcard trd-card${pub ? ' published' : ''}${busy ? ' busy' : ''}${g.dirty ? ' dirty' : ''}" data-id="${esc(g.id)}">
    <div class="gcard-cover" style="background:linear-gradient(135deg, ${g1}, ${g2})">
      ${cover}
      <span class="gcard-emoji">${esc(g.emoji || '🧊')}</span>
      <span class="gcard-mode m3d">${esc(treedTypeShort(g.type))}</span>
      <span class="gcard-state ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
    </div>
    <div class="gcard-body">
      <div class="gcard-head">
        <div class="gcard-title">
          <span class="gcard-name">${esc(g.title || 'Névtelen 3D modell')}</span>
          ${g.dirty ? '<span class="gbadge dirty" title="A modell módosult a legutóbbi közzététel óta – újraközzététel ajánlott">változott</span>' : ''}
        </div>
        <div class="gcard-meta"><code>${esc(g.id)}</code>${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}${g.exists === false ? ' · a mappa hiányzik' : ''}</div>
      </div>
      ${g.description ? `<div class="gcard-desc">${esc(g.description)}</div>` : ''}
      ${pub ? `<div class="gcard-url"><a href="${esc(url)}" target="_blank" rel="noreferrer" title="Megnyitás a böngészőben">${esc(url)}</a></div>` : ''}
      ${qrOpen ? `<div class="gcard-qr"><div class="gcard-qr-code">${treedQrSvg(url, 168)}</div><div class="gcard-qr-text"><b>Megosztás QR-kóddal</b><span>Olvasd be telefonnal, és forgasd a modellt a böngészőben.</span><code>${esc(url)}</code></div></div>` : ''}
      ${chk ? treedCheckHtml(chk) : ''}
      <div class="gcard-actions">
        <button class="btn btn-primary btn-sm" data-td-act="play" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="A modell megnyitása a forgatható nézőben (360° forgatás, nagyítás, PNG és videó mentés)">${I('play', 13)} Néző</button>
        <button class="btn btn-soft btn-sm" data-td-act="ai" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="Az AI módosítja a modellt a leírt utasítás szerint (többkörös szerkesztés)">${I('sparkles', 13)} AI módosítás</button>
        <button class="btn btn-soft btn-sm" data-td-act="rebuild" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="Újraépítés: sablonból újra a címre szabva, AI-val írt modellnél a mostani kódból">${I('refresh', 13)} Újraépítés</button>
        <button class="btn ${pub ? 'btn-soft' : 'btn-primary'} btn-sm" data-td-act="publish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="${pub ? 'A mostani modellből új csomag készül, és felülírja a közzétettet' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${I('upload', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}</button>
        ${pub ? `<button class="btn btn-soft btn-sm" data-td-act="open" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A közzétett modell megnyitása a rendszer böngészőjében">${I('external', 13)} Megnyitás</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-td-act="unpublish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A modell eltűnik a nyilvános címről, a munkamappa megmarad">Visszavonás</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-td-act="copy" data-id="${esc(g.id)}" title="A nyilvános link a vágólapra kerül">${I('copy', 13)} Link</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm${qrOpen ? ' active' : ''}" data-td-act="qr" data-id="${esc(g.id)}" title="Megosztás QR-kóddal">${I('qr', 13)} QR</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-td-act="folder" data-id="${esc(g.id)}" ${g.exists === false ? 'disabled' : ''} title="A modell munkamappájának megnyitása az Intézőben">${I('folder', 13)} Mappa</button>
        <button class="btn btn-ghost btn-sm danger" data-td-act="delete" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A modell és a munkamappa törlése">${I('trash', 13)} Törlés</button>
      </div>
      <div class="trd-export-row">
        <span class="trd-export-label">${I('download', 13)} Export:</span>
        <button class="btn btn-soft btn-sm" data-td-act="export" data-fmt="glb" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="GLB 3D modell mentése a gépre (Blender, web, AR)">GLB</button>
        <button class="btn btn-soft btn-sm" data-td-act="export" data-fmt="stl" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="STL mentése 3D nyomtatáshoz">STL</button>
        <button class="btn btn-soft btn-sm" data-td-act="export" data-fmt="3mf" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="3MF mentése 3D nyomtatáshoz (anyagszínekkel)">3MF</button>
        <button class="btn btn-soft btn-sm" data-td-act="export" data-fmt="obj" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="OBJ mentése anyagfájllal (.mtl)">OBJ</button>
        <button class="btn btn-soft btn-sm" data-td-act="export" data-fmt="treed" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="TreeD projektfájl (.treed) mentése – később megnyitható és szerkeszthető">.treed</button>
        <button class="btn btn-ghost btn-sm" data-td-act="check" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="Nyomtatási ellenőrzés: vízzáróság, méret, falvastagság, tömeg">${I('shield', 13)} Nyomtatás-ellenőrzés</button>
      </div>
    </div>
  </div>`;
}

function renderTreedPanel() {
  const v = treedView(); if (!v) return;
  renderTreedTypes();
  renderTreedRef();
  renderTreedNotice();
  renderTreedTemplates();
  renderTreedIdeas();
  const list = v.querySelector('#tdList'); if (!list) return;
  const count = v.querySelector('#tdCount');
  const projects = TRD_UI.projects || [];
  if (count) count.textContent = projects.length ? `${projects.length} projekt · ${projects.filter((g) => g.published).length} közzétéve` : '';
  if (TRD_UI.error) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni a 3D projekteket</strong><span>${esc(TRD_UI.error)}</span><button class="btn btn-soft btn-sm" data-td-act="reload">Újrapróbálás</button></div>`;
    return;
  }
  if (!projects.length) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('layers', 26)}</div><strong>Még nincs 3D projekted</strong><span>Válassz egy kész sablont fent (egy kattintással elkészül és forgatható), vagy írj le egy ötletet – az AI elkészíti a munkamappában, te pedig forgathatod, exportálhatod és közzéteheted.</span></div>`;
    return;
  }
  list.innerHTML = projects.map(treedCardHtml).join('');
}

async function onTreedAction(act, id, btn) {
  if (act === 'reload') { await refreshTreed(); renderTreedPanel(); return; }
  if (act === 'import') {
    const res = await inv('treed:import', {});
    if (!res || res.ok === false) {
      if (res && res.canceled) return;
      toast((res && res.error) || 'A .treed projekt megnyitása nem sikerült.', 'error');
      return;
    }
    toast(`Megnyitva: „${res.treed.title}” – a Néző gombbal forgathatod.`, 'ok');
    await refreshTreed(); renderTreedPanel();
    if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
    return;
  }
  const g = (TRD_UI.projects || []).find((x) => x.id === id);
  if (!g) return;
  if (act === 'qr') { TRD_UI.qr = TRD_UI.qr === id ? null : id; renderTreedPanel(); return; }
  if (act === 'copy') {
    const url = g.url || (TRD_UI.siteBase + TRD_UI.pagesRoute + (g.pageId || g.id));
    const ok = typeof copyText === 'function' ? await copyText(url) : false;
    toast(ok ? `A link a vágólapra került: ${url}` : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
    return;
  }
  if (act === 'open') {
    const res = await inv('treed:openUrl', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A modell megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'play') {
    if (btn) btn.disabled = true;
    const res = await inv('treed:preview', { id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.url) { toast((res && res.error) || 'A néző nem indult el.', 'error'); return; }
    if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
    else inv('preview:openExternal', { url: res.url });
    refreshTreed().then(() => { if (state.panel.open && state.panel.tab === 'treed') renderTreedPanel(); }).catch(() => {});
    return;
  }
  if (act === 'folder') {
    const res = await inv('treed:openFolder', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A mappa megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'check') {
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv('treed:check', { id });
    delete TRD_UI.busy[id];
    if (!res || !res.ok || !res.check) { toast((res && res.error) || 'A nyomtatási ellenőrzés nem sikerült.', 'error'); renderTreedPanel(); return; }
    TRD_UI.check[id] = res.check;
    renderTreedPanel();
    const c = res.check;
    toast(c.watertight ? `Nyomtatási ellenőrzés: vízzáró, ~${c.grams} g, ${c.sizeMm.map((x) => Math.round(x)).join(' × ')} mm.` : `Nyomtatási ellenőrzés: nem vízzáró (${c.warnings[0] || 'nyitott felület'}).`, c.watertight ? 'ok' : 'error');
    return;
  }
  if (act === 'export') {
    const fmt = btn && btn.dataset ? btn.dataset.fmt : 'glb';
    if (TRD_UI.busy[id]) return;
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv('treed:exportNative', { id, format: fmt });
    delete TRD_UI.busy[id];
    renderTreedPanel();
    if (!res || !res.ok) {
      if (res && res.canceled) return;
      toast((res && res.error) || 'Az export nem sikerült.', 'error');
      return;
    }
    toast(`Mentve: ${res.path} (${fmtTreedBytes(res.size)})`, 'ok');
    refreshTreed().catch(() => {});
    return;
  }
  if (act === 'ai') {
    const instruction = await promptDialog({
      title: 'AI módosítás',
      sub: `„${g.title}” – írd le, mit változtasson az AI a 3D modellen (többkörös szerkesztés: a mostani modellből indul)`,
      label: 'Utasítás', placeholder: 'pl. „A váza maradjon, de legyen magasabb és a füle helyett két fogó legyen.”',
      confirmLabel: 'Módosítás', multiline: true
    });
    if (!instruction) return;
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv('treed:aiEdit', { id, instruction });
    delete TRD_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || 'Az AI nem tudta módosítani a 3D modellt.', 'error');
      renderTreedPanel();
      return;
    }
    TRD_UI.notice = res.notice || '';
    renderTreedNotice();
    toast(res.republished ? 'Az AI módosította a modellt és újraközzétette.' : 'Az AI módosította a modellt – a Néző gombbal forgathatod.', 'ok');
    await refreshTreed(); renderTreedPanel();
    if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
    return;
  }
  if (act === 'rebuild') {
    const ok = await confirmDialog({
      title: '3D modell újraépítése',
      message: g.template
        ? `Újraépíted a(z) „${g.title}” modellt a(z) ${g.template} sablonból? A sablon újra a címre szabva készül el, a mostani modell felülíródik${g.published ? ' és automatikusan újraközzük' : ''}.`
        : `Újraépíted a(z) „${g.title}” modellt a mostani kódjából? A jelenet újraépül, a munkamappa frissül${g.published ? ', és a közzétett változat is újrakészül' : ''}.`,
      confirmLabel: 'Újraépítés', danger: false
    });
    if (!ok) return;
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv('treed:rebuild', { id });
    delete TRD_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'Az újraépítés nem sikerült.', 'error'); renderTreedPanel(); return; }
    if (res.republishError) toast(`Újraépítve, de a közzététel nem sikerült: ${res.republishError}`, 'error');
    else toast(res.republished ? 'Újraépítve és újraközölve.' : 'A modell újraépítve.', 'ok');
    await refreshTreed(); renderTreedPanel();
    if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
    return;
  }
  if (act === 'delete') {
    const ok = await confirmDialog({
      title: '3D modell törlése',
      message: `Biztosan törlöd a(z) „${g.title}” modellt (${g.id})? A modell munkamappája a fájljaival (exportok, referenciakép) és${g.published ? ' a közzétett változat is' : ' a helyi adatok'} véglegesen törlődnek.`,
      confirmLabel: 'Törlés', danger: true
    });
    if (!ok) return;
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv('treed:delete', { id });
    delete TRD_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); renderTreedPanel(); return; }
    if (res.remoteOk === false && res.remoteError) toast(`A helyi modellmappa törölve, de a közzétett változat megmaradt: ${res.remoteError}`, 'error');
    else toast(`A(z) „${g.title}” modell törölve.`, 'ok');
    if (TRD_UI.qr === id) TRD_UI.qr = null;
    delete TRD_UI.check[id];
    await refreshTreed(); renderTreedPanel();
    if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
    return;
  }
  if (act === 'publish' || act === 'unpublish') {
    TRD_UI.busy[id] = true; renderTreedPanel();
    const res = await inv(act === 'publish' ? 'treed:publish' : 'treed:unpublish', { id });
    delete TRD_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || (act === 'publish' ? 'A közzététel nem sikerült.' : 'A visszavonás nem sikerült.'), 'error');
      renderTreedPanel();
      return;
    }
    if (act === 'publish') {
      toast(`Közzétéve: ${(res.treed && res.treed.url) || res.url || ''}`, 'ok');
    } else {
      toast(`A(z) „${g.title}” modell közzététele visszavonva – a munkamappa megmaradt.`, 'ok');
      if (TRD_UI.qr === id) TRD_UI.qr = null;
    }
    await refreshTreed(); renderTreedPanel();
    if (state.panel.open && state.panel.tab === 'treed') renderPanelHeader();
    return;
  }
}

/* A főfolyamatból érkező treed:changed esemény (AI-eszköz, újraépítés, közzététel, törlés). */
window.__treedChanged = () => {
  refreshTreed().then(() => {
    if (state.panel.open && state.panel.tab === 'treed') { renderTreedPanel(); renderPanelHeader(); }
  }).catch(() => {});
};
