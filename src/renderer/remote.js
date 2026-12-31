'use strict';
/*
 * TreeAI 0.3.2 – „Távoli elérés” panel (telefon).
 * Fő kapcsoló, LAN címek, párosítási kód + QR, Firebase átjáró állapota és beállítási lépései,
 * párosított eszközök visszavonása, fájlok a telefonnal (inbox/outbox), legutóbbi kérések naplója.
 */
(function () {
  const rm = {
    status: null, pending: false, timer: null, busy: false,
    // 0.3.5: laptop → telefon vezérlés (élő kép + kattintás/swipe/parancsok)
    ctl: { deviceId: null, name: '', sig: null, frame: null, shownTs: 0, timer: null, fetching: false, lastWheel: 0, log: [] },
    // 0.3.5: telefon → laptop vezérlés (bejövő kérés / aktív munkamenet)
    incoming: { reqs: [], sessions: {}, approvalRid: null, modalRid: null }
  };

  const RELAY_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /treeaiRelay/{room}/{doc=**} { allow read, write: if request.auth != null; }
    match /treeaiNotes/{syncId}/{doc=**} { allow read, write: if request.auth != null; }
    match /treeaiGroups/{groupId}/{doc=**} { allow read, write: if request.auth != null; }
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
    try { syncIncoming(st); } catch (_) { /* ignore */ }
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

    // 0.3.5: ha egy telefon vezérlése van nyitva, az tölti ki a panelt.
    if (rm.ctl.deviceId) {
      const s = ctlSessionOf(st);
      const sig = s ? s.state : 'none';
      if (rm.ctl.sig === sig && body.querySelector('.rm-ctl')) { updateControlBits(s); return; }
      rm.ctl.sig = sig;
      body.innerHTML = controlHtml(st, s);
      bindControl();
      if (rm.ctl.frame && rm.ctl.frame.jpeg) setCtlImage(rm.ctl.frame.jpeg, rm.ctl.frame.ts);
      startFrameLoop();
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
              <div class="rm-device-sub">Párosítva: ${esc(ago(d.createdAt))} · utolsó kapcsolat: ${esc(ago(d.lastSeenAt))}${d.mac ? ` · MAC: ${esc(d.mac)}` : ''}</div>
            </div>
            <button class="btn btn-primary btn-sm" data-rm="ctlOpen" data-id="${esc(d.id)}" title="A telefon képernyőjének megjelenítése és vezérlése innen, a laptopról">${I('monitor', 13)} Vezérlés</button>
            <button class="btn btn-soft btn-sm rm-danger" data-rm="revoke" data-id="${esc(d.id)}" title="Az eszköz visszavonása – a telefonján újra kell párosítani">${I('trash', 13)} Visszavonás</button>
          </div>`).join('')
      : `<div class="rm-empty">${I('smartphone', 18)}<span>Még nincs párosított eszköz. Olvasd be a fenti QR-kódot a telefonnal.</span></div>`;
    return `
      <div class="rm-card">
        <div class="rm-card-title">${I('smartphone', 16)} <span>Párosított eszközök</span>${list.length ? `<span class="rm-chip">${list.length}</span>` : ''}
          ${list.length > 1 ? `<button class="btn btn-soft btn-xs rm-danger" data-rm="revokeAll">Összes visszavonása</button>` : ''}
        </div>
        <div class="rm-hint">${I('monitor', 12)} A <b>Vezérlés</b> gombbal a telefon képernyője élőben megjelenik itt: kattinthatsz, húzhatsz (swipe), görgethetsz, szöveget írhatsz, appot nyithatsz és fájlt küldhetsz. A telefonon egyszer jóvá kell hagynod.</div>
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

  /* ------------------- 0.3.5: a telefon vezérlése a laptopról ------------------- */
  function ctlSessionOf(st) {
    const list = (st && Array.isArray(st.phone)) ? st.phone : [];
    return list.find((s) => s.deviceId === rm.ctl.deviceId && (s.state === 'pending' || s.state === 'granted')) || null;
  }

  function controlHtml(st, s) {
    const dev = (st.devices || []).find((d) => d.id === rm.ctl.deviceId) || { name: rm.ctl.name || 'Telefon', mac: '' };
    const state = s ? s.state : 'none';
    const badge = state === 'granted' ? ['ok', 'Vezérlés aktív'] : state === 'pending' ? ['muted', 'Jóváhagyásra vár'] : ['err', 'Nincs kapcsolat'];
    let main = '';
    if (state === 'pending') {
      main = `<div class="rm-ctl-wait">${I('smartphone', 26)}<div><b>Engedélykérés a telefonon</b><div class="rm-hint">A telefonon most jóváhagyó ablak jelent meg (vagy értesítés, ha a képernyő zárt). Nyomd meg rajta az „Engedélyezem” gombot. Ha a telefon csak alszik (be van kapcsolva), a kérés felébreszti.</div></div></div>`;
    } else if (state === 'granted') {
      main = `<div class="rm-ctl-screen" id="rmCtlScreen"><img id="rmCtlImg" class="rm-ctl-img" alt="A telefon képernyője" draggable="false"><div class="rm-ctl-noimg" id="rmCtlNoImg">Képernyőkép betöltése… (ha zárolt a telefon, a TreeAI feloldja; ha nem sikerül, nyomd meg a „Kép frissítése” gombot)</div></div>`;
    } else {
      main = `<div class="rm-ctl-wait">${I('smartphone', 26)}<div><b>Nincs aktív vezérlés</b><div class="rm-hint">Indítsd újra: a telefonon hagyd jóvá az engedélykérést. A telefon legyen bekapcsolva (alsó, zárt képernyővel is működik). Ha a telefon teljesen ki van kapcsolva, a Wake-on-LAN gombbal próbálhatod ébreszteni (ezt a legtöbb Android nem támogatja).</div><button class="btn btn-primary btn-sm" data-rm="ctlStart">${I('play', 13)} Vezérlés indítása</button></div></div>`;
    }
    const tools = state === 'granted' ? `
      <div class="rm-ctl-keys">
        <button class="btn btn-soft btn-sm" data-rm="ctlKey" data-key="back" title="Vissza">◁ Vissza</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlKey" data-key="home" title="Főképernyő">⌂ Home</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlKey" data-key="recents" title="Legutóbbi appok">▢ Appok</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlKey" data-key="enter" title="Enter">⏎ Enter</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlKey" data-key="del" title="Törlés (Backspace)">⌫ Törlés</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlScroll" data-dir="up" title="Görgetés fel">▲ Fel</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlScroll" data-dir="down" title="Görgetés le">▼ Le</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlRefresh" title="Új képernyőkép kérése a telefontól">${I('refresh', 13)} Kép frissítése</button>
      </div>
      <div class="rm-ctl-textrow">
        <input class="rm-input" id="rmCtlText" type="text" placeholder="Szöveg beírása a telefonra (oda, ahol a kurzor van)…" autocomplete="off" spellcheck="false">
        <button class="btn btn-primary btn-sm" data-rm="ctlText">${I('send', 13)} Küldés</button>
      </div>
      <div class="rm-ctl-keys">
        <button class="btn btn-soft btn-sm" data-rm="ctlApps">${I('bot', 13)} Appok listája</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlPush">${I('upload', 13)} Fájl küldése a telefonra</button>
        <button class="btn btn-soft btn-sm" data-rm="ctlPull">${I('download', 13)} Fájl lehúzása a telefonról</button>
      </div>
      <div id="rmCtlApps" class="rm-ctl-apps"></div>
      <div class="rm-hint">Kattintás a képen = koppintás · húzás = swipe · nyomva tartás (0,6 mp) vagy jobb klikk = hosszú nyomás · görgő = görgetés. A koordinátákat a kép mérete alapján számolom át a telefon képernyőjére.</div>` : '';
    return `
      <div class="rm-ctl">
        <div class="rm-ctl-head">
          <button class="btn btn-soft btn-sm" data-rm="ctlClose">${I('arrowLeft', 13)} Vissza</button>
          <div class="rm-ctl-title">${I('smartphone', 16)} <b>${esc(dev.name)}</b> <span class="rm-badge ${badge[0]}">${esc(badge[1])}</span></div>
          ${state ? `<button class="btn btn-soft btn-sm rm-danger" data-rm="ctlStop">${I('stop', 13)} Leállítás</button>` : ''}
        </div>
        ${main}
        ${tools}
        <div class="rm-ctl-log" id="rmCtlLog">${rm.ctl.log.map((l) => `<span>${esc(l)}</span>`).join('')}</div>
        <div class="rm-ctl-wol">
          <button class="btn btn-soft btn-sm" data-rm="ctlWake">${I('sun', 13)} Telefon ébresztése (Wake-on-LAN)</button>
          <input class="rm-input rm-input-sm" id="rmCtlMac" placeholder="MAC (AA:BB:CC:DD:EE:FF)" value="${esc(dev.mac || '')}" autocomplete="off" spellcheck="false">
          <span class="rm-hint">Alsó (zárt) képernyőnél a kérés magától felébreszti; teljesen kikapcsolt telefont a legtöbb Android nem enged WoL-lal ébreszteni.</span>
        </div>
      </div>`;
  }

  function updateControlBits(s) {
    const v = view();
    if (!v) return;
    const title = v.querySelector('.rm-ctl-title .rm-badge');
    if (title) {
      const state = s ? s.state : 'none';
      title.textContent = state === 'granted' ? 'Vezérlés aktív' : state === 'pending' ? 'Jóváhagyásra vár' : 'Nincs kapcsolat';
      title.className = `rm-badge ${state === 'granted' ? 'ok' : state === 'pending' ? 'muted' : 'err'}`;
    }
  }

  function ctlLog(text) {
    const t = fmtTime(Date.now());
    rm.ctl.log.unshift(`${t} · ${text}`);
    rm.ctl.log = rm.ctl.log.slice(0, 6);
    const box = view() && view().querySelector('#rmCtlLog');
    if (box) box.innerHTML = rm.ctl.log.map((l) => `<span>${esc(l)}</span>`).join('');
  }

  function describeCmd(cmd) {
    const t = cmd.t;
    if (t === 'tap') return `Koppintás (${cmd.x}, ${cmd.y})`;
    if (t === 'long') return `Hosszú nyomás (${cmd.x}, ${cmd.y})`;
    if (t === 'swipe') return `Swipe (${cmd.x1}, ${cmd.y1}) → (${cmd.x2}, ${cmd.y2})`;
    if (t === 'scroll') return `Görgetés ${cmd.dy > 0 ? 'le' : 'fel'}`;
    if (t === 'text') return `Szöveg: ${String(cmd.text || '').slice(0, 40)}`;
    if (t === 'key') return `Gomb: ${cmd.key}`;
    if (t === 'app') return `App: ${cmd.pkg}`;
    if (t === 'apps') return 'Appok listája';
    if (t === 'push') return `Fájl küldése: ${cmd.name}`;
    if (t === 'pull') return `Fájl lehúzása: ${cmd.path}`;
    if (t === 'frame') return 'Kép frissítése';
    if (t === 'stop') return 'Leállítás';
    return String(t || 'parancs');
  }

  async function sendCtl(cmd, { silent = false } = {}) {
    const s = ctlSessionOf(rm.status);
    if (!s || s.state !== 'granted') { toast('Nincs engedélyezett vezérlés. Indítsd újra, és a telefonon hagyd jóvá.', 'error'); return { ok: false, error: 'Nincs engedélyezett vezérlés.' }; }
    const r = await inv('remote:ctlCmd', { deviceId: rm.ctl.deviceId, sid: s.sid, cmd });
    if (r && r.ok) { if (!silent) ctlLog(describeCmd(cmd)); }
    else if (!silent) toast((r && r.error) || 'A művelet nem sikerült a telefonon.', 'error');
    return r;
  }

  function startFrameLoop() {
    if (rm.ctl.timer) return;
    rm.ctl.timer = setInterval(fetchFrame, 700);
    fetchFrame();
  }
  function stopFrameLoop() { if (rm.ctl.timer) { clearInterval(rm.ctl.timer); rm.ctl.timer = null; } }

  async function fetchFrame() {
    if (!rm.ctl.deviceId || rm.ctl.fetching) return;
    const s = ctlSessionOf(rm.status);
    if (!s || s.state !== 'granted') return;
    rm.ctl.fetching = true;
    try {
      const r = await inv('remote:ctlFrame', { deviceId: rm.ctl.deviceId });
      if (r && r.ok && r.jpeg) {
        rm.ctl.frame = { jpeg: r.jpeg, w: r.w, h: r.h, sw: r.sw, sh: r.sh, ts: r.ts };
        setCtlImage(r.jpeg, r.ts);
      }
    } catch (_) { /* ignore */ } finally { rm.ctl.fetching = false; }
  }

  function setCtlImage(jpeg, ts) {
    const v = view();
    const img = v && v.querySelector('#rmCtlImg');
    if (!img) return;
    if (ts && ts === rm.ctl.shownTs) return;
    rm.ctl.shownTs = ts || 0;
    img.src = `data:image/jpeg;base64,${jpeg}`;
    img.style.display = 'block';
    const no = v.querySelector('#rmCtlNoImg');
    if (no) no.style.display = 'none';
  }

  async function sendCtlText() {
    const inp = view() && view().querySelector('#rmCtlText');
    const text = inp ? String(inp.value || '') : '';
    if (!text) { if (inp) inp.focus(); return; }
    const r = await sendCtl({ t: 'text', text });
    if (r && r.ok && inp) { inp.value = ''; inp.focus(); }
  }

  async function ctlShowApps() {
    const box = view() && view().querySelector('#rmCtlApps');
    if (box) box.innerHTML = `<div class="rm-hint">Appok lekérdezése a telefontól…</div>`;
    const r = await sendCtl({ t: 'apps' });
    if (!box) return;
    if (!r || !r.ok) { box.innerHTML = `<div class="rm-warn">${I('alert', 14)} <span>${esc((r && r.error) || 'Az appok listája nem érhető el.')}</span></div>`; return; }
    const apps = (r.result && Array.isArray(r.result.apps)) ? r.result.apps : [];
    if (!apps.length) { box.innerHTML = `<div class="rm-hint">A telefon nem adott vissza appot.</div>`; return; }
    box.innerHTML = `<div class="rm-ctl-applist">${apps.slice(0, 80).map((a) => `<button class="btn btn-soft btn-xs rm-ctl-app" data-rm="ctlAppPick" data-pkg="${esc(a.pkg || a.package || '')}" title="${esc(a.pkg || a.package || '')}">${esc(a.label || a.name || a.pkg || a.package || 'App')}</button>`).join('')}</div>`;
  }

  async function ctlPushFile() {
    const f = await inv('remote:ctlPickFile');
    if (!f || f.canceled) return;
    if (!f.ok) { toast(f.error || 'A fájl nem olvasható.', 'error'); return; }
    toast(`Fájl küldése a telefonra: ${f.name} (${fmtBytes(f.size)})…`);
    const r = await sendCtl({ t: 'push', name: f.name, mime: f.mime || '', data: f.data });
    if (r && r.ok) toast(`A fájl a telefonra érkezett: ${(r.result && (r.result.savedAs || r.result.name)) || f.name}`, 'ok');
    else toast((r && r.error) || 'A fájl nem ment át a telefonra.', 'error');
  }

  async function ctlPullFile() {
    let p = '/sdcard/Download/';
    if (typeof promptDialog === 'function') {
      p = await promptDialog({ title: 'Fájl lehúzása a telefonról', sub: 'Add meg a telefonon lévő fájl teljes útvonalát.', label: 'Útvonal a telefonon', value: p, placeholder: '/sdcard/Download/kep.jpg', confirmLabel: 'Lekérés' });
      if (p == null) return;
    }
    p = String(p || '').trim();
    if (!p) return;
    const r = await sendCtl({ t: 'pull', path: p });
    if (!r || !r.ok) { toast((r && r.error) || 'A fájl nem hozható le a telefonról.', 'error'); return; }
    const res = r.result || {};
    if (!res.data) { toast('A telefon üres választ adott.', 'error'); return; }
    const saved = await inv('remote:ctlSaveFile', { name: res.name || p.split('/').pop() || 'fajl', data: res.data });
    if (saved && saved.ok) toast(`A fájl mentve: ${saved.path}`, 'ok');
    else if (saved && saved.canceled) toast('A mentés megszakítva.');
    else toast((saved && saved.error) || 'A fájl nem menthető.', 'error');
  }

  function bindControl() {
    const v = view();
    if (!v) return;
    const img = v.querySelector('#rmCtlImg');
    if (img) {
      let start = null; let longTo = null; let sent = false;
      const pos = (e) => {
        const f = rm.ctl.frame;
        if (!f || !f.sw || !f.sh) return null;
        const rect = img.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const x = Math.round(((e.clientX - rect.left) / rect.width) * f.sw);
        const y = Math.round(((e.clientY - rect.top) / rect.height) * f.sh);
        return { x: Math.max(0, Math.min(f.sw - 1, x)), y: Math.max(0, Math.min(f.sh - 1, y)) };
      };
      img.addEventListener('contextmenu', (e) => { e.preventDefault(); const p = pos(e); if (p) sendCtl({ t: 'long', x: p.x, y: p.y, ms: 700 }); });
      img.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const p = pos(e); if (!p) return;
        try { img.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        start = { x: p.x, y: p.y, cx: e.clientX, cy: e.clientY, at: Date.now() }; sent = false;
        longTo = setTimeout(() => { if (!start) return; sent = true; sendCtl({ t: 'long', x: start.x, y: start.y, ms: 700 }); }, 650);
      });
      img.addEventListener('pointermove', (e) => {
        if (!start || !longTo) return;
        if (Math.abs(e.clientX - start.cx) > 10 || Math.abs(e.clientY - start.cy) > 10) { clearTimeout(longTo); longTo = null; }
      });
      const end = (e) => {
        if (longTo) { clearTimeout(longTo); longTo = null; }
        if (!start) return;
        const s0 = start; start = null;
        if (sent) return;
        const p = pos(e) || s0;
        const dx = e.clientX - s0.cx, dy = e.clientY - s0.cy;
        if (Math.abs(dx) > 10 || Math.abs(dy) > 10) sendCtl({ t: 'swipe', x1: s0.x, y1: s0.y, x2: p.x, y2: p.y, dur: Math.max(120, Math.min(1200, Date.now() - s0.at)) });
        else sendCtl({ t: 'tap', x: p.x, y: p.y });
      };
      img.addEventListener('pointerup', end);
      img.addEventListener('pointercancel', () => { if (longTo) clearTimeout(longTo); start = null; });
      img.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = pos(e); if (!p) return;
        const now = Date.now();
        if (now - (rm.ctl.lastWheel || 0) < 160) return;
        rm.ctl.lastWheel = now;
        const dy = Math.max(-900, Math.min(900, Math.round(e.deltaY) || (e.deltaY > 0 ? 300 : -300)));
        sendCtl({ t: 'scroll', x: p.x, y: p.y, dy }, { silent: true });
      }, { passive: false });
    }
    const txt = v.querySelector('#rmCtlText');
    if (txt) txt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendCtlText(); } });
  }

  /* --------------- 0.3.5: a telefon vezérli a laptopot (bejövő kérés) --------------- */
  function renderIncomingBar() {
    let bar = document.getElementById('rmIncomingBar');
    const now = Date.now();
    rm.incoming.reqs = (rm.incoming.reqs || []).filter((r) => now - (r.createdAt || now) < 2 * 60 * 1000);
    const reqs = rm.incoming.reqs;
    const sess = Object.values(rm.incoming.sessions || {});
    if (!reqs.length && !sess.length) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'rmIncomingBar'; bar.className = 'rm-incoming-bar'; document.body.appendChild(bar); }
    const reqHtml = reqs.map((r) => `<div class="rm-incoming-row"><span class="rm-incoming-ico">${I('smartphone', 15)}</span><span><b>${esc(r.deviceName || r.from || 'Telefon')}</b> engedélyt kér a laptop vezérlésére</span><button class="btn btn-soft btn-xs" data-rm-req-deny="${esc(r.rid)}">Elutasítom</button><button class="btn btn-primary btn-xs" data-rm-req-allow="${esc(r.rid)}">Engedélyezem</button></div>`).join('');
    const sessHtml = sess.map((s) => `<div class="rm-incoming-row"><span class="rm-incoming-ico">${I('smartphone', 15)}</span><span><b>${esc(s.deviceName || 'Telefon')}</b> vezérli a laptopot</span><button class="btn btn-soft btn-xs rm-danger" data-rm-incoming-stop="${esc(s.sid)}">${I('stop', 12)} Leállítás</button></div>`).join('');
    bar.innerHTML = reqHtml + sessHtml;
    bar.querySelectorAll('[data-rm-req-allow]').forEach((b) => b.addEventListener('click', () => answerCtlRequest(b.dataset.rmReqAllow, true)));
    bar.querySelectorAll('[data-rm-req-deny]').forEach((b) => b.addEventListener('click', () => answerCtlRequest(b.dataset.rmReqDeny, false)));
    bar.querySelectorAll('[data-rm-incoming-stop]').forEach((b) => b.addEventListener('click', () => stopIncomingCtl(b.dataset.rmIncomingStop)));
  }

  async function answerCtlRequest(rid, allow) {
    const r = await inv('remote:ctlRespond', { rid, allow });
    rm.incoming.reqs = (rm.incoming.reqs || []).filter((x) => x.rid !== rid);
    if (rm.incoming.modalRid === rid) { rm.incoming.modalRid = null; try { closeModal(true); } catch (_) { /* ignore */ } }
    if (r && r.ok) toast(allow ? 'Engedélyezve: a telefon vezérelheti a laptopot.' : 'A vezérlést elutasítottad.', allow ? 'ok' : '');
    else toast((r && r.error) || 'A válasz nem ment át.', 'error');
    renderIncomingBar();
    loadStatus();
  }

  async function stopIncomingCtl(sid) {
    const r = await inv('remote:ctlStopIncoming', { sid });
    delete (rm.incoming.sessions || {})[sid];
    renderIncomingBar();
    toast(r && r.ok ? 'A vezérlés leállítva.' : ((r && r.error) || 'Nem sikerült leállítani.'), r && r.ok ? 'ok' : 'error');
    loadStatus();
  }

  function showCtlApproval(req) {
    if (!req || !req.rid) return;
    if ((rm.incoming.reqs || []).some((x) => x.rid === req.rid)) return;
    rm.incoming.reqs = (rm.incoming.reqs || []).concat([{ rid: req.rid, deviceId: req.deviceId || '', deviceName: req.deviceName || req.from || 'Telefon', from: req.from || '', want: req.want || 'screen', createdAt: req.createdAt || Date.now() }]);
    renderIncomingBar();
    // Ha épp nincs másik modál nyitva, rögtön egy jóváhagyó ablakot is mutatunk; különben a képernyő alján lévő sávban lehet válaszolni.
    const otherModal = (typeof ui !== 'undefined' && ui && ui.modal);
    if (otherModal || typeof openModal !== 'function') return;
    rm.incoming.modalRid = req.rid;
    const html = `${modalHeader('Vezérlési kérés', 'Egy párosított eszköz engedélyt kér, hogy vezérelje ezt a laptopot.')}
      <div class="modal-body">
        <div class="rm-ctl-req"><span class="rm-device-icon">${I('smartphone', 18)}</span><div><b>${esc(req.deviceName || req.from || 'Telefon')}</b><div class="rm-hint">${esc(req.from || '')} · képernyő megjelenítése és vezérlés (egér, billentyűzet, appok, fájlok)</div></div></div>
        <div class="modal-note">Ha engedélyezed, a telefon látja a laptop képernyőjét, és kattinthat, gépelhet, appot nyithat, fájlt tölthet le. Bármikor leállíthatod a Távoli elérés panelen vagy a képernyő alján megjelenő sávval.</div>
      </div>
      <div class="modal-foot"><button class="btn btn-ghost" data-ctl-deny>Elutasítom</button><button class="btn btn-primary" data-ctl-allow>${I('check', 15)} Engedélyezem</button></div>`;
    openModal(html, { medium: true, onClose: () => { if (rm.incoming.modalRid === req.rid) { rm.incoming.modalRid = null; answerCtlRequest(req.rid, false); } } });
    const allow = document.querySelector('[data-ctl-allow]');
    const deny = document.querySelector('[data-ctl-deny]');
    if (allow) allow.addEventListener('click', () => answerCtlRequest(req.rid, true));
    if (deny) deny.addEventListener('click', () => answerCtlRequest(req.rid, false));
  }

  function syncIncoming(st) {
    if (!st || !st.ctl) return;
    const map = {};
    for (const s of (st.ctl.sessions || [])) if (s.state === 'granted') map[s.sid] = { sid: s.sid, deviceName: s.deviceName || s.from || 'Telefon' };
    rm.incoming.sessions = map;
    renderIncomingBar();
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
    /* ---------- 0.3.5: a telefon vezérlése a laptopról ---------- */
    if (act === 'ctlOpen') {
      const id = btn.dataset.id || '';
      const d = (rm.status.devices || []).find((x) => x.id === id) || {};
      rm.ctl.deviceId = id; rm.ctl.name = d.name || 'Telefon'; rm.ctl.sig = null; rm.ctl.frame = null; rm.ctl.shownTs = 0; rm.ctl.log = [];
      rm.ctl.frame = null;
      render();
      await ctlStart();
      return;
    }
    if (act === 'ctlClose') {
      stopFrameLoop();
      rm.ctl.deviceId = null; rm.ctl.sig = null; rm.ctl.frame = null; rm.ctl.shownTs = 0; rm.ctl.log = [];
      render();
      loadStatus();
      return;
    }
    if (act === 'ctlStart') { await ctlStart(); return; }
    if (act === 'ctlStop') {
      stopFrameLoop();
      const r = await inv('remote:ctlStop', { deviceId: rm.ctl.deviceId });
      if (r && r.status) applyStatus(r.status);
      if (r && r.ok) toast('A vezérlés leállítva.', 'ok'); else toast((r && r.error) || 'A vezérlés nem állítható le.', 'error');
      rm.ctl.sig = null;
      render();
      return;
    }
    if (act === 'ctlKey') { await sendCtl({ t: 'key', key: btn.dataset.key || 'back' }); return; }
    if (act === 'ctlScroll') {
      const f = rm.ctl.frame || { sw: 1080, sh: 2400 };
      await sendCtl({ t: 'scroll', x: Math.round(f.sw / 2), y: Math.round(f.sh / 2), dy: btn.dataset.dir === 'up' ? -600 : 600 });
      return;
    }
    if (act === 'ctlRefresh') {
      const r = await sendCtl({ t: 'frame' });
      if (r && r.ok) { setTimeout(fetchFrame, 350); setTimeout(fetchFrame, 1200); }
      return;
    }
    if (act === 'ctlText') { await sendCtlText(); return; }
    if (act === 'ctlApps') { await ctlShowApps(); return; }
    if (act === 'ctlAppPick') {
      const pkg = btn.dataset.pkg || '';
      if (!pkg) return;
      await sendCtl({ t: 'app', pkg });
      return;
    }
    if (act === 'ctlPush') { await ctlPushFile(); return; }
    if (act === 'ctlPull') { await ctlPullFile(); return; }
    if (act === 'ctlWake') {
      const inp = view() && view().querySelector('#rmCtlMac');
      const mac = inp ? inp.value.trim() : '';
      const r = await inv('remote:ctlWake', { deviceId: rm.ctl.deviceId, mac });
      if (r && r.ok) toast(`Ébresztő csomag elküldve (${r.mac}). Ha a telefon támogatja a WoL-t, elindul.`, 'ok');
      else toast((r && r.error) || 'Az ébresztő csomag nem ment el.', 'error');
      return;
    }
  }

  async function ctlStart() {
    const r = await inv('remote:ctlStart', { deviceId: rm.ctl.deviceId });
    if (r && r.ok) {
      toast(r.already ? 'A vezérlés már folyamatban van.' : 'Engedélykérés elküldve a telefonnak – hagyd jóvá a telefonon.', 'ok');
      loadStatus();
    } else {
      toast((r && r.error) || 'A vezérlés nem indítható.', 'error');
    }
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
    // 0.3.5: a telefon vezérlése (kocka kész, munkamenet állapota, vége) és a bejövő engedélykérés.
    window.treeai.on('remote:ctl', (d) => {
      if (!d) return;
      if (d.type === 'frame') {
        if (rm.ctl.deviceId && d.deviceId === rm.ctl.deviceId) fetchFrame();
        return;
      }
      if (d.type === 'incoming-granted' && d.sid) {
        rm.incoming.sessions = { ...(rm.incoming.sessions || {}), [d.sid]: { sid: d.sid, deviceName: d.deviceName || 'Telefon' } };
        rm.incoming.reqs = (rm.incoming.reqs || []).filter((x) => x.rid !== d.rid);
        renderIncomingBar();
        return;
      }
      if (d.type === 'ended' && d.sid) {
        if (rm.incoming.sessions && rm.incoming.sessions[d.sid]) { delete rm.incoming.sessions[d.sid]; renderIncomingBar(); }
      }
      if (d.type === 'state' || d.type === 'ended') {
        if (rm.ctl.deviceId && (!d.deviceId || d.deviceId === rm.ctl.deviceId)) loadStatus();
        else if (!rm.ctl.deviceId) loadStatus();
      }
    });
    window.treeai.on('remote:ctl-request', (d) => { try { showCtlApproval(d); } catch (_) { /* ignore */ } });
  }
})();
