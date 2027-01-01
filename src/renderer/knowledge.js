'use strict';
/* Tudásbázis panel: dokumentumtár az ügynökök kb_search eszközéhez. */

const KB_UI = { selectedBaseId: null, docs: [], query: '', results: null, searching: false };

function kbView() { return ui.panelViews.knowledge || null; }
function kbBases() { return (state.kb && state.kb.bases) || []; }

function buildKnowledgeShell(container) {
  container.innerHTML = `
    <div class="kb-shell">
      <div class="kb-head">
        <div class="kb-head-text">
          <div class="kb-title">${I('book', 15)} Tudásbázis</div>
          <div class="kb-sub">Tölts fel saját dokumentumokat (jegyzeteket, leírásokat, szövegeket). Az ügynökök a <code>kb_search</code> eszközzel keresnek bennük, és a válaszban a dokumentum címére hivatkoznak.</div>
        </div>
        <button class="btn btn-primary btn-sm" id="kbNewBase">${I('plus', 14)} Új tudásbázis</button>
      </div>
      <div id="kbBody" class="kb-body"></div>
      <div class="kb-search">
        <div class="kb-search-title">${I('search', 13)} Próbakeresés</div>
        <div class="row" style="gap:6px">
          <input id="kbQuery" class="input grow" type="text" placeholder="Kulcsszavak vagy kérdés…" value="${esc(KB_UI.query)}" autocomplete="off">
          <button class="btn btn-soft btn-sm" id="kbSearchBtn">Keresés</button>
        </div>
        <div id="kbSearchResults" class="kb-results"></div>
      </div>
    </div>`;
  container.querySelector('#kbNewBase').addEventListener('click', openKbNewBaseModal);
  const input = container.querySelector('#kbQuery');
  input.addEventListener('input', () => { KB_UI.query = input.value; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runKbSearch(); } });
  container.querySelector('#kbSearchBtn').addEventListener('click', runKbSearch);
}

function activateKnowledgeForPanel() {
  const bases = kbBases();
  if (KB_UI.selectedBaseId && !bases.some((b) => b.id === KB_UI.selectedBaseId)) KB_UI.selectedBaseId = null;
  if (!KB_UI.selectedBaseId && bases.length) KB_UI.selectedBaseId = bases[0].id;
  refreshKbDocs().then(renderKnowledgePanel);
  renderKnowledgePanel();
}

async function refreshKbDocs() {
  if (!KB_UI.selectedBaseId) { KB_UI.docs = []; return; }
  try {
    const res = await inv('kb:docs', KB_UI.selectedBaseId);
    if (res && res.ok) KB_UI.docs = res.docs || [];
  } catch (_) { KB_UI.docs = []; }
}

function renderKnowledgePanel() {
  const v = kbView(); if (!v) return;
  const body = v.querySelector('#kbBody'); if (!body) return;
  const bases = kbBases();
  if (!bases.length) {
    body.innerHTML = `<div class="kb-empty"><div class="kb-empty-ico">${I('book', 26)}</div><strong>Még nincs tudásbázis</strong><span>Hozz létre egyet, és tölts fel szöveges dokumentumokat. Az ügynökök utána a saját anyagaidból is tudnak válaszolni.</span><button class="btn btn-primary btn-sm" id="kbEmptyNew">${I('plus', 14)} Első tudásbázis létrehozása</button></div>`;
    const b = body.querySelector('#kbEmptyNew'); if (b) b.addEventListener('click', openKbNewBaseModal);
    renderKbSearchResults();
    return;
  }
  const selected = bases.find((b) => b.id === KB_UI.selectedBaseId) || bases[0];
  KB_UI.selectedBaseId = selected.id;
  body.innerHTML = `
    <div class="kb-bases">
      ${bases.map((b) => `<button type="button" class="kb-base ${b.id === selected.id ? 'active' : ''}" data-kb-base="${esc(b.id)}">
        <span class="kb-base-name">${I('book', 13)} ${esc(b.name)}</span>
        <span class="kb-base-meta">${b.docCount} dokumentum · ${b.chunkCount} részlet</span>
      </button>`).join('')}
    </div>
    <div class="kb-detail">
      <div class="kb-detail-head">
        <div>
          <div class="kb-detail-name">${esc(selected.name)}</div>
          <div class="kb-detail-desc">${esc(selected.description || 'Nincs leírás.')}</div>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <button class="btn btn-primary btn-sm" id="kbAddText">${I('note', 13)} Szöveg hozzáadása</button>
          <button class="btn btn-soft btn-sm" id="kbAddFile">${I('upload', 13)} Fájl hozzáadása</button>
          <button class="icon-btn sm" id="kbRenameBase" title="Tudásbázis szerkesztése">${I('edit', 13)}</button>
          <button class="icon-btn sm danger" id="kbDeleteBase" title="Tudásbázis törlése">${I('trash', 13)}</button>
        </div>
      </div>
      <div class="kb-docs">
        ${KB_UI.docs.length ? KB_UI.docs.map((d) => `<div class="kb-doc">
          <div class="kb-doc-main">
            <div class="kb-doc-title">${I('file', 13)} ${esc(d.title)}</div>
            <div class="kb-doc-meta">${d.chunks} részlet · ${Math.round((d.chars || 0) / 100) / 10} ezer karakter${d.source ? ' · ' + esc(d.source) : ''}</div>
          </div>
          <button class="icon-btn sm danger" data-kb-del-doc="${esc(d.id)}" title="Dokumentum törlése">${I('trash', 13)}</button>
        </div>`).join('') : `<div class="kb-docs-empty">Ehhez a tudásbázishoz még nincs dokumentum. Adj hozzá beillesztett szöveget, vagy tölts fel szöveges fájlt, PDF-et, DOCX-et (a szöveget az app kinyeri belőlük).</div>`}
      </div>
    </div>`;
  body.querySelectorAll('[data-kb-base]').forEach((b) => b.addEventListener('click', async () => {
    KB_UI.selectedBaseId = b.dataset.kbBase; KB_UI.results = null;
    await refreshKbDocs(); renderKnowledgePanel();
  }));
  const on = (id, fn) => { const el = body.querySelector('#' + id); if (el) el.addEventListener('click', fn); };
  on('kbAddText', () => openKbAddTextModal(selected));
  on('kbAddFile', () => addKbFile(selected));
  on('kbRenameBase', () => openKbEditBaseModal(selected));
  on('kbDeleteBase', () => deleteKbBase(selected));
  body.querySelectorAll('[data-kb-del-doc]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('kb:deleteDoc', { baseId: selected.id, docId: b.dataset.kbDelDoc });
    if (res.ok) { KB_UI.docs = res.docs || []; KB_UI.results = null; toast('Dokumentum törölve.'); }
    renderKnowledgePanel();
  }));
  renderKbSearchResults();
}

