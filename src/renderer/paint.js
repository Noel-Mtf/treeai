'use strict';
/* Képfestő (Painting) – AI képgenerálás Cherry Studio módra, demó móddal. */
function paintView() { return ui.panelViews.paint || null; }

function paintTargetAgent() {
  const owner = currentOwner();
  if (owner?.type === 'agent') return owner.agent;
  return state.agents.find((a) => a.id === workspaceAgentIdForSelection()) || state.agents.find((a) => a.kind === 'byte') || state.agents[0];
}

/* 0.3.6: képmodell-választó a Festés panelen – a Beállításokban beállított kép szolgáltató és modell,
   valamint az összes kész képmodell (OpenAI, Gemini, NVIDIA NIM flux, Together, Fireworks, OpenRouter, Stability). */
function paintModelSelectHtml() {
  const prov = (state.settings && state.settings.provider) || {};
  const savedKeys = Array.isArray(prov.providerKeys) ? prov.providerKeys : [];
  const active = prov.imagePreset || prov.preset || 'demo';
  const cur = state.paint.model || (prov.imageModel ? `${prov.imagePreset || prov.preset || 'demo'}|${prov.imageModel}` : '');
  const opts = (typeof allImageModelOptions === 'function') ? allImageModelOptions() : [];
  const has = opts.some((o) => o.value === cur);
  const curLabel = cur ? (cur.includes('|') ? cur.replace('|', ' – ') : cur) : '';
  return `<select id="paintModel" class="input">
    <option value="" ${cur ? '' : 'selected'}>Alapértelmezett (${esc((prov.imageModel && active ? active + ' – ' + prov.imageModel : 'a szolgáltató képmodellje'))})</option>
    ${opts.filter((o) => o.preset !== 'demo').map((o) => `<option value="${esc(o.value)}" ${o.value === cur ? 'selected' : ''}>${esc(o.label)}${(savedKeys.includes(o.preset) || o.preset === prov.preset || ['ollama', 'lmstudio'].includes(o.preset)) ? '' : ' (nincs kulcs)'}</option>`).join('')}
    ${cur && !has ? `<option value="${esc(cur)}" selected>${esc(curLabel)}</option>` : ''}
  </select>`;
}
function buildPaintShell(container) {
  container.innerHTML = `
    <div class="paint-shell">
      <div id="paintEditor"></div>
      <div class="paint-top">
        <div>
          <div class="paint-title">${I('image', 15)} Képfestő</div>
          <div class="paint-sub">Készíts új képet leírással, vagy nyiss meg egy meglévő képfájlt szerkesztésre (ecset, radír, alakzatok, mentés a fájlba).</div>
        </div>
        <button class="btn btn-soft btn-sm" id="paintPick" title="Meglévő képfájl megnyitása szerkesztésre (png, jpg, webp, gif, bmp, svg…)">${I('folderOpen', 13)} Kép megnyitása…</button>
      </div>
      <div class="paint-form">
        <textarea id="paintPrompt" class="input paint-prompt" rows="3" placeholder="pl. Egy nyugodt, pasztell színű hegyi tó hajnalban, finom ködben…">${esc(state.paint.prompt || '')}</textarea>
        <div class="paint-options">
          <label class="paint-opt"><span>Méret</span>
            <select id="paintSize" class="input">
              <option value="1024x1024" ${state.paint.size === '1024x1024' ? 'selected' : ''}>Négyzet · 1024×1024</option>
              <option value="1024x1536" ${state.paint.size === '1024x1536' ? 'selected' : ''}>Álló · 1024×1536</option>
              <option value="1536x1024" ${state.paint.size === '1536x1024' ? 'selected' : ''}>Fekvő · 1536×1024</option>
              <option value="512x512" ${state.paint.size === '512x512' ? 'selected' : ''}>Kicsi · 512×512</option>
            </select>
          </label>
          <label class="paint-opt"><span>Darab</span>
            <select id="paintCount" class="input">
              ${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(state.paint.count) === n ? 'selected' : ''}>${n} kép</option>`).join('')}
            </select>
          </label>
          <label class="paint-opt grow"><span>Képmodel</span>
            ${paintModelSelectHtml()}
          </label>
          <button class="btn btn-primary" id="paintGo">${I('sparkles', 14)} Kép készítése</button>
        </div>
        <div id="paintModeHint" class="paint-hint"></div>
      </div>
      <div id="paintResults" class="paint-results"></div>
    </div>`;
  const promptEl = container.querySelector('#paintPrompt');
  promptEl.addEventListener('input', () => { state.paint.prompt = promptEl.value; });
  container.querySelector('#paintSize').addEventListener('change', (e) => { state.paint.size = e.target.value; });
  container.querySelector('#paintCount').addEventListener('change', (e) => { state.paint.count = Number(e.target.value) || 1; });
  container.querySelector('#paintModel').addEventListener('change', (e) => { state.paint.model = e.target.value; });
  container.querySelector('#paintGo').addEventListener('click', generatePaint);
  container.querySelector('#paintPick').addEventListener('click', paintPickAndOpen);
  promptEl.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); generatePaint(); } });
}

function activatePaintForPanel() {
  const v = paintView(); if (!v) return;
  const p = state.paint;
  const hint = $('#paintModeHint', v);
  if (hint) {
    if (state.settings?.provider?.type === 'demo') {
      hint.innerHTML = `${I('info', 12)} <span><strong>Demó mód:</strong> a kép helyi, generatív minta (nem AI-modell). Valódi képgeneráláshoz állíts be API kulcsot és OpenAI-kompatibilis képszolgáltatást a Beállításokban, majd írd be a képmodellet (pl. <code>gpt-image-1</code>).</span>`;
    } else {
      const agent = paintTargetAgent();
      hint.innerHTML = `${I('image', 12)} <span>Valódi képgenerálás a(z) <strong>${esc(state.settings?.provider?.baseUrl || '')}</strong> címen. A képek a(z) <strong>${esc(agent ? agent.name : 'ügynök')}</strong> munkaterületére kerülnek.</span>`;
    }
  }
  renderPaintEditor();
  renderPaintResults();
}

function renderPaintResults() {
  const v = paintView(); if (!v) return;
  const box = $('#paintResults', v); if (!box) return;
  const p = state.paint;
  const go = $('#paintGo', v);
  if (go) { go.disabled = !!p.busy; go.innerHTML = p.busy ? `${I('clock', 14)} ${p.busyLabel || 'Készül…'}` : `${I('sparkles', 14)} Kép készítése`; }
  const parts = [];
  if (p.busy) {
    parts.push(`<div class="paint-busy"><div class="paint-spinner"></div><div><strong>${p.busyLabel === 'Átalakítás…' ? 'Átalakítás leírással…' : 'Készül a kép…'}</strong><span>${p.demo ? 'A helyi generatív minta számítása néhány másodperc.' : 'A képszolgáltató dolgozik, ez akár fél percig is tarthat.'}</span></div></div>`);
  }
  if (p.errors && p.errors.length) {
    parts.push(`<div class="paint-errors">${p.errors.map((e) => `<div>${I('alert', 13)} ${esc(e)}</div>`).join('')}</div>`);
  }
  if (p.files && p.files.length) {
    const agent = paintTargetAgent();
    parts.push(`<div class="paint-result-head"><span><strong>${p.files.length} kép</strong>${p.lastPrompt ? ` · „${esc(p.lastPrompt.slice(0, 90))}”` : ''}</span>${agent ? `<button class="btn btn-ghost btn-sm" id="paintOpenFiles">${I('folder', 13)} Fájlok panelen</button>` : ''}</div>`);
    parts.push(`<div class="paint-grid ${p.files.length === 1 ? 'single' : ''}">${p.files.map((f) => `<div class="paint-card">
        <img src="${f.dataUrl}" alt="${esc(p.lastPrompt || 'Generált kép')}" loading="lazy">
        <div class="paint-card-foot">
          <span class="paint-card-name" title="${esc(f.path)}">${esc(f.path)}</span>
          <span class="paint-card-meta">${f.demo ? 'demó' : esc(f.model || 'AI')} · ${Math.max(1, Math.round((f.size || 0) / 1024))} KB</span>
          <button class="btn btn-soft btn-sm paint-card-edit" data-paint-edit="${esc(f.abs || f.path || '')}" title="A kép megnyitása szerkesztésre (ecset, alakzatok, mentés)">${I('edit', 12)} Szerkesztés</button>
          <button class="btn btn-soft btn-sm paint-card-regen" data-paint-regen="${esc(f.abs || f.path || '')}" title="A kép átgenerálása utasítással: a képmodel új képet készít a meglévő képből (vagy a leírásából)">${I('sparkles', 12)} Átalakítás leírással</button>
        </div>
      </div>`).join('')}</div>`);
  } else if (!p.busy && !(p.errors && p.errors.length)) {
    parts.push(`<div class="paint-empty"><div class="paint-empty-ico">${I('image', 26)}</div><p>Még nincs kész kép. Írj le egy jelenetet, és nyomd meg a <strong>Kép készítése</strong> gombot.</p></div>`);
  }
  box.innerHTML = parts.join('');
  box.querySelectorAll('[data-paint-edit]').forEach((b) => b.addEventListener('click', () => {
    const f = (state.paint.files || []).find((x) => x.abs === b.dataset.paintEdit || x.path === b.dataset.paintEdit);
    paintOpenFromPath(b.dataset.paintEdit, { agentId: f && f.agentId ? f.agentId : (paintTargetAgent() ? paintTargetAgent().id : '') });
  }));
  box.querySelectorAll('[data-paint-regen]').forEach((b) => b.addEventListener('click', () => {
    const f = (state.paint.files || []).find((x) => x.abs === b.dataset.paintRegen || x.path === b.dataset.paintRegen);
    regeneratePaintFromFile(b.dataset.paintRegen, f && f.agentId ? f.agentId : (paintTargetAgent() ? paintTargetAgent().id : ''));
  }));
  const openBtn = $('#paintOpenFiles', box);
  if (openBtn) openBtn.addEventListener('click', () => {
    const agent = paintTargetAgent();
    openPanel('files', { agentId: agent ? agent.id : undefined });
  });
}

async function generatePaint() {
  const v = paintView(); if (!v) return;
  const p = state.paint;
  if (p.busy) return;
  const prompt = ($('#paintPrompt', v)?.value || '').trim();
  if (!prompt) { toast('Írj le egy képleírást.', 'error'); $('#paintPrompt', v)?.focus(); return; }
  p.prompt = prompt; p.size = $('#paintSize', v)?.value || p.size; p.count = Number($('#paintCount', v)?.value) || 1; p.model = ($('#paintModel', v)?.value || '').trim();
  const agent = paintTargetAgent();
  p.busy = true; p.errors = []; p.files = []; p.lastPrompt = prompt;
  p.demo = state.settings?.provider?.type === 'demo';
  renderPaintResults();
  const res = await inv('image:generate', { prompt, size: p.size, count: p.count, model: p.model, agentId: agent ? agent.id : '' });
  p.busy = false;
  if (!res || !res.ok) {
    p.errors = [res?.error || 'Nem sikerült képet készíteni.'];
    renderPaintResults();
    toast(p.errors[0], 'error');
    return;
  }
  p.demo = !!res.demo;
  p.files = res.files || [];
  p.errors = res.errors || [];
  renderPaintResults();
  if (p.files.length) toast(`${p.files.length} kép elkészült és elmentve a munkaterületre.`);
  if (state.panel.open && state.panel.tab === 'paint') renderPanelHeader();
}


/* 0.3.9: meglévő kép átgenerálása utasítással (a kártyáról fájlútvonallal, a szerkesztőből a vászon képével). */
async function regeneratePaintFromFile(absPath, agentId) {
  const v = paintView(); if (!v) return;
  const p = state.paint;
  if (p.busy) return;
  if (!absPath) { toast('Nincs meg a kép, amit át kell generálni.', 'error'); return; }
  const instruction = await promptDialog({
    title: 'Átalakítás leírással',
    sub: 'Írd le, mit változtasson a képmodel a meglévő képen. Ha a szolgáltató támogatja, a meglévő képet használja referenciaként; különben a kép leírása és az utasítás alapján készül új kép. Az eredeti fájl érintetlen marad.',
    label: 'Utasítás', value: '', placeholder: 'pl. legyen naplemente, melegebb színek, rajzfilmes stílus…', confirmLabel: 'Átalakítás', multiline: true
  });
  if (instruction === null || instruction === undefined) return;
  p.size = $('#paintSize', v)?.value || p.size; p.model = ($('#paintModel', v)?.value || '').trim();
  p.busy = true; p.busyLabel = 'Átalakítás…'; p.errors = []; p.lastPrompt = String(instruction || '').trim();
  p.demo = state.settings?.provider?.type === 'demo';
  renderPaintResults();
  const res = await inv('image:regenerate', { path: absPath, instruction: String(instruction || '').trim(), size: p.size, model: p.model, agentId: agentId || (paintTargetAgent() ? paintTargetAgent().id : '') });
  p.busy = false; p.busyLabel = '';
  if (!res || !res.ok) {
    p.errors = [res?.error || 'Nem sikerült átgenerálni a képet.'];
    renderPaintResults(); toast(p.errors[0], 'error'); return;
  }
  p.demo = !!res.demo;
  p.files = res.files || [];
  p.errors = res.note ? [res.note] : [];
  renderPaintResults();
  if (p.files.length) toast('Az új kép elkészült (az eredeti megmaradt).');
}

async function regeneratePaintFromCanvas(ed) {
  const v = paintView(); if (!v || !ed) return;
  const p = state.paint;
  const canvas = paintEditorEl() ? $('#peCanvas', paintEditorEl()) : null;
  if (!canvas || ed.busy) return;
  if (p.busy) { toast('Már készül egy kép, várd meg.'); return; }
  const instruction = await promptDialog({
    title: 'Átalakítás leírással',
    sub: 'A vásznon látható kép (az eddigi festéseiddel együtt) alapján készül új kép. Az eredeti fájl nem változik; az új kép a munkaterület kepek mappájába kerül, és itt nyílik meg szerkesztésre.',
    label: 'Utasítás', value: '', placeholder: 'pl. legyen naplemente, rajzfilmes stílus, több részlet…', confirmLabel: 'Átalakítás', multiline: true
  });
  if (instruction === null || instruction === undefined) return;
  p.size = $('#paintSize', v)?.value || p.size; p.model = ($('#paintModel', v)?.value || '').trim();
  const dataUrl = canvas.toDataURL('image/png');
  p.busy = true; p.busyLabel = 'Átalakítás…'; p.errors = []; p.lastPrompt = String(instruction || '').trim();
  p.demo = state.settings?.provider?.type === 'demo';
  renderPaintResults();
  const agent = paintTargetAgent();
  const res = await inv('image:regenerate', { dataUrl, instruction: String(instruction || '').trim(), size: p.size, model: p.model, agentId: agent ? agent.id : '' });
  p.busy = false; p.busyLabel = '';
  if (!res || !res.ok) {
    p.errors = [res?.error || 'Nem sikerült átgenerálni a képet.'];
    renderPaintResults(); toast(p.errors[0], 'error'); return;
  }
  p.demo = !!res.demo;
  p.files = res.files || [];
  p.errors = res.note ? [res.note] : [];
  renderPaintResults();
  const nf = p.files[0];
  if (nf) {
    await paintOpenFromPath(nf.abs || nf.path, { agentId: res.agentId || (agent ? agent.id : ''), skipDirty: true });
    toast('Az átalakított kép megnyílt a szerkesztőben (az eredeti megmaradt).');
  }
}

/* ======================= Képszerkesztő (0.3.6) =========================
 * Megnyitott képfájlok (png, jpg/jpeg, webp, gif, bmp, svg, ico, avif) szerkesztése a Festés panelen:
 * ecset, radír, vonal, téglalap, ellipszis, szín, vonalvastagság, visszavonás, mentés az eredeti
 * formátumba (png/jpg/webp) vagy másként (PNG). A nagy képeket legfeljebb 4096 képpontra kicsinyíti. */
const PAINT_SAVE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const PAINT_MAX_DIM = 4096;
const PAINT_TOOLS = [['brush', 'Ecset', 'edit'], ['eraser', 'Radír', 'x'], ['line', 'Vonal', ''], ['rect', 'Téglalap', ''], ['ellipse', 'Ellipszis', '']];

function paintEditorEl() { const v = paintView(); return v ? $('#paintEditor', v) : null; }

async function paintPickAndOpen() {
  const pick = await inv('opener:pickOpen');
  if (!pick || pick.canceled) return;
  if (!pick.ok) { toast(pick.error || 'Nem sikerült a fájlválasztó.', 'error'); return; }
  const path = (pick.paths || [])[0];
  if (!path) return;
  await paintOpenFromPath(path);
}

async function paintOpenFromPath(path, { agentId = '', skipDirty = false } = {}) {
  if (!path) return;
  const res = await inv('paint:read', { path, agentId: agentId || workspaceAgentIdForSelection() || '' });
  if (!res || !res.ok) { toast((res && res.error) || 'A kép nem nyitható meg a festőben.', 'error'); return; }
  const cur = state.paint.edit;
  if (cur && cur.dirty && !skipDirty) {
    const ok = await confirmDialog({ title: 'Mentetlen kép', message: `A(z) „${cur.name}” képen mentetlen változások vannak. Megnyitod helyette a(z) „${res.name}” képet?`, confirmLabel: 'Megnyitás mentés nélkül' });
    if (!ok) return;
  }
  state.paint.edit = {
    path: res.path, name: res.name, ext: res.ext || '', mime: res.mime || 'image/png', dataUrl: res.dataUrl,
    tool: (cur && cur.tool) || 'brush', color: (cur && cur.color) || '#e11d48', width: (cur && cur.width) || 8,
    history: [], dirty: false, scaled: false, origW: 0, origH: 0, busy: true
  };
  openPanel('paint');
  if (state.panel.open && state.panel.tab === 'paint') renderPaintEditor();
  toast(`Megnyitva a festőben: ${res.name}`, 'ok');
}

function renderPaintEditor() {
  const box = paintEditorEl(); if (!box) return;
  const ed = state.paint.edit;
  if (!ed) { box.innerHTML = ''; return; }
  const tools = PAINT_TOOLS.map(([id, label, ico]) => `<button class="pe-tool ${ed.tool === id ? 'active' : ''}" data-pe-tool="${id}" title="${label}" aria-pressed="${ed.tool === id ? 'true' : 'false'}">${ico ? I(ico, 13) : ''}<span>${label}</span></button>`).join('');
  box.innerHTML = `<div class="pe-shell">
    <div class="pe-head">
      <span class="pe-name">${I('image', 14)}<span class="truncate" title="${esc(ed.path || ed.name)}">${esc(ed.name || 'kép')}</span>${ed.dirty ? '<span class="pe-dirty" title="Mentetlen változás">●</span>' : ''}</span>
      <div class="pe-head-actions">
        <button class="btn btn-primary btn-sm" data-pe="save" title="Mentés a fájlba (Ctrl+S)">${I('download', 13)}<span>Mentés</span></button>
        <button class="btn btn-soft btn-sm" data-pe="regen" title="A vásznon látható kép átgenerálása utasítással (új kép készül, az eredeti nem változik)">${I('sparkles', 13)}<span>Átalakítás leírással…</span></button>
        <button class="btn btn-soft btn-sm" data-pe="saveAs" title="Mentés más néven / másként (PNG)">Mentés másként…</button>
        <button class="icon-btn sm" data-pe="close" title="Kép bezárása">${I('x', 15)}</button>
      </div>
    </div>
    <div class="pe-tools">
      ${tools}
      <label class="pe-color" title="Szín"><input type="color" id="peColor" value="${esc(ed.color || '#e11d48')}" aria-label="Szín"></label>
      <label class="pe-width" title="Vonalvastagság"><span id="peWidthVal">${Number(ed.width) || 8} px</span><input type="range" id="peWidth" min="1" max="60" value="${Number(ed.width) || 8}" aria-label="Vonalvastagság"></label>
      <button class="pe-tool" data-pe="undo" title="Visszavonás" ${ed.history.length > 1 ? '' : 'disabled'}>${I('arrowLeft', 13)}<span>Visszavonás</span></button>
      <button class="pe-tool" data-pe="reset" title="Minden változás elvetése, az eredeti kép visszaállítása">Eredeti</button>
    </div>
    <div class="pe-canvas-wrap"><canvas id="peCanvas" class="pe-canvas" aria-label="Kép szerkesztő vászon"></canvas></div>
    <div class="pe-hint" id="peHint"></div>
  </div>`;
  const canvas = $('#peCanvas', box);
  const hint = $('#peHint', box);
  const setHint = (t) => { if (hint) hint.innerHTML = t; };
  if (ed.busy) setHint(`${I('clock', 12)}<span>A kép betöltése…</span>`);
  box.querySelectorAll('[data-pe-tool]').forEach((b) => b.addEventListener('click', () => {
    ed.tool = b.dataset.peTool;
    box.querySelectorAll('[data-pe-tool]').forEach((x) => { const on = x.dataset.peTool === ed.tool; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  }));
  const colorEl = $('#peColor', box);
  if (colorEl) colorEl.addEventListener('input', () => { ed.color = colorEl.value; });
  const widthEl = $('#peWidth', box);
  if (widthEl) widthEl.addEventListener('input', () => { ed.width = Number(widthEl.value) || 8; const v = $('#peWidthVal', box); if (v) v.textContent = `${ed.width} px`; });
  box.querySelectorAll('[data-pe]').forEach((b) => b.addEventListener('click', () => onPaintEditorAction(b.dataset.pe)));
  paintSetupCanvas(canvas, ed, setHint);
}

function paintSetupCanvas(canvas, ed, setHint) {
  if (!canvas) return;
  const img = new Image();
  img.onload = () => {
    if (state.paint.edit !== ed) return;
    let w = img.naturalWidth || 1; let h = img.naturalHeight || 1;
    ed.origW = w; ed.origH = h;
    const scale = Math.min(1, PAINT_MAX_DIM / Math.max(w, h));
    if (scale < 1) { w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale)); ed.scaled = true; }
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    ed.busy = false;
    ed.history = [canvas.toDataURL('image/png')];
    setHint(`${I('info', 12)}<span>${w}×${h} képpont${ed.scaled ? ` (az eredeti ${ed.origW}×${ed.origH} képpontból kicsinyítve)` : ''} · ${PAINT_SAVE_MIME[ed.ext] ? 'a Mentés visszaírja a(z) ' + esc(String(ed.ext).replace('.', '').toUpperCase()) + ' fájlba' : 'ez a formátum nem írható vissza, a Mentés PNG-ként kéri a helyet'}.</span>`);
    paintBindCanvas(canvas, ed, setHint);
  };
  img.onerror = () => {
    ed.busy = false;
    setHint(`${I('alert', 12)}<span>A kép nem jeleníthető meg a vásznon (a böngésző nem támogatja ezt a formátumot).</span>`);
  };
  img.src = ed.dataUrl;
}

function paintBindCanvas(canvas, ed, setHint) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * (canvas.width / Math.max(1, r.width)), y: (e.clientY - r.top) * (canvas.height / Math.max(1, r.height)) }; };
  let drawing = false; let snap = null; let start = null; let last = null;
  const eraseTransparent = ['image/png', 'image/webp'].includes(ed.mime) || ed.ext === '.svg';
  const stroke = () => {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, Number(ed.width) || 8);
    if (ed.tool === 'eraser') {
      if (eraseTransparent) { ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = 'rgba(0,0,0,1)'; }
      else { ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = '#ffffff'; }
    } else { ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = ed.color || '#e11d48'; }
  };
  const down = (e) => {
    if (ed.busy) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    drawing = true; start = pos(e); last = start;
    if (ed.tool === 'line' || ed.tool === 'rect' || ed.tool === 'ellipse') snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    else {
      stroke(); ctx.beginPath(); ctx.arc(last.x, last.y, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fillStyle = ed.tool === 'eraser' ? (eraseTransparent ? 'rgba(0,0,0,1)' : '#ffffff') : (ed.color || '#e11d48'); ctx.fill();
    }
  };
  const move = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = pos(e);
    if (ed.tool === 'brush' || ed.tool === 'eraser') {
      stroke(); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p;
      return;
    }
    if (snap) ctx.putImageData(snap, 0, 0);
    stroke();
    ctx.beginPath();
    if (ed.tool === 'line') { ctx.moveTo(start.x, start.y); ctx.lineTo(p.x, p.y); }
    else if (ed.tool === 'rect') { ctx.rect(Math.min(start.x, p.x), Math.min(start.y, p.y), Math.abs(p.x - start.x), Math.abs(p.y - start.y)); }
    else { ctx.ellipse((start.x + p.x) / 2, (start.y + p.y) / 2, Math.abs(p.x - start.x) / 2, Math.abs(p.y - start.y) / 2, 0, 0, Math.PI * 2); }
    ctx.stroke(); last = p;
  };
  const up = (e) => {
    if (!drawing) return;
    drawing = false; snap = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    ed.dirty = true;
    ed.history.push(canvas.toDataURL('image/png'));
    if (ed.history.length > 12) ed.history.shift();
    const undoBtn = paintEditorEl() ? $('[data-pe="undo"]', paintEditorEl()) : null;
    if (undoBtn) undoBtn.disabled = ed.history.length <= 1;
    const nameEl = paintEditorEl() ? $('.pe-name', paintEditorEl()) : null;
    if (nameEl && !$('.pe-dirty', nameEl)) nameEl.insertAdjacentHTML('beforeend', '<span class="pe-dirty" title="Mentetlen változás">●</span>');
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', (e) => { if (drawing && e.buttons === 0) up(e); });
}

async function onPaintEditorAction(act) {
  const ed = state.paint.edit; if (!ed) return;
  const canvas = paintEditorEl() ? $('#peCanvas', paintEditorEl()) : null;
  if (act === 'undo') {
    if (!canvas || ed.history.length <= 1) return;
    ed.history.pop();
    const prev = ed.history[ed.history.length - 1];
    const img = new Image();
    img.onload = () => { const ctx = canvas.getContext('2d'); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height); };
    img.src = prev;
    ed.dirty = ed.history.length > 1;
    const btn = $('[data-pe="undo"]', paintEditorEl()); if (btn) btn.disabled = ed.history.length <= 1;
    return;
  }
  if (act === 'reset') {
    if (!canvas || !ed.history.length) return;
    const ok = await confirmDialog({ title: 'Eredeti kép visszaállítása', message: 'Minden eddigi festés elvész, és az eredeti kép áll vissza. Folytatod?', confirmLabel: 'Visszaállítás' });
    if (!ok) return;
    const first = ed.history[0];
    const img = new Image();
    img.onload = () => { const ctx = canvas.getContext('2d'); ctx.globalCompositeOperation = 'source-over'; ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height); };
    img.src = first;
    ed.history = [first]; ed.dirty = false;
    renderPaintEditor();
    toast('Az eredeti kép visszaállt.');
    return;
  }
  if (act === 'close') {
    if (ed.dirty) {
      const ok = await confirmDialog({ title: 'Mentetlen kép', message: `A(z) „${ed.name}” képen mentetlen változások vannak. Bezárlod mentés nélkül?`, confirmLabel: 'Bezárás mentés nélkül' });
      if (!ok) return;
    }
    state.paint.edit = null; renderPaintEditor(); toast('A kép bezárva.');
    return;
  }
  if (act === 'regen') { await regeneratePaintFromCanvas(ed); return; }
  if (act === 'save' || act === 'saveAs') {
    if (!canvas || ed.busy) return;
    const saveAs = act === 'saveAs' || !PAINT_SAVE_MIME[ed.ext];
    const mime = saveAs ? 'image/png' : PAINT_SAVE_MIME[ed.ext];
    const dataUrl = mime === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL(mime, 0.92);
    const defaultName = saveAs ? String(ed.name || 'kep').replace(/\.[^.]+$/, '') + '.png' : undefined;
    const res = await inv('paint:save', { path: saveAs ? '' : ed.path, dataUrl, defaultName, agentId: workspaceAgentIdForSelection() || '' });
    if (!res || res.canceled) return;
    if (!res.ok) { toast(res.error || 'A kép mentése nem sikerült.', 'error'); return; }
    if (saveAs) { ed.path = res.path; ed.name = res.name; ed.ext = res.ext || '.png'; ed.mime = mime; }
    ed.dirty = false;
    renderPaintEditor();
    toast(`Kép mentve: ${res.path}`, 'ok');
  }
}
window.paintOpenFromPath = paintOpenFromPath;
