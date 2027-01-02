'use strict';

/* Modálok: ügynök, memória, profilkép-vágás, csapat, beállítások */
const AGENT_EMOJIS = ['🌿', '🦉', '🐜', '🪶', '🦊', '🐝', '🐙', '🦋', '🐢', '🐬', '🐺', '🦁', '🐼', '🐨', '🐸', '🐧', '🦄', '🐳', '🦉', '🪺', '🌱', '🌳', '🍀', '🌸', '🌻', '🍂', '🍄', '🌊', '🔥', '⭐', '🌙', '☀️', '⚡', '🧠', '🤖', '👩‍💻', '👨‍💻', '🧑‍🔬', '🧑‍🎨', '🧑‍🏫', '🧑‍💼', '🕵️', '🧭', '🗺️', '📚', '📝', '🔍', '🛠️', '⚙️', '🧪', '🎯', '💡', '🚀', '🧩'];
const AGENT_ACCENTS = ['sage', 'slate', 'amber', 'rose', 'sky', 'violet'];
const CAP_DEFS = [
  { key: 'files', label: 'Fájlok', desc: 'Saját munkaterületének fájljait olvashatja és írhatja.' },
  { key: 'notes', label: 'Jegyzetek', desc: 'A közös jegyzetfüzetet olvashatja és bővítheti.' },
  { key: 'memory', label: 'Memória', desc: 'Saját memóriájába írhat és abból olvashat.' },
  { key: 'web', label: 'Webes keresés és olvasás', desc: 'Kereshet a weben és oldalakat olvashat el szövegként.' },
  { key: 'browser', label: 'Böngésző', desc: 'Saját, bejelentkezve megjegyző böngészőjében dolgozhat.' },
  { key: 'shell', label: 'Rendszerhéj', desc: 'Parancsokat futtathat – beavatkozás előtt jóváhagyást kér.' },
  { key: 'secrets', label: 'Titkok', desc: 'Bizalmas adatot külön ablakban kérhet be, te soha nem látod.' },
  { key: 'collaboration', label: 'Együttműködés', desc: 'Feladattábla, átadás, megosztott oldalak, üzenetek.' }
];
const DEFAULT_CAPS_BYTE = { files: true, notes: true, memory: true, web: true, browser: true, shell: true, secrets: true, collaboration: true };
const DEFAULT_CAPS_BIT = { files: false, notes: true, memory: true, web: true, browser: false, shell: false, secrets: false, collaboration: false };

function agentAvatarPreviewHtml(emoji, accent, dataUrl) {
  return `<span class="avatar xl acc-${esc(accent || 'sage')}">${dataUrl ? `<img src="${dataUrl}" alt="">` : esc(emoji || '🤖')}</span>`;
}

/* ------------------------------- MEMÓRIA -------------------------------- */
async function openMemoryModal(agent) {
  // 0.4.7: hosszú távú memória – közös (globális, minden TreeBit és TreeByte látja) és az ügynök saját
  // memóriája. Az automatikusan kinyert tények „automatikus” címkét kapnak; minden elem szerkeszthető,
  // törölhető, és újat is fel lehet venni. A módosítások azonnal mentődnek (a szinkron is viszi).
  const current = agentById(agent.id) || agent;
  let items = [];
  let memoryAuto = state.settings ? state.settings.memoryAuto !== false : true;
  try {
    const res = await inv('memory:list');
    if (res && res.ok) {
      items = (res.items || []).filter((m) => m.scope === 'global' || m.agentId === current.id).map((m) => ({ ...m, orig: m.text }));
      memoryAuto = res.memoryAuto !== false;
    }
  } catch (_) { items = []; }
  const render = () => {
    const box = $('#memoryList'); if (!box) return;
    const section = (scope, title, hint, emptyText, addId, addBtnId, placeholder) => {
      const list = items.filter((m) => m.scope === scope);
      const rows = list.length ? `<div class="memory-list">${list.map((m) => {
        const idx = items.indexOf(m);
        return `<div class="memory-item"><span class="mem-dot"></span><textarea data-mem-idx="${idx}" rows="2" placeholder="Megjegyzés…">${esc(m.text || '')}</textarea>${m.source === 'auto' ? '<span class="mem-auto" title="Automatikusan kinyerve a beszélgetésedből">automatikus</span>' : ''}<button class="icon-btn sm danger" data-mem-del="${idx}" title="Törlés">${I('trash', 13)}</button></div>`;
      }).join('')}</div>` : `<div class="memory-empty small">${emptyText}</div>`;
      return `<div class="memory-section" data-scope="${scope}">
        <div class="memory-sec-head"><strong>${title}</strong><span class="muted">${hint}</span></div>
        ${rows}
        <div class="memory-add"><input class="input" id="${addId}" type="text" placeholder="${esc(placeholder)}"><button class="btn btn-soft btn-sm" id="${addBtnId}">${I('plus', 13)} Hozzáadás</button></div>
      </div>`;
    };
    box.innerHTML = section('global', 'Közös memória', 'minden TreeBit és TreeByte látja', 'Még nincs közös megjegyzés. Ide kerülnek az automatikusan kinyert tények is (pl. a neved, a lakóhelyed, a kedvenceid).', 'memoryGlobalNew', 'memoryGlobalAddBtn', 'Új közös megjegyzés… pl. „A nevem Noel, magyarul tegeződve írj.”')
      + section(`agent:${current.id}`, `${esc(current.name)} saját memóriája`, 'csak ő látja', `Még nincs megjegyzés ${esc(current.name)} számára.`, 'memoryNew', 'memoryAddBtn', 'Új megjegyzés… pl. „Mindig magyarul válaszolj, tegeződve.”');
    box.querySelectorAll('[data-mem-idx]').forEach((ta) => ta.addEventListener('input', () => { items[Number(ta.dataset.memIdx)].text = ta.value; }));
    box.querySelectorAll('[data-mem-del]').forEach((b) => b.addEventListener('click', async () => {
      const it = items[Number(b.dataset.memDel)];
      if (!it) return;
      if (it.isNew && !it.id) { items.splice(Number(b.dataset.memDel), 1); render(); return; }
      const res = await inv('memory:remove', { id: it.id, scope: it.scope });
      if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); return; }
      items.splice(Number(b.dataset.memDel), 1); render();
    }));
    const wire = (inpId, btnId, scope) => {
      const inp = $('#' + inpId); const btn = $('#' + btnId); if (!inp || !btn) return;
      const add = async () => {
        const text = inp.value.trim(); if (!text) { inp.focus(); return; }
        const res = await inv('memory:add', { scope: scope === 'global' ? 'global' : 'agent', agentId: current.id, text });
        if (!res || !res.ok) { toast((res && res.error) || 'A mentés nem sikerült.', 'error'); return; }
        inp.value = '';
        if (res.item && !res.duplicate) items.push({ ...res.item, scope: res.item.scope || scope, orig: res.item.text, isNew: true });
        else if (res.duplicate) toast('Ez a tény már szerepel a memóriában.');
        render();
        const again = $('#' + inpId); if (again) again.focus();
      };
      btn.addEventListener('click', add);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    };
    wire('memoryGlobalNew', 'memoryGlobalAddBtn', 'global');
    wire('memoryNew', 'memoryAddBtn', `agent:${current.id}`);
    const c = $('#memoryCount');
    if (c) c.textContent = `${items.filter((m) => m.scope === 'global').length} közös · ${items.filter((m) => m.scope !== 'global').length} saját megjegyzés`;
  };
  const html = `${modalHeader(`Memória – ${current.name}`, `Amit itt leírsz, azt ${current.name} (és a közös memóriát minden TreeBit és TreeByte) minden beszélgetésben megjegyzi. Bármikor szerkesztheted.`)}
    <div class="modal-body">
      <div class="modal-note" style="margin-bottom:8px">${I('brain', 13)} <strong>Hogyan működik?</strong> A megjegyzések a rendszerprompt részeként jutnak el a modellhez. A beszélgetésedből automatikusan kiemelt tények (pl. „a nevem…”, „a kedvencem…”) a közös memóriába kerülnek, és itt szerkesztheted vagy törölheted őket. Az ügynök a <em>memory_add</em> eszközzel maga is tehet ide újat.</div>
      <label class="switch-row" style="margin-bottom:10px"><input type="checkbox" id="memoryAutoChk" ${memoryAuto ? 'checked' : ''}><span><strong>Automatikus memória</strong><span class="muted"> – a beszélgetésedből kiemeli a tartósan hasznos tényeket</span></span></label>
      <div id="memoryList"></div>
    </div>
    <div class="modal-foot"><span class="muted" style="margin-right:auto;font-size:10.5px" id="memoryCount"></span><button class="btn btn-ghost" data-close-modal>Bezárás</button><button class="btn btn-primary" id="memorySaveBtn">${I('check', 14)} Módosítások mentése</button></div>`;
  openModal(html, { medium: true });
  render();
  const autoChk = $('#memoryAutoChk');
  if (autoChk) autoChk.addEventListener('change', async () => {
    const res = await inv('settings:update', { patch: { memoryAuto: autoChk.checked } });
    if (res && res.ok) { if (state.settings) state.settings.memoryAuto = autoChk.checked; toast(autoChk.checked ? 'Automatikus memória be.' : 'Automatikus memória ki – új tényeket nem jegyzek meg magamtól.'); }
    else toast('Nem sikerült menteni.', 'error');
  });
  $('#memorySaveBtn').addEventListener('click', async () => {
    let changed = 0; let failed = '';
    for (const m of items) {
      const text = String(m.text || '').trim();
      if (!text) continue;
      if (m.isNew || !m.id) continue;
      if (text !== String(m.orig || '').trim()) {
        const res = await inv('memory:update', { id: m.id, text, scope: m.scope });
        if (res && res.ok) { m.orig = text; changed += 1; } else failed = (res && res.error) || 'hiba';
      }
    }
    if (failed) { toast('Néhány módosítás nem mentődött: ' + failed, 'error'); return; }
    try { if (typeof refreshSettings === 'function') await refreshSettings(); } catch (_) { /* ignore */ }
    closeModal(true);
    toast(changed ? `Memória mentve (${changed} módosítás).` : 'A memória naprakész.');
  });
}

/* ------------------------ CHATENKÉNTI AI-MODELL ------------------------- */
/* 0.3.5: chatenként választható AI-modell. A beszélgetés saját modellje felülírja a globálisat
   (és az ügynök saját modelljét is); üresen hagyva a globális alapértelmezett érvényes. */
const CHAT_MODEL_PRESETS = ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'o4-mini', 'claude-sonnet-4-5', 'gemini-2.5-flash', 'gemini-2.5-pro', 'deepseek-chat', 'llama-3.3-70b-versatile', 'mistral-large-latest', 'grok-4'];
async function openModelPicker() {
  const convId = state.convId;
  if (!convId) { toast('Válassz vagy nyiss meg egy beszélgetést, utána váltható a modell.', 'error'); return; }
  const conv = state.conversation && state.conversation.id === convId ? state.conversation : null;
  const meta = convMetaById(convId);
  const globalModel = (state.settings && state.settings.provider && state.settings.provider.model) || '';
  const owner = currentOwner();
  const agentModel = owner && owner.type === 'agent' && owner.agent ? (owner.agent.model || '') : '';
  const agentName = owner && owner.type === 'agent' && owner.agent ? owner.agent.name : '';
  const current = String((conv ? conv.model : meta && meta.model) || '').trim();
  // 0.3.6: a szolgáltatók kész modelljei („szolgáltató|modell” alak) – csak azoké, amelyhez van mentett kulcs vagy az aktív szolgáltató
  let provList = null;
  try { provList = await inv('providers:list'); } catch (_) { provList = null; }
  const savedMeta = (state.settings && state.settings.provider) || {};
  const savedKeys = Array.isArray(savedMeta.providerKeys) ? savedMeta.providerKeys : [];
  const providerModels = [];
  if (provList && provList.ok && Array.isArray(provList.presets)) {
    window.__providerPresets = {};
    window.__providerImageModels = {};
    for (const pr of provList.presets) {
      window.__providerPresets[pr.id] = pr.models || [];
      window.__providerImageModels[pr.id] = pr.imageModels || [];
      if (!pr.models || !pr.models.length) continue;
      const usable = pr.id === savedMeta.preset || savedKeys.includes(pr.id) || ['demo', 'ollama', 'lmstudio'].includes(pr.id);
      for (const m of pr.models) providerModels.push({ ref: `${pr.id}|${m}`, provider: pr.name, model: m, usable, hasKey: savedKeys.includes(pr.id) || pr.id === savedMeta.preset });
    }
  }
  const presets = [...new Set([globalModel, agentModel, ...CHAT_MODEL_PRESETS].filter(Boolean))];
  const chip = (model, label, sub) => `<button type="button" class="model-choice ${model === current ? 'active' : ''}" data-model="${esc(model)}">
      <span class="model-choice-name">${esc(label)}</span>${sub ? `<span class="model-choice-sub">${esc(sub)}</span>` : ''}</button>`;
  const html = `${modalHeader('AI-modell ehhez a beszélgetéshez', 'Csak ebben a beszélgetésben érvényes: felülírja a globális és az ügynök modelljét. Új beszélgetésnél újra az alapértelmezett lép életbe.')}
    <div class="modal-body">
      <div class="modal-note" style="margin-bottom:10px">${I('cpu', 13)} <strong>Jelenleg érvényes:</strong> ${esc(current || (globalModel ? `globális alapértelmezett (${globalModel})` : 'nincs beállított modell'))}. A modellnév a szolgáltatónál használt pontos azonosító (pl. <code>gpt-4.1-mini</code>).</div>
      <label class="field"><span>Modell neve</span>
        <input class="input" id="modelPickInput" type="text" value="${esc(current)}" placeholder="${esc(globalModel ? `Üresen: globális alapértelmezett (${globalModel})` : 'Üresen: globális alapértelmezett')}" autocomplete="off" spellcheck="false">
      </label>
      <div class="field-hint">Írd be bármelyik modell nevét, vagy válassz az alábbiak közül. Üresen hagyva a beszélgetés a globális modellt használja.</div>
      <div class="model-choices">
        ${chip('', 'Alapértelmezett (globális)', globalModel || 'a Beállításokban megadott modell')}
        ${agentModel && agentModel !== globalModel ? chip(agentModel, agentModel, `${agentName || 'Az ügynök'} saját modellje`) : ''}
        ${presets.filter((m) => m !== globalModel).map((m) => chip(m, m, m === agentModel ? `${agentName || 'Az ügynök'} saját modellje` : '')).join('')}
      </div>
      ${providerModels.length ? `<div class="field-hint" style="margin-top:12px">Szolgáltatók modelljei (a választott modell a szolgáltatót is váltja; a szürke elemekhez még nincs mentett API kulcs a Beállításokban):</div>
      <div class="model-choices">${providerModels.map((x) => `<button type="button" class="model-choice ${x.ref === current ? 'active' : ''}" data-model="${esc(x.ref)}" ${x.usable ? '' : 'disabled style="opacity:.45"'}><span class="model-choice-name">${esc(x.model)}</span><span class="model-choice-sub">${esc(x.provider)}${x.hasKey ? ' · kulcs mentve' : (x.usable ? ' · kulcs nélkül / helyi' : ' · nincs kulcs')}</span></button>`).join('')}</div>` : ''}
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="modelPickSave">${I('check', 14)} Modell mentése</button></div>`;
  openModal(html, { medium: true });
  const inp = $('#modelPickInput');
  const mark = (val) => document.querySelectorAll('.model-choice').forEach((b) => b.classList.toggle('active', (b.dataset.model || '') === val));
  document.querySelectorAll('.model-choice').forEach((b) => b.addEventListener('click', () => { inp.value = b.dataset.model || ''; mark(inp.value.trim()); inp.focus(); }));
  inp.addEventListener('input', () => mark(inp.value.trim()));
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#modelPickSave').click(); } });
  $('#modelPickSave').addEventListener('click', async () => {
    const model = inp.value.trim();
    const res = await inv('chat:setModel', { conversationId: convId, model });
    if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni a modellt.', 'error'); return; }
    const saved = String(res.model || '');
    if (state.conversation && state.conversation.id === convId) state.conversation.model = saved;
    const m = convMetaById(convId); if (m) m.model = saved;
    closeModal(true);
    renderTopbar(); renderSidebarLists();
    toast(saved ? `A beszélgetés modellje: ${saved}` : 'A beszélgetés a globális alapértelmezett modellt használja.');
  });
  setTimeout(() => { try { inp.focus(); inp.select(); } catch (_) { /* ignore */ } }, 30);
}

/* --------------------------- PROFILKÉP VÁGÁSA --------------------------- */
function openAvatarCrop(file, onDone) {
  if (!file.type.startsWith('image/')) { toast('Csak képfájlt tölthetsz fel profilképként.', 'error'); return; }
  const reader = new FileReader();
  reader.onerror = () => toast('A kép nem olvasható.', 'error');
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => toast('A kép nem olvasható.', 'error');
    img.onload = () => showAvatarCrop(img, onDone);
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}
function showAvatarCrop(img, onDone) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop';
  overlay.style.zIndex = '140';
  overlay.innerHTML = `<div class="modal medium" role="dialog" aria-modal="true">
    ${modalHeader('Profilkép beállítása', 'Húzd a képet a beállításhoz, a csúszkával nagyíthatsz. A körben látható rész lesz a profilkép.')}
    <div class="modal-body">
      <div class="crop-stage" id="cropStage"><canvas id="cropCanvas" width="280" height="280"></canvas></div>
      <div class="crop-controls">${I('image', 14)}<input type="range" id="cropZoom" min="1" max="4" step="0.01" value="1"><button class="btn btn-ghost btn-sm" id="cropReset">Középre</button></div>
      <div class="field-hint" style="text-align:center">A kép a körön belül marad, üres rész nem keletkezik. Az eredmény 256×256 pixel lesz.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" id="cropCancel">Mégse</button><button class="btn btn-primary" id="cropApply">${I('check', 14)} Kép használata</button></div>`;
  document.body.appendChild(overlay);
  const stage = $('#cropStage', overlay); const canvas = $('#cropCanvas', overlay); const ctx = canvas.getContext('2d');
  const zoomInput = $('#cropZoom', overlay);
  const base = Math.max(280 / img.naturalWidth, 280 / img.naturalHeight);
  let zoom = 1; let ox = 0; let oy = 0;
  const clampOffsets = () => {
    const s = base * zoom; const dw = img.naturalWidth * s; const dh = img.naturalHeight * s;
    const maxX = Math.max(0, (dw - 280) / 2); const maxY = Math.max(0, (dh - 280) / 2);
    ox = Math.max(-maxX, Math.min(maxX, ox)); oy = Math.max(-maxY, Math.min(maxY, oy));
  };
  const draw = () => {
    clampOffsets();
    const s = base * zoom; const dw = img.naturalWidth * s; const dh = img.naturalHeight * s;
    ctx.fillStyle = '#20231e'; ctx.fillRect(0, 0, 280, 280);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 140 + ox - dw / 2, 140 + oy - dh / 2, dw, dh);
  };
  let dragging = false; let startX = 0; let startY = 0; let startOx = 0; let startOy = 0;
  stage.addEventListener('pointerdown', (e) => { dragging = true; startX = e.clientX; startY = e.clientY; startOx = ox; startOy = oy; try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } e.preventDefault(); });
  stage.addEventListener('pointermove', (e) => { if (!dragging) return; ox = startOx + (e.clientX - startX); oy = startOy + (e.clientY - startY); draw(); });
  const end = () => { dragging = false; };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  zoomInput.addEventListener('input', () => { zoom = Number(zoomInput.value) || 1; draw(); });
  $('#cropReset', overlay).addEventListener('click', () => { zoom = 1; zoomInput.value = '1'; ox = 0; oy = 0; draw(); });
  const keyHandler = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener('keydown', keyHandler, true);
  function close() { window.removeEventListener('keydown', keyHandler, true); overlay.remove(); }
  $('#cropCancel', overlay).addEventListener('click', close);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
  $('#cropApply', overlay).addEventListener('click', () => {
    const out = document.createElement('canvas'); out.width = 256; out.height = 256;
    const c = out.getContext('2d'); const r = 256 / 280; const s = base * zoom;
    const dw = img.naturalWidth * s; const dh = img.naturalHeight * s;
    c.fillStyle = '#20231e'; c.fillRect(0, 0, 256, 256);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(img, (140 + ox - dw / 2) * r, (140 + oy - dh / 2) * r, dw * r, dh * r);
    let dataUrl;
    try { dataUrl = out.toDataURL('image/png'); } catch (_) { toast('A kép feldolgozása nem sikerült.', 'error'); return; }
    close(); onDone(dataUrl);
  });
  draw();
}

/* ------------------------------ ÜGYNÖK ---------------------------------- */
function openAgentModal(agent, defaultKind = 'byte') {
  const editing = !!agent;
  const src = editing ? (agentById(agent.id) || agent) : null;
  const draft = {
    kind: editing ? src.kind : (defaultKind === 'bit' ? 'bit' : 'byte'),
    emoji: src?.emoji || (defaultKind === 'bit' ? '🤖' : '🦊'),
    accent: src?.accent || 'sage',
    avatarDataUrl: undefined,
    capabilities: { ...(src?.capabilities || (defaultKind === 'bit' ? DEFAULT_CAPS_BIT : DEFAULT_CAPS_BYTE)) },
    access: { mode: src?.access?.mode || 'workspace', folders: [...(src?.access?.folders || [])] },
    autoApproveCommands: [...(src?.autoApproveCommands || [])]
  };
  const currentAvatarData = () => {
    if (draft.avatarDataUrl === undefined) return src?.avatarData || null;
    return draft.avatarDataUrl;
  };
  const bodyHtml = `
    <div class="avatar-picker">
      <div class="ap-preview" id="apPreview"></div>
      <div class="ap-info">
        <div style="font-weight:650;font-size:12.5px">Profilkép</div>
        <div class="field-hint">Válassz emojit lentebb, vagy tölts fel saját képet – az app körbevágja és 256×256-ra méretezi.</div>
        <div class="ap-actions" id="apActions"></div>
        <input type="file" id="apFile" accept="image/*" class="hidden">
      </div>
    </div>
    <div class="field"><label for="agName">Név</label><input id="agName" class="input" type="text" maxlength="60" value="${esc(src?.name || '')}" placeholder="${draft.kind === 'bit' ? 'Pl. Segítő' : 'Pl. Kutató'}" autocomplete="off"></div>
    <div class="field"><label>Emoji</label><div class="emoji-grid" id="agEmojiGrid">${AGENT_EMOJIS.map((e) => `<button type="button" class="emoji-opt ${e === draft.emoji ? 'active' : ''}" data-emoji="${esc(e)}">${e}</button>`).join('')}</div><div class="field-hint">Az emoji akkor látszik, ha nincs feltöltött képed.</div></div>
    <div class="field-row">
      <div class="field"><label for="agTagline">Rövid jellemzés</label><input id="agTagline" class="input" type="text" maxlength="120" value="${esc(src?.tagline || '')}" placeholder="Pl. alapos kutató, forrásokkal" autocomplete="off"></div>
      <div class="field"><label for="agAccent">Szín</label><div class="swatches" style="padding-top:4px">${AGENT_ACCENTS.map((a) => `<button type="button" class="swatch sw-${a} ${a === draft.accent ? 'active' : ''}" data-accent="${a}" title="${a}"></button>`).join('')}</div></div>
    </div>
    <div class="field"><label for="agDesc">Leírás</label><textarea id="agDesc" class="input" rows="2" placeholder="Miben segít? Milyen feladatokra érdemes bízni?">${esc(src?.description || '')}</textarea></div>
    <div class="field"><label for="agPrompt">Viselkedés (rendszerprompt)</label><textarea id="agPrompt" class="input" rows="4" placeholder="Hogyan dolgozzon, milyen stílusban válaszoljon, mire figyeljen?">${esc(src?.systemPrompt || '')}</textarea><div class="field-hint">A memóriájában lévő megjegyzések ehhez a leíráshoz fűződnek hozzá.</div></div>
    <div class="modal-section">Típus</div>
    <div class="segmented" id="agKindSeg">
      <button type="button" data-kind="byte" class="${draft.kind === 'byte' ? 'active' : ''}">${I('cpu', 13)} TreeByte – munkatárs</button>
      <button type="button" data-kind="bit" class="${draft.kind === 'bit' ? 'active' : ''}">${I('sparkles', 13)} TreeBit – mindenes asszisztens</button>
    </div>
    <div class="field-hint" id="agKindHint"></div>
    <div class="modal-section">Képességek</div>
    <div class="cap-grid" id="agCaps"></div>
    <div class="modal-section">Hozzáférése a géphez</div>
    <div class="access-box">
      <div class="access-modes" id="agAccessModes">
        <label class="access-mode"><input type="radio" name="agAccess" value="workspace" ${draft.access.mode === 'workspace' ? 'checked' : ''}><div><strong>Csak a saját munkaterülete</strong><span>Fájlokat a TreeAI-Data munkaterületén olvas és ír. A munkaterületen kívüli fájlokhoz külön engedélyt kér.</span></div></label>
        <label class="access-mode"><input type="radio" name="agAccess" value="folders" ${draft.access.mode === 'folders' ? 'checked' : ''}><div><strong>Kiválasztott mappák</strong><span>Az alábbi mappákat olvashatja és keresheti. Írás, módosítás, törlés, parancs – mindig jóváhagyással.</span></div></label>
        <label class="access-mode"><input type="radio" name="agAccess" value="computer" ${draft.access.mode === 'computer' ? 'checked' : ''}><div><strong>Az egész gép</strong><span>Bármely fájlt megnézhet és kereshet a gépen. Minden beavatkozás (írás, módosítás, törlés, rendszerhéj, programindítás) előbb engedélyt kér tőled.</span></div></label>
      </div>
      <div id="agFolders"></div>
      <div class="field-hint" style="margin-top:7px">${I('shield', 12)} A beavatkozás soha nem automatikus: jóváhagyás-kártyán látod, pontosan mi történne, és elutasíthatod.</div>
    </div>
    <div id="agRemembered"></div>
    <div class="modal-section">Modell</div>
    <div class="field-row">
      <div class="field"><label for="agModel">Modell felülírása (opcionális)</label><input id="agModel" class="input" type="text" value="${esc(src?.model || '')}" placeholder="Alapértelmezett a Beállításokból" autocomplete="off"></div>
      <div class="field"><label for="agTemp">Hőmérséklet (opcionális)</label><input id="agTemp" class="input" type="number" min="0" max="2" step="0.1" value="${src?.temperature ?? ''}" placeholder="Alapértelmezett"></div>
    </div>`;
  const footHtml = `<div class="modal-foot">
      ${editing ? `<button class="btn btn-ghost danger" id="agDeleteBtn" style="margin-right:auto">${I('trash', 14)} Törlés</button>` : ''}
      <button class="btn btn-ghost" data-close-modal>Mégse</button>
      <button class="btn btn-primary" id="agSaveBtn">${I('check', 14)} ${editing ? 'Mentés' : 'Létrehozás'}</button>
    </div>`;
  openModal(`${modalHeader(editing ? `${src.name} szerkesztése` : (draft.kind === 'bit' ? 'Új TreeBit' : 'Új TreeByte'), editing ? 'Bármikor módosíthatod a személyiségét, képességeit és a géphez való hozzáférését.' : 'Személyre szabható ügynök: saját memória, saját böngésző, saját munkaterület.')}<div class="modal-body">${bodyHtml}</div>${footHtml}`, { wide: true });

  const renderPreview = () => {
    const box = $('#apPreview'); if (!box) return;
    box.innerHTML = agentAvatarPreviewHtml($('#agName')?.value?.trim() ? draft.emoji : draft.emoji, draft.accent, currentAvatarData());
  };
  const renderAvatarActions = () => {
    const box = $('#apActions'); if (!box) return;
    const has = !!currentAvatarData();
    box.innerHTML = `<button type="button" class="btn btn-soft btn-sm" id="apUpload">${I('upload', 13)} Kép feltöltése</button>${has ? `<button type="button" class="btn btn-ghost btn-sm" id="apRemove">${I('x', 13)} Kép eltávolítása</button>` : ''}`;
    $('#apUpload', box).addEventListener('click', () => $('#apFile').click());
    const rm = $('#apRemove', box); if (rm) rm.addEventListener('click', () => { draft.avatarDataUrl = null; renderAvatarActions(); renderPreview(); });
  };
  $('#apFile').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) return;
    openAvatarCrop(file, (dataUrl) => { draft.avatarDataUrl = dataUrl; renderAvatarActions(); renderPreview(); toast('Profilkép beállítva – a mentéskor véglegesül.'); });
  });
  $('#agEmojiGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-emoji]'); if (!b) return;
    draft.emoji = b.dataset.emoji;
    if (draft.avatarDataUrl !== null) draft.avatarDataUrl = null;
    $$('#agEmojiGrid .emoji-opt').forEach((x) => x.classList.toggle('active', x === b));
    renderAvatarActions(); renderPreview();
  });
  $('.swatches').addEventListener('click', (e) => {
    const b = e.target.closest('[data-accent]'); if (!b) return;
    draft.accent = b.dataset.accent;
    $$('.swatches .swatch').forEach((x) => x.classList.toggle('active', x === b));
    renderPreview();
  });
  const renderKind = () => {
    $$('#agKindSeg [data-kind]').forEach((b) => b.classList.toggle('active', b.dataset.kind === draft.kind));
    const hint = $('#agKindHint');
    if (hint) hint.textContent = draft.kind === 'bit'
      ? 'A TreeBit mindenes asszisztens: beszélget, kérdez, fogalmaz, ötletel, és a közös jegyzetfüzetbe is írhat. Fájlokhoz, böngészőhöz és parancsokhoz nem nyúl.'
      : 'A TreeByte munkatárs: fájlokon dolgozik, saját böngészőt vezet, jegyzetel, feladatot ad át más ügynököknek.';
    if (editing) { $$('#agKindSeg [data-kind]').forEach((b) => { b.disabled = true; b.style.opacity = b.classList.contains('active') ? '1' : '0.45'; b.title = 'A típus létrehozás után nem változik.'; }); }
  };
  const renderCaps = () => {
    const box = $('#agCaps'); if (!box) return;
    const isBit = draft.kind === 'bit';
    box.innerHTML = CAP_DEFS.map((c) => {
      const bitAllowed = c.key === 'memory' || c.key === 'web' || c.key === 'notes';
      const disabled = isBit && !bitAllowed;
      const checked = isBit ? bitAllowed : !!draft.capabilities[c.key];
      return `<label class="cap-item ${disabled ? 'disabled' : ''}"><input type="checkbox" data-cap="${c.key}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><div><strong>${c.label}</strong><span>${disabled ? 'TreeBit ügynöknél nem elérhető.' : c.desc}</span></div></label>`;
    }).join('');
    box.querySelectorAll('[data-cap]').forEach((cb) => cb.addEventListener('change', () => { draft.capabilities[cb.dataset.cap] = cb.checked; }));
  };
  const renderFolders = () => {
    const box = $('#agFolders'); if (!box) return;
    if (draft.access.mode !== 'folders') { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="folder-list">${draft.access.folders.map((f, i) => `<div class="folder-row">${I('folder', 13)}<span title="${esc(f)}">${esc(f)}</span><button type="button" class="icon-btn sm danger" data-folder-del="${i}" title="Mappa eltávolítása">${I('x', 13)}</button></div>`).join('')}</div>
      <button type="button" class="btn btn-soft btn-sm" id="agAddFolder" style="margin-top:6px">${I('folderPlus', 13)} Mappa hozzáadása</button>
      ${draft.access.folders.length ? '' : '<div class="field-hint">Még nincs kiválasztott mappa. Adj hozzá legalább egyet, különben az ügynök csak a saját munkaterületét látja.</div>'}`;
    const add = $('#agAddFolder', box); if (add) add.addEventListener('click', async () => {
      const res = await inv('dialog:pickFolder');
      if (!res.ok || !res.path) { if (!res.canceled && res.error) toast(res.error, 'error'); return; }
      if (!draft.access.folders.includes(res.path)) draft.access.folders.push(res.path);
      renderFolders();
    });
    box.querySelectorAll('[data-folder-del]').forEach((b) => b.addEventListener('click', () => { draft.access.folders.splice(Number(b.dataset.folderDel), 1); renderFolders(); }));
  };
  const renderRemembered = () => {
    const box = $('#agRemembered'); if (!box) return;
    if (!draft.autoApproveCommands.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="modal-section">Jóváhagyott parancsok</div><div class="folder-list">${draft.autoApproveCommands.map((c, i) => `<div class="folder-row">${I('terminal', 13)}<span title="${esc(typeof c === 'string' ? c : c.command || '')}">${esc(typeof c === 'string' ? c : c.command || '')}</span><button type="button" class="icon-btn sm danger" data-cmd-del="${i}" title="Visszavonás">${I('x', 13)}</button></div>`).join('')}</div><div class="field-hint">Ezeket a parancsokat az ügynök jóváhagyás nélkül futtathatja. Ha visszavonod, újra kérdezni fog.</div>`;
    box.querySelectorAll('[data-cmd-del]').forEach((b) => b.addEventListener('click', () => { draft.autoApproveCommands.splice(Number(b.dataset.cmdDel), 1); renderRemembered(); }));
  };
  $('#agKindSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]'); if (!b || editing || b.disabled) return;
    draft.kind = b.dataset.kind;
    draft.capabilities = { ...(draft.kind === 'bit' ? DEFAULT_CAPS_BIT : DEFAULT_CAPS_BYTE) };
    renderKind(); renderCaps(); renderPreview();
  });
  $('#agAccessModes').addEventListener('change', (e) => { if (e.target.name === 'agAccess') { draft.access.mode = e.target.value; renderFolders(); } });
  $('#agName').addEventListener('input', renderPreview);
  renderPreview(); renderAvatarActions(); renderKind(); renderCaps(); renderFolders(); renderRemembered();

  $('#agSaveBtn').addEventListener('click', async () => {
    const name = $('#agName').value.trim();
    if (!name) { $('#agName').focus(); toast('Adj nevet az ügynöknek.', 'error'); return; }
    const tempRaw = $('#agTemp').value.trim();
    const data = {
      kind: draft.kind, name, emoji: draft.emoji, accent: draft.accent,
      tagline: $('#agTagline').value.trim(), description: $('#agDesc').value.trim(), systemPrompt: $('#agPrompt').value.trim(),
      model: $('#agModel').value.trim(),
      temperature: tempRaw === '' ? null : Number(tempRaw),
      capabilities: draft.kind === 'bit' ? { ...DEFAULT_CAPS_BIT } : { ...draft.capabilities },
      access: { mode: draft.access.mode, folders: draft.access.mode === 'folders' ? draft.access.folders : [] },
      autoApproveCommands: draft.autoApproveCommands
    };
    if (editing) {
      if (draft.avatarDataUrl !== undefined) data.avatarDataUrl = draft.avatarDataUrl;
      const res = await inv('agents:update', { id: src.id, data });
      if (!res.ok) { toast(res.error || 'Nem sikerült menteni.', 'error'); return; }
      closeModal(true); toast(`${name} adatai mentve.`);
    } else {
      if (draft.avatarDataUrl) data.avatarDataUrl = draft.avatarDataUrl;
      const res = await inv('agents:create', data);
      if (!res.ok) { toast(res.error || 'Nem sikerült létrehozni.', 'error'); return; }
      closeModal(true);
      state.kindFilter = draft.kind;
      try { localStorage.setItem('treeai.kindFilter', draft.kind); } catch (_) { /* ignore */ }
      selectOwner('agent', res.agent.id);
      toast(`${name} csatlakozott – ${draft.kind === 'bit' ? 'TreeBit ügynökként' : 'TreeByte ügynökként'}.`);
    }
  });
  if (editing) {
    $('#agDeleteBtn').addEventListener('click', async () => {
      const ok = await confirmDialog({ title: `${src.name} törlése`, message: `Biztosan törlöd ${src.name} ügynököt? A beszélgetései és a munkaterülete a lemezen maradnak, de a listából eltűnik.`, confirmLabel: 'Ügynök törlése' });
      if (!ok) return;
      const res = await inv('agents:delete', src.id);
      if (!res.ok) { toast(res.error || 'Nem sikerült törölni.', 'error'); return; }
      closeModal(true); toast(`${src.name} törölve.`);
    });
  }
}

