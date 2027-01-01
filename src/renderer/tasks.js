'use strict';

/* Feladatok panel – közös kanban tábla, megosztott oldalak, ügynökök közötti üzenetek */
const TASK_COLS = [
  { id: 'todo', label: 'Teendő' },
  { id: 'doing', label: 'Folyamatban' },
  { id: 'done', label: 'Kész' }
];
function tasksView() { return ui.panelViews.tasks || null; }
function buildTasksShell(container) {
  container.innerHTML = `<div class="tasks-shell" id="tasksShell">
    <div class="tasks-top">
      <h3>${I('tasks', 14)} Közös feladattábla <span class="muted" style="font-weight:500;font-size:10.5px">· húzd a kártyákat a státuszváltáshoz</span></h3>
      <button class="btn btn-primary btn-sm" id="taskAddBtn">${I('plus', 13)} Új feladat</button>
    </div>
    <div class="kanban" id="kanban"></div>
    <div class="collab-section">
      <div class="collab-title"><span style="all:unset;font-weight:650;color:var(--text-soft)">${I('link', 13)} Megosztott oldalak</span><button class="btn btn-ghost btn-xs" id="sharedPageAddBtn">${I('plus', 12)} Oldal megosztása</button></div>
      <div id="sharedPages"></div>
    </div>
    <div class="collab-section">
      <div class="collab-title"><span style="all:unset;font-weight:650;color:var(--text-soft)">${I('users', 13)} Ügynökök üzenetei</span><span>${(state.collab.messages || []).filter((m) => !m.read && m.to !== 'user').length ? 'új üzenet' : 'átadások, jelzések'}</span></div>
      <div id="agentMsgs"></div>
    </div>
  </div>`;
  const root = $('#tasksShell', container);
  root.addEventListener('click', async (e) => {
    if (e.target.closest('#taskAddBtn')) { openTaskModal(null, { status: 'todo' }); return; }
    if (e.target.closest('#sharedPageAddBtn')) { openSharePageModal(); return; }
    const runBtn = e.target.closest('[data-task-run]');
    if (runBtn) { const t = taskById(runBtn.dataset.taskRun); if (t) runTask(t); return; }
    const editBtn = e.target.closest('[data-task-edit]');
    if (editBtn) { const t = taskById(editBtn.dataset.taskEdit); if (t) openTaskModal(t); return; }
    const delBtn = e.target.closest('[data-task-del]');
    if (delBtn) { deleteTask(delBtn.dataset.taskDel); return; }
    const pageOpen = e.target.closest('[data-page-open]');
    if (pageOpen) { const p = (state.collab.pages || []).find((x) => x.id === pageOpen.dataset.pageOpen); if (p) openSharedPage(p); return; }
    const pageBrowser = e.target.closest('[data-page-browser]');
    if (pageBrowser) { const p = (state.collab.pages || []).find((x) => x.id === pageBrowser.dataset.pageBrowser); if (p) { openPanel('browser', { url: p.url }); } return; }
    const pageDel = e.target.closest('[data-page-del]');
    if (pageDel) {
      const ok = await confirmDialog({ title: 'Megosztott oldal törlése', message: 'Eltávolítod ezt az oldalt a megosztott listáról?', confirmLabel: 'Törlés' }); if (!ok) return;
      await inv('page:delete', pageDel.dataset.pageDel); return;
    }
    const msgBtn = e.target.closest('[data-msg-goto]');
    if (msgBtn) { const m = (state.collab.messages || []).find((x) => x.id === msgBtn.dataset.msgGoto); if (!m) return; gotoAgentConversation(m.from || m.to, m.body); return; }
  });
  root.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.task-card'); if (!card) return;
    e.dataTransfer.setData('text/treeai-task', card.dataset.taskId);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  root.addEventListener('dragend', (e) => { const c = e.target.closest('.task-card'); if (c) c.classList.remove('dragging'); root.querySelectorAll('.kanban-col.drag-over').forEach((el) => el.classList.remove('drag-over')); });
  root.addEventListener('dragover', (e) => {
    const col = e.target.closest('.kanban-col'); if (!col) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    root.querySelectorAll('.kanban-col.drag-over').forEach((el) => { if (el !== col) el.classList.remove('drag-over'); });
    col.classList.add('drag-over');
  });
  root.addEventListener('drop', async (e) => {
    const col = e.target.closest('.kanban-col'); if (!col) return;
    e.preventDefault(); col.classList.remove('drag-over');
    const id = e.dataTransfer.getData('text/treeai-task') || e.dataTransfer.getData('text/plain');
    const t = taskById(id); if (!t) return;
    const status = col.dataset.taskStatus;
    if (t.status !== status) {
      t.status = status; // azonnali visszajelzés
      renderTasksView();
      await inv('task:update', { id, patch: { status } });
      if (status === 'done') toast('Feladat készre állítva.'); else toast(`Áthelyezve: ${TASK_COLS.find((c) => c.id === status)?.label}.`);
    }
  });
}
function taskById(id) { return (state.collab.tasks || []).find((t) => t.id === id) || null; }
function renderTasksView() {
  if (state.panel.open && state.panel.tab === 'tasks') renderPanelHeader();
  const v = tasksView(); if (!v) return;
  const kanban = $('#kanban', v); if (!kanban) return;
  const tasks = state.collab.tasks || [];
  kanban.innerHTML = TASK_COLS.map((col) => {
    const items = tasks.filter((t) => (t.status || 'todo') === col.id);
    return `<div class="kanban-col" data-task-status="${col.id}">
      <div class="kanban-head"><span>${col.label}</span><span class="kanban-count">${items.length}</span></div>
      ${items.map(taskCardHtml).join('') || `<div class="collab-empty" style="margin:4px 2px;font-size:10.5px">${col.id === 'todo' ? 'Nincs teendő' : col.id === 'doing' ? 'Senki sem dolgozik rajta' : 'Még nincs kész feladat'}</div>`}
      <button class="task-add-btn" data-add-status="${col.id}">${I('plus', 11)} Új</button>
    </div>`;
  }).join('');
  kanban.querySelectorAll('[data-add-status]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openTaskModal(null, { status: b.dataset.addStatus }); }));
  renderSharedPages(v);
  renderAgentMessages(v);
}
function taskCardHtml(t) {
  const a = agentById(t.assignedTo);
  const running = Array.from(state.taskRuns.values()).includes(t.id);
  return `<div class="task-card" draggable="true" data-task-id="${esc(t.id)}">
    <div class="task-title">${esc(t.title || 'Feladat')}</div>
    ${t.description ? `<div class="task-desc">${esc(t.description)}</div>` : ''}
    ${t.result ? `<div class="task-result">${I('check', 11)} ${esc(String(t.result).slice(0, 220))}${String(t.result).length > 220 ? '…' : ''}</div>` : ''}
    <div class="task-foot">
      <span class="task-assignee">${a ? `<span class="mini-avatar">${a.avatarData ? `<img src="${a.avatarData}" alt="">` : esc(a.emoji || '🤖')}</span>${esc(a.name)}` : '<span class="muted">Nincs felelős</span>'}${running ? ' · dolgozik…' : ''}</span>
      <span class="task-actions">
        ${t.status !== 'done' ? `<button class="task-mini run" data-task-run="${esc(t.id)}" title="Futtatás a felelős ügynökkel">${I('play', 11)}</button>` : ''}
        <button class="task-mini" data-task-edit="${esc(t.id)}" title="Szerkesztés">${I('edit', 11)}</button>
        <button class="task-mini del" data-task-del="${esc(t.id)}" title="Törlés">${I('trash', 11)}</button>
      </span>
    </div>
  </div>`;
}
function renderSharedPages(v) {
  const box = $('#sharedPages', v); if (!box) return;
  const pages = state.collab.pages || [];
  if (!pages.length) { box.innerHTML = `<div class="collab-empty">Még nincs megosztott oldal. A böngésző „Oldal megosztása” gombjával, vagy itt adhatsz hozzá linket a csapatnak.</div>`; return; }
  box.innerHTML = pages.map((p) => `<div class="shared-page">
    <span class="file-ico text" style="width:26px;height:26px">${I('link', 13)}</span>
    <div class="sp-info"><div class="sp-title">${esc(p.title || p.url)}</div><div class="sp-meta">${esc(p.url)}${p.note ? ' · ' + esc(p.note) : ''} · ${esc(sharedByLabel(p.sharedBy))}</div></div>
    <button class="icon-btn sm" data-page-browser="${esc(p.id)}" title="Megnyitás az ügynök böngészőjében">${I('globe', 13)}</button>
    <button class="icon-btn sm" data-page-open="${esc(p.id)}" title="Megnyitás külső böngészőben">${I('external', 13)}</button>
    <button class="icon-btn sm" data-page-del="${esc(p.id)}" title="Eltávolítás">${I('x', 13)}</button>
  </div>`).join('');
}
function sharedByLabel(id) {
  if (!id || id === 'user') return 'te';
  const a = agentById(id); return a ? a.name : id;
}
function renderAgentMessages(v) {
  const box = $('#agentMsgs', v); if (!box) return;
  const msgs = (state.collab.messages || []).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 40);
  if (!msgs.length) { box.innerHTML = `<div class="collab-empty">Itt jelennek meg az ügynökök közötti átadások és üzenetek. A csapatbeszélgetésben a vezető ügynök részfeladatot adhat a tagoknak.</div>`; return; }
  box.innerHTML = msgs.map((m) => {
    const from = agentById(m.from); const to = agentById(m.to);
    const fromName = from ? `${from.emoji || ''} ${from.name}` : (m.from === 'user' ? 'Te' : m.from || 'Rendszer');
    const toName = to ? `${to.emoji || ''} ${to.name}` : (m.to === 'user' ? 'neked' : m.to || 'mindenki');
    const unread = !m.read && m.to !== 'user';
    return `<div class="agent-msg ${unread ? 'unread' : ''}">
      <div class="am-head"><strong>${esc(fromName)}</strong>${I('arrowRight', 10)}<span>${esc(toName)}</span><span style="margin-left:auto">${esc(timeShort(m.createdAt))}</span></div>
      <div>${esc(m.body || '')}</div>
      ${unread && m.from ? `<button class="btn btn-ghost btn-xs" style="margin-top:4px" data-msg-goto="${esc(m.id)}">Beszélgetés megnyitása</button>` : ''}
    </div>`;
  }).join('');
}
async function openSharedPage(p) {
  if (!p?.url) return;
  const res = await inv('app:openExternal', p.url);
  if (res && res.ok === false) toast(res.error || 'Nem sikerült megnyitni.', 'error');
}
async function openSharePageModal() {
  const html = `${modalHeader('Oldal megosztása', 'A megosztott oldalakat minden TreeByte látja a feladattáblán.')}
    <div class="modal-body">
      <div class="field"><label for="spUrl">URL</label><input id="spUrl" type="url" placeholder="https://example.com" autocomplete="off"></div>
      <div class="field"><label for="spTitle">Cím (opcionális)</label><input id="spTitle" type="text" placeholder="Pl. árak, dokumentáció" autocomplete="off"></div>
      <div class="field"><label for="spNote">Megjegyzés (opcionális)</label><input id="spNote" type="text" placeholder="Mit érdemes megnézni rajta?" autocomplete="off"></div>
    </div>
    <div class="modal-foot"><button class="btn btn-ghost" data-close-modal>Mégse</button><button class="btn btn-primary" id="spSave">${I('link', 14)} Megosztás</button></div>`;
  openModal(html, { medium: true });
  const save = async () => {
    let url = $('#spUrl').value.trim(); if (!url) { $('#spUrl').focus(); return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    const res = await inv('page:add', { url, title: $('#spTitle').value.trim() || url, note: $('#spNote').value.trim() });
    if (!res.ok) { toast(res.error || 'Nem sikerült megosztani.', 'error'); return; }
    closeModal(); toast('Oldal megosztva a csapattal.');
  };
  $('#spSave').addEventListener('click', save);
  $('#spUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  setTimeout(() => safeFocus($('#spUrl')), 40);
}
function openTaskModal(task, { status = 'todo' } = {}) {
  const editing = !!task;
  const t = task || { title: '', description: '', status, assignedTo: '', result: '' };
  const agents = state.agents || [];
  const options = agents.map((a) => `<option value="${esc(a.id)}" ${t.assignedTo === a.id ? 'selected' : ''}>${esc(a.emoji || '')} ${esc(a.name)} (${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'})</option>`).join('');
  const html = `${modalHeader(editing ? 'Feladat szerkesztése' : 'Új feladat', 'A közös táblán minden ügynök látja. Futtatásnál a felelős ügynök megkapja a feladatot.')}
    <div class="modal-body">
      <div class="field"><label for="taskTitle">Cím</label><input id="taskTitle" type="text" value="${esc(t.title || '')}" placeholder="Mit kell elvégezni?" autocomplete="off"></div>
      <div class="field"><label for="taskDesc">Leírás</label><textarea id="taskDesc" rows="4" placeholder="Részletek, szempontok, hol találja az anyagokat…">${esc(t.description || '')}</textarea></div>
      <div class="row" style="gap:10px">
        <div class="field grow"><label for="taskAssignee">Felelős</label><select id="taskAssignee"><option value="">— Nincs kijelölve —</option>${options}</select></div>
        <div class="field" style="width:150px"><label for="taskStatus">Státusz</label><select id="taskStatus">${TASK_COLS.map((c) => `<option value="${c.id}" ${t.status === c.id ? 'selected' : ''}>${c.label}</option>`).join('')}</select></div>
      </div>
      ${editing && t.result ? `<div class="field"><label for="taskResult">Eredmény</label><textarea id="taskResult" rows="3">${esc(t.result)}</textarea></div>` : ''}
      <div class="hint-row">${I('info', 13)} A futtatás egy új beszélgetést nyit a felelős ügynökkel, és a válaszát eredményként visszaírja ide.</div>
    </div>
    <div class="modal-foot">
      ${editing ? `<button class="btn btn-ghost danger" id="taskDeleteBtn" style="margin-right:auto">${I('trash', 14)} Törlés</button>` : ''}
      <button class="btn btn-ghost" data-close-modal>Mégse</button>
      <button class="btn btn-primary" id="taskSaveBtn">${I('check', 14)} ${editing ? 'Mentés' : 'Létrehozás'}</button>
    </div>`;
  openModal(html, { medium: true });
  const save = async () => {
    const title = $('#taskTitle').value.trim(); if (!title) { $('#taskTitle').focus(); return; }
    const patch = { title, description: $('#taskDesc').value.trim(), status: $('#taskStatus').value, assignedTo: $('#taskAssignee').value || null };
    if (editing && $('#taskResult')) patch.result = $('#taskResult').value;
    const res = editing ? await inv('task:update', { id: t.id, patch }) : await inv('task:create', patch);
    if (!res.ok) { toast(res.error || 'Nem sikerült menteni a feladatot.', 'error'); return; }
    closeModal(); toast(editing ? 'Feladat frissítve.' : 'Feladat létrehozva a táblán.');
  };
  $('#taskSaveBtn').addEventListener('click', save);
  $('#taskTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  if (editing) $('#taskDeleteBtn').addEventListener('click', async () => { closeModal(); await deleteTask(t.id); });
  setTimeout(() => safeFocus($('#taskTitle')), 40);
}
async function deleteTask(id) {
  const t = taskById(id); if (!t) return;
  const ok = await confirmDialog({ title: 'Feladat törlése', message: `Törlöd a(z) „${t.title}” feladatot a tábláról?`, confirmLabel: 'Törlés' }); if (!ok) return;
  const res = await inv('task:delete', id);
  if (!res.ok) { toast('Nem sikerült törölni a feladatot.', 'error'); return; }
  toast('Feladat törölve.');
}
async function runTask(task) {
  if (!task) return;
  const agent = agentById(task.assignedTo);
  if (!agent) { toast('Először jelölj ki egy felelős ügynököt a feladathoz.', 'error'); openTaskModal(task); return; }
  if (state.taskRuns.size && Array.from(state.taskRuns.values()).includes(task.id)) { toast('Ez a feladat épp fut.'); return; }
  if (task.status === 'done') { await inv('task:update', { id: task.id, patch: { status: 'doing', result: '' } }); }
  else if (task.status !== 'doing') { await inv('task:update', { id: task.id, patch: { status: 'doing' } }); }
  selectOwner('agent', agent.id, { skipEnsure: true });
  const res = await inv('conversation:create', { ownerType: 'agent', ownerId: agent.id });
  if (!res.ok) { toast(res.error || 'Nem sikerült beszélgetést nyitni.', 'error'); return; }
  const conv = res.conversation;
  if (!state.conversations.some((c) => c.id === conv.id)) {
    state.conversations.unshift({ id: conv.id, ownerType: 'agent', ownerId: agent.id, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt, messageCount: 0, preview: '' });
  }
  state.taskRuns.set(conv.id, task.id);
  await openConversation(conv.id);
  if (state.convId !== conv.id) { state.taskRuns.delete(conv.id); return; }
  toast(`${agent.name} dolgozik a feladaton: „${task.title}”`);
  const text = `Feladat a közös tábláról: **${task.title}**\n\n${task.description || 'Nincs külön leírás.'}\n\nVégezd el a feladatot, majd röviden foglald össze az eredményt. Ha fájl vagy jegyzet készült, említsd meg az elérési útját.`;
  sendTextToConversation(conv.id, text, []);
}
async function handleTaskRunEnd(convId, status) {
  const taskId = state.taskRuns.get(convId); if (!taskId) return;
  state.taskRuns.delete(convId);
  const task = taskById(taskId);
  if (!task) return;
  if (status !== 'done') {
    toast('A feladat futtatása megszakadt. A feladat „Folyamatban” maradt, indíthatod újra.', 'error');
    renderTasksView();
    return;
  }
  const res = await inv('conversation:get', convId);
  let result = '';
  if (res.ok && res.conversation) {
    const msgs = (res.conversation.messages || []).filter((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
    const last = msgs[msgs.length - 1];
    if (last) result = last.content.trim().slice(0, 4000);
  }
  const upd = await inv('task:update', { id: taskId, patch: { status: 'done', result: result || 'Az ügynök befejezte a feladatot.', conversationId: convId } });
  if (upd.ok) toast(`Feladat kész: „${task.title}”. Az eredmény a feladattáblán olvasható.`);
  renderTasksView();
}
async function gotoAgentConversation(agentId, body) {
  const agent = agentById(agentId); if (!agent) { toast('Az ügynök már nem található.', 'error'); return; }
  selectOwner('agent', agent.id, { skipEnsure: true });
  const res = await inv('conversation:create', { ownerType: 'agent', ownerId: agent.id });
  if (!res.ok) { toast('Nem sikerült beszélgetést nyitni.', 'error'); return; }
  const conv = res.conversation;
  if (!state.conversations.some((c) => c.id === conv.id)) state.conversations.unshift({ id: conv.id, ownerType: 'agent', ownerId: agent.id, title: conv.title, createdAt: conv.createdAt, updatedAt: conv.updatedAt, messageCount: 0, preview: '' });
  await openConversation(conv.id);
}
