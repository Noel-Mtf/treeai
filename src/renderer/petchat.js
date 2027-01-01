'use strict';

/* TreeAI Quick Chat – lebegő gyors beszélgetés ablak.
   Ide nyílik a TreeAI Bot kisállat kattintására és a Ctrl+Shift+Space is.
   Alapból TreeBit chaten dolgozik, de átváltható bármelyik TreeBit/TreeByte meglévő vagy új beszélgetésére.
   A válasz itt, streamelve jelenik meg; nagyításkor ugyanez a beszélgetés a főablak normál chatjén nyílik meg. */
(function () {
  const api = window.treeai;
  const $ = (s) => document.querySelector(s);
  const MD = window.TreeMarkdown || null;
  const esc = (s) => (MD ? MD.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const md = (t) => (MD ? MD.render(String(t || '')) : `<div class="qc-plain">${esc(t)}</div>`);
  const mdEnhance = (root) => { try { if (MD && MD.enhance && root) MD.enhance(root); } catch (_) { /* ignore */ } };

  const el = {
    agent: $('#qcAgent'), conv: $('#qcConv'), msgs: $('#qcMsgs'), atts: $('#qcAtts'),
    input: $('#qcInput'), send: $('#qcSend'), attach: $('#qcAttach'), mic: $('#qcMic'), status: $('#qcStatus'),
    btnNew: $('#qcNew'), btnMax: $('#qcMax'), btnMin: $('#qcMin'), btnCollapse: $('#qcCollapse'), btnClose: $('#qcClose'),
    model: $('#qcModel'), modelCustom: $('#qcModelCustom')
  };

  const st = {
    agents: [], conversations: [], agentId: null, convId: null,
    messages: [], atts: [], busy: false, streamText: '', streamAgentId: null,
    lastSeq: 0, autoConvId: null, runId: null, stick: true, started: false, pendingSend: null,
    thumbs: new Map(), globalModel: '', convModel: ''
  };

  /* ------------------------------ segédfüggvények ------------------------- */
  function agentById(id) { return st.agents.find((a) => a.id === id) || null; }
  function convById(id) { return st.conversations.find((c) => c.id === id) || null; }
  function findFile(id) {
    if (!id) return null;
    for (const m of st.messages) { if (Array.isArray(m.files)) { const f = m.files.find((x) => x.id === id); if (f) return f; } }
    return null;
  }
  function convsFor(aid) {
    return st.conversations
      .filter((c) => c.ownerType === 'agent' && c.ownerId === aid)
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }
  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }
  function fileIco(a) {
    const name = String((a && a.name) || '').toLowerCase();
    if ((a && a.kind === 'image') || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name)) return '🖼';
    if (/\.pdf$/.test(name)) return '📕';
    if (/\.(md|txt|docx?|rtf)$/.test(name)) return '📝';
    if (/\.(js|ts|py|json|html|css|csv)$/.test(name)) return '🧩';
    return '📄';
  }
  function setStatus(text, isErr) {
    if (!el.status) return;
    el.status.textContent = text || '';
    el.status.classList.toggle('err', !!isErr);
  }
  function focusInput() { try { el.input.focus(); } catch (_) { /* ignore */ } }

  /* -------------------------------- fejléc -------------------------------- */
  function renderAgents() {
    const bits = st.agents.filter((a) => a.kind === 'bit');
    const bytes = st.agents.filter((a) => a.kind === 'byte');
    const opt = (a) => `<option value="${esc(a.id)}">${esc(((a.emoji || '') + ' ' + (a.name || '')).trim() || 'Ügynök')}</option>`;
    el.agent.innerHTML = (bits.length ? `<optgroup label="TreeBit">${bits.map(opt).join('')}</optgroup>` : '') + (bytes.length ? `<optgroup label="TreeByte">${bytes.map(opt).join('')}</optgroup>` : '');
    if (st.agentId && st.agents.some((a) => a.id === st.agentId)) el.agent.value = st.agentId;
  }

  function renderConvSelect() {
    const convs = convsFor(st.agentId);
    const opt = (c) => `<option value="${esc(c.id)}">${esc(c.title || 'Beszélgetés')}</option>`;
    el.conv.innerHTML = `<option value="">＋ Új beszélgetés</option>${convs.map(opt).join('')}`;
    el.conv.value = st.convId && convs.some((c) => c.id === st.convId) ? st.convId : '';
    renderModelSelect();
  }

  /* 0.3.5: a beszélgetés saját AI-modellje a Quick Chatben is váltható. */
  const QC_MODEL_PRESETS = ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'o4-mini', 'claude-sonnet-4-5', 'gemini-2.5-flash', 'gemini-2.5-pro', 'deepseek-chat', 'llama-3.3-70b-versatile', 'mistral-large-latest', 'grok-4'];
  function renderModelSelect() {
    if (!el.model) return;
    const a = agentById(st.agentId);
    const convModel = st.convModel || '';
    const presets = [...new Set([st.globalModel, a && a.model, ...QC_MODEL_PRESETS].filter(Boolean))];
    const opts = [{ v: '', label: st.globalModel ? `Alapértelmezett (${st.globalModel})` : 'Alapértelmezett modell' }];
    presets.forEach((m) => opts.push({ v: m, label: m }));
    if (convModel && !presets.includes(convModel)) opts.push({ v: convModel, label: convModel });
    opts.push({ v: '__custom__', label: 'Egyéni modell…' });
    el.model.innerHTML = opts.map((o) => `<option value="${esc(o.v)}">${esc(o.label)}</option>`).join('');
    el.model.value = convModel;
    if (el.modelCustom && !el.modelCustom.hidden) el.modelCustom.hidden = true;
    el.model.title = `AI-modell ehhez a beszélgetéshez: ${convModel || (st.globalModel ? `globális alapértelmezett (${st.globalModel})` : 'alapértelmezett')}`;
  }
  async function changeModel(model) {
    if (!st.convId) { setStatus('A modell a beszélgetéshez mentődik – előbb küldj egy üzenetet.', true); renderModelSelect(); return; }
    try {
      const r = await api.invoke('chat:setModel', { conversationId: st.convId, model });
      if (!r || !r.ok) { setStatus((r && r.error) || 'Nem sikerült menteni a modellt.', true); renderModelSelect(); return; }
      st.convModel = String(r.model || '');
      const meta = convById(st.convId); if (meta) meta.model = st.convModel;
      renderModelSelect();
      setStatus(st.convModel ? `Modell: ${st.convModel}` : 'Modell: alapértelmezett');
    } catch (err) { setStatus(err.message || String(err), true); renderModelSelect(); }
  }

  /* ------------------------------ mellékletek ----------------------------- */
  function addAtts(files) {
    for (const f of (Array.isArray(files) ? files : [])) {
      if (!f || !f.path) continue;
      if (st.atts.some((a) => a.path === f.path)) continue;
      st.atts.push({ name: f.name || String(f.path).split(/[\\/]/).pop(), path: f.path, size: f.size || 0, kind: f.kind || 'file' });
    }
    renderAtts();
  }
  function renderAtts() {
    if (!el.atts) return;
    if (!st.atts.length) { el.atts.hidden = true; el.atts.innerHTML = ''; return; }
    el.atts.hidden = false;
    el.atts.innerHTML = st.atts.map((a, i) => `<span class="qc-chip" data-idx="${i}"><span class="qc-chip-ico">${fileIco(a)}</span><span class="qc-chip-name" title="${esc(a.path)}">${esc(a.name)}</span><span class="qc-chip-size">${esc(fmtSize(a.size))}</span><button type="button" class="qc-chip-x" data-rm="${i}" title="Melléklet eltávolítása" aria-label="Melléklet eltávolítása">✕</button></span>`).join('');
  }

  /* -------------------------------- üzenetek ------------------------------- */
  function attRoHtml(a) {
    return `<span class="qc-chip qc-chip-ro"><span class="qc-chip-ico">${fileIco(a)}</span><span class="qc-chip-name" title="${esc(a.path || '')}">${esc(a.name || 'melléklet')}</span><span class="qc-chip-size">${esc(fmtSize(a.size))}</span></span>`;
  }

  function msgHtml(m) {
    const id = esc(m.id || '');
    if (m.role === 'user') {
      const atts = (m.attachments || []).map(attRoHtml).join('');
      return `<div class="qc-msg qc-user" data-mid="${id}"><div class="qc-bubble qc-ububble">${m.content ? `<div class="qc-plain">${esc(m.content)}</div>` : ''}${atts ? `<div class="qc-matts">${atts}</div>` : ''}</div></div>`;
    }
    if (m.role === 'activity') {
      const t = m.tool || {};
      const status = t.status || 'done';
      const ico = status === 'running' ? '◌' : status === 'error' ? '!' : '✓';
      const tip = String(t.result || '').replace(/\s+/g, ' ').slice(0, 500);
      const tcid = t.toolCallId || '';
      let thumb = '';
      if (t.name === 'browser' && tcid) {
        const img = st.thumbs.get(tcid);
        if (img) thumb = `<span class="qc-tool-thumb has" data-tcid="${esc(tcid)}"><img src="${img}" alt="Élő kép a böngészőből"></span>`;
        else if (status === 'running') thumb = `<span class="qc-tool-thumb" data-tcid="${esc(tcid)}"></span>`;
      }
      return `<div class="qc-tool ${esc(status)}" data-mid="${id}" data-tool="${esc(t.name || '')}" title="${esc(tip)}"><span class="qc-tool-ico">${ico}</span><span class="qc-tool-label">${esc(t.label || t.name || 'Művelet')}</span><span class="qc-tool-detail">${esc(t.detail || '')}</span>${thumb}</div>`;
    }
    if (m.role === 'error') {
      return `<div class="qc-msg qc-bot" data-mid="${id}"><div class="qc-bubble qc-ebubble">⚠ ${esc(m.content || 'Hiba történt.')}</div></div>`;
    }
    if (m.role === 'assistant') {
      const fl = Array.isArray(m.files) ? m.files : [];
      const filesHtml = fl.length ? `<div class="qc-files">${fl.map((f) => {
        const ico = f.kind === 'editor' ? '📝' : f.kind === 'fk' ? '📚' : f.kind === 'image' ? '🖼️' : '📄';
        const sub = [f.kind === 'editor' ? 'szerkesztő' : f.kind === 'fk' ? 'Fájltudás' : 'fájl', f.sizeText || ''].filter(Boolean).join(' · ');
        return `<div class="qc-file" data-qc-file="${esc(f.id || '')}"><span class="qc-file-ico">${ico}</span><span class="qc-file-info"><span class="qc-file-name">${esc(f.name || 'fájl')}</span><span class="qc-file-sub">${esc(sub)}</span></span><button type="button" class="qc-file-btn" data-qc-file-open="${esc(f.id || '')}">Megnyitás</button><button type="button" class="qc-file-btn ghost" data-qc-file-save="${esc(f.id || '')}">Mentés…</button></div>`;
      }).join('')}</div>` : '';
      const cardsHtml = (window.TreeCards && Array.isArray(m.cards) && m.cards.length) ? window.TreeCards.render(m.cards, { compact: true }) : '';
      return `<div class="qc-msg qc-bot" data-mid="${id}"><div class="qc-bubble qc-abubble markdown">${md(m.content || '')}</div>${cardsHtml}${filesHtml}</div>`;
    }
    return '';
  }

  function streamHtml(text) {
    return `<div class="qc-msg qc-bot qc-stream" data-stream="1"><div class="qc-bubble qc-abubble markdown">${md(text)}<span class="qc-caret"></span></div></div>`;
  }
  function thinkingHtml() {
    return '<div class="qc-msg qc-bot qc-thinking" data-thinking="1"><div class="qc-bubble qc-abubble"><span class="qc-dot"></span><span class="qc-dot"></span><span class="qc-dot"></span></div></div>';
  }
  function emptyHtml() {
    return '<div class="qc-empty"><div class="qc-empty-art" aria-hidden="true">🌿</div><div class="qc-empty-title">Kérdezz bármit</div><div class="qc-empty-sub">A válasz itt jelenik meg, streamelve. Kereshetek a weben is (pl. „Keress rá a weben: …”), és ha úgy jön, több üzenetben válaszolok. Fájlt húzhatsz a kisállatra, vagy csatolhatsz a 📎 gombbal.</div></div>';
  }

  function renderMsgs() {
    if (!el.msgs) return;
    const parts = [];
    if (!st.messages.length && !st.streamText && !st.busy) {
      parts.push(emptyHtml());
    } else {
      for (const m of st.messages) parts.push(msgHtml(m));
      if (st.streamText) parts.push(streamHtml(st.streamText));
      else if (st.busy) parts.push(thinkingHtml());
    }
    el.msgs.innerHTML = parts.join('');
    mdEnhance(el.msgs);
    scrollBottom(false);
  }

  function updateStreamBubble() {
    const cur = el.msgs.querySelector('.qc-stream');
    if (!cur) { renderMsgs(); return; }
    const bubble = cur.querySelector('.qc-abubble');
    if (bubble) { bubble.innerHTML = md(st.streamText) + '<span class="qc-caret"></span>'; mdEnhance(bubble); }
    scrollBottom(false);
  }

  function scrollBottom(force) {
    if (!el.msgs) return;
    if (force || st.stick) { el.msgs.scrollTop = el.msgs.scrollHeight; st.stick = true; }
  }

  function setBusyUi() {
    if (!el.send) return;
    // 0.3.9: futó válasznál a gomb „Leállítás”, amíg nincs szöveg; szöveggel „Küldés” (közbeszólás).
    const hasText = !!(el.input && el.input.value.trim()) || st.atts.length > 0;
    const stop = st.busy && !hasText;
    el.send.classList.toggle('stop', stop);
    el.send.textContent = stop ? '■' : '↑';
    el.send.title = stop ? 'Válasz leállítása' : (st.busy ? 'Közbeszólás küldése – a futó válasz figyelembe veszi' : 'Küldés (Enter)');
  }

  function replaceMsg(message) {
    const idx = st.messages.findIndex((m) => m.id === message.id);
    if (idx >= 0) st.messages[idx] = message; else st.messages.push(message);
  }

  /* ------------------------------ beszélgetés ----------------------------- */
  async function loadConv(convId) {
    if (!convId) { st.messages = []; renderMsgs(); return; }
    try {
      const r = await api.invoke('conversation:get', convId);
      if (!r || !r.ok || !r.conversation) return;
      if (st.convId !== convId) return;
      st.messages = (r.conversation.messages || []).filter((m) => m.role !== 'system');
      st.convModel = String(r.conversation.model || '');
      const meta = convById(convId);
      if (meta && r.conversation.title) meta.title = r.conversation.title;
      if (meta) meta.model = st.convModel;
      renderConvSelect();
      renderMsgs();
      scrollBottom(true);
    } catch (_) { /* ignore */ }
  }

  function adoptConversation(conversationId, agentId, text) {
    if (!conversationId || conversationId === st.convId) return;
    st.convId = conversationId;
    if (!convById(conversationId)) {
      st.conversations.push({
        id: conversationId, ownerType: 'agent', ownerId: agentId, title: 'Új beszélgetés',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messageCount: 0, preview: ''
      });
    }
    renderConvSelect();
  }

  /* Ha egy automatikusan létrehozott, még üres beszélgetésről váltunk el, töröljük, hogy ne szaporodjanak. */
  async function cleanupAuto() {
    const id = st.autoConvId;
    if (!id) return;
    const isCurrent = id === st.convId;
    st.autoConvId = null;
    if (!isCurrent || st.busy) return;
    const meta = convById(id);
    const empty = st.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length === 0 && (!meta || !meta.messageCount || meta.messageCount <= 1);
    if (!empty) return;
    st.conversations = st.conversations.filter((c) => c.id !== id);
    try { await api.invoke('conversation:delete', id); } catch (_) { /* ignore */ }
  }

  async function switchAgent(aid) {
    if (!aid || aid === st.agentId) return;
    await cleanupAuto();
    st.agentId = aid;
    st.streamText = ''; st.busy = false; st.runId = null;
    const convs = convsFor(aid);
    if (convs.length) {
      st.convId = convs[0].id;
      renderConvSelect();
      try { await api.invoke('quick:useConversation', { conversationId: st.convId }); } catch (_) { /* ignore */ }
      await loadConv(st.convId);
    } else {
      st.convId = null; st.messages = [];
      renderConvSelect(); renderMsgs();
      // új, még üres beszélgetés a főfolyamatban, hogy a kisállatra dobott fájl ehhez az ügynökhöz kerüljön
      try {
        const r = await api.invoke('quick:new', { agentId: aid });
        if (r && r.ok) {
          st.convId = r.conversationId; st.autoConvId = r.conversationId;
          st.convModel = '';
          if (!convById(r.conversationId)) st.conversations.push({ id: r.conversationId, ownerType: 'agent', ownerId: aid, title: 'Új beszélgetés', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messageCount: 0, preview: '' });
          renderConvSelect();
        }
      } catch (_) { /* ignore */ }
    }
    setBusyUi(); setStatus(''); focusInput();
  }

  async function selectConv(id) {
    if (!id || id === st.convId) return;
    if (st.busy) { setStatus('Még válaszol… előbb állítsd le vagy várd meg.', true); renderConvSelect(); return; }
    await cleanupAuto();
    st.convId = id; st.messages = []; st.streamText = '';
    renderConvSelect(); renderMsgs();
    try { await api.invoke('quick:useConversation', { conversationId: id }); } catch (_) { /* ignore */ }
    await loadConv(id);
    focusInput();
  }

  async function newConv() {
    if (st.busy) { setStatus('Még válaszol… előbb állítsd le vagy várd meg.', true); renderConvSelect(); return; }
    if (st.convId && st.autoConvId === st.convId && st.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length === 0) { focusInput(); return; }
    await cleanupAuto();
    try {
      const r = await api.invoke('quick:new', { agentId: st.agentId });
      if (r && r.ok) {
        st.convId = r.conversationId; st.autoConvId = r.conversationId;
        st.convModel = '';
        st.messages = []; st.streamText = ''; st.busy = false; st.runId = null;
        if (!convById(r.conversationId)) st.conversations.push({ id: r.conversationId, ownerType: 'agent', ownerId: st.agentId, title: 'Új beszélgetés', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messageCount: 0, preview: '' });
        renderConvSelect(); renderMsgs(); setBusyUi(); setStatus(''); focusInput();
      } else setStatus((r && r.error) || 'Nem sikerült új beszélgetést indítani.', true);
    } catch (err) { setStatus(err.message || String(err), true); }
  }

  /* --------------------------------- küldés -------------------------------- */
  async function send() {
    // 0.3.9: futó válasz közben is küldhető üzenet – ilyenkor közbeszólás (steering) lesz,
    // a futó válasz az új üzenettel együtt folytatja, nem válaszol külön a korábbira.
    const steering = st.busy;
    const text = el.input.value.trim();
    if (!text && !st.atts.length) { focusInput(); return; }
    if (!st.agentId) { setStatus('Még nincs ügynök.', true); return; }
    const atts = st.atts.slice();
    const agentId = st.agentId;
    const convId = st.convId;
    st.pendingSend = { agentId, text };
    el.input.value = ''; autoGrow();
    st.atts = []; renderAtts();
    st.busy = true; setBusyUi(); setStatus('Küldés…');
    renderMsgs();
    try {
      const r = await api.invoke('quick:send', {
        agentId, conversationId: convId, text,
        attachments: atts.map((a) => ({ name: a.name, path: a.path, size: a.size, kind: a.kind }))
      });
      if (!r || !r.ok) {
        if (!steering) { st.busy = false; setBusyUi(); }
        setStatus((r && r.error) || 'Nem sikerült elküldeni.', true);
        if (!el.input.value) { el.input.value = text; autoGrow(); }
        if (atts.length) { st.atts = atts.concat(st.atts.filter((a) => !atts.some((b) => b.path === a.path))); renderAtts(); }
        renderMsgs();
        return;
      }
      if (r.conversationId && r.conversationId !== st.convId) adoptConversation(r.conversationId, agentId, text);
      if (r.runId) st.runId = r.runId;
      setStatus('');
    } catch (err) {
      if (!steering) { st.busy = false; setBusyUi(); }
      setStatus('Hiba: ' + (err.message || err), true);
      if (!el.input.value) { el.input.value = text; autoGrow(); }
      renderMsgs();
    } finally { st.pendingSend = null; }
  }

  async function stopRun() {
    if (!st.runId) { st.busy = false; setBusyUi(); renderMsgs(); return; }
    try { await api.invoke('chat:stop', st.runId); } catch (_) { /* ignore */ }
  }

  /* -------------------------------- ablakok ------------------------------- */
  async function maximize() {
    try { await api.invoke('quick:maximize', { conversationId: st.convId, agentId: st.agentId }); } catch (_) { /* ignore */ }
  }

  /* --------------------------------- input -------------------------------- */
  function autoGrow() {
    const ta = el.input;
    ta.style.height = 'auto';
    const h = Math.min(140, Math.max(24, ta.scrollHeight));
    ta.style.height = h + 'px';
  }

  function clearOrHide() {
    if (el.input.value || st.atts.length) {
      el.input.value = ''; st.atts = []; autoGrow(); renderAtts(); setStatus(''); focusInput();
    } else {
      try { api.invoke('quick:hide'); } catch (_) { /* ignore */ }
    }
  }

  /* -------------------------------- események ------------------------------ */
  function wire() {
    el.send.addEventListener('click', () => { if (st.busy && el.send.classList.contains('stop')) stopRun(); else send(); });
    el.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
      else if (e.key === 'Escape') { e.preventDefault(); clearOrHide(); }
    });
    el.input.addEventListener('input', () => { autoGrow(); setStatus(''); if (st.busy) setBusyUi(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.activeElement !== el.input) { e.preventDefault(); clearOrHide(); } });
    el.attach.addEventListener('click', pickFiles);
    if (el.mic) el.mic.addEventListener('click', async () => {
      const TS = window.TreeSpeech;
      if (!TS) { setStatus('A diktálás nem érhető el.'); return; }
      if (TS.isRecording()) { TS.stopDictation(); return; }
      el.mic.classList.remove('busy');
      const res = await TS.startDictation({
        language: 'hu',
        onState: (phase) => {
          el.mic.classList.toggle('rec', phase === 'recording');
          el.mic.classList.toggle('busy', phase === 'transcribing');
          if (phase === 'recording') setStatus('Felvétel… kattints a leállításhoz');
          else if (phase === 'transcribing') setStatus('Beszédleírás…');
          else setStatus('');
        },
        onText: (text) => {
          const cur = el.input.value || '';
          const sep = cur && !/\s$/.test(cur) ? ' ' : '';
          el.input.value = `${cur}${sep}${text}`;
          autoGrow(); focusInput();
        },
        onError: (msg) => { el.mic.classList.remove('rec', 'busy'); setStatus(msg); }
      });
      if (res && res.started === false && res.error) { el.mic.classList.remove('rec', 'busy'); setStatus(res.error); }
    });
    el.atts.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-rm'));
      if (Number.isFinite(idx)) { st.atts.splice(idx, 1); renderAtts(); }
    });
    el.agent.addEventListener('change', () => { switchAgent(el.agent.value); });
    el.conv.addEventListener('change', () => { const v = el.conv.value; if (!v) newConv(); else selectConv(v); });
    if (el.model) el.model.addEventListener('change', () => {
      const v = el.model.value;
      if (v === '__custom__') {
        if (el.modelCustom) { el.modelCustom.hidden = false; el.modelCustom.value = st.convModel || ''; el.modelCustom.focus(); el.modelCustom.select(); }
        return;
      }
      changeModel(v);
    });
    if (el.modelCustom) {
      const apply = () => { const v = el.modelCustom.value.trim(); el.modelCustom.hidden = true; changeModel(v); };
      el.modelCustom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); apply(); }
        else if (e.key === 'Escape') { e.preventDefault(); el.modelCustom.hidden = true; renderModelSelect(); }
      });
      el.modelCustom.addEventListener('blur', () => { if (!el.modelCustom.hidden) apply(); });
    }
    el.btnNew.addEventListener('click', newConv);
    el.btnMax.addEventListener('click', maximize);
    el.btnMin.addEventListener('click', () => { try { api.invoke('quick:minimize'); } catch (_) { /* ignore */ } });
    /* 0.4.9: „–” – a Quick Chat összecsuklik, és egy kis kör alakú AI logó marad a képernyőn. */
    if (el.btnCollapse) el.btnCollapse.addEventListener('click', () => { try { api.invoke('quick:collapse'); } catch (_) { /* ignore */ } });
    el.btnClose.addEventListener('click', () => { try { api.invoke('quick:hide'); } catch (_) { /* ignore */ } });
    // Fájlkártyák a Quick Chatben: Megnyitás a főablakban, illetve Mentés a gépre.
    el.msgs.addEventListener('click', async (e) => {
      const openBtn = e.target.closest('[data-qc-file-open]');
      const saveBtn = e.target.closest('[data-qc-file-save]');
      if (!openBtn && !saveBtn) return;
      const fid = (openBtn || saveBtn).getAttribute(openBtn ? 'data-qc-file-open' : 'data-qc-file-save');
      const f = findFile(fid);
      if (!f) { setStatus('A fájl már nincs meg.', true); return; }
      const payload = { kind: f.kind, path: f.path, docId: f.docId, agentId: f.agentId, name: f.name };
      try {
        if (openBtn) {
          const r = await api.invoke('chatfile:open', payload);
          if (r && r.ok === false) setStatus(r.error || 'Nem sikerült megnyitni.', true);
          else setStatus('Megnyitva a főablakban.');
        } else {
          const r = await api.invoke('chatfile:saveAs', payload);
          if (r && r.ok && !r.canceled) setStatus('Mentve: ' + r.savedPath);
          else if (r && r.error) setStatus(r.error, true);
        }
      } catch (err) { setStatus(err.message || String(err), true); }
    });
    el.msgs.addEventListener('scroll', () => { st.stick = (el.msgs.scrollHeight - el.msgs.scrollTop - el.msgs.clientHeight) < 70; });
    window.addEventListener('focus', () => { refreshLists(); });
  }

  async function pickFiles() {
    try {
      const r = await api.invoke('quick:pick', { agentId: st.agentId });
      if (r && r.ok && r.files && r.files.length) addAtts(r.files);
      if (r && r.errors && r.errors.length) setStatus(r.errors[0], true);
    } catch (err) { setStatus(err.message || String(err), true); }
  }

  /* Az ügynök- és beszélgetéslista frissítése (pl. a főablakban történt változások után). */
  async function refreshLists() {
    if (!st.started) return;
    try {
      const g = await api.invoke('app:getState');
      if (!g) return;
      if (Array.isArray(g.agents)) { st.agents = g.agents; if (st.agentId && !agentById(st.agentId)) st.agentId = (st.agents[0] && st.agents[0].id) || null; renderAgents(); }
      if (g.settings && g.settings.provider && typeof g.settings.provider.model === 'string') { st.globalModel = g.settings.provider.model; renderModelSelect(); }
      if (Array.isArray(g.conversations)) {
        st.conversations = g.conversations;
        if (st.convId && !convById(st.convId)) { st.convId = null; st.messages = []; renderMsgs(); }
        renderConvSelect();
      }
      if (!st.busy && st.convId) await loadConv(st.convId);
    } catch (_) { /* ignore */ }
  }

  function registerEvents() {
    api.on('message:added', ({ conversationId, message } = {}) => {
      if (!message) return;
      if (conversationId !== st.convId) {
        // új beszélgetés első üzenete (a quick:send válasza előtt is ideérhet)
        if (!st.convId && (st.pendingSend || st.busy)) {
          adoptConversation(conversationId, st.agentId, message.content || '');
        } else return;
      }
      replaceMsg(message);
      // Az asszisztens üzenetei (köztes üzenetek, művelet előtti narráció, végleges válasz) nem zárják le a futást:
      // a folyamat csak a chat:end eseménnyel áll le, így több üzenet is megjelenhet egymás után.
      if (message.role === 'assistant' || message.role === 'error') { st.streamText = ''; st.streamAgentId = null; setStatus(''); }
      const meta = convById(conversationId);
      if (meta) { meta.updatedAt = new Date().toISOString(); if (message.role === 'user' || message.role === 'assistant') meta.messageCount = (meta.messageCount || 0) + 1; if (message.role === 'user' && message.content) meta.preview = String(message.content).slice(0, 90); }
      renderMsgs();
      if (message.role === 'user') scrollBottom(true);
    });

    api.on('message:updated', ({ conversationId, message } = {}) => {
      if (conversationId !== st.convId || !message) return;
      replaceMsg(message);
      renderMsgs();
    });

    api.on('chat:started', (p = {}) => {
      if (p.conversationId !== st.convId) return;
      st.busy = true; st.runId = p.runId || null; st.streamText = ''; st.streamAgentId = p.ownerId || st.agentId;
      setBusyUi(); renderMsgs();
    });

    api.on('chat:delta', (p = {}) => {
      if (p.conversationId !== st.convId) return;
      st.busy = true;
      st.streamText += p.delta || '';
      if (p.agentId) st.streamAgentId = p.agentId;
      updateStreamBubble();
    });

    api.on('chat:round-end', (p = {}) => {
      if (p.conversationId !== st.convId) return;
      // a streamelt szöveg eszközhívás előtti része nem mentődik: töröljük, jön a következő kör
      st.streamText = '';
      renderMsgs();
    });

    api.on('chat:end', (p = {}) => {
      if (p.conversationId !== st.convId) return;
      st.streamText = ''; st.busy = false; st.runId = null;
      setBusyUi(); renderMsgs();
      setStatus(p.status === 'error' && p.error ? String(p.error) : '', p.status === 'error');
    });

    api.on('activity:thumb', ({ toolCallId, dataUrl } = {}) => {
      if (!toolCallId || !dataUrl) return;
      st.thumbs.set(toolCallId, dataUrl);
      if (!el.msgs) return;
      const slot = el.msgs.querySelector(`.qc-tool-thumb[data-tcid="${CSS.escape(toolCallId)}"]`);
      if (!slot) return;
      let img = slot.querySelector('img');
      if (!img) { img = document.createElement('img'); img.alt = 'Élő kép a böngészőből'; slot.appendChild(img); }
      img.src = dataUrl;
      slot.classList.add('has');
    });

    api.on('conversation:reload', (p = {}) => { if (p.conversationId === st.convId && !st.busy) loadConv(st.convId); });

    api.on('conversations:changed', (p = {}) => {
      if (p && Array.isArray(p.conversations)) {
        st.conversations = p.conversations;
        if (st.convId && !convById(st.convId)) { st.convId = null; st.messages = []; st.streamText = ''; renderMsgs(); }
        renderConvSelect();
      } else refreshLists();
    });

    api.on('agents:changed', (p = {}) => { if (p && Array.isArray(p.agents)) { st.agents = p.agents; renderAgents(); } });

    api.on('quick:attachments', (p = {}) => {
      const seq = Number(p.seq) || 0;
      if (seq && seq <= st.lastSeq) return;
      if (seq) st.lastSeq = seq;
      addAtts(p.files || []);
      focusInput();
    });

    api.on('quick:reset', (p = {}) => {
      st.agentId = p.agentId || st.agentId;
      st.convId = null; st.autoConvId = null; st.convModel = ''; st.messages = []; st.streamText = ''; st.busy = false; st.runId = null; st.atts = [];
      renderAgents(); renderConvSelect(); renderAtts(); renderMsgs(); setBusyUi(); setStatus(''); focusInput();
    });

    api.on('settings:changed', (p = {}) => {
      const th = p && p.settings && p.settings.theme;
      if (th) document.documentElement.setAttribute('data-theme', th);
      const gm = p && p.settings && p.settings.provider && p.settings.provider.model;
      if (typeof gm === 'string') { st.globalModel = gm; renderModelSelect(); }
    });
  }

  /* --------------------------------- init --------------------------------- */
  async function init() {
    wire();
    registerEvents();
    try {
      const r = await api.invoke('quick:init');
      if (r) {
        st.agents = r.agents || [];
        st.conversations = r.conversations || [];
        const s = r.state || {};
        st.agentId = s.agentId || r.defaultAgentId || (st.agents[0] && st.agents[0].id) || null;
        st.convId = s.conversationId || null;
        if (r.settings && r.settings.theme) document.documentElement.setAttribute('data-theme', r.settings.theme);
        if (r.settings && typeof r.settings.model === 'string') st.globalModel = r.settings.model;
        renderAgents(); renderConvSelect(); renderAtts(); setBusyUi();
        const seq = Number(r.attachSeq) || 0;
        if (seq > st.lastSeq) { st.lastSeq = seq; addAtts(r.attachments || []); }
        if (st.convId) await loadConv(st.convId); else renderMsgs();
        st.started = true;
      }
    } catch (err) { setStatus('Nem sikerült betölteni: ' + (err.message || err), true); }
    focusInput();
  }

  init();
})();
