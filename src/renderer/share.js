'use strict';
/*
 * TreeAI 0.3.1 – Megosztás és továbbítás felület.
 *
 * A „személyek” listájában ott van a Bit és minden Byte ügynök (és a csapatok). A megosztott
 * tartalom (szöveg, kép, fájl, link) a kiválasztott ügynök beszélgetésébe kerül – meglévőbe vagy
 * újba –, és az ügynök válaszol rá. Belépési pontok: üzenet „Továbbítás” gombja, jegyzet
 * „Megosztás” gombja, Ctrl+K parancs, és a Windows megosztási felület (jobb klikk / SendTo).
 */
(function () {
  const SH = { targets: null, sel: new Set(), conv: new Map(), files: [], source: 'share', busy: false, label: '' };

  function keyOf(t) { return `${t.type}:${t.id}`; }
  function splitKey(k) { const i = String(k).indexOf(':'); return { type: k.slice(0, i), id: k.slice(i + 1) }; }
  function subOf(t) {
    if (t.tagline) return t.tagline;
    if (t.kind === 'bit') return 'Mindenes asszisztens';
    if (t.kind === 'byte') return 'Önálló munkatárs';
    return 'Csapat';
  }

  function personHtml(t) {
    const k = keyOf(t); const on = SH.sel.has(k);
    const convs = t.conversations || [];
    const choice = SH.conv.get(k) || '';
    return `<div class="share-person ${on ? 'selected' : ''}" data-share-person="${esc(k)}">
      <button type="button" class="share-person-btn" data-share-target="${esc(k)}" aria-pressed="${on ? 'true' : 'false'}" title="${on ? 'Kiválasztva – kattints a kivételhez' : 'Kattints a kiválasztáshoz'}">
        <span class="share-person-ava">${esc(t.emoji || '🙂')}</span>
        <span class="share-person-main"><span class="share-person-name">${esc(t.name)}<em class="share-badge kind-${esc(t.kind)}">${esc(t.label)}</em></span><span class="share-person-sub">${esc(subOf(t))}</span></span>
        <span class="share-person-check">${on ? I('check', 14) : ''}</span>
      </button>
      ${on && convs.length ? `<div class="share-person-conv"><label for="shareConv_${esc(k)}">Hová kerüljön?</label><select id="shareConv_${esc(k)}" data-share-conv="${esc(k)}"><option value="">Új beszélgetés</option>${convs.map((c) => `<option value="${esc(c.id)}" ${choice === c.id ? 'selected' : ''}>${esc(c.title || 'Beszélgetés')}</option>`).join('')}</select></div>` : ''}
    </div>`;
  }

  function renderPersons() {
    const box = $('#sharePersons'); if (!box) return;
    const list = SH.targets || [];
    box.innerHTML = list.map(personHtml).join('') || '<div class="share-empty">Még nincs ügynök.</div>';
    updateShareSend();
  }

  function renderShareAtts() {
    const box = $('#shareAtts'); if (!box) return;
    box.innerHTML = SH.files.map((f, i) => `<span class="attach-chip share-att">${I(f.kind === 'image' ? 'image' : 'file', 12)}<span>${esc(f.name)}</span><button type="button" data-share-rm="${i}" title="Eltávolítás">${I('x', 11)}</button></span>`).join('');
    updateShareSend();
  }

  function shareHasContent() {
    const t = $('#shareText'); const u = $('#shareUrl');
    return !!((t && t.value.trim()) || (u && u.value.trim()) || SH.files.length);
  }

  function updateShareSend() {
    const btn = $('#shareSendBtn'); if (!btn) return;
    const ok = SH.sel.size > 0 && shareHasContent() && !SH.busy;
    btn.disabled = !ok;
    const info = $('#shareSendInfo');
    if (info) {
      const n = SH.sel.size;
      info.textContent = n ? `${n} címzett kiválasztva` : 'Válassz címzettet a személyek közül';
    }
  }

  function addFiles(list) {
    for (const f of list || []) {
      if (!f || !f.path) continue;
      if (SH.files.length >= 10) { toast('Legfeljebb 10 fájl csatolható egy megosztáshoz.', 'error'); break; }
      if (SH.files.some((x) => x.path === f.path)) continue;
      const ext = String(f.name || f.path).toLowerCase();
      SH.files.push({ name: f.name || String(f.path).split(/[\\/]/).pop(), path: f.path, kind: /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/.test(ext) ? 'image' : 'file' });
    }
    renderShareAtts();
  }

  async function openShareModal(opts = {}) {
    if (typeof state === 'undefined' || typeof openModal !== 'function') return;
    SH.sel = new Set(); SH.conv = new Map(); SH.files = []; SH.busy = false; SH.source = opts.source || 'share';
    let prefillText = String(opts.text || '');
    let prefillUrl = String(opts.url || '');
    SH.label = String(opts.label || '');
    if (opts.target) SH.sel.add(opts.target);
    // Windows megosztási felületről (jobb klikk / SendTo) érkező fájlok és linkek.
    let incoming = Array.isArray(opts.incoming) ? opts.incoming.slice() : [];
    if (!incoming.length) {
      try { const r = await inv('share:incoming'); if (r && r.ok && Array.isArray(r.items) && r.items.length) incoming = r.items; } catch (_) { /* ignore */ }
    }
    for (const it of incoming) {
      if (it.url) { prefillUrl = it.url; continue; }
      if (it.path && it.kind !== 'folder') addFiles([{ name: it.name, path: it.path }]);
    }
    let res = null;
    try { res = await inv('share:targets'); } catch (_) { res = null; }
    SH.targets = (res && res.ok && Array.isArray(res.targets)) ? res.targets : [];
    // Ha csak egy személy van (Bit), azt előre kijelöljük.
    if (!SH.sel.size && SH.targets.length === 1) SH.sel.add(keyOf(SH.targets[0]));
    const atts = SH.files.slice();
    const html = `${modalHeader('Megosztás és továbbítás', 'Válaszd ki, kinek küldöd – a személyek között ott van a Bit és minden Byte ügynök is. A megosztott tartalom a választott ügynök beszélgetésébe kerül, és az ügynök válaszol rá.')}
      <div class="modal-body share-body" id="shareBody">
        <div class="modal-section">Kinek küldöd?</div>
        <div class="share-persons" id="sharePersons"></div>
        <div class="modal-section">Mit osztasz meg?${SH.label ? ` <span class="share-from">· ${esc(SH.label)}</span>` : ''}</div>
        <textarea id="shareText" class="share-text" rows="4" placeholder="Írj üzenetet, vagy ide kerül a megosztott szöveg…" aria-label="Megosztott szöveg"></textarea>
        <div class="share-atts" id="shareAtts"></div>
        <div class="share-tools">
          <button type="button" class="btn btn-ghost btn-sm" id="shareAddFile">${I('paperclip', 13)} Fájl hozzáadása</button>
          <span class="share-url-wrap">${I('link', 13)}<input id="shareUrl" class="share-url" type="text" placeholder="Link (https://…)" aria-label="Link" autocomplete="off"></span>
        </div>
        <div class="share-hint">A fájlok másolatként az ügynök munkaterületére kerülnek (shared mappa), az eredetit nem módosítjuk.</div>
      </div>
      <div class="modal-foot"><span class="share-send-info" id="shareSendInfo"></span><button type="button" class="btn btn-ghost" data-close-modal>Mégse</button><button type="button" class="btn btn-primary" id="shareSendBtn" disabled>${I('send', 14)} Megosztás</button></div>`;
    openModal(html, { medium: true });
    SH.files = atts;
    const txt = $('#shareText'); if (txt) txt.value = prefillText;
    const url = $('#shareUrl'); if (url) url.value = prefillUrl;
    renderPersons();
    renderShareAtts();
    updateShareSend();
    const body = $('#shareBody');
    if (body) {
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-share-target]');
        if (b) {
          const k = b.dataset.shareTarget;
          if (SH.sel.has(k)) { SH.sel.delete(k); SH.conv.delete(k); } else SH.sel.add(k);
          renderPersons();
          return;
        }
        const rm = e.target.closest('[data-share-rm]');
        if (rm) { SH.files.splice(Number(rm.dataset.shareRm), 1); renderShareAtts(); }
      });
      body.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-share-conv]');
        if (sel) { SH.conv.set(sel.dataset.shareConv, sel.value || ''); }
      });
      body.addEventListener('input', (e) => { if (e.target.id === 'shareText' || e.target.id === 'shareUrl') updateShareSend(); });
      // Fájl behúzása az ablakba (húzd ide a fájlt a gépről).
      body.addEventListener('dragover', (e) => { e.preventDefault(); body.classList.add('drag-over'); });
      body.addEventListener('dragleave', () => body.classList.remove('drag-over'));
      body.addEventListener('drop', (e) => {
        e.preventDefault(); body.classList.remove('drag-over');
        const list = [];
        try { for (const f of (e.dataTransfer.files || [])) { if (f && f.path) list.push({ name: f.name, path: f.path }); } } catch (_) { /* ignore */ }
        if (list.length) addFiles(list);
      });
    }
    const addBtn = $('#shareAddFile');
    if (addBtn) addBtn.addEventListener('click', async () => {
      const r = await inv('share:pick');
      if (r && r.ok && r.files && r.files.length) addFiles(r.files);
      else if (r && !r.ok) toast(r.error || 'Nem sikerült fájlt kiválasztani.', 'error');
    });
    const send = $('#shareSendBtn');
    if (send) send.addEventListener('click', () => { doShare(); });
    const t2 = $('#shareText'); if (t2 && !prefillText && !prefillUrl && !SH.files.length) { try { t2.focus(); } catch (_) { /* ignore */ } }
  }

  async function doShare() {
    if (SH.busy) return;
    const txt = $('#shareText'); const url = $('#shareUrl');
    const text = txt ? txt.value.trim() : '';
    const link = url ? url.value.trim() : '';
    if (!SH.sel.size) { toast('Válassz legalább egy címzettet (Bit vagy Byte ügynök).', 'error'); return; }
    if (!text && !link && !SH.files.length) { toast('Írj valamit, vagy csatolj fájlt/linket.', 'error'); return; }
    const targets = [...SH.sel].map((k) => { const p = splitKey(k); return { type: p.type, id: p.id, conversationId: SH.conv.get(k) || null }; });
    SH.busy = true; updateShareSend();
    const btn = $('#shareSendBtn'); if (btn) btn.classList.add('busy');
    let res = null;
    try { res = await inv('share:send', { targets, text, url: link, files: SH.files.map((f) => ({ name: f.name, path: f.path })), source: SH.source }); } catch (err) { res = { ok: false, error: err.message || String(err) }; }
    SH.busy = false; if (btn) btn.classList.remove('busy');
    if (!res || !res.ok) { toast((res && res.error) || 'A megosztás nem sikerült.', 'error'); updateShareSend(); return; }
    const ok = (res.results || []).filter((r) => r.ok);
    closeModal(true);
    const names = ok.map((r) => r.targetName).filter(Boolean);
    toast(`Megosztva: ${names.join(', ')} – az ügynök már válaszol.`, 'ok');
    const first = ok[0];
    if (first && first.conversationId) {
      const type = first.targetType === 'group' ? 'group' : 'agent';
      try {
        if (ownerExists({ type, id: first.targetId })) {
          if (!(state.selection.type === type && state.selection.id === first.targetId)) selectOwner(type, first.targetId, { skipEnsure: true });
          await openConversation(first.conversationId);
        }
      } catch (_) { /* ignore */ }
    }
  }

  window.TreeShare = { openShareModal, doShare, _state: SH };
})();
