'use strict';
/* TreeAI kalitka – a „Close TreeAI Pet” animáció rajza.
   A főfolyamat küldi a fázisokat (cage:phase): door-open, bird-in, door-close,
   wave. A CSS ezekre nyitja az ajtót, repíti be a madarat a fadarabra, csukja
   az ajtót, majd integettet. */
(function () {
  const body = document.body;
  const api = window.treeai;
  const setPhase = (p) => { if (p) body.dataset.phase = String(p); };
  if (api && api.on) api.on('cage:phase', (m) => { if (m && m.phase) setPhase(m.phase); });
  window.__cage = { phase: () => body.dataset.phase };
})();
