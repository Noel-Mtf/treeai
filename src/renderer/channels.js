'use strict';
/* Csatornák panel – Telegram, Discord, Slack, Messenger, WhatsApp, Webhook. */
function channelsView() { return ui.panelViews.channels || null; }
function channelsData() { return state.channels || { channels: [], types: {}, webhookBase: '', webhookPort: 0 }; }
/* A legutóbbi csatornateszt eredménye (a lista újrarajzolása után is megmarad). */
const chTestOut = {};
/* A legutóbbi helyi teszt (channels:simulate) eredménye csatornánként. */
const chSimOut = {};
function chSimHtml(s) {
  if (!s) return '';
  if (s.running) return `<div class="ch-sim-head">${I('clock', 13)} Helyi teszt fut – az üzenet a saját feldolgozónkon megy át…</div>`;
  const steps = (s.steps || []).map((st) => `<li class="${st.ok ? 'ok' : 'err'}">${I(st.ok ? 'check' : 'alert', 12)}<span>${esc(st.step)}${st.detail ? ` – ${esc(st.detail)}` : ''}</span></li>`).join('');
  if (!s.ok) return `<div class="ch-sim-head err">${I('alert', 13)} A helyi teszt nem sikerült${s.error ? `: ${esc(s.error)}` : ''}</div>${steps ? `<ul class="ch-sim-steps">${steps}</ul>` : ''}`;
  return `<div class="ch-sim-head ok">${I('check', 13)} Helyi teszt sikeres – ${esc(s.transport === 'webhook' ? 'webhookon keresztül' : s.transport === 'http' ? 'valódi HTTP kérésként' : 'közvetlen feldolgozással')}</div>
    ${s.reply ? `<div class="ch-sim-reply"><strong>Válasz:</strong> ${esc(s.reply)}</div>` : ''}
    ${steps ? `<ul class="ch-sim-steps">${steps}</ul>` : ''}
    ${s.outbox && s.outbox.length ? `<div class="ch-sim-note">Kimenő üzenet (a hálózatra nem ment ki): ${esc(s.outbox.map((o) => o.text).join(' | '))}</div>` : ''}
    <div class="ch-sim-note">${esc(s.note || 'Helyi teszt: az üzenet a saját feldolgozónkon ment át, külső szolgáltatás hívása nélkül.')}</div>`;
}

function fmtChTime(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `ma ${time}`;
  return `${d.toLocaleDateString('hu-HU', { month: 'short', day: 'numeric' })} ${time}`;
}
function chStatusMeta(st) {
  if (st === 'running') return { label: 'Fut', cls: 'running' };
  if (st === 'starting') return { label: 'Indul…', cls: 'starting' };
  if (st === 'error') return { label: 'Hiba', cls: 'error' };
  return { label: 'Leállítva', cls: 'stopped' };
}
function chAgentLabel(agentId) {
  const a = agentById(agentId);
  if (!a) return 'Nincs ügynök hozzárendelve';
  return `${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'} · ${a.name}`;
}

function buildChannelsShell(container) {
  container.innerHTML = `
    <div class="ch-shell">
      <div class="ch-top">
        <div>
          <div class="ch-title">Csatornák</div>
          <div class="ch-sub">Az itt beállított üzenetküldőkön a TreeAI ügynökei válaszolnak. Minden csatorna egy kiválasztott TreeBit vagy TreeByte beszélgetésébe dolgozik.</div>
          <div class="ch-sub" id="chHookInfo"></div>
        </div>
        <button class="btn btn-primary btn-sm" id="chNewBtn">${I('plus', 13)} Új csatorna</button>
      </div>
      <div id="chList" class="ch-list"></div>
    </div>`;
  container.querySelector('#chNewBtn').addEventListener('click', () => openChannelModal(null));
}

function activateChannelsForPanel() { renderChannelsList(); }