function renderKbSearchResults() {
  const v = kbView(); if (!v) return;
  const box = v.querySelector('#kbSearchResults'); if (!box) return;
  const res = KB_UI.results;
  if (!res) { box.innerHTML = ''; return; }
  if (!res.ok) { box.innerHTML = `<div class="kb-res-note err">${esc(res.error || 'A keresés nem sikerült.')}</div>`; return; }
  if (!res.results || !res.results.length) { box.innerHTML = `<div class="kb-res-note">Nincs találat${res.note ? ' – ' + esc(res.note) : ''}. Próbálj más kulcsszavakat.</div>`; return; }
  box.innerHTML = res.results.map((r) => `<div class="kb-res">
    <div class="kb-res-head"><strong>${esc(r.docTitle)}</strong><span class="kb-res-base">${esc(r.baseName)}</span><span class="kb-res-score">${r.score}</span></div>
    <div class="kb-res-text">${esc(String(r.text || '').replace(/\s+/g, ' ').slice(0, 320))}${String(r.text || '').length > 320 ? '…' : ''}</div>
  </div>`).join('');
}

async function runKbSearch() {
  const v = kbView(); if (!v) return;
  const q = (v.querySelector('#kbQuery')?.value || '').trim();
  KB_UI.query = q;
  if (!q) { toast('Írj be egy keresőszót.'); return; }
  const res = await inv('kb:search', { query: q, baseIds: KB_UI.selectedBaseId ? [KB_UI.selectedBaseId] : [], limit: 5 });
  KB_UI.results = res;
  renderKbSearchResults();
}

function openKbNewBaseModal() {
  openModal(`${modalHeader('Új tudásbázis', 'Nevezd el, miről szólnak a dokumentumai.')}
    <div class="modal-body">
      <div class="field"><label for="kbNewName">Név</label><input id="kbNewName" class="input" type="text" placeholder="pl. Munka, Kertészet, Tanulmányok" maxlength="80" autocomplete="off"></div>
      <div class="field" style="margin-top:10px"><label for="kbNewDesc">Leírás (opcionális)</label><input id="kbNewDesc" class="input" type="text" placeholder="Miről szólnak a dokumentumok?" maxlength="300" autocomplete="off"></div>
      <div class="field-hint" style="margin-top:8px">A tudásbázis helyben, a védett adatmappában tárolódik.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="kbNewSave">${I('check', 14)} Létrehozás</button></div>`, { medium: true });
  const input = $('#kbNewName'); setTimeout(() => safeFocus(input), 50);
  const save = async () => {
    const name = input.value.trim();
    if (!name) { toast('Adj nevet a tudásbázisnak.', 'error'); return; }
    const res = await inv('kb:create', { name, description: $('#kbNewDesc').value.trim() });
    if (!res.ok) { toast(res.error || 'Nem sikerült létrehozni.', 'error'); return; }
    state.kb = { bases: res.bases || [] };
    KB_UI.selectedBaseId = res.base.id; KB_UI.docs = []; KB_UI.results = null;
    closeModal(true); renderKnowledgePanel(); renderPanelHeader(); toast('Tudásbázis létrehozva.');
  };
  $('#kbNewSave').addEventListener('click', save);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
}

