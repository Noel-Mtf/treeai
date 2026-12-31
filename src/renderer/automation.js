'use strict';
/* Automatizálás panel (0.3.0): háttérfeladatok (folytathatók), makrók (felvett receptek),
 * mappa-figyelők, visszavonás, és a zárt appnál is futó háttér (Windows Feladatütemező) állapota.
 * Minden a főfolyamat moduljaival beszél (jobs, macros, watchers, undo, background). */

function autoUI() {
  if (!ui.automation) ui.automation = { tab: 'jobs', busy: {}, bgLog: '', bgLogAt: 0, answers: {}, bgLoaded: false };
  return ui.automation;
}
function automationView() { return ui.panelViews.automation || null; }

function fmtAutoWhen(iso) {
  if (!iso) return '–';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '–';
  const now = new Date();
  const hm = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `ma ${hm}`;
  return `${d.toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' })} ${hm}`;
}
function fmtAutoAgo(iso) {
  if (!iso) return '–';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '–';
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (s < 10) return 'most';
  if (s < 60) return `${s} mp-cel ezelőtt`;
  if (s < 3600) return `${Math.round(s / 60)} perccel ezelőtt`;
  if (s < 86400) return `${Math.round(s / 3600)} órával ezelőtt`;
  return fmtAutoWhen(iso);
}

const JOB_STATUS_META = {
  queued: { label: 'Sorban', cls: 'muted' },
  running: { label: 'Fut', cls: 'warn' },
  needs_user: { label: 'Segítség kell', cls: 'warn' },
  interrupted: { label: 'Megszakadt', cls: 'warn' },
  paused: { label: 'Szünetel', cls: 'muted' },
  done: { label: 'Kész', cls: 'ok' },
  error: { label: 'Hiba', cls: 'err' },
  cancelled: { label: 'Leállítva', cls: 'muted' }
};

function buildAutomationShell(container) {
  container.innerHTML = `
    <div class="auto-shell">
      <div class="auto-tabs" role="tablist" aria-label="Automatizálás">
        <button class="auto-tab" role="tab" data-auto-tab="jobs">${I('clock', 13)} <span>Háttérfeladatok</span><span class="auto-tab-count" data-auto-count="jobs"></span></button>
        <button class="auto-tab" role="tab" data-auto-tab="macros">${I('play', 13)} <span>Makrók</span><span class="auto-tab-count" data-auto-count="macros"></span></button>
        <button class="auto-tab" role="tab" data-auto-tab="watchers">${I('folderOpen', 13)} <span>Mappa-figyelők</span><span class="auto-tab-count" data-auto-count="watchers"></span></button>
        <button class="auto-tab" role="tab" data-auto-tab="undo">${I('arrowLeft', 13)} <span>Visszavonás</span><span class="auto-tab-count" data-auto-count="undo"></span></button>
        <button class="auto-tab" role="tab" data-auto-tab="background">${I('sparkles', 13)} <span>Zárt appnál</span></button>
      </div>
      <div class="auto-body" id="automationBody"></div>
    </div>`;
  container.querySelectorAll('[data-auto-tab]').forEach((b) => b.addEventListener('click', () => {
    autoUI().tab = b.dataset.autoTab;
    renderAutomationView();
  }));
}

function activateAutomationForPanel(opts = {}) {
  const a = autoUI();
  if (opts && opts.tab && ['jobs', 'macros', 'watchers', 'undo', 'background'].includes(opts.tab)) a.tab = opts.tab;
  if (opts && opts.jobId) a.focusJob = opts.jobId;
  renderAutomationView();
  if (opts && opts.conversationId) { try { openConversation(opts.conversationId); } catch (_) { /* ignore */ } }
}

