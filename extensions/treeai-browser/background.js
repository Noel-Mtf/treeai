'use strict';
/*
 * TreeAI böngésző-kiterjesztés (Manifest V3) – háttérszkript.
 *
 * A megnyitott oldalt vagy a kijelölt szöveget a TreeAI helyi fogadó végpontjára küldi
 * (http://127.0.0.1:<port>/send, X-TreeAI-Token fejléccel). A port és a token a
 * kiterjesztés beállításaiban (chrome.storage.local) van; a tokent a TreeAI
 * Beállítások › Bővítmény nézetéből kell kimásolni. Ha a TreeAI épp nem fut, a
 * kiterjesztés egyértelmű hibaüzenetet ad és piros „!” jelzést tesz az ikonra.
 */

const DEFAULTS = { port: 47820, token: '' };
const MAX_TEXT = 20000;

async function getSettings() {
  let s = {};
  try { s = await chrome.storage.local.get(['port', 'token']); } catch (_) { s = {}; }
  const port = Number(s.port) > 0 ? Number(s.port) : DEFAULTS.port;
  return { port, token: String(s.token || '') };
}

async function saveSettings(patch) {
  const cur = await getSettings();
  const next = {
    port: patch && patch.port !== undefined && Number(patch.port) > 0 ? Math.round(Number(patch.port)) : cur.port,
    token: patch && patch.token !== undefined ? String(patch.token || '').trim() : cur.token
  };
  await chrome.storage.local.set(next);
  return next;
}

function badge(text, color, tabId) {
  try {
    chrome.action.setBadgeBackgroundColor({ color, tabId });
    chrome.action.setBadgeText({ text, tabId });
    if (text) setTimeout(() => { try { chrome.action.setBadgeText({ text: '', tabId }); } catch (_) { /* ignore */ } }, 4000);
  } catch (_) { /* ignore */ }
}

/** Ellenőrzi, hogy fut-e a TreeAI fogadó végpontja. */
async function pingApp(port) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2500);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/ping`, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return { ok: false, error: 'A TreeAI fogadó végpontja nem válaszol.' };
    const data = await res.json();
    return { ok: true, version: data && data.version ? String(data.version) : '' };
  } catch (_) {
    return { ok: false, error: `A TreeAI nem fut, vagy nem érhető el a(z) ${port} porton. Indítsd el a TreeAI-t, és próbáld újra.` };
  } finally { clearTimeout(t); }
}

/** Tartalom kinyerése a megnyitott lapból a kért módban. */
async function capture(tab, mode) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: false },
    func: (m, maxLen) => {
      const clip = (s, n) => String(s || '').replace(/\u0000/g, '').trim().slice(0, n);
      const sel = window.getSelection ? String(window.getSelection().toString() || '') : '';
      if (m === 'selection') return { ok: sel.trim().length > 0, selection: clip(sel, maxLen), title: clip(document.title, 300), url: location.href };
      const text = document.body ? String(document.body.innerText || '') : '';
      return { ok: true, text: clip(text, maxLen), title: clip(document.title, 300), url: location.href };
    },
    args: [mode, MAX_TEXT]
  });
  return (res && res.result) || { ok: false };
}

async function doSend(mode, tab) {
  const s = await getSettings();
  if (!s.token) return { ok: false, error: 'Hiányzik a TreeAI token. Másold ki a TreeAI Beállítások › Bővítmény nézetéből, és illeszd be ide.' };
  const app = await pingApp(s.port);
  if (!app.ok) { if (tab && tab.id) badge('!', '#d64545', tab.id); return { ok: false, error: app.error }; }
  if (!tab || tab.id === undefined) return { ok: false, error: 'Nincs aktív lap.' };
  if (/^(chrome|edge|about|devtools|chrome-extension|extension):/i.test(String(tab.url || ''))) {
    return { ok: false, error: 'Ezen az oldalon (böngésző belső lapja) a kiterjesztés nem tud tartalmat olvasni.' };
  }
  let cap;
  try { cap = await capture(tab, mode); } catch (err) {
    return { ok: false, error: 'A lap tartalma nem olvasható: ' + (err && err.message ? err.message : 'a böngésző megtagadta.') };
  }
  if (mode === 'selection' && !cap.ok) return { ok: false, error: 'Nincs kijelölt szöveg az oldalon. Jelölj ki valamit, vagy használd az „Oldal küldése” gombot.' };
  const body = mode === 'selection'
    ? { mode: 'selection', title: cap.title, url: cap.url, selection: cap.selection }
    : { mode: 'page', title: cap.title, url: cap.url, text: cap.text };
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/send`, {
      method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-TreeAI-Token': s.token },
      body: JSON.stringify(body)
    });
    let data = {};
    try { data = await res.json(); } catch (_) { data = {}; }
    if (!res.ok || !data.ok) {
      const err = (data && data.error) || `A TreeAI elutasította a küldést (HTTP ${res.status}).`;
      if (tab.id) badge('!', '#d64545', tab.id);
      return { ok: false, error: err };
    }
    if (tab.id) badge('OK', '#2f8f5b', tab.id);
    return { ok: true, mode, title: cap.title || '' };
  } catch (_) {
    if (tab.id) badge('!', '#d64545', tab.id);
    return { ok: false, error: 'A küldés nem sikerült: a TreeAI nem válaszol. Fut még az app?' };
  }
}