/* ------------------------------ CSAPAT ---------------------------------- */
function openGroupModal(group) {
  const editing = !!group;
  const src = editing ? (groupById(group.id) || group) : null;
  let name = src?.name || '';
  let description = src?.description || '';
  let memberIds = new Set(src?.memberIds || []);
  let leadId = src?.leadId || null;
  const html = `${modalHeader(editing ? 'Csapat szerkesztése' : 'Új csapat', 'A csapat tagjai egy beszélgetésben dolgoznak együtt. A vezető részfeladatokat adhat át a tagoknak, a feladattáblán és üzenetekben egyeztetnek.')}
    <div class="modal-body">
      <div class="field-row">
        <div class="field"><label for="grName">Csapat neve</label><input id="grName" class="input" type="text" maxlength="60" value="${esc(name)}" placeholder="Pl. Kutatócsoport" autocomplete="off"></div>
        <div class="field"><label for="grLead">Vezető (ő hangolja össze a munkát)</label><select id="grLead" class="input"></select></div>
      </div>
      <div class="field"><label for="grDesc">Leírás</label><textarea id="grDesc" class="input" rows="2" placeholder="Min dolgozik ez a csapat?">${esc(description)}</textarea></div>
      <div class="modal-section">Tagok</div>
      <div class="member-grid" id="grMembers"></div>
      <div class="field-hint">${I('info', 12)} A csapatbeszélgetésben a vezető ügynök a <em>delegate_task</em> eszközzel részfeladatot adhat egy tagjának; a válasz visszakerül a beszélgetésbe, és a feladattáblára is felkerül.</div>
    </div>
    <div class="modal-foot">
      ${editing ? `<button class="btn btn-ghost danger" id="grDeleteBtn" style="margin-right:auto">${I('trash', 14)} Törlés</button>` : ''}
      <button class="btn btn-ghost" data-close-modal>Mégse</button>
      <button class="btn btn-primary" id="grSaveBtn">${I('check', 14)} ${editing ? 'Mentés' : 'Csapat létrehozása'}</button>
    </div>`;
  openModal(html, { medium: true });
  const renderMembers = () => {
    const box = $('#grMembers'); if (!box) return;
    const agents = state.agents || [];
    if (!agents.length) { box.innerHTML = '<div class="collab-empty">Még nincs ügynök. Előbb hozz létre egy TreeByte vagy TreeBit ügynököt.</div>'; return; }
    box.innerHTML = agents.map((a) => `<label class="member-opt ${memberIds.has(a.id) ? 'active' : ''}"><input type="checkbox" data-member="${esc(a.id)}" ${memberIds.has(a.id) ? 'checked' : ''}><span class="avatar sm acc-${esc(a.accent || 'sage')}">${a.avatarData ? `<img src="${a.avatarData}" alt="">` : esc(a.emoji || '🤖')}</span><span class="mo-info"><strong>${esc(a.name)}</strong><span>${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'}${a.tagline ? ' · ' + esc(a.tagline) : ''}</span></span></label>`).join('');
    box.querySelectorAll('[data-member]').forEach((cb) => cb.addEventListener('change', () => {
      if (cb.checked) memberIds.add(cb.dataset.member); else memberIds.delete(cb.dataset.member);
      if (leadId && !memberIds.has(leadId)) leadId = null;
      if (!leadId) leadId = Array.from(memberIds)[0] || null;
      cb.closest('.member-opt').classList.toggle('active', cb.checked);
      renderLead();
    }));
  };
  const renderLead = () => {
    const sel = $('#grLead'); if (!sel) return;
    const members = Array.from(memberIds).map(agentById).filter(Boolean);
    if (!members.some((m) => m.id === leadId)) leadId = members[0]?.id || null;
    sel.innerHTML = members.length ? members.map((m) => `<option value="${esc(m.id)}" ${m.id === leadId ? 'selected' : ''}>${esc(m.emoji || '')} ${esc(m.name)}</option>`).join('') : '<option value="">— előbb válassz tagot —</option>';
  };
  $('#grLead').addEventListener('change', (e) => { leadId = e.target.value || null; });
  renderMembers(); renderLead();
  $('#grSaveBtn').addEventListener('click', async () => {
    name = $('#grName').value.trim(); description = $('#grDesc').value.trim();
    if (!name) { $('#grName').focus(); toast('Adj nevet a csapatnak.', 'error'); return; }
    if (!memberIds.size) { toast('Válassz legalább egy tagot a csapatba.', 'error'); return; }
    const data = { name, description, memberIds: Array.from(memberIds), leadId: memberIds.has(leadId) ? leadId : Array.from(memberIds)[0] };
    if (editing) {
      const res = await inv('groups:update', { id: src.id, data });
      if (!res.ok) { toast(res.error || 'Nem sikerült menteni a csapatot.', 'error'); return; }
      closeModal(true); toast('Csapat frissítve.');
    } else {
      const res = await inv('groups:create', data);
      if (!res.ok) { toast(res.error || 'Nem sikerült létrehozni a csapatot.', 'error'); return; }
      closeModal(true); selectOwner('group', res.group.id); toast(`„${name}” csapat létrehozva.`);
    }
  });
  if (editing) {
    $('#grDeleteBtn').addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Csapat törlése', message: `Törlöd a(z) „${src.name}” csapatot? A beszélgetései megmaradnak a lemezen.`, confirmLabel: 'Csapat törlése' });
      if (!ok) return;
      const res = await inv('groups:delete', src.id);
      if (!res.ok) { toast(res.error || 'Nem sikerült törölni.', 'error'); return; }
      closeModal(true); toast('Csapat törölve.');
    });
  }
}