function renderAutomationView() {
  if (state.panel.open && state.panel.tab === 'automation') renderPanelHeader();
  const v = automationView(); if (!v) return;
  const a = autoUI();
  v.querySelectorAll('[data-auto-tab]').forEach((b) => {
    const on = b.dataset.autoTab === a.tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  const c = (state.jobs && state.jobs.counts) || {};
  const setCount = (key, text) => { const el = v.querySelector(`[data-auto-count="${key}"]`); if (el) el.textContent = text; };
  const jobActive = (c.running || 0) + (c.needs_user || 0) + (c.interrupted || 0);
  setCount('jobs', jobActive ? String(jobActive) : '');
  setCount('macros', String((state.macros && state.macros.total) || 0));
  setCount('watchers', String((state.watchers && state.watchers.active) || 0));
  setCount('undo', String((state.undo && state.undo.active) || 0));
  const body = $('#automationBody', v); if (!body) return;
  if (a.tab === 'jobs') renderJobsTab(body);
  else if (a.tab === 'macros') renderMacrosTab(body);
  else if (a.tab === 'watchers') renderWatchersTab(body);
  else if (a.tab === 'undo') renderUndoTab(body);
  else renderBackgroundTab(body);
}

/* ------------------------------ Háttérfeladatok -------------------------- */
function jobAgentMini(job) {
  const agent = agentById(job.agentId);
  if (!agent) return `<span class="mini-agent">${I('bot', 12)} ${esc(job.agentId || 'Byte')}</span>`;
  return `<span class="mini-agent"><span class="mini-avatar">${agent.avatarData ? `<img src="${agent.avatarData}" alt="">` : esc(agent.emoji || '🤖')}</span>${esc(agent.name)}</span>`;
}

function jobCardHtml(j) {
  const meta = JOB_STATUS_META[j.status] || { label: j.status || '–', cls: 'muted' };
  const canResume = ['needs_user', 'interrupted', 'paused'].includes(j.status);
  const active = ['queued', 'running'].includes(j.status) || !!j.running;
  const waiting = j.waiting && (j.status === 'needs_user' || j.status === 'interrupted' || j.status === 'paused');
  const events = (j.events || []).slice(-6);
  const a = autoUI();
  const focus = a.focusJob && a.focusJob === j.id;
  return `<div class="auto-card job-card ${esc(j.status || '')} ${focus ? 'focus' : ''}" data-job-id="${esc(j.id)}">
    <div class="auto-card-head">
      <div class="grow">
        <div class="auto-card-title">${esc(j.title || 'Háttérfeladat')}</div>
        <div class="auto-card-meta">
          ${jobAgentMini(j)}
          <span class="auto-badge ${meta.cls}">${active ? `<span class="spin">${I('refresh', 10)}</span> ` : ''}${esc(meta.label)}</span>
          <span class="auto-meta-item">${I('clock', 11)} ${esc(fmtAutoWhen(j.updatedAt || j.createdAt))}</span>
          ${j.steps ? `<span class="auto-meta-item">${j.steps} lépés${j.rounds ? ` · ${j.rounds} kör` : ''}</span>` : ''}
          ${j.resumeCount ? `<span class="auto-meta-item">${j.resumeCount}× folytatva</span>` : ''}
          ${j.source === 'watcher' ? '<span class="auto-meta-item">mappa-figyelőből</span>' : ''}
        </div>
      </div>
    </div>
    ${j.instruction ? `<div class="auto-card-text">${esc(String(j.instruction).slice(0, 280))}${String(j.instruction).length > 280 ? '…' : ''}</div>` : ''}
    ${waiting ? `<div class="auto-wait">
      <div class="auto-wait-title">${I('alert', 12)} Segítségedre van szükség</div>
      <div class="auto-wait-text">${esc(String(j.waiting.reason || 'Válaszra vár.')).slice(0, 700)}</div>
      ${j.waiting.url ? `<div class="auto-wait-url">${esc(String(j.waiting.url).slice(0, 300))}</div>` : ''}
    </div>` : ''}
    ${canResume ? `<div class="auto-resume"><textarea class="input auto-answer" rows="2" data-job-answer="${esc(j.id)}" placeholder="Írd meg, mit tegyek (pl. „kész, folytasd”), vagy hagyd üresen: ott folytatja, ahol abbahagyta.">${esc(a.answers[j.id] || '')}</textarea></div>` : ''}
    ${j.error ? `<pre class="auto-error">${esc(String(j.error).slice(0, 500))}</pre>` : ''}
    ${j.result && j.status === 'done' ? `<details class="auto-result"><summary>Eredmény</summary><div class="auto-result-body">${MD.render(String(j.result).slice(0, 1500))}</div></details>` : ''}
    ${events.length ? `<details class="auto-events"><summary>Napló (${(j.events || []).length})</summary><div class="auto-event-list">${events.map((e) => `<div class="auto-event"><span class="auto-event-time">${esc(fmtAutoWhen(e.at))}</span><span>${esc(e.text || '')}</span></div>`).join('')}</div></details>` : ''}
    <div class="auto-actions">
      ${canResume ? `<button class="btn btn-primary btn-sm" data-job-resume="${esc(j.id)}">${I('play', 12)} Folytatás</button>` : ''}
      ${active ? `<button class="btn btn-ghost btn-sm danger-text" data-job-cancel="${esc(j.id)}">${I('stop', 12)} Leállítás</button>` : ''}
      ${j.conversationId ? `<button class="btn btn-ghost btn-sm" data-job-open="${esc(j.id)}">${I('note', 12)} Beszélgetés</button>` : ''}
      ${!active ? `<button class="btn btn-ghost btn-sm danger-text" data-job-remove="${esc(j.id)}">${I('trash', 12)} Törlés</button>` : ''}
    </div>
  </div>`;
}

function renderJobsTab(body) {
  const st = state.jobs || { jobs: [], counts: {} };
  const c = st.counts || {};
  const jobs = st.jobs || [];
  body.innerHTML = `
    <div class="auto-head">
      <div>
        <div class="auto-title">Háttérfeladatok</div>
        <div class="auto-sub">Az ügynökök a háttérben dolgoznak tovább, akkor is, ha közben más beszélgetésben vagy, és akkor is, ha bezárod az appot (ha a zárt appnál futó háttér be van kapcsolva). Ha megszakadnak vagy elakadnak, itt folytathatók.</div>
      </div>
      <button class="btn btn-ghost btn-sm" data-auto-refresh="jobs">${I('refresh', 12)} Frissítés</button>
    </div>
    <div class="auto-chips">
      <span class="auto-chip warn">${I('refresh', 11)} Fut: ${c.running || 0}</span>
      <span class="auto-chip warn">${I('alert', 11)} Segítség kell: ${c.needs_user || 0}</span>
      <span class="auto-chip">${I('refresh', 11)} Megszakadt: ${c.interrupted || 0}</span>
      <span class="auto-chip ok">${I('check', 11)} Kész: ${c.done || 0}</span>
      <span class="auto-chip err">${I('alert', 11)} Hiba: ${c.error || 0}</span>
    </div>
    ${jobs.length ? `<div class="auto-list">${jobs.map(jobCardHtml).join('')}</div>` : `<div class="auto-empty">
      <div class="auto-empty-ico">${I('clock', 24)}</div>
      <h4>Még nincs háttérfeladat</h4>
      <p>Írd meg bármelyik TreeBitnek vagy TreeByte-nak: „<em>Indíts háttérfeladatot Byte-nak: …</em>”, és a munka a háttérben, saját beszélgetésben folyik tovább. Ide akkor is visszatérhetsz, ha közben mást csinálsz.</p>
    </div>`}`;

  body.querySelectorAll('[data-auto-refresh]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('jobs:list');
    if (res.state) state.jobs = res.state;
    renderAutomationView();
  }));
  body.querySelectorAll('[data-job-answer]').forEach((t) => t.addEventListener('input', () => { autoUI().answers[t.dataset.jobAnswer] = t.value; }));
  body.querySelectorAll('[data-job-resume]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.jobResume;
    const ta = body.querySelector(`[data-job-answer="${CSS.escape(id)}"]`);
    const answer = ta ? ta.value.trim() : '';
    b.disabled = true; b.innerHTML = `${I('refresh', 12)} Folytatás…`;
    const res = await inv('jobs:resume', { id, answer });
    if (res.state) state.jobs = res.state;
    if (!res.ok) { toast(res.error || 'A folytatás nem indult el.', 'error'); renderAutomationView(); return; }
    delete autoUI().answers[id];
    toast('Folytatom ott, ahol abbahagyta.');
    if (res.job && res.job.conversationId) { try { openConversation(res.job.conversationId); } catch (_) { /* ignore */ } }
    renderAutomationView();
  }));
  body.querySelectorAll('[data-job-cancel]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('jobs:cancel', b.dataset.jobCancel);
    if (res.state) state.jobs = res.state;
    toast(res.ok ? 'A háttérfeladat leállítva.' : (res.error || 'Nem sikerült leállítani.'), res.ok ? '' : 'error');
    renderAutomationView();
  }));
  body.querySelectorAll('[data-job-remove]').forEach((b) => b.addEventListener('click', async () => {
    const j = (state.jobs.jobs || []).find((x) => x.id === b.dataset.jobRemove); if (!j) return;
    const ok = await confirmDialog({ title: 'Háttérfeladat törlése', message: `Törlöd a(z) „${j.title}” háttérfeladatot a listából? A beszélgetése megmarad.`, confirmLabel: 'Törlés', danger: true });
    if (!ok) return;
    const res = await inv('jobs:remove', j.id);
    if (res.state) state.jobs = res.state;
    toast(res.ok ? 'A háttérfeladat törölve.' : (res.error || 'Nem sikerült törölni.'), res.ok ? '' : 'error');
    renderAutomationView();
  }));
  body.querySelectorAll('[data-job-open]').forEach((b) => b.addEventListener('click', async () => {
    const j = (state.jobs.jobs || []).find((x) => x.id === b.dataset.jobOpen);
    if (j && j.conversationId) { try { await openConversation(j.conversationId); } catch (_) { /* ignore */ } }
  }));
}