function renderChannelsList() {
  if (state.panel.open && state.panel.tab === 'channels') renderPanelHeader();
  const v = channelsView(); if (!v) return;
  const list = $('#chList', v); if (!list) return;
  const data = channelsData();
  const channels = data.channels || [];
  const types = data.types || {};
  const hookInfo = $('#chHookInfo', v);
  if (hookInfo) hookInfo.innerHTML = data.webhookBase
    ? `${I('link', 12)} Webhook szerver fut: <code>${esc(data.webhookBase)}</code> – a Messengert/WhatsAppot a Meta konzolban erre (vagy egy https alagútra) kell irányítani.`
    : `Webhook szerver: nem fut (a Messengert és a WhatsAppot csak webhookkal lehet élesben használni). A „Helyi teszt” gombbal Meta-app nélkül is kipróbálható.`;
  if (!channels.length) {
    const tiles = Object.entries(types).map(([key, t]) => `
      <button class="ch-tile" data-ch-quick="${esc(key)}">
        <span class="ch-tile-ico">${esc(t.icon || '💬')}</span>
        <span class="ch-tile-name">${esc(t.label || key)}</span>
      </button>`).join('');
    list.innerHTML = `
      <div class="ch-empty">
        <div class="ch-empty-ico">${I('link', 26)}</div>
        <h4>Még nincs csatorna beállítva</h4>
        <p>Válassz egy üzenetküldőt: megadod a bot tokenjét vagy a webhook adatait, az ügynök pedig a csatornán érkező üzenetekre válaszol.</p>
        <div class="ch-tiles">${tiles}</div>
        <p class="ch-empty-note">A Messenger és a WhatsApp webhookot használ, ezért a Meta konzolban egy nyilvános (https) URL-re kell mutatnia. A Telegram, Discord és Slack bot tokennal, kimenő kapcsolattal működik.</p>
      </div>`;
    $$('[data-ch-quick]', list).forEach((b) => b.addEventListener('click', () => openChannelModal(null, b.dataset.chQuick)));
    return;
  }
  list.innerHTML = channels.map((c) => {
    const t = types[c.type] || {};
    const meta = chStatusMeta(c.status);
    const to = chTestOut[c.id];
    const url = (t.webhook && c.webhookPath) ? `${data.webhookBase || `http://127.0.0.1:${data.webhookPort || 3950}`}${c.webhookPath}` : '';
    const webhookNote = t.webhook && !data.webhookBase ? `<div class="ch-note">A webhook szerver még nem fut – indítsd újra az appot vagy kapcsold ki-be a csatornát.</div>` : '';
    const sim = chSimOut[c.id];
    const liveBits = [];
    if (c.lastPollAt) liveBits.push(`Utolsó ellenőrzés: ${fmtChTime(c.lastPollAt)}`);
    if (c.lastSimAt) liveBits.push(`Utolsó helyi teszt: ${c.lastSimOk ? 'sikeres' : 'sikertelen'}${c.lastSimOk && c.lastSimReply ? ` – „${String(c.lastSimReply).slice(0, 90)}”` : ''} (${fmtChTime(c.lastSimAt)})`);
    return `
      <div class="ch-card" data-ch-card="${esc(c.id)}">
        <div class="ch-head">
          <span class="ch-ico">${esc(t.icon || '💬')}</span>
          <div class="ch-main">
            <div class="ch-name">
              <span class="ch-dot ${meta.cls}" title="${meta.label}"></span>
              <span class="ch-name-text">${esc(c.name || t.label || c.type)}</span>
              <span class="ch-type">${esc(t.label || c.type)}</span>
              <span class="ch-state ${meta.cls}">${meta.label}</span>
            </div>
            <div class="ch-meta">${esc(chAgentLabel(c.agentId))}</div>
            <div class="ch-meta ch-stats">Be: ${c.stats?.in || 0} · Ki: ${c.stats?.out || 0}${c.lastMessageAt ? ` · utolsó üzenet: ${esc(fmtChTime(c.lastMessageAt))}` : ''}${c.lastReplyAt ? ` · utolsó válasz: ${esc(fmtChTime(c.lastReplyAt))}` : ''}</div>
            ${liveBits.length ? `<div class="ch-meta ch-live">${esc(liveBits.join(' · '))}</div>` : ''}
            ${c.lastError ? `<div class="ch-err">${I('alert', 13)} <span>${esc(c.lastError)}</span></div>` : ''}
            ${url ? `<div class="ch-url-row"><code class="ch-url">${esc(url)}</code><button class="btn btn-ghost btn-xs" data-ch-copy="${esc(url)}" title="Webhook URL másolása">${I('copy', 12)} Másolás</button></div>${webhookNote}` : ''}
          </div>
          <label class="switch ch-switch" title="${c.enabled ? 'Kikapcsolás' : 'Bekapcsolás'}"><input type="checkbox" data-ch-toggle="${esc(c.id)}" ${c.enabled ? 'checked' : ''}><span class="track"></span></label>
        </div>
        <div class="ch-actions">
          <button class="btn btn-soft btn-xs" data-ch-test="${esc(c.id)}">${I('play', 12)} Teszt</button>
          <button class="btn btn-soft btn-xs" data-ch-sim="${esc(c.id)}" title="Helyi teszt: üzenet a saját feldolgozónkon, külső szolgáltatás (Meta, Telegram…) nélkül">${I('bot', 12)} Helyi teszt</button>
          <button class="btn btn-ghost btn-xs" data-ch-edit="${esc(c.id)}">${I('edit', 12)} Szerkesztés</button>
          <button class="btn btn-ghost btn-xs ch-del" data-ch-del="${esc(c.id)}">${I('trash', 12)} Törlés</button>
          <span class="ch-test-out${to ? (to.ok ? ' ok' : ' err') : ''}" data-ch-out="${esc(c.id)}">${to ? esc(to.text) : ''}</span>
        </div>
        ${sim ? `<div class="ch-sim" data-ch-simout="${esc(c.id)}">${chSimHtml(sim)}</div>` : ''}
      </div>`;
  }).join('');

  $$('[data-ch-toggle]', list).forEach((el) => el.addEventListener('change', async () => {
    const res = await inv('channels:toggle', { id: el.dataset.chToggle, enabled: el.checked });
    if (res && res.ok === false) { toast(res.error || 'Nem sikerült átkapcsolni.', 'error'); renderChannelsList(); return; }
    if (res && res.state) state.channels = res.state;
    renderChannelsList();
  }));
  $$('[data-ch-test]', list).forEach((btn) => btn.addEventListener('click', async () => {
    const tid = btn.dataset.chTest;
    const out = $(`[data-ch-out="${tid}"]`, list);
    btn.disabled = true; if (out) { out.className = 'ch-test-out'; out.textContent = 'Tesztelés…'; }
    const res = await inv('channels:test', tid);
    if (res && res.state) state.channels = res.state;
    const ok = !!(res && res.ok);
    chTestOut[tid] = { ok, text: ok ? (res.message || 'A csatorna rendben működik.') : (res.error || 'A teszt nem sikerült.') };
    if (!ok) toast((res && res.error) || 'A csatorna tesztje nem sikerült.', 'error');
    renderChannelsList();
  }));
  $$('[data-ch-sim]', list).forEach((btn) => btn.addEventListener('click', async () => {
    const sid = btn.dataset.chSim;
    chSimOut[sid] = { running: true };
    renderChannelsList();
    let res = null;
    try { res = await inv('channels:simulate', { id: sid, text: 'Helyi teszt üzenet', chatId: 'helyi-teszt-felhasznalo', senderName: 'Helyi teszt' }); } catch (err) { res = { ok: false, error: (err && err.message) || 'A helyi teszt nem indult el.' }; }
    if (res && res.state) state.channels = res.state;
    chSimOut[sid] = res && res.ok
      ? { ok: true, reply: res.reply || '', steps: res.steps || [], outbox: res.outbox || [], transport: res.transport || 'direct', note: res.note || '' }
      : { ok: false, error: (res && res.error) || 'A helyi teszt nem sikerült.', steps: (res && res.steps) || [] };
    renderChannelsList();
    if (!chSimOut[sid].ok) toast(chSimOut[sid].error || 'A helyi teszt nem sikerült.', 'error');
  }));
  $$('[data-ch-edit]', list).forEach((btn) => btn.addEventListener('click', () => {
    const ch = (channelsData().channels || []).find((c) => c.id === btn.dataset.chEdit);
    if (ch) openChannelModal(ch);
  }));
  $$('[data-ch-del]', list).forEach((btn) => btn.addEventListener('click', async () => {
    const ch = (channelsData().channels || []).find((c) => c.id === btn.dataset.chDel);
    const ok = await confirmDialog({ title: 'Csatorna törlése', message: `Biztosan törlöd a(z) „${ch ? ch.name : ''}” csatornát? A beállításai és a tárolt kulcsai is törlődnek.`, confirmLabel: 'Törlés' });
    if (!ok) return;
    const res = await inv('channels:delete', btn.dataset.chDel);
    if (res && res.ok === false) { toast(res.error || 'Nem sikerült törölni.', 'error'); return; }
    if (res && res.state) state.channels = res.state;
    delete chTestOut[btn.dataset.chDel];
    toast('A csatorna törölve.');
    renderChannelsList();
  }));
  $$('[data-ch-copy]', list).forEach((btn) => btn.addEventListener('click', async () => {
    const done = await copyText(btn.dataset.chCopy);
    toast(done ? 'A webhook URL vágólapra került.' : 'Nem sikerült a vágólapra másolni.', done ? '' : 'error');
  }));
}