function openKbEditBaseModal(base) {
  openModal(`${modalHeader('Tudásbázis szerkesztése', base.name)}
    <div class="modal-body">
      <div class="field"><label for="kbEditName">Név</label><input id="kbEditName" class="input" type="text" value="${esc(base.name)}" maxlength="80" autocomplete="off"></div>
      <div class="field" style="margin-top:10px"><label for="kbEditDesc">Leírás</label><input id="kbEditDesc" class="input" type="text" value="${esc(base.description || '')}" maxlength="300" autocomplete="off"></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="kbEditSave">${I('check', 14)} Mentés</button></div>`, { medium: true });
  $('#kbEditSave').addEventListener('click', async () => {
    const res = await inv('kb:update', { id: base.id, patch: { name: $('#kbEditName').value.trim(), description: $('#kbEditDesc').value.trim() } });
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni.', 'error'); return; }
    state.kb = { bases: res.bases || [] };
    closeModal(true); renderKnowledgePanel(); toast('Tudásbázis mentve.');
  });
}

async function deleteKbBase(base) {
  openModal(`${modalHeader('Tudásbázis törlése', base.name)}
    <div class="modal-body"><div class="confirm-text">Biztosan törlöd a(z) <strong>${esc(base.name)}</strong> tudásbázist és a benne lévő ${base.docCount} dokumentumot? Ez nem visszavonható.</div></div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-danger" id="kbDelConfirm">${I('trash', 14)} Törlés</button></div>`, { medium: true });
  $('#kbDelConfirm').addEventListener('click', async () => {
    const res = await inv('kb:delete', base.id);
    state.kb = { bases: res.bases || [] };
    KB_UI.selectedBaseId = null; KB_UI.docs = []; KB_UI.results = null;
    closeModal(true); renderKnowledgePanel(); renderPanelHeader(); toast('Tudásbázis törölve.');
  });
}

function openKbAddTextModal(base) {
  openModal(`${modalHeader('Szöveg hozzáadása', base.name)}
    <div class="modal-body">
      <div class="field"><label for="kbDocTitle">Dokumentum címe</label><input id="kbDocTitle" class="input" type="text" placeholder="pl. Ügyféljegyzet 2026. március" maxlength="140" autocomplete="off"></div>
      <div class="field" style="margin-top:10px"><label for="kbDocText">Szöveg</label><textarea id="kbDocText" class="input" rows="12" placeholder="Illeszd be a dokumentum szövegét…"></textarea></div>
      <div class="field-hint" style="margin-top:8px">A szöveg darabokra bontva, kereshetően tárolódik. Legalább 10 karakter kell.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="kbDocSave">${I('check', 14)} Hozzáadás</button></div>`, { wide: true });
  setTimeout(() => safeFocus($('#kbDocTitle')), 50);
  $('#kbDocSave').addEventListener('click', async () => {
    const title = $('#kbDocTitle').value.trim() || 'Névtelen dokumentum';
    const text = $('#kbDocText').value;
    if (text.trim().length < 10) { toast('A szöveg túl rövid (legalább 10 karakter).', 'error'); return; }
    const res = await inv('kb:addDoc', { baseId: base.id, title, text, source: 'beillesztett szöveg' });
    if (!res.ok) { toast(res.error || 'Nem sikerült hozzáadni.', 'error'); return; }
    KB_UI.docs = res.docs || []; KB_UI.results = null;
    closeModal(true); renderKnowledgePanel(); renderPanelHeader(); toast(`Dokumentum hozzáadva (${res.doc.chunks} részlet).`);
  });
}

async function addKbFile(base) {
  const res = await inv('kb:addFile', { baseId: base.id });
  if (!res.ok) { if (!res.canceled) toast(res.error || 'Nem sikerült a fájl hozzáadása.', 'error'); return; }
  KB_UI.docs = res.docs || []; KB_UI.results = null;
  const okCount = (res.added || []).filter((a) => a.ok).length;
  const errors = (res.added || []).filter((a) => a.error);
  renderKnowledgePanel(); renderPanelHeader();
  if (okCount) toast(`${okCount} fájl hozzáadva.`);
  if (errors.length) toast(`Néhány fájl kimaradt: ${errors.map((e) => e.name + ' (' + e.error + ')').join(', ')}`, 'error');
}