/* --------------------------------- Makrók -------------------------------- */
function macroCardHtml(m) {
  const agent = m.agentId ? agentById(m.agentId) : null;
  const steps = m.steps || [];
  return `<div class="auto-card macro-card" data-macro-id="${esc(m.id)}">
    <div class="auto-card-head">
      <div class="grow">
        <div class="auto-card-title">${I('play', 12)} ${esc(m.name)}</div>
        <div class="auto-card-meta">
          <span class="auto-meta-item">${steps.length} lépés</span>
          ${agent ? `<span class="mini-agent"><span class="mini-avatar">${agent.avatarData ? `<img src="${agent.avatarData}" alt="">` : esc(agent.emoji || '🤖')}</span>${esc(agent.name)}</span>` : ''}
          ${m.runCount ? `<span class="auto-meta-item">${m.runCount}× futtatva · legutóbb ${esc(fmtAutoWhen(m.lastRunAt))}</span>` : '<span class="auto-meta-item">még nem futott</span>'}
        </div>
      </div>
    </div>
    ${m.description ? `<div class="auto-card-text">${esc(m.description)}</div>` : ''}
    ${steps.length ? `<details class="auto-steps"><summary>Lépések megtekintése</summary><ol class="auto-step-list">${steps.map((s) => `<li><code>${esc(s.tool)}</code> <span class="muted">${esc(JSON.stringify(s.args || {}).slice(0, 150))}</span></li>`).join('')}</ol></details>` : ''}
    <div class="auto-actions">
      <button class="btn btn-primary btn-sm" data-macro-run="${esc(m.id)}" ${steps.length ? '' : 'disabled'}>${I('play', 12)} Futtatás</button>
      ${m.lastConversationId ? `<button class="btn btn-ghost btn-sm" data-macro-open="${esc(m.id)}">${I('note', 12)} Legutóbbi futás</button>` : ''}
      <button class="btn btn-ghost btn-sm danger-text" data-macro-delete="${esc(m.id)}">${I('trash', 12)} Törlés</button>
    </div>
  </div>`;
}

function renderMacrosTab(body) {
  const st = state.macros || { macros: [], recordings: [] };
  const macros = st.macros || [];
  const recs = st.recordings || [];
  const curConv = state.convId;
  body.innerHTML = `
    <div class="auto-head">
      <div>
        <div class="auto-title">Makrók</div>
        <div class="auto-sub">Egy egyszer végigcsinált folyamat „receptként” elmentve: legközelebb egy szóra, lépésről lépésre újra lejátssza az ügynök.</div>
      </div>
      <div class="row">
        <button class="btn btn-primary btn-sm" data-auto-record ${curConv ? '' : 'disabled'} title="${curConv ? 'Felvétel indítása a mostani beszélgetésben' : 'Nyiss meg egy beszélgetést a felvételhez'}">${I('play', 13)} Felvétel indítása</button>
        <button class="btn btn-ghost btn-sm" data-auto-refresh="macros" title="Frissítés">${I('refresh', 12)}</button>
      </div>
    </div>
    ${recs.length ? recs.map((r) => `<div class="auto-rec" data-rec-conv="${esc(r.conversationId)}">
      <div class="auto-rec-ico"><span class="rec-dot"></span></div>
      <div class="grow"><div class="auto-rec-title">Felvétel folyik: „${esc(r.name)}”</div>
        <div class="auto-rec-sub">${r.stepCount || 0} lépés felvéve · kezdete ${esc(fmtAutoWhen(r.startedAt))} · a mostani beszélgetésben csináld végig a folyamatot, aztán itt állítsd le.</div></div>
      <button class="btn btn-primary btn-sm" data-rec-stop="${esc(r.conversationId)}">${I('check', 12)} Leállítás és mentés</button>
      <button class="btn btn-ghost btn-sm" data-rec-cancel="${esc(r.conversationId)}">Elvetés</button>
    </div>`).join('') : ''}
    ${macros.length ? `<div class="auto-list">${macros.map(macroCardHtml).join('')}</div>` : `<div class="auto-empty">
      <div class="auto-empty-ico">${I('play', 24)}</div>
      <h4>Még nincs makró</h4>
      <p>Nyiss meg egy beszélgetést, indítsd el a felvételt, csináld végig a folyamatot (pl. „töltsd le a számlát, mentsd a Számlák mappába”), majd állítsd le. Utána a „<em>Futtasd a(z) … makrót</em>” utasításra vagy innen egy kattintással újra lejátssza.</p>
    </div>`}`;

  body.querySelectorAll('[data-auto-refresh]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('macros:list');
    if (res.state) state.macros = res.state;
    renderAutomationView();
  }));
  const recBtn = body.querySelector('[data-auto-record]');
  if (recBtn) recBtn.addEventListener('click', () => openMacroRecordModal());
  body.querySelectorAll('[data-rec-stop]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const res = await inv('macros:record:stop', { conversationId: b.dataset.recStop });
    if (res.state) state.macros = res.state;
    if (!res.ok) toast(res.error || 'Nem sikerült menteni a felvételt.', 'error');
    else toast(`A makró elmentve (${res.steps} lépés): „${res.macro ? res.macro.name : ''}”.`);
    renderAutomationView();
  }));
  body.querySelectorAll('[data-rec-cancel]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('macros:record:stop', { conversationId: b.dataset.recCancel, save: false });
    if (res.state) state.macros = res.state;
    toast('A felvétel elvetve.');
    renderAutomationView();
  }));
  body.querySelectorAll('[data-macro-run]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.macroRun;
    b.disabled = true; b.innerHTML = `${I('refresh', 12)} Indítás…`;
    const res = await inv('macros:run', { id, conversationId: state.convId || undefined });
    if (!res.ok) { toast(res.error || 'A makró futtatása nem indult el.', 'error'); renderAutomationView(); return; }
    toast('Lejátszom a makrót lépésről lépésre.');
    if (res.conversationId && res.conversationId !== state.convId) { try { await openConversation(res.conversationId); } catch (_) { /* ignore */ } }
    renderAutomationView();
  }));
  body.querySelectorAll('[data-macro-open]').forEach((b) => b.addEventListener('click', async () => {
    const m = (state.macros.macros || []).find((x) => x.id === b.dataset.macroOpen);
    if (m && m.lastConversationId) { try { await openConversation(m.lastConversationId); } catch (_) { /* ignore */ } }
  }));
  body.querySelectorAll('[data-macro-delete]').forEach((b) => b.addEventListener('click', async () => {
    const m = (state.macros.macros || []).find((x) => x.id === b.dataset.macroDelete); if (!m) return;
    const ok = await confirmDialog({ title: 'Makró törlése', message: `Biztosan törlöd a(z) „${m.name}” makrót? A korábbi futásai a beszélgetésekben megmaradnak.`, confirmLabel: 'Törlés', danger: true });
    if (!ok) return;
    const res = await inv('macros:delete', m.id);
    if (res.state) state.macros = res.state;
    toast(res.ok ? 'A makró törölve.' : (res.error || 'Nem sikerült törölni.'), res.ok ? '' : 'error');
    renderAutomationView();
  }));
}