/* ------------------------------- űrlap ---------------------------------- */
function chFieldHtml(f, value, isSecret) {
  const id = `chF_${isSecret ? 's' : 'c'}_${f.key}`;
  const req = f.required ? ' required' : '';
  const ph = f.placeholder || '';
  return `<div class="field ch-field">
    <label for="${id}">${esc(f.label || f.key)}${f.required ? ' <span class="cat-req">*</span>' : ''}${f.optional ? ' <span class="ch-opt">(opcionális)</span>' : ''}</label>
    <input class="input" id="${id}" data-ch-secret="${isSecret ? f.key : ''}" data-ch-config="${isSecret ? '' : f.key}" type="${isSecret ? 'password' : 'text'}" value="${isSecret ? '' : esc(value || '')}" placeholder="${esc(ph)}" autocomplete="off"${req}>
    ${f.hint ? `<div class="field-hint">${esc(f.hint)}</div>` : ''}
  </div>`;
}

function openChannelModal(channel, presetType) {
  const data = channelsData();
  const types = data.types || {};
  const isEdit = !!channel;
  let typeKey = isEdit ? channel.type : (presetType && types[presetType] ? presetType : (Object.keys(types)[0] || 'telegram'));
  const agents = state.agents || [];
  const defaultAgent = (isEdit && channel.agentId) || state.settings?.defaultAgentId || agents[0]?.id || '';
  const agentOptions = agents.map((a) => `<option value="${esc(a.id)}" ${a.id === defaultAgent ? 'selected' : ''}>${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'} · ${esc(a.name)}</option>`).join('');
  const typeOptions = Object.entries(types).map(([k, t]) => `<option value="${esc(k)}" ${k === typeKey ? 'selected' : ''}>${esc(t.icon || '')} ${esc(t.label || k)}</option>`).join('');

  openModal(`${modalHeader(isEdit ? 'Csatorna szerkesztése' : 'Új csatorna', isEdit ? (channel.name || '') : 'Válassz üzenetküldőt és add meg a kapcsolat adatait.')}
    <div class="modal-body">
      <div class="ch-form">
        <div class="field-row">
          <div class="field"><label for="chType">Típus</label><select class="input" id="chType" ${isEdit ? 'disabled' : ''}>${typeOptions}</select></div>
          <div class="field"><label for="chName">Név</label><input class="input" id="chName" type="text" value="${esc(isEdit ? (channel.name || '') : '')}" placeholder="pl. Ügyfélkérdések – Messenger"></div>
        </div>
        <div class="field"><label for="chAgent">Ügynök, aki válaszol</label><select class="input" id="chAgent">${agentOptions}</select></div>
        <div id="chTypeBody"></div>
        <div class="ch-form-msg" id="chFormMsg" hidden></div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn btn-ghost" data-close-modal>Mégse</button>
      <button class="btn btn-primary" id="chSaveBtn">${isEdit ? 'Mentés' : 'Csatorna létrehozása'}</button>
    </div>`, { medium: true, onClose: () => {} });

  const body = $('#chTypeBody');
  const typeSel = $('#chType');
  function renderTypeBody() {
    const t = types[typeKey] || {};
    const cfg = (isEdit && channel.config) || {};
    const secretSet = (isEdit && channel.secretSet) || {};
    const secHtml = (t.secretFields || []).map((f) => {
      if (isEdit && secretSet[f.key]) {
        const id = `chF_s_${f.key}`;
        return `<div class="field ch-field">
          <label for="${id}">${esc(f.label || f.key)} <span class="ch-set">megadva</span>${f.required ? ' <span class="cat-req">*</span>' : ''}</label>
          <input class="input" id="${id}" data-ch-secret="${esc(f.key)}" type="password" value="" placeholder="megadva – hagyd üresen, ha nem változtatod" autocomplete="off">
          ${f.hint ? `<div class="field-hint">${esc(f.hint)}</div>` : ''}
        </div>`;
      }
      return chFieldHtml(f, '', true);
    }).join('');
    const cfgHtml = (t.configFields || []).map((f) => chFieldHtml(f, cfg[f.key], false)).join('');
    const whNote = t.webhook
      ? `<div class="ch-note">${isEdit ? `Webhook URL: <code class="ch-url">${esc((data.webhookBase || `http://127.0.0.1:${data.webhookPort || 3950}`) + (channel.webhookPath || ''))}</code>` : 'Mentés után a kártyán megjelenik a webhook URL, amit a Meta konzolban (vagy más küldőnél) kell megadni.'}</div>`
      : '';
    body.innerHTML = `
      <div class="ch-help">${esc(t.help || '')}</div>
      ${whNote}
      ${secHtml ? `<div class="ch-sec-title">Titkos adatok</div>${secHtml}` : ''}
      ${cfgHtml ? `<div class="ch-sec-title">Beállítások</div>${cfgHtml}` : ''}`;
  }
  renderTypeBody();
  if (!isEdit) typeSel.addEventListener('change', () => { typeKey = typeSel.value; renderTypeBody(); });

  $('#chSaveBtn').addEventListener('click', async () => {
    const msg = $('#chFormMsg');
    const name = ($('#chName').value || '').trim() || (types[typeKey]?.label || typeKey);
    const agentId = $('#chAgent').value || '';
    const config = {}; const secrets = {};
    $$('[data-ch-config]', body).forEach((el) => { const v = el.value.trim(); if (v) config[el.dataset.chConfig] = v; });
    $$('[data-ch-secret]', body).forEach((el) => { const v = el.value; if (v) secrets[el.dataset.chSecret] = v; });
    const t = types[typeKey] || {};
    for (const f of (t.secretFields || [])) {
      if (f.required && !secrets[f.key] && !(isEdit && channel.secretSet && channel.secretSet[f.key])) {
        msg.hidden = false; msg.className = 'ch-form-msg err'; msg.textContent = `Hiányzik: ${f.label || f.key}`;
        const inp = $(`[data-ch-secret="${f.key}"]`, body); if (inp) inp.focus();
        return;
      }
    }
    for (const f of (t.configFields || [])) {
      if (f.required && !config[f.key]) {
        msg.hidden = false; msg.className = 'ch-form-msg err'; msg.textContent = `Hiányzik: ${f.label || f.key}`;
        const inp = $(`[data-ch-config="${f.key}"]`, body); if (inp) inp.focus();
        return;
      }
    }
    const btn = $('#chSaveBtn'); btn.disabled = true;
    let res;
    if (isEdit) res = await inv('channels:update', { id: channel.id, patch: { name, agentId, config, secrets } });
    else res = await inv('channels:add', { type: typeKey, name, agentId, config, secrets });
    btn.disabled = false;
    if (res && res.ok === false) {
      msg.hidden = false; msg.className = 'ch-form-msg err'; msg.textContent = res.error || 'Nem sikerült menteni.';
      return;
    }
    if (res && res.state) state.channels = res.state;
    closeModal(true);
    toast(isEdit ? 'A csatorna mentve.' : 'A csatorna létrehozva.');
    renderChannelsList();
  });
}

window.__channelsRefresh = () => {
  if (ui.panelViews && ui.panelViews.channels) renderChannelsList();
};
