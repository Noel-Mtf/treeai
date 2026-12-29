'use strict';
/* Képfestő (Painting) – AI képgenerálás Cherry Studio módra, demó móddal. */
function paintView() { return ui.panelViews.paint || null; }

function paintTargetAgent() {
  const owner = currentOwner();
  if (owner?.type === 'agent') return owner.agent;
  return state.agents.find((a) => a.id === workspaceAgentIdForSelection()) || state.agents.find((a) => a.kind === 'byte') || state.agents[0];
}

function buildPaintShell(container) {
  container.innerHTML = `
    <div class="paint-shell">
      <div class="paint-top">
        <div>
          <div class="paint-title">${I('image', 15)} Képfestő</div>
          <div class="paint-sub">Írd le, mit szeretnél látni – a TreeAI képet készít, és elmenti a kiválasztott ügynök <code>kepek</code> mappájába.</div>
        </div>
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
            <input id="paintModel" class="input" type="text" value="${esc(state.paint.model || state.settings?.provider?.imageModel || '')}" placeholder="${state.settings?.provider?.type === 'demo' ? 'demó módban nem kell' : 'gpt-image-1'}">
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
  container.querySelector('#paintModel').addEventListener('input', (e) => { state.paint.model = e.target.value; });
  container.querySelector('#paintGo').addEventListener('click', generatePaint);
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
  renderPaintResults();
}

function renderPaintResults() {
  const v = paintView(); if (!v) return;
  const box = $('#paintResults', v); if (!box) return;
  const p = state.paint;
  const go = $('#paintGo', v);
  if (go) { go.disabled = !!p.busy; go.innerHTML = p.busy ? `${I('clock', 14)} Készül…` : `${I('sparkles', 14)} Kép készítése`; }
  const parts = [];
  if (p.busy) {
    parts.push(`<div class="paint-busy"><div class="paint-spinner"></div><div><strong>Készül a kép…</strong><span>${p.demo ? 'A helyi generatív minta számítása néhány másodperc.' : 'A képszolgáltató dolgozik, ez akár fél percig is tarthat.'}</span></div></div>`);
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
        </div>
      </div>`).join('')}</div>`);
  } else if (!p.busy && !(p.errors && p.errors.length)) {
    parts.push(`<div class="paint-empty"><div class="paint-empty-ico">${I('image', 26)}</div><p>Még nincs kész kép. Írj le egy jelenetet, és nyomd meg a <strong>Kép készítése</strong> gombot.</p></div>`);
  }
  box.innerHTML = parts.join('');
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