function openMacroRecordModal() {
  const convId = state.convId;
  if (!convId) { toast('Nyiss meg egy beszélgetést, amelyben a folyamatot végigcsinálod, aztán indítsd el a felvételt.', 'error'); return; }
  const recs = (state.macros && state.macros.recordings) || [];
  if (recs.some((r) => r.conversationId === convId)) { toast('Ebben a beszélgetésben már folyik a felvétel.'); return; }
  const ownerAgentId = state.conversation && state.conversation.ownerType === 'agent' ? state.conversation.ownerId : null;
  const agent = ownerAgentId ? agentById(ownerAgentId) : null;
  openModal(`${modalHeader('Makró felvétele', 'Minden sikeres művelet bekerül a receptbe – utána egy szóra újra lejátszható.')}
    <div class="modal-body">
      <div class="field"><label for="macroRecName">Makró neve</label><input id="macroRecName" class="input" type="text" placeholder="pl. Számla letöltése és mentése" autofocus></div>
      <div class="field"><label for="macroRecDesc">Leírás <span class="hint">opcionális</span></label><input id="macroRecDesc" class="input" type="text" placeholder="Mit csinál ez a recept?"></div>
      <div class="hint">A felvétel a mostani beszélgetésben folyik${agent ? ` (${esc(agent.name)})` : ''}. Csináld végig a folyamatot a chatben; ha kész, itt vagy a chatben írd: „állítsd le a felvételt”.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="macroRecStart">${I('play', 14)} Felvétel indítása</button></div>`);
  const go = async () => {
    const name = $('#macroRecName').value.trim() || 'Makró';
    const description = $('#macroRecDesc').value.trim();
    const btn = $('#macroRecStart'); if (btn) btn.disabled = true;
    const res = await inv('macros:record:start', { conversationId: convId, name, description, agentId: ownerAgentId });
    if (btn) btn.disabled = false;
    if (res.state) state.macros = res.state;
    if (!res.ok) { toast(res.error || 'Nem sikerült elindítani a felvételt.', 'error'); return; }
    closeModal(true);
    toast(`Felvétel folyik: „${name}”. Csináld végig a folyamatot, aztán írd: „állítsd le a felvételt”.`);
    renderAutomationView();
  };
  $('#macroRecStart').addEventListener('click', go);
  $('#macroRecName').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
}

