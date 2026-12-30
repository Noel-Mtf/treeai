'use strict';
/* Fordítás ablak: szöveg fordítása a beállított modellel. */

const TR_LANGS = [
  ['hu', 'magyar'], ['en', 'angol'], ['de', 'német'], ['fr', 'francia'], ['es', 'spanyol'], ['it', 'olasz'],
  ['pt', 'portugál'], ['nl', 'holland'], ['sv', 'svéd'], ['no', 'norvég'], ['da', 'dán'], ['fi', 'finn'],
  ['pl', 'lengyel'], ['cs', 'cseh'], ['sk', 'szlovák'], ['sl', 'szlovén'], ['hr', 'horvát'], ['sr', 'szerb'],
  ['ro', 'román'], ['bg', 'bolgár'], ['uk', 'ukrán'], ['ru', 'orosz'], ['el', 'görög'], ['tr', 'török'],
  ['et', 'észt'], ['lv', 'lett'], ['lt', 'litván'], ['ar', 'arab'], ['he', 'héber'], ['hi', 'hindi'],
  ['zh', 'kínai (egyszerűsített)'], ['ja', 'japán'], ['ko', 'koreai']
];
const TR_UI = { lastText: '', busy: false };

function trLangOptions(selected) {
  return TR_LANGS.map(([code, label]) => `<option value="${code}" ${code === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

function openTranslateModal(prefill = '') {
  const provider = state.settings.provider || { type: 'demo' };
  const isDemo = provider.type === 'demo';
  const savedTo = (() => { try { return localStorage.getItem('treeai.translateTo') || 'en'; } catch (_) { return 'en'; } })();
  const to = TR_LANGS.some(([c]) => c === savedTo) ? savedTo : 'en';
  TR_UI.lastText = '';
  openModal(`${modalHeader('Fordítás', 'Szöveg fordítása a beállított modellel, a formázás megtartásával.')}
    <div class="modal-body tr-body">
      <div class="tr-controls">
        <select id="trFrom" class="input tr-select" title="Forrásnyelv"><option value="auto">Automatikus felismerés</option>${trLangOptions('')}</select>
        <button class="icon-btn" id="trSwap" title="Forrás- és célnyelv felcserélése">${I('arrowRight', 15)}</button>
        <select id="trTo" class="input tr-select" title="Célnyelv">${trLangOptions(to)}</select>
        <span class="tr-model">${isDemo ? `<span class="tr-demo-chip">${I('info', 12)} Demó mód</span>` : `${I('cpu', 12)} ${esc(provider.model || 'modell')}`}</span>
      </div>
      <div class="tr-grid">
        <div class="tr-col">
          <div class="tr-label"><span>Fordítandó szöveg</span><span class="tr-count" id="trCount"></span></div>
          <textarea id="trSource" class="input tr-text" placeholder="Írd be vagy illeszd be a szöveget… (Ctrl+Enter a fordításhoz)" spellcheck="true">${esc(prefill)}</textarea>
        </div>
        <div class="tr-col">
          <div class="tr-label"><span>Fordítás</span><span class="row" style="gap:2px"><button class="msg-action" id="trCopy" title="A fordítás vágólapra másolása">${I('copy', 12)} Másolás</button><button class="msg-action" id="trInsert" title="A fordítás beszúrása a beírómezőbe">${I('send', 12)} Beszúrás</button></span></div>
          <div id="trResult" class="tr-result"><div class="tr-placeholder">A fordítás itt jelenik meg.</div></div>
        </div>
      </div>
      <div class="field-hint" id="trHint">${isDemo ? 'Demó módban a fordítás nem működik: valódi modellhez nyisd meg a Beállításokat, és válassz szolgáltatót.' : `A szöveg a(z) ${esc(provider.model || 'beállított')} modellhez megy, és nem kerül be a beszélgetésbe.`}</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Bezárás</button><button class="btn btn-primary" id="trRun">${I('globe', 14)} Fordítás</button></div>`, { wide: true });
  const src = $('#trSource');
  const countEl = $('#trCount');
  const updateCount = () => { if (countEl) countEl.textContent = src.value.trim() ? `${src.value.trim().length} karakter` : ''; };
  updateCount();
  src.addEventListener('input', updateCount);
  src.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runTranslate(); } });
  setTimeout(() => safeFocus(src, { caretEnd: true }), 60);
  $('#trRun').addEventListener('click', runTranslate);
  $('#trSwap').addEventListener('click', () => {
    const from = $('#trFrom'); const toSel = $('#trTo');
    if (from.value === 'auto') { toast('Automatikus forrásnyelvnél nincs mit felcserélni.'); return; }
    const a = from.value; from.value = toSel.value; toSel.value = a;
  });
  $('#trCopy').addEventListener('click', async () => {
    if (!TR_UI.lastText) { toast('Még nincs fordítás.'); return; }
    const ok = await copyText(TR_UI.lastText);
    toast(ok ? 'A fordítás vágólapra másolva.' : 'A másolás nem sikerült.', ok ? '' : 'error');
  });
  $('#trInsert').addEventListener('click', () => {
    if (!TR_UI.lastText) { toast('Még nincs fordítás.'); return; }
    if (!state.convId || !$('#composerInput')) { toast('Nyiss meg egy beszélgetést a beszúráshoz.', 'error'); return; }
    closeModal(true);
    insertIntoComposer(TR_UI.lastText);
    toast('A fordítás beszúrva a beírómezőbe.');
  });
}

async function runTranslate() {
  if (TR_UI.busy) return;
  const text = ($('#trSource')?.value || '').trim();
  const targetLang = $('#trTo')?.value || 'en';
  const sourceLang = $('#trFrom')?.value || 'auto';
  const box = $('#trResult');
  if (!text) { toast('Írj be fordítandó szöveget.', 'error'); return; }
  if (!box) return;
  TR_UI.busy = true;
  const btn = $('#trRun'); const oldHtml = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spin">${I('refresh', 14)}</span> Fordítás…`; }
  box.innerHTML = `<div class="tr-placeholder"><span class="spin">${I('refresh', 16)}</span> Fordítás folyamatban…</div>`;
  try { localStorage.setItem('treeai.translateTo', targetLang); } catch (_) { /* ignore */ }
  let res;
  try { res = await inv('translate:run', { text, targetLang, sourceLang }); }
  catch (err) { res = { ok: false, error: err.message || String(err) }; }
  TR_UI.busy = false;
  if (btn) { btn.disabled = false; btn.innerHTML = oldHtml; }
  if (res.ok) {
    TR_UI.lastText = res.text;
    box.innerHTML = `<div class="tr-output">${esc(res.text)}</div><div class="tr-meta">${esc((TR_LANGS.find(([c]) => c === targetLang) || [])[1] || targetLang)} · ${esc(res.model || '')}</div>`;
    return;
  }
  TR_UI.lastText = '';
  if (res.demo) {
    box.innerHTML = `<div class="tr-note">${I('info', 15)}<div><strong>Valódi modell kell a fordításhoz.</strong><div style="margin-top:4px">${esc(res.error || '')}</div><button class="btn btn-primary btn-sm" id="trOpenSettings" style="margin-top:8px">${I('settings', 13)} Beállítások megnyitása</button></div></div>`;
    const b = $('#trOpenSettings');
    if (b) b.addEventListener('click', () => { closeModal(true); openSettings('model'); });
  } else {
    box.innerHTML = `<div class="tr-note err">${I('alert', 15)}<div><strong>A fordítás nem sikerült.</strong><div style="margin-top:4px">${esc(res.error || 'Ismeretlen hiba.')}</div></div></div>`;
  }
}

window.TreeTranslate = { openTranslateModal };
