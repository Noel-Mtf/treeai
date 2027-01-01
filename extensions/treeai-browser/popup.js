'use strict';
/* TreeAI böngésző-kiterjesztés – felugró ablak. A háttérszkripttel üzenetben kommunikál. */

const $ = (id) => document.getElementById(id);
const el = {
  status: $('status'), statusText: $('statusText'),
  sendPage: $('sendPage'), sendSelection: $('sendSelection'),
  msg: $('msg'), port: $('port'), token: $('token'), showToken: $('showToken'),
  save: $('save'), settingsBox: $('settingsBox')
};

function sendMessage(msg) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (res) => resolve(res || { ok: false, error: 'Nincs válasz.' })); }
    catch (err) { resolve({ ok: false, error: (err && err.message) || 'Hiba.' }); }
  });
}

function setMsg(text, kind) {
  el.msg.textContent = text || '';
  el.msg.className = 'msg' + (kind ? ' ' + kind : '');
}

function renderApp(app) {
  if (!app) return;
  if (app.ok) {
    el.status.className = 'status ok';
    el.statusText.textContent = 'A TreeAI fut' + (app.version ? ` (${app.version})` : '') + ' – kattints a küldésre.';
  } else {
    el.status.className = 'status err';
    el.statusText.textContent = app.error || 'A TreeAI nem fut.';
  }
}

async function refresh() {
  const res = await sendMessage({ type: 'treeai:getSettings' });
  if (!res.ok) { setMsg(res.error || 'Hiba a beállítások olvasásakor.', 'err'); return; }
  el.port.value = res.settings.port;
  el.token.value = res.settings.token || '';
  renderApp(res.app);
  if (!res.settings.token) {
    el.settingsBox.open = true;
    setMsg('Először add meg a tokent a TreeAI-ból (Beállítások › Bővítmény).', 'info');
  }
}

async function send(mode) {
  el.sendPage.disabled = true; el.sendSelection.disabled = true;
  setMsg('Küldés…', 'info');
  const res = await sendMessage({ type: 'treeai:send', mode });
  el.sendPage.disabled = false; el.sendSelection.disabled = false;
  if (res.ok) {
    setMsg(mode === 'selection' ? 'A kijelölt szöveg megérkezett a TreeAI-ba.' : 'Az oldal megérkezett a TreeAI-ba.', 'ok');
    renderApp({ ok: true });
  } else {
    setMsg(res.error || 'A küldés nem sikerült.', 'err');
    if (res.error && /nem fut|nem válaszol|nem érhető el/i.test(res.error)) renderApp({ ok: false, error: res.error });
  }
}

el.sendPage.addEventListener('click', () => send('page'));
el.sendSelection.addEventListener('click', () => send('selection'));
el.showToken.addEventListener('change', () => { el.token.type = el.showToken.checked ? 'text' : 'password'; });
el.save.addEventListener('click', async () => {
  const port = Number(el.port.value);
  if (!Number.isFinite(port) || port < 1024 || port > 65535) { setMsg('A port 1024 és 65535 közötti szám legyen.', 'err'); return; }
  const res = await sendMessage({ type: 'treeai:saveSettings', settings: { port, token: el.token.value } });
  if (!res.ok) { setMsg(res.error || 'A mentés nem sikerült.', 'err'); return; }
  renderApp(res.app);
  setMsg(res.settings.token ? 'Beállítások mentve.' : 'Mentve, de a token még üres.', res.settings.token ? 'ok' : 'info');
});

refresh();