/* ----------------------------- Mappa-figyelők ---------------------------- */
function watcherCardHtml(w) {
  const agent = agentById(w.agentId);
  const runs = (w.runs || []).slice(0, 4);
  return `<div class="auto-card watcher-card ${w.enabled ? '' : 'disabled'}" data-watcher-id="${esc(w.id)}">
    <div class="auto-card-head">
      <div class="grow">
        <div class="auto-card-title">${I('folderOpen', 12)} <span class="watcher-path" title="${esc(w.folder)}">${esc(w.folder)}</span></div>
        <div class="auto-card-meta">
          ${agent ? `<span class="mini-agent"><span class="mini-avatar">${agent.avatarData ? `<img src="${agent.avatarData}" alt="">` : esc(agent.emoji || '🤖')}</span>${esc(agent.name)}</span>` : `<span class="mini-agent">${esc(w.agentId || 'Byte')}</span>`}
          <span class="auto-badge ${w.enabled ? 'ok' : 'muted'}">${w.enabled ? 'Figyeli' : 'Kikapcsolva'}</span>
          ${(w.patterns || []).length ? `<span class="auto-meta-item">${I('file', 11)} ${esc(w.patterns.join(', '))}</span>` : ''}
          ${w.recursive ? '<span class="auto-meta-item">almappákkal</span>' : ''}
          <span class="auto-meta-item" title="${esc(w.lastScanAt || '')}">${I('clock', 11)} utolsó ellenőrzés: ${esc(fmtAutoAgo(w.lastScanAt))}</span>
        </div>
      </div>
      <label class="switch" title="Figyelő be- vagy kikapcsolása">
        <input type="checkbox" data-watch-toggle="${esc(w.id)}" ${w.enabled ? 'checked' : ''}>
        <span class="track"></span>
      </label>
    </div>
    ${w.instruction ? `<div class="auto-card-text">${esc(String(w.instruction).slice(0, 260))}${String(w.instruction).length > 260 ? '…' : ''}</div>` : '<div class="auto-card-text muted">Nincs utasítás megadva – az ügynök az új fájlt a saját megítélése szerint dolgozza fel.</div>'}
    ${w.lastError ? `<pre class="auto-error">${esc(String(w.lastError).slice(0, 400))}</pre>` : ''}
    ${runs.length ? `<details class="auto-events"><summary>Utóbbi találatok (${(w.runs || []).length})</summary><div class="auto-event-list">${runs.map((r) => `<div class="auto-event"><span class="auto-event-time">${esc(fmtAutoWhen(r.at))}</span><span>${r.error ? `Hiba: ${esc(String(r.error).slice(0, 140))}` : `${esc(String(r.file || '').split(/[\\\\/]/).pop())}${r.jobId ? ' – háttérfeladat elindítva' : ''}`}</span></div>`).join('')}</div></details>` : ''}
    <div class="auto-actions">
      <button class="btn btn-soft btn-sm" data-watch-scan="${esc(w.id)}">${I('refresh', 12)} Most nézze át</button>
      <button class="btn btn-ghost btn-sm" data-watch-edit="${esc(w.id)}">${I('edit', 12)} Szerkesztés</button>
      <button class="btn btn-ghost btn-sm danger-text" data-watch-remove="${esc(w.id)}">${I('trash', 12)} Törlés</button>
    </div>
  </div>`;
}

function renderWatchersTab(body) {
  const st = state.watchers || { watchers: [] };
  const list = st.watchers || [];
  body.innerHTML = `
    <div class="auto-head">
      <div>
        <div class="auto-title">Mappa-figyelők</div>
        <div class="auto-sub">Ha új fájl érkezik a mappába (számla, letöltött fájl, kép), az ágens magától elindít egy háttérfeladatot, és feldolgozza – akkor is, ha az app zárt (bekapcsolt háttérfutásnál).</div>
      </div>
      <button class="btn btn-primary btn-sm" data-watch-new>${I('plus', 13)} Mappa hozzáadása</button>
    </div>
    ${list.length ? `<div class="auto-list">${list.map(watcherCardHtml).join('')}</div>` : `<div class="auto-empty">
      <div class="auto-empty-ico">${I('folderOpen', 24)}</div>
      <h4>Még nincs figyelt mappa</h4>
      <p>Adj hozzá egy mappát (pl. a Letöltések mappát), mondd meg, melyik ügynök foglalkozzon vele és mit tegyen: az új fájlokat magától feldolgozza.</p>
      <button class="btn btn-primary btn-sm" data-watch-new>${I('plus', 13)} Első mappa hozzáadása</button>
    </div>`}`;

  body.querySelectorAll('[data-watch-new]').forEach((b) => b.addEventListener('click', () => openWatcherModal(null)));
  body.querySelectorAll('[data-watch-toggle]').forEach((c) => c.addEventListener('change', async () => {
    const res = await inv('watchers:toggle', { id: c.dataset.watchToggle, enabled: c.checked });
    if (res.state) state.watchers = res.state;
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani.', 'error');
    renderAutomationView();
  }));
  body.querySelectorAll('[data-watch-scan]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; b.innerHTML = `${I('refresh', 12)} Átnézés…`;
    const res = await inv('watchers:scan', b.dataset.watchScan);
    if (res.state) state.watchers = res.state;
    const n = res.result && res.result.triggered ? res.result.triggered.length : 0;
    toast(n ? `${n} új fájl – a feldolgozás elindult.` : (res.ok ? 'Nincs új fájl a mappában.' : (res.error || 'Az átnézés nem sikerült.')), res.ok ? '' : 'error');
    renderAutomationView();
  }));
  body.querySelectorAll('[data-watch-edit]').forEach((b) => b.addEventListener('click', () => {
    const w = (state.watchers.watchers || []).find((x) => x.id === b.dataset.watchEdit);
    if (w) openWatcherModal(w);
  }));
  body.querySelectorAll('[data-watch-remove]').forEach((b) => b.addEventListener('click', async () => {
    const w = (state.watchers.watchers || []).find((x) => x.id === b.dataset.watchRemove); if (!w) return;
    const ok = await confirmDialog({ title: 'Mappa-figyelő törlése', message: `Törlöd a(z) „${w.folder}” mappa figyelését? A már elindított feladatok megmaradnak.`, confirmLabel: 'Törlés', danger: true });
    if (!ok) return;
    const res = await inv('watchers:remove', w.id);
    if (res.state) state.watchers = res.state;
    toast(res.ok ? 'A mappa-figyelő törölve.' : (res.error || 'Nem sikerült törölni.'), res.ok ? '' : 'error');
    renderAutomationView();
  }));
}