/* ---------------------------- BEÁLLÍTÁSOK ------------------------------- */
const PROVIDER_PRESETS = [
  { id: 'demo', label: 'Demó mód', hint: 'kulcs nélkül, helyben', keyUrl: '', imageModels: ['demo'], provider: { preset: 'demo', type: 'demo', baseUrl: '', model: 'treeai-demo' } },
  { id: 'openai', label: 'OpenAI', hint: 'api.openai.com', keyUrl: 'https://platform.openai.com/api-keys', imageModels: ['gpt-image-1', 'dall-e-3'], provider: { preset: 'openai', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' } },
  { id: 'anthropic', label: 'Anthropic Claude', hint: 'natív Messages API', keyUrl: 'https://console.anthropic.com/settings/keys', imageModels: [], provider: { preset: 'anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' } },
  { id: 'gemini', label: 'Google Gemini', hint: 'natív Gemini API', keyUrl: 'https://aistudio.google.com/apikey', imageModels: ['gemini-2.5-flash-image', 'gemini-2.0-flash-preview-image-generation'], provider: { preset: 'gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' } },
  { id: 'deepseek', label: 'DeepSeek', hint: 'api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys', imageModels: [], provider: { preset: 'deepseek', type: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' } },
  { id: 'groq', label: 'Groq', hint: 'gyors nyílt modellek', keyUrl: 'https://console.groq.com/keys', imageModels: [], provider: { preset: 'groq', type: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' } },
  { id: 'openrouter', label: 'OpenRouter', hint: 'sok modell egy kulccsal', keyUrl: 'https://openrouter.ai/keys', imageModels: ['google/gemini-2.5-flash-image', 'openai/gpt-image-1', 'black-forest-labs/flux-1.1-pro', 'black-forest-labs/flux-schnell'], provider: { preset: 'openrouter', type: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1-mini' } },
  { id: 'mistral', label: 'Mistral', hint: 'api.mistral.ai', keyUrl: 'https://console.mistral.ai/api-keys', imageModels: [], provider: { preset: 'mistral', type: 'mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' } },
  { id: 'xai', label: 'xAI Grok', hint: 'api.x.ai', keyUrl: 'https://console.x.ai/', imageModels: ['grok-2-image'], provider: { preset: 'xai', type: 'xai', baseUrl: 'https://api.x.ai/v1', model: 'grok-4' } },
  { id: 'nvidia', label: 'NVIDIA NIM', hint: 'integrate.api.nvidia.com', keyUrl: 'https://build.nvidia.com/settings/api-keys', imageModels: ['black-forest-labs/flux.1-dev', 'black-forest-labs/flux.1-schnell', 'stabilityai/stable-diffusion-xl'], provider: { preset: 'nvidia', type: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'meta/llama-3.3-70b-instruct' } },
  { id: 'together', label: 'Together AI', hint: 'api.together.xyz', keyUrl: 'https://api.together.ai/settings/api-keys', imageModels: ['black-forest-labs/FLUX.1-schnell-Free', 'black-forest-labs/FLUX.1-dev', 'stabilityai/stable-diffusion-xl-base-1.0'], provider: { preset: 'together', type: 'together', baseUrl: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' } },
  { id: 'fireworks', label: 'Fireworks AI', hint: 'api.fireworks.ai', keyUrl: 'https://fireworks.ai/account/api-keys', imageModels: ['accounts/fireworks/models/flux-1-schnell', 'accounts/fireworks/models/flux-1-dev', 'accounts/fireworks/models/stable-diffusion-xl-1024-v1-0'], provider: { preset: 'fireworks', type: 'fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', model: 'accounts/fireworks/models/llama-v3p3-70b-instruct' } },
  { id: 'cerebras', label: 'Cerebras', hint: 'api.cerebras.ai', keyUrl: 'https://cloud.cerebras.ai/', imageModels: [], provider: { preset: 'cerebras', type: 'cerebras', baseUrl: 'https://api.cerebras.ai/v1', model: 'llama-3.3-70b' } },
  { id: 'perplexity', label: 'Perplexity', hint: 'sonar + webkeresés', keyUrl: 'https://www.perplexity.ai/settings/api', imageModels: [], provider: { preset: 'perplexity', type: 'perplexity', baseUrl: 'https://api.perplexity.ai', model: 'sonar' } },
  { id: 'ollama', label: 'Ollama', hint: 'helyi modellek', keyUrl: '', imageModels: [], provider: { preset: 'ollama', type: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1' } },
  { id: 'lmstudio', label: 'LM Studio', hint: 'helyi szerver', keyUrl: '', imageModels: [], provider: { preset: 'lmstudio', type: 'lmstudio', baseUrl: 'http://localhost:1234/v1', model: 'local-model' } },
  { id: 'custom', label: 'Egyéni', hint: 'OpenAI-kompatibilis', keyUrl: '', imageModels: [], provider: { preset: 'custom', type: 'custom', baseUrl: 'https://api.example.com/v1', model: '' } }
];
/* 0.3.6: a képmodell-választó összes lehetősége (szolgáltató|modell) a Beállításokban és a Festés panelen. */
function allImageModelOptions() {
  const out = [];
  for (const x of PROVIDER_PRESETS) for (const m of (x.imageModels || [])) out.push({ value: `${x.id}|${m}`, label: `${x.label} – ${m}`, preset: x.id, model: m });
  return out;
}
/* 0.3.6: a chatenkénti modellválasztó összes lehetősége (szolgáltató|modell). */
function allChatModelOptions() {
  const out = [];
  for (const x of PROVIDER_PRESETS) {
    const models = (x.id === 'demo' || x.id === 'custom') ? [] : (window.__providerPresets && window.__providerPresets[x.id] ? window.__providerPresets[x.id] : []);
    for (const m of models) out.push({ value: `${x.id}|${m}`, label: `${x.label} – ${m}`, preset: x.id, provider: x.label, model: m });
  }
  return out;
}
/* A kép szolgáltató és képmodell megjelenítése a Festés panelen és a Beállításokban. */
function imageModelLabel(presetId, model) {
  const x = PROVIDER_PRESETS.find((y) => y.id === presetId);
  return `${x ? x.label : presetId} – ${model}`;
}
const SETTINGS_TABS = [
  { id: 'model', label: 'Modell', icon: 'sparkles' },
  { id: 'account', label: 'Fiók', icon: 'users' },
  { id: 'bot', label: 'TreeAI Bot', icon: 'bot' },
  { id: 'appearance', label: 'Megjelenés', icon: 'sun' },
  { id: 'behavior', label: 'Viselkedés', icon: 'sliders' },
  { id: 'mcp', label: 'MCP', icon: 'plug' },
  { id: 'extension', label: 'Bővítmény', icon: 'puzzle' },
  { id: 'place', label: 'Hely', icon: 'pin' },
  { id: 'automation', label: 'Automatizálás', icon: 'clock' },
  { id: 'data', label: 'Adatok', icon: 'folder' },
  { id: 'secrets', label: 'Titkok', icon: 'key' },
  { id: 'about', label: 'Névjegy', icon: 'info' }
];
function parseKeyValues(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    const idx = t.indexOf('=');
    if (idx <= 0) continue;
    out[t.slice(0, idx).trim()] = t.slice(idx + 1).trim();
  }
  return out;
}
function formatKeyValues(obj) {
  return Object.entries(obj || {}).map(([k, v]) => `${k}=${v}`).join('\n');
}
function mcpStatusMeta(status) {
  if (status === 'connected') return { label: 'Csatlakozva', cls: 'ok' };
  if (status === 'connecting') return { label: 'Csatlakozás…', cls: 'warn' };
  if (status === 'error') return { label: 'Hiba', cls: 'err' };
  return { label: 'Lecsatlakozva', cls: 'muted' };
}
function openSettings(tab = 'model') {
  const initial = (state.settings.provider || {});
  const initialWeb = (state.settings.webSearch || {});
  const ss = {
    tab: SETTINGS_TABS.some((t) => t.id === tab) ? tab : 'model',
    provider: { type: initial.type || 'demo', baseUrl: initial.baseUrl || '', model: initial.model || '', temperature: initial.temperature ?? 0.7, vision: !!initial.vision,
      preset: initial.preset || '', imagePreset: initial.imagePreset || '', imageModel: initial.imageModel || '',
      topP: initial.topP ?? null, maxTokens: initial.maxTokens ?? null, priceIn: initial.priceIn ?? null, priceOut: initial.priceOut ?? null },
    web: { provider: initialWeb.provider || 'builtin', baseUrl: initialWeb.baseUrl || '' },
    webKeyInput: '', clearWebKey: false,
    apiKeyInput: '', models: [], testResult: null, testPending: false, fetching: false, mcpEditing: null
    , mcpCat: { query: '', category: '', readiness: '', items: [], total: 0, stats: null, categories: [], loaded: false, loading: false, error: '', limit: 48, envFor: null, envValues: {}, argValues: {} }
    // 0.3.6: Connectors (távoli MCP) nézet – állapotjelzések, bejelentkezés, API-kulcs
    , conn: { view: 'connectors', query: '', category: '', family: '', featured: false, auth: '', items: [], total: 0, stats: null, categories: [], families: [], builtinGoogle: { available: false }, loaded: false, loading: false, error: '', limit: 48, apiFor: null, busy: {}, authUrl: {}, notice: '' }
    , accMsg: null, accBusy: '', upd: null
    // 0.3.1: Viselkedés fül – terv mód, értesítés, havi költségkeret.
    , beh: {
      planMode: state.settings.planMode || 'auto',
      notifEnabled: !(state.settings.notifications && state.settings.notifications.enabled === false),
      notifSound: !(state.settings.notifications && state.settings.notifications.sound === false),
      limit: Number((state.settings.budget && state.settings.budget.monthlyLimitUsd) || 0) || 0,
      justDo: !!state.settings.justDo,
      memoryAuto: state.settings.memoryAuto !== false
    }
  };
  let offUpd = null;
  let offSrv = null;
  let offExt = null;
  openModal(`${modalHeader('Beállítások', 'A modell, a megjelenés és az adatok helyben maradnak a gépeden.')}
    <div class="modal-body"><div class="settings-layout"><div class="settings-nav" id="settingsNav"></div><div class="settings-panel" id="settingsPanel"></div></div></div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Bezárás</button><button class="btn btn-primary" id="settingsSaveBtn">${I('check', 14)} Beállítások mentése</button></div>`, { wide: true, onClose: () => { if (offUpd) offUpd(); if (offSrv) offSrv(); if (offExt) offExt(); window.__settingsMcpRefresh = null; window.__settingsBudgetRefresh = null; window.__notesSyncRefresh = null; window.__cloudSyncRefresh = null; window.__memorySyncRefresh = null; } });
  offUpd = window.treeai.on('update:status', (s) => {
    if (s && typeof s === 'object') ss.upd = { ...(ss.upd || {}), ...s };
    if (ss.tab === 'about' && $('#updBox')) renderUpdateBox($('#settingsPanel'));
  });
  // 0.4.0: az MCP-szerver és a bővítmény-végpont állapotváltozásakor a nyitott nézet frissül.
  offSrv = window.treeai.on('mcpsrv:changed', () => {
    if (ss.tab === 'mcp' && ss.conn.view === 'server' && $('#settingsPanel')) renderMcpTab($('#settingsPanel'));
  });
  offExt = window.treeai.on('ext:changed', () => {
    if (ss.tab === 'extension' && $('#settingsPanel')) renderExtensionTab($('#settingsPanel'));
  });

  const renderNav = () => {
    const nav = $('#settingsNav'); if (!nav) return;
    nav.innerHTML = SETTINGS_TABS.map((t) => `<button type="button" data-settings-tab="${t.id}" class="${ss.tab === t.id ? 'active' : ''}">${I(t.icon, 14)} ${t.label}</button>`).join('');
    nav.querySelectorAll('[data-settings-tab]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.settingsTab === ss.tab) return;
      collectModelForm(); collectBehaviorForm(); ss.testResult = null; ss.tab = b.dataset.settingsTab; renderNav(); renderSettingsPanel();
    }));
  };
  const collectBehaviorForm = () => {
    const pm = $('#setPlanMode'); if (pm) ss.beh.planMode = pm.value;
    const ne = $('#setNotifEnabled'); if (ne) ss.beh.notifEnabled = ne.checked;
    const ns = $('#setNotifSound'); if (ns) ss.beh.notifSound = ns.checked;
    const bl = $('#setBudgetLimit'); if (bl) { const v = Number(String(bl.value).replace(',', '.')); ss.beh.limit = Number.isFinite(v) && v > 0 ? Math.min(100000, v) : 0; }
    const jd = $('#setJustDo'); if (jd) ss.beh.justDo = jd.checked;
    const ma = $('#setMemoryAuto'); if (ma) ss.beh.memoryAuto = ma.checked;
  };
  const collectModelForm = () => {
    if (ss.tab !== 'model') return;
    const base = $('#setBaseUrl'); if (base) ss.provider.baseUrl = base.value.trim();
    const key = $('#setApiKey'); if (key) ss.apiKeyInput = key.value;
    const model = $('#setModel'); if (model) ss.provider.model = model.value.trim();
    const temp = $('#setTemp'); if (temp) ss.provider.temperature = temp.value === '' ? 0.7 : Number(temp.value);
    const vision = $('#setVision'); if (vision) ss.provider.vision = vision.checked;
    const optNum = (id) => { const el = $(id); if (!el) return undefined; const v = String(el.value).trim(); return v === '' ? null : Number(v); };
    const topP = optNum('#setTopP'); if (topP !== undefined) ss.provider.topP = topP;
    const maxT = optNum('#setMaxTokens'); if (maxT !== undefined) ss.provider.maxTokens = maxT;
    const pIn = optNum('#setPriceIn'); if (pIn !== undefined) ss.provider.priceIn = pIn;
    const pOut = optNum('#setPriceOut'); if (pOut !== undefined) ss.provider.priceOut = pOut;
    const im = $('#setImageModel'); if (im) {
      const v = String(im.value || '');
      if (!v) { ss.provider.imagePreset = ''; ss.provider.imageModel = ''; }
      else { const k = v.indexOf('|'); const pr = v.slice(0, k); const mo = v.slice(k + 1); ss.provider.imagePreset = pr === (ss.provider.preset || '') ? '' : pr; ss.provider.imageModel = mo; }
    }
    const wp = $('#setWebProvider'); if (wp) ss.web.provider = wp.value;
    const wb = $('#setWebBase'); if (wb) ss.web.baseUrl = wb.value.trim();
    const wk = $('#setWebKey'); if (wk) ss.webKeyInput = wk.value;
  };
  const applyPreset = (preset) => {
    collectModelForm();
    const before = ss.provider;
    ss.provider = { ...before, ...preset.provider };
    if (preset.provider.type !== 'demo' && !ss.provider.temperature && ss.provider.temperature !== 0) ss.provider.temperature = 0.7;
    // 0.3.6: szolgáltatóváltásnál a képmodell is a szolgáltatóhoz illeszkedjen (kivéve, ha külön kép szolgáltatót állított be)
    const own = (preset.imageModels || []);
    if (!before.imagePreset) {
      if (!ss.provider.imageModel || !own.includes(ss.provider.imageModel)) ss.provider.imageModel = own[0] || '';
    } else if (before.imagePreset === preset.id) { ss.provider.imagePreset = ''; }
    ss.testResult = null; ss.models = []; renderSettingsPanel();
  };
  const renderModelTab = (panel) => {
    const p = ss.provider; const isDemo = p.type === 'demo';
    const activePreset = p.preset || (PROVIDER_PRESETS.some((x) => x.id === p.type) ? p.type : 'custom');
    const savedMeta = state.settings.provider || {};
    const savedKeys = Array.isArray(savedMeta.providerKeys) ? savedMeta.providerKeys : [];
    const hasKey = savedKeys.includes(activePreset) || (savedMeta.preset === activePreset && !!savedMeta.hasApiKey);
    const presetMeta = PROVIDER_PRESETS.find((x) => x.id === activePreset) || PROVIDER_PRESETS[PROVIDER_PRESETS.length - 1];
    const imgOpts = allImageModelOptions();
    const imgCur = p.imageModel ? `${p.imagePreset || activePreset}|${p.imageModel}` : '';
    const imgHasCur = !imgCur || imgOpts.some((o) => o.value === imgCur);
    const imgSelect = `<div class="field"><label for="setImageModel">Képmodell (képgenerálás, Festés panel, chat képek)</label>
        <select id="setImageModel" class="input">
          <option value="" ${imgCur === '' ? 'selected' : ''}>Automatikus – a szolgáltató alapértelmezett képmodellje</option>
          ${imgOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === imgCur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          ${imgHasCur ? '' : `<option value="${esc(imgCur)}" selected>${esc(imgCur.replace('|', ' – '))}</option>`}
        </select>
        <div class="field-hint">A képgenerálás külön szolgáltatót és modellt is használhat, mint a chat: pl. OpenAI gpt-image-1 / dall-e-3, Gemini gemini-2.5-flash-image, NVIDIA NIM flux.1-dev, Together / Fireworks / OpenRouter FLUX, xAI grok-2-image. Ha más szolgáltató képmodelljét választod, ahhoz a szolgáltatóhoz is kell API kulcs (a Szolgáltató váltásával add meg egyszer).</div></div>`;
    panel.innerHTML = `
      <div class="modal-section">Szolgáltató</div>
      <div class="field-hint" style="margin-bottom:6px">Csak válaszd ki a szolgáltatót és írd be az API kulcsot – a végpont és a modelllista készen jön. A szolgáltatónként mentett kulcsok megmaradnak, így a chatenkénti modellváltásnál (más szolgáltató modellje) is működik.</div>
      <div class="preset-grid">${PROVIDER_PRESETS.map((x) => `<button type="button" class="preset ${activePreset === x.id ? 'active' : ''}" data-preset="${x.id}">${x.label}<span>${x.hint}</span></button>`).join('')}</div>
      <div class="field" style="margin-top:10px"><label for="setBaseUrl">API alap URL</label><input id="setBaseUrl" class="input" type="text" value="${esc(isDemo ? '' : (p.baseUrl || ''))}" placeholder="https://api.openai.com/v1" ${isDemo ? 'disabled' : ''} autocomplete="off"><div class="field-hint">${isDemo ? 'A demó mód nem hív külső szolgáltatást: néhány beépített minta-paranccsal mutatja meg a működést.' : 'OpenAI-kompatibilis végpont (OpenAI, OpenRouter, Ollama, LM Studio, vLLM…).'}</div></div>
      <div class="field"><label for="setApiKey">API kulcs</label><div class="input-group"><input id="setApiKey" class="input" type="password" value="${esc(ss.apiKeyInput)}" placeholder="${hasKey ? 'Kulcs mentve – hagyd üresen, vagy írj újat' : (isDemo ? 'Demó módhoz nem kell kulcs' : 'sk-…')}" ${isDemo ? 'disabled' : ''} autocomplete="off"><button type="button" class="btn btn-sm" id="setKeyToggle" title="Mutatás / elrejtés" ${isDemo ? 'disabled' : ''}>${I('eye', 14)}</button></div>
        <div class="field-hint">A kulcsot a gépeden, az operációs rendszer titkosított tárolójával (Electron safeStorage) védve őrizzük. A felület soha nem mutatja vissza.</div>
        <div class="row" style="margin-top:6px">${hasKey ? `<span class="key-status set">${I('check', 11)} Kulcs mentve ehhez: ${esc(presetMeta.label)}</span><button type="button" class="btn btn-ghost btn-xs" id="setClearKey">Kulcs törlése</button>` : `<span class="key-status">${I('key', 11)} Nincs mentett kulcs ehhez: ${esc(presetMeta.label)}</span>`}${presetMeta.keyUrl ? `<span class="muted" style="font-size:10.5px">Kulcs: ${esc(presetMeta.keyUrl)}</span>` : ''}</div>
      </div>
      <div class="field"><label for="setModel">Modell</label><div class="input-group"><input id="setModel" class="input" type="text" value="${esc(isDemo ? 'treeai-demo' : (p.model || ''))}" placeholder="${isDemo ? 'treeai-demo' : 'pl. gpt-4.1-mini'}" list="modelList" autocomplete="off" ${isDemo ? 'disabled' : ''}><datalist id="modelList">${(ss.models || []).map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist><button type="button" class="btn btn-sm" id="setFetchModels" title="Elérhető modellek lekérése" ${isDemo ? 'disabled' : ''}>${ss.fetching ? '…' : I('refresh', 14)}</button></div></div>
      ${imgSelect}
      <div class="field-row">
        <div class="field"><label for="setTemp">Hőmérséklet</label><input id="setTemp" class="input" type="number" min="0" max="2" step="0.1" value="${p.temperature ?? 0.7}"><div class="field-hint">0 = kiszámítható, 1 körül = kreatívabb.</div></div>
        <div class="field"><label>Képességek</label><label class="switch" style="padding-top:5px"><input type="checkbox" id="setVision" ${p.vision ? 'checked' : ''}><span class="track"></span>Képek megértése (vision)</label></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="setTopP">topP (maghőmérséklet)</label><input id="setTopP" class="input" type="number" min="0" max="1" step="0.05" value="${p.topP ?? ''}" placeholder="alapértelmezett" ${isDemo ? 'disabled' : ''}><div class="field-hint">0–1; üresen hagyva a szolgáltató alapértéke. Megadva a hőmérséklet helyett ezt küldjük (Anthropic-nál és Gemini-nál is).</div></div>
        <div class="field"><label for="setMaxTokens">Válasz maximális hossza (token)</label><input id="setMaxTokens" class="input" type="number" min="1" max="200000" step="1" value="${p.maxTokens ?? ''}" placeholder="alapértelmezett" ${isDemo ? 'disabled' : ''}><div class="field-hint">maxTokens / maxOutputTokens; üresen hagyva a szolgáltató alapértéke.</div></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="setPriceIn">Saját ár – bemenet (USD / 1M token)</label><input id="setPriceIn" class="input" type="number" min="0" max="1000" step="0.01" value="${p.priceIn ?? ''}" placeholder="listaár szerint" autocomplete="off"><div class="field-hint">Opcionális. A költségbecslés a beépített hozzávetőleges listaárat használja; ha itt megadsz árat, az felülírja.</div></div>
        <div class="field"><label for="setPriceOut">Saját ár – kimenet (USD / 1M token)</label><input id="setPriceOut" class="input" type="number" min="0" max="1000" step="0.01" value="${p.priceOut ?? ''}" placeholder="listaár szerint" autocomplete="off"></div>
      </div>
      <div class="row" style="margin-top:4px"><button type="button" class="btn btn-soft btn-sm" id="setTest">${ss.testPending ? 'Tesztelés…' : `${I('play', 13)} Kapcsolat tesztelése`}</button><span class="muted" style="font-size:10.5px">${isDemo ? 'A demó mód azonnal válaszol.' : 'Lekéri a modellek listáját a megadott kulccsal.'}</span></div>
      ${ss.testResult ? `<div class="test-result ${ss.testResult.ok ? 'ok' : 'err'}">${ss.testResult.ok ? I('check', 12) : I('alert', 12)} ${esc(ss.testResult.ok ? ss.testResult.message : (ss.testResult.error || 'A kapcsolat nem működött.'))}</div>` : ''}
      <div class="modal-section" style="margin-top:16px">Webes keresés</div>
      <div class="field-hint" style="margin-bottom:6px">Az ügynökök <code>web_search</code> és <code>web_fetch</code> eszköze. Kulcs nélkül a beépített keresés a DuckDuckGo összefoglalót és a Wikipédiát használja; teljes webes találatokhoz válassz szolgáltatót és adj meg API kulcsot.</div>
      <div class="field-row">
        <div class="field"><label for="setWebProvider">Kereső</label><select id="setWebProvider" class="input">
          <option value="builtin" ${ss.web.provider === 'builtin' ? 'selected' : ''}>Beépített (kulcs nélkül)</option>
          <option value="tavily" ${ss.web.provider === 'tavily' ? 'selected' : ''}>Tavily</option>
          <option value="brave" ${ss.web.provider === 'brave' ? 'selected' : ''}>Brave Search</option>
          <option value="serper" ${ss.web.provider === 'serper' ? 'selected' : ''}>Serper (Google)</option>
          <option value="searxng" ${ss.web.provider === 'searxng' ? 'selected' : ''}>SearXNG (saját)</option>
        </select></div>
        <div class="field"><label for="setWebBase">SearXNG címe</label><input id="setWebBase" class="input" type="text" value="${esc(ss.web.baseUrl)}" placeholder="https://searx.example.org" autocomplete="off"></div>
      </div>
      <div class="field"><label for="setWebKey">Kereső API kulcs</label><div class="input-group"><input id="setWebKey" class="input" type="password" value="${esc(ss.webKeyInput)}" placeholder="${initialWeb.hasSearchKey ? 'Kulcs mentve – hagyd üresen, vagy írj újat' : 'Tavily / Brave / Serper kulcs (opcionális)'}" autocomplete="off"><button type="button" class="btn btn-sm" id="setWebKeyToggle" title="Mutatás / elrejtés">${I('eye', 14)}</button></div>
        <div class="row" style="margin-top:6px">${initialWeb.hasSearchKey ? `<span class="key-status set">${I('check', 11)} Keresőkulcs mentve</span><button type="button" class="btn btn-ghost btn-xs" id="setClearWebKey">Kulcs törlése</button>` : `<span class="key-status">${I('key', 11)} Nincs keresőkulcs</span>`}</div>
      </div>`;
    panel.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { const pre = PROVIDER_PRESETS.find((x) => x.id === b.dataset.preset); if (pre) applyPreset(pre); }));
    const keyInput = $('#setApiKey', panel); const toggle = $('#setKeyToggle', panel);
    if (toggle) toggle.addEventListener('click', () => { if (!keyInput) return; keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; });
    const clear = $('#setClearKey', panel);
    if (clear) clear.addEventListener('click', async () => {
      collectModelForm();
      const res = await inv('settings:update', { clearApiKey: true });
      if (!res.ok) { toast(res.error || 'Nem sikerült törölni a kulcsot.', 'error'); return; }
      ss.apiKeyInput = ''; toast('A mentett API kulcs törölve.'); renderSettingsPanel();
    });
    const wToggle = $('#setWebKeyToggle', panel); const wKey = $('#setWebKey', panel);
    if (wToggle && wKey) wToggle.addEventListener('click', () => { wKey.type = wKey.type === 'password' ? 'text' : 'password'; });
    const wClear = $('#setClearWebKey', panel);
    if (wClear) wClear.addEventListener('click', () => { ss.clearWebKey = true; ss.webKeyInput = ''; toast('A keresőkulcs a mentés után törlődik.'); renderSettingsPanel(); });
    const fetchBtn = $('#setFetchModels', panel);
    if (fetchBtn) fetchBtn.addEventListener('click', async () => {
      collectModelForm(); ss.fetching = true; renderSettingsPanel();
      const res = await inv('models:list', { provider: ss.provider, apiKey: ss.apiKeyInput.trim() || undefined });
      ss.fetching = false;
      if (res.ok) { ss.models = res.models || []; toast(`${ss.models.length} modell betöltve.`); } else { ss.testResult = { ok: false, error: res.error || 'A modellek lekérése nem sikerült.' }; toast(res.error || 'A modellek lekérése nem sikerült.', 'error'); }
      renderSettingsPanel();
    });
    const testBtn = $('#setTest', panel);
    if (testBtn) testBtn.addEventListener('click', async () => {
      collectModelForm(); ss.testPending = true; ss.testResult = null; renderSettingsPanel();
      const res = await inv('settings:test', { provider: ss.provider, apiKey: ss.apiKeyInput.trim() || undefined });
      ss.testPending = false; ss.testResult = res.ok ? { ok: true, message: res.message } : { ok: false, error: res.error || res.message };
      if (res.models) ss.models = res.models;
      renderSettingsPanel();
    });
  };
  const renderAppearanceTab = (panel) => {
    const themes = [
      { id: 'light', label: 'Világos', icon: 'sun' },
      { id: 'dark', label: 'Sötét', icon: 'moon' },
      { id: 'system', label: 'Rendszer', icon: 'monitor' }
    ];
    const preview = (id) => {
      if (id === 'light') return { side: '#ece6da', main: '#f9f6ef', line: '#d9d2c3' };
      if (id === 'dark') return { side: '#1b1e18', main: '#242820', line: '#3a4034' };
      return { side: 'linear-gradient(90deg,#ece6da 50%,#1b1e18 50%)', main: 'linear-gradient(90deg,#f9f6ef 50%,#242820 50%)', line: 'linear-gradient(90deg,#d9d2c3 50%,#3a4034 50%)' };
    };
    const cur = state.settings.theme || 'light';
    panel.innerHTML = `
      <div class="modal-section">Téma</div>
      <div class="theme-cards">${themes.map((t) => { const c = preview(t.id); return `<button type="button" class="theme-card ${cur === t.id ? 'active' : ''}" data-theme-choice="${t.id}"><div class="tc-preview"><div class="tc-side" style="background:${c.side}"></div><div class="tc-main" style="background:${c.main}"><div class="tc-line" style="background:${c.line};width:70%"></div><div class="tc-line" style="background:${c.line};width:90%"></div><div class="tc-line" style="background:${c.line};width:55%"></div></div></div><div class="tc-label">${I(t.icon, 13)} ${t.label}</div></button>`; }).join('')}</div>
      <div class="field-hint" style="margin-top:6px">A téma azonnal vált, és a következő indításnál is megmarad.</div>
      <div class="modal-section">Oldalpanel</div>
      <label class="switch"><input type="checkbox" id="setAutoPanel" ${state.settings.autoOpenPanel !== false ? 'checked' : ''}><span class="track"></span>Automatikus megnyitás, ha fájl, jegyzet vagy oldal készül</label>
      <div class="field-hint" style="margin-top:8px">Az oldalpanel bármikor megnyitható a felső sáv gombjaival: Böngésző (Ctrl+B), Jegyzetek (Ctrl+J), Fájlok (Ctrl+Shift+F), Feladatok. Kattints a fülre, és csúszó animációval nyílik. A bal szélét húzva átméretezheted.</div>`;
    panel.querySelectorAll('[data-theme-choice]').forEach((b) => b.addEventListener('click', async () => {
      const res = await inv('settings:update', { patch: { theme: b.dataset.themeChoice } });
      if (!res.ok) { toast(res.error || 'Nem sikerült váltani a témát.', 'error'); return; }
      renderSettingsPanel();
    }));
    const auto = $('#setAutoPanel', panel);
    auto.addEventListener('change', async () => { await inv('settings:update', { patch: { autoOpenPanel: auto.checked } }); });
  };
  const renderDataTab = (panel) => {
    const prot = state.protection || {};
    panel.innerHTML = `
      <div class="modal-section">Adatmappa</div>
      <div class="modal-note" style="display:flex;gap:10px;align-items:flex-start"><span style="font-size:18px">${I('shield', 18)}</span><div><strong style="display:block;word-break:break-all;font-family:var(--font-mono);font-size:11.5px">${esc(state.dataDir || '—')}</strong><div style="margin-top:4px">Itt vannak a beszélgetések, ügynökök, jegyzetek, munkaterületek és a titkos tároló. Semmi nem megy a felhőbe.</div></div></div>
      <div class="row" style="margin:8px 0 2px;gap:6px"><span class="key-status ${prot.protected ? 'set' : ''}">${prot.protected ? `${I('check', 11)} Mappa védve (${esc(prot.method || '')})` : `${I('alert', 11)} Jogosultság nem korlátozva`}</span>${prot.protected ? '' : `<span class="muted" style="font-size:10.5px">${esc(prot.error || 'A védelmet a rendszer nem tudta beállítani.')}</span>`}</div>
      <div class="field-hint">Windows alatt az app az <em>icacls</em> paranccsal elveszi az örökölt jogokat, és csak a saját felhasználódat meg a SYSTEM fiókot engedi hozzá. Linuxon a mappa jogosultsága 700.</div>
      <div class="row" style="margin-top:10px"><button type="button" class="btn btn-soft btn-sm" id="setOpenDataDir">${I('folderOpen', 13)} Adatmappa megnyitása</button></div>
      <div class="modal-section">Biztonsági mentés</div>
      <div class="field-hint">A biztonsági mentés a teljes adatmappát (beszélgetések, ügynökök, jegyzetek, munkaterületek, titkos tároló) átmásolja a mappán belüli <code>backups</code> alkönyvtárba, időbélyeges mappába. A titkos tároló a gépedhez kötött kulccsal van titkosítva, ezért azt csak ugyanaz a Windows-fiók tudja majd visszaolvasni.</div>
      <div class="row" style="margin-top:10px"><button type="button" class="btn btn-soft btn-sm" id="setBackupBtn">${I('download', 13)} Teljes biztonsági mentés készítése</button></div>`;
    const open = $('#setOpenDataDir', panel);
    if (open) open.addEventListener('click', async () => { const r = await inv('app:openDataDir'); if (r && r.ok === false) toast(r.error || 'A mappa nem nyitható meg.', 'error'); });
    const bk = $('#setBackupBtn', panel);
    if (bk) bk.addEventListener('click', async () => {
      bk.disabled = true;
      const r = await inv('app:backup');
      bk.disabled = false;
      if (r && r.ok) toast('Biztonsági mentés elkészült: ' + r.path);
      else toast((r && r.error) || 'A biztonsági mentés nem sikerült.', 'error');
    });
    renderWebdavSection(panel);
    renderNotesSyncSection(panel);
    renderCloudSyncSection(panel);
    renderTextToolsSection(panel);
  };
  const OCR_LANGS = [
    { id: 'eng', label: 'angol' }, { id: 'hun', label: 'magyar' }, { id: 'deu', label: 'német' }, { id: 'fra', label: 'francia' },
    { id: 'spa', label: 'spanyol' }, { id: 'ita', label: 'olasz' }, { id: 'pol', label: 'lengyel' }, { id: 'ron', label: 'román' },
    { id: 'slk', label: 'szlovák' }, { id: 'ukr', label: 'ukrán' }, { id: 'rus', label: 'orosz' }
  ];
  const renderTextToolsSection = (panel) => {
    const oc = Object.assign({ languages: 'eng+hun', maxPages: 8 }, state.settings.ocr || {});
    const sp = Object.assign({ sttModel: 'whisper-1', ttsRate: 1, ttsLang: 'hu-HU' }, state.settings.speech || {});
    const active = String(oc.languages || '').split('+');
    const wrap = document.createElement('div');
    wrap.id = 'textToolsSection';
    wrap.style.marginTop = '22px';
    wrap.innerHTML = `
      <div class="modal-section">Helyi OCR (szkennelt PDF és kép)</div>
      <div class="field-hint">A szövegkiolvasás teljesen a gépeden történik (tesseract.js), API-kulcs nélkül. A nyelvi adatfájlok az első használatkor töltődnek le egyszer, utána internet nélkül is működik. A tudásbázisba felvett szkennelt PDF-et és képet is ezzel olvassa ki az app, és az ügynökök az <code>ocr_file</code> eszközzel kérhetik.</div>
      <div class="field"><label>OCR nyelvek</label><div class="ocr-langs" style="display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:4px">${OCR_LANGS.map((l) => `<label class="check" style="margin:0"><input type="checkbox" data-ocr-lang="${l.id}" ${active.includes(l.id) ? 'checked' : ''}><span>${l.label} (${l.id})</span></label>`).join('')}</div><div class="field-hint">Több nyelv egyszerre is bejelölhető (pl. magyar és angol együtt). Legalább egy maradjon bejelölve.</div></div>
      <div class="field-row">
        <div class="field"><label for="setOcrPages">Legfeljebb hány PDF-oldal</label><input id="setOcrPages" class="input" type="number" min="1" max="50" step="1" value="${Number(oc.maxPages) || 8}"><div class="field-hint">A hosszabb PDF-ekből az első ennyi oldalt olvassa ki (1–50).</div></div>
      </div>
      <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="setOcrSave">${I('check', 13)} OCR beállítások mentése</button>
        <button type="button" class="btn btn-soft btn-sm" id="setOcrPick">${I('image', 13)} Kép vagy PDF kiolvasása most…</button>
      </div>
      <div class="wd-status" id="ocrStatus"></div>
      <textarea id="ocrOut" class="input" rows="4" spellcheck="false" placeholder="Az itt kiolvasott szöveg ide kerül – innen kimásolható." style="margin-top:8px;display:none"></textarea>
      <div class="modal-section">Beszédleírás és felolvasás</div>
      <div class="field-hint">A mikrofon gombbal (a beviteli mezőnél és a Quick Chatben), a TreeAI Live hívásban és a hangfájlok átiratánál felvett hangot a beszédleírás írja át szöveggé. Sorrend: <strong>saját kulcs</strong> (ha megadsz) → <strong>beépített ingyenes kulcs</strong> (Cloudflare Whisper, tartaléka a Groq Whisper – ha ebben a buildben be vannak építve) → a Modell fül szolgáltatójának kulcsa. A szövegfelolvasás a gép saját hangjával, ingyen működik.</div>
      <div class="row" style="margin:6px 0 2px;align-items:center;gap:8px"><span class="key-status" id="speechRoute">Beszédleírás állapota…</span></div>
      <div class="field" style="margin-top:8px"><label for="setSpeechKey">Saját beszédleírás-kulcs (opcionális)</label><div class="input-group"><input id="setSpeechKey" class="input" type="password" value="" placeholder="sk-… (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató kulcsa)" autocomplete="off"><button type="button" class="btn btn-sm" id="setSpeechKeyToggle" title="Mutatás / elrejtés">${I('eye', 14)}</button></div>
        <div class="field-hint">A saját kulcs mindig felülírja a beépítettet. A kulcsot a gépeden, titkosítva őrizzük, és a felület soha nem mutatja vissza.</div>
      </div>
      <div class="field-row">
        <div class="field"><label for="setSpeechBase">Saját végpont (opcionális)</label><input id="setSpeechBase" class="input" type="text" spellcheck="false" value="${esc(sp.sttBaseUrl || '')}" placeholder="https://api.openai.com/v1" autocomplete="off"><div class="field-hint">Üresen hagyva: OpenAI. Groq: <code>https://api.groq.com/openai/v1</code>.</div></div>
        <div class="field"><label for="setSttModel">Beszédleírás modellje (saját kulcshoz)</label><input id="setSttModel" class="input" type="text" spellcheck="false" value="${esc(sp.sttModel || 'whisper-1')}" placeholder="whisper-1"><div class="field-hint">OpenAI: whisper-1; Groq: whisper-large-v3-turbo; más szolgáltatónál a saját modellneve.</div></div>
      </div>
      <div class="row" style="margin-top:4px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="setSpeechKeySave">${I('key', 13)} Saját kulcs mentése</button>
        <button type="button" class="btn btn-ghost btn-sm" id="setSpeechKeyClear">Saját kulcs törlése</button>
      </div>
      <div class="wd-status" id="speechKeyStatus"></div>
      <div class="field-row" style="margin-top:10px">
        <div class="field"><label for="setTtsLang">Felolvasás nyelve</label><select id="setTtsLang" class="input">
          ${[['hu-HU', 'magyar'], ['en-US', 'angol (US)'], ['en-GB', 'angol (UK)'], ['de-DE', 'német'], ['fr-FR', 'francia'], ['es-ES', 'spanyol'], ['it-IT', 'olasz'], ['sk-SK', 'szlovák'], ['ro-RO', 'román']].map(([v, l]) => `<option value="${v}" ${sp.ttsLang === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
        <div class="field"><label for="setTtsRate">Felolvasás sebessége: <span id="ttsRateVal">${Number(sp.ttsRate) || 1}×</span></label><input type="range" id="setTtsRate" min="0.5" max="2" step="0.1" value="${Number(sp.ttsRate) || 1}"></div>
      </div>
      <div class="row" style="margin-top:8px"><button type="button" class="btn btn-primary btn-sm" id="setSpeechSave">${I('check', 13)} Beszéd beállítások mentése</button></div>`;
    panel.appendChild(wrap);
    const ocrStatus = $('#ocrStatus', wrap);
    const ocrOut = $('#ocrOut', wrap);
    const setOcrStatus = (text, kind = '') => { ocrStatus.className = 'wd-status' + (kind ? ' ' + kind : ''); ocrStatus.innerHTML = text ? `${kind === 'ok' ? I('check', 13) : kind === 'err' ? I('alert', 13) : ''} <span>${esc(text)}</span>` : ''; };
    const readOcr = () => {
      const langs = [...wrap.querySelectorAll('[data-ocr-lang]')].filter((c) => c.checked).map((c) => c.dataset.ocrLang);
      return { languages: langs.join('+') || 'eng', maxPages: Number($('#setOcrPages', wrap).value) || 8 };
    };
    $('#setOcrSave', wrap).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const res = await inv('settings:update', { patch: { ocr: readOcr() } });
      btn.disabled = false;
      if (!res || !res.ok) { setOcrStatus((res && res.error) || 'Nem sikerült menteni.', 'err'); return; }
      if (res.settings) state.settings = res.settings;
      setOcrStatus(`OCR beállítások mentve (nyelvek: ${(state.settings.ocr || {}).languages || 'eng'}, legfeljebb ${(state.settings.ocr || {}).maxPages || 8} oldal).`, 'ok');
      toast('OCR beállítások mentve.');
    });
    $('#setOcrPick', wrap).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true; setOcrStatus('Válassz fájlt a megnyíló ablakban…');
      const res = await inv('ocr:file');
      btn.disabled = false;
      if (!res || res.canceled) { setOcrStatus(''); return; }
      if (!res.ok) { setOcrStatus(res.error || 'Az OCR nem sikerült.', 'err'); return; }
      ocrOut.style.display = 'block'; ocrOut.value = res.text || '';
      setOcrStatus(`${res.name}: ${res.pages} oldal, bizonyosság ${res.confidence}%, ${(res.ms / 1000).toFixed(1)} mp (nyelvek: ${res.lang}).`, 'ok');
    });
    const rate = $('#setTtsRate', wrap); const rateVal = $('#ttsRateVal', wrap);
    if (rate) rate.addEventListener('input', () => { if (rateVal) rateVal.textContent = `${Number(rate.value).toFixed(1).replace(/\.0$/, '')}×`; });
    $('#setSpeechSave', wrap).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const patch = { speech: { sttModel: ($('#setSttModel', wrap).value || '').trim() || 'whisper-1', ttsLang: $('#setTtsLang', wrap).value, ttsRate: Number(rate.value) || 1 } };
      const res = await inv('settings:update', { patch });
      btn.disabled = false;
      if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni.', 'error'); return; }
      if (res.settings) state.settings = res.settings;
      toast('Beszéd beállítások mentve.');
    });
    // --- Beszédleírás útvonala és saját kulcs (0.7.1) ---
    const spRoute = $('#speechRoute', wrap), spKey = $('#setSpeechKey', wrap), spBase = $('#setSpeechBase', wrap), spModel = $('#setSttModel', wrap);
    const spKeyStatus = $('#speechKeyStatus', wrap), spKeySave = $('#setSpeechKeySave', wrap), spKeyClear = $('#setSpeechKeyClear', wrap), spKeyEye = $('#setSpeechKeyToggle', wrap);
    const SPEECH_ROUTE_HINT = {
      own: 'Most a saját kulcsod dolgozik – ez mindig elsőbbséget élvez a beépített kulccsal szemben.',
      builtin: 'Most a beépített ingyenes kulcs dolgozik (Cloudflare Whisper, napi ingyenes kerettel; ha ez elfogy, a beépített Groq tartalék lép be). Saját kulcs megadásával azonnal a tiéd lép előre.',
      groq: 'Most a beépített ingyenes tartalék dolgozik (Groq Whisper, óránként 30 perc / naponta kb. 2 óra ingyenes keret), mert a Cloudflare éppen nem volt elérhető. Saját kulcs megadásával azonnal a tiéd lép előre.',
      provider: 'Most a Modell fülön beállított szolgáltató kulcsa dolgozik. Saját kulcs megadásával ez felülírható.',
      none: 'Nincs elérhető kulcs. Adj meg saját kulcsot (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató), vagy használd a rendszer beszédfelismerését.'
    };
    const paintSpeech = (st) => {
      if (!spRoute) return;
      if (!st) { spRoute.textContent = 'Beszédleírás: ismeretlen'; spRoute.className = 'key-status'; return; }
      spRoute.textContent = st.ready ? `Beszédleírás: ${st.routeLabel}` : 'Beszédleírás: Nincs kulcs';
      spRoute.className = 'key-status' + (st.ready ? ' set' : '');
      spRoute.title = SPEECH_ROUTE_HINT[st.route] || '';
      if (spKeyStatus) spKeyStatus.textContent = SPEECH_ROUTE_HINT[st.route] || '';
      if (spKey) spKey.placeholder = st.hasOwnKey ? 'Kulcs mentve – hagyd üresen, vagy írj be újat a cseréhez' : 'sk-… (OpenAI, Groq vagy más OpenAI-kompatibilis szolgáltató kulcsa)';
      if (spKeyClear) spKeyClear.disabled = !st.hasOwnKey;
    };
    (async () => { try { paintSpeech(await inv('speech:status')); } catch (_) { /* a státusz nem kötelező */ } })();
    if (spKeyEye && spKey) spKeyEye.addEventListener('click', () => { spKey.type = spKey.type === 'password' ? 'text' : 'password'; });
    if (spKeySave && spKey) spKeySave.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const key = (spKey.value || '').trim();
      if (!key) { toast('Írd be a saját beszédleírás-kulcsot.', 'error'); spKey.focus(); return; }
      btn.disabled = true;
      const res = await inv('speech:set-key', { key, baseUrl: (spBase.value || '').trim(), model: (spModel.value || '').trim() });
      btn.disabled = false;
      if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni a kulcsot.', 'error'); return; }
      spKey.value = ''; spKey.type = 'password';
      if (res.settings) state.settings = res.settings;
      paintSpeech(res);
      toast('A saját beszédleírás-kulcs mentve – mostantól ez lesz használatban.');
    });
    if (spKeyClear) spKeyClear.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      const res = await inv('speech:clear-key');
      if (!res || !res.ok) { btn.disabled = false; toast((res && res.error) || 'Nem sikerült törölni a kulcsot.', 'error'); return; }
      if (res.settings) state.settings = res.settings;
      paintSpeech(res);
      toast('A saját kulcs törölve.');
    });
  };
  /* --------------------- TreeAI Live hívás beállításai (0.7.0) --------------------- */
  const renderLiveSection = (panel) => {
    const LL = window.TreeLiveLogic || {};
    const def = { voice: '', lang: 'auto', autoHangupSec: 75, cameraDefault: false, speakerDefault: true };
    const lv = Object.assign({}, def, state.settings.live || {});
    const langs = Array.isArray(LL.LANGUAGES) && LL.LANGUAGES.length ? LL.LANGUAGES : [['auto', 'Automatikus (a beszéded nyelvén)'], ['hu-HU', 'magyar'], ['en-US', 'angol']];
    const voices = (window.TreeSpeech && typeof window.TreeSpeech.voices === 'function') ? (window.TreeSpeech.voices() || []) : [];
    const hang = [60, 75, 90, 120].includes(Number(lv.autoHangupSec)) ? Number(lv.autoHangupSec) : 75;
    const wrap = document.createElement('div');
    wrap.id = 'liveSection';
    wrap.className = 'beh-section live-settings';
    wrap.innerHTML = `
      <div class="beh-title">${I('phone', 15)} TreeAI Live hívás</div>
      <div class="field-hint">A chat fejlécében a „Hívás” gombbal indítható hanghívás: beszélsz hozzá, ő a te nyelveden válaszol, és felolvassa. A hívás ugyanabban a beszélgetésben folytatódik, „TreeAI Live” jelöléssel. A beszédleíráshoz a fenti beszédleírás-modell és API-kulcs kell; a felolvasáshoz nem kell kulcs, azt a gép saját beszédszintézise végzi.</div>
      <div class="field-row">
        <div class="field"><label for="setLiveLang">A hívás nyelve</label>
          <select id="setLiveLang" class="input">${langs.map(([v, l]) => `<option value="${esc(v)}" ${lv.lang === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <div class="field-hint">„Automatikus”: azt a nyelvet használja, amelyiken beszélsz (magyar, angol, német, francia, spanyol, …), és a válasz is azon a nyelven hangzik el.</div>
        </div>
        <div class="field"><label for="setLiveAutoHangup">Lerakás hosszú csend után</label>
          <select id="setLiveAutoHangup" class="input">${[60, 75, 90, 120].map((s) => `<option value="${s}" ${hang === s ? 'selected' : ''}>${s} másodperc</option>`).join('')}</select>
          <div class="field-hint">Ha ennyi ideig senki nem beszél, az AI lerakja a telefont. Ha elköszönsz („viszlát”, „köszönöm, ennyi”), már a búcsú után befejezi.</div>
        </div>
      </div>
      <div class="field"><label for="setLiveVoice">A felolvasás hangja</label>
        <select id="setLiveVoice" class="input"><option value="">Alapértelmezett – a nyelvhez legjobb hang</option>${voices.map((v) => { const nm = String((v && v.name) || ''); return nm ? `<option value="${esc(nm)}" ${lv.voice === nm ? 'selected' : ''}>${esc(nm)}${v.lang ? ` – ${esc(v.lang)}` : ''}${v.default ? ' (rendszer alapértelmezett)' : ''}</option>` : ''; }).join('')}</select>
        <div class="field-hint">A gépre telepített hangok listája (Windowson: Beállítások → Idő és nyelv → Beszéd → Hangok). Ha a kiválasztott hang nem illik a hívás nyelvéhez, a rendszer a nyelvhez illő hangot használja.${voices.length ? '' : ' Most nem érhető el hanglista – az alapértelmezett hang szólal meg.'}</div>
      </div>
      <label class="switch beh-switch"><input type="checkbox" id="setLiveCam" ${lv.cameraDefault ? 'checked' : ''}><span class="track"></span><span>Kamera bekapcsolva a hívás indításakor</span></label>
      <label class="switch beh-switch"><input type="checkbox" id="setLiveSpeaker" ${lv.speakerDefault !== false ? 'checked' : ''}><span class="track"></span><span>Kihangosítás: az AI válaszát felolvassa (a hívásban bármikor átkapcsolható)</span></label>
      <div class="field-hint">A kamera képéről a következő üzeneteddel egy pillanatkép megy el az AI-nak, így látja, amit mutatsz. A kamera kikapcsolása után a hanghívás folytatódik.</div>
      <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="setLiveSave">${I('check', 13)} TreeAI Live beállítások mentése</button>
        <span class="wd-status" id="liveStatus" style="display:inline-flex"></span>
      </div>`;
    panel.appendChild(wrap);
    const status = $('#liveStatus', wrap);
    $('#setLiveSave', wrap).addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      const patch = {
        live: {
          lang: $('#setLiveLang', wrap).value || 'auto',
          voice: String($('#setLiveVoice', wrap).value || ''),
          autoHangupSec: Number($('#setLiveAutoHangup', wrap).value) || 75,
          cameraDefault: !!$('#setLiveCam', wrap).checked,
          speakerDefault: !!$('#setLiveSpeaker', wrap).checked
        }
      };
      const res = await inv('settings:update', { patch });
      btn.disabled = false;
      if (!res || !res.ok) { if (status) { status.className = 'wd-status err'; status.innerHTML = `${I('alert', 13)} <span>${esc((res && res.error) || 'Nem sikerült menteni.')}</span>`; } return; }
      if (res.settings) state.settings = res.settings;
      const cur = Object.assign({}, def, state.settings.live || {});
      if (status) { status.className = 'wd-status ok'; status.innerHTML = `${I('check', 13)} <span>TreeAI Live beállítások mentve (nyelv: ${esc(cur.lang)}, csend utáni lerakás: ${esc(String(cur.autoHangupSec))} mp).</span>`; }
      toast('TreeAI Live beállítások mentve.');
    });
  };
  const renderWebdavSection = (panel) => {
    const wd = state.settings.webdav || {};
    const hasPass = !!wd.hasPassword;
    const wrap = document.createElement('div');
    wrap.id = 'webdavSection';
    wrap.innerHTML = `
      <div class="modal-section">WebDAV biztonsági mentés</div>
      <div class="field-hint">Teljes mentés a saját felhődbe vagy szerveredre (Nextcloud, ownCloud, Synology, HiDrive, Strato…). Egyetlen <code>treeai-mentes-…json</code> fájl készül, benne a beszélgetések, ügynök, jegyzetek, tudásbázis, beállítások. A jelszó a titkos tárolóba kerül, nem a beállításfájlba. Nextcloudnál az „app-jelszó” a helyes.</div>
      <div class="wd-form">
        <div class="field"><label for="wdUrl">Szerver címe (WebDAV gyökér)</label><input class="input" id="wdUrl" spellcheck="false" placeholder="https://felho.example.com/remote.php/dav/files/felhasznalonev" value="${esc(wd.baseUrl || '')}"></div>
        <div class="wd-row">
          <div class="field"><label for="wdUser">Felhasználónév</label><input class="input" id="wdUser" spellcheck="false" autocomplete="off" value="${esc(wd.username || '')}"></div>
          <div class="field"><label for="wdPass">Jelszó / app-jelszó</label><input class="input" id="wdPass" type="password" autocomplete="new-password" placeholder="${hasPass ? 'Mentve – hagyd üresen, ha nem változik' : 'Jelszó vagy app-jelszó'}"></div>
        </div>
        <div class="field"><label for="wdDir">Távoli mappa</label><input class="input" id="wdDir" spellcheck="false" placeholder="TreeAI" value="${esc(wd.dir || 'TreeAI')}"></div>
        <div class="row wd-actions">
          <button type="button" class="btn btn-primary btn-sm" id="wdSave">${I('check', 13)} Beállítások mentése</button>
          <button type="button" class="btn btn-soft btn-sm" id="wdTest">${I('plug', 13)} Kapcsolat tesztelése</button>
          <button type="button" class="btn btn-soft btn-sm" id="wdUpload">${I('upload', 13)} Mentés feltöltése most</button>
          <button type="button" class="btn btn-soft btn-sm" id="wdRefresh">${I('refresh', 13)} Mentések listázása</button>
          ${hasPass ? `<button type="button" class="btn btn-ghost btn-sm" id="wdClear">${I('trash', 13)} Jelszó törlése</button>` : ''}
        </div>
        <div class="wd-status" id="wdStatus"></div>
        <div class="wd-list" id="wdList"></div>
      </div>`;
    panel.appendChild(wrap);
    const status = $('#wdStatus', wrap);
    const listEl = $('#wdList', wrap);
    const setStatus = (text, kind = '') => { status.className = 'wd-status' + (kind ? ' ' + kind : ''); status.innerHTML = text ? `${kind === 'ok' ? I('check', 13) : kind === 'err' ? I('alert', 13) : ''} <span>${esc(text)}</span>` : ''; };
    const readForm = () => ({ baseUrl: $('#wdUrl', wrap).value.trim(), username: $('#wdUser', wrap).value.trim(), dir: $('#wdDir', wrap).value.trim() || 'TreeAI', password: $('#wdPass', wrap).value });
    const saveForm = async () => {
      const f = readForm();
      const r = await inv('webdav:save', f);
      if (r && r.ok) { state.settings.webdav = r.config; }
      return r;
    };
    const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } finally { btn.disabled = false; } };
    const renderEntries = (entries) => {
      if (!entries.length) { listEl.innerHTML = `<div class="wd-empty">Még nincs mentés a távoli mappában.</div>`; return; }
      listEl.innerHTML = entries.map((e) => `<div class="wd-item"><span class="file-ico text" style="width:28px;height:28px">${I('download', 14)}</span><div class="wd-info"><div class="wd-name">${esc(e.name)}</div><div class="wd-meta">${e.size != null ? esc(formatBytes(e.size)) + ' · ' : ''}${esc(e.modified || '')}</div></div><button type="button" class="btn btn-soft btn-xs" data-wd-restore="${esc(e.name)}">${I('refresh', 12)} Visszaállítás</button></div>`).join('');
      listEl.querySelectorAll('[data-wd-restore]').forEach((b) => b.addEventListener('click', () => restoreFrom(b.dataset.wdRestore)));
    };
    const loadList = async (silent = false) => {
      if (!silent) setStatus('Mentések lekérése…');
      const r = await inv('webdav:list');
      if (!r || !r.ok) { if (!silent) setStatus((r && r.error) || 'A lista nem kérhető le.', 'err'); return; }
      renderEntries(r.entries || []);
      if (!silent) setStatus((r.entries || []).length ? `${r.entries.length} mentés érhető el a szerveren.` : '', 'ok');
    };
    const restoreFrom = async (name) => {
      const ok = await confirmDialog({ title: 'Visszaállítás WebDAV-ból', message: `A(z) „${name}” mentés visszaállítja a beszélgetéseket, ügynököket, jegyzeteket és beállításokat a mostani állapot helyére. Biztosan folytatod?`, confirmLabel: 'Visszaállítás', danger: true });
      if (!ok) return;
      setStatus('Letöltés és visszaállítás…');
      const r = await inv('webdav:restore', { name });
      if (!r || !r.ok) { setStatus((r && r.error) || 'A visszaállítás nem sikerült.', 'err'); return; }
      setStatus(`${r.files} fájl visszaállítva (${formatBytes(r.bytes || 0)}).`, 'ok');
      openModal(`<div class="modal-head"><div class="modal-title">${I('check', 18)} Visszaállítás kész</div></div>
        <div class="modal-body"><div class="modal-note">${r.files} fájl került vissza a(z) <strong>${esc(name)}</strong> mentésből${r.createdAt ? ` (készült: ${esc(String(r.createdAt).replace('T', ' ').slice(0, 16))})` : ''}. Az app csak újraindítás után látja az új állapotot.</div>
        <div class="row" style="margin-top:12px;justify-content:flex-end"><button type="button" class="btn btn-soft" data-close-modal>Később</button><button type="button" class="btn btn-primary" id="wdRelaunch">${I('refresh', 14)} Újraindítás most</button></div></div>`);
      const rb = $('#wdRelaunch'); if (rb) rb.addEventListener('click', () => { rb.disabled = true; inv('app:relaunch'); });
    };
    $('#wdSave', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await saveForm();
      if (r && r.ok) { toast('WebDAV beállítások mentve.'); renderSettingsPanel(); }
      else setStatus((r && r.error) || 'A mentés nem sikerült.', 'err');
    }));
    $('#wdTest', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const f = readForm(); if (!f.baseUrl) { setStatus('Add meg a WebDAV szerver címét.', 'err'); return; }
      setStatus('Kapcsolat ellenőrzése…');
      const r = await inv('webdav:test', f);
      if (r && r.ok) setStatus(r.message || 'A kapcsolat működik.', 'ok'); else setStatus((r && r.error) || 'A kapcsolat nem működik.', 'err');
    }));
    $('#wdUpload', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const f = readForm(); if (!f.baseUrl) { setStatus('Add meg a WebDAV szerver címét.', 'err'); return; }
      const s = await saveForm(); if (!s || !s.ok) { setStatus((s && s.error) || 'A beállítások mentése nem sikerült.', 'err'); return; }
      setStatus('Mentés feltöltése a szerverre…');
      const r = await inv('webdav:upload');
      if (r && r.ok) { setStatus(`Feltöltve: ${r.path} (${formatBytes(r.bytes || 0)}, ${r.files} fájl${r.skipped ? `, ${r.skipped} kihagyva` : ''}).`, 'ok'); await loadList(true); }
      else setStatus((r && r.error) || 'A feltöltés nem sikerült.', 'err');
    }));
    $('#wdRefresh', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => { const s = await saveForm(); if (!s || !s.ok) { setStatus((s && s.error) || 'A beállítások mentése nem sikerült.', 'err'); return; } await loadList(); }));
    const clearBtn = $('#wdClear', wrap);
    if (clearBtn) clearBtn.addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await inv('webdav:save', { clearPassword: true });
      if (r && r.ok) { state.settings.webdav = r.config; toast('WebDAV jelszó törölve.'); renderSettingsPanel(); }
    }));
  };
  /* 0.3.3 – jegyzet-felhőszinkron a telefonnal. Az Android 1.0.2-vel közös,
   * AES-GCM-mel titkosított tartalom; a kódból PBKDF2 adja a kulcsot. A kód a titkos tárolóban marad,
   * ide csak az állapot jut el. */
  const renderNotesSyncSection = (panel) => {
    const sy = state.settings.sync || {};
    const hasCode = !!sy.hasCode;
    const fmtAt = (ms) => {
      if (!ms) return '';
      try { return new Date(Number(ms)).toLocaleString('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
      catch (_) { return String(ms); }
    };
    const statusText = (s) => {
      if (s.syncing) return { text: 'Szinkron folyamatban…', kind: '' };
      if (s.lastError) return { text: 'Hiba: ' + s.lastError, kind: 'err' };
      if (s.lastSyncAt) return { text: `Utolsó szinkron: ${fmtAt(s.lastSyncAt)} · felküldve ${Number(s.lastPushed) || 0}, letöltve ${Number(s.lastPulled) || 0}, törölve ${Number(s.lastRemoved) || 0}`, kind: 'ok' };
      if (!s.enabled) return { text: 'A felhőszinkron ki van kapcsolva.', kind: '' };
      if (!s.hasCode) return { text: 'Add meg a szinkronkódot (ugyanazt, mint a telefonon).', kind: '' };
      return { text: 'Még nem volt szinkron – kattints a „Szinkron most” gombra.', kind: '' };
    };
    const wrap = document.createElement('div');
    wrap.id = 'notesSyncSection';
    wrap.style.marginTop = '22px';
    wrap.innerHTML = `
      <div class="modal-section">Jegyzet-felhőszinkron (telefon + laptop)</div>
      <div class="field-hint">Android 1.0.2-vel kompatibilis: a jegyzet tartalma AES-GCM-mel titkosítva kerül a felhőbe, a kulcsot a szinkronkódból PBKDF2 adja. A nem tartalmi metadata (például azonosító, időpont és törlési jelző) látható lehet. Az Android 1.0.1 a titkosított jegyzeteket nem olvassa: migrálás előtt frissíts 1.0.2-re. A régi felhős jegyzetek átírásig plaintextként maradhatnak. A legutóbbi módosítás nyerhet, ha az eszközök órája helyesen jár; egyidejű módosításra nincs külön garancia.</div>
      <label class="check" style="margin:8px 0 2px"><input type="checkbox" id="nsEnabled" ${sy.enabled ? 'checked' : ''}><span>Felhőszinkron bekapcsolása</span></label>
      <div class="wd-form" style="margin-top:6px">
        <div class="field"><label for="nsCode">Szinkronkód</label><input class="input" id="nsCode" type="text" spellcheck="false" autocomplete="off" placeholder="${hasCode ? 'Mentve – felülíráshoz írd be az újat' : 'Írd be ugyanazt a kódot, mint a telefonon'}"></div>
        <div class="field-hint">Használj hosszú, véletlen kódot, és ne oszd meg mással: a kód ismerete védi a hozzáférést. A kód a titkos tárolóba kerül, nem a beállításfájlba. Ugyanezt a kódot csak Android 1.0.2-ben használd.</div>
        <div class="row wd-actions">
          <button type="button" class="btn btn-primary btn-sm" id="nsSave">${I('check', 13)} Beállítások mentése</button>
          <button type="button" class="btn btn-soft btn-sm" id="nsNow">${I('refresh', 13)} Szinkron most</button>
          ${hasCode ? `<button type="button" class="btn btn-ghost btn-sm" id="nsClear">${I('trash', 13)} Kód törlése</button>` : ''}
        </div>
        <div class="wd-status" id="nsStatus"></div>
      </div>`;
    panel.appendChild(wrap);
    const statusEl = $('#nsStatus', wrap);
    const paint = (s) => {
      const info = statusText(s || {});
      statusEl.className = 'wd-status' + (info.kind ? ' ' + info.kind : '');
      statusEl.innerHTML = info.text ? `${info.kind === 'ok' ? I('check', 13) : info.kind === 'err' ? I('alert', 13) : ''} <span>${esc(info.text)}</span>` : '';
    };
    paint(sy);
    window.__notesSyncRefresh = () => { if (document.body.contains(wrap)) paint(state.settings.sync || {}); };
    const applyStatus = (s) => { if (s) state.settings.sync = { ...(state.settings.sync || {}), ...s }; paint(state.settings.sync); };
    const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } finally { btn.disabled = false; } };
    const readForm = () => ({ enabled: $('#nsEnabled', wrap).checked, code: $('#nsCode', wrap).value.trim() });
    const save = async () => {
      const f = readForm();
      const payload = { enabled: f.enabled };
      if (f.code) payload.code = f.code;
      const r = await inv('notesSync:save', payload);
      if (r && r.ok) { applyStatus(r.status); }
      return r;
    };
    $('#nsSave', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await save();
      if (r && r.ok) { toast('Jegyzet-felhőszinkron beállítások mentve.'); renderSettingsPanel(); }
      else paint({ lastError: (r && r.error) || 'A mentés nem sikerült.' });
    }));
    $('#nsNow', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await save();
      if (!r || !r.ok) { paint({ lastError: (r && r.error) || 'A beállítások mentése nem sikerült.' }); return; }
      paint({ ...(state.settings.sync || {}), syncing: true, lastError: '' });
      const res = await inv('notesSync:now');
      if (res && res.status) applyStatus(res.status);
      if (res && res.ok) {
        if (res.pushed || res.pulled || res.removed) toast(`Jegyzet-szinkron kész: felküldve ${res.pushed || 0}, letöltve ${res.pulled || 0}, törölve ${res.removed || 0}.`);
        else toast('A jegyzetek már szinkronban vannak.');
      } else if (res && res.status) applyStatus(res.status);
      else paint({ lastError: (res && res.error) || 'A szinkron nem sikerült.' });
    }));
    const clearBtn = $('#nsClear', wrap);
    if (clearBtn) clearBtn.addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await inv('notesSync:save', { clearCode: true });
      if (r && r.ok) { applyStatus(r.status); toast('Szinkronkód törölve.'); renderSettingsPanel(); }
    }));
  };
  /* 0.3.8 – chat- és beállítás-szinkron (ugyanaz a szinkronkód, mint a jegyzeteknél).
   * A beszélgetések, az API-kulcsok és az MCP-kapcsolatok titkosítva (AES-256-GCM, kulcs a
   * szinkronkódból) utaznak a telefon és a laptop között. */
  const renderCloudSyncSection = (panel) => {
    const sy = state.settings.sync || {};
    const chat = sy.chat || {};
    const sets = sy.settingsSync || {};
    const hasCode = !!sy.hasCode;
    /* 0.5.0: a több adat (ügynökök, ütemezés, tudásbázis…) típusonkénti kapcsolói. */
    const more = sy.moreData || {};
    let moreHtml = ''; let lastGroup = '';
    for (const it of (Array.isArray(more.items) ? more.items : [])) {
      if (it.group && it.group !== lastGroup) { lastGroup = it.group; moreHtml += `<div class="field-hint" style="margin:8px 0 2px;font-weight:600">${esc(it.group)}</div>`; }
      moreHtml += `<label class="check" style="margin:3px 0 2px"><input type="checkbox" data-more-item="${esc(it.id)}" ${it.enabled !== false ? 'checked' : ''}><span>${esc(it.title || it.id)}</span></label>`;
    }
    if (!moreHtml) moreHtml = `<div class="field-hint">A típusok listája az első szinkron-állapot lekérésekor töltődik be.</div>`;
    const fmtAt = (ms) => { if (!ms) return ''; try { return new Date(Number(ms)).toLocaleString('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return String(ms); } };
    const line = (s, label) => {
      if (s.syncing) return { text: `${label}: szinkron folyamatban…`, kind: '' };
      if (s.lastError) return { text: `${label}: hiba – ${s.lastError}`, kind: 'err' };
      if (s.lastSyncAt) return { text: `${label}: utolsó szinkron ${fmtAt(s.lastSyncAt)}` + (s.lastPushed !== undefined ? ` · felküldve ${Number(s.lastPushed) || 0}, letöltve ${Number(s.lastPulled) || 0}, törölve ${Number(s.lastRemoved) || 0}` : ''), kind: 'ok' };
      if (!s.enabled) return { text: `${label}: kikapcsolva.`, kind: '' };
      if (!s.hasCode) return { text: `${label}: add meg a szinkronkódot a fenti mezőben.`, kind: '' };
      return { text: `${label}: még nem volt szinkron.`, kind: '' };
    };
    const wrap = document.createElement('div');
    wrap.id = 'cloudSyncSection';
    wrap.style.marginTop = '22px';
    wrap.innerHTML = `
      <div class="modal-section">Chat- és beállítás-szinkron (telefon + laptop)</div>
      <div class="field-hint">Ugyanazzal a szinkronkóddal, mint a jegyzetek: a beszélgetések (üzenetek, címek, a chatenként választott modell, csatolmányok neve) és a beállítások (API-kulcsok, szolgáltatói beállítások, MCP-kapcsolatok és a hozzájuk tartozó tokenek) titkosítva utaznak a laptop és a telefon között. A szerver csak a titkosított csomagot látja; a Firebase/Google bejelentkezési token nem megy át. A csoportos beszélgetések saját csatornán mennek. A csatolmányok bináris tartalma nem szinkronizálódik, csak a neve és a mérete.</div>
      <label class="check" style="margin:8px 0 2px"><input type="checkbox" id="csChats" ${chat.enabled ? 'checked' : ''}><span>Beszélgetések szinkronja</span></label>
      <label class="check" style="margin:4px 0 2px"><input type="checkbox" id="csSettings" ${sets.enabled ? 'checked' : ''}><span>Beállítások, API-kulcsok és MCP-kapcsolatok szinkronja</span></label>
      <label class="check" style="margin:4px 0 2px"><input type="checkbox" id="csMemory" ${(sy.memory || {}).enabled ? 'checked' : ''}><span>Hosszú távú memória szinkronja (közös és ügynök-memória)</span></label>
      <label class="check" style="margin:4px 0 2px"><input type="checkbox" id="csBrowser" ${(sy.browserSync || {}).enabled ? 'checked' : ''}><span>Beépített böngésző adatainak szinkronja (előzmények, könyvjelzők, jelszavak, böngésző-beállítások)</span></label>
      <div class="row wd-actions" style="margin-top:8px">
        <button type="button" class="btn btn-primary btn-sm" id="csSave">${I('check', 13)} Szinkron beállítások mentése</button>
        <button type="button" class="btn btn-soft btn-sm" id="csNow">${I('refresh', 13)} Szinkron most</button>
      </div>
      <div class="wd-status" id="csChatStatus"></div>
      <div class="wd-status" id="csSetStatus"></div>
      <div class="wd-status" id="csMemStatus"></div>
      <div class="wd-status" id="csBrStatus"></div>
      <div class="modal-section" style="margin-top:18px">Több adat szinkronja</div>
      <div class="field-hint">Ügynökök, csapatfeladatok, ütemezett feladatok, mappafigyelők, makrók, tudásbázis, háttérfeladatok, promptok, csatornák, az MCP OAuth-állapot (a tokenek), a projektek és a WebPages / Játékok / TreeD / TreeApps listája, a megnyitott fájlok neve, a szerkesztő-dokumentumok, a visszavonás-napló, a statisztika, valamint a bevásárlási profil (szállítási cím és bankkártya) és a Quick Chat / panelek beállításai – mind titkosítva, ugyanazzal a szinkronkóddal; a szerver csak a titkosított csomagot látja. Minden típus külön kapcsolható; ami ki van kapcsolva, az nem utazik. Nem szinkronizálódik: a munkamappák fájljai (WebPages / Játékok / TreeD / TreeApps forrásai), a gépi fájlútvonalak és a csatolmányok bináris tartalma. A megnyitott fájlok, a szerkesztő-dokumentumok, a visszavonás-napló, a projektek és a statisztika eszközönként külön jelenik meg – a másik eszköz adatai nem írják felül a helyieket, hanem a „Más eszközről” részben látszanak.</div>
      <label class="check" style="margin:8px 0 2px"><input type="checkbox" id="csMore" ${more.enabled ? 'checked' : ''}><span>Adatok szinkronja (az alább bejelölt típusok)</span></label>
      <div id="csMoreItems">${moreHtml}</div>
      <div class="row wd-actions" style="margin-top:8px">
        <button type="button" class="btn btn-soft btn-sm" id="csMoreAll">${I('check', 13)} Mindent szinkronizál</button>
      </div>
      <div class="wd-status" id="csMoreStatus"></div>`;
    panel.appendChild(wrap);
    const chatEl = $('#csChatStatus', wrap);
    const setEl = $('#csSetStatus', wrap);
    const memEl = $('#csMemStatus', wrap);
    const brEl = $('#csBrStatus', wrap);
    const moreEl = $('#csMoreStatus', wrap);
    const paint = (s = {}) => {
      const a = line(s.chat || {}, 'Beszélgetések');
      const b = line(s.settingsSync || {}, 'Beállítások és MCP');
      const m = line({ ...(s.memory || {}), hasCode: s.hasCode !== undefined ? s.hasCode : (s.memory || {}).hasCode }, 'Memória');
      const html = (i) => i.text ? `${i.kind === 'ok' ? I('check', 13) : i.kind === 'err' ? I('alert', 13) : ''} <span>${esc(i.text)}</span>` : '';
      chatEl.innerHTML = html(a);
      setEl.innerHTML = html(b);
      if (memEl) memEl.innerHTML = html(m);
      const br = line({ ...(s.browserSync || {}), hasCode: s.hasCode !== undefined ? s.hasCode : (s.browserSync || {}).hasCode }, 'Böngésző adatai');
      if (brEl) brEl.innerHTML = html(br);
      const moreSt = { ...(s.moreData || {}), hasCode: s.hasCode !== undefined ? s.hasCode : (s.moreData || {}).hasCode };
      if (moreEl) moreEl.innerHTML = html(line(moreSt, 'Több adat')) + (Number(moreSt.lastSkipped) > 0 ? ` <span>· kihagyva ${Number(moreSt.lastSkipped)} (túl nagy rekord)</span>` : '');
    };
    paint(sy);
    /* 0.5.1: a másik eszközről szinkronizált adatok (nem írják felül a helyieket). */
    const foreignEl = document.createElement('div');
    foreignEl.id = 'csForeign';
    foreignEl.style.marginTop = '12px';
    wrap.appendChild(foreignEl);
    const devLabel = (d) => (d === 'android' ? 'Android telefon' : (d === 'desktop' ? 'Laptop' : (d || 'Más eszköz')));
    const fmtSize = (n) => { const b = Number(n) || 0; return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : (b >= 1024 ? `${Math.round(b / 1024)} kB` : `${b} B`); };
    const loadForeign = async () => {
      try {
        const r = await inv('moredata:foreign');
        if (!document.body.contains(foreignEl)) return;
        if (!r || !r.ok) { foreignEl.innerHTML = ''; return; }
        const items = r.items || {};
        const rows = [];
        const add = (title, list, lineOf, max = 6) => {
          if (!Array.isArray(list) || !list.length) return;
          const lines = list.slice(0, max).map((x) => `<div class="field-hint" style="margin:1px 0 1px 14px">${esc(lineOf(x))}</div>`).join('');
          rows.push(`<div class="field-hint" style="margin:6px 0 2px;font-weight:600">${esc(title)} (${list.length})</div>${lines}${list.length > max ? `<div class="field-hint" style="margin:1px 0 1px 14px">… és még ${list.length - max}</div>` : ''}`);
        };
        add('Projektek a másik eszközön', items.projects, (x) => `${(x.data || {}).name || x.id} · ${devLabel((x.data || {}).device)}`);
        add('Megnyitott fájlok a másik eszközön', items.openfiles, (x) => `${(x.data || {}).name || x.id} · ${fmtSize((x.data || {}).size)} · ${devLabel((x.data || {}).device)}`);
        add('Szerkesztő-dokumentumok a másik eszközön', items.editordocs, (x) => `${(x.data || {}).name || x.id} · ${devLabel((x.data || {}).device)}`);
        add('Visszavonás-napló a másik eszközön', items.undolog, (x) => `${(x.data || {}).name || (x.data || {}).label || x.id}${(x.data || {}).reverted ? ' (visszavonva)' : ''} · ${devLabel((x.data || {}).device)}`);
        add('Statisztika a másik eszközről', items.stats, (x) => { const d = x.data || {}; return `${devLabel(d.device)}: ${Number((d.messages || {}).total) || 0} üzenet, ~${Number((d.tokens || {}).total) || 0} token, ${Number(d.toolCalls) || 0} eszközhívás`; });
        foreignEl.innerHTML = rows.length ? `<div class="modal-section" style="margin-top:14px">Más eszközről</div>${rows.join('')}` : '';
      } catch (_) { /* ignore */ }
    };
    loadForeign();
    window.__cloudSyncRefresh = () => { if (document.body.contains(wrap)) { paint(state.settings.sync || {}); loadForeign(); } };
    const applyStatus = (s) => { if (s) state.settings.sync = { ...(state.settings.sync || {}), ...s }; paint(state.settings.sync); };
    const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } finally { btn.disabled = false; } };
    const saveAll = async () => {
      const codeEl = document.getElementById('nsCode');
      const code = codeEl ? codeEl.value.trim() : '';
      if (code) await inv('notesSync:save', { code });
      const r1 = await inv('chatSync:save', { enabled: $('#csChats', wrap).checked });
      const r2 = await inv('settingsSync:save', { enabled: $('#csSettings', wrap).checked });
      const memChk = $('#csMemory', wrap);
      const r3 = memChk ? await inv('memorySync:configure', { enabled: memChk.checked }) : { ok: true };
      const brChk = $('#csBrowser', wrap);
      const r4 = brChk ? await inv('browsersync:save', { enabled: brChk.checked }) : { ok: true };
      const moreChk = $('#csMore', wrap);
      const moreSel = {};
      wrap.querySelectorAll('[data-more-item]').forEach((el) => { moreSel[el.dataset.moreItem] = !!el.checked; });
      const r5 = moreChk ? await inv('moredatasync:save', { enabled: moreChk.checked, items: moreSel, sync: false }) : { ok: true };
      const st = state.settings.sync || {};
      state.settings.sync = { ...st, ...(r1 && r1.status ? { chat: r1.status } : {}), ...(r2 && r2.status ? { settingsSync: r2.status } : {}), ...(r3 && r3.status ? { memory: r3.status } : {}), ...(r4 && r4.status ? { browserSync: r4.status } : {}), ...(r5 && r5.status ? { moreData: r5.status } : {}), hasCode: code ? true : st.hasCode };
      paint(state.settings.sync);
      return (r1 && r1.ok) && (r2 && r2.ok) && (!r3 || r3.ok) && (!r4 || r4.ok) && (!r5 || r5.ok);
    };
    $('#csSave', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const ok = await saveAll();
      if (ok) { toast('Chat- és beállítás-szinkron beállítások mentve.'); renderSettingsPanel(); }
      else paint(state.settings.sync || {});
    }));
    $('#csNow', wrap).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const ok = await saveAll();
      if (!ok) return;
      paint({ ...(state.settings.sync || {}), chat: { ...((state.settings.sync || {}).chat || {}), syncing: true }, settingsSync: { ...((state.settings.sync || {}).settingsSync || {}), syncing: true } });
      const res = await inv('chatSync:now');
      if (res && res.status) state.settings.sync = { ...(state.settings.sync || {}), chat: res.status };
      const res2 = await inv('settingsSync:now');
      if (res2 && res2.status) state.settings.sync = { ...(state.settings.sync || {}), settingsSync: res2.status };
      const res3 = await inv('memorySync:sync');
      if (res3 && res3.status) state.settings.sync = { ...(state.settings.sync || {}), memory: res3.status };
      const res4 = await inv('browsersync:now');
      if (res4 && res4.status) state.settings.sync = { ...(state.settings.sync || {}), browserSync: res4.status };
      const res5 = await inv('moredatasync:now');
      if (res5 && res5.status) state.settings.sync = { ...(state.settings.sync || {}), moreData: res5.status };
      paint(state.settings.sync || {});
      if (res && res.ok && res2 && res2.ok) toast(`Szinkron kész: beszélgetés felküldve ${res.pushed || 0}, letöltve ${res.pulled || 0}, törölve ${res.removed || 0}.`);
    }));
    /* 0.5.0: minden adattípus bekapcsolása egy kattintással. */
    const allBtn = $('#csMoreAll', wrap);
    if (allBtn) allBtn.addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
      const r = await inv('moredatasync:save', { enabled: true, all: true, sync: false });
      if (r && r.status) {
        state.settings.sync = { ...(state.settings.sync || {}), moreData: r.status };
        const chk = $('#csMore', wrap); if (chk) chk.checked = true;
        wrap.querySelectorAll('[data-more-item]').forEach((el) => { el.checked = true; });
        paint(state.settings.sync);
        toast('Minden adattípus szinkronizálása bekapcsolva.');
      }
    }));
  };
  const renderSecretsTab = (panel) => {
    const vinfo = state.vaultInfo || {};
    const secrets = vinfo.secrets || [];
    const hasKey = !!state.settings.provider?.hasApiKey;
    panel.innerHTML = `
      <div class="modal-section">Titkos tároló</div>
      <div class="modal-note">${vinfo.encryptionAvailable !== false ? `${I('lock', 13)} A tároló az operációs rendszer titkosításával (safeStorage) védett.` : `${I('alert', 13)} <strong>Figyelem:</strong> ezen a gépen a rendszer titkosítása nem elérhető, a tároló csak alapvédelemmel van ellátva.`}</div>
      <div class="modal-section">Modellek API kulcsa</div>
      <div class="secret-row"><span class="file-ico text" style="width:28px;height:28px">${I('key', 14)}</span><div class="sr-info"><div class="sr-label">Szolgáltatói API kulcs</div><div class="sr-meta">${hasKey ? 'Mentve, titkosítva – a Modell fülön cserélheted.' : 'Nincs beállítva.'}</div></div><span class="key-status ${hasKey ? 'set' : ''}">${hasKey ? 'Beállítva' : 'Nincs'}</span></div>
      <div class="modal-section">Ügynökök által kért titkok</div>
      ${secrets.length ? secrets.map((s) => {
        const ag = s.agentId ? agentById(s.agentId) : null;
        const fields = (s.fieldsMeta || []).map((f) => f.label || f.name || f.type || 'mező').join(', ');
        return `<div class="secret-row"><span class="file-ico text" style="width:28px;height:28px">${I('lock', 14)}</span><div class="sr-info"><div class="sr-label">${esc(s.label || 'Titok')}</div><div class="sr-meta">${ag ? esc(ag.name) + ' · ' : ''}${esc(s.kind || 'adat')}${fields ? ' · ' + esc(fields) : ''}</div></div><button type="button" class="btn btn-ghost btn-xs" data-secret-del="${esc(s.id)}">${I('trash', 12)} Törlés</button></div>`;
      }).join('') : `<div class="memory-empty">${I('lock', 22)}<br>Még nincs mentett titok. Ha egy ügynök jelszót vagy kártyaadatot kér, egy külön, elszigetelt ablakban adhatod meg – az AI csak azt látja, hogy „elküldve”, a titkot soha.</div>`}
      <div class="field-hint" style="margin-top:8px">A titkokat csak az az ügynök kapja meg, amelyik kérte, és csak addig, amíg a kérés fut. Itt bármikor törölheted őket.</div>`;
    panel.querySelectorAll('[data-secret-del]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Titok törlése', message: 'Törlöd ezt a mentett titkot? Ha az ügynök újra kéri, ismét meg kell adnod.', confirmLabel: 'Törlés' });
      if (!ok) return;
      await inv('vault:deleteSecret', b.dataset.secretDel);
      const st = await inv('app:getState');
      if (st && st.vaultInfo) state.vaultInfo = st.vaultInfo;
      toast('Titok törölve.'); renderSettingsPanel();
    }));
  };
  /* ----------------------------- Hely fül ------------------------------- */
  const placeWhen = (iso) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' }); };
  const renderPlaceTab = (panel) => {
    const pl = ss.place;
    if (!pl) {
      panel.innerHTML = '<div class="field-hint">Helyadat-beállítások betöltése…</div>';
      inv('place:state').then((s) => { ss.place = s || {}; if (ss.tab === 'place') renderPlaceTab($('#settingsPanel')); }).catch(() => { ss.place = { enabled: false, mode: 'ask', place: null }; if (ss.tab === 'place') renderPlaceTab($('#settingsPanel')); });
      return;
    }
    const p = pl.place;
    const msg = ss.placeMsg ? `<div class="wd-status ${ss.placeMsgKind || ''}">${ss.placeMsgKind === 'ok' ? I('check', 13) : ss.placeMsgKind === 'err' ? I('alert', 13) : ''} <span>${esc(ss.placeMsg)}</span></div>` : '';
    panel.innerHTML = `
      <div class="modal-section">Helyadat-hozzáférés (GPS)</div>
      <div class="field-hint" style="line-height:1.65">Ha engedélyezed, a TreeAI a pontos helyzetedet kérdezheti le, hogy időjárást, útvonalat vagy közeli helyeket adjon – Siri/Gemini stílusú kártyákkal. Windowson a rendszer helyszolgáltatását (GPS/Wi-Fi alapú hely) használja; ha az nem érhető el, a hálózati helyet (város szint), végül az itt beállított kézi helyet. Az adat a gépeden marad, csak a koordináták mennek a nyílt szolgáltatásokhoz (Open-Meteo időjárás és helykeresés, OSRM útvonal, Google Maps link) – API-kulcs egyikhez sem kell.</div>
      <label class="switch" style="margin:10px 0 6px"><input type="checkbox" id="placeEnabled" ${pl.enabled ? 'checked' : ''}><span class="track"></span><span><strong>Helyadat-hozzáférés engedélyezése</strong></span></label>
      <div class="field"><label for="placeMode">Amikor egy ügynök helyadatot kér</label><select id="placeMode" class="input">
        <option value="ask" ${pl.mode !== 'auto' ? 'selected' : ''}>Kérdezzen engedélyt (ajánlott)</option>
        <option value="auto" ${pl.mode === 'auto' ? 'selected' : ''}>Azonnal adja meg, ne kérdezzen</option>
      </select><div class="field-hint">„Kérdezzen engedélyt” esetén az első helyhez kötött kérdésnél felugrik egy engedélykérő kártya, ahol egy kattintással tartósan is engedélyezheted. Ha itt be van kapcsolva a hozzáférés, többé nem kérdez.</div></div>
      <div class="place-state">
        <div class="place-state-row"><span class="key-status ${pl.enabled ? 'set' : ''}">${pl.enabled ? `${I('check', 11)} Engedélyezve${pl.grantedAt ? ` (${esc(placeWhen(pl.grantedAt))})` : ''}` : 'Nincs engedélyezve'}</span></div>
        <div class="place-state-row"><span class="muted">Jelenlegi hely:</span> ${p ? `<strong>${esc(p.label || `${p.lat}, ${p.lon}`)}</strong> <span class="muted">· ${esc(pl.sourceLabel || p.source || '')}${p.lat !== undefined ? ` · ${esc(Number(p.lat).toFixed(4))}, ${esc(Number(p.lon).toFixed(4))}` : ''}${p.accuracyM ? ` · ±${esc(Math.round(p.accuracyM))} m` : ''}</span>` : '<span class="muted">még nincs meghatározva</span>'}</div>
        ${pl.updatedAt ? `<div class="place-state-row muted">Frissítve: ${esc(placeWhen(pl.updatedAt))}</div>` : ''}
      </div>
      <div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="placeDetect">${I('pin', 13)} Helyzet meghatározása most</button>
        ${p ? `<button type="button" class="btn btn-ghost btn-sm" id="placeClear">${I('trash', 13)} Hely törlése</button>` : ''}
      </div>
      ${msg}
      <div class="modal-section">Kézi hely</div>
      <div class="field-hint">Ha a GPS és a hálózati hely sem elérhető (vagy csak egy adott városra vagy kíváncsi), állíts be egy helyet név szerint. Ez lesz az alapértelmezett hely, amíg a „Helyzet meghatározása most” le nem cseréli.</div>
      <div class="row" style="gap:6px;align-items:flex-end;margin-top:6px">
        <div class="field" style="flex:1;margin:0"><label for="placeManual">Hely neve</label><input id="placeManual" class="input" type="text" spellcheck="false" placeholder="pl. Budapest, vagy Bécs, Ausztria" value="${esc(ss.placeQuery || '')}" autocomplete="off"></div>
        <button type="button" class="btn btn-soft btn-sm" id="placeManualSave" style="margin-bottom:1px">${I('check', 13)} Beállítás</button>
      </div>
      <div class="field-hint" style="margin-top:6px">Az Open-Meteo helykeresője találja meg a várost (ékezet nélkül is). Ha több találat van, az elsőt használja.</div>`;
    const refresh = async (msgText, kind) => {
      ss.placeMsg = msgText || ''; ss.placeMsgKind = kind || '';
      const st = await inv('place:state'); ss.place = st || ss.place;
      if (ss.tab === 'place') renderPlaceTab($('#settingsPanel'));
    };
    const en = $('#placeEnabled', panel);
    if (en) en.addEventListener('change', async () => {
      const res = await inv('place:setEnabled', en.checked);
      ss.place = res && res.ok !== false ? res : { ...(ss.place || {}), enabled: en.checked };
      await refresh(en.checked ? 'Helyadat-hozzáférés engedélyezve.' : 'Helyadat-hozzáférés kikapcsolva.', 'ok');
    });
    const md = $('#placeMode', panel);
    if (md) md.addEventListener('change', async () => {
      const res = await inv('place:setMode', md.value);
      if (res && res.ok !== false) ss.place = res;
      await refresh(md.value === 'auto' ? 'Innentől az ügynökök engedélykérés nélkül kapják meg a helyet.' : 'Az ügynökök mostantól engedélyt kérnek a helyadat használata előtt.', 'ok');
    });
    const det = $('#placeDetect', panel);
    if (det) det.addEventListener('click', async () => {
      det.disabled = true; ss.placeMsg = 'Helyzet meghatározása…'; ss.placeMsgKind = ''; renderPlaceTab(panel);
      const r = await inv('place:detect');
      const d2 = $('#placeDetect'); if (d2) d2.disabled = false;
      if (r && r.state) ss.place = r.state;
      if (r && r.ok) await refresh(`Hely meghatározva: ${(r.place && r.place.label) || ''} (${r.sourceLabel || ''})${r.note ? ' – ' + r.note : ''}`, 'ok');
      else await refresh((r && r.error) || 'Nem sikerült helyet meghatározni.', 'err');
    });
    const clr = $('#placeClear', panel);
    if (clr) clr.addEventListener('click', async () => {
      const r = await inv('place:clear');
      if (r && r.state) ss.place = r.state;
      await refresh('A mentett hely törölve.', 'ok');
    });
    const q = $('#placeManual', panel);
    if (q) q.addEventListener('input', () => { ss.placeQuery = q.value; });
    const saveQ = async () => {
      const val = (q && q.value || '').trim();
      if (val.length < 2) { await refresh('Adj meg egy helynevet (legalább 2 betű).', 'err'); return; }
      ss.placeQuery = val;
      ss.placeMsg = 'Hely keresése…'; ss.placeMsgKind = ''; renderPlaceTab(panel);
      const r = await inv('place:setManual', val);
      if (r && r.state) ss.place = r.state;
      if (r && r.ok) { ss.placeQuery = ''; await refresh(`Kézi hely beállítva: ${(r.place && r.place.label) || val}${r.alternatives && r.alternatives.length ? ' (további találatok: ' + r.alternatives.map((a) => a.label).join('; ') + ')' : ''}`, 'ok'); }
      else await refresh((r && r.error) || 'A hely beállítása nem sikerült.', 'err');
    };
    const ms = $('#placeManualSave', panel); if (ms) ms.addEventListener('click', saveQ);
    if (q) q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveQ(); } });
  };
  const renderAboutTab = (panel) => {
    panel.innerHTML = `
      <div class="modal-section">TreeAI</div>
      <div class="modal-note"><strong>TreeAI ${esc(state.version || '')}</strong> – asztali munkaállomás TreeBit asszisztenseknek és TreeByte munkatársaknak.<br>Platform: ${esc(state.platform || '')} · Electron · helyi adattárolás</div>
      <div class="modal-section">Amit tud</div>
      <div class="field-hint" style="line-height:1.75">
        • Több beszélgetés ügynökönként és csapatonként, Cherry Studio-stílusú felülettel.<br>
        • Külön, szerkeszthető memória minden TreeBit és TreeByte ügynöknek.<br>
        • Saját, bejelentkezéseket megjegyző böngésző TreeByte ügynökönként, több füllel.<br>
        • Csúszó oldalpanel: Böngésző, Jegyzetek, Fájlok, Feladatok.<br>
        • Bizalmas adatok bekérése elszigetelt ablakban – az AI soha nem látja.<br>
        • Helyi rendszerhéj jóváhagyással, fájlkeresés, programindítás.<br>
        • Közös feladattábla, átadások, megosztott oldalak, üzenetek, csapatok.
      </div>
      <div class="modal-section">Ismert korlátok</div>
      <div class="field-hint" style="line-height:1.7">
        • Az ügynököknek nincs külön e-mail-fiókjuk (ingyenes megoldás nincs beépítve).<br>
        • Egyes bejelentkezések (pl. Google) az ágyazott böngészőben korlátozottak lehetnek – ilyenkor az „Oldal megnyitása külső böngészőben” gomb segít.<br>
        • Valódi modellekhez OpenAI-kompatibilis API-kulcs szükséges; kulcs nélkül a beépített demó mód működik.
      </div>
      <div class="modal-section">Frissítés</div>
      <div id="updBox"></div>`;
    renderUpdateBox(panel);
  };
  const updStateText = (st) => {
    const s = st || {};
    if (s.state === 'checking') return 'Frissítés keresése…';
    if (s.state === 'available') return `Új verzió érhető el: ${s.version || '?'}`;
    if (s.state === 'downloading') return `Letöltés… ${s.percent || 0}%`;
    if (s.state === 'downloaded') return 'A frissítés letöltődött – indítsd újra az appot a telepítéshez.';
    if (s.state === 'up-to-date') return 'Naprakész – nincs újabb verzió.';
    if (s.state === 'error') return s.message || 'A frissítés ellenőrzése nem sikerült.';
    if (s.state === 'dev') return s.devMessage || 'Fejlesztői módban az automatikus frissítés nem elérhető.';
    if (s.state === 'no-feed') return s.message || 'Nincs beállítva frissítési kiszolgáló.';
    return s.message || 'Készen áll.';
  };
  const renderUpdateBox = (panel) => {
    const box = $('#updBox', panel); if (!box) return;
    const st = ss.upd;
    if (!st) {
      box.innerHTML = `<div class="field-hint">Állapot lekérése…</div>`;
      inv('update:status').then((s) => { ss.upd = s || {}; if ($('#updBox')) renderUpdateBox($('#settingsPanel')); }).catch(() => {});
      return;
    }
    const busy = st.state === 'checking' || st.state === 'downloading';
    box.innerHTML = `
      <div class="field-hint" style="margin-bottom:6px">Telepített (Windows) változatban az app automatikusan keresi az új verziót, letölti, és felajánlja a telepítést. A frissítés a <b>GitHub Releases</b> oldaláról történik (<code>https://github.com/Noel-Mtf/treeai/releases</code>): minden kiadáshoz a telepítő (<code>.exe</code>), a hozzá tartozó <code>.blockmap</code> és a <code>latest.yml</code> kerül fel mellékletként. Ha új verzió jelenik meg, az app induláskor és 6 óránként ellenőrzi, letölti a háttérben, és a következő újraindításkor telepíti. Fejlesztői (csomagolatlan) módban az ellenőrzés nem érhető el.</div>
      <div class="row" style="gap:8px;align-items:center;margin-bottom:8px"><span class="key-status ${st.state === 'error' ? '' : st.state === 'dev' ? '' : 'set'}">${esc(`Verzió: ${st.currentVersion || state.version || '—'}`)}</span><span class="muted" style="font-size:11px" id="updStateText">${esc(updStateText(st))}</span></div>
      <div class="field-hint" id="updChannel" style="margin-bottom:8px">Aktív frissítési csatorna: ${st.feedProvider === 'generic' ? `<b>egyéni kiszolgáló</b> – <code>${esc(st.customFeedUrl || st.feedUrl || '')}</code>` : '<b>GitHub Releases</b> (<code>github.com/Noel-Mtf/treeai</code>, a legutóbbi kiadás)'}</div>
      <div class="field"><label for="updFeed">Egyéni frissítési kiszolgáló címe (opcionális)</label><input id="updFeed" class="input" type="text" spellcheck="false" value="${esc(st.customFeedUrl || '')}" placeholder="https://github.com/Noel-Mtf/treeai/releases" autocomplete="off"><div class="field-hint">Ha üres, a beépített csatorna érvényes: a <code>github.com/Noel-Mtf/treeai</code> GitHub Releases (a <code>latest.yml</code>-t és a telepítőt a legutóbbi kiadásból olvassa). Ha megadsz egy URL-t, az app onnan, általános (generic) kiszolgálóról frissül – ott a <code>latest.yml</code> és a telepítő egy mappában legyen.</div></div>
      <label class="switch" style="margin:6px 0"><input type="checkbox" id="updAuto" ${st.auto !== false ? 'checked' : ''}><span class="track"></span>Induláskor és 6 óránként automatikusan keressen frissítést</label>
      <label class="switch" style="margin:6px 0"><input type="checkbox" id="updAutoDl" ${st.autoDownload !== false ? 'checked' : ''}><span class="track"></span>Az új verziót azonnal, a háttérben töltse le (telepítés a következő újraindításkor)</label>
      <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-soft btn-sm" id="updCheck" ${busy ? 'disabled' : ''}>${I('refresh', 13)} ${st.state === 'checking' ? 'Keresés…' : 'Frissítés keresése'}</button>
        ${st.state === 'available' ? `<button type="button" class="btn btn-primary btn-sm" id="updDownload">${I('download', 13)} Letöltés</button>` : ''}
        ${st.state === 'downloaded' ? `<button type="button" class="btn btn-primary btn-sm" id="updInstall">${I('refresh', 13)} Telepítés és újraindítás</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" id="updSave">${I('check', 13)} Frissítési beállítások mentése</button>
      </div>
      ${st.error ? `<div class="field-hint" style="color:var(--danger,#b3261e);margin-top:6px">${esc(st.error)}</div>` : ''}`;
    const btn = (id, fn) => { const b = $(id, box); if (b) b.addEventListener('click', async () => { b.disabled = true; const r = await fn(); if (r && typeof r === 'object') ss.upd = { ...(ss.upd || {}), ...r }; if ($('#updBox')) renderUpdateBox($('#settingsPanel')); }); };
    btn('#updCheck', () => inv('update:check'));
    btn('#updDownload', () => inv('update:download'));
    btn('#updInstall', () => inv('update:install'));
    const save = $('#updSave', box);
    if (save) save.addEventListener('click', async () => {
      save.disabled = true;
      const res = await inv('settings:update', { patch: { update: { auto: $('#updAuto', box).checked, autoDownload: $('#updAutoDl', box).checked, feedUrl: ($('#updFeed', box).value || '').trim() } } });
      save.disabled = false;
      if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült menteni.', 'error'); return; }
      if (res.settings) state.settings = res.settings;
      const st2 = await inv('update:status'); ss.upd = st2 || {};
      toast('Frissítési beállítások mentve.'); if ($('#updBox')) renderUpdateBox($('#settingsPanel'));
    });
  };
  /* --------------------------- TreeAI Bot fül ---------------------------- */
  const patchBot = async (patch) => {
    try {
      const res = await inv('settings:update', { patch: { bot: patch } });
      if (res && res.ok) { if (res.settings) state.settings = res.settings; return true; }
      toast((res && res.error) || 'Nem sikerült menteni a TreeAI Bot beállításait.', 'error');
    } catch (err) { toast(err.message || String(err), 'error'); }
    return false;
  };
  const renderBotTab = (panel) => {
    const bot = Object.assign({ enabled: false, x: null, y: null, size: 120, defaultAgentId: '', alwaysOnTop: true, liveMode: 'full', roam: true }, state.settings.bot || {});
    const liveMode = ['full', 'calm', 'drag'].includes(bot.liveMode) ? bot.liveMode : 'full';
    const agents = state.agents || [];
    const size = Math.max(64, Math.min(260, Number(bot.size) || 120));
    const qb = Object.assign({ enabled: true, alwaysOnTop: true, opacity: 0.92, size: 56, x: null, y: null }, state.settings.quickBubble || {});
    const qbOpacity = Math.max(0.25, Math.min(1, Number(qb.opacity) || 0.92));
    const qbSize = Math.max(40, Math.min(96, Math.round(Number(qb.size) || 56)));
    const opt = (a) => `<option value="${esc(a.id)}" ${bot.defaultAgentId === a.id ? 'selected' : ''}>${esc(((a.emoji || '') + ' ' + (a.name || '')).trim())}${a.kind === 'byte' ? ' (TreeByte)' : ''}</option>`;
    panel.innerHTML = `
      <div class="modal-section">TreeAI Bot – az asztali kisállat</div>
      <div class="bot-hero">
        <svg viewBox="0 0 120 120" width="58" height="58" aria-hidden="true"><path d="M60 18 C92 18 106 46 106 74 C106 98 88 110 60 110 C32 110 14 98 14 74 C14 46 28 18 60 18 Z" fill="#7cc272" stroke="#357a4f" stroke-width="4"/><ellipse cx="60" cy="84" rx="30" ry="24" fill="#eef7e6"/><circle cx="43" cy="58" r="13" fill="#fff" stroke="#2f6b48" stroke-width="3"/><circle cx="77" cy="58" r="13" fill="#fff" stroke="#2f6b48" stroke-width="3"/><circle cx="45" cy="59" r="6.4" fill="#1e2a22"/><circle cx="79" cy="59" r="6.4" fill="#1e2a22"/><path d="M60 66 L66 73 L60 79 L54 73 Z" fill="#f2a13b"/><path d="M60 20 C60 12 66 6 74 4 C74 12 68 19 60 20 Z" fill="#6cc47c" stroke="#2f7a4c" stroke-width="3"/></svg>
        <div class="bot-hero-text"><strong>TreeAI Bot</strong><span>Az élő kisállat az asztalon repked: szemével követi az egeret, ha rajta marad az egér elpirul, ha gyorsan ide-oda rángatod elsírja magát, a tálcára letéve ott áll, a képernyőn lévő szövegekre, gombokra és ikonokra leszáll. <strong>Három kattintás</strong> rá: Quick Chat. Fájlt ráhúzva a Quick Chat melléklettel nyílik meg. Jobb klikk: <strong>Open TreeAI app</strong> és <strong>Close TreeAI Pet</strong> (a madár egy kalitkába repül be, integet, majd eltűnik).</span></div>
      </div>
      <label class="switch bot-switch"><input type="checkbox" id="botEnabled" ${bot.enabled ? 'checked' : ''}><span class="track"></span><span><strong>TreeAI Bot megjelenítése az asztalon</strong></span></label>
      <label class="switch bot-switch"><input type="checkbox" id="botTop" ${bot.alwaysOnTop !== false ? 'checked' : ''}><span class="track"></span><span>Mindig a többi ablak fölött lebegjen</span></label>
      <div class="field" style="margin-top:12px"><label for="botMode">Hogyan viselkedjen?</label><select id="botMode" class="input">
        <option value="full" ${liveMode === 'full' ? 'selected' : ''}>Teljes élő viselkedés – repül, sétál, követi az egeret, reakciók</option>
        <option value="calm" ${liveMode === 'calm' ? 'selected' : ''}>Nyugodt – reakciók, de magától nem repül el</option>
        <option value="drag" ${liveMode === 'drag' ? 'selected' : ''}>Csak húzásra mozog</option>
      </select><div class="field-hint">Teljes módban a madár a tálcán áll, a tálca tetejére téve leszáll rá, a képernyőn lévő szövegekre, gombokra és ikonokra is áttelepszik. Nyugodt módban csak a reakciók (szem, pirulás, sírás, kalitka) élnek. Csak húzásra módban nyugton marad, ahová leteszed – a húzás, a kattintás és a kalitka ilyenkor is működik.</div></div>
      <label class="switch bot-switch" id="botRoamRow" style="${liveMode === 'full' ? '' : 'opacity:.5'}"><input type="checkbox" id="botRoam" ${bot.roam !== false ? 'checked' : ''} ${liveMode === 'full' ? '' : 'disabled'}><span class="track"></span><span>Leszálljon a képernyőn lévő szövegekre, gombokra és ikonokra</span></label>
      <div class="field-hint" id="botStatus" style="margin-top:6px">Képernyő-olvasás ellenőrzése…</div>
      <div class="field" style="margin-top:12px"><label for="botSize">Méret: <span id="botSizeVal">${size} px</span></label><input type="range" id="botSize" class="bot-range" min="64" max="260" step="4" value="${size}"><div class="field-hint">A kisállat mérete a képernyőn (64–260 px).</div></div>
      <div class="field"><label for="botAgent">Alapértelmezett ügynök a Quick Chatben</label><select id="botAgent" class="input"><option value="">Automatikus (az első TreeBit)</option>${agents.map(opt).join('')}</select><div class="field-hint">A Quick Chat ezzel az ügynökkel indul. Közben bármikor átváltható más TreeBit vagy TreeByte beszélgetésére, vagy új beszélgetés indítható.</div></div>
      <div class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-soft btn-sm" id="botOpenQuick">${I('send', 13)} Quick Chat megnyitása</button>
        <button type="button" class="btn btn-soft btn-sm" id="botResetPos">${I('refresh', 13)} Pozíció visszaállítása</button>
      </div>
      <div class="modal-section" style="margin-top:18px">Quick Chat összecsukva – lebegő kör</div>
      <div class="field-hint" style="margin-bottom:8px">A Quick Chat „–” gombjával kis, kerek AI-logóra csukható össze. A körre kattintva (vagy Enterrel) újra megnyílik ugyanaz a beszélgetés. A laptop tálcájára húzva továbbra is ott marad, és onnan visszahozható.</div>
      <label class="switch bot-switch"><input type="checkbox" id="qbEnabled" ${qb.enabled !== false ? 'checked' : ''}><span class="track"></span><span>Lebegő kör használata összecsukva</span></label>
      <label class="switch bot-switch"><input type="checkbox" id="qbTop" ${qb.alwaysOnTop !== false ? 'checked' : ''}><span class="track"></span><span>A kör mindig a többi ablak fölött legyen</span></label>
      <div class="field" style="margin-top:10px"><label for="qbOpacity">Átlátszóság: <span id="qbOpacityVal">${Math.round(qbOpacity * 100)}%</span></label><input type="range" id="qbOpacity" class="bot-range" min="0.25" max="1" step="0.01" value="${qbOpacity}"><div class="field-hint">100% = teljesen tömör, 25% = áttetsző.</div></div>
      <div class="field"><label for="qbSize">A kör mérete: <span id="qbSizeVal">${qbSize} px</span></label><input type="range" id="qbSize" class="bot-range" min="40" max="96" step="2" value="${qbSize}"></div>
      <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-soft btn-sm" id="qbResetPos">${I('refresh', 13)} A kör helyének visszaállítása</button></div>
      <div class="field-hint" style="margin-top:14px;line-height:1.7">A Quick Chat a <strong>Ctrl+Shift+Space</strong> billentyűkombinációval is előjön – ugyanaz az ablak. A kis ablakot a tálcára húzva ott marad, onnan visszahozható; a <strong>⤢</strong> gombbal a főablak normál chatjén nyílik meg ugyanez a beszélgetés. A kisállat a jobb klikk menüjéből zárható be: a madár ilyenkor egy kalitkába repül be, az ajtó bezárul, integet, majd a kalitka és a madár is eltűnik.</div>`;
    const en = $('#botEnabled', panel);
    if (en) en.addEventListener('change', async () => {
      const ok = await patchBot({ enabled: en.checked });
      if (!ok) { en.checked = !en.checked; return; }
      toast(en.checked ? 'TreeAI Bot megjelent az asztalon.' : 'TreeAI Bot elrejtve.');
    });
    const top = $('#botTop', panel);
    if (top) top.addEventListener('change', () => patchBot({ alwaysOnTop: top.checked }));
    const modeSel = $('#botMode', panel);
    if (modeSel) modeSel.addEventListener('change', async () => {
      const ok = await patchBot({ liveMode: modeSel.value });
      if (!ok) { modeSel.value = liveMode; return; }
      const roam = $('#botRoam', panel); const row = $('#botRoamRow', panel);
      const full = modeSel.value === 'full';
      if (roam) { roam.disabled = !full; }
      if (row) row.style.opacity = full ? '' : '.5';
      toast(full ? 'Teljes élő viselkedés bekapcsolva.' : modeSel.value === 'calm' ? 'Nyugodt mód: a madár nem repül el magától.' : 'A madár csak húzásra mozog.');
    });
    const roamChk = $('#botRoam', panel);
    if (roamChk) roamChk.addEventListener('change', () => patchBot({ roam: roamChk.checked }));
    const stEl = $('#botStatus', panel);
    if (stEl) inv('pet:status').then((st) => {
      if (!stEl.isConnected) return;
      const b = (st && st.backend) || {};
      const label = b.label || (b.kind === 'uia' ? 'UI Automation' : b.kind === 'ocr' ? 'OCR' : 'nincs');
      stEl.innerHTML = b.available
        ? `${I('check', 12)} Képernyő-olvasás ezen a gépen: <strong>${esc(label)}</strong>${b.kind === 'ocr' ? ' – a szövegeket és gombokat a képernyő képéből ismeri fel' : ' – a szövegeket, gombokat és ikonokat az ablakokból olvassa ki'}.`
        : `Ezen a gépen a képernyő olvasása nem érhető el – a madár csak a tálcára és a húzásra reagál.`;
    }).catch(() => { if (stEl) stEl.textContent = ''; });
    const rng = $('#botSize', panel); const rngVal = $('#botSizeVal', panel);
    if (rng) {
      rng.addEventListener('input', () => { if (rngVal) rngVal.textContent = `${rng.value} px`; });
      rng.addEventListener('change', () => patchBot({ size: Number(rng.value) }));
    }
    const ag = $('#botAgent', panel);
    if (ag) ag.addEventListener('change', () => patchBot({ defaultAgentId: ag.value }));
    const rp = $('#botResetPos', panel);
    if (rp) rp.addEventListener('click', async () => { if (await patchBot({ x: null, y: null })) toast('A kisállat visszakerült a tálca jobb szélére.'); });
    const oq = $('#botOpenQuick', panel);
    if (oq) oq.addEventListener('click', async () => { await inv('quick:show'); });
    /* 0.4.9: Quick Chat összecsukva – lebegő kör beállításai. */
    const patchBubble = async (patch) => {
      try {
        const res = await inv('settings:update', { patch: { quickBubble: patch } });
        if (res && res.ok) {
          if (res.settings) state.settings = res.settings;
          try { await inv('quickbubble:apply'); } catch (_) { /* ignore */ }
          return true;
        }
        toast((res && res.error) || 'Nem sikerült menteni a lebegő kör beállításait.', 'error');
      } catch (err) { toast(err.message || String(err), 'error'); }
      return false;
    };
    const qbe = $('#qbEnabled', panel);
    if (qbe) qbe.addEventListener('change', () => patchBubble({ enabled: qbe.checked }));
    const qbt = $('#qbTop', panel);
    if (qbt) qbt.addEventListener('change', () => patchBubble({ alwaysOnTop: qbt.checked }));
    const qbo = $('#qbOpacity', panel); const qboV = $('#qbOpacityVal', panel);
    if (qbo) {
      qbo.addEventListener('input', () => { if (qboV) qboV.textContent = `${Math.round(Number(qbo.value) * 100)}%`; });
      qbo.addEventListener('change', () => patchBubble({ opacity: Number(qbo.value) }));
    }
    const qbs = $('#qbSize', panel); const qbsV = $('#qbSizeVal', panel);
    if (qbs) {
      qbs.addEventListener('input', () => { if (qbsV) qbsV.textContent = `${qbs.value} px`; });
      qbs.addEventListener('change', () => patchBubble({ size: Number(qbs.value) }));
    }
    const qbr = $('#qbResetPos', panel);
    if (qbr) qbr.addEventListener('click', async () => { if (await patchBubble({ x: null, y: null })) toast('A lebegő kör visszakerült a képernyő jobb alsó sarkába.'); });
  };

  /* ------------------------------ Fiók fül ------------------------------- */
  const accStatusHtml = (acc) => {
    const user = (acc && acc.user) || {};
    if (acc && acc.signedIn) {
      const initial = String(user.displayName || user.email || '?').slice(0, 1).toUpperCase();
      return `<div class="acc-user"><div class="acc-avatar">${esc(initial)}</div><div class="grow"><div class="acc-name">${esc(user.displayName || user.email || 'Bejelentkezve')}</div><div class="acc-mail">${esc(user.email || '')}${user.provider ? ` · ${esc(String(user.provider).replace('google.com', 'Google'))}` : ''}</div></div><button type="button" class="btn btn-ghost btn-sm" id="accSignOut">${I('x', 13)} Kijelentkezés</button></div>`;
    }
    const configured = !!(acc && acc.configured);
    const proj = (acc && acc.projectId) ? acc.projectId : '';
    return `<div class="acc-guest"><div class="acc-avatar ghost">?</div><div class="grow"><div class="acc-name">Nincs bejelentkezve</div><div class="acc-mail">${configured ? `Jelentkezz be e-maillel és jelszóval, vagy Google-fiókkal.${proj ? ` A fiók a(z) ${esc(proj)} Firebase projektet használja${acc.builtin ? ' (beépített)' : ''}.` : ''}` : 'A beépített Firebase projekt (treeai-app) beállítása most nem érhető el.'}</div></div></div>`;
  };
  const renderAccountTab = (panel) => {
    const acc = state.account || {};
    const base = Object.assign({ apiKey: '', authDomain: '', projectId: '', appId: '', googleClientId: '', googleClientSecret: '' }, state.settings.account || {});
    const cfg = Object.assign({}, base, ss.accDraft || {});
    const configured = !!acc.configured;
    const msg = ss.accMsg;
    panel.innerHTML = `
      <div class="modal-section">TreeAI fiók</div>
      <div class="acc-box" id="accBox">${accStatusHtml(acc)}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px">
        <button type="button" class="btn btn-soft btn-sm" id="accCheck">${I('refresh', 13)} Kapcsolat ellenőrzése</button>
        ${acc.builtin ? `<span class="acc-chip" title="A TreeAI saját Firebase projektje (treeai-app) van beépítve alapértelmezésként.">${I('check', 12)} Beépített treeai-app projekt</span>` : (acc.configured ? `<span class="acc-chip">Saját Firebase projekt: ${esc(acc.projectId || '')}</span>` : '')}
      </div>
      <div id="accCheckMsg" class="acc-msg"></div>
      <div class="field-hint" style="margin-top:2px">A fiók a TreeAI beépített Firebase projektjéhez (treeai-app) kapcsolódik: e-mail + jelszó, vagy Google. A bejelentkezési adatokat a gépeden, a titkos tárolóban őrizzük. A fiók azonosításra szolgál; a jegyzet-felhőszinkron külön, saját szinkronkóddal működik az Adatok fülön. A Firebase projekt beépített és nem módosítható.</div>
      ${configured ? `
      <div class="modal-section">Bejelentkezés e-maillel</div>
      <div class="field-row">
        <div class="field"><label for="accEmail">E-mail cím</label><input id="accEmail" class="input" type="email" placeholder="te@pelda.hu" autocomplete="off" spellcheck="false"></div>
        <div class="field"><label for="accPassword">Jelszó</label><input id="accPassword" class="input" type="password" placeholder="legalább 6 karakter" autocomplete="off"></div>
      </div>
      <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="accSignIn">${I('check', 13)} Bejelentkezés</button>
        <button type="button" class="btn btn-soft btn-sm" id="accSignUp">${I('plus', 13)} Regisztráció</button>
        <button type="button" class="btn btn-ghost btn-sm" id="accReset">Jelszó-emlékeztető</button>
      </div>
      ${acc.googleEnabled ? `
      <div class="modal-section">Bejelentkezés Google-fiókkal</div>
      ${acc.googleReady === false ? `<div class="modal-note" id="accGoogleNoSecret" style="margin-bottom:8px">${I('alert', 13)} A Google-bejelentkezéshez most hiányzik a kliens titka (<code>GOOGLE_CLIENT_SECRET</code>). Fejlesztéskor a projekt <code>.env</code> fájljába, kész buildnél a GitHub Secrets közé kell tenni (lásd a README „Titkok és nyilvános repó” szakaszát), vagy írd be ide lent a „Google OAuth kliens-titok” mezőbe és mentsd el. Az e-mail + jelszó bejelentkezés és az app többi része ettől függetlenül működik.</div>` : ''}
      <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-soft btn-sm" id="accGoogle"${acc.googleReady === false ? ' disabled' : ''}>${I('globe', 13)} Folytatás Google-fiókkal</button><button type="button" class="btn btn-ghost btn-sm" id="accCancelGoogle" hidden>Megszakítás</button></div>
      <div class="field-hint" style="margin-top:6px">A Google bejelentkezés a böngésződben nyílik meg, és a végén ide tér vissza. A TreeAI beépített Google OAuth kliense (asztali app, a treeai-app Firebase projekthez) van használatban – ezzel a Google bejelentkezés azonnal indul, más kliens nem adható meg. A Google szolgáltatót a Firebase projektben (Authentication → Sign-in method → Google) engedélyezni kell.</div>` : `
      <div class="field-hint" style="margin-top:10px">A Google bejelentkezéshez a beépített Google OAuth kliens van használatban (treeai-app Firebase projekt). A Google szolgáltatót a Firebase projektben is engedélyezni kell.</div>`}
      ` : `<div class="modal-note" style="margin-top:10px">${I('info', 13)} A beépített Firebase projekt (treeai-app) beállítása most nem érhető el.</div>`}
      <div id="accMsg" class="acc-msg${msg && msg.kind ? ' ' + msg.kind : ''}">${msg ? `${msg.kind === 'ok' ? I('check', 13) : I('alert', 13)} <span>${esc(msg.text)}</span>` : ''}</div>
      <div class="modal-section">Firebase projekt</div>
      <div class="field-hint" style="margin-bottom:8px">A TreeAI kizárólag a beépített Firebase projektet (<strong>treeai-app</strong>) és a hozzá tartozó Google OAuth klienst használja: más Firebase projekt nem adható meg, a mezők nem szerkeszthetők. A beépített értékek rejtve vannak, és ha a beállításfájlban esetlegesen egyéni érték maradt, az app a beépítettet írja felül. A konzolban (Firebase Console → Authentication → Kezdés) kapcsold be az Authenticationt, majd a Sign-in method fülön engedélyezd az „E-mail/jelszó” és a „Google” szolgáltatót.</div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px"><span class="acc-chip" id="accFbLocked" title="A Firebase projekt beépített, nem módosítható.">${I('check', 12)} Firebase projekt: treeai-app – beépített, nem módosítható</span></div>
      <div class="field"><label for="accGoogleSecret">Google OAuth kliens-titok <span class="hint">soha nem jelenik meg</span></label><input id="accGoogleSecret" class="input" type="password" autocomplete="new-password" value="" placeholder="Beépített érték – újra megadáshoz írd be"></div>
      <div class="row" style="margin-top:10px"><button type="button" class="btn btn-primary btn-sm" id="accSaveCfg">${I('check', 13)} Google kliens-titok mentése</button></div>
      <div class="field-hint" style="margin-top:10px">A jelszó-emlékeztető e-mailt a Firebase küldi ki. A Google kliens-titok a főfolyamatban marad, a felületre soha nem kerül ki; ha ide beírsz egy újat, az lép életbe, üresen hagyva pedig a beépített (vagy a korábban mentett) marad. A beállításfájl a helyi adatmappádban van (C:\\TreeAI-Data), amelyet az app csak a saját felhasználódat engedi hozzá.</div>`;

    const readCfg = () => {
      const val = (id) => { const e = $(id, panel); return e ? e.value.trim() : ''; };
      return { googleClientSecret: val('#accGoogleSecret') };
    };
    ['#accGoogleSecret'].forEach((id) => {
      const e = $(id, panel);
      if (e) e.addEventListener('input', () => { ss.accDraft = readCfg(); });
    });
    const setMsg = (text, kind) => { const m = $('#accMsg', panel); if (!m) return; m.className = 'acc-msg' + (kind ? ' ' + kind : ''); m.innerHTML = text ? `${kind === 'ok' ? I('check', 13) : I('alert', 13)} <span>${esc(text)}</span>` : ''; };
    const finish = (res, okText) => {
      if (res && res.status) state.account = res.status;
      ss.accMsg = (res && res.ok) ? { text: okText, kind: 'ok' } : { text: (res && res.error) || 'A művelet nem sikerült.', kind: 'err' };
      renderAccountTab(panel);
    };
    const creds = () => ({ email: ($('#accEmail', panel) || {}).value ? $('#accEmail', panel).value.trim() : '', password: ($('#accPassword', panel) || {}).value || '' });
    const saveBtn = $('#accSaveCfg', panel);
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      const draft = readCfg();
      const res = await inv('settings:update', { patch: { account: draft } });
      saveBtn.disabled = false;
      if (!res || !res.ok) { setMsg((res && res.error) || 'Nem sikerült menteni.', 'err'); return; }
      if (res.settings) state.settings = res.settings;
      if (res.account) state.account = res.account;
      ss.accDraft = null;
      ss.accMsg = { text: draft.googleClientSecret ? 'Google kliens-titok mentve.' : 'A kliens-titok változatlan maradt (a beépített, illetve a korábban mentett érték él).', kind: 'ok' };
      renderAccountTab(panel);
    });
    const checkBtn = $('#accCheck', panel);
    if (checkBtn) checkBtn.addEventListener('click', async () => {
      const m = $('#accCheckMsg', panel);
      const show = (text, kind) => { if (!m) return; m.className = 'acc-msg' + (kind ? ' ' + kind : ''); m.innerHTML = text ? `${kind === 'ok' ? I('check', 13) : I('alert', 13)} <span>${esc(text)}</span>` : ''; };
      checkBtn.disabled = true; show('Kapcsolat ellenőrzése a Firebase felé…', '');
      let res = null;
      try { res = await inv('account:check'); } catch (_) { res = null; }
      checkBtn.disabled = false;
      if (!res) { show('Nem sikerült ellenőrizni a kapcsolatot.', 'err'); return; }
      let text = res.message || (res.ok ? 'A Firebase projekt elérhető.' : 'A Firebase projekt nem érhető el.');
      if (res.ok) text += res.googleProviderEnabled ? ' A Google szolgáltató engedélyezve van.' : ' A Google szolgáltató viszont nincs engedélyezve a Firebase projektben (Authentication → Sign-in method → Google).';
      show(text, res.ok ? 'ok' : 'err');
    });
    const signOutBtn = $('#accSignOut', panel);
    if (signOutBtn) signOutBtn.addEventListener('click', async () => { signOutBtn.disabled = true; const res = await inv('account:signOut'); finish(res, 'Kijelentkeztél.'); });
    const signInBtn = $('#accSignIn', panel);
    if (signInBtn) signInBtn.addEventListener('click', async () => {
      const c = creds();
      if (!c.email || !c.password) { setMsg('Add meg az e-mail címet és a jelszót.', 'err'); return; }
      signInBtn.disabled = true; setMsg('Bejelentkezés…', '');
      const res = await inv('account:signIn', c);
      finish(res, 'Sikeres bejelentkezés.');
    });
    const signUpBtn = $('#accSignUp', panel);
    if (signUpBtn) signUpBtn.addEventListener('click', async () => {
      const c = creds();
      if (!c.email || !c.password) { setMsg('A regisztrációhoz e-mail cím és legalább 6 karakteres jelszó kell.', 'err'); return; }
      signUpBtn.disabled = true; setMsg('Fiók létrehozása…', '');
      const res = await inv('account:signUp', c);
      finish(res, 'A fiók elkészült, be vagy jelentkezve.');
    });
    const resetBtn = $('#accReset', panel);
    if (resetBtn) resetBtn.addEventListener('click', async () => {
      const c = creds();
      if (!c.email) { setMsg('Add meg az e-mail címet a jelszó-emlékeztetőhöz.', 'err'); return; }
      resetBtn.disabled = true; setMsg('Kérés küldése…', '');
      const res = await inv('account:resetPassword', { email: c.email });
      if (res && res.ok) { setMsg('Elküldtük a jelszó-emlékeztető e-mailt. Nézd meg a postaládádat (a spam mappát is).', 'ok'); resetBtn.disabled = false; }
      else { setMsg((res && res.error) || 'Nem sikerült elküldeni a jelszó-emlékeztetőt.', 'err'); resetBtn.disabled = false; }
    });
    const googleBtn = $('#accGoogle', panel); const cancelBtn = $('#accCancelGoogle', panel);
    if (googleBtn) googleBtn.addEventListener('click', async () => {
      googleBtn.disabled = true; if (cancelBtn) cancelBtn.hidden = false;
      setMsg('Várakozás a Google bejelentkezésre a böngésződben…', '');
      const res = await inv('account:google');
      finish(res, 'Sikeres Google bejelentkezés.');
    });
    if (cancelBtn) cancelBtn.addEventListener('click', async () => { try { await inv('account:cancelGoogle'); } catch (_) { /* ignore */ } setMsg('A Google bejelentkezés megszakítva.', ''); if (googleBtn) googleBtn.disabled = false; cancelBtn.hidden = true; });
  };

  /* ------------------------- MCP katalógus szekció ------------------------ */
  const CAT_LIMIT = 48;
  const catTransportLabel = (t) => (t === 'stdio' ? 'helyi (stdio)' : t === 'sse' ? 'SSE' : 'távoli (HTTP)');
  const loadCatalog = async () => {
    const cs = ss.mcpCat;
    cs.loading = true;
    try {
      const r = await inv('mcp:catalog', { query: cs.query, category: cs.category, readiness: cs.readiness, limit: cs.limit || CAT_LIMIT });
      if (r && r.ok) {
        cs.items = r.items || []; cs.total = r.total || 0; cs.stats = r.stats || null; cs.categories = r.categories || [];
        cs.loaded = true; cs.error = '';
      } else cs.error = (r && r.error) || 'A katalógus nem tölthető be.';
    } catch (err) { cs.error = err.message || String(err); }
    cs.loading = false;
  };
  const catCardHtml = (e) => {
    const cs = ss.mcpCat;
    const env = Array.isArray(e.env) ? e.env : [];
    const req = env.filter((v) => v.required);
    const optional = env.filter((v) => !v.required);
    const needs = req.length
      ? `<span class="cat-needs key" title="${esc(req.map((v) => v.name).join(', '))}">${I('key', 11)} ${req.length} kulcs kell</span>`
      : (optional.length ? `<span class="cat-needs opt" title="${esc(optional.map((v) => v.name).join(', '))}">${I('key', 11)} kulcs nem kötelező</span>` : `<span class="cat-needs free">${I('check', 11)} kulcs nélkül</span>`);
    const stateTips = {
      ready: 'Kész: ezt az app ténylegesen elindította és csatlakozott hozzá (eszközei vannak).',
      'needs-key': 'Kulcs kell: a használathoz API-kulcs vagy token szükséges – a hozzáadásnál megadható.',
      docker: 'Docker kell: a gépen futó Docker szükséges hozzá.',
      remote: 'Távoli végpont: a szolgáltatás bejelentkezést (OAuth) vagy kulcsot kérhet.',
      unverified: 'Nem ellenőrzött: helyi szerver kulcs nélkül, de ezt az app még nem próbálta ki – első indításnál derül ki, hogy elindul-e.'
    };
    const rstate = e.readiness || 'unverified';
    const rclass = rstate === 'ready' ? 'ok' : rstate === 'needs-key' ? 'key' : rstate === 'docker' ? 'docker' : rstate === 'remote' ? 'remote' : 'warn';
    const rtext = e.readinessLabel || (rstate === 'ready' ? 'Kész' : rstate === 'needs-key' ? 'Kulcs kell' : rstate === 'docker' ? 'Docker kell' : rstate === 'remote' ? 'Távoli – OAuth/kulcs' : 'Nem ellenőrzött');
    const badges = [];
    if (e.curated) badges.push('<span class="cat-badge gold">★ kiemelt</span>');
    badges.push(`<span class="cat-badge state ${rclass}" title="${esc(stateTips[rstate] || '')}">${rstate === 'ready' ? '✓ ' : rstate === 'needs-key' ? '🔑 ' : rstate === 'docker' ? '🐳 ' : rstate === 'remote' ? '🌐 ' : '? '}${esc(rtext)}</span>`);
    const open = cs.envFor === e.id;
    const phs = Array.isArray(e.placeholders) ? e.placeholders : [];
    const phFields = phs.map((v) => `<div class="field"><label for="catArg_${esc(v.name)}">${esc(v.label || v.name)} ${v.required ? '<span class="cat-req">*</span>' : '<span class="hint">nem kötelező</span>'}</label><input id="catArg_${esc(v.name)}" class="input" type="text" data-cat-arg="${esc(v.name)}" value="${esc(cs.argValues[v.name] || '')}" placeholder="${esc(v.hint || '')}" autocomplete="off" spellcheck="false">${v.hint ? `<div class="field-hint">${esc(v.hint)}</div>` : ''}</div>`).join('');
    const fields = open ? `<div class="cat-env">
        ${env.length ? env.map((v) => `<div class="field"><label for="catEnv_${esc(v.name)}">${esc(v.name)} ${v.required ? '<span class="cat-req">*</span>' : '<span class="hint">nem kötelező</span>'}</label><input id="catEnv_${esc(v.name)}" class="input" type="${v.secret ? 'password' : 'text'}" data-cat-env="${esc(v.name)}" value="${esc(cs.envValues[v.name] || '')}" placeholder="${esc(v.description || v.name)}" autocomplete="off" spellcheck="false"></div>`).join('') : (phs.length ? '' : '<div class="field-hint">Ehhez a szerverhez nem kell megadni kulcsot.</div>')}
        ${phFields}
        ${e.note ? `<div class="field-hint">${esc(e.note)}</div>` : ''}
        <div class="row" style="gap:6px"><button type="button" class="btn btn-ghost btn-sm" data-cat-cancel="${esc(e.id)}">Mégse</button><button type="button" class="btn btn-primary btn-sm" data-cat-confirm="${esc(e.id)}">${I('check', 13)} Hozzáadás és csatlakozás</button></div>
      </div>` : '';
    return `<div class="cat-card${open ? ' open' : ''}" data-cat-id="${esc(e.id)}">
      <div class="cat-card-head">
        <div class="grow">
          <div class="cat-title">${esc(e.title || e.name)} <span class="badge">${esc(catTransportLabel(e.transport))}</span> ${badges.join(' ')}</div>
          <div class="cat-desc">${esc(e.description || '')}</div>
          <div class="cat-meta">${esc(e.category || '')}${e.version ? ' · v' + esc(String(e.version).slice(0, 18)) : ''} · <span class="cat-pkg">${esc(e.id)}</span></div>
        </div>
        <div class="cat-side">${needs}<button type="button" class="btn btn-soft btn-sm" data-cat-add="${esc(e.id)}">${I('plus', 13)} Hozzáadás</button></div>
      </div>
      ${fields}
    </div>`;
  };
  const renderMcpCatalog = (panel, rerenderTab) => {
    const cs = ss.mcpCat;
    const wrap = document.createElement('div');
    wrap.className = 'cat-section';
    wrap.id = 'mcpCatalog';
    wrap.innerHTML = `
      <div class="modal-section" style="display:flex;align-items:center;justify-content:space-between;gap:10px"><span>MCP katalógus</span><span class="cat-count" id="catCount"></span></div>
      <div id="catNote" class="field-hint cat-note"></div>
      <div class="cat-controls"><input id="mcpCatSearch" class="input" type="search" placeholder="Keresés: pl. playwright, github, adatbázis…" value="${esc(cs.query)}" autocomplete="off" spellcheck="false"><select id="mcpCatCategory" class="input" aria-label="Kategória"></select><select id="mcpCatState" class="input" aria-label="Állapot"></select></div>
      <div id="catList" class="cat-list"></div>
      <div class="row" id="catMoreRow" style="margin-top:8px"></div>`;
    panel.appendChild(wrap);
    const countEl = $('#catCount', wrap); const noteEl = $('#catNote', wrap); const listEl = $('#catList', wrap);
    const catSel = $('#mcpCatCategory', wrap); const moreRow = $('#catMoreRow', wrap); const stateSel = $('#mcpCatState', wrap);
    const paint = () => {
      const stt = cs.stats;
      if (countEl) countEl.textContent = cs.loaded ? `${cs.total} találat / ${stt ? stt.total : '…'} szerver` : '';
      if (noteEl) {
        noteEl.innerHTML = stt
          ? `<strong>${esc(String(stt.total))} előre beállított MCP szerver</strong> (hivatalos MCP Registry + kézi válogatás). Valós állapotuk: <strong>${esc(String(stt.ready))} kész</strong> (ez az app ténylegesen elindította és csatlakozott hozzá), <strong>${esc(String(stt.unverified))} nem ellenőrzött</strong> helyi szerver (kulcs nélküli, de még nem próbáltuk ki – első indításnál derül ki, hogy elindul-e), <strong>${esc(String(stt.needsKeyState))} kulcsot kér</strong>, <strong>${esc(String(stt.docker))} Docker kell</strong> hozzá, <strong>${esc(String(stt.remote))} távoli végpont</strong> (bejelentkezés/OAuth vagy kulcs kellhet). A „★ kiemelt” a legismertebb szervereket jelöli (Playwright, GitHub, Cloudflare, Supabase, Notion…). Csak a „Kész” állapotúak működése igazolt ebben az appban; a többit a saját kulcsoddal vagy Dockerrel próbálhatod ki. Hivatalos Gmail/Drive/Google Workspace/Vercel/Sentry szerver nincs a Registryben – ezekhez kézzel vehetsz fel szervert. Amit itt hozzáadsz, azt minden TreeBit és TreeByte használhatja.${stt.verifiedCheckedAt ? ` Az indítási ellenőrzés ideje: ${esc(String(stt.verifiedCheckedAt).slice(0, 10))}.` : ''}`
          : 'A katalógus betöltése…';
      }
      if (catSel) {
        const cur = cs.category;
        catSel.innerHTML = `<option value="">Minden kategória</option>${(cs.categories || []).map((c) => `<option value="${esc(c.name)}" ${cur === c.name ? 'selected' : ''}>${esc(c.name)} (${esc(String(c.count))})</option>`).join('')}`;
      }
      if (stateSel && stt) {
        const curS = cs.readiness;
        stateSel.innerHTML = `<option value="">Minden állapot</option><option value="ready" ${curS === 'ready' ? 'selected' : ''}>Kész (${esc(String(stt.ready))})</option><option value="unverified" ${curS === 'unverified' ? 'selected' : ''}>Nem ellenőrzött (${esc(String(stt.unverified))})</option><option value="needs-key" ${curS === 'needs-key' ? 'selected' : ''}>Kulcs kell (${esc(String(stt.needsKeyState))})</option><option value="docker" ${curS === 'docker' ? 'selected' : ''}>Docker kell (${esc(String(stt.docker))})</option><option value="remote" ${curS === 'remote' ? 'selected' : ''}>Távoli – OAuth/kulcs (${esc(String(stt.remote))})</option>`;
      }
      if (listEl) {
        if (cs.error) listEl.innerHTML = `<div class="cat-empty">${I('alert', 14)} ${esc(cs.error)}</div>`;
        else if (!cs.loaded) listEl.innerHTML = '<div class="cat-empty">Betöltés…</div>';
        else if (!cs.items.length) listEl.innerHTML = '<div class="cat-empty">Nincs találat. Próbálj más szót, vagy töröld a szűrőt.</div>';
        else listEl.innerHTML = cs.items.map(catCardHtml).join('');
      }
      if (moreRow) {
        if (cs.loaded && cs.items.length < cs.total) moreRow.innerHTML = `<button type="button" class="btn btn-soft btn-sm" id="catMore">Továbbiak (${cs.items.length} / ${cs.total})</button>`;
        else moreRow.innerHTML = '';
      }
    };
    const reload = async () => { await loadCatalog(); paint(); };
    const addEntry = async (e, values, phValues) => {
      const r = await inv('mcp:catalog:add', { id: e.id, env: values || {}, placeholders: phValues || {} });
      if (!r || !r.ok) { toast((r && r.error) || 'Nem sikerült hozzáadni a szervert.', 'error'); return; }
      if (r.state) state.mcp = r.state;
      cs.envFor = null; cs.envValues = {}; cs.argValues = {};
      toast(`„${e.title || e.name}” hozzáadva, csatlakozás folyamatban.`);
      rerenderTab(panel);
    };
    wrap.addEventListener('click', (ev) => {
      const addBtn = ev.target.closest('[data-cat-add]');
      if (addBtn) {
        const e = cs.items.find((x) => x.id === addBtn.dataset.catAdd); if (!e) return;
        const env = Array.isArray(e.env) ? e.env : [];
        const phs = Array.isArray(e.placeholders) ? e.placeholders : [];
        if (env.length || phs.length) {
          cs.envFor = e.id; cs.envValues = {}; cs.argValues = {};
          paint();
          const first = wrap.querySelector('[data-cat-env]') || wrap.querySelector('[data-cat-arg]'); if (first) first.focus();
        } else addEntry(e, {});
        return;
      }
      const cancelBtn = ev.target.closest('[data-cat-cancel]');
      if (cancelBtn) { cs.envFor = null; cs.envValues = {}; cs.argValues = {}; paint(); return; }
      const confirmBtn = ev.target.closest('[data-cat-confirm]');
      if (confirmBtn) {
        const e = cs.items.find((x) => x.id === confirmBtn.dataset.catConfirm); if (!e) return;
        const env = Array.isArray(e.env) ? e.env : [];
        const values = {};
        const phValues = {};
        wrap.querySelectorAll('[data-cat-env]').forEach((inp) => { values[inp.dataset.catEnv] = inp.value.trim(); });
        wrap.querySelectorAll('[data-cat-arg]').forEach((inp) => { phValues[inp.dataset.catArg] = inp.value.trim(); });
        const phs = Array.isArray(e.placeholders) ? e.placeholders : [];
        const missing = env.filter((v) => v.required && !values[v.name]).map((v) => v.name).concat(phs.filter((v) => v.required !== false && !phValues[v.name]).map((v) => v.label || v.name));
        if (missing.length) { toast(`Add meg: ${missing.join(', ')}`, 'error'); return; }
        for (const k of Object.keys(values)) if (!values[k]) delete values[k];
        confirmBtn.disabled = true;
        addEntry(e, values, phValues);
        return;
      }
      if (ev.target.closest('#catMore')) { cs.limit = (cs.limit || CAT_LIMIT) + CAT_LIMIT; reload(); }
    });
    wrap.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'mcpCatSearch') {
        cs.query = ev.target.value;
        clearTimeout(cs.timer);
        cs.timer = setTimeout(() => { cs.limit = CAT_LIMIT; reload(); }, 220);
      } else if (ev.target && ev.target.dataset && ev.target.dataset.catEnv) {
        cs.envValues[ev.target.dataset.catEnv] = ev.target.value;
      } else if (ev.target && ev.target.dataset && ev.target.dataset.catArg) {
        cs.argValues[ev.target.dataset.catArg] = ev.target.value;
      }
    });
    wrap.addEventListener('change', (ev) => {
      if (ev.target && ev.target.id === 'mcpCatCategory') { cs.category = ev.target.value; cs.limit = CAT_LIMIT; reload(); }
      else if (ev.target && ev.target.id === 'mcpCatState') { cs.readiness = ev.target.value; cs.limit = CAT_LIMIT; reload(); }
    });
    paint();
    if (!cs.loaded) reload();
  };
  /* --------------------- 0.3.6: Connectors (távoli MCP) nézet --------------------- */
  const CONN_PAGE = 48;
  /* Beépített Google kliens: a Google hivatalos végpontjaihoz (manualClient) a TreeAI saját kliensével
     lehet bejelentkezni, ha a buildbe bekerült (GOOGLE_MCP_CLIENT_ID / GOOGLE_MCP_CLIENT_SECRET). */
  const connBuiltin = (c) => (c && c.builtinClient === 'google' && ss.conn.builtinGoogle && ss.conn.builtinGoogle.available) ? 'google' : '';
  const connAuthText = (c) => (c.auth === 'oauth'
    ? (c.manualClient ? (connBuiltin(c) ? 'Beépített Google kliens' : 'Saját kliens-azonosító kell') : 'Bejelentkezés böngészőben')
    : c.auth === 'apikey' ? 'API-kulcs kell' : 'Kulcs nélkül');
  const connAuthTitle = (c) => (c.auth === 'oauth'
    ? (c.manualClient
      ? (connBuiltin(c)
        ? 'Google bejelentkezés a TreeAI beépített Google OAuth kliensével – nem kell saját kliens-azonosító. Saját klienst a szerver Beállításainál lehet kérni.'
        : 'OAuth 2.1 bejelentkezés a szolgáltatás oldalán. A szolgáltatás saját OAuth alkalmazást kér (ingyenes): a kliens-azonosítót a szerver beállításainál kell megadni.')
      : 'OAuth 2.1 bejelentkezés a szolgáltatás saját oldalán, a böngészőben – automatikus kliensregisztrációval.')
    : c.auth === 'apikey' ? 'A szolgáltatás API-kulcsot kér; a kulcs a titkosított tárolóba kerül, nem a beállításfájlba.' : 'Ez a szerver bejelentkezés és kulcs nélkül használható.');
  const connServer = (c) => ((state.mcp && state.mcp.servers) || []).find((s) => s.connectorId === c.id) || null;
  const connStatus = (c) => {
    const cs = ss.conn;
    const s = connServer(c);
    if (cs.busy[c.id]) return { cls: 'busy', label: 'Csatlakozás…', s };
    if (!s) return { cls: 'idle', label: 'Nincs csatlakoztatva', s };
    if (s.status === 'connected') return { cls: 'ok', label: 'Csatlakozva', s };
    if (s.status === 'needs-auth') return { cls: 'warn', label: 'Bejelentkezés szükséges', s };
    if (s.status === 'connecting') return { cls: 'busy', label: 'Csatlakozás…', s };
    return { cls: 'err', label: s.status === 'error' ? 'Hiba' : 'Nincs csatlakozva', s };
  };
  const connCardHtml = (c) => {
    const cs = ss.conn;
    const st = connStatus(c);
    const s = st.s;
    const tags = [];
    if (c.featured) tags.push('<span class="conn-tag gold" title="Kiemelt: a legismertebb szolgáltatások egyike">★ kiemelt</span>');
    if (c.family) tags.push(`<span class="conn-tag family" data-conn-family-tag="${esc(c.family)}" title="Gyűjtemény: ${esc(c.family)} – a gyűjtemény nevére keresve vagy a gyűjtemény szűrővel az összes ide tartozó szerver megjelenik.">${I('layers', 11)} ${esc(c.family)}</span>`);
    tags.push(`<span class="conn-tag${connBuiltin(c) ? ' builtin' : ''}" title="${esc(connAuthTitle(c))}">${I(c.auth === 'none' ? 'check' : c.auth === 'apikey' ? 'key' : 'lock', 11)} ${esc(connAuthText(c))}</span>`);
    if (c.source === 'registry') tags.push('<span class="conn-tag ghost" title="A hivatalos MCP Registry élő bejegyzése; a leírás angol eredetiben olvasható.">Registry</span>');
    const errText = s && s.error ? `<div class="conn-err" title="${esc(s.error)}">${esc(String(s.error).slice(0, 240))}</div>` : '';
    const loginUrl = cs.authUrl && cs.authUrl[c.id];
    const authBox = (loginUrl && st.cls === 'busy') ? `<div class="conn-login">
        <div class="conn-login-text">${I('lock', 12)} Bejelentkezés a böngészőben… Ha nem nyílt meg az oldal, nyisd meg itt:</div>
        <div class="conn-login-row"><a class="btn btn-ghost btn-sm" href="${esc(loginUrl)}" data-conn-open="${esc(c.id)}">${I('external', 12)} Bejelentkezési oldal</a><button type="button" class="btn btn-ghost btn-sm danger-text" data-conn-cancel="${esc(c.id)}">Mégse</button></div>
      </div>` : '';
    const apiBox = (cs.apiFor === c.id) ? `<div class="conn-apikey">
        <input type="password" class="input" id="connApiKey" placeholder="API-kulcs (a titkosított tárolóba kerül)" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-primary btn-sm" data-conn-keysave="${esc(c.id)}">${I('check', 12)} Mentés és csatlakozás</button>
        <button type="button" class="btn btn-ghost btn-sm" data-conn-keycancel="${esc(c.id)}">Mégse</button>
      </div>` : '';
    let actions = '';
    if (st.cls === 'ok') {
      actions = `${c.auth === 'apikey' ? `<button type="button" class="btn btn-ghost btn-sm" data-conn-key="${esc(c.id)}">${I('key', 12)} Kulcs cseréje</button>` : ''}
        <button type="button" class="btn btn-ghost btn-sm" data-conn-logout="${esc(c.id)}">${I('x', 12)} Lecsatlakozás</button>
        <button type="button" class="btn btn-ghost btn-sm" data-conn-edit="${esc(c.id)}">${I('edit', 12)} Beállítások</button>`;
    } else if (st.cls === 'busy') {
      actions = '<button type="button" class="btn btn-ghost btn-sm" disabled>Csatlakozás…</button>';
    } else if (st.cls === 'warn') {
      actions = `<button type="button" class="btn btn-primary btn-sm" data-conn-login="${esc(c.id)}">${I('lock', 12)} Bejelentkezés</button>
        <button type="button" class="btn btn-ghost btn-sm" data-conn-edit="${esc(c.id)}">${I('edit', 12)} Beállítások</button>`;
    } else {
      actions = `<button type="button" class="btn btn-primary btn-sm" data-conn-connect="${esc(c.id)}">${I(c.auth === 'apikey' ? 'key' : 'plug', 12)} ${c.auth === 'apikey' ? 'API-kulcs megadása' : (connBuiltin(c) ? 'Csatlakozás Google-fiókkal' : 'Csatlakozás')}</button>
        ${s ? `<button type="button" class="btn btn-ghost btn-sm" data-conn-edit="${esc(c.id)}">${I('edit', 12)} Beállítások</button>` : ''}`;
    }
    return `<div class="conn-card ${st.cls}" data-conn-card="${esc(c.id)}">
      <div class="conn-head"><div class="conn-name" title="${esc(c.title || c.name)}">${esc(c.title || c.name)}</div><span class="conn-state ${st.cls}">${esc(st.label)}</span></div>
      <div class="conn-tags"><span class="conn-tag cat">${esc(c.category || 'egyéb')}</span>${tags.join('')}</div>
      <p class="conn-desc" title="${esc(c.description || '')}">${esc(c.description || '')}</p>
      ${errText}
      ${authBox}
      ${apiBox}
      <div class="conn-actions">${actions}<a class="conn-link" href="${esc(c.website || c.url)}" data-conn-open="${esc(c.id)}" title="A szolgáltatás weboldala">${I('external', 12)}</a></div>
    </div>`;
  };
  const renderConnectors = (pane, panel) => {
    const cs = ss.conn;
    const wrap = document.createElement('div');
    wrap.className = 'conn-section';
    wrap.id = 'connSection';
    wrap.innerHTML = `
      <div class="conn-intro">
        <div class="conn-intro-text"><strong>Connectors</strong> – távoli MCP-alkalmazások. Csatlakozás után a bejelentkezés a szolgáltatás saját oldalán, a böngészőben történik; visszatéréskor a TreeAI magától befejezi a csatlakozást. A csatlakoztatott alkalmazások eszközeit minden TreeBit és TreeByte használhatja.</div>
        <div class="conn-count" id="connCount"></div>
      </div>
      <div id="connStats" class="conn-stats"></div>
      <div class="conn-controls">
        <input id="connSearch" class="input" type="search" placeholder="Keresés: pl. Google Workspace, Gmail, Drive, Slack, GitHub, adatbázis…" value="${esc(cs.query)}" autocomplete="off" spellcheck="false">
        <select id="connCategory" class="input" aria-label="Kategória"></select>
        <select id="connAuth" class="input" aria-label="Hitelesítés"></select>
        <label class="check conn-feat"><input type="checkbox" id="connFeatured" ${cs.featured ? 'checked' : ''}><span>★ Kiemelt</span></label>
      </div>
      <div id="connFamilies" class="conn-families" aria-label="Gyűjtemények"></div>
      <div id="connList" class="conn-grid"></div>
      <div class="row" id="connMoreRow" style="margin-top:10px"></div>`;
    pane.appendChild(wrap);
    const listEl = $('#connList', wrap);
    const countEl = $('#connCount', wrap);
    const statsEl = $('#connStats', wrap);
    const moreRow = $('#connMoreRow', wrap);
    const catSel = $('#connCategory', wrap);
    const authSel = $('#connAuth', wrap);
    const famEl = $('#connFamilies', wrap);

    const paint = () => {
      const stt = cs.stats || null;
      if (countEl) countEl.textContent = cs.loaded ? `${cs.total} találat` : '';
      if (statsEl) {
        statsEl.innerHTML = stt
          ? `<span class="conn-stat"><strong>${esc(String(stt.total))}</strong> távoli MCP-alkalmazás</span>
             <span class="conn-stat">${I('lock', 11)} <strong>${esc(String(stt.oauth))}</strong> bejelentkezéssel (ebből ${esc(String(stt.dcr))} automatikus, ${esc(String(stt.manualClient))} saját kliens-azonosítóval)</span>
             <span class="conn-stat">${I('key', 11)} <strong>${esc(String(stt.apikey))}</strong> API-kulccsal</span>
             <span class="conn-stat">${I('check', 11)} <strong>${esc(String(stt.none))}</strong> kulcs nélkül</span>
             ${stt.generatedAt ? `<span class="conn-stat dim">Ellenőrizve: ${esc(String(stt.generatedAt).slice(0, 10))}</span>` : ''}`
          : '';
      }
      if (catSel) {
        const cur = cs.category;
        catSel.innerHTML = `<option value="">Minden kategória</option>${(cs.categories || []).map((c) => `<option value="${esc(c.name)}" ${cur === c.name ? 'selected' : ''}>${esc(c.name)} (${esc(String(c.count))})</option>`).join('')}`;
      }
      if (authSel) {
        const cur = cs.auth;
        const o = (v, label) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${label}</option>`;
        authSel.innerHTML = `${o('', 'Minden hitelesítés')}${o('oauth', 'Bejelentkezés böngészőben')}${o('apikey', 'API-kulcs')}${o('none', 'Kulcs nélkül')}`;
      }
      if (famEl) {
        const fams = cs.families || [];
        if (!fams.length) famEl.innerHTML = '';
        else {
          famEl.innerHTML = `<span class="conn-fam-label">Gyűjtemények:</span>` + fams.map((f) => `<button type="button" class="conn-fam-chip ${cs.family === f.name ? 'active' : ''}" data-conn-fam="${esc(f.name)}" aria-pressed="${cs.family === f.name}">${I('layers', 12)} ${esc(f.name)} <span class="conn-fam-count">${esc(String(f.count))}</span></button>`).join('');
        }
      }
      if (listEl) {
        if (cs.error) listEl.innerHTML = `<div class="cat-empty">${I('alert', 14)} ${esc(cs.error)}</div>`;
        else if (!cs.loaded) listEl.innerHTML = '<div class="cat-empty">Betöltés…</div>';
        else if (!cs.items.length) listEl.innerHTML = '<div class="cat-empty">Nincs találat. Próbálj más szót, vagy töröld a szűrőket.</div>';
        else listEl.innerHTML = cs.items.map(connCardHtml).join('');
      }
      if (moreRow) {
        if (cs.loaded && cs.items.length < cs.total) moreRow.innerHTML = `<button type="button" class="btn btn-soft btn-sm" id="connMore">Továbbiak (${cs.items.length} / ${cs.total})</button>`;
        else moreRow.innerHTML = '';
      }
    };
    const reload = async () => {
      cs.loading = true;
      try {
        const r = await inv('mcp:connectors', { query: cs.query, category: cs.category, family: cs.family || '', featuredOnly: cs.featured, auth: cs.auth, limit: cs.limit || CONN_PAGE });
        if (r && r.ok) {
          cs.items = r.items || []; cs.total = r.total || 0; cs.stats = r.stats || null; cs.categories = r.categories || [];
          cs.families = r.families || []; cs.builtinGoogle = r.builtinGoogle || { available: false };
          cs.loaded = true; cs.error = '';
        } else cs.error = (r && r.error) || 'A Connectors katalógus nem tölthető be.';
      } catch (err) { cs.error = err.message || String(err); }
      cs.loading = false;
      paint();
    };
    const paintCard = (id) => {
      const c = cs.items.find((x) => x.id === id); if (!c) return;
      const el = wrap.querySelector(`[data-conn-card="${id}"]`); if (!el) return;
      const tmp = document.createElement('div');
      tmp.innerHTML = connCardHtml(c);
      const fresh = tmp.firstElementChild;
      if (fresh) el.replaceWith(fresh);
    };
    wrap._paintCard = paintCard;
    const refreshAllCards = () => {
      if (!wrap.isConnected) return;
      cs.items.forEach((c) => {
        const el = wrap.querySelector(`[data-conn-card="${c.id}"]`);
        if (!el) return;
        // Ha a felhasználó épp gépel (kereső, API-kulcs), ne írjuk felül a kártyát.
        if (el.contains(document.activeElement)) return;
        paintCard(c.id);
      });
    };
    wrap._refreshCards = refreshAllCards;

    const openEditorFor = (serverId, notice) => {
      const s = ((state.mcp && state.mcp.servers) || []).find((x) => x.id === serverId);
      if (!s) return;
      ss.mcpEditing = {
        id: s.id, name: s.name, transport: s.transport, command: s.command, args: [...(s.args || [])], env: { ...(s.env || {}) },
        url: s.url, headers: { ...(s.headers || {}) }, enabled: s.enabled, authType: s.authType || 'none',
        oauth: { clientId: (s.oauth && s.oauth.clientId) || '', issuer: (s.oauth && s.oauth.issuer) || '', scope: (s.oauth && s.oauth.scope) || '', useDcr: !(s.oauth && s.oauth.useDcr === false), clientSecret: '', useOwnClient: !!(s.oauth && s.oauth.useOwnClient) },
        builtinClient: s.builtinClient || '',
        apiKey: '', apiKeyHeader: s.apiKeyHeader || 'Authorization', apiKeyPrefix: s.apiKeyPrefix === undefined ? 'Bearer ' : s.apiKeyPrefix,
        authInfo: s.auth || {}, notice: notice || '', connectorId: s.connectorId || ''
      };
      ss.conn.view = 'local';
      renderMcpTab(panel);
    };

    const doConnect = async (c, apiKey) => {
      cs.busy[c.id] = true; cs.apiFor = null; cs.authUrl[c.id] = '';
      paintCard(c.id);
      let res = null;
      try { res = await inv('mcp:connectors:connect', { id: c.id, apiKey: apiKey || '' }); } catch (err) { res = { ok: false, error: err.message || String(err) }; }
      cs.busy[c.id] = false;
      if (res && res.state) state.mcp = res.state;
      if (!res || !res.ok) {
        cs.authUrl[c.id] = '';
        if (res && res.code === 'no-client' && res.serverId) {
          openEditorFor(res.serverId, 'Ehhez a szolgáltatáshoz saját kliens-azonosító kell. Hozz létre egy ingyenes OAuth alkalmazást a szolgáltatás fejlesztői oldalán, majd add meg a kliens-azonosítót (és ha van, a kliens-titkot).');
          return;
        }
        if (res && res.code === 'cancelled') toast('A bejelentkezés megszakítva.');
        else toast((res && res.error) || 'A csatlakozás nem sikerült.', 'error');
        paintCard(c.id);
        return;
      }
      cs.authUrl[c.id] = '';
      if (c.auth === 'oauth') toast(`Sikeres bejelentkezés: ${c.title || c.name}. Az eszközök használhatók.`);
      else if (connStatus(c).cls !== 'ok') toast(`A(z) ${c.title || c.name} csatlakoztatva, de a szerver még nem válaszolt. Nézd meg a hibaüzenetet a kártyán.`, 'error');
      else toast(`Csatlakozva: ${c.title || c.name}.`);
      paintCard(c.id);
    };

    wrap.addEventListener('click', (ev) => {
      const t = ev.target;
      const closest = (attr) => t.closest(`[${attr}]`);
      const openLink = closest('data-conn-open');
      if (openLink) {
        ev.preventDefault();
        const c = cs.items.find((x) => x.id === openLink.dataset.connOpen);
        const url = c && (/^https?:\/\//i.test(c.website || '') ? c.website : c.url);
        if (url) inv('app:openExternal', url).catch(() => {});
        return;
      }
      const connectBtn = closest('data-conn-connect');
      if (connectBtn) {
        const c = cs.items.find((x) => x.id === connectBtn.dataset.connConnect); if (!c) return;
        if (c.auth === 'apikey') { cs.apiFor = c.id; paintCard(c.id); const inp = wrap.querySelector('#connApiKey'); if (inp) inp.focus(); return; }
        doConnect(c, '');
        return;
      }
      const loginBtn = closest('data-conn-login');
      if (loginBtn) {
        const c = cs.items.find((x) => x.id === loginBtn.dataset.connLogin); if (!c) return;
        const s = connServer(c);
        if (!s) { doConnect(c, ''); return; }
        cs.busy[c.id] = true; paintCard(c.id);
        inv('mcp:login', s.id).then((res) => {
          cs.busy[c.id] = false;
          if (res && res.state) state.mcp = res.state;
          if (!res || !res.ok) {
            cs.authUrl[c.id] = '';
            if (res && res.code === 'cancelled') toast('A bejelentkezés megszakítva.');
            else if (res && res.code === 'no-client') openEditorFor(s.id, 'Ehhez a szolgáltatáshoz saját kliens-azonosító kell. Hozz létre egy ingyenes OAuth alkalmazást a szolgáltatás fejlesztői oldalán, majd add meg a kliens-azonosítót (és ha van, a kliens-titkot).');
            else toast((res && res.error) || 'A bejelentkezés nem sikerült.', 'error');
          } else toast(`Sikeres bejelentkezés: ${c.title || c.name}.`);
          paintCard(c.id);
        }).catch((err) => { cs.busy[c.id] = false; toast(err.message || String(err), 'error'); paintCard(c.id); });
        return;
      }
      const cancelBtn = closest('data-conn-cancel');
      if (cancelBtn) {
        const c = cs.items.find((x) => x.id === cancelBtn.dataset.connCancel); if (!c) return;
        const s = connServer(c);
        if (s) inv('mcp:cancelLogin', s.id).catch(() => {});
        cs.authUrl[c.id] = ''; cs.busy[c.id] = false;
        toast('A bejelentkezés megszakítva.');
        paintCard(c.id);
        return;
      }
      const logoutBtn = closest('data-conn-logout');
      if (logoutBtn) {
        const c = cs.items.find((x) => x.id === logoutBtn.dataset.connLogout); if (!c) return;
        const s = connServer(c); if (!s) return;
        cs.busy[c.id] = true; paintCard(c.id);
        const call = c.auth === 'apikey' ? inv('mcp:disconnect', s.id) : inv('mcp:logout', s.id);
        call.then((res) => {
          cs.busy[c.id] = false;
          if (res && res.state) state.mcp = res.state;
          toast(c.auth === 'apikey' ? `Lecsatlakozva: ${c.title || c.name}.` : `Kijelentkezve: ${c.title || c.name}.`);
          paintCard(c.id);
        }).catch((err) => { cs.busy[c.id] = false; toast(err.message || String(err), 'error'); paintCard(c.id); });
        return;
      }
      const keyBtn = closest('data-conn-key');
      if (keyBtn) { cs.apiFor = keyBtn.dataset.connKey; paintCard(keyBtn.dataset.connKey); const inp = wrap.querySelector('#connApiKey'); if (inp) inp.focus(); return; }
      const keyCancel = closest('data-conn-keycancel');
      if (keyCancel) { cs.apiFor = null; paintCard(keyCancel.dataset.connKeycancel); return; }
      const keySave = closest('data-conn-keysave');
      if (keySave) {
        const c = cs.items.find((x) => x.id === keySave.dataset.connKeysave); if (!c) return;
        const inp = wrap.querySelector('#connApiKey');
        const val = inp ? inp.value.trim() : '';
        if (!val) { toast('Add meg az API-kulcsot.', 'error'); return; }
        doConnect(c, val);
        return;
      }
      const editBtn = closest('data-conn-edit');
      if (editBtn) {
        const c = cs.items.find((x) => x.id === editBtn.dataset.connEdit); if (!c) return;
        const s = connServer(c);
        if (s) { openEditorFor(s.id, ''); return; }
        // Még nincs szerver: hozzuk létre a katalógusból, majd nyissuk meg a szerkesztőt.
        inv('mcp:connectors:connect', { id: c.id }).then((res) => {
          if (res && res.state) state.mcp = res.state;
          const sid = res && res.serverId;
          if (sid) openEditorFor(sid, '');
          else toast((res && res.error) || 'Nem sikerült előkészíteni a szervert.', 'error');
        }).catch((err) => toast(err.message || String(err), 'error'));
        return;
      }
      const famBtn = closest('data-conn-fam');
      if (famBtn) {
        const name = famBtn.dataset.connFam;
        cs.family = cs.family === name ? '' : name;
        cs.limit = CONN_PAGE;
        reload();
        return;
      }
      if (t.closest('#connMore')) { cs.limit = (cs.limit || CONN_PAGE) + CONN_PAGE; reload(); }
    });
    wrap.addEventListener('input', (ev) => {
      if (ev.target && ev.target.id === 'connSearch') {
        cs.query = ev.target.value;
        clearTimeout(cs.timer);
        cs.timer = setTimeout(() => { cs.limit = CONN_PAGE; reload(); }, 200);
      }
    });
    wrap.addEventListener('change', (ev) => {
      if (ev.target && ev.target.id === 'connCategory') { cs.category = ev.target.value; cs.limit = CONN_PAGE; reload(); }
      else if (ev.target && ev.target.id === 'connAuth') { cs.auth = ev.target.value; cs.limit = CONN_PAGE; reload(); }
      else if (ev.target && ev.target.id === 'connFeatured') { cs.featured = ev.target.checked; cs.limit = CONN_PAGE; reload(); }
    });
    wrap.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target && ev.target.id === 'connApiKey') {
        const btn = wrap.querySelector('[data-conn-keysave]');
        if (btn) { ev.preventDefault(); btn.click(); }
      }
    });
    ss.conn._pane = wrap;
    paint();
    if (!cs.loaded) reload();
  };

  /* 0.4.0 – MCP-szerver mód: a TreeAI saját eszközei külső MCP-kliensből (pl. Claude Desktop).
   * A főfolyamat mcp-server modulja adja az állapotot és a kliens-konfigurációkat. */
  const srvDecisionLabel = (d) => ({ safe: 'biztonságos', self: 'saját ellenőrzés', approved: 'jóváhagyva', denied: 'elutasítva', error: 'hiba' }[d] || d || '');
  const fmtClock = (ts) => { try { return new Date(ts).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch (_) { return ''; } };
  const maskToken = (t) => { const s = String(t || ''); if (!s) return '—'; return s.length <= 8 ? '••••••••' : `${s.slice(0, 4)}••••••••${s.slice(-4)}`; };

  const serverPaneHtml = (st, clientList) => {
    const s = st || {};
    const running = !!s.running;
    const enabled = !!s.enabled;
    const statusCls = running ? 'ok' : (enabled ? 'err' : 'off');
    const statusText = running ? `Fut – ${s.url || ''}` : (enabled ? `Be van jelölve, de nem fut: ${s.lastError || 'indítás közben vagy hiba történt'}` : 'Ki van kapcsolva – a külső MCP-kliensek nem érik el a TreeAI-t.');
    const tools = Array.isArray(s.tools) ? s.tools : [];
    const safeTools = tools.filter((t) => !t.approval);
    const gatedTools = tools.filter((t) => t.approval);
    const logRows = (s.log || []).map((e) => `<tr><td class="num">${esc(fmtClock(e.at))}</td><td><code>${esc(e.tool || '')}</code></td><td>${esc(e.client || '')}</td><td><span class="srv-dec srv-dec-${esc(e.decision || '')}">${esc(srvDecisionLabel(e.decision))}</span></td><td class="num">${esc(String(e.ms || 0))} ms</td><td class="srv-note" title="${esc(e.note || '')}">${esc(String(e.note || '').slice(0, 90))}</td></tr>`).join('');
    const cl = Array.isArray(clientList) ? clientList : [];
    const connectRows = cl.map((c) => `<div class="srv-connect-row" data-client="${esc(c.id)}">
        <div class="srv-connect-info">
          <strong>${esc(c.name)}</strong>
          <span class="srv-connect-state ${c.installed ? 'ok' : 'off'}">${c.installed ? (c.configured ? 'Csatlakoztatva' : 'Megvan a gépen') : 'Nincs meg a gépen'}</span>
          <code class="srv-connect-path">${esc(c.path || '')}</code>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-srv-connect="${esc(c.id)}">${c.configured ? 'Újracsatlakozás' : 'Csatlakozás'}</button>
      </div>`).join('');
    return `
      <div class="srv-card">
        <div class="srv-head">
          <div class="srv-title">${I('monitor', 16)} MCP szerver <span class="srv-state ${statusCls}"><span class="dot"></span>${running ? 'Fut' : (enabled ? 'Nem fut' : 'Kikapcsolva')}</span></div>
          <label class="switch srv-switch" title="MCP szerver be/ki"><input type="checkbox" id="srvEnabled" ${enabled ? 'checked' : ''}><span class="track"></span></label>
        </div>
        <div class="field-hint">A TreeAI saját eszközei (fájlok, képernyő, távoli elérés, előnézet, jegyzetek…) külső MCP-kliensből, például Claude Desktopból. Csak a gépeden (127.0.0.1) figyel, tokennel védve; a kockázatos műveletekhez a TreeAI ablakában kérsz jóváhagyást.</div>
        <div class="srv-status-line">${esc(statusText)}</div>
        ${s.lastError && enabled && !running ? `<div class="srv-error">${esc(s.lastError)}</div>` : ''}
        <div class="srv-row">
          <label for="srvPort">Port</label>
          <input id="srvPort" class="input srv-port" type="number" min="1024" max="65535" step="1" value="${esc(String(s.configuredPort || s.port || 47810))}">
          <button type="button" class="btn btn-primary btn-sm" id="srvApply">${I('check', 13)} Alkalmazás</button>
        </div>
        <div class="srv-row">
          <label>Token</label>
          <code class="srv-token" id="srvTokenMask">${esc(maskToken(s.token))}</code>
          <button type="button" class="btn btn-soft btn-sm" id="srvCopyToken">${I('copy', 13)} Token másolása</button>
          <button type="button" class="btn btn-ghost btn-sm danger-text" id="srvNewToken">${I('refresh', 13)} Új token</button>
        </div>
        <div class="srv-stats">${esc(String(s.toolCount || 0))} eszköz · ${esc(String(s.safeCount || 0))} azonnal, engedély nélkül · ${esc(String(s.approvalCount || 0))} engedélyköteles · ${esc(String((s.stats && s.stats.calls) || 0))} hívás (${esc(String((s.stats && s.stats.approved) || 0))} jóváhagyva, ${esc(String((s.stats && s.stats.denied) || 0))} elutasítva)</div>
      </div>
      <div class="srv-card" id="srvConnectCard">
        <div class="srv-sub">${I('plug', 15)} Egykattintásos csatlakozás</div>
        <div class="field-hint">A TreeAI maga írja be a szerver bejegyzését a kliens beállításfájljába – a meglévő beállítások megmaradnak, írás előtt biztonsági mentés készül. Utána indítsd újra a klienst, és megjelennek a TreeAI eszközei.</div>
        <div class="srv-connect-list">${connectRows || '<div class="field-hint">Nem sikerült beolvasni a kliensek állapotát.</div>'}</div>
        <div id="srvConnectResult" class="srv-connect-result"></div>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('plug', 15)} Kliens-beállítás – HTTP</div>
        <div class="field-hint">Ajánlott: a kliens a helyi HTTP végpontot hívja. Másold be a kliens (pl. Claude Desktop, Cursor, VS Code) MCP-beállításaiba.</div>
        <pre class="srv-code" id="srvCfgHttp">${esc((s.configs && s.configs.http) || '')}</pre>
        <button type="button" class="btn btn-soft btn-sm" id="srvCopyHttp">${I('copy', 13)} HTTP beállítás másolása</button>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('terminal', 15)} Kliens-beállítás – stdio</div>
        <div class="field-hint">Olyan klienshez, amely csak stdio szervert tud indítani. A TreeAI ezt a hidat a saját adatmappájába másolja (<code>mcp/treeai-mcp-stdio.js</code>); a híd a futó TreeAI-hoz kapcsolódik, és ha az app nem fut, egyértelmű hibát ad.</div>
        <pre class="srv-code" id="srvCfgStdio">${esc((s.configs && s.configs.stdio) || '')}</pre>
        <button type="button" class="btn btn-soft btn-sm" id="srvCopyStdio">${I('copy', 13)} stdio beállítás másolása</button>
        <div class="field-hint" style="margin-top:6px">Windows Claude Desktop esetén a beállításfájl: <code>%APPDATA%\\Claude\\claude_desktop_config.json</code> – a fenti <code>mcpServers</code> blokkot kell beletenni, majd újraindítani a klienst.</div>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('shield', 15)} Elérhető eszközök (${esc(String(tools.length))})</div>
        <div class="field-hint">Az engedély nélküliek csak olvasnak vagy előnézetet készítenek. Az engedélykötelesek (${esc(String(gatedTools.length))}) minden hívásnál jóváhagyást kérnek a TreeAI ablakában.</div>
        <div class="srv-tools">
          ${safeTools.map((t) => `<span class="srv-tool" title="${esc(t.description || '')}">${esc(t.name)}</span>`).join('')}
          ${gatedTools.map((t) => `<span class="srv-tool gated" title="Engedélyköteles: ${esc(t.description || '')}">${I('lock', 11)} ${esc(t.name)}</span>`).join('')}
        </div>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('clock', 15)} Legutóbbi hívások</div>
        ${logRows ? `<div class="srv-log-wrap"><table class="srv-log"><thead><tr><th>Idő</th><th>Eszköz</th><th>Kliens</th><th>Döntés</th><th class="num">Időtartam</th><th>Megjegyzés</th></tr></thead><tbody>${logRows}</tbody></table></div>` : `<div class="field-hint">Még nem volt külső MCP-hívás.</div>`}
        <div class="field-hint" style="margin-top:6px">Állapotfájl: <code>${esc(s.infoFile || '')}</code></div>
      </div>`;
  };
  const bindServerPane = (pane, panel, st) => {
    const applyChange = async (fn) => {
      const res = await fn();
      if (res && res.ok === false && res.error) toast(res.error, 'error');
      renderMcpTab(panel);
    };
    const en = $('#srvEnabled', pane);
    if (en) en.addEventListener('change', () => applyChange(() => inv('mcpsrv:set', { enabled: en.checked })));
    const apply = $('#srvApply', pane);
    if (apply) apply.addEventListener('click', () => {
      const p = Number(($('#srvPort', pane) || {}).value);
      if (!Number.isFinite(p) || p < 1024 || p > 65535) { toast('A port 1024 és 65535 közötti szám legyen.', 'error'); return; }
      applyChange(() => inv('mcpsrv:set', { port: Math.round(p) }));
    });
    const ct = $('#srvCopyToken', pane);
    if (ct) ct.addEventListener('click', async () => { await copyText((st && st.token) || ''); toast('A token a vágólapra került.'); });
    const nt = $('#srvNewToken', pane);
    if (nt) nt.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Új token', message: 'Új tokent generálsz? A régi azonnal érvénytelenné válik, a kliensekben az újat kell beírni.', confirmLabel: 'Új token', danger: true });
      if (!ok) return;
      const res = await inv('mcpsrv:newToken');
      if (res && res.ok === false && res.error) toast(res.error, 'error'); else toast('Új token kész – másold be a kliensbe.');
      renderMcpTab(panel);
    });
    const copyBtn = (id, text) => { const b = $(id, pane); if (b) b.addEventListener('click', async () => { await copyText(text || ''); toast('A kliens-beállítás a vágólapra került.'); }); };
    copyBtn('#srvCopyHttp', (st && st.configs && st.configs.http) || '');
    copyBtn('#srvCopyStdio', (st && st.configs && st.configs.stdio) || '');
    // 0.4.1 – egykattintásos csatlakozás: a főfolyamat írja a kliens beállításfájljába.
    pane.querySelectorAll('[data-srv-connect]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.srvConnect;
      const res = await inv('mcpsrv:connect', { client: id });
      const box = $('#srvConnectResult', pane);
      if (res && res.ok) {
        toast(res.message || 'A kliens csatlakoztatva.');
        renderMcpTab(panel);
        const nb = document.querySelector(`[data-srv-connect="${id}"]`);
        if (nb) nb.classList.add('flash');
        return;
      }
      if (box) {
        const cfg = (res && res.config) || '';
        box.innerHTML = `<div class="srv-error">${esc((res && res.error) || 'Nem sikerült a csatlakoztatás.')}</div>`
          + (cfg ? `<div class="field-hint">A beilleszthető bejegyzés (a kliens beállításfájljába, <code>mcpServers</code> alá):</div><pre class="srv-code" id="srvConnectCfg">${esc(cfg)}</pre><button type="button" class="btn btn-soft btn-sm" id="srvConnectCopy">${I('copy', 13)} Bejegyzés másolása</button>` : '');
        const cb = $('#srvConnectCopy', box);
        if (cb) cb.addEventListener('click', async () => { await copyText(cfg); toast('A bejegyzés a vágólapra került.'); });
      }
      toast((res && res.error) || 'Nem sikerült a csatlakoztatás.', 'error');
    }));
  };
  const loadServerPane = async (pane, panel) => {
    if (!pane) return;
    let st = null;
    let clientList = [];
    try { st = await inv('mcpsrv:status'); } catch (_) { st = null; }
    try { const r = await inv('mcpsrv:clients'); clientList = (r && r.clients) || []; } catch (_) { clientList = []; }
    if (!pane.isConnected) return;
    if (!st || st.ok === false) { pane.innerHTML = `<div class="srv-error">Az MCP-szerver állapota nem olvasható: ${esc((st && st.error) || 'ismeretlen hiba')}</div>`; return; }
    ss.srv = st;
    pane.innerHTML = serverPaneHtml(st, clientList);
    bindServerPane(pane, panel, st);
  };

  /* 0.4.0 – Bővítmény fül: a böngésző-kiterjesztés fogadó végpontja (port, token, útmutató, utolsó tartalom). */
  const extPaneHtml = (st) => {
    const s = st || {};
    const running = !!s.running;
    const enabled = !!s.enabled;
    const statusCls = running ? 'ok' : (enabled ? 'err' : 'off');
    const statusText = running ? `Fut – ${s.url || ''}` : (enabled ? `Be van jelölve, de nem fut: ${s.lastError || 'indítás közben vagy hiba történt'}` : 'Ki van kapcsolva – a bővítmény nem tud tartalmat küldeni.');
    const logRows = (s.log || []).map((e) => `<tr><td class="num">${esc(fmtClock(e.at))}</td><td>${esc(e.mode === 'selection' ? 'kijelölés' : (e.mode === 'link' ? 'hivatkozás' : 'oldal'))}</td><td class="srv-note" title="${esc(e.title || '')}">${esc(String(e.title || '').slice(0, 80))}</td><td class="srv-note" title="${esc(e.url || '')}">${esc(String(e.url || '').slice(0, 70))}</td></tr>`).join('');
    return `
      <div class="srv-card">
        <div class="srv-head">
          <div class="srv-title">${I('puzzle', 16)} Böngésző-kiterjesztés <span class="srv-state ${statusCls}"><span class="dot"></span>${running ? 'Fut' : (enabled ? 'Nem fut' : 'Kikapcsolva')}</span></div>
          <label class="switch srv-switch" title="Fogadó végpont be/ki"><input type="checkbox" id="extEnabled" ${enabled ? 'checked' : ''}><span class="track"></span></label>
        </div>
        <div class="field-hint">A Chrome/Edge kiterjesztés (Manifest V3) a megnyitott oldalt vagy a kijelölt szöveget egy kattintással a TreeBit chatjébe küldi. A végpont csak a gépeden (127.0.0.1) figyel, és minden küldéshez token kell.</div>
        <div class="srv-status-line">${esc(statusText)}</div>
        ${s.lastError && enabled && !running ? `<div class="srv-error">${esc(s.lastError)}</div>` : ''}
        <div class="srv-row">
          <label for="extPort">Port</label>
          <input id="extPort" class="input srv-port" type="number" min="1024" max="65535" step="1" value="${esc(String(s.configuredPort || s.port || 47820))}">
          <button type="button" class="btn btn-primary btn-sm" id="extApply">${I('check', 13)} Alkalmazás</button>
        </div>
        <div class="srv-row">
          <label>Token</label>
          <code class="srv-token" id="extTokenMask">${esc(maskToken(s.token))}</code>
          <button type="button" class="btn btn-soft btn-sm" id="extCopyToken">${I('copy', 13)} Token másolása</button>
          <button type="button" class="btn btn-ghost btn-sm danger-text" id="extNewToken">${I('refresh', 13)} Új token</button>
        </div>
        <div class="srv-stats">${esc(String((s.stats && s.stats.received) || 0))} fogadott tartalom · ${esc(String((s.stats && s.stats.rejected) || 0))} elutasított kérés (rossz token)</div>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('puzzle', 15)} Betöltés a böngészőbe</div>
        <div class="srv-row">
          <button type="button" class="btn btn-primary btn-sm" id="extDownloadZip">${I('download', 13)} Bővítmény letöltése (.zip)</button>
          <button type="button" class="btn btn-soft btn-sm" id="extOpenFolder">${I('folderOpen', 13)} Kiterjesztés mappájának megnyitása</button>
        </div>
        <div class="field-hint" id="extPackInfo">A zip a letöltések mappába kerül (kicsomagolva bármelyik böngészőbe betölthető). A mappa gomb egy előkészített mappát nyit meg, amit a böngésző „Csomagolatlan kiterjesztés betöltése” gombjával közvetlenül ki tudsz választani.</div>
        <ol class="srv-steps">
          <li><b>Microsoft Edge – ingyenes áruház:</b> az Edge Add-ons áruházban a „TreeAI – oldal és kijelölés küldése” kiterjesztés telepítése egy kattintás (keresés: <code>edge://extensions</code> › Áruház). Ha még nincs fent, a lentebbi fejlesztői mód is működik.</li>
          <li><b>Edge fejlesztői mód:</b> nyisd meg az <code>edge://extensions</code> oldalt, kapcsold be a <b>Fejlesztői mód</b> kapcsolót, kattints a <b>Csomagolatlan kiterjesztés betöltése</b> gombra, és válaszd ki a „Kiterjesztés mappájának megnyitása” gombbal megnyitott mappát (vagy a letöltött zip kicsomagolt mappáját).</li>
          <li><b>Chrome:</b> vagy engedélyezd az Edge áruházat (<code>chrome://extensions</code> › Fejlesztői mód › „Engedélyezés más áruházakból”, majd telepítsd az Edge Add-ons oldalról), vagy nyisd meg a <code>chrome://extensions</code> oldalt, kapcsold be a <b>Fejlesztői mód</b> kapcsolót, és a <b>Csomagolatlan kiterjesztés betöltése</b> gombbal válaszd ki ugyanazt a mappát. A Chrome a saját áruházon kívüli kiterjesztés betöltését mindig külön engedélykéréssel erősíti meg – ez a böngésző védelme, ezt a felhasználónak kell jóváhagynia.</li>
          <li>Kattints a kiterjesztés ikonjára, nyisd le a <b>Beállítások (port és token)</b> részt, illeszd be ide a portot (${esc(String(s.configuredPort || s.port || 47820))}) és a fenti tokent, majd <b>Mentés</b>.</li>
          <li>Ezután az <b>Oldal küldése</b> vagy a <b>Kijelölés küldése</b> gombbal (vagy jobb klikk menüből, illetve Alt+Shift+1 / Alt+Shift+2 billentyűvel) a tartalom a TreeBit beírómezőjébe kerül.</li>
        </ol>
        <div class="field-hint">Ha a TreeAI épp nem fut, a kiterjesztés ezt írja ki, és piros „!” jelzést tesz az ikonjára. Részletes útmutató képernyőképekkel: a TreeAI README „Bővítmény betöltése a böngészőbe” szakasza.</div>
      </div>
      <div class="srv-card">
        <div class="srv-sub">${I('clock', 15)} Legutóbb fogadott tartalom</div>
        ${s.last ? `<div class="srv-last"><span class="srv-last-mode">${esc(s.last.mode === 'selection' ? 'Kijelölés' : (s.last.mode === 'link' ? 'Hivatkozás' : 'Oldal'))}</span> <b>${esc(s.last.title || '(nincs cím)')}</b><div class="srv-note-full">${esc(s.last.url || '')}</div></div>` : `<div class="field-hint">Még nem érkezett tartalom a bővítményből.</div>`}
        ${logRows ? `<div class="srv-log-wrap"><table class="srv-log"><thead><tr><th>Idő</th><th>Mód</th><th>Cím</th><th>URL</th></tr></thead><tbody>${logRows}</tbody></table></div>` : ''}
      </div>`;
  };
  const bindExtPane = (pane, panel, st) => {
    const applyChange = async (fn) => {
      const res = await fn();
      if (res && res.ok === false && res.error) toast(res.error, 'error');
      renderExtensionTab(panel);
    };
    const en = $('#extEnabled', pane);
    if (en) en.addEventListener('change', () => applyChange(() => inv('extsrv:set', { enabled: en.checked })));
    const apply = $('#extApply', pane);
    if (apply) apply.addEventListener('click', () => {
      const p = Number(($('#extPort', pane) || {}).value);
      if (!Number.isFinite(p) || p < 1024 || p > 65535) { toast('A port 1024 és 65535 közötti szám legyen.', 'error'); return; }
      applyChange(() => inv('extsrv:set', { port: Math.round(p) }));
    });
    const ct = $('#extCopyToken', pane);
    if (ct) ct.addEventListener('click', async () => { await copyText((st && st.token) || ''); toast('A token a vágólapra került.'); });
    const nt = $('#extNewToken', pane);
    if (nt) nt.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Új token', message: 'Új tokent generálsz a böngésző-kiterjesztéshez? A régit a kiterjesztés beállításaiban le kell cserélni.', confirmLabel: 'Új token', danger: true });
      if (!ok) return;
      const res = await inv('extsrv:newToken');
      if (res && res.ok === false && res.error) toast(res.error, 'error'); else toast('Új token kész – írd be a kiterjesztés beállításaiba.');
      renderExtensionTab(panel);
    });
    // 0.4.1 – a kiterjesztés egy kattintással: zip letöltése, mappa megnyitása.
    const dz = $('#extDownloadZip', pane);
    if (dz) dz.addEventListener('click', async () => {
      dz.disabled = true;
      const res = await inv('extsrv:downloadZip');
      dz.disabled = false;
      if (!res || res.canceled) return;
      if (!res.ok) { toast((res && res.error) || 'A zip nem készíthető el.', 'error'); return; }
      const info = $('#extPackInfo', pane);
      if (info) info.innerHTML = `A bővítmény mentve: <code>${esc(res.path || '')}</code> (${esc(String(res.files || 0))} fájl, ${esc(String(Math.round((res.size || 0) / 1024)))} kB). Csomagold ki, majd töltsd be a böngészőben.`;
      toast('A bővítmény zip elmentve.');
    });
    const of = $('#extOpenFolder', pane);
    if (of) of.addEventListener('click', async () => {
      const res = await inv('extsrv:openFolder');
      if (res && res.ok) {
        const info = $('#extPackInfo', pane);
        if (info) info.innerHTML = `A kiterjesztés mappája megnyitva: <code>${esc(res.dir || '')}</code>. A böngészőben a „Csomagolatlan kiterjesztés betöltése” gombbal ezt a mappát válaszd ki.`;
        toast('A kiterjesztés mappája megnyitva.');
      } else toast((res && res.error) || 'A mappa nem nyitható meg.', 'error');
    });
  };
  const loadExtPane = async (pane, panel) => {
    if (!pane) return;
    let st = null;
    try { st = await inv('extsrv:status'); } catch (_) { st = null; }
    if (!pane.isConnected) return;
    if (!st || st.ok === false) { pane.innerHTML = `<div class="srv-error">A bővítmény-végpont állapota nem olvasható: ${esc((st && st.error) || 'ismeretlen hiba')}</div>`; return; }
    ss.ext = st;
    pane.innerHTML = extPaneHtml(st);
    bindExtPane(pane, panel, st);
  };
  const renderExtensionTab = (panel) => {
    panel.innerHTML = `
      <div class="modal-section">Bővítmény</div>
      <div class="field-hint" style="margin:-2px 0 10px">Böngésző-kiterjesztés (Chrome/Edge): a megnyitott oldal vagy a kijelölt szöveg egy kattintással a TreeBit chatjébe.</div>
      <div id="extPane"><div class="field-hint">Állapot betöltése…</div></div>`;
    loadExtPane($('#extPane', panel), panel);
  };

  const renderMcpTab = (panel) => {
    const servers = (state.mcp && state.mcp.servers) || [];
    const ed = ss.mcpEditing;
    const view = ['local', 'server'].includes(ss.conn.view) ? ss.conn.view : 'connectors';
    const connTotal = (ss.conn.stats && ss.conn.stats.total) || '…';
    const switchHtml = `
      <div class="mcp-views" role="tablist" aria-label="MCP nézetek">
        <button type="button" role="tab" aria-selected="${view === 'connectors'}" class="mcp-view ${view === 'connectors' ? 'active' : ''}" data-mcp-view="connectors">${I('plug', 13)} Connectors <span class="mcp-view-count">${esc(String(connTotal))}</span></button>
        <button type="button" role="tab" aria-selected="${view === 'local'}" class="mcp-view ${view === 'local' ? 'active' : ''}" data-mcp-view="local">${I('terminal', 13)} Helyi és egyéni szerverek <span class="mcp-view-count">${esc(String(servers.length))}</span></button>
        <button type="button" role="tab" aria-selected="${view === 'server'}" class="mcp-view ${view === 'server' ? 'active' : ''}" data-mcp-view="server">${I('monitor', 13)} MCP szerver <span class="mcp-view-count">${esc(String((ss.srv && ss.srv.toolCount) || '…'))}</span></button>
      </div>`;
    const bindViews = () => {
      panel.querySelectorAll('[data-mcp-view]').forEach((b) => b.addEventListener('click', () => {
        if (ss.conn.view === b.dataset.mcpView) return;
        ss.conn.view = ['local', 'server'].includes(b.dataset.mcpView) ? b.dataset.mcpView : 'connectors';
        ss.mcpEditing = null;
        renderMcpTab(panel);
      }));
    };
    if (view === 'connectors') {
      panel.innerHTML = `${switchHtml}<div id="connPane"></div>`;
      bindViews();
      renderConnectors($('#connPane', panel), panel);
      return;
    }
    if (view === 'server') {
      panel.innerHTML = `${switchHtml}<div id="srvPane"><div class="field-hint">Állapot betöltése…</div></div>`;
      bindViews();
      loadServerPane($('#srvPane', panel), panel);
      return;
    }
    const hasSecret = !!(ed && ed.authInfo && ed.authInfo.hasClientSecret);
    const hasApiKey = !!(ed && ed.authInfo && ed.authInfo.hasApiKey);
    const authType = (ed && ed.authType) || 'none';
    // Beépített Google kliens: ha elérhető, a saját kliens mezői csak akkor jelennek meg, ha a felhasználó kéri.
    const builtinAvail = !!(ed && ed.authInfo && ed.authInfo.builtinAvailable);
    const useOwnClient = !!(ed && ed.oauth && ed.oauth.useOwnClient);
    const showClientFields = !builtinAvail || useOwnClient;
    const editor = ed ? `
      <div class="mcp-editor">
        <div class="mcp-editor-head">${ed.id ? 'MCP szerver szerkesztése' : 'Új MCP szerver hozzáadása'}</div>
        ${ed.notice ? `<div class="mcp-notice">${I('info', 14)} <span>${esc(ed.notice)}</span></div>` : ''}
        <div class="field"><label for="mcpName">Név</label><input id="mcpName" class="input" type="text" value="${esc(ed.name || '')}" placeholder="pl. Fájlrendszer, GitHub, Időjárás"></div>
        <div class="field"><label for="mcpTransport">Kapcsolat típusa</label>
          <select id="mcpTransport" class="input">
            <option value="stdio" ${ed.transport === 'stdio' ? 'selected' : ''}>stdio – helyi folyamat (ajánlott)</option>
            <option value="http" ${ed.transport === 'http' ? 'selected' : ''}>Streamable HTTP – távoli szerver</option>
            <option value="sse" ${ed.transport === 'sse' ? 'selected' : ''}>SSE – távoli szerver (régi)</option>
          </select></div>
        ${ed.transport === 'stdio' ? `
          <div class="field"><label for="mcpCommand">Indító parancs</label><input id="mcpCommand" class="input" type="text" value="${esc(ed.command || '')}" placeholder="npx  vagy  node  vagy  python"></div>
          <div class="field"><label for="mcpArgs">Argumentumok <span class="hint">soronként egy</span></label><textarea id="mcpArgs" class="input" rows="3" placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;C:\\TreeAI-Data">${esc((ed.args || []).join('\n'))}</textarea></div>
          <div class="field"><label for="mcpEnv">Környezeti változók <span class="hint">soronként KEY=ÉRTÉK</span></label><textarea id="mcpEnv" class="input" rows="2" placeholder="API_KEY=...">${esc(formatKeyValues(ed.env))}</textarea></div>
        ` : `
          <div class="field"><label for="mcpUrl">Szerver URL</label><input id="mcpUrl" class="input" type="text" value="${esc(ed.url || '')}" placeholder="https://example.com/mcp"></div>
          <div class="field"><label for="mcpAuthType">Hitelesítés</label>
            <select id="mcpAuthType" class="input">
              <option value="none" ${authType === 'none' ? 'selected' : ''}>Nincs (nyilvános szerver)</option>
              <option value="oauth" ${authType === 'oauth' ? 'selected' : ''}>OAuth 2.1 – bejelentkezés a böngészőben</option>
              <option value="apikey" ${authType === 'apikey' ? 'selected' : ''}>API-kulcs</option>
            </select></div>
          ${authType === 'oauth' ? `
            ${builtinAvail ? `
            <div class="mcp-notice builtin">${I('check', 14)} <span><strong>Beépített Google kliens</strong> – ehhez a Google-szolgáltatáshoz a TreeAI saját Google OAuth kliense van beépítve: a bejelentkezéshez nem kell saját kliens-azonosító. A kért jogosultsági körök a katalógusból jönnek, a visszatérési cím a szokásos <code>http://127.0.0.1:&lt;port&gt;/callback</code>.</span></div>
            <label class="check" style="margin:6px 0"><input type="checkbox" id="mcpUseOwnClient" ${useOwnClient ? 'checked' : ''}><span>Saját kliens-azonosító használata a beépített helyett</span></label>` : ''}
            ${showClientFields ? `
            <label class="check" style="margin:6px 0"><input type="checkbox" id="mcpUseDcr" ${(ed.oauth && ed.oauth.useDcr !== false) ? 'checked' : ''}><span>Automatikus kliensregisztráció (DCR) – ha a szolgáltatás támogatja</span></label>
            <div class="field"><label for="mcpClientId">Kliens-azonosító <span class="hint">saját OAuth alkalmazásból (opcionális, ha van DCR)</span></label><input id="mcpClientId" class="input" type="text" value="${esc((ed.oauth && ed.oauth.clientId) || '')}" placeholder="pl. 1234567890-abc.apps.googleusercontent.com" autocomplete="off" spellcheck="false"></div>
            <div class="field"><label for="mcpClientSecret">Kliens-titok <span class="hint">${hasSecret ? 'mentve van – hagyd üresen, ha nem változik' : 'a titkosított tárolóba kerül'}</span></label><input id="mcpClientSecret" class="input" type="password" value="" placeholder="${hasSecret ? '•••••••• (mentve)' : 'opcionális'}" autocomplete="off"></div>
            <div class="field"><label for="mcpIssuer">Kibocsátó (issuer) <span class="hint">opcionális – a szerver metadata-ja alapján automatikus</span></label><input id="mcpIssuer" class="input" type="text" value="${esc((ed.oauth && ed.oauth.issuer) || '')}" placeholder="https://accounts.google.com" autocomplete="off" spellcheck="false"></div>
            <div class="field"><label for="mcpScope">Jogosultsági körök (scope) <span class="hint">opcionális, szóközzel</span></label><input id="mcpScope" class="input" type="text" value="${esc((ed.oauth && ed.oauth.scope) || '')}" placeholder="a szerver alapértelmezett körei" autocomplete="off" spellcheck="false"></div>
            ` : ''}
          ` : ''}
          ${authType === 'apikey' ? `
            <div class="field"><label for="mcpApiKey">API-kulcs <span class="hint">${hasApiKey ? 'mentve van – hagyd üresen, ha nem változik' : 'a titkosított tárolóba kerül'}</span></label><input id="mcpApiKey" class="input" type="password" value="" placeholder="${hasApiKey ? '•••••••• (mentve)' : 'pl. sk-…'}" autocomplete="off"></div>
            <div class="field-row">
              <div class="field"><label for="mcpApiKeyHeader">Fejléc neve</label><input id="mcpApiKeyHeader" class="input" type="text" value="${esc(ed.apiKeyHeader || 'Authorization')}" placeholder="Authorization"></div>
              <div class="field"><label for="mcpApiKeyPrefix">Előtag <span class="hint">a kulcs elé</span></label><input id="mcpApiKeyPrefix" class="input" type="text" value="${esc(ed.apiKeyPrefix === undefined ? 'Bearer ' : ed.apiKeyPrefix)}" placeholder="Bearer "></div>
            </div>
          ` : ''}
          <div class="field"><label for="mcpHeaders">További fejlécek <span class="hint">soronként KEY=ÉRTÉK (opcionális)</span></label><textarea id="mcpHeaders" class="input" rows="2">${esc(formatKeyValues(ed.headers))}</textarea></div>
        `}
        <label class="check" style="margin:8px 0"><input type="checkbox" id="mcpEnabled" ${ed.enabled !== false ? 'checked' : ''}><span>Engedélyezve (csatlakozzon automatikusan)</span></label>
        <div class="mcp-editor-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="mcpCancelBtn">Mégse</button>
          <button type="button" class="btn btn-primary btn-sm" id="mcpSaveBtn">${I('check', 13)} ${ed.id ? 'Módosítások mentése' : 'Hozzáadás és csatlakozás'}</button>
        </div>
        <p class="hint" style="margin-top:8px">A stdio szervereket a TreeAI a gépeden indítja el. Példa: <code>npx -y @modelcontextprotocol/server-filesystem C:\\TreeAI-Data</code>. Távoli szervernél a titkok (API-kulcs, kliens-titok, tokenek) a titkosított tárolóba kerülnek. Minden eszközhívást jóváhagyással engedélyezel a csevegésben.</p>
      </div>` : '';
    panel.innerHTML = `${switchHtml}
      <div class="modal-section" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        <span>Helyi és egyéni MCP szerverek</span>
        <button type="button" class="btn btn-primary btn-sm" id="mcpAddBtn">${I('plus', 13)} Új szerver</button>
      </div>
      <p class="hint" style="margin-bottom:10px">Csatlakoztass saját vagy helyi Model Context Protocol szervereket (stdio, HTTP vagy SSE), illetve írd felül egy Connectors-bejegyzés beállításait (pl. saját kliens-azonosító). Az eszközeiket minden ügynök használhatja, híváskor jóváhagyást kérve.</p>
      ${editor}
      <div class="mcp-list">
        ${servers.length ? servers.map((s) => {
          const meta = mcpStatusMeta(s.status);
          return `<div class="mcp-card">
            <div class="mcp-card-head">
              <div class="grow">
                <div class="mcp-card-name">${esc(s.name)} <span class="badge">${esc(s.transport)}</span> ${s.authType && s.authType !== 'none' ? `<span class="badge">${esc(s.authType === 'oauth' ? 'OAuth' : 'API-kulcs')}</span>` : ''} ${(s.auth && s.auth.usingBuiltin) ? '<span class="badge" title="A bejelentkezés a TreeAI beépített Google kliensével történt">Beépített Google kliens</span>' : ''} <span class="mcp-status ${meta.cls}">${esc(meta.label)}</span></div>
                <div class="mcp-card-sub">${esc(s.transport === 'stdio' ? [s.command, ...(s.args || [])].join(' ') : s.url)}</div>
              </div>
              <label class="check mcp-toggle" title="Engedélyezés"><input type="checkbox" data-mcp-toggle="${esc(s.id)}" ${s.enabled ? 'checked' : ''}></label>
            </div>
            ${s.error ? `<pre class="mcp-error">${esc(String(s.error).slice(0, 600))}</pre>` : ''}
            ${s.tools && s.tools.length ? `<div class="mcp-tools">${s.tools.map((t) => `<span class="mcp-tool" title="${esc(t.description || '')}">${esc(t.name)}</span>`).join('')}</div>` : `<div class="hint">${s.status === 'connected' ? 'Nincs felfedezett eszköz.' : 'Csatlakozás után itt jelennek meg az eszközök.'}</div>`}
            <div class="mcp-card-actions">
              ${s.status === 'connected' ? `<button type="button" class="btn btn-ghost btn-sm" data-mcp-disconnect="${esc(s.id)}">Lecsatlakozás</button>` : `<button type="button" class="btn btn-ghost btn-sm" data-mcp-reconnect="${esc(s.id)}">${I('refresh', 13)} Csatlakozás</button>`}
              ${s.authType === 'oauth' ? `<button type="button" class="btn btn-ghost btn-sm" data-mcp-login="${esc(s.id)}">${I('lock', 13)} Bejelentkezés</button>` : ''}
              ${s.authType === 'oauth' && (s.auth && s.auth.hasToken) ? `<button type="button" class="btn btn-ghost btn-sm" data-mcp-logout="${esc(s.id)}">${I('x', 13)} Kijelentkezés</button>` : ''}
              <button type="button" class="btn btn-ghost btn-sm" data-mcp-edit="${esc(s.id)}">${I('edit', 13)} Szerkesztés</button>
              <button type="button" class="btn btn-ghost btn-sm danger-text" data-mcp-delete="${esc(s.id)}">${I('trash', 13)} Törlés</button>
            </div>
          </div>`;
        }).join('') : `<div class="empty-note">Még nincs MCP szerver. A Connectors nézetben válassz egy távoli alkalmazást, vagy kattints az „Új szerver” gombra.</div>`}
      </div>`;
    bindViews();
    const collectEditor = () => {
      if (!ss.mcpEditing) return;
      const tr = $('#mcpTransport', panel);
      if (tr) ss.mcpEditing.transport = tr.value;
      const get = (id) => { const el = $(id, panel); return el ? el.value : undefined; };
      if (get('#mcpName') !== undefined) ss.mcpEditing.name = get('#mcpName').trim();
      if (get('#mcpCommand') !== undefined) ss.mcpEditing.command = get('#mcpCommand').trim();
      if (get('#mcpArgs') !== undefined) ss.mcpEditing.args = get('#mcpArgs').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (get('#mcpEnv') !== undefined) ss.mcpEditing.env = parseKeyValues(get('#mcpEnv'));
      if (get('#mcpUrl') !== undefined) ss.mcpEditing.url = get('#mcpUrl').trim();
      if (get('#mcpHeaders') !== undefined) ss.mcpEditing.headers = parseKeyValues(get('#mcpHeaders'));
      const at = $('#mcpAuthType', panel); if (at) ss.mcpEditing.authType = at.value;
      if (ss.mcpEditing.transport !== 'stdio' && ss.mcpEditing.authType === 'oauth') {
        ss.mcpEditing.oauth = ss.mcpEditing.oauth || {};
        const own = $('#mcpUseOwnClient', panel); if (own) ss.mcpEditing.oauth.useOwnClient = own.checked;
        const dcr = $('#mcpUseDcr', panel); if (dcr) ss.mcpEditing.oauth.useDcr = dcr.checked;
        const cid = $('#mcpClientId', panel); if (cid) ss.mcpEditing.oauth.clientId = cid.value.trim();
        const cs2 = $('#mcpClientSecret', panel); if (cs2 && cs2.value.trim()) ss.mcpEditing.oauth.clientSecret = cs2.value.trim();
        const iss = $('#mcpIssuer', panel); if (iss) ss.mcpEditing.oauth.issuer = iss.value.trim();
        const scp = $('#mcpScope', panel); if (scp) ss.mcpEditing.oauth.scope = scp.value.trim();
      }
      if (ss.mcpEditing.transport !== 'stdio' && ss.mcpEditing.authType === 'apikey') {
        const ak = $('#mcpApiKey', panel); if (ak && ak.value.trim()) ss.mcpEditing.apiKey = ak.value.trim();
        const hd = $('#mcpApiKeyHeader', panel); if (hd) ss.mcpEditing.apiKeyHeader = hd.value.trim() || 'Authorization';
        const pf = $('#mcpApiKeyPrefix', panel); if (pf) ss.mcpEditing.apiKeyPrefix = pf.value;
      }
      const en = $('#mcpEnabled', panel); if (en) ss.mcpEditing.enabled = en.checked;
    };

    const addBtn = $('#mcpAddBtn', panel);
    if (addBtn) addBtn.addEventListener('click', () => {
      ss.mcpEditing = { name: '', transport: 'stdio', command: '', args: [], env: {}, url: '', headers: {}, enabled: true, authType: 'none', oauth: { clientId: '', issuer: '', scope: '', useDcr: true, clientSecret: '', useOwnClient: false }, builtinClient: '', apiKey: '', apiKeyHeader: 'Authorization', apiKeyPrefix: 'Bearer ', authInfo: {} };
      renderMcpTab(panel);
    });
    const trSel = $('#mcpTransport', panel);
    if (trSel) trSel.addEventListener('change', () => { collectEditor(); ss.mcpEditing.transport = trSel.value; renderMcpTab(panel); });
    const atSel = $('#mcpAuthType', panel);
    if (atSel) atSel.addEventListener('change', () => { collectEditor(); ss.mcpEditing.authType = atSel.value; renderMcpTab(panel); });
    const ownCb = $('#mcpUseOwnClient', panel);
    if (ownCb) ownCb.addEventListener('change', () => { collectEditor(); renderMcpTab(panel); });
    const cancel = $('#mcpCancelBtn', panel);
    if (cancel) cancel.addEventListener('click', () => { ss.mcpEditing = null; renderMcpTab(panel); });
    const save = $('#mcpSaveBtn', panel);
    if (save) save.addEventListener('click', async () => {
      collectEditor();
      const d = ss.mcpEditing;
      if (!d.name) { toast('Adj nevet az MCP szervernek.', 'error'); return; }
      if (d.transport === 'stdio' && !d.command) { toast('Add meg az indító parancsot.', 'error'); return; }
      if (d.transport !== 'stdio' && !/^https?:\/\//i.test(d.url || '')) { toast('Adj meg egy http(s) URL-t.', 'error'); return; }
      save.disabled = true;
      const payload = { ...d };
      delete payload.authInfo; delete payload.notice;
      if (payload.transport === 'stdio') { payload.authType = 'none'; delete payload.oauth; delete payload.apiKey; }
      const res = d.id ? await inv('mcp:update', { id: d.id, patch: payload }) : await inv('mcp:add', payload);
      save.disabled = false;
      if (!res.ok) { toast(res.error || 'Nem sikerült menteni az MCP szervert.', 'error'); return; }
      if (res.state) state.mcp = res.state;
      ss.mcpEditing = null;
      toast('MCP szerver mentve.');
      if (d.authType === 'oauth' && d.id) {
        const r2 = await inv('mcp:login', d.id);
        if (r2 && r2.state) state.mcp = r2.state;
        if (r2 && r2.ok) toast('Sikeres bejelentkezés.');
        else if (r2 && r2.code !== 'cancelled') toast(r2.error || 'A bejelentkezés nem sikerült.', 'error');
      }
      renderMcpTab(panel);
    });
    panel.querySelectorAll('[data-mcp-reconnect]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Csatlakozás…';
      const res = await inv('mcp:reconnect', b.dataset.mcpReconnect);
      if (res.state) state.mcp = res.state;
      if (!res.ok) toast(res.error || 'A csatlakozás nem sikerült.', 'error');
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-disconnect]').forEach((b) => b.addEventListener('click', async () => {
      const res = await inv('mcp:disconnect', b.dataset.mcpDisconnect);
      if (res.state) state.mcp = res.state;
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-login]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Bejelentkezés…';
      const res = await inv('mcp:login', b.dataset.mcpLogin);
      if (res && res.state) state.mcp = res.state;
      if (!res || !res.ok) {
        if (res && res.code !== 'cancelled') toast(res.error || 'A bejelentkezés nem sikerült.', 'error');
        else toast('A bejelentkezés megszakítva.');
      } else toast('Sikeres bejelentkezés.');
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-logout]').forEach((b) => b.addEventListener('click', async () => {
      const res = await inv('mcp:logout', b.dataset.mcpLogout);
      if (res && res.state) state.mcp = res.state;
      toast('Kijelentkezve.');
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-edit]').forEach((b) => b.addEventListener('click', () => {
      const s = servers.find((x) => x.id === b.dataset.mcpEdit); if (!s) return;
      ss.mcpEditing = {
        id: s.id, name: s.name, transport: s.transport, command: s.command, args: [...(s.args || [])], env: { ...(s.env || {}) },
        url: s.url, headers: { ...(s.headers || {}) }, enabled: s.enabled, authType: s.authType || 'none',
        oauth: { clientId: (s.oauth && s.oauth.clientId) || '', issuer: (s.oauth && s.oauth.issuer) || '', scope: (s.oauth && s.oauth.scope) || '', useDcr: !(s.oauth && s.oauth.useDcr === false), clientSecret: '', useOwnClient: !!(s.oauth && s.oauth.useOwnClient) },
        builtinClient: s.builtinClient || '',
        apiKey: '', apiKeyHeader: s.apiKeyHeader || 'Authorization', apiKeyPrefix: s.apiKeyPrefix === undefined ? 'Bearer ' : s.apiKeyPrefix,
        authInfo: s.auth || {}, notice: '', connectorId: s.connectorId || ''
      };
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-delete]').forEach((b) => b.addEventListener('click', async () => {
      const s = servers.find((x) => x.id === b.dataset.mcpDelete); if (!s) return;
      const ok = await confirmDialog({ title: 'MCP szerver törlése', message: `Biztosan törlöd a(z) „${s.name}” MCP szervert?`, confirmLabel: 'Törlés', danger: true });
      if (!ok) return;
      const res = await inv('mcp:delete', s.id);
      if (res.state) state.mcp = res.state;
      toast('MCP szerver törölve.');
      renderMcpTab(panel);
    }));
    panel.querySelectorAll('[data-mcp-toggle]').forEach((c) => c.addEventListener('change', async () => {
      const res = await inv('mcp:update', { id: c.dataset.mcpToggle, patch: { enabled: c.checked } });
      if (res.state) state.mcp = res.state;
      renderMcpTab(panel);
    }));
    renderMcpCatalog(panel, renderMcpTab);
  };
  /* 0.3.1: Viselkedés – terv mód, értesítés (be/ki, hang), havi költségkeret kihasználtsággal és havi bontással. */
  const renderBehaviorTab = (panel) => {
    const b = state.budget || { limitUsd: 0, spentUsd: 0, pct: 0, level: 'none', byMonth: [], monthLabel: '', messages: 0, tokens: 0, unknownPrice: 0 };
    const pct = Math.max(0, Math.min(100, Math.round(Number(b.pct) || 0)));
    const barCls = b.level === 'over' ? 'over' : b.level === 'warn' ? 'warn' : 'ok';
    const rows = (b.byMonth || []).map((m) => `<tr><td>${esc(m.label || m.month)}</td><td class="num">${esc(fmtUsd(m.usd))}</td><td class="num">${fmtInt(m.messages)}</td><td class="num">${fmtInt(m.tokens)}</td></tr>`).join('');
    const limitNote = b.limitUsd > 0
      ? (b.level === 'over' ? 'A keretet elérted – 100%-os jelzés ment (értesítés és a fejléc jelzője).' : (b.level === 'warn' ? 'A keret 80%-a felett jársz – figyelmeztető jelzés ment.' : 'A keret kihasználtsága rendben.'))
      : 'Adj meg havi limitet, és 80% és 100% elérésénél jelez (értesítés + jelzés a fejlécben).';
    const opt = (v, label) => `<option value="${v}" ${ss.beh.planMode === v ? 'selected' : ''}>${label}</option>`;
    panel.innerHTML = `
      <div class="modal-section">Viselkedés</div>
      <div class="field-hint" style="margin:-2px 0 10px">Terv mód, értesítések és a havi költségkeret.</div>
      <div class="beh-section">
        <div class="beh-title">${I('plan', 15)} Terv mód</div>
        <div class="field"><label for="setPlanMode">Mikor mutasson tervet a munka előtt?</label>
          <select id="setPlanMode" class="input">
            ${opt('auto', 'Automatikus – csak a nagyobb, több lépéses kéréseknél')}
            ${opt('always', 'Mindig – minden kérésnél tervet kérsz jóváhagyásra')}
            ${opt('off', 'Kikapcsolva – rögtön dolgozik (kifejezett „terv” kérésre még mutathat)')}
          </select>
          <div class="field-hint">A beírómező melletti „Terv mód” gombbal beszélgetésenként is átkapcsolható. A terv kártyáján a „Terv jóváhagyása”, „Módosítom” vagy „Mégse” közül választhatsz; csak jóváhagyás után indul a munka.</div>
        </div>
        <label class="switch beh-switch" style="margin-top:10px"><input type="checkbox" id="setJustDo" ${ss.beh.justDo ? 'checked' : ''}><span class="track"></span><span>„Ne kérdezz, csak csináld” mód – terv és jóváhagyás nélkül kezd dolgozni</span></label>
        <div class="field-hint">Ilyenkor a TreeBit/TreeByte rögtön nekilát, kivéve a fizetést, a titkos adatokat és a rendszerparancsokat: azok előtt továbbra is jóváhagyást kér. A beírómező melletti „Csak csináld” gombbal beszélgetésenként is bekapcsolható.</div>
      </div>
      <div class="beh-section">
        <div class="beh-title">${I('brain', 15)} Hosszú távú memória</div>
        <label class="switch beh-switch"><input type="checkbox" id="setMemoryAuto" ${ss.beh.memoryAuto ? 'checked' : ''}><span class="track"></span><span>Automatikus megjegyzés: a beszélgetésből kiemeli a tartós tényeket</span></label>
        <div class="field-hint">A megjegyzések a közös memóriába kerülnek, és minden TreeBit és TreeByte látja őket. A memóriát az ügynöklistában a „Memória” gombbal szerkesztheted, törölheted vagy bővítheted; a szinkron a lenti Chat- és beállítás-szinkronnál kapcsolható.</div>
      </div>
      <div class="beh-section">
        <div class="beh-title">${I('bell', 15)} Értesítés</div>
        <label class="switch beh-switch"><input type="checkbox" id="setNotifEnabled" ${ss.beh.notifEnabled ? 'checked' : ''}><span class="track"></span><span>Értesítés, ha egy háttérfeladat kész, megszakad vagy segítséget kér</span></label>
        <label class="switch beh-switch"><input type="checkbox" id="setNotifSound" ${ss.beh.notifSound ? 'checked' : ''}><span class="track"></span><span>Hang az értesítésnél</span></label>
        <div class="field-hint">Rendszerszintű értesítés (Windowson az értesítési központban is megjelenik). Kattintásra az app a feladat beszélgetését nyitja meg. A hang a rendszerértesítés hangja.</div>
      </div>
      <div class="beh-section">
        <div class="beh-title">${I('wallet', 15)} Havi költségkeret</div>
        <div class="field-row">
          <div class="field"><label for="setBudgetLimit">Havi limit (USD)</label><input id="setBudgetLimit" class="input" type="number" min="0" max="100000" step="0.5" value="${ss.beh.limit ? ss.beh.limit : ''}" placeholder="pl. 10 – üresen nincs keret"><div class="field-hint">A becsült költség a válaszok tokenhasználata és a modellek listaára (vagy a Modell fülön megadott saját ár) alapján számolódik.</div></div>
        </div>
        <div class="budget-box ${barCls}">
          <div class="budget-line"><strong>${esc(b.monthLabel || 'Ez a hónap')}</strong><span>${esc(fmtUsd(b.spentUsd))}${Number(b.limitUsd) > 0 ? ` / ${esc(fmtUsd(b.limitUsd))} · ${pct}%` : ' · nincs keret'}</span></div>
          <div class="budget-bar"><div class="budget-bar-fill ${barCls}" style="width:${Number(b.limitUsd) > 0 ? pct : 0}%"></div></div>
          <div class="budget-note">${esc(limitNote)}</div>
        </div>
        <div class="budget-table-wrap"><table class="budget-table"><thead><tr><th>Hónap</th><th class="num">Becsült költség</th><th class="num">Üzenetek</th><th class="num">Tokenek</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">Még nincs használat.</td></tr>'}</tbody></table></div>
        <div class="field-hint">${fmtInt(b.messages || 0)} válasz ebben a hónapban · ${fmtInt(b.tokens || 0)} token${b.unknownPrice ? ` · ${fmtInt(b.unknownPrice)} válasznál nincs ár a listában (becslés nélkül)` : ''}. Az összeg becsült; a szolgáltatók valódi számlája ettől eltérhet.</div>
      </div>
      <div id="liveSectionHost"></div>`;
    const liveHost = $('#liveSectionHost', panel);
    if (liveHost) renderLiveSection(liveHost);
  };
  const renderSettingsPanel = () => {
    const panel = $('#settingsPanel'); if (!panel) return;
    if (ss.tab === 'model') renderModelTab(panel);
    else if (ss.tab === 'account') renderAccountTab(panel);
    else if (ss.tab === 'bot') renderBotTab(panel);
    else if (ss.tab === 'appearance') renderAppearanceTab(panel);
    else if (ss.tab === 'behavior') renderBehaviorTab(panel);
    else if (ss.tab === 'data') renderDataTab(panel);
    else if (ss.tab === 'mcp') renderMcpTab(panel);
    else if (ss.tab === 'extension') renderExtensionTab(panel);
    else if (ss.tab === 'place') renderPlaceTab(panel);
    else if (ss.tab === 'automation' && typeof renderAutomationSettingsTab === 'function') renderAutomationSettingsTab(panel);
    else if (ss.tab === 'secrets') renderSecretsTab(panel);
    else renderAboutTab(panel);
  };
  window.__settingsMcpRefresh = () => {
    if (!$('#settingsPanel') || ss.tab !== 'mcp' || ss.mcpEditing) return;
    if (ss.conn.view !== 'local' && ss.conn._pane && ss.conn._pane.isConnected && typeof ss.conn._pane._refreshCards === 'function') { ss.conn._pane._refreshCards(); return; }
    renderMcpTab($('#settingsPanel'));
  };
  // 0.3.6: az OAuth bejelentkezési URL-je megérkezik a főfolyamatból – a kártyán jelenik meg kattintható linkként.
  window.__settingsConnAuthUrl = (payload) => {
    if (!payload || !payload.connectorId) return;
    if (!$('#settingsPanel') || ss.tab !== 'mcp') return;
    ss.conn.authUrl[payload.connectorId] = payload.url || '';
    ss.conn.busy[payload.connectorId] = true;
    if (ss.conn._pane && typeof ss.conn._pane._paintCard === 'function') ss.conn._pane._paintCard(payload.connectorId);
  };
  // A keret frissítése (pl. új költség után) újrarajzolja a Viselkedés fület – előbb mentsük az űrlap
  // aktuális értékeit, különben a felhasználó által már beírt (még nem mentett) limit/értesítés elveszne.
  window.__settingsBudgetRefresh = () => { if ($('#settingsPanel') && ss.tab === 'behavior') { collectBehaviorForm(); renderBehaviorTab($('#settingsPanel')); } };
  renderNav(); renderSettingsPanel();
  $('#settingsSaveBtn').addEventListener('click', async () => {
    collectModelForm();
    collectBehaviorForm();
    const p = ss.provider;
    if (p.type !== 'demo' && !String(p.baseUrl || '').trim()) { toast('Adj meg egy API alap URL-t a szolgáltatóhoz.', 'error'); ss.tab = 'model'; renderNav(); renderSettingsPanel(); return; }
    const provider = {
      preset: p.preset || '', imagePreset: p.imagePreset || '', imageModel: String(p.imageModel || '').trim(),
      type: p.type || 'demo', baseUrl: String(p.baseUrl || '').trim(), model: String(p.model || '').trim(),
      temperature: Number.isFinite(Number(p.temperature)) ? Math.min(2, Math.max(0, Number(p.temperature))) : 0.7,
      vision: !!p.vision,
      topP: Number.isFinite(Number(p.topP)) && p.topP !== null && p.topP !== '' ? Math.min(1, Math.max(0, Number(p.topP))) : null,
      maxTokens: Number.isFinite(Number(p.maxTokens)) && p.maxTokens !== null && p.maxTokens !== '' ? Math.max(1, Math.min(200000, Math.round(Number(p.maxTokens)))) : null,
      priceIn: Number.isFinite(Number(p.priceIn)) && p.priceIn !== null && p.priceIn !== '' ? Math.max(0, Math.min(1000, Number(p.priceIn))) : null,
      priceOut: Number.isFinite(Number(p.priceOut)) && p.priceOut !== null && p.priceOut !== '' ? Math.max(0, Math.min(1000, Number(p.priceOut))) : null
    };
    if (provider.type !== 'demo' && !provider.model) provider.model = 'gpt-4.1-mini';
    const payload = { patch: { provider, webSearch: { provider: ss.web.provider, baseUrl: ss.web.baseUrl },
      // 0.3.1: Viselkedés fül értékei
      notifications: { enabled: !!ss.beh.notifEnabled, sound: !!ss.beh.notifSound },
      budget: { monthlyLimitUsd: Number(ss.beh.limit) || 0 },
      planMode: ['auto', 'always', 'off'].includes(ss.beh.planMode) ? ss.beh.planMode : 'auto',
      justDo: !!ss.beh.justDo,
      memoryAuto: !!ss.beh.memoryAuto } };
    if (ss.apiKeyInput.trim()) { payload.apiKey = ss.apiKeyInput.trim(); payload.keyPreset = p.preset || ''; }
    if (ss.webKeyInput.trim()) payload.searchApiKey = ss.webKeyInput.trim();
    if (ss.clearWebKey) payload.clearSearchKey = true;
    const res = await inv('settings:update', payload);
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni a beállításokat.', 'error'); return; }
    ss.apiKeyInput = ''; closeModal(true); toast('Beállítások mentve.');
  });
}

