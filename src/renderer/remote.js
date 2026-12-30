'use strict';
/*
 * TreeAI 0.3.2 – „Távoli elérés” panel (telefon).
 * Fő kapcsoló, LAN címek, párosítási kód + QR, Firebase átjáró állapota és beállítási lépései,
 * párosított eszközök visszavonása, fájlok a telefonnal (inbox/outbox), legutóbbi kérések naplója.
 */
(function () {
  const rm = { status: null, pending: false, timer: null, busy: false };

  const RELAY_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /treeaiRelay/{room}/{doc=**} { allow read, write: if request.auth != null; }
    match /{document=**} { allow read, write: if false; }
  }
}`;

  function view() {
    return document.querySelector('[data-panel-view="remote"]');
  }

  function buildRemoteShell(container) {
    container.innerHTML = `
      <div class="rm-shell">
        <div class="rm-head">
          <div class="rm-head-text">
            <div class="rm-title">Távoli elérés</div>
            <div class="rm-sub">A telefonodról is használhatod a TreeAI-t: beszélgetés a Bittel és a Byte-okkal, fájlok küldése mindkét irányba, jegyzetek, megosztás Bit és Byte címzetteknek. Ugyanazon a Wi-Fi-n közvetlenül, máshonnan a titkosított Firebase átjárón át.</div>
          </div>
          <label class="rm-toggle" title="Távoli elérés be- és kikapcsolása">
            <input type="checkbox" id="rmEnabled" data-rm="toggle">
            <span class="rm-toggle-track"><span class="rm-toggle-thumb"></span></span>
            <span class="rm-toggle-text" id="rmEnabledText">Kikapcsolva</span>
          </label>
        </div>
        <div id="rmBody" class="rm-body"><div class="rm-loading">Állapot betöltése…</div></div>
      </div>`;
    container.addEventListener('change', onRemoteChange);
    container.addEventListener('click', onRemoteClick);
    if (!rm.timer) rm.timer = setInterval(tickCountdown, 1000);
  }

  function activateRemoteForPanel() {
    loadStatus();
  }

  async function loadStatus() {
    if (rm.busy) return;
    rm.busy = true;
    try {
      const res = await inv('remote:status');
      if (res && res.ok) applyStatus(res);
      else renderError((res && res.error) || 'A távoli elérés állapota nem kérdezhető le.');
    } finally { rm.busy = false; }
  }

  function applyStatus(st) {
    if (!st || typeof st !== 'object') return;
    rm.status = st;
    render();
  }

  /* ------------------------------- rajzolás ------------------------------- */
  function qrSvg(text, size) {
    if (typeof qrcode !== 'function' || !text) return '';
    try {
      const q = qrcode(0, 'M');
      q.addData(text);
      q.make();
      const n = q.getModuleCount();
      const quiet = 2;
      const total = n + quiet * 2;
      let d = '';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Párosítási QR-kód"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#161512"/></svg>`;
    } catch (_) { return ''; }
  }

  function fmtBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return `${v} B`;
    if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
    return `${(v / 1048576).toFixed(1)} MB`;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function ago(iso) {
    if (!iso) return 'még nem kapcsolódott';
    const t = Date.parse(iso);
    if (!t) return 'ismeretlen';
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'most';
    if (s < 3600) return `${Math.round(s / 60)} perce`;
    if (s < 86400) return `${Math.round(s / 3600)} órája`;
    return `${Math.round(s / 86400)} napja`;
  }

  function mmss(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function renderError(msg) {
    const body = document.querySelector('#rmBody');
    if (body) body.innerHTML = `<div class="rm-empty">${I('alert', 18)}<span>${esc(msg)}</span></div>`;
  }

  function render() {
    const v = view();
    if (!v) return;
    const body = v.querySelector('#rmBody');
    if (!body) return;
    const st = rm.status;
    // Ne szakítsuk félbe a gépelést: ha a port mezőben áll a kurzor, csak a számlálót frissítjük.
    const ae = document.activeElement;
    if (ae && body.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) { rm.pending = true; return; }
    rm.pending = false;

    const on = !!st.enabled;
    const chk = v.querySelector('#rmEnabled');
    if (chk) chk.checked = on;
    const lbl = v.querySelector('#rmEnabledText');
    if (lbl) lbl.textContent = on ? 'Bekapcsolva' : 'Kikapcsolva';

    if (!on) {
      body.innerHTML = `
        <div class="rm-card rm-intro">
          <div class="rm-card-title">${I('smartphone', 16)} <span>A távoli elérés most ki van kapcsolva</span></div>
          <div class="rm-text">Ha bekapcsolod, a TreeAI egy helyi szervert indít ezen a gépen (${esc(st.port)}-es port). A telefonod ugyanazon a Wi-Fi-n közvetlenül éri el; ha máshol vagy, a Firebase átjáró továbbítja a titkosított kéréseket. Az átjáró ingyenes (Spark csomag), és csak a laptop meg a párosított telefonod tudja elolvasni, ami átmegy rajta.</div>
          <ul class="rm-list">
            <li><b>Ugyanaz a Wi-Fi:</b> a telefon beolvassa a QR-kódot, és kész – a forgalom a helyi hálózaton marad.</li>
            <li><b>Máshonnan:</b> a QR-kód titka alapján a telefon az átjárón át, végponttól végpontig titkosítva kérdez.</li>
            <li><b>Fájlok:</b> telefonról a laptopra (inbox) és a laptopról a telefonra (outbox), akár 200 MB-os fájlok is.</li>
          </ul>
          <button class="btn btn-primary" data-rm="enable">${I('wifi', 15)} Távoli elérés bekapcsolása</button>
        </div>`;
      return;
    }

    body.innerHTML = [renderLocal(st), renderPairing(st), renderRelay(st), renderDevices(st), renderFiles(st), renderLog(st), renderStats(st)].join('');
  }

  function renderLocal(st) {
    const urls = Array.isArray(st.urls) ? st.urls : [];
    const addr = urls.length
      ? urls.map((u) => `<div class="rm-url"><code>${esc(u)}</code><button class="btn btn-soft btn-xs" data-rm="copy" data-text="${esc(u)}" title="Cím másolása">${I('copy', 12)} Másolás</button></div>`).join('')
      : `<div class="rm-warn">${I('alert', 14)} <span>Nem található helyi hálózati cím (nincs Wi-Fi vagy kábel). Az átjáró ettől még működik.</span></div>`;
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('wifi', 16)} <span>Helyi hálózat</span>
          <span class="rm-badge ${st.running ? 'ok' : 'err'}">${st.running ? 'Fut' : 'Nem fut'}</span>
        </div>
        ${st.lastError ? `<div class="rm-warn">${I('alert', 14)} <span>${esc(st.lastError)}</span></div>` : ''}
        <div class="rm-text">Ez a gép a <b>${esc(st.name)}</b> néven látszik a telefonon. A telefonnal ugyanabban a Wi-Fi-hálózatban kell lennie.</div>
        ${addr}
        <div class="rm-row">
          <label class="rm-label" for="rmPort">Port</label>
          <input type="number" id="rmPort" class="rm-input" min="1024" max="65535" value="${esc(st.configuredPort || st.port)}">
          <button class="btn btn-soft btn-sm" data-rm="savePort">Mentés</button>
          <span class="rm-hint">Ha foglalt, a következő szabad portot használja.</span>
        </div>
        <div class="rm-hint">${I('info', 12)} Windowson az első indításnál a tűzfal rákérdezhet: engedélyezd a magánhálózatot, hogy a telefon elérje a laptopot.</div>
      </div>`;
  }

  function renderPairing(st) {
    const p = st.pairing || {};
    if (!p.code) return '';
    const digits = String(p.code).split('').map((d) => `<span class="rm-digit">${esc(d)}</span>`).join('');
    const qr = qrSvg(p.qr, 188);
    const url = (p.urls && p.urls[0]) || '';
    return `
      <div class="rm-card rm-pair">
        <div class="rm-card-title">${I('qr', 16)} <span>Párosítás a telefonnal</span><span class="rm-count" id="rmCount">${mmss(p.ttlMs)}</span></div>
        <div class="rm-pair-grid">
          <div class="rm-qr">${qr || `<div class="rm-warn">${I('alert', 14)} <span>A QR-kód rajzolója nem érhető el.</span></div>`}</div>
          <div class="rm-pair-side">
            <div class="rm-text">1. Nyisd meg a TreeAI appot a telefonon, és válaszd a <b>Távoli elérés → Párosítás QR-kóddal</b> pontot.<br>2. Olvasd be ezt a kódot.</div>
            <div class="rm-code" id="rmCode" aria-label="Párosítási kód">${digits}</div>
            <div class="rm-text rm-small">Vagy <b>Kód beírása</b>: írd be a fenti 6 számjegyet${url ? ` és ezt a címet: <code>${esc(url.replace(/^http:\/\//, ''))}</code>` : ''}.</div>
            <div class="rm-row">
              <button class="btn btn-soft btn-sm" data-rm="newCode">${I('refresh', 13)} Új kód</button>
              <button class="btn btn-soft btn-sm" data-rm="copy" data-text="${esc(String(p.code))}">${I('copy', 13)} Kód másolása</button>
              ${url ? `<button class="btn btn-soft btn-sm" data-rm="copy" data-text="${esc(url)}">${I('copy', 13)} Cím másolása</button>` : ''}
            </div>
          </div>
        </div>
        <div class="rm-hint">${I('lock', 12)} A kód 5 percig érvényes, és csak egyszer használható. 5 hibás próbálkozás után új kód készül.</div>
      </div>`;
  }

  function renderRelay(st) {
    const r = st.relay || {};
    const on = st.relaySetting !== false;
    const state = r.state || 'unknown';
    const badge = state === 'ok' ? ['ok', 'Működik'] : state === 'off' ? ['muted', 'Kikapcsolva'] : state === 'unknown' ? ['muted', 'Ellenőrzés…'] : ['err', 'Beállítás kell'];
    const needSetup = on && state !== 'ok' && state !== 'unknown';
    const checked = r.checkedAt ? `${fmtTime(r.checkedAt)}` : 'még nem volt';
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('cloud', 16)} <span>Átjáró (Firebase) – ha nem ugyanazon a Wi-Fi-n vannak</span>
          <span class="rm-badge ${badge[0]}">${esc(badge[1])}</span>
          <label class="rm-switch" title="Átjáró használata">
            <input type="checkbox" data-rm="toggleRelay" ${on ? 'checked' : ''}>
            <span class="rm-switch-track"><span class="rm-switch-thumb"></span></span>
          </label>
        </div>
        <div class="rm-text ${state === 'ok' ? 'ok' : ''}">${esc(r.message || '')}</div>
        ${r.detail && state !== 'ok' ? `<div class="rm-hint rm-mono">${esc(String(r.detail).slice(0, 300))}</div>` : ''}
        ${needSetup ? `
          <div class="rm-steps">
            <div class="rm-step"><b>1.</b> Firebase Console → <b>treeai-app</b> projekt → <b>Firestore</b> → <b>Create database</b> → <b>Native mode</b> → hely: <b>eur3</b>.</div>
            <div class="rm-step"><b>2.</b> A <b>Rules</b> fülön másold be ezt, majd <b>Publish</b>:</div>
            <pre class="rm-rules">${esc(RELAY_RULES)}</pre>
            <div class="rm-row"><button class="btn btn-soft btn-sm" data-rm="copyRules">${I('copy', 13)} Szabályok másolása</button></div>
          </div>` : ''}
        <div class="rm-row">
          <button class="btn btn-soft btn-sm" data-rm="relayCheck" ${on ? '' : 'disabled'}>${I('refresh', 13)} Újraellenőrzés</button>
          <span class="rm-hint">Projekt: ${esc(r.projectId || 'treeai-app')} · ingyenes Spark csomag · a tartalom titkosítva megy (AES-256-GCM), a Firestore csak továbbítja · póling: aktív 1,5 mp, tétlen 6 mp.</span>
        </div>
        <div class="rm-hint">Utolsó ellenőrzés: ${esc(checked)}${r.polls ? ` · pólingok: ${r.polls}` : ''}${r.lastPollAt ? ` · utolsó póling: ${fmtTime(r.lastPollAt)}` : ''}</div>
      </div>`;
  }

  function renderDevices(st) {
    const list = Array.isArray(st.devices) ? st.devices : [];
    const rows = list.length
      ? list.map((d) => `
          <div class="rm-device">
            <span class="rm-device-icon">${I('smartphone', 16)}</span>
            <div class="rm-device-main">
              <div class="rm-device-name">${esc(d.name)} <span class="rm-chip">${esc(d.platform || 'ismeretlen')}</span></div>
              <div class="rm-device-sub">Párosítva: ${esc(ago(d.createdAt))} · utolsó kapcsolat: ${esc(ago(d.lastSeenAt))}</div>
            </div>
            <button class="btn btn-soft btn-sm rm-danger" data-rm="revoke" data-id="${esc(d.id)}" title="Az eszköz visszavonása – a telefonján újra kell párosítani">${I('trash', 13)} Visszavonás</button>
          </div>`).join('')
      : `<div class="rm-empty">${I('smartphone', 18)}<span>Még nincs párosított eszköz. Olvasd be a fenti QR-kódot a telefonnal.</span></div>`;
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('smartphone', 16)} <span>Párosított eszközök</span>${list.length ? `<span class="rm-chip">${list.length}</span>` : ''}
          ${list.length > 1 ? `<button class="btn btn-soft btn-xs rm-danger" data-rm="revokeAll">Összes visszavonása</button>` : ''}
        </div>
        ${rows}
      </div>`;
  }

  function renderFiles(st) {
    const f = st.files || { inbox: [], outbox: [] };
    const row = (x) => `
      <div class="rm-file">
        <span class="rm-file-icon">${I(x.kind === 'image' ? 'image' : 'file', 14)}</span>
        <span class="rm-file-name" title="${esc(x.name)}">${esc(x.name)}</span>
        <span class="rm-file-meta">${fmtBytes(x.size)} · ${fmtTime(Date.parse(x.modified) || Date.now())}</span>
        <button class="btn btn-soft btn-xs rm-danger" data-rm="removeFile" data-id="${esc(x.id)}" title="Törlés">${I('trash', 12)}</button>
      </div>`;
    const inbox = (f.inbox || []).length ? (f.inbox || []).map(row).join('') : `<div class="rm-empty rm-small">${I('upload', 14)}<span>Még nincs fájl a telefonról.</span></div>`;
    const outbox = (f.outbox || []).length ? (f.outbox || []).map(row).join('') : `<div class="rm-empty rm-small">${I('download', 14)}<span>Még nincs fájl a telefonnak.</span></div>`;
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('folder', 16)} <span>Fájlok a telefonnal</span></div>
        <div class="rm-files-head"><span>Telefonról érkezett (inbox)</span><button class="btn btn-soft btn-xs" data-rm="openFolder" data-which="inbox">${I('folderOpen', 12)} Mappa</button></div>
        ${inbox}
        <div class="rm-files-head"><span>A telefonra (outbox)</span>
          <span class="rm-row">
            <button class="btn btn-soft btn-xs" data-rm="addOutbox">${I('plus', 12)} Fájlok hozzáadása</button>
            <button class="btn btn-soft btn-xs" data-rm="openFolder" data-which="outbox">${I('folderOpen', 12)} Mappa</button>
          </span>
        </div>
        ${outbox}
        <div class="rm-hint">A telefon az app „Fájlok” oldalán látja mindkét listát, és le is töltheti őket. A fájlok itt maradnak: <code>${esc(st.uploadDir || '')}</code></div>
      </div>`;
  }

  function renderLog(st) {
    const log = Array.isArray(st.log) ? st.log : [];
    const rows = log.length
      ? log.map((e) => {
          const cls = e.status >= 400 ? 'err' : e.status >= 200 && e.status < 300 ? 'ok' : 'muted';
          return `<div class="rm-log-row">
            <span class="rm-log-time">${fmtTime(e.at)}</span>
            <span class="rm-log-method">${esc(e.method)}</span>
            <span class="rm-log-path" title="${esc(e.path)}">${esc(String(e.path).replace(/^\/api\/v1/, ''))}</span>
            <span class="rm-log-status ${cls}">${e.status}</span>
            <span class="rm-log-note" title="${esc(e.note || '')}">${e.deviceName ? esc(e.deviceName) + ' · ' : ''}${esc(e.note || '')}</span>
          </div>`;
        }).join('')
      : `<div class="rm-empty rm-small">${I('clock', 14)}<span>Még nem érkezett kérés. Ha párosítod a telefont, itt látod, mit kérdez.</span></div>`;
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('clock', 16)} <span>Legutóbbi kérések</span>
          ${log.length ? `<button class="btn btn-soft btn-xs" data-rm="clearLog">Napló törlése</button>` : ''}
        </div>
        <div class="rm-log">${rows}</div>
      </div>`;
  }

  function renderStats(st) {
    const s = st.stats || {};
    const chip = (label, val) => `<div class="rm-stat"><div class="rm-stat-val">${Number(val) || 0}</div><div class="rm-stat-label">${esc(label)}</div></div>`;
    return `
      <div class="rm-card rm-stats">
        ${chip('Kérés', s.requests)}${chip('Chat', s.chats)}${chip('Megosztás', s.shares)}${chip('Feltöltés', s.uploads)}${chip('Letöltés', s.downloads)}${chip('Párosítás', s.pairs)}${chip('Átjárós kérés', s.relayRequests)}
      </div>`;
  }

  /* ------------------------------- események ------------------------------ */
  async function onRemoteChange(e) {
    const el = e.target;
    if (!el || !el.dataset) return;
    const act = el.dataset.rm;
    if (act === 'toggle') {
      await setRemote({ enabled: !!el.checked });
    } else if (act === 'toggleRelay') {
      await setRemote({ relay: !!el.checked });
    }
  }

  async function onRemoteClick(e) {
    const btn = e.target.closest ? e.target.closest('[data-rm]') : null;
    if (!btn) return;
    const act = btn.dataset.rm;
    if (act === 'toggle' || act === 'toggleRelay') return;
    if (act === 'enable') return setRemote({ enabled: true });
    if (act === 'copy') { copyText(btn.dataset.text || '', 'Vágólapra másolva.'); return; }
    if (act === 'copyRules') { copyText(RELAY_RULES, 'A szabályok a vágólapon vannak – illeszd be a Firebase Rules fülre.'); return; }
    if (act === 'newCode') { await run(() => inv('remote:newCode'), 'Új kód kész.'); return; }
    if (act === 'relayCheck') {
      btn.disabled = true;
      const r = await inv('remote:relayCheck');
      btn.disabled = false;
      if (r && r.ok) { applyStatus(r); toast((r.relay && r.relay.available) ? 'Az átjáró működik.' : 'Az átjáró még nem elérhető.', (r.relay && r.relay.available) ? 'ok' : 'error'); }
      else toast((r && r.error) || 'Az ellenőrzés nem sikerült.', 'error');
      return;
    }
    if (act === 'savePort') {
      const inp = view() && view().querySelector('#rmPort');
      const port = inp ? Number(inp.value) : 0;
      if (!Number.isFinite(port) || port < 1024 || port > 65535) { toast('A port 1024 és 65535 közötti szám legyen.', 'error'); return; }
      if (inp) inp.blur();
      await setRemote({ port }, `A port mentve: ${port}`);
      return;
    }
    if (act === 'revoke') {
      const id = btn.dataset.id;
      const name = (rm.status.devices.find((d) => d.id === id) || {}).name || 'az eszköz';
      if (!window.confirm(`Visszavonod „${name}” hozzáférését? A telefonon újra kell párosítani.`)) return;
      await run(() => inv('remote:revoke', id), 'Az eszköz visszavonva.');
      return;
    }
    if (act === 'revokeAll') {
      if (!window.confirm('Minden párosított eszközt visszavonsz?')) return;
      await run(() => inv('remote:revokeAll'), 'Minden eszköz visszavonva.');
      return;
    }
    if (act === 'addOutbox') {
      const r = await inv('remote:addOutbox');
      if (r && r.ok && r.canceled) return;
      if (r && r.ok) { applyStatus(r.status); toast(r.added && r.added.length ? `${r.added.length} fájl a telefonra kész.` : 'Nem került fájl a listára.', r.added && r.added.length ? 'ok' : 'error'); }
      else toast((r && r.error) || 'A fájlok nem adhatók hozzá.', 'error');
      return;
    }
    if (act === 'openFolder') {
      const r = await inv('remote:openFolder', btn.dataset.which || 'inbox');
      if (r && !r.ok) toast((r && r.error) || 'A mappa nem nyitható meg.', 'error');
      return;
    }
    if (act === 'removeFile') {
      const id = btn.dataset.id;
      if (!window.confirm('Törlöd ezt a fájlt?')) return;
      await run(() => inv('remote:removeFile', id), 'Fájl törölve.');
      return;
    }
    if (act === 'clearLog') { await run(() => inv('remote:clearLog'), 'Napló törölve.'); return; }
  }

  async function setRemote(patch, okMsg) {
    const r = await inv('remote:set', patch);
    if (r && r.ok) {
      applyStatus(r);
      if (okMsg) toast(okMsg, 'ok');
      else if (patch.enabled === true) toast('A távoli elérés bekapcsolva.', 'ok');
      else if (patch.enabled === false) toast('A távoli elérés kikapcsolva.');
    } else {
      toast((r && r.error) || 'A beállítás nem mentődött.', 'error');
      loadStatus();
    }
  }

  async function run(fn, okMsg) {
    const r = await fn();
    if (r && r.ok) {
      if (r.status) applyStatus(r.status);
      else if (r.devices || r.pairing || r.running !== undefined) applyStatus(r);
      else loadStatus();
      if (okMsg) toast(okMsg, 'ok');
    } else {
      toast((r && r.error) || 'A művelet nem sikerült.', 'error');
    }
  }

  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg || 'Vágólapra másolva.', 'ok'); }
    catch (_) { toast('A vágólap most nem érhető el.', 'error'); }
  }

  function tickCountdown() {
    const v = view();
    if (!v || !rm.status || !rm.status.enabled) return;
    const el = v.querySelector('#rmCount');
    const p = rm.status.pairing || {};
    if (!el) return;
    const left = (p.expiresAt || 0) - Date.now();
    if (left > 0) { el.textContent = mmss(left); return; }
    // Lejárt a kód: a főfolyamat azonnal újat készít, lekérjük.
    el.textContent = '0:00';
    if (!rm.busy) loadStatus();
  }

  // A panel.js közvetlenül hívja ezeket (mint a többi panel build/activate függvényét).
  window.buildRemoteShell = buildRemoteShell;
  window.activateRemoteForPanel = activateRemoteForPanel;
  window.TreeRemote = { buildRemoteShell, activateRemoteForPanel, loadStatus, applyStatus, qrSvg };
  if (window.treeai && typeof window.treeai.on === 'function') {
    window.treeai.on('remote:changed', (d) => { if (d && d.status) applyStatus(d.status); });
  }
})();