function openWatcherModal(w) {
  const agents = state.agents || [];
  const defAgent = (w && w.agentId) || (agents.find((a) => a.kind === 'byte') || agents[0] || {}).id || '';
  openModal(`${modalHeader(w ? 'Mappa-figyelő szerkesztése' : 'Új mappa-figyelő', 'Ha új fájl érkezik a mappába, az ügynök magától feldolgozza.')}
    <div class="modal-body">
      <div class="field"><label for="watchFolder">Mappa</label>
        <div class="input-group"><input id="watchFolder" class="input" type="text" value="${esc((w && w.folder) || '')}" placeholder="pl. C:\\Users\\Te\\Downloads" autocomplete="off"><button class="btn btn-sm" id="watchPick">${I('folderOpen', 13)} Tallózás…</button></div></div>
      <div class="field"><label for="watchAgent">Ügynök, aki feldolgozza</label>
        <select id="watchAgent" class="input">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === defAgent ? 'selected' : ''}>${esc(a.emoji || '🤖')} ${esc(a.name)} (${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'})</option>`).join('')}</select></div>
      <div class="field"><label for="watchInstr">Utasítás <span class="hint">ezt kapja meg az ügynök az új fájllal</span></label>
        <textarea id="watchInstr" class="input" rows="3" placeholder="pl. Olvasd el az új számlát, és foglald össze: összeg, határidő, kibocsátó. Mentsd el a lényeget egy jegyzetbe.">${esc((w && w.instruction) || '')}</textarea></div>
      <div class="field"><label for="watchPatterns">Fájlminta <span class="hint">opcionális, vesszővel elválasztva: *.pdf, *.jpg</span></label><input id="watchPatterns" class="input" type="text" value="${esc(((w && w.patterns) || []).join(', '))}" placeholder="*.pdf, *.png" autocomplete="off"></div>
      <label class="check"><input type="checkbox" id="watchRecursive" ${w && w.recursive ? 'checked' : ''}><span>Almappák figyelése is</span></label>
      ${w ? '' : `<label class="check"><input type="checkbox" id="watchExisting"><span>A már most a mappában lévő fájlokat is dolgozza fel</span></label>`}
      <label class="check"><input type="checkbox" id="watchEnabled" ${w ? (w.enabled ? 'checked' : '') : 'checked'}><span>Bekapcsolva</span></label>
      <div class="hint" style="margin-top:8px">A figyelő néhány másodpercenként átnézi a mappát; a még íródó (nem stabil) fájlokra megvár, amíg elkészülnek.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="watchSave">${I('check', 14)} ${w ? 'Módosítások mentése' : 'Figyelő létrehozása'}</button></div>`);
  $('#watchPick').addEventListener('click', async () => {
    const res = await inv('watchers:pick-folder');
    if (res.ok && res.folder) $('#watchFolder').value = res.folder;
  });
  $('#watchSave').addEventListener('click', async () => {
    const folder = $('#watchFolder').value.trim();
    if (!folder) { toast('Add meg a figyelni kívánt mappát.', 'error'); $('#watchFolder').focus(); return; }
    const payload = {
      folder,
      agentId: $('#watchAgent').value,
      instruction: $('#watchInstr').value.trim(),
      patterns: $('#watchPatterns').value,
      recursive: $('#watchRecursive').checked,
      enabled: $('#watchEnabled').checked
    };
    if (!w) payload.includeExisting = $('#watchExisting').checked;
    $('#watchSave').disabled = true;
    const res = w ? await inv('watchers:update', { id: w.id, patch: payload }) : await inv('watchers:add', payload);
    $('#watchSave').disabled = false;
    if (res.state) state.watchers = res.state;
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni a mappa-figyelőt.', 'error'); return; }
    closeModal(true);
    toast(w ? 'A mappa-figyelő módosítva.' : 'A mappa figyelése elindult.');
    renderAutomationView();
  });
}

/* ------------------------------ Visszavonás ------------------------------ */
const UNDO_KIND_LABEL = { file: 'Fájl', fk: 'Fájltudás', editor: 'Szerkesztő', editor_disk: 'Mentett fájl', note: 'Jegyzet' };
function renderUndoTab(body) {
  const st = state.undo || { entries: [] };
  const entries = st.entries || [];
  body.innerHTML = `
    <div class="auto-head">
      <div>
        <div class="auto-title">Visszavonás</div>
        <div class="auto-sub">Az ügynök fájl-, szerkesztő- és jegyzetműveletei előtt pillanatkép készül. Ha elrontott valamit, itt egy kattintással visszaállítható az előző állapot.</div>
      </div>
      <div class="row">
        <button class="btn btn-soft btn-sm" data-undo-last ${entries.some((e) => !e.reverted) ? '' : 'disabled'}>${I('arrowLeft', 12)} Legutóbbi visszavonása</button>
        <button class="btn btn-ghost btn-sm" data-auto-refresh="undo" title="Frissítés">${I('refresh', 12)}</button>
      </div>
    </div>
    ${entries.length ? `<div class="auto-list">${entries.map((e) => `<div class="auto-card undo-card ${e.reverted ? 'reverted' : ''}" data-undo-id="${esc(e.id)}">
      <div class="auto-card-head">
        <div class="grow">
          <div class="auto-card-title">${I(e.kind === 'note' ? 'note' : (e.kind === 'editor' || e.kind === 'editor_disk') ? 'edit' : 'file', 12)} ${esc(e.label || e.tool || 'Művelet')}</div>
          <div class="auto-card-meta">
            <span class="auto-badge ${e.reverted ? 'muted' : 'ok'}">${e.reverted ? 'Visszavonva' : 'Visszavonható'}</span>
            <span class="auto-meta-item">${esc(UNDO_KIND_LABEL[e.kind] || e.kind || '')}</span>
            <span class="auto-meta-item">${I('clock', 11)} ${esc(fmtAutoWhen(e.at))}</span>
            ${e.path ? `<span class="auto-meta-item" title="${esc(e.path)}">${esc(String(e.path).split(/[\\\\/]/).slice(-2).join('/'))}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="auto-actions">
        ${e.reverted ? `<span class="muted" style="font-size:11px">Visszavonva: ${esc(fmtAutoWhen(e.revertedAt))}</span>` : `<button class="btn btn-soft btn-sm" data-undo-revert="${esc(e.id)}">${I('arrowLeft', 12)} Visszaállítás</button>`}
      </div>
    </div>`).join('')}</div>` : `<div class="auto-empty">
      <div class="auto-empty-ico">${I('arrowLeft', 24)}</div>
      <h4>Még nincs visszavonható művelet</h4>
      <p>Amikor az ügynök fájlt ír, szerkesztő dokumentumot vagy jegyzetet módosít, ide pillanatkép készül. A chatben a „<em>vondd vissza</em>” utasításra vagy itt is visszaállítható.</p>
    </div>`}`;

  body.querySelectorAll('[data-auto-refresh]').forEach((b) => b.addEventListener('click', async () => {
    const res = await inv('undo:list');
    if (res.state) state.undo = res.state;
    renderAutomationView();
  }));
  const lastBtn = body.querySelector('[data-undo-last]');
  if (lastBtn) lastBtn.addEventListener('click', async () => {
    lastBtn.disabled = true;
    const res = await inv('undo:revertLast', { conversationId: state.convId || undefined });
    if (res.state) state.undo = res.state;
    toast(res.ok ? (res.message || 'Visszavonva.') : (res.error || 'Nem sikerült visszavonni.'), res.ok ? '' : 'error');
    renderAutomationView();
  });
  body.querySelectorAll('[data-undo-revert]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const res = await inv('undo:revert', b.dataset.undoRevert);
    if (res.state) state.undo = res.state;
    toast(res.ok ? (res.message || 'Visszaállítva.') : (res.error || 'Nem sikerült visszaállítani.'), res.ok ? '' : 'error');
    renderAutomationView();
  }));
}

