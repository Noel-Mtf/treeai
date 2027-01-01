'use strict';
/* Byte-csapat (0.4.7): közös feladattábla. A TreeBit és a felhasználó is adhat munkát,
 * a csapatvezető (az első TreeByte) szétosztja, a TreeByte-ok párhuzamosan dolgoznak.
 * A tábla a főfolyamatból jön (team:board), minden változásnál team:changed esemény frissít. */
function teamView() { return ui.panelViews.team || null; }
const TEAM_STATUS = {
  todo: { label: 'Nyitott', cls: 'todo' },
  doing: { label: 'Folyamatban', cls: 'doing' },
  done: { label: 'Kész', cls: 'done' },
  error: { label: 'Hiba', cls: 'error' }
};
function teamBoard() { return state.team || { tasks: [], stats: {}, members: [], leadId: '' }; }

function buildTeamShell(container) {
  container.innerHTML = `
    <div class="team-shell">
      <div class="team-top">
        <div>
          <div class="team-title">Byte-csapat</div>
          <div class="team-sub">Közös feladattábla: a TreeByte-ok párhuzamosan dolgoznak, a csapatvezető osztja szét a munkát. A TreeBit is adhat ide feladatot.</div>
        </div>
        <div class="team-top-actions">
          <button class="btn btn-primary btn-sm" id="teamNewBtn">${I('plus', 13)} Új feladat</button>
        </div>
      </div>
      <div id="teamStats" class="team-stats"></div>
      <div id="teamList" class="team-list"></div>
    </div>`;
  container.querySelector('#teamNewBtn').addEventListener('click', () => openTeamTaskModal());
}

function activateTeamForPanel() { refreshTeam(); }

async function refreshTeam() {
  const res = await inv('team:board');
  if (res && res.ok && res.board) state.team = res.board;
  renderTeamView();
}