/* ------------------------------- menük ---------------------------------- */

function setupMenus() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({ id: 'treeai-page', title: 'Az oldal küldése a TreeAI-nak', contexts: ['page'] });
      chrome.contextMenus.create({ id: 'treeai-selection', title: 'A kijelölt szöveg küldése a TreeAI-nak', contexts: ['selection'] });
      chrome.contextMenus.create({ id: 'treeai-link', title: 'A hivatkozás küldése a TreeAI-nak', contexts: ['link'] });
    });
  } catch (_) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(() => { setupMenus(); });
chrome.runtime.onStartup.addListener(() => { setupMenus(); });

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'treeai-page') { await doSend('page', tab); return; }
  if (info.menuItemId === 'treeai-selection') { await doSend('selection', tab); return; }
  if (info.menuItemId === 'treeai-link') {
    const s = await getSettings();
    const app = await pingApp(s.port);
    if (!app.ok) { if (tab && tab.id) badge('!', '#d64545', tab.id); return; }
    if (!s.token) { if (tab && tab.id) badge('!', '#d64545', tab.id); return; }
    try {
      const res = await fetch(`http://127.0.0.1:${s.port}/send`, {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-TreeAI-Token': s.token },
        body: JSON.stringify({ mode: 'link', title: info.selectionText || info.linkUrl || '', url: info.linkUrl || '', text: '' })
      });
      const data = await res.json().catch(() => ({}));
      if (tab && tab.id) badge(res.ok && data.ok ? 'OK' : '!', res.ok && data.ok ? '#2f8f5b' : '#d64545', tab.id);
    } catch (_) { if (tab && tab.id) badge('!', '#d64545', tab.id); }
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (command === 'send-page') await doSend('page', tab);
  if (command === 'send-selection') await doSend('selection', tab);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (!msg || !msg.type) return sendResponse({ ok: false, error: 'Ismeretlen kérés.' });
      if (msg.type === 'treeai:getSettings') {
        const s = await getSettings();
        const app = await pingApp(s.port);
        return sendResponse({ ok: true, settings: s, app });
      }
      if (msg.type === 'treeai:saveSettings') {
        const s = await saveSettings(msg.settings || {});
        const app = await pingApp(s.port);
        return sendResponse({ ok: true, settings: s, app });
      }
      if (msg.type === 'treeai:ping') {
        const s = await getSettings();
        return sendResponse({ ok: true, app: await pingApp(s.port), settings: s });
      }
      if (msg.type === 'treeai:send') {
        const mode = msg.mode === 'selection' ? 'selection' : 'page';
        let tab = msg.tabId !== undefined ? await chrome.tabs.get(msg.tabId).catch(() => null) : null;
        if (!tab) { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); tab = tabs && tabs[0]; }
        return sendResponse(await doSend(mode, tab));
      }
      return sendResponse({ ok: false, error: 'Ismeretlen kérés.' });
    } catch (err) {
      return sendResponse({ ok: false, error: (err && err.message) || 'Váratlan hiba.' });
    }
  })();
  return true;
});