/* ------------------------ Zárt appnál futó háttér ------------------------ */
function bgLastRunHtml(last) {
  if (!last) return '<span class="muted">Még nem futott.</span>';
  if (last.skipped === 'app-running') return `Az app nyitva volt (${esc(fmtAutoWhen(last.startedAt))}), ezért a csendes futás kihagyta a munkát – ilyenkor az app maga végzi.`;
  const parts = [];
  parts.push(`mappa-figyelők: ${last.watchers || 0}`);
  parts.push(`folytatott feladatok: ${last.resumed || 0}`);
  parts.push(`ütemezett feladatok: ${last.scheduled || 0}`);
  return `${esc(fmtAutoWhen(last.finishedAt || last.startedAt))} – ${esc(parts.join(' · '))}${last.error ? ` · hiba: ${esc(String(last.error).slice(0, 160))}` : ''}`;
}

function renderBackgroundTab(body) {
  const bg = state.background || {};
  const a = autoUI();
  const supported = !!bg.supported;
  const auto = state.settings.automation || {};
  const mins = Number(bg.intervalMinutes || auto.intervalMinutes || 1);
  const last = bg.lastRun;
  body.innerHTML = `
    <div class="auto-head">
      <div>
        <div class="auto-title">Zárt appnál is fusson</div>
        <div class="auto-sub">Ha az app be van zárva, a Windows Feladatütemezője időnként csendben elindítja a TreeAI-t háttér módban: lefuttatja az esedékes ütemezett feladatokat, átnézi a mappa-figyelőket, és folytatja a megszakadt háttérfeladatokat – ablak nélkül, majd kilép.</div>
      </div>
    </div>
    <div class="auto-card bg-card">
      <div class="bg-row">
        <div class="grow">
          <div class="bg-title">Automatikus háttérfutás zárt appnál</div>
          <div class="bg-sub">${supported ? (bg.registered ? `Bekapcsolva – a(z) „${esc(bg.taskName || 'TreeAI-Background-Run')}” feladat ${mins} percenként fut.` : 'Kikapcsolva. Bekapcsolva a Windows Feladatütemezőjében regisztrálom a feladatot.') : 'Ez a kapcsoló Windowson működik: ott regisztrálja a Feladatütemező-feladatot. Ezen a rendszeren a csendes háttérfutás kézzel is kipróbálható a lenti „Most futtatás” gombbal.'}</div>
        </div>
        <label class="switch" title="${supported ? 'Automatikus háttérfutás be- vagy kikapcsolása' : 'Csak Windowson érhető el'}">
          <input type="checkbox" id="bgRunToggle" ${bg.registered ? 'checked' : ''} ${supported ? '' : 'disabled'}>
          <span class="track"></span>
        </label>
      </div>
      <div class="bg-grid">
        <div class="bg-field"><label for="bgInterval">Milyen gyakran nézze át?</label>
          <select id="bgInterval" class="input" ${supported ? '' : 'disabled'}>${[1, 5, 10, 15, 30].map((m) => `<option value="${m}" ${mins === m ? 'selected' : ''}>${m} percenként</option>`).join('')}</select></div>
        <div class="bg-field"><label>Állapot</label>
          <div class="bg-state">${bg.registered ? `<span class="auto-badge ok">${I('check', 11)} Regisztrálva</span>` : `<span class="auto-badge muted">Nincs regisztrálva</span>`}${bg.appOpen ? ' <span class="auto-badge warn">Az app most nyitva van</span>' : ''}</div></div>
      </div>
      ${supported ? '' : `<div class="hint" style="margin-top:6px">${esc(bg.error || 'A Windows Feladatütemező csak Windowson érhető el.')}</div>`}
      ${bg.lastError ? `<pre class="auto-error">${esc(String(bg.lastError).slice(0, 400))}</pre>` : ''}
      <div class="bg-kv"><span>Feladat neve</span><code>${esc(bg.taskName || 'TreeAI-Background-Run')}</code></div>
      <div class="bg-kv"><span>Parancs</span><code>${esc(bg.command || '–')}</code></div>
      <div class="bg-kv"><span>Utolsó regisztrálás</span><span>${esc(auto.lastRegisteredAt ? fmtAutoWhen(auto.lastRegisteredAt) : '–')}</span></div>
      <div class="bg-kv"><span>Legutóbbi háttérfutás</span><span>${bgLastRunHtml(last)}</span></div>
      <div class="auto-actions">
        <button class="btn btn-soft btn-sm" id="bgRunNow">${I('play', 12)} Most futtatás</button>
        <button class="btn btn-ghost btn-sm" id="bgLogRefresh">${I('refresh', 12)} Napló frissítése</button>
      </div>
    </div>
    <div class="auto-sub" style="margin:14px 0 6px">Háttérnapló (${esc(bg.logFile || 'logs/background.log')})</div>
    <pre class="bg-log" id="bgLog">${esc(a.bgLog || 'Még nincs naplóbejegyzés.')}</pre>`;

  const toggle = body.querySelector('#bgRunToggle');
  if (toggle) toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
    toggle.disabled = true;
    const res = await inv('background:set', { enabled, intervalMinutes: mins });
    if (res.background) state.background = res.background;
    if (res.log !== undefined) { a.bgLog = res.log; a.bgLogAt = Date.now(); }
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani a háttérfutást.', 'error');
    else toast(enabled ? 'Bekapcsolva: zárt appnál is dolgozik majd.' : 'Kikapcsolva: zárt appnál nem fut.');
    renderAutomationView();
  });
  const interval = body.querySelector('#bgInterval');
  if (interval) interval.addEventListener('change', async () => {
    const m = Number(interval.value) || 1;
    const res = await inv('background:set', { enabled: !!bg.registered, intervalMinutes: m });
    if (res.background) state.background = res.background;
    if (res.log !== undefined) { a.bgLog = res.log; a.bgLogAt = Date.now(); }
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani az időközt.', 'error');
    else toast(`Mostantól ${m} percenként nézi át.`);
    renderAutomationView();
  });
  const runNow = body.querySelector('#bgRunNow');
  if (runNow) runNow.addEventListener('click', async () => {
    runNow.disabled = true; runNow.innerHTML = `${I('refresh', 12)} Fut…`;
    const res = await inv('background:runNow');
    if (res.background) state.background = res.background;
    if (res.log !== undefined) { a.bgLog = res.log; a.bgLogAt = Date.now(); }
    if (res.ok === false) toast(res.error || (res.result && res.result.error) || 'A háttérfutás hibával zárult.', 'error');
    else if (res.result && res.result.skipped === 'app-running') toast('Az app nyitva van, ezért a csendes futás most kimarad – ilyenkor az app maga dolgozik.');
    else toast('A csendes háttérciklus lefutott.');
    renderAutomationView();
  });
  const logBtn = body.querySelector('#bgLogRefresh');
  if (logBtn) logBtn.addEventListener('click', () => loadBackgroundLog(true));
  // A napló betöltése (legfeljebb 5 másodpercenként egyszer, hogy ne terhelje a főfolyamatot).
  if (!a.bgLogAt || Date.now() - a.bgLogAt > 5000) loadBackgroundLog(false);
}