function renderTeamView() {
  const v = teamView(); if (!v) return;
  const b = teamBoard();
  const statsEl = $('#teamStats', v);
  const list = $('#teamList', v);
  if (!statsEl || !list) return;
  const st = b.stats || {};
  const members = b.members || [];
  statsEl.innerHTML = `
    <span class="team-stat todo">${I('tasks', 12)} Nyitott: <strong>${Number(st.todo) || 0}</strong></span>
    <span class="team-stat doing">${I('clock', 12)} Folyamatban: <strong>${Number(st.doing) || 0}</strong></span>
    <span class="team-stat done">${I('check', 12)} Kész: <strong>${Number(st.done) || 0}</strong></span>
    <span class="team-stat error">${I('alert', 12)} Hiba: <strong>${Number(st.error) || 0}</strong></span>
    ${members.length > 1 ? `<button class="btn btn-soft btn-sm" id="teamRunAll" title="A nyitott feladatokat a csapatvezető szétosztja, és a TreeByte-ok párhuzamosan dolgoznak">${I('play', 12)} Csapat futtatása</button>` : ''}
    ${(Number(st.done) + Number(st.error)) > 0 ? `<button class="btn btn-ghost btn-sm" id="teamClearDone">${I('trash', 12)} Kész törlése</button>` : ''}`;
  const runAll = $('#teamRunAll', statsEl);
  if (runAll) runAll.addEventListener('click', async () => {
    runAll.disabled = true; runAll.innerHTML = `${I('clock', 12)} Csapat dolgozik…`;
    const res = await inv('team:run', {});
    if (res && res.board) state.team = res.board;
    if (!res || !res.ok) toast((res && res.error) || 'A csapat futtatása nem sikerült.', 'error');
    else {
      const done = (res.results || []).filter((r) => r.ok).length;
      toast(`A csapat végzett: ${done} feladat kész.`);
    }
    renderTeamView();
  });
  const clearBtn = $('#teamClearDone', statsEl);
  if (clearBtn) clearBtn.addEventListener('click', async () => {
    const res = await inv('team:clearDone');
    if (res && res.board) state.team = res.board;
    renderTeamView();
  });

  if (!members.length) {
    list.innerHTML = `<div class="team-empty">
      <div class="team-empty-ico">${I('users', 26)}</div>
      <h4>Még nincs TreeByte a csapatban</h4>
      <p>Hozz létre legalább egy TreeByte ügynököt: ő lesz a csapat egyik tagja (több TreeByte esetén az első a csapatvezető, aki szétosztja a munkát).</p>
    </div>`;
    return;
  }
  const tasks = b.tasks || [];
  if (!tasks.length) {
    list.innerHTML = `<div class="team-empty">
      <div class="team-empty-ico">${I('tasks', 26)}</div>
      <h4>Még nincs feladat a táblán</h4>
      <p>Adj feladatot a csapatnak: írd le, mit kell megoldani, és válaszd ki, melyik TreeByte kapja (vagy hagyd a csapatvezetőre). A TreeBit a chatben is adhat feladatot a csapatnak.</p>
      <button class="btn btn-primary btn-sm" id="teamEmptyNew">${I('plus', 13)} Első feladat létrehozása</button>
    </div>`;
    const eb = $('#teamEmptyNew', list);
    if (eb) eb.addEventListener('click', () => openTeamTaskModal());
    return;
  }
  list.innerHTML = tasks.map((t) => {
    const meta = TEAM_STATUS[t.status] || TEAM_STATUS.todo;
    const assignee = t.assigneeName || (agentById(t.assignee) || {}).name || '';
    const busy = t.running || t.status === 'doing';
    return `<div class="team-card ${esc(meta.cls)}" data-team-id="${esc(t.id)}">
      <div class="team-card-head">
        <div class="grow">
          <div class="team-card-title">${esc(t.title)}</div>
          <div class="team-card-meta">
            <span class="team-badge ${esc(meta.cls)}">${busy ? `${I('clock', 11)} ${esc(meta.label)}…` : esc(meta.label)}</span>
            ${assignee ? `<span class="mini-agent"><span class="mini-avatar">${esc((agentById(t.assignee) || {}).emoji || '🤖')}</span>${esc(assignee)}</span>` : '<span class="team-unassigned">Nincs kiosztva</span>'}
            ${t.createdBy && t.createdBy !== 'user' ? `<span class="team-from">${I('sparkles', 11)} ${esc((agentById(t.createdBy) || {}).name || 'TreeBit')} adta</span>` : ''}
            ${t.finishedAt ? `<span class="team-when">${esc(timeShort(t.finishedAt))}</span>` : ''}
          </div>
        </div>
        <select class="input team-assign" data-team-assign="${esc(t.id)}" title="Felelős TreeByte">
          <option value="">Nincs kiosztva</option>
          ${members.map((m) => `<option value="${esc(m.id)}" ${m.id === t.assignee ? 'selected' : ''}>${esc(m.emoji || '🤖')} ${esc(m.name)}${m.id === b.leadId ? ' (vezető)' : ''}</option>`).join('')}
        </select>
      </div>
      <div class="team-brief">${esc(String(t.brief || '').slice(0, 400))}${String(t.brief || '').length > 400 ? '…' : ''}</div>
      ${t.error ? `<pre class="team-error">${esc(String(t.error).slice(0, 400))}</pre>` : ''}
      ${t.result ? `<details class="team-result" ${t.status === 'done' ? '' : 'open'}><summary>Eredmény</summary><div class="team-result-body">${MD.render(String(t.result).slice(0, 6000))}</div></details>` : ''}
      <div class="team-actions">
        <button class="btn btn-ghost btn-sm" data-team-run="${esc(t.id)}" ${busy ? 'disabled' : ''}>${I('play', 12)} ${busy ? 'Dolgozik…' : (t.status === 'done' ? 'Újra futtatás' : 'Futtatás')}</button>
        ${t.conversationId ? `<button class="btn btn-ghost btn-sm" data-team-open="${esc(t.id)}">${I('note', 12)} Beszélgetés</button>` : ''}
        <button class="btn btn-ghost btn-sm danger-text" data-team-del="${esc(t.id)}">${I('trash', 12)} Törlés</button>
      </div>
    </div>`;
  }).join('');

  list.querySelectorAll('[data-team-assign]').forEach((sel) => sel.addEventListener('change', async () => {
    const res = await inv('team:assign', { id: sel.dataset.teamAssign, agentId: sel.value });
    if (res && res.board) state.team = res.board;
    if (!res || !res.ok) toast((res && res.error) || 'A kiosztás nem sikerült.', 'error');
    renderTeamView();
  }));
  list.querySelectorAll('[data-team-run]').forEach((btn) => btn.addEventListener('click', async () => {
    const id = btn.dataset.teamRun;
    btn.disabled = true; btn.innerHTML = `${I('clock', 12)} Dolgozik…`;
    const res = await inv('team:runTask', { id });
    if (res && res.board) state.team = res.board;
    if (!res || !res.ok) toast((res && res.error) || 'A feladat futtatása nem sikerült.', 'error');
    else toast('A TreeByte végzett a feladattal.');
    renderTeamView();
  }));
  list.querySelectorAll('[data-team-open]').forEach((btn) => btn.addEventListener('click', async () => {
    const t = (teamBoard().tasks || []).find((x) => x.id === btn.dataset.teamOpen);
    if (t && t.conversationId) await openConversation(t.conversationId);
  }));
  list.querySelectorAll('[data-team-del]').forEach((btn) => btn.addEventListener('click', async () => {
    const t = (teamBoard().tasks || []).find((x) => x.id === btn.dataset.teamDel);
    if (!t) return;
    const ok = await confirmDialog({ title: 'Csapatfeladat törlése', message: `Biztosan törlöd a(z) „${t.title}” feladatot a tábláról? A beszélgetése megmarad.`, confirmLabel: 'Törlés', danger: true });
    if (!ok) return;
    const res = await inv('team:remove', { id: t.id });
    if (res && res.board) state.team = res.board;
    renderTeamView();
  }));
}

