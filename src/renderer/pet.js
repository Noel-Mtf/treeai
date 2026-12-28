'use strict';

/* TreeAI Bot – az asztali kisállat ablakának viselkedése.
   - húzás: pointer capture + screenX/screenY alapján mozgatja az ablakot (főfolyamat),
   - kattintás (mozdulatlan lenyomás): Quick Chat ki-/bekapcsolása,
   - jobb klikk: menü (Quick Chat, új beszélgetés, beállítások, elrejtés),
   - fájl ráhúzása: a fájlok a Quick Chat mellékletei lesznek. */
(function () {
  const api = window.treeai;
  const pupils = document.getElementById('pupils');
  const body = document.body;

  /* ------------------------------- pupillák ------------------------------- */
  let lookTimer = null;
  function look(x, y) {
    if (!pupils) return;
    const tx = Math.max(-4.2, Math.min(4.2, x));
    const ty = Math.max(-3.2, Math.min(3.2, y));
    pupils.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
  }
  function idleLook() {
    const r = () => (Math.random() * 2 - 1);
    look(r() * 4.5, r() * 2.4);
  }
  function scheduleIdle() {
    clearInterval(lookTimer);
    lookTimer = setInterval(idleLook, 2600);
  }
  window.addEventListener('mousemove', (e) => {
    const r = body.getBoundingClientRect();
    const cx = r.width / 2;
    const cy = r.height * 0.48;
    look(((e.clientX - cx) / Math.max(1, r.width / 2)) * 4.5, ((e.clientY - cy) / Math.max(1, r.height / 2)) * 3);
  });
  window.addEventListener('mouseleave', () => { look(0, 0); scheduleIdle(); });
  scheduleIdle();

  /* --------------------------------- hover -------------------------------- */
  window.addEventListener('mouseenter', () => body.classList.add('hover'));
  window.addEventListener('mouseleave', () => body.classList.remove('hover'));

  /* ------------------------------- húzás ---------------------------------- */
  let down = null;

  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    down = { id: e.pointerId, sx: e.screenX, sy: e.screenY, dx: e.clientX, dy: e.clientY, dragging: false };
    try { body.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    try { api.invoke('pet:dragStart', { dx: e.clientX, dy: e.clientY }); } catch (_) { /* ignore */ }
  });

  window.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    const dist = Math.hypot(e.screenX - down.sx, e.screenY - down.sy);
    if (!down.dragging && dist > 4) { down.dragging = true; body.classList.add('dragging'); }
    if (down.dragging) {
      try { api.invoke('pet:dragMove', { screenX: e.screenX, screenY: e.screenY }); } catch (_) { /* ignore */ }
    }
  });

  function endDrag(e) {
    if (!down || (e && e.pointerId !== down.id)) return;
    const wasDrag = down.dragging;
    down = null;
    body.classList.remove('dragging');
    try { if (body.hasPointerCapture && e && body.hasPointerCapture(e.pointerId)) body.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (wasDrag) {
      try { api.invoke('pet:dragEnd'); } catch (_) { /* ignore */ }
    } else if (e && e.type === 'pointerup') {
      try { api.invoke('pet:toggle'); } catch (_) { /* ignore */ }
    }
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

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
})();
