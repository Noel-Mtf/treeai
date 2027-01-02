'use strict';
/* TreeAI Live (0.7.0) – hanghívás a TreeAI-jal.
 *
 * A hívás a nyitott beszélgetésben folytatódik: minden elhangzott üzenet ugyanúgy bekerül a chatbe
 * („TreeAI Live” jelöléssel), mentődik és szinkronizálódik, mintha gépelted volna. A hívásnézet
 * teljes képernyős réteg a felület fölött: állapot, szintjelző, átirat, kamera, vezérlők, és
 * hívás közben is lehet gépelni.
 *
 * Hang: mikrofon (getUserMedia) → AudioContext + AnalyserNode (szint + végpontfelismerés) →
 * MediaRecorder darabok → beszédleírás (speech:transcribe, Whisper) vagy – ha nincs kulcs – a
 * rendszer beépített beszédfelismerése (Web Speech API); ha az sem megy, a hívás szöveges módban
 * folytatódik. Felolvasás: a gép saját beszédszintézise (TreeSpeech.speak, választható hanggal).
 */
(function () {
  const L = window.TreeLiveLogic;
  if (!L) return;
  const inv = (ch, p) => window.treeai.invoke(ch, p);
  const ic = (n, s) => (window.TreeIcons ? window.TreeIcons.icon(n, s) : '');
  const escH = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $id = (id) => document.getElementById(id);
  const BARGE_RMS = 0.12;          // ennél hangosabb beszéd szakítja meg az AI felolvasását
  const BARGE_MS = 400;            // ennyi ideig kell tartania
  const PARTIAL_MS = 2200;         // beszéd közben ennyi után mutatunk részleges szöveget
  const SR = (typeof window !== 'undefined') && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const ST = () => (window.TreeState || {});
  // A kiválasztott ügynök (TreeBit / TreeByte) – ugyanaz, amit az app currentOwner()-je ad.
  function curOwner() {
    const s = ST(); const sel = s.selection || {};
    if (sel.type === 'agent') { const a = (s.agents || []).find((x) => x && x.id === sel.id); return a ? { type: 'agent', agent: a } : null; }
    const g = (s.groups || []).find((x) => x && x.id === sel.id);
    if (!g) return null;
    const members = (g.memberIds || []).map((id) => (s.agents || []).find((x) => x && x.id === id)).filter(Boolean);
    const lead = (s.agents || []).find((x) => x && x.id === g.leadId) || members.find((m) => m.kind === 'byte') || members[0] || null;
    return { type: 'group', group: g, members, lead };
  }

  const live = {
    active: false, convId: null, agentId: null, owner: null, session: null,
    phase: 'idle', stateText: '', sttMode: 'text', lang: 'hu-HU', langAuto: true,
    speaker: true, muted: false, camOn: false, camFacing: 'user',
    audioStream: null, ctx: null, analyser: null, buf: null, endpointer: null,
    tickTimer: null, clockTimer: null, rec: null, chunks: [], partialTimer: null, partialBusy: false, recStart: 0,
    messages: [], aiText: '', toolName: '', loudSince: 0, speakSeq: 0, farewellPending: false,
    camStream: null, sr: null, srWanted: false, pendingAtts: [], settings: null, offs: [], starting: false,
    hint: ''
  };

  /* ------------------------------- megjelenés ----------------------------- */
  function overlayHtml() {
    return `
<div id="liveOverlay" class="live-overlay" role="dialog" aria-modal="true" aria-label="TreeAI Live hívás">
  <div class="live-shell">
    <header class="live-head">
      <div class="live-brand"><span class="live-dot"></span><span>TreeAI Live</span></div>
      <div class="live-who">
        <span class="live-avatar" id="liveAvatar">${ic('bot', 20)}</span>
        <div class="live-who-txt"><div class="live-who-name" id="liveAgentName">TreeAI</div><div class="live-who-sub" id="liveAgentSub"></div></div>
      </div>
      <div class="live-timer" id="liveTimer" title="A hívás időtartama">00:00</div>
      <button class="live-x" id="liveCloseBtn" title="A hívás befejezése (lerakás)" aria-label="Hívás befejezése">${ic('x', 18)}</button>
    </header>
    <div class="live-main">
      <section class="live-stage">
        <div class="live-orb" id="liveOrb">
          <i class="live-ring r1"></i><i class="live-ring r2"></i>
          <span class="live-orb-core" id="liveOrbCore">${ic('bot', 44)}</span>
        </div>
        <div class="live-state" id="liveState">Hallgat…</div>
        <div class="live-tool" id="liveTool" hidden></div>
        <div class="live-level" title="A mikrofon szintje"><div class="live-level-fill" id="liveLevel"></div></div>
        <div class="live-hint" id="liveHint"></div>
        <div class="live-partial" id="livePartial" aria-live="polite"></div>
      </section>
      <section class="live-side">
        <div class="live-cam-card" id="liveCamCard" hidden>
          <video id="liveCam" autoplay playsinline muted></video>
          <div class="live-cam-bar">
            <button class="live-mini" id="liveCamFlipBtn" title="Kamera váltása (előlapi / hátlapi)">${ic('videoFlip', 15)}<span>Váltás</span></button>
            <button class="live-mini" id="liveCamShotBtn" title="Pillanatkép – a következő üzenetedhez csatolva megy el">${ic('image', 15)}<span>Kép</span></button>
          </div>
        </div>
        <div class="live-transcript" id="liveTranscript"></div>
      </section>
    </div>
    <div class="live-atts" id="liveAtts" hidden></div>
    <div class="live-controls">
      <button class="live-ctl" id="liveSpeakerBtn" title="Kihangosítás: az AI válaszának felolvasása">${ic('volume', 19)}<span>Kihangosítás</span></button>
      <button class="live-ctl" id="liveMicBtn" title="Mikrofon némítása / visszakapcsolása">${ic('mic', 19)}<span>Némítás</span></button>
      <button class="live-ctl" id="liveCamBtn" title="Kamera be- és kikapcsolása (a kép a következő üzenettel megy el)">${ic('video', 19)}<span>Kamera</span></button>
      <button class="live-ctl" id="liveAttachBtn" title="Kép vagy fájl melléklete a következő üzenethez">${ic('paperclip', 19)}<span>Melléklet</span></button>
      <button class="live-ctl danger" id="liveHangupBtn" title="Lerakás – a hívás vége, a beszélgetés megmarad">${ic('phoneOff', 19)}<span>Lerakás</span></button>
    </div>
    <form class="live-text" id="liveTextForm" autocomplete="off">
      <input id="liveTextInput" type="text" placeholder="Írj a hívás közben is… (a választ felolvassa)" aria-label="Üzenet a hívásban">
      <button class="live-send" type="submit" title="Küldés">${ic('send', 17)}</button>
    </form>
  </div>
</div>`;
  }

  function mount() {
    if ($id('liveOverlay')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = overlayHtml();
    document.body.appendChild(wrap.firstElementChild);
    const on = (id, ev, fn) => { const el = $id(id); if (el) el.addEventListener(ev, fn); };
    on('liveCloseBtn', 'click', () => hangup('user'));
    on('liveHangupBtn', 'click', () => hangup('user'));
    on('liveSpeakerBtn', 'click', () => { live.speaker = !live.speaker; if (!live.speaker) { live.speakSeq++; try { window.TreeSpeech.stopSpeaking(); } catch (_) {} } updateControls(); });
    on('liveMicBtn', 'click', () => { live.muted = !live.muted; if (live.muted) { live.loudSince = 0; } else if (live.endpointer) live.endpointer.reset(); updateControls(); updateState(); });
    on('liveCamBtn', 'click', () => { if (live.camOn) stopCamera(); else startCamera().catch((err) => setHint(err && err.message ? err.message : 'A kamera nem indítható.')); });
    on('liveCamFlipBtn', 'click', () => flipCamera());
    on('liveCamShotBtn', 'click', async () => { const att = await cameraSnapshot(); if (att) { live.pendingAtts.push(att); renderAtts(); setHint('Pillanatkép csatolva a következő üzenethez.'); } });
    on('liveAttachBtn', 'click', () => pickAttachments());
    on('liveTextForm', 'submit', (e) => { e.preventDefault(); const inp = $id('liveTextInput'); const text = (inp && inp.value || '').trim(); if (!text && !live.pendingAtts.length) return; if (inp) inp.value = ''; submitTyped(text); });
    document.addEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (!live.active) return;
    if (e.key === 'Escape') { e.preventDefault(); hangup('user'); }
  }

  function updateHeader() {
    const agent = live.owner && live.owner.agent;
    const s0 = ST();
    const st = s0.settings || {};
    const conv = (s0.convId === live.convId && s0.conversation) || null;
    const model = (conv && conv.model) || (st.provider && st.provider.model) || '';
    if ($id('liveAgentName')) $id('liveAgentName').textContent = agent ? agent.name : 'TreeAI';
    if ($id('liveAgentSub')) $id('liveAgentSub').textContent = `${agent ? (agent.kind === 'bit' ? 'TreeBit' : 'TreeByte') : 'TreeAI'}${model ? ' · ' + model : ''}`;
    const av = $id('liveAvatar'), core = $id('liveOrbCore');
    if (agent && agent.avatarData) {
      const img = `<img src="${escH(agent.avatarData)}" alt="">`;
      if (av) av.innerHTML = img; if (core) core.innerHTML = img;
    } else {
      const em = escH((agent && agent.emoji) || '🤖');
      if (av) av.textContent = em; if (core) core.textContent = em;
    }
  }

  function updateState() {
    const ov = $id('liveOverlay'); if (!ov) return;
    ov.dataset.phase = live.phase;
    const orb = $id('liveOrb'); if (orb) orb.className = 'live-orb ' + live.phase + (live.muted ? ' muted' : '');
    let txt = live.stateText;
    if (!txt) {
      txt = live.phase === 'listening' ? (live.muted ? 'Némítva – a mikrofon ki van kapcsolva' : 'Hallgat…')
        : live.phase === 'hearing' ? 'Hallgatlak…'
        : live.phase === 'thinking' ? 'Gondolkodik…'
        : live.phase === 'speaking' ? 'Beszél…'
        : live.phase === 'ended' ? 'A hívás véget ért' : '';
    }
    if ($id('liveState')) $id('liveState').textContent = txt;
    const tool = $id('liveTool');
    if (tool) { if (live.toolName) { tool.hidden = false; tool.innerHTML = `${ic('terminal', 13)} <span>${escH(live.toolName)}</span>`; } else { tool.hidden = true; tool.innerHTML = ''; } }
  }
  function setPhase(p) { live.phase = p; live.stateText = ''; updateState(); }
  function setStateText(t) { live.stateText = t || ''; updateState(); }
  function setHint(t) { live.hint = t || ''; const el = $id('liveHint'); if (el) el.textContent = live.hint; }
  function setPartial(t) { const el = $id('livePartial'); if (el) el.textContent = t || ''; }
  function setLevel(pct) { const el = $id('liveLevel'); if (el) el.style.width = Math.max(0, Math.min(100, pct)) + '%'; }

  function updateControls() {
    const set = (id, on, offIcon, onIcon, offText, onText) => {
      const b = $id(id); if (!b) return;
      b.classList.toggle('on', !!on);
      b.classList.toggle('off', !on);
      b.innerHTML = `${ic(on ? onIcon : offIcon, 19)}<span>${on ? onText : offText}</span>`;
    };
    set('liveSpeakerBtn', live.speaker, 'volume', 'volume', 'Kihangosítás', 'Kihangosítás');
    set('liveMicBtn', !live.muted, 'micOff', 'mic', 'Némítva', 'Némítás');
    set('liveCamBtn', live.camOn, 'videoOff', 'video', 'Kamera', 'Kamera be');
    const camBtn = $id('liveCamBtn'); if (camBtn) camBtn.title = live.camOn ? 'Kamera kikapcsolása (a hanghívás folytatódik)' : 'Kamera bekapcsolása (a kép a következő üzenettel megy el)';
    const sp = $id('liveSpeakerBtn'); if (sp) sp.title = live.speaker ? 'Kihangosítás be: az AI válaszát felolvassa (kattints a kikapcsoláshoz)' : 'Kihangosítás ki: az AI nem olvassa fel a választ (kattints a bekapcsoláshoz)';
  }

  /* ------------------------------- átirat -------------------------------- */
  function ownerForRender() { return live.owner || (ST().conversation ? curOwner() : null); }
  function renderTranscript() {
    const box = $id('liveTranscript'); if (!box) return;
    const owner = ownerForRender();
    const msgs = (live.messages || []).slice(-14);
    let html = '';
    if (!msgs.length) html += `<div class="live-empty">${escH(L.greeting(live.lang))}<br><span>Beszélj nyugodtan – végighallgatlak, és akkor válaszolok, amikor befejezted.</span></div>`;
    for (const m of msgs) {
      if (m.role === 'activity') continue;
      if (m.role === 'error') { html += `<div class="live-msg live-msg-error">${escH(m.content || 'Hiba')}</div>`; continue; }
      try { html += `<div class="live-msg live-msg-${escH(m.role)}">${window.messageHtml ? window.messageHtml(m, owner, false) : escH(m.content)}</div>`; }
      catch (_) { html += `<div class="live-msg">${escH(m.content || '')}</div>`; }
    }
    if (live.phase === 'thinking') {
      const t = (live.aiText || '').trim();
      html += `<div class="live-msg live-msg-assistant live-streaming"><div class="msg-body"><div class="msg-bubble"><div class="markdown">${t && window.TreeMarkdown ? window.TreeMarkdown.render(t) : '<span class="live-thinking">Gondolkodik…</span>'}</div></div></div></div>`;
    }
    box.innerHTML = html;
    if (window.enhanceMarkdown) { try { window.enhanceMarkdown(box); } catch (_) {} }
    box.scrollTop = box.scrollHeight;
  }
  function addLiveMessage(msg) {
    if (!msg || !msg.id) return;
    if (live.messages.some((m) => m.id === msg.id)) return;
    live.messages.push(msg);
    if (msg.role === 'activity' && msg.tool && msg.tool.name) { live.toolName = String(msg.tool.name); updateState(); }
    if (msg.role === 'assistant' || msg.role === 'user' || msg.role === 'info' || msg.role === 'error') { if (msg.role !== 'info' && live.toolName && msg.role === 'assistant') { live.toolName = ''; updateState(); } }
    renderTranscript();
  }
  async function loadMessages() {
    try {
      const res = await inv('conversation:get', live.convId);
      if (res && res.ok && res.conversation) { live.messages = Array.isArray(res.conversation.messages) ? res.conversation.messages.slice() : []; renderTranscript(); }
    } catch (_) { /* ignore */ }
  }

  /* ----------------------------- mellékletek ------------------------------ */
  function renderAtts() {
    const box = $id('liveAtts'); if (!box) return;
    if (!live.pendingAtts.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = live.pendingAtts.map((a, i) => `<span class="live-att">${ic(a.kind === 'image' ? 'image' : 'file', 13)}<span>${escH(a.name)}</span><button type="button" data-att-rm="${i}" title="Melléklet eltávolítása">${ic('x', 12)}</button></span>`).join('');
    box.querySelectorAll('[data-att-rm]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.attRm); live.pendingAtts.splice(i, 1); renderAtts(); }));
  }
  async function pickAttachments() {
    try {
      const res = await inv('files:pick', live.agentId);
      if (res && res.ok && Array.isArray(res.files) && res.files.length) {
        for (const f of res.files.slice(0, 10)) live.pendingAtts.push({ name: f.name, path: f.path, size: f.size, kind: f.kind });
        renderAtts();
        setHint('Melléklet kész – a következő üzenettel megy el.');
      }
    } catch (err) { setHint('A melléklet kiválasztása nem sikerült.'); }
  }
  function dataUrlToUint8(dataUrl) {
    const i = dataUrl.indexOf(',');
    const bin = atob(dataUrl.slice(i + 1));
    const out = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
    return out;
  }

  /* -------------------------------- kamera -------------------------------- */
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Ezen a gépen a kamera nem érhető el.');
    stopCameraTracks();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: live.camFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (err) {
      const name = (err && err.name) || '';
      throw new Error(name === 'NotAllowedError' || name === 'SecurityError' ? 'A kamera használatát nem engedélyezted. Engedélyezd a Windows beállításaiban (Adatvédelem és biztonság → Kamera), majd próbáld újra.' : name === 'NotFoundError' || name === 'DevicesNotFoundError' ? 'Nem található kamera ezen a gépen.' : `A kamera megnyitása nem sikerült: ${(err && err.message) || name}`);
    }
    live.camStream = stream;
    const v = $id('liveCam');
    if (v) { v.srcObject = stream; v.classList.toggle('mirror', live.camFacing === 'user'); try { await v.play(); } catch (_) {} }
    const card = $id('liveCamCard'); if (card) card.hidden = false;
    live.camOn = true; updateControls(); setHint('A kamera be van kapcsolva: a következő üzeneteddel egy pillanatkép is elmegy az AI-nak.');
  }
  function stopCameraTracks() { if (live.camStream) { try { live.camStream.getTracks().forEach((t) => t.stop()); } catch (_) {} } live.camStream = null; }
  function stopCamera() {
    stopCameraTracks();
    const v = $id('liveCam'); if (v) { try { v.srcObject = null; } catch (_) {} }
    const card = $id('liveCamCard'); if (card) card.hidden = true;
    live.camOn = false; updateControls(); if (live.active) setHint('A kamera kikapcsolva – a hanghívás folytatódik.');
  }
  async function flipCamera() {
    if (!live.camOn) return;
    live.camFacing = live.camFacing === 'user' ? 'environment' : 'user';
    try { await startCamera(); setHint('Kamera váltva: ' + (live.camFacing === 'user' ? 'előlapi' : 'hátlapi') + '.'); } catch (err) { live.camFacing = live.camFacing === 'user' ? 'environment' : 'user'; setHint(err.message || 'A kamera váltása nem sikerült.'); }
  }
  async function cameraSnapshot() {
    const v = $id('liveCam');
    if (!live.camOn || !v || !v.videoWidth) return null;
    try {
      const w = Math.min(1024, v.videoWidth); const h = Math.round(v.videoHeight * (w / v.videoWidth));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d');
      if (live.camFacing === 'user') { cx.translate(w, 0); cx.scale(-1, 1); }
      cx.drawImage(v, 0, 0, w, h);
      const dataUrl = cv.toDataURL('image/jpeg', 0.85);
      const name = `kamera-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.jpg`;
      const res = await inv('files:importBuffer', { agentId: live.agentId, name, data: dataUrlToUint8(dataUrl) });
      if (res && res.ok && res.file) return { name: res.file.name, path: res.file.path, size: res.file.size, kind: res.file.kind || 'image' };
    } catch (_) { /* ignore */ }
    return null;
  }

  /* --------------------------------- hang --------------------------------- */
  function pickAudioMime() { return (window.TreeSpeech && window.TreeSpeech.pickMime) ? window.TreeSpeech.pickMime() : ''; }
  async function startCapture() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nomic');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    live.audioStream = stream;
    const AC = window.AudioContext || window.webkitAudioContext;
    live.ctx = new AC();
    const src = live.ctx.createMediaStreamSource(stream);
    const an = live.ctx.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.35;
    src.connect(an);
    live.analyser = an; live.buf = new Float32Array(an.fftSize);
    live.endpointer = new L.Endpointer({ silenceMs: 900, minSpeechMs: 250 });
  }
  function readRms() {
    const an = live.analyser, buf = live.buf;
    if (!an || !buf) return 0;
    try {
      if (an.getFloatTimeDomainData) an.getFloatTimeDomainData(buf); else { const b = new Uint8Array(buf.length); an.getByteTimeDomainData(b); for (let i = 0; i < b.length; i++) buf[i] = (b[i] - 128) / 128; }
    } catch (_) { return 0; }
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    return Math.sqrt(sum / buf.length);
  }
  function startRecorder() {
    if (!live.audioStream || live.rec) return;
    let rec;
    try { const mime = pickAudioMime(); rec = mime ? new MediaRecorder(live.audioStream, { mimeType: mime }) : new MediaRecorder(live.audioStream); }
    catch (err) { try { rec = new MediaRecorder(live.audioStream); } catch (_) { return; } }
    live.rec = rec; live.chunks = []; live.recStart = Date.now(); live.partialBusy = false;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) live.chunks.push(e.data); };
    rec.onstop = onRecStop;
    try { rec.start(500); } catch (_) { live.rec = null; return; }
    if (live.partialTimer) clearInterval(live.partialTimer);
    live.partialTimer = setInterval(partialTick, PARTIAL_MS);
  }
  function stopRecorder() {
    if (live.partialTimer) { clearInterval(live.partialTimer); live.partialTimer = null; }
    const rec = live.rec;
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch (_) { live.rec = null; } }
  }
  async function transcribeBlob(blob, language2) {
    try {
      if (blob.size < 1000) return '';
      if (blob.size > 24 * 1024 * 1024) return '';
      const dataUrl = await window.TreeSpeech.blobToDataUrl(blob);
      const res = await inv('speech:transcribe', { audio: dataUrl, mime: blob.type || 'audio/webm', language: String(language2 || live.lang || 'hu').slice(0, 2) });
      return (res && res.ok && res.text) ? String(res.text).trim() : '';
    } catch (_) { return ''; }
  }
  async function partialTick() {
    if (!live.rec || live.partialBusy || !live.chunks.length) return;
    if (Date.now() - live.recStart < 1600) return;
    live.partialBusy = true;
    try {
      const blob = new Blob(live.chunks, { type: live.rec.mimeType || 'audio/webm' });
      const text = await transcribeBlob(blob);
      if (text && live.phase === 'hearing') setPartial('… ' + text);
    } finally { live.partialBusy = false; }
  }
  async function onRecStop() {
    if (live.partialTimer) { clearInterval(live.partialTimer); live.partialTimer = null; }
    const rec = live.rec; live.rec = null;
    const chunks = live.chunks; live.chunks = [];
    if (!live.active || live.phase === 'ended') return;
    const blob = new Blob(chunks, { type: (rec && rec.mimeType) || 'audio/webm' });
    setPartial('');
    if (blob.size < 1200) { if (live.phase === 'hearing') setPhase(live.session && live.session.state === 'thinking' ? 'thinking' : 'listening'); return; }
    setStateText('Feldolgozom a beszédet…');
    const text = await transcribeBlob(blob);
    if (!live.active || live.phase === 'ended') return;
    if (text) { handleUserText(text); return; }
    if (live.session && live.session.state === 'thinking') setPhase('thinking'); else setPhase('listening');
  }

  /* ------------------------------ web speech ------------------------------ */
  function startWebSpeech() {
    if (!SR) return false;
    try {
      const r = new SR();
      r.lang = live.lang || 'hu-HU'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
      let finalText = ''; let interim = '';
      r.onresult = (ev) => {
        let fin = ''; interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (res.isFinal) fin += res[0].transcript + ' '; else interim += res[0].transcript;
        }
        if (interim) setPartial('… ' + interim.trim());
        if (fin.trim()) { finalText = fin.trim(); setPartial(''); handleUserText(finalText); }
      };
      r.onerror = (ev) => {
        const err = (ev && ev.error) || '';
        if (err === 'not-allowed' || err === 'service-not-allowed') { setHint('A mikrofon használatát nem engedélyezted – a hívás szöveges módban folytatódik.'); fallbackToText(); }
        else if (err === 'network') { setHint('A rendszer beszédfelismerése nem érhető el (nincs internetes szolgáltatás). A hívás szöveges módban folytatódik – gépelj, és a választ felolvassa.'); fallbackToText(); }
        else if (err === 'no-speech' || err === 'aborted') { /* indul újra */ }
      };
      r.onend = () => { if (live.active && live.srWanted && live.sttMode === 'webspeech') { try { r.start(); } catch (_) {} } };
      live.sr = r; live.srWanted = true;
      r.start();
      return true;
    } catch (_) { return false; }
  }
  function stopWebSpeech() { live.srWanted = false; if (live.sr) { try { live.sr.stop(); } catch (_) {} live.sr = null; } }
  function fallbackToText() {
    stopWebSpeech(); live.sttMode = 'text';
    if (live.phase === 'hearing') setPhase('listening');
  }

  /* ------------------------------ állapotgép ------------------------------ */
  function tick() {
    if (!live.active) return;
    const now = Date.now();
    const rms = live.analyser ? readRms() : 0;
    setLevel(L.levelPercent(rms));
    if (live.phase === 'ended') return;
    // csendfigyelő: ha sokáig nem beszél senki, az AI lerakja a telefont
    const s = live.session.onSilenceTick(now);
    if (s && s.type === 'hangup') { hangup('silence'); return; }
    // barge-in: ha az AI beszél és a felhasználó megszólal, elhallgat és végighallgat
    if (live.phase === 'speaking' && !live.muted && live.audioStream) {
      if (rms > BARGE_RMS) { if (!live.loudSince) live.loudSince = now; } else live.loudSince = 0;
      if (live.loudSince && now - live.loudSince >= BARGE_MS) { bargeIn(); return; }
      return;
    }
    live.loudSince = 0;
    if (live.muted || live.sttMode !== 'whisper' || !live.analyser) return;
    if (live.phase !== 'listening' && live.phase !== 'hearing' && live.phase !== 'thinking') return;
    const ev = live.endpointer.feed(rms, now);
    if (!ev) return;
    if (ev.type === 'speech_start') {
      if (live.phase === 'thinking') { /* közbeszólás: a felhasználó az AI válasza közben beszél */ }
      live.session.onSpeechStart(now);
      if (live.phase !== 'hearing') setPhase('hearing');
      startRecorder();
    } else if (ev.type === 'speech_end') {
      stopRecorder();
    }
  }
  function bargeIn() {
    live.loudSince = 0;
    live.speakSeq++;
    try { window.TreeSpeech.stopSpeaking(); } catch (_) {}
    if (live.endpointer) live.endpointer.reset();
    // a felhasználó már beszél: azonnal indul a felvétel, nem veszítjük el a kezdő szavakat
    live.session.onSpeechStart(Date.now());
    setPhase('hearing');
    startRecorder();
  }

  function updateLangFromText(text) {
    if (!live.langAuto) return;
    const det = L.detectLanguage(text, live.lang || 'hu-HU');
    if (det && det !== live.lang) {
      live.lang = det;
      if (live.sr) { try { live.sr.lang = det; } catch (_) {} }
    }
  }

  async function handleUserText(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean || !live.active || live.phase === 'ended') return;
    const act = live.session.onUserText(clean, Date.now());
    if (act.type !== 'send') return;
    live.farewellPending = !!act.farewell;
    live.aiText = ''; live.toolName = '';
    updateLangFromText(clean);
    setPhase('thinking');
    const atts = live.pendingAtts.slice();
    live.pendingAtts = []; renderAtts();
    if (live.camOn) { const snap = await cameraSnapshot(); if (snap) atts.push(snap); }
    let res;
    try { res = await inv('chat:send', { conversationId: live.convId, text: clean, attachments: atts, via: 'live' }); }
    catch (err) { res = { ok: false, error: (err && err.message) || 'A küldés nem sikerült.' }; }
    if (!res || !res.ok) {
      setHint((res && res.error) || 'Az üzenet küldése nem sikerült.');
      if (live.active && live.phase === 'thinking') { live.session.state = 'listening'; live.session.lastSpeechAt = Date.now(); setPhase('listening'); }
    }
  }
  async function submitTyped(text) {
    const clean = String(text || '').trim();
    if (!live.active) return;
    if (!clean && !live.pendingAtts.length) return;
    if (live.phase === 'ended') return;
    if (live.phase === 'speaking') { live.speakSeq++; try { window.TreeSpeech.stopSpeaking(); } catch (_) {} }
    if (!clean) {
      // csak melléklet: a mellékletet a következő szöveges üzenettel küldjük
      setHint('Írj is valamit a melléklet mellé.');
      return;
    }
    handleUserText(clean, { typed: true });
  }

  /* --------------------------- válasz → felolvasás ------------------------- */
  function lastAssistantReply() {
    for (let i = live.messages.length - 1; i >= 0; i--) {
      const m = live.messages[i];
      if (m.role === 'assistant' && String(m.content || '').trim()) return String(m.content);
      if (m.role === 'user') break;
    }
    return '';
  }
  function finishTurn(status, error) {
    if (live.phase !== 'thinking') return;
    let reply = (live.aiText || '').trim();
    live.aiText = '';
    if (!reply) reply = lastAssistantReply();
    live.toolName = ''; updateState();
    if (status === 'error' && !reply) { setHint(error ? `Hiba: ${error}` : 'Hiba történt a válasz közben.'); }
    if (!reply) { onSpokenDone(); return; }
    const act = live.session.onAssistantReply(reply, Date.now());
    live.session.setHangupAfterSpeak(!!act.hangupAfter);
    renderTranscript();
    const plain = L.plainForSpeech(reply, 2200);
    if (!live.speaker || !plain) { onSpokenDone(); return; }
    setPhase('speaking');
    const seq = ++live.speakSeq;
    const started = window.TreeSpeech.speak(plain, {
      lang: live.lang, rate: 1, voiceName: (live.settings && live.settings.voice) || '',
      onStart: () => { if (seq === live.speakSeq) live.session.lastSpeechAt = Date.now(); },
      onEnd: () => { if (seq === live.speakSeq) onSpokenDone(); },
      onError: () => { if (seq === live.speakSeq) onSpokenDone(); }
    });
    if (!started) onSpokenDone();
  }
  function onSpokenDone() {
    if (!live.active || live.phase === 'ended') return;
    const act = live.session.onSpoken(Date.now());
    if (live.endpointer) live.endpointer.reset();
    if (act && act.type === 'hangup') {
      setHint('Elköszöntünk – a hívás véget ér.');
      setPhase('ended');
      setTimeout(() => { if (live.active) hangup('farewell'); }, 900);
      return;
    }
    setPhase('listening');
  }

  /* ------------------------- chat események figyelése ---------------------- */
  function bindEvents() {
    const on = (ch, fn) => { try { const off = window.treeai.on(ch, fn); if (typeof off === 'function') live.offs.push(off); } catch (_) {} };
    on('message:added', (p) => { if (live.active && p && p.conversationId === live.convId && p.message) addLiveMessage(p.message); });
    on('message:updated', (p) => {
      if (!live.active || !p || p.conversationId !== live.convId || !p.message) return;
      const i = live.messages.findIndex((m) => m.id === p.message.id);
      if (i >= 0) { live.messages[i] = p.message; renderTranscript(); }
    });
    on('chat:delta', (p) => {
      if (!live.active || !p || p.conversationId !== live.convId) return;
      if (live.phase !== 'thinking') return;
      live.aiText = (live.aiText || '') + String(p.delta || '');
      renderTranscript();
    });
    on('chat:end', (p) => {
      if (!live.active || !p || p.conversationId !== live.convId) return;
      finishTurn(p.status, p.error);
    });
    on('chat:planning', (p) => { if (live.active && p && p.conversationId === live.convId) { live.session.state = 'thinking'; setPhase('thinking'); } });
    on('conversation:reload', (p) => { if (live.active && p && p.conversationId === live.convId) loadMessages(); });
  }
  function unbindEvents() { for (const off of live.offs) { try { off(); } catch (_) {} } live.offs = []; }

  /* ------------------------------- indítás -------------------------------- */
  async function start() {
    if (live.active || live.starting) return;
    const owner = curOwner();
    if (!owner || owner.type !== 'agent') { if (typeof toast === 'function') toast('A TreeAI Live csak TreeBit vagy TreeByte beszélgetésben használható.'); return; }
    const st = ST();
    const meta = (typeof convMetaById === 'function') ? (convMetaById(st.convId) || {}) : {};
    const convIsGroup = (st.conversation && st.conversation.id === st.convId && st.conversation.kind === 'group') || meta.kind === 'group';
    if (convIsGroup) { if (typeof toast === 'function') toast('A TreeAI Live csak TreeBit / TreeByte beszélgetésben érhető el.'); return; }
    live.starting = true;
    try {
      if (!st.convId || !st.conversation) { if (typeof ensureConversationForSelection === 'function') await ensureConversationForSelection(); }
      const s2 = ST();
      if (!s2.convId) { if (typeof toast === 'function') toast('Előbb nyiss meg egy beszélgetést.'); return; }
      live.settings = L.normalizeSettings((s2.settings && s2.settings.live) || {});
      live.langAuto = live.settings.lang === 'auto';
      live.lang = live.langAuto ? 'hu-HU' : live.settings.lang;
      live.speaker = live.settings.speakerDefault !== false;
      live.muted = false; live.camOn = false; live.camFacing = 'user';
      live.convId = s2.convId; live.owner = owner; live.agentId = owner.agent.id;
      live.messages = []; live.aiText = ''; live.toolName = ''; live.pendingAtts = []; live.hint = '';
      live.phase = 'listening'; live.stateText = '';
      mount();
      updateHeader(); updateControls(); renderAtts(); renderTranscript();
      const ov = $id('liveOverlay'); if (ov) ov.hidden = false;
      live.active = true;
      live.session = new L.LiveSession({ autoHangupSec: live.settings.autoHangupSec, now: Date.now() });
      bindEvents();
      loadMessages();
      try { inv('live:log', { conversationId: live.convId, text: L.logText('start', 0), meta: { live: true, kind: 'start' } }); } catch (_) {}
      // beszédleírás módja: Whisper (kulcs + modell), különben a rendszer beszédfelismerése, különben szöveges mód
      let stt = { ready: false };
      try { stt = await window.TreeSpeech.status(); } catch (_) {}
      if (stt && stt.ready) {
        live.sttMode = 'whisper';
        try { await startCapture(); }
        catch (err) {
          const name = (err && err.name) || '';
          live.sttMode = 'text';
          setHint(name === 'NotAllowedError' || name === 'SecurityError'
            ? 'A mikrofon használatát nem engedélyezted. Engedélyezd a Windows beállításaiban (Adatvédelem és biztonság → Mikrofon) – addig szöveges módban folytatódik a hívás.'
            : name === 'NotFoundError' || name === 'DevicesNotFoundError'
              ? 'Nem található mikrofon ezen a gépen – a hívás szöveges módban folytatódik.'
              : 'A mikrofon nem nyitható meg – a hívás szöveges módban folytatódik.');
        }
      } else if (SR) {
        live.sttMode = 'webspeech';
        setHint('A beépített beszédleírás ebben a buildben nincs beállítva, ezért a rendszer beszédfelismerése hallgat. Saját kulcs a Beállítások → Adatok → Beszédleírás és felolvasás részen adható meg. Ha nem működik, gépelve is folytathatod.');
        if (!startWebSpeech()) { live.sttMode = 'text'; setHint('A rendszer beszédfelismerése nem érhető el – a hívás szöveges módban működik: gépelj, és a választ felolvassa.'); }
      } else {
        live.sttMode = 'text';
        setHint('A beszédleíráshoz nincs elérhető kulcs (Beállítások → Adatok → Beszédleírás és felolvasás). A hívás most szöveges módban működik: gépelj, és a választ felolvassa.');
      }
      if (live.settings.cameraDefault) { try { await startCamera(); } catch (err) { setHint(err.message || 'A kamera nem indítható.'); } }
      if (live.phase === 'listening' && !live.hint) setHint(live.sttMode === 'whisper' ? 'Beszélj nyugodtan – végighallgatlak, és akkor válaszolok, amikor befejezted.' : '');
      if (live.tickTimer) clearInterval(live.tickTimer);
      live.tickTimer = setInterval(tick, 60);
      if (live.clockTimer) clearInterval(live.clockTimer);
      live.clockTimer = setInterval(() => { const t = $id('liveTimer'); if (t && live.session) t.textContent = L.formatDuration(live.session.durationSec(Date.now())); }, 500);
      updateState();
      const inp = $id('liveTextInput'); if (inp && live.sttMode !== 'whisper') setTimeout(() => { try { inp.focus(); } catch (_) {} }, 60);
    } finally { live.starting = false; }
  }

  /* ------------------------------ befejezés ------------------------------- */
  async function hangup(reason) {
    if (!live.active) return;
    const why = reason || 'user';
    live.active = false;
    live.speakSeq++;
    try { window.TreeSpeech.stopSpeaking(); } catch (_) {}
    stopWebSpeech();
    if (live.partialTimer) { clearInterval(live.partialTimer); live.partialTimer = null; }
    if (live.rec) { try { live.rec.onstop = null; if (live.rec.state !== 'inactive') live.rec.stop(); } catch (_) {} live.rec = null; }
    if (live.tickTimer) { clearInterval(live.tickTimer); live.tickTimer = null; }
    if (live.clockTimer) { clearInterval(live.clockTimer); live.clockTimer = null; }
    stopCamera();
    if (live.audioStream) { try { live.audioStream.getTracks().forEach((t) => t.stop()); } catch (_) {} live.audioStream = null; }
    if (live.ctx) { try { live.ctx.close(); } catch (_) {} live.ctx = null; }
    live.analyser = null; live.buf = null; live.endpointer = null;
    const sec = live.session ? live.session.durationSec(Date.now()) : 0;
    if (live.session) live.session.onHangUp(why, Date.now());
    live.phase = 'ended'; live.stateText = ''; updateState(); setLevel(0);
    unbindEvents();
    const convId = live.convId;
    const ov = $id('liveOverlay'); if (ov) ov.hidden = true;
    try { await inv('live:log', { conversationId: convId, text: L.logText('end', sec, why), meta: { live: true, kind: 'end', reason: why, durationSec: sec } }); } catch (_) {}
    live.session = null; live.convId = null; live.owner = null;
    if (typeof toast === 'function' && why !== 'user') toast(why === 'farewell' ? 'A TreeAI Live hívás elköszönéssel véget ért.' : why === 'silence' ? 'A TreeAI Live hívás hosszú csend miatt véget ért.' : 'A TreeAI Live hívás véget ért.');
  }

  window.TreeLive = {
    start,
    hangup,
    close: () => hangup('user'),
    isOpen: () => !!live.active,
    get phase() { return live.phase; },
    get state() { return live.session ? live.session.state : 'idle'; },
    _live: live
  };
})();