async function loadBackgroundLog(force = false) {
  const a = autoUI();
  if (!force && a.bgLogAt && Date.now() - a.bgLogAt < 2000) return;
  const res = await inv('background:status');
  if (res.background) state.background = res.background;
  if (typeof res.log === 'string') a.bgLog = res.log;
  a.bgLogAt = Date.now();
  const pre = $('#bgLog');
  if (pre) pre.textContent = a.bgLog || 'Még nincs naplóbejegyzés.';
}

/* ------------------ Beállítások → Automatizálás fül ----------------------- */
function renderAutomationSettingsTab(panel) {
  const bg = state.background || {};
  const auto = state.settings.automation || {};
  const supported = !!bg.supported;
  const mins = Number(bg.intervalMinutes || auto.intervalMinutes || 1);
  panel.innerHTML = `
    <div class="modal-section">Automatizálás</div>
    <div class="auto-card bg-card">
      <div class="bg-row">
        <div class="grow">
          <div class="bg-title">Automatikus háttérfutás zárt appnál</div>
          <div class="bg-sub">Bekapcsolva a Windows Feladatütemezőjébe regisztrálok egy feladatot, ami percenként csendben elindítja a TreeAI-t: lefuttatja az esedékes ütemezett feladatokat, átnézi a mappa-figyelőket és folytatja a megszakadt háttérfeladatokat – ablak nélkül, majd kilép.${supported ? '' : ' Ez a kapcsoló csak Windowson használható; a többi automatizálás (ütemezés, figyelők, háttérfeladatok) nyitott app mellett itt is működik.'}</div>
        </div>
        <label class="switch" title="${supported ? 'Automatikus háttérfutás be- vagy kikapcsolása' : 'Csak Windowson érhető el'}">
          <input type="checkbox" id="setBgToggle" ${bg.registered ? 'checked' : ''} ${supported ? '' : 'disabled'}>
          <span class="track"></span>
        </label>
      </div>
      <div class="field" style="margin-top:10px"><label for="setBgInterval">Milyen gyakran nézze át?</label>
        <select id="setBgInterval" class="input" ${supported ? '' : 'disabled'}>${[1, 5, 10, 15, 30].map((m) => `<option value="${m}" ${mins === m ? 'selected' : ''}>${m} percenként</option>`).join('')}</select></div>
      <div class="bg-state" style="margin-top:8px">${bg.registered ? `<span class="auto-badge ok">${I('check', 11)} Regisztrálva</span>` : `<span class="auto-badge muted">Nincs regisztrálva</span>`}${bg.lastError ? ` <span class="muted" style="font-size:11px">${esc(String(bg.lastError).slice(0, 160))}</span>` : ''}</div>
      <div class="row" style="margin-top:10px"><button type="button" class="btn btn-soft btn-sm" id="setBgOpen">${I('panel', 13)} Automatizálás panel megnyitása</button></div>
    </div>
    <div class="field-hint" style="margin-top:8px">A részletes állapot, a háttérnapló és a „Most futtatás” gomb az Automatizálás panelen (jobb oldali sáv → Automatizálás → Zárt appnál) található.</div>`;

  const toggle = panel.querySelector('#setBgToggle');
  if (toggle) toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
    toggle.disabled = true;
    const res = await inv('background:set', { enabled, intervalMinutes: mins });
    if (res.background) state.background = res.background;
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani a háttérfutást.', 'error');
    else toast(enabled ? 'Bekapcsolva: zárt appnál is dolgozik majd.' : 'Kikapcsolva: zárt appnál nem fut.');
    renderAutomationSettingsTab(panel);
  });
  const interval = panel.querySelector('#setBgInterval');
  if (interval) interval.addEventListener('change', async () => {
    const m = Number(interval.value) || 1;
    const res = await inv('background:set', { enabled: !!bg.registered, intervalMinutes: m });
    if (res.background) state.background = res.background;
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani az időközt.', 'error');
    else toast(`Mostantól ${m} percenként nézi át.`);
    renderAutomationSettingsTab(panel);
  });
  const openBtn = panel.querySelector('#setBgOpen');
  if (openBtn) openBtn.addEventListener('click', () => { closeModal(true); openPanel('automation', { tab: 'background' }); });
  // Friss állapot a főfolyamattól (pl. ha a Feladatütemezőben kézzel törölték a feladatot).
  inv('background:status').then((res) => {
    if (!res || !res.ok || !res.background) return;
    const before = JSON.stringify(state.background || {});
    state.background = res.background;
    if (JSON.stringify(state.background) !== before && $('#setBgToggle')) renderAutomationSettingsTab(panel);
  }).catch(() => {});
}