/* ------------------------ CSOPORTOS CHAT (0.3.5) ------------------------ */
/* Meghívókódos csoport: a tagok és az AI ugyanabban a beszélgetésben dolgoznak.
   A modál egyszerre mutatja a mostani csoport adatait (kód, tagok, új kód, kilépés) és
   a csatlakozás / új csoport létrehozása lehetőséget. A tartalom frissül, ha a főfolyamat
   group:changed eseményt küld (új tag, új üzenet, kód csere). */
function groupAgentOptions(selectedId) {
  const agents = state.agents || [];
  return agents.map((a) => `<option value="${esc(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${esc(a.name)} – ${a.kind === 'bit' ? 'TreeBit' : 'TreeByte'}</option>`).join('');
}
function groupDefaultAgentId() {
  const cur = currentOwner();
  if (cur && cur.type === 'agent' && cur.agent) return cur.agent.id;
  const agents = state.agents || [];
  const bit = agents.find((a) => a.kind === 'bit') || agents[0];
  return bit ? bit.id : '';
}
function groupInviteGroupHtml(info) {
  const g = info && info.group;
  if (!g) return '';
  const code = g.code || '';
  const members = Array.isArray(g.members) ? g.members : [];
  const rows = members.map((m) => `<div class="group-member">
      ${I('users', 13)}
      <span class="group-member-name">${esc(m.name || 'Tag')}</span>
      ${m.id === g.memberId ? '<span class="meta-tag">Te</span>' : ''}
      ${m.role === 'owner' ? '<span class="meta-tag">Tulajdonos</span>' : ''}
      ${(g.owner && m.id !== g.memberId) ? `<button class="icon-btn btn-xs" data-grp-remove="${esc(m.id)}" data-grp-name="${esc(m.name || 'Tag')}" title="Tag eltávolítása">${I('x', 13)}</button>` : ''}
    </div>`).join('');
  const stateNote = g.removed ? `<div class="modal-note" style="border-color:var(--danger)">Eltávolítottak a csoportból. A beszélgetés helyben megmarad, de új üzenetet már nem tudsz küldeni.</div>`
    : g.left ? `<div class="modal-note">Kiléptél a csoportból.</div>` : '';
  return `<div class="group-box">
    ${stateNote}
    <div class="group-code-label">Meghívókód – ezt oszd meg, aki csatlakozni szeretne</div>
    <div class="group-code-row">
      <div class="group-code" id="grpCode">${esc(code || '—')}</div>
      <button class="btn btn-soft btn-sm" id="grpCopy" title="A kód vágólapra másolása">${I('copy', 13)} Másolás</button>
    </div>
    <div class="field-hint">A kód birtokában bárki csatlakozhat, és onnantól látja a csoport üzeneteit. Ha valaki nem kívánatos, generálj új kódot – a régi érvénytelenné válik.</div>
    <div class="group-members-head"><span>Tagok (${members.length})</span>${g.owner ? '<span class="meta-tag">Te vagy a tulajdonos</span>' : ''}</div>
    <div class="group-members">${rows || '<div class="field-hint">Még nincs tag.</div>'}</div>
    <div class="group-actions">
      ${g.owner ? `<button class="btn btn-soft btn-sm" id="grpRotate" title="Új meghívókód: a régi kód érvénytelenné válik, a mostani tagok automatikusan átállnak">${I('refresh', 13)} Új kód generálása</button>` : ''}
      <button class="btn btn-soft btn-sm" id="grpSync" title="Azonnali szinkron a csoporttal">${I('refresh', 13)} Frissítés most</button>
      <button class="btn btn-ghost btn-sm" id="grpLeave" title="Kilépés a csoportból">${I('arrowLeft', 13)} Kilépés</button>
    </div>
    ${g.error ? `<div class="field-hint" style="color:var(--danger)">${esc(g.error)}</div>` : ''}
  </div>`;
}
function groupInviteJoinHtml() {
  const name = (state.settings && state.settings.userName) || '';
  const defAgent = groupDefaultAgentId();
  return `<div class="group-join-grid">
    <div class="group-card">
      <div class="group-card-title">${I('link', 14)} Csatlakozás meghívókóddal</div>
      <label class="field"><span>Meghívókód</span><input class="input" id="grpJoinCode" placeholder="XXXXX-XXXXX" maxlength="15" autocomplete="off" spellcheck="false" style="text-transform:uppercase;letter-spacing:1px;font-family:var(--mono,monospace)"></label>
      <label class="field"><span>A neved a csoportban</span><input class="input" id="grpJoinName" value="${esc(name)}" maxlength="40" placeholder="Pl. Noel"></label>
      <label class="field"><span>Melyik ügynök dolgozzon a csoportban</span><select class="input" id="grpJoinAgent">${groupAgentOptions(defAgent)}</select></label>
      <button class="btn btn-primary btn-sm" id="grpJoinBtn">${I('check', 13)} Csatlakozás</button>
    </div>
    <div class="group-card">
      <div class="group-card-title">${I('plus', 14)} Új csoport létrehozása</div>
      <label class="field"><span>A csoport neve</span><input class="input" id="grpNewName" maxlength="80" placeholder="Pl. Közös projekt"></label>
      <label class="field"><span>A neved a csoportban</span><input class="input" id="grpNewOwner" value="${esc(name)}" maxlength="40" placeholder="Pl. Noel"></label>
      <label class="field"><span>Melyik ügynök dolgozzon a csoportban</span><select class="input" id="grpNewAgent">${groupAgentOptions(defAgent)}</select></label>
      <button class="btn btn-primary btn-sm" id="grpCreateBtn">${I('plus', 13)} Létrehozás</button>
    </div>
  </div>`;
}
function openGroupInviteModal(conv) {
  let convId = conv && conv.kind === 'group' ? conv.id : null;
  let info = null;
  let busy = false;
  const bodyHtml = () => `${convId ? groupInviteGroupHtml(info) : `<div class="modal-note">${I('users', 13)} Még nincs kiválasztva csoportos beszélgetés. Hozz létre egy újat, vagy csatlakozz egy meghívókóddal – a csoport a kiválasztott ügynök alatt jelenik meg a listában „Csoport” jelvénnyel.</div>`}
    ${convId ? `<details class="group-more"><summary>Csatlakozás másik csoporthoz / új csoport létrehozása</summary>${groupInviteJoinHtml()}</details>` : groupInviteJoinHtml()}
    <div class="field-hint" id="grpMsg"></div>`;
  const html = `${modalHeader('Csoportos chat', 'Több ember és az AI ugyanabban a beszélgetésben: mindenki látja a többiek üzeneteit, az AI pedig a csoport egész beszélgetését ismeri. Az AI akkor válaszol, ha az üzenetben @ai, @bit, @byte vagy /ai szerepel.')}
    <div class="modal-body" id="grpModalBody">${bodyHtml()}</div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Bezárás</button></div>`;
  openModal(html, { wide: true, onClose: () => { if (window.__groupModalRefresh === refresh) window.__groupModalRefresh = null; } });
  const setMsg = (text, err) => { const el = $('#grpMsg'); if (!el) return; el.textContent = text || ''; el.style.color = err ? 'var(--danger)' : ''; };
  async function load() {
    if (!convId) { info = null; return; }
    const res = await inv('group:info', convId);
    info = res && res.ok ? res : null;
  }
  async function refresh() {
    if (!$('#grpModalBody')) { window.__groupModalRefresh = null; return; }
    await load();
    render();
  }
  window.__groupModalRefresh = refresh;
  function render() {
    const b = $('#grpModalBody'); if (!b) return;
    const openDetails = !!b.querySelector('details.group-more[open]');
    b.innerHTML = bodyHtml();
    if (openDetails) { const d = b.querySelector('details.group-more'); if (d) d.open = true; }
    bind();
  }
  async function afterJoined(conversationId, message) {
    closeModal(true);
    try {
      const cg = await inv('conversation:get', conversationId);
      if (cg && cg.ok) {
        const c = cg.conversation;
        if (!convMetaById(c.id)) state.conversations.unshift({ id: c.id, ownerType: c.ownerType, ownerId: c.ownerId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: (c.messages || []).length, preview: '', kind: c.kind, model: c.model || '' });
        if (agentById(c.ownerId)) selectOwner('agent', c.ownerId, { skipEnsure: true });
        await openConversation(conversationId);
      }
    } catch (_) { /* ignore */ }
    if (message) toast(message);
  }
  function bind() {
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, fn); };
    const g = info && info.group;
    on('#grpCopy', 'click', async () => { if (!g) return; await copyText(g.code || ''); toast('A meghívókód a vágólapra került.'); });
    on('#grpSync', 'click', async () => {
      if (busy) return; busy = true; setMsg('Szinkron a csoporttal…');
      const res = await inv('group:sync', convId);
      busy = false;
      if (res && res.ok) { await refresh(); setMsg(res.added ? `${res.added} új üzenet érkezett.` : 'Minden friss – nincs új üzenet.'); }
      else setMsg((res && (res.error || (res.removed ? 'Eltávolítottak a csoportból.' : res.left ? 'Kiléptél a csoportból.' : ''))) || 'A szinkron nem sikerült.', true);
    });
    on('#grpRotate', 'click', async () => {
      const ok = await confirmDialog({ title: 'Új meghívókód', message: 'Új kód generálásakor a régi kód érvénytelenné válik: aki még nem csatlakozott, azzal a régivel nem tud belépni. A mostani tagok a következő szinkronnál automatikusan átállnak. Folytatod?', confirmLabel: 'Új kód', danger: false });
      if (!ok) return;
      setMsg('Új kód készül…');
      const res = await inv('group:rotate', convId);
      if (res && res.ok) { await refresh(); setMsg('Elkészült az új kód.'); }
      else setMsg((res && res.error) || 'Nem sikerült új kódot generálni.', true);
    });
    on('#grpLeave', 'click', async () => {
      const ok = await confirmDialog({ title: 'Kilépés a csoportból', message: 'Kilépsz a csoportból? A helyi beszélgetés megmarad, de többé nem látod a csoport új üzeneteit, és a kóddal sem tudsz visszalépni (a tulajdonos kódja alapján újra csatlakozhatsz, ha megkérdezed).', confirmLabel: 'Kilépés' });
      if (!ok) return;
      const res = await inv('group:leave', convId);
      if (res && res.ok) { toast('Kiléptél a csoportból.'); closeModal(true); try { const r = await inv('conversation:get', convId); if (r && r.ok && state.convId === convId) { state.conversation = r.conversation; renderTopbar(); renderChat(); renderComposer(); } } catch (_) { /* ignore */ } }
      else setMsg((res && res.error) || 'A kilépés nem sikerült.', true);
    });
    $$('[data-grp-remove]', $('#grpModalBody')).forEach((b) => b.addEventListener('click', async () => {
      const memberId = b.dataset.grpRemove; const mname = b.dataset.grpName || 'a tagot';
      const ok = await confirmDialog({ title: 'Tag eltávolítása', message: `Eltávolítod ${mname}-t a csoportból? A kóddal a jövőben sem tud újra csatlakozni, amíg nem generálsz újat (az újjal igen).`, confirmLabel: 'Eltávolítás' });
      if (!ok) return;
      const res = await inv('group:removeMember', { conversationId: convId, memberId });
      if (res && res.ok) { await refresh(); setMsg('A tag eltávolítva.'); } else setMsg((res && res.error) || 'Nem sikerült eltávolítani a tagot.', true);
    }));
    const codeInp = $('#grpJoinCode');
    if (codeInp) {
      codeInp.addEventListener('input', () => {
        const raw = String(codeInp.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
        codeInp.value = raw.length > 5 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
      });
      codeInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = $('#grpJoinBtn'); if (b) b.click(); } });
    }
    on('#grpJoinBtn', 'click', async () => {
      const code = ($('#grpJoinCode')?.value || '').trim();
      const name = ($('#grpJoinName')?.value || '').trim();
      const agentId = $('#grpJoinAgent')?.value || groupDefaultAgentId();
      const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (clean.length !== 10) { setMsg('A meghívókód 10 karakter: XXXXX-XXXXX.', true); try { $('#grpJoinCode').focus(); } catch (_) { /* ignore */ } return; }
      if (busy) return; busy = true; setMsg('Csatlakozás…');
      const res = await inv('group:join', { code, name, agentId });
      busy = false;
      if (res && res.ok) { await afterJoined(res.conversationId, 'Csatlakoztál a csoporthoz. Az AI akkor válaszol, ha @ai, @bit vagy @byte szerepel az üzenetben.'); }
      else setMsg((res && res.error) || 'A csatlakozás nem sikerült. Ellenőrizd a kódot.', true);
    });
    on('#grpCreateBtn', 'click', async () => {
      const name = ($('#grpNewName')?.value || '').trim();
      const ownerName = ($('#grpNewOwner')?.value || '').trim();
      const agentId = $('#grpNewAgent')?.value || groupDefaultAgentId();
      if (!name) { setMsg('Adj nevet a csoportnak.', true); try { $('#grpNewName').focus(); } catch (_) { /* ignore */ } return; }
      if (busy) return; busy = true; setMsg('Csoport létrehozása…');
      const res = await inv('group:create', { name, ownerName, agentId });
      busy = false;
      if (res && res.ok) { const code = res.group && res.group.code ? res.group.code : ''; await afterJoined(res.conversationId, `A csoport létrejött.${code ? ' Meghívókód: ' + code : ''}`); }
      else setMsg((res && res.error) || 'A csoport létrehozása nem sikerült.', true);
    });
  }
  // Kezdeti betöltés: a csoport adatai a főfolyamatból (ha van kiválasztott csoportos beszélgetés).
  load().then(render).catch(() => render());
}
