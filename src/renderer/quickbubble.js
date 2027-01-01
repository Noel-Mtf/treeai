'use strict';
/* TreeAI 0.4.9 – a Quick Chat összecsukva egy kis kör alakú AI logó marad a képernyőn.
 * Kattintásra (felengedéskor, ha nem húztad el) újra megnyílik a Quick Chat; húzva mozgatható,
 * és a helyét a főfolyamat megjegyzi. Az átlátszóságot és a méretet a Beállításokból kapja. */
(function () {
  const btn = document.getElementById('bubble');
  const api = window.treeai;
  let pressed = false;
  let opacity = 0.92;
  function applyOpacity() { btn.style.opacity = String(opacity); }
  if (api && typeof api.on === 'function') {
    api.on('quickbubble:state', (data) => {
      if (!data) return;
      if (Number.isFinite(Number(data.opacity))) opacity = Math.min(1, Math.max(0.25, Number(data.opacity)));
      applyOpacity();
    });
  }
  function down(e) {
    if (e && e.button !== undefined && e.button !== 0) return;
    pressed = true;
    try { api.invoke('quickbubble:down'); } catch (_) { /* ignore */ }
  }
  function up() {
    if (!pressed) return;
    pressed = false;
    try { api.invoke('quickbubble:up'); } catch (_) { /* ignore */ }
  }
  btn.addEventListener('mousedown', down);
  window.addEventListener('mouseup', up);
  window.addEventListener('blur', () => { if (pressed) up(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); try { api.invoke('quick:expand'); } catch (_) { /* ignore */ } }
  });
  applyOpacity();
})();
