'use strict';
/* Üzemeltetett (ütemezett) feladatok panel – a TreeAI háttérben, magától futtatja. */
function scheduleView() { return ui.panelViews.schedule || null; }
const SCHED_WEEKDAYS = ['vasárnap', 'hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat'];

function fmtScheduleTime(iso) {
  if (!iso) return '–';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '–';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  const time = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `ma ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `holnap ${time}`;
  return `${d.toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' })} ${time}`;
}
function fmtRunAt(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('hu-HU', { month: '2-digit', day: '2-digit' })} ${d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' })}`;
}
function scheduleStatusMeta(status) {
  if (status === 'ok') return { label: 'Sikeres', cls: 'ok' };
  if (status === 'error') return { label: 'Hiba', cls: 'err' };
  if (status === 'running') return { label: 'Fut…', cls: 'warn' };
  return { label: 'Még nem futott', cls: 'muted' };
}

function buildScheduleShell(container) {
  container.innerHTML = `
    <div class="schedule-shell">
      <div class="schedule-top">
        <div>
          <div class="schedule-title">Üzemeltetett feladatok</div>
          <div class="schedule-sub">A TreeAI a háttérben, magától futtatja ezeket, és értesít az eredményről.</div>
        </div>
        <button class="btn btn-primary btn-sm" id="scheduleNewBtn">${I('plus', 13)} Új feladat</button>
      </div>
      <div id="scheduleList" class="schedule-list"></div>
    </div>`;
  container.querySelector('#scheduleNewBtn').addEventListener('click', () => openScheduleModal(null));
}

function activateScheduleForPanel() { renderScheduleView(); }

function renderScheduleView() {
  if (state.panel.open && state.panel.tab === 'schedule') renderPanelHeader();
  const v = scheduleView(); if (!v) return;
  const list = $('#scheduleList', v); if (!list) return;
  const tasks = (state.schedule && state.schedule.tasks) || [];
  if (!tasks.length) {
    list.innerHTML = `<div class="schedule-empty">
      <div class="schedule-empty-ico">${I('clock', 26)}</div>
      <h4>Még nincs üzemeltetett feladat</h4>
      <p>Adj meg egy utasítást és egy ügynököt: a TreeAI a megadott időpontokban magától lefuttatja, elmenti az eredményt, és szól, ha kész.</p>
      <p class="schedule-empty-ex">Például: „Minden reggel 8-kor nézd meg a munkaterületemen az új fájlokat, és írj egy rövid összefoglalót.”</p>
      <button class="btn btn-primary btn-sm" id="scheduleEmptyNew">${I('plus', 13)} Első feladat létrehozása</button>
    </div>`;
    const b = $('#scheduleEmptyNew', list);
    if (b) b.addEventListener('click', () => openScheduleModal(null));
    return;
  }
  list.innerHTML = tasks.map((t) => {
    const agent = agentById(t.agentId);
    const meta = scheduleStatusMeta(t.running ? 'running' : t.lastStatus);
    const runs = (t.runs || []).slice(0, 3);
    return `<div class="schedule-card ${t.enabled ? '' : 'disabled'}" data-schedule-id="${esc(t.id)}">
      <div class="schedule-card-head">
        <div class="grow">
          <div class="schedule-card-title">${esc(t.title)}</div>
          <div class="schedule-card-meta">
            ${agent ? `<span class="mini-agent"><span class="mini-avatar">${agent.avatarData ? `<img src="${agent.avatarData}" alt="">` : esc(agent.emoji || '🤖')}</span>${esc(agent.name)}</span>` : '<span class="mini-agent">Ismeretlen ügynök</span>'}
            <span class="schedule-chip">${I('clock', 11)} ${esc(t.frequencyLabel || '')}</span>
            ${t.condition && t.condition.mode && t.condition.mode !== 'always' ? `<span class="schedule-chip cond" title="Feltételes figyelő: csak akkor szól, ha a feltétel teljesül">${I('eye', 11)} ${esc(t.conditionLabel || 'feltétel')}</span>` : ''}
            <span class="schedule-status ${meta.cls}">${esc(meta.label)}</span>
          </div>
        </div>
        <label class="switch" title="Bekapcsolva">
          <input type="checkbox" data-sched-toggle="${esc(t.id)}" ${t.enabled ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
      <div class="schedule-prompt">${esc(String(t.prompt || '').slice(0, 220))}${String(t.prompt || '').length > 220 ? '…' : ''}</div>
      <div class="schedule-times">
        <span>${t.enabled ? `Következő: <strong>${esc(fmtScheduleTime(t.nextRunAt))}</strong>` : 'Kikapcsolva'}</span>
        ${t.lastRunAt ? `<span>Utolsó futás: ${esc(fmtScheduleTime(t.lastRunAt))}</span>` : ''}
        ${t.lastRunAt && t.lastConditionMet === false ? '<span class="sched-skipped">A feltétel nem teljesült – nem szólt</span>' : ''}
      </div>
      ${t.lastError ? `<pre class="schedule-error">${esc(String(t.lastError).slice(0, 400))}</pre>` : ''}
      ${t.lastResult ? `<details class="schedule-result" ${t.lastStatus === 'error' ? 'open' : ''}><summary>Legutóbbi eredmény</summary><div class="schedule-result-body">${MD.render(String(t.lastResult).slice(0, 4000))}</div></details>` : ''}
      ${runs.length ? `<details class="schedule-history"><summary>Futási előzmények (${t.runs.length})</summary>
        <div class="schedule-run-list">${runs.map((r) => `<div class="schedule-run">
          <span class="schedule-run-dot ${r.status === 'ok' ? 'ok' : 'err'}"></span>
          <span class="schedule-run-time">${esc(fmtRunAt(r.at))}</span>
          <span class="schedule-run-text">${esc(r.status === 'ok' ? String(r.result || '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').slice(0, 120) : String(r.error || 'Hiba').slice(0, 120))}</span>
        </div>`).join('')}</div>
      </details>` : ''}
      <div class="schedule-actions">
        <button class="btn btn-ghost btn-sm" data-sched-run="${esc(t.id)}" ${t.running ? 'disabled' : ''}>${I('play', 12)} ${t.running ? 'Fut…' : 'Futtatás most'}</button>
        ${t.lastConversationId ? `<button class="btn btn-ghost btn-sm" data-sched-open="${esc(t.id)}">${I('note', 12)} Beszélgetés</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-sched-edit="${esc(t.id)}">${I('edit', 12)} Szerkesztés</button>
        <button class="btn btn-ghost btn-sm danger-text" data-sched-delete="${esc(t.id)}">${I('trash', 12)} Törlés</button>
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('[data-sched-toggle]').forEach((c) => c.addEventListener('change', async () => {
    const res = await inv('schedule:update', { id: c.dataset.schedToggle, patch: { enabled: c.checked } });
    if (res.state) state.schedule = res.state;
    if (!res.ok) toast(res.error || 'Nem sikerült módosítani a feladatot.', 'error');
    renderScheduleView();
  }));
  list.querySelectorAll('[data-sched-run]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.schedRun;
    b.disabled = true; b.innerHTML = `${I('clock', 12)} Fut…`;
    const t = (state.schedule.tasks || []).find((x) => x.id === id);
    if (t) t.running = true;
    const res = await inv('schedule:run', id);
    if (res.state) state.schedule = res.state;
    if (!res.ok) toast(res.error || (res.result && res.result.error) || 'A feladat futtatása nem sikerült.', 'error');
    else toast(`A feladat lefutott: ${(t && t.title) || ''}`);
    renderScheduleView();
  }));
  list.querySelectorAll('[data-sched-open]').forEach((b) => b.addEventListener('click', async () => {
    const t = (state.schedule.tasks || []).find((x) => x.id === b.dataset.schedOpen); if (!t || !t.lastConversationId) return;
    await openConversation(t.lastConversationId);
  }));
  list.querySelectorAll('[data-sched-edit]').forEach((b) => b.addEventListener('click', () => {
    const t = (state.schedule.tasks || []).find((x) => x.id === b.dataset.schedEdit);
    if (t) openScheduleModal(t);
  }));
  list.querySelectorAll('[data-sched-delete]').forEach((b) => b.addEventListener('click', async () => {
    const t = (state.schedule.tasks || []).find((x) => x.id === b.dataset.schedDelete); if (!t) return;
    const ok = await confirmDialog({ title: 'Ütemezett feladat törlése', message: `Biztosan törlöd a(z) „${t.title}” ütemezett feladatot? A korábbi futásai a beszélgetésekben megmaradnak.`, confirmLabel: 'Törlés', danger: true });
    if (!ok) return;
    const res = await inv('schedule:delete', t.id);
    if (res.state) state.schedule = res.state;
    toast('Az ütemezett feladat törölve.');
    renderScheduleView();
  }));
}

function openScheduleModal(task) {
  const agents = state.agents || [];
  const defaultAgent = task?.agentId || (currentOwner()?.type === 'agent' ? currentOwner().agent.id : (agents[0]?.id || ''));
  const f = task?.frequency || { type: 'interval', everyMinutes: 60, time: '09:00', weekday: 1 };
  const cond = (task && task.condition && typeof task.condition === 'object') ? { mode: task.condition.mode || 'always', text: task.condition.text || '' } : { mode: 'always', text: '' };
  openModal(`${modalHeader(task ? 'Ütemezett feladat szerkesztése' : 'Új ütemezett feladat', 'A TreeAI a háttérben futtatja, és értesít, ha kész.')}
    <div class="modal-body">
      <div class="field"><label for="schedTitle">Név</label><input id="schedTitle" class="input" type="text" value="${esc(task?.title || '')}" placeholder="pl. Reggeli összefoglaló"></div>
      <div class="field"><label for="schedAgent">Ügynök</label>
        <select id="schedAgent" class="input">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === defaultAgent ? 'selected' : ''}>${esc(a.emoji || '🤖')} ${esc(a.name)} (${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'})</option>`).join('')}</select></div>
      <div class="field"><label for="schedPrompt">Utasítás <span class="hint">ezt kapja meg az ügynök minden futáskor</span></label>
        <textarea id="schedPrompt" class="input" rows="4" placeholder="pl. Nézd meg a munkaterületem új fájljait, és írj egy rövid összefoglalót.">${esc(task?.prompt || '')}</textarea></div>
      <div class="field"><label for="schedType">Ismétlődés</label>
        <select id="schedType" class="input">
          <option value="interval" ${f.type === 'interval' ? 'selected' : ''}>Adott időközönként</option>
          <option value="daily" ${f.type === 'daily' ? 'selected' : ''}>Minden nap egy időpontban</option>
          <option value="weekly" ${f.type === 'weekly' ? 'selected' : ''}>Minden héten egy napon</option>
        </select></div>
      <div class="field" id="schedIntervalField" style="${f.type === 'interval' ? '' : 'display:none'}">
        <label for="schedEvery">Időköz (perc)</label>
        <input id="schedEvery" class="input" type="number" min="1" max="43200" value="${Number(f.everyMinutes) || 60}">
        <span class="hint">pl. 60 = óránként, 1440 = naponta. A legkisebb érték 1 perc.</span>
      </div>
      <div class="field" id="schedTimeField" style="${f.type === 'interval' ? 'display:none' : ''}">
        <label for="schedTime">Időpont</label>
        <input id="schedTime" class="input" type="time" value="${esc(f.time || '09:00')}">
      </div>
      <div class="field" id="schedWeekdayField" style="${f.type === 'weekly' ? '' : 'display:none'}">
        <label for="schedWeekday">Hét napja</label>
        <select id="schedWeekday" class="input">${SCHED_WEEKDAYS.map((d, i) => `<option value="${i}" ${Number(f.weekday) === i ? 'selected' : ''}>${d}</option>`).join('')}</select>
      </div>
      <div class="field"><label for="schedCondMode">Mikor szóljon az eredményről? <span class="hint">feltételes figyelő</span></label>
        <select id="schedCondMode" class="input">
          <option value="always" ${cond.mode === 'always' ? 'selected' : ''}>Minden futáskor – a szokásos ütemezett feladat</option>
          <option value="changed" ${cond.mode === 'changed' ? 'selected' : ''}>Csak ha változott – új vagy más eredmény (figyelő)</option>
          <option value="contains" ${cond.mode === 'contains' ? 'selected' : ''}>Csak ha az eredmény tartalmazza ezt a szöveget</option>
          <option value="not_contains" ${cond.mode === 'not_contains' ? 'selected' : ''}>Csak ha az eredmény nem tartalmazza ezt a szöveget</option>
        </select>
        <div class="field-hint">Feltételes figyelőnél a feladat csendben lefut, és csak akkor szól (értesítés + eredmény a beszélgetésben), ha a feltétel teljesül. Például: „Figyeld az e-mailjeimet” + „csak ha változott”, vagy „Nézd meg az árfolyamot” + „csak ha az eredmény tartalmazza: 400”.</div>
      </div>
      <div class="field" id="schedCondTextField" style="${cond.mode === 'contains' || cond.mode === 'not_contains' ? '' : 'display:none'}">
        <label for="schedCondText">A keresett szöveg</label>
        <input id="schedCondText" class="input" type="text" value="${esc(cond.text || '')}" placeholder="pl. számla, 400, sürgős">
      </div>
      <label class="check"><input type="checkbox" id="schedEnabled" ${task ? (task.enabled ? 'checked' : '') : 'checked'}><span>Bekapcsolva (fusson automatikusan)</span></label>
      <div class="hint" style="margin-top:8px">A futások saját beszélgetésben történnek, így visszanézhetők. Ha az ügynök jóváhagyást kérő műveletet indít, az értesítés az appban jelenik meg.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="schedSaveBtn">${I('check', 14)} ${task ? 'Módosítások mentése' : 'Feladat létrehozása'}</button></div>`);
  const condSel = $('#schedCondMode');
  condSel.addEventListener('change', () => {
    const m = condSel.value;
    $('#schedCondTextField').style.display = (m === 'contains' || m === 'not_contains') ? '' : 'none';
  });
  const typeSel = $('#schedType');
  typeSel.addEventListener('change', () => {
    const t = typeSel.value;
    $('#schedIntervalField').style.display = t === 'interval' ? '' : 'none';
    $('#schedTimeField').style.display = t === 'interval' ? 'none' : '';
    $('#schedWeekdayField').style.display = t === 'weekly' ? '' : 'none';
  });
  $('#schedSaveBtn').addEventListener('click', async () => {
    const title = $('#schedTitle').value.trim() || 'Ütemezett feladat';
    const prompt = $('#schedPrompt').value.trim();
    const agentId = $('#schedAgent').value;
    if (!prompt) { toast('Írd le, mit tegyen az ügynök.', 'error'); $('#schedPrompt').focus(); return; }
    if (!agentId) { toast('Válassz ügynököt.', 'error'); return; }
    const frequency = {
      type: typeSel.value,
      everyMinutes: Math.max(1, Number($('#schedEvery').value) || 60),
      time: $('#schedTime').value || '09:00',
      weekday: Number($('#schedWeekday').value) || 0
    };
    const condMode = $('#schedCondMode').value;
    const condText = $('#schedCondText').value.trim();
    if ((condMode === 'contains' || condMode === 'not_contains') && !condText) { toast('Add meg a keresett szöveget a feltételhez.', 'error'); $('#schedCondText').focus(); return; }
    const payload = { title, prompt, agentId, frequency, enabled: $('#schedEnabled').checked, condition: { mode: condMode, text: (condMode === 'contains' || condMode === 'not_contains') ? condText : '' } };
    $('#schedSaveBtn').disabled = true;
    const res = task ? await inv('schedule:update', { id: task.id, patch: payload }) : await inv('schedule:add', payload);
    $('#schedSaveBtn').disabled = false;
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni az ütemezett feladatot.', 'error'); return; }
    if (res.state) state.schedule = res.state;
    closeModal(true);
    toast(task ? 'Az ütemezett feladat módosítva.' : 'Az ütemezett feladat létrejött.');
    openPanel('schedule');
    renderScheduleView();
  });
}
