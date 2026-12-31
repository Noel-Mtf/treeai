'use strict';

const path = require('path');
const { BrowserWindow, ipcMain, webContents } = require('electron');
const vault = require('./vault');

let deps = null;
let queue = [];
let current = null;

function initSecretFlow(options) {
  deps = options;
  ipcMain.handle('secret:submit', async (event, payload) => {
    if (!current || !current.window || event.sender.id !== current.window.webContents.id) {
      return { ok: false, error: 'Nincs aktív titokbekérő ablak.' };
    }
    if (!payload || payload.id !== current.config.requestId) return { ok: false, error: 'Érvénytelen kérés.' };
    const fields = {};
    if (payload.fields && typeof payload.fields === 'object') {
      for (const [k, v] of Object.entries(payload.fields)) {
        if (typeof v === 'string' && v.length <= 4000) fields[String(k).slice(0, 60)] = v;
      }
    }
    const config = current.config;
    const action = payload.action === 'fill' && current.canFill ? 'fill' : 'save';
    const win = current.window;
    const resolve = current.resolve;
    const selectors = config.selectors || null;
    current.resolved = true;
    current = null;
    try { if (win && !win.isDestroyed()) win.close(); } catch (_) { /* ignore */ }
    let meta;
    try {
      meta = vault.addSecret({ label: config.label, kind: config.kind, agentId: config.agentId, fields, selectors });
    } catch (err) {
      resolve({ status: 'error', error: `Nem sikerült elmenteni: ${err.message}` });
      processQueue();
      return { ok: false, error: err.message };
    }
    let result = { status: 'saved', id: meta.id, label: meta.label };
    if (action === 'fill' && config.targetWcId) {
      const fill = await fillSecretInPage({ targetWcId: config.targetWcId, fields, selectors, kind: config.kind });
      result = fill.ok
        ? { status: 'filled', id: meta.id, label: meta.label }
        : { status: 'fill-failed', id: meta.id, label: meta.label, error: fill.error };
    }
    resolve(result);
    processQueue();
    return { ok: true, id: meta.id };
  });

  ipcMain.handle('secret:cancel', async (event, payload) => {
    if (!current || !current.window || event.sender.id !== current.window.webContents.id) return { ok: false };
    cancelCurrent();
    return { ok: true };
  });
}

function cancelCurrent() {
  if (!current) return;
  const c = current;
  current = null;
  c.resolved = true;
  try { if (c.window && !c.window.isDestroyed()) c.window.close(); } catch (_) { /* ignore */ }
  c.resolve({ status: 'cancelled' });
  processQueue();
}

function processQueue() {
  if (current || !queue.length) return;
  const item = queue.shift();
  current = { config: item.config, resolve: item.resolve, window: null, resolved: false, canFill: false };
  const cfg = item.config;
  const height = cfg.kind === 'card' ? 670 : cfg.kind === 'address' ? 640 : cfg.kind === 'password' ? 485 : 530;
  const parent = deps.getMainWindow();
  const win = new BrowserWindow({
    width: 500,
    height,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    modal: !!parent,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    backgroundColor: '#f7f5f0',
    title: 'TreeAI – Biztonságos megadás',
    icon: deps.iconPath,
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'secret-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  current.window = win;
  let targetHost = '';
  let targetTitle = '';
  if (cfg.targetWcId) {
    const wc = webContents.fromId(cfg.targetWcId);
    if (wc && !wc.isDestroyed()) {
      try { targetHost = new URL(wc.getURL()).host; } catch (_) { targetHost = ''; }
      try { targetTitle = wc.getTitle(); } catch (_) { targetTitle = ''; }
    }
  }
  const canFill = !!(cfg.selectors && cfg.targetWcId && targetHost);
  current.canFill = canFill;

  win.on('closed', () => {
    if (current && current.window === win && !current.resolved) {
      const c = current;
      current = null;
      c.resolved = true;
      c.resolve({ status: 'cancelled' });
      processQueue();
    }
  });

  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    win.webContents.send('secret:init', {
      id: cfg.requestId,
      label: cfg.label,
      kind: cfg.kind,
      reason: cfg.reason,
      agentName: cfg.agentName,
      agentEmoji: cfg.agentEmoji,
      agentAvatarData: cfg.agentAvatarData || null,
      targetHost,
      targetTitle,
      fieldKeys: cfg.selectors && typeof cfg.selectors === 'object' ? Object.keys(cfg.selectors) : [],
      canFill,
      encryptionAvailable: vault.canEncrypt()
    });
    win.show();
    win.focus();
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'secret.html'));
}