function openTeamTaskModal() {
  const members = teamBoard().members || [];
  if (!members.length) { toast('Előbb hozz létre egy TreeByte ügynököt – ő lesz a csapat tagja.', 'error'); return; }
  openModal(`${modalHeader('Új csapatfeladat', 'A csapat közös táblájára kerül; a TreeByte-ok párhuzamosan dolgoznak rajta.')}
    <div class="modal-body">
      <div class="field"><label for="teamTitle">Cím</label><input id="teamTitle" class="input" type="text" placeholder="pl. Versenytárs-elemzés a következő termékünkhöz"></div>
      <div class="field"><label for="teamBrief">Leírás <span class="hint">ezt kapja meg a felelős TreeByte</span></label><textarea id="teamBrief" class="input" rows="5" placeholder="Mit kell megoldani? Minél pontosabb, annál jobb eredmény lesz."></textarea></div>
      <div class="field"><label for="teamAssignee">Felelős TreeByte</label>
        <select id="teamAssignee" class="input">
          <option value="">A csapatvezető ossza ki (automatikus)</option>
          ${members.map((m) => `<option value="${esc(m.id)}">${esc(m.emoji || '🤖')} ${esc(m.name)}${m.id === teamBoard().leadId ? ' (vezető)' : ''}</option>`).join('')}
        </select></div>
      <div class="hint" style="margin-top:8px">A feladat a táblára „Nyitott” állapotban kerül. Utána a „Futtatás” gombbal indíthatod; a TreeByte saját beszélgetésben dolgozik, és az eredmény itt is, meg a beszélgetésben is megjelenik.</div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="teamSaveBtn">${I('plus', 14)} Feladat a táblára</button></div>`);
  const titleEl = $('#teamTitle');
  titleEl.focus();
  $('#teamSaveBtn').addEventListener('click', async () => {
    const title = titleEl.value.trim();
    const brief = $('#teamBrief').value.trim() || title;
    if (!title) { toast('Adj nevet a feladatnak.', 'error'); titleEl.focus(); return; }
    const btn = $('#teamSaveBtn'); btn.disabled = true;
    const res = await inv('team:add', { title, brief, assignee: $('#teamAssignee').value });
    btn.disabled = false;
    if (!res || !res.ok) { toast((res && res.error) || 'Nem sikerült felvenni a feladatot.', 'error'); return; }
    if (res.board) state.team = res.board;
    closeModal(true);
    toast('A feladat felkerült a csapat táblájára.');
    openPanel('team');
    renderTeamView();
  });
}
