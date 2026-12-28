'use strict';

/* TreeAI Bot – az asztali kisállat ablaka: élő mozgás és reakciók.
   A főfolyamat (main.js + petbrain.js) dönti el, hol áll/repül a madár és milyen
   pózban van (pet:anim esemény: pose, gaze, vx, vy, effect). Ez a fájl a rajzot
   és a helyi reakciókat animálja:
     - a szemek követik az egeret (a főfolyamat küldi a tekintet irányát),
     - ha az egér rajta marad: elpirul,
     - ha gyorsan ide-oda húzzák: sír,
     - húzás közben: szárnycsapás, lógó lábak, dőlés,
     - 3 kattintás: Quick Chat megnyitása (1 kattintás: „Csipp!”),
     - fájl ráhúzása: a fájlok a Quick Chat mellékletei lesznek,
     - pózok: áll, repül, zuhan, fejbe verés (csillagok), ijedt, meglepett,
       körülnéz, boldog/pirul, sír, unatkozik. */
(function () {
  const api = window.treeai;
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const el = {
    root: $('root'), eyeL: $('eyeL'), eyeR: $('eyeR'), pupilL: $('pupilL'), pupilR: $('pupilR'),
    closed: $('eyesClosed'), happy: $('eyesHappy'), bubble: $('bubble'), bubbleText: $('bubbleText')
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const nowMs = () => performance.now();

  /* --------------------------- a főfolyamat állapota ----------------------- */
  const remote = { pose: 'stand', gaze: { x: 0, y: 0 }, vx: 0, vy: 0, at: 0, over: null };
  if (api && api.on) {
    api.on('pet:anim', (m) => {
      if (!m || typeof m !== 'object') return;
      if (m.pose) remote.pose = m.pose;
      if (m.gaze) remote.gaze = { x: clamp(Number(m.gaze.x) || 0, -1, 1), y: clamp(Number(m.gaze.y) || 0, -1, 1) };
      if (Number.isFinite(m.vx)) remote.vx = m.vx;
      if (Number.isFinite(m.vy)) remote.vy = m.vy;
      if (typeof m.over === 'boolean') remote.over = m.over;
      remote.at = nowMs();
      if (m.effect === 'land') impact = Math.max(impact, 0.9);
      if (m.effect === 'bump') impact = Math.max(impact, 1.2);
      if (m.effect === 'scared') impact = Math.max(impact, 0.35);
      if (m.effect === 'say' && m.text) say(String(m.text), Number(m.ms) || 1200);
    });
  }

  /* ------------------------------ helyi állapot ---------------------------- */
  let pose = 'stand';
  let poseAt = 0;
  let frames = 0;
  let gazeCur = { x: 0, y: 0 };
  let tilt = 0; let tiltCur = 0;
  let impact = 0;
  let hoverSince = 0;
  let pettedUntil = 0;
  let cryUntil = 0;
  let blinkUntil = 0; let nextBlink = nowMs() + 2400;
  let bubbleUntil = 0;
  let dartUntil = 0; let dartDir = 1;
  let frames_last = nowMs();

  function say(text, ms) {
    if (!el.bubble || !el.bubbleText) return;
    el.bubbleText.textContent = String(text).slice(0, 12);
    // hosszabb szöveg (pl. „Csipp-csipp!”, „Quick Chat!”) a buborékba zsugorítva, hogy ne lógjon ki
    if (el.bubbleText.textContent.length > 6) {
      el.bubbleText.setAttribute('textLength', '30');
      el.bubbleText.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    } else {
      el.bubbleText.removeAttribute('textLength');
      el.bubbleText.removeAttribute('lengthAdjust');
    }
    el.bubble.classList.add('show');
    bubbleUntil = nowMs() + (ms || 1200);
  }

  /* ------------------------------- animáció -------------------------------- */
  function frame() {
    frames += 1;
    const t = nowMs();
    const dt = Math.min(0.05, Math.max(0.001, (t - frames_last) / 1000));
    frames_last = t;

    const dragging = !!(down && down.dragging);
    const crying = t < cryUntil;
    let eff = remote.pose || 'stand';
    if (dragging) eff = crying ? 'cry' : 'drag';
    else if (crying) eff = 'cry';
    else if (t < pettedUntil && (eff === 'stand' || eff === 'look' || eff === 'bored')) eff = 'happy';
    if (eff !== pose) { pose = eff; poseAt = t; body.dataset.pose = pose; }

    // A főfolyamat a valódi kurzorból mondja meg, hogy az egér a madáron van-e (ez a mérvadó);
    // ha nincs friss üzenet, a helyi egéresemények (mouseenter/mousemove) adják a hover állapotot.
    if (remote.over !== null && (t - remote.at) < 1200) {
      if (remote.over) { if (!hoverSince) hoverSince = t; } else hoverSince = 0;
    }
    const hovering = hoverSince > 0 && (t - hoverSince) > 1200 && (pose === 'stand' || pose === 'look' || pose === 'bored');
    body.classList.toggle('blush', hovering);
    if (hovering && pose === 'stand') { pose = 'blush'; body.dataset.pose = 'blush'; poseAt = t; }
    if (pose === 'blush' && !hovering && remote.pose === 'stand' && !(t < pettedUntil)) { pose = 'stand'; body.dataset.pose = 'stand'; poseAt = t; }

    /* ----- szemek ----- */
    let eyeOpen = 1; let eyeWide = 1; let closedMode = null; let pupilScale = 1; let eyeDrop = 0;
    const sincePose = t - poseAt;
    switch (pose) {
      case 'fly': eyeOpen = 0.92; break;
      case 'drag': eyeOpen = 1.06; eyeWide = 1.04; pupilScale = 0.92; break;
      case 'fall': eyeOpen = 1.12; eyeWide = 1.1; pupilScale = 0.78; break;
      case 'bump':
        if (sincePose < 520) closedMode = 'sad';
        else { pupilScale = 0.72; }
        break;
      case 'scared': eyeOpen = 1.12; eyeWide = 1.12; pupilScale = 0.58; break;
      case 'surprised': eyeOpen = 1.14; eyeWide = 1.1; pupilScale = 0.62; break;
      case 'look': eyeOpen = 1; break;
      case 'happy': closedMode = 'happy'; break;
      case 'blush': closedMode = 'happy'; break;
      case 'cry': closedMode = 'sad'; break;
      case 'bored': eyeOpen = 0.5; eyeDrop = 4.2; break;
      default: break;
    }
    if (!closedMode) {
      if (t >= nextBlink) { blinkUntil = t + 110; nextBlink = t + 2200 + Math.random() * 3800; }
      if (t < blinkUntil) eyeOpen *= 0.1;
    }
    const eyeT = closedMode ? 'scale(1,1)' : `translateY(${eyeDrop.toFixed(2)}px) scale(${eyeWide.toFixed(3)}, ${(eyeOpen * eyeWide).toFixed(3)})`;
    if (el.eyeL) el.eyeL.style.transform = eyeT;
    if (el.eyeR) el.eyeR.style.transform = eyeT;
    if (el.closed) el.closed.style.opacity = closedMode === 'sad' ? '1' : '0';
    if (el.happy) el.happy.style.opacity = closedMode === 'happy' ? '1' : '0';
    const hideWhite = closedMode ? '0' : '1';
    if (el.eyeL) el.eyeL.style.opacity = hideWhite;
    if (el.eyeR) el.eyeR.style.opacity = hideWhite;

    /* ----- tekintet ----- */
    let gx = remote.gaze.x; let gy = remote.gaze.y;
    if (closedMode) { gx = 0; gy = 0; }
    if (pose === 'look') {
      if (t >= dartUntil) { dartDir = -dartDir; dartUntil = t + 420 + Math.random() * 380; }
      gx = dartDir * 0.85; gy = -0.1 + Math.sin(t / 600) * 0.15;
    } else if (pose === 'bored') {
      gx = Math.sin(t / 2600) * 0.55; gy = 0.35;
    } else if (pose === 'bump' && sincePose >= 520) {
      gx = Math.sin(t / 90) * 0.7; gy = Math.cos(t / 110) * 0.6;
    }
    gazeCur.x += (gx - gazeCur.x) * Math.min(1, dt * 9);
    gazeCur.y += (gy - gazeCur.y) * Math.min(1, dt * 9);
    const pt = `translate(${(gazeCur.x * 4.2).toFixed(2)}px, ${(gazeCur.y * 3.2).toFixed(2)}px) scale(${pupilScale.toFixed(3)})`;
    if (el.pupilL) el.pupilL.style.transform = pt;
    if (el.pupilR) el.pupilR.style.transform = pt;

    /* ----- test: dőlés, összenyomódás, ugrás ----- */
    let tiltTarget = 0;
    if (pose === 'fly') tiltTarget = clamp(remote.vx / 26, -18, 18);
    else if (pose === 'drag') tiltTarget = clamp(dragVx / 30, -22, 22);
    else if (pose === 'fall') tiltTarget = Math.sin(t / 70) * 5;
    else if (pose === 'look') tiltTarget = Math.sin(t / 700) * 3;
    else if (pose === 'bump') tiltTarget = Math.sin(t / 55) * 4;
    tiltCur += (tiltTarget - tiltCur) * Math.min(1, dt * 9);
    tilt = tiltCur;
    impact *= Math.exp(-dt * 7.5);
    if (impact < 0.01) impact = 0;
    const sx = 1 + 0.16 * impact;
    const sy = 1 - 0.17 * impact;
    let ty = impact * 4.5;
    if (pose === 'happy' || pose === 'blush') ty -= Math.abs(Math.sin(t / 170)) * 4.2;
    if (pose === 'bump') ty += 1.5;
    if (el.root) el.root.style.transform = `translate(0px, ${ty.toFixed(2)}px) rotate(${tiltCur.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;

    /* ----- buborék ----- */
    if (el.bubble) {
      if (pose === 'bored' && t > bubbleUntil) { el.bubbleText.textContent = '…'; el.bubble.classList.add('show'); }
      else if (t > bubbleUntil) el.bubble.classList.remove('show');
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ------------------------------- húzás ---------------------------------- */
  let down = null;
  let dragVx = 0;
  let clicks = [];
  const flips = [];

  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    down = { id: e.pointerId, sx: e.screenX, sy: e.screenY, dx: e.clientX, dy: e.clientY, dragging: false, lx: e.screenX, ly: e.screenY, lt: nowMs() };
    try { body.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    // a húzás csak akkor indul, amikor az egér tényleg elmozdul (a kattintás nem húzás)
  });

  window.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    const dist = Math.hypot(e.screenX - down.sx, e.screenY - down.sy);
    if (!down.dragging && dist > 4) {
      down.dragging = true; body.classList.add('dragging');
      try { api.invoke('pet:dragStart', { dx: down.dx, dy: down.dy }); } catch (_) { /* ignore */ }
    }
    if (down.dragging) {
      const t = nowMs();
      const dt = Math.max(4, t - down.lt);
      const vx = ((e.screenX - down.lx) / dt) * 1000;
      const vy = ((e.screenY - down.ly) / dt) * 1000;
      down.lx = e.screenX; down.ly = e.screenY; down.lt = t;
      dragVx += (vx - dragVx) * 0.35;
      const speed = Math.hypot(vx, vy);
      // gyors ide-oda rázás: 1,4 mp-en belül 3 irányváltás -> sírás
      if (speed > 650) {
        const dir = Math.abs(vx) > Math.abs(vy) ? Math.sign(vx) : Math.sign(vy);
        if (dir && flips.length && dir !== flips[flips.length - 1].dir) flips.push({ dir, t });
        else if (dir && !flips.length) flips.push({ dir, t });
        while (flips.length && t - flips[0].t > 1400) flips.shift();
        if (flips.length >= 3) { cryUntil = t + 2600; flips.length = 0; }
      }
      try { api.invoke('pet:dragMove', { screenX: e.screenX, screenY: e.screenY }); } catch (_) { /* ignore */ }
    }
  });

  function endDrag(e) {
    if (!down || (e && e.pointerId !== down.id)) return;
    const wasDrag = down.dragging;
    down = null;
    body.classList.remove('dragging');
    dragVx = 0;
    try { if (body.hasPointerCapture && e && body.hasPointerCapture(e.pointerId)) body.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (wasDrag) {
      try { api.invoke('pet:dragEnd'); } catch (_) { /* ignore */ }
      return;
    }
    if (e && e.type === 'pointerup') {
      const t = nowMs();
      clicks = clicks.filter((c) => t - c < 750);
      clicks.push(t);
      if (clicks.length >= 3) {
        clicks = [];
        pettedUntil = t + 800;
        say('Quick Chat!', 900);
        try { api.invoke('pet:toggle'); } catch (_) { /* ignore */ }
      } else {
        pettedUntil = t + 700;
        impact = Math.max(impact, 0.5);
        say(clicks.length === 2 ? 'Csipp-csipp!' : 'Csipp!', 850);
      }
    }
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  /* --------------------------------- hover -------------------------------- */
  window.addEventListener('mouseenter', () => { body.classList.add('hover'); hoverSince = nowMs(); });
  window.addEventListener('mouseleave', () => { body.classList.remove('hover'); hoverSince = 0; });
  window.addEventListener('mousemove', (e) => {
    // ha a főfolyamat nem küld tekintetet, a helyi egérből következtetünk
    if (nowMs() - remote.at > 1200) {
      const r = body.getBoundingClientRect();
      remote.gaze = { x: clamp((e.clientX - r.width / 2) / (r.width / 2), -1, 1), y: clamp((e.clientY - r.height * 0.48) / (r.height / 2), -1, 1) };
    }
  });

  /* ------------------------------ jobb klikk ------------------------------- */
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    try { api.invoke('pet:menu'); } catch (_) { /* ignore */ }
  });

  /* ------------------------------ fájl ráhúzás ----------------------------- */
  let dragDepth = 0;
  const hasFiles = (e) => {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.types && Array.from(dt.types).includes('Files')) return true;
    return !!(dt.files && dt.files.length);
  };
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    body.classList.add('drop');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'copy'; } catch (_) { /* ignore */ }
    body.classList.add('drop');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) body.classList.remove('drop');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    body.classList.remove('drop');
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (!files.length) return;
    const paths = files.map((f) => { try { return api.getPathForFile(f); } catch (_) { return ''; } }).filter(Boolean);
    if (!paths.length) return;
    try { api.invoke('pet:drop', { paths }); } catch (_) { /* ignore */ }
  });

  /* A weboldalakra húzott fájlok ne nyissanak új ablakot a kisállaton. */
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  /* ------------------------- állapot lekérdezése (tesztekhez) -------------- */
  window.__pet = {
    state: () => ({ pose, remotePose: remote.pose, frames, gaze: { ...gazeCur }, crying: nowMs() < cryUntil, blush: body.classList.contains('blush'), petted: nowMs() < pettedUntil, bubble: bubbleUntil > nowMs() ? (el.bubbleText ? el.bubbleText.textContent : '') : '' }),
    say
  };
})();