function requestSecret(config) {
  return new Promise((resolve) => {
    queue.push({ config: { ...config, requestId: 'sec_req_' + Math.random().toString(36).slice(2, 10) }, resolve });
    processQueue();
  });
}

function defaultSelectors(kind, fields) {
  const keys = Object.keys(fields || {});
  const map = {};
  if (kind === 'password') {
    const key = keys.includes('password') ? 'password' : keys[0];
    if (key) map[key] = 'input[type="password"]';
  } else if (kind === 'card') {
    for (const key of keys) {
      if (key === 'cardNumber') map[key] = 'input[autocomplete="cc-number"], input[name*="card" i][name*="number" i], input[name*="number" i]';
      else if (key === 'cardName') map[key] = 'input[autocomplete="cc-name"], input[name*="name" i]';
      else if (key === 'expiry') map[key] = 'input[autocomplete="cc-exp"], input[name*="exp" i], input[name*="lejár" i]';
      else if (key === 'cvc') map[key] = 'input[autocomplete="cc-csc"], input[name*="cvc" i], input[name*="cvv" i], input[name*="bizt" i]';
    }
  } else {
    for (const key of keys) map[key] = `input[name="${key}"], textarea[name="${key}"], input[type="${key}"]`;
  }
  return map;
}

async function fillSecretInPage({ targetWcId, fields, selectors, kind }) {
  try {
    const wc = webContents.fromId(Number(targetWcId));
    if (!wc || wc.isDestroyed()) return { ok: false, error: 'A böngészőlap már nem elérhető.' };
    let url = '';
    try { url = wc.getURL(); } catch (_) { url = ''; }
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Csak normál weboldalba tudok kitölteni.' };
    const mapping = selectors && Object.keys(selectors).length ? selectors : defaultSelectors(kind, fields);
    const safeFields = {};
    for (const [key, sel] of Object.entries(mapping)) {
      if (typeof sel === 'string' && fields && typeof fields[key] === 'string') safeFields[key] = sel;
    }
    if (!Object.keys(safeFields).length) return { ok: false, error: 'Nincs megadva kitölthető mező.' };
    const script = `(function () {
      const map = ${JSON.stringify(safeFields)};
      const values = ${JSON.stringify(fields)};
      const report = [];
      function setValue(el, val) {
        try {
          el.focus();
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && desc.set) desc.set.call(el, val); else el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
          return true;
        } catch (e) { return false; }
      }
      for (const key of Object.keys(map)) {
        let el = null;
        try {
          const nodes = Array.from(document.querySelectorAll(map[key]));
          el = nodes.find((n) => n.offsetParent !== null) || nodes[0] || null;
        } catch (e) { report.push(key + ': hibás selector'); continue; }
        if (!el) { report.push(key + ': nincs mező'); continue; }
        const ok = setValue(el, values[key] == null ? '' : String(values[key]));
        report.push(key + ': ' + (ok ? 'ok' : 'nem sikerült'));
      }
      return report;
    })()`;
    const report = await wc.executeJavaScript(script, true);
    const ok = Array.isArray(report) && report.some((r) => String(r).endsWith(': ok'));
    return ok ? { ok: true, report } : { ok: false, error: 'Nem találtam kitölthető mezőt az oldalon.' };
  } catch (err) {
    return { ok: false, error: 'A kitöltés nem sikerült.' };
  }
}

/** Tetszőleges (az app által generált) szkript futtatása egy böngészőlapon, csak normál weboldalon. */
async function runScriptInPage(targetWcId, script) {
  try {
    const wc = webContents.fromId(Number(targetWcId));
    if (!wc || wc.isDestroyed()) return { ok: false, error: 'A böngészőlap már nem elérhető.' };
    let url = '';
    try { url = wc.getURL(); } catch (_) { url = ''; }
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Csak normál weboldalon tudok kitölteni.' };
    const result = await wc.executeJavaScript(String(script), true);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

module.exports = { initSecretFlow, requestSecret, fillSecretInPage, runScriptInPage, cancelCurrent };
