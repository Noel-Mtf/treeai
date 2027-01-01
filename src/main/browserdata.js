'use strict';
/* TreeAI 0.4.9 – beépített böngésző adattára (laptop).
 *
 * Egy helyen tárolja a böngésző közös adatait (minden ügynök és a treeai:// oldalak számára):
 *   - beállítások (kezdőlap, keresőmotor, letöltések helye, előzmények mentése, jelszókezelő,
 *     sütik, nagyítás, téma, felugró ablakok, JavaScript)
 *   - előzmények (automatikus és kézi mentés, dátum szerint csoportosítható)
 *   - könyvjelzők
 *   - letöltések
 *   - jelszavak – TITKOSÍTVA a vault „browser_passwords” blobban (Windows DPAPI / safeStorage).
 *
 * A jelszólista kizárólag a felhasználói felületnek (treeai://password) adható ki. Az AI-eszközök
 * (tools.js) kizárólag a jelszó nélküli metaadatokat (oldal, felhasználónév, darabszám) látják.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'browser-data.json';
const PW_BLOB = 'browser_passwords';
const MAX_HISTORY = 4000;
const MAX_DOWNLOADS = 200;
const HISTORY_EXPORT_LIMIT = 2000;

const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s' }
};

const DEFAULT_SETTINGS = Object.freeze({
  homepage: 'https://www.google.com/',
  searchEngine: 'google',
  downloadDir: '',
  saveHistory: true,
  passwordManager: true,
  cookies: 'allow', // allow | session | block
  zoom: 100,
  theme: 'system', // system | light | dark
  popups: true,
  javascript: true,
  askDownloadDir: false,
  restoreTabs: true,
  linkOpen: 'ask' // ask | external | internal – linkkattintás a TreeAI felületén
});

const S = { file: '', data: null, vault: null, emit: () => {}, dataDir: '' };

function now() { return Date.now(); }
function uid(prefix = 'bd') { return `${prefix}-${crypto.randomBytes(5).toString('hex')}`; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function defaultData() {
  return { version: 1, settings: { ...DEFAULT_SETTINGS }, history: [], bookmarks: [], downloads: [] };
}

function init(options = {}) {
  S.dataDir = options.dataDir || '';
  S.file = S.dataDir ? path.join(S.dataDir, FILE) : '';
  S.vault = options.vault || null;
  S.emit = typeof options.emit === 'function' ? options.emit : () => {};
  S.data = defaultData();
  try {
    if (S.file && fs.existsSync(S.file)) {
      const raw = JSON.parse(fs.readFileSync(S.file, 'utf8'));
      if (raw && typeof raw === 'object') {
        S.data = {
          version: 1,
          settings: normalizeSettings({ ...DEFAULT_SETTINGS, ...(raw.settings || {}) }),
          history: Array.isArray(raw.history) ? raw.history.filter(validEntry).slice(0, MAX_HISTORY) : [],
          bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks.filter(validEntry) : [],
          downloads: Array.isArray(raw.downloads) ? raw.downloads.slice(0, MAX_DOWNLOADS) : []
        };
      }
    }
  } catch (_) { S.data = defaultData(); }
  return module.exports;
}

function save() {
  if (!S.file) return;
  try {
    fs.mkdirSync(path.dirname(S.file), { recursive: true });
    const tmp = `${S.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(S.data, null, 1), 'utf8');
    fs.renameSync(tmp, S.file);
  } catch (_) { /* a következő mentés újrapróbálja */ }
}

function changed(what) { try { S.emit('bdata:changed', { what }); } catch (_) { /* ignore */ } }

/* ------------------------------- beállítások ------------------------------ */
function normalizeSettings(s) {
  const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
  if (!SEARCH_ENGINES[out.searchEngine]) out.searchEngine = 'google';
  if (!['allow', 'session', 'block'].includes(out.cookies)) out.cookies = 'allow';
  if (!['system', 'light', 'dark'].includes(out.theme)) out.theme = 'system';
  if (!['ask', 'external', 'internal'].includes(out.linkOpen)) out.linkOpen = 'ask';
  const z = Number(out.zoom);
  out.zoom = Number.isFinite(z) ? Math.max(25, Math.min(300, Math.round(z))) : 100;
  out.homepage = String(out.homepage || DEFAULT_SETTINGS.homepage).trim() || DEFAULT_SETTINGS.homepage;
  out.downloadDir = String(out.downloadDir || '').trim();
  out.saveHistory = out.saveHistory !== false;
  out.passwordManager = out.passwordManager !== false;
  out.popups = out.popups !== false;
  out.javascript = out.javascript !== false;
  out.askDownloadDir = out.askDownloadDir === true;
  out.restoreTabs = out.restoreTabs !== false;
  return out;
}

function getSettings() { return { ...S.data.settings }; }
function setSettings(patch = {}) {
  const next = normalizeSettings({ ...S.data.settings, ...(patch || {}) });
  S.data.settings = next;
  save(); changed('settings');
  return { ...next };
}

/* --------------------------- URL és keresés ----------------------------- */
function normalizeUrlInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^treeai:\/\//i.test(raw)) return raw.replace(/^treeai:\/\//i, 'treeai://').toLowerCase();
  if (/^localhost(:\d+)?(\/|$)/i.test(raw)) return `http://${raw}`;
  if (/^(127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(raw)) return `http://${raw}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^(about|data|blob|javascript):/i.test(raw)) {
    return `https://${raw}`;
  }
  if (/^(https?|about|file|data|blob):/i.test(raw)) return raw;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/i.test(raw)) return `https://${raw}`;
  return searchUrlFor(raw);
}

function searchUrlFor(query, engine) {
  const key = SEARCH_ENGINES[engine] ? engine : (S.data ? S.data.settings.searchEngine : 'google');
  const tpl = (SEARCH_ENGINES[key] || SEARCH_ENGINES.google).url;
  return tpl.replace('%s', encodeURIComponent(String(query || '').trim()));
}

/* -------------------------------- előzmények ----------------------------- */
function validEntry(e) {
  return !!(e && typeof e === 'object' && typeof e.url === 'string' && /^https?:\/\//i.test(e.url));
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
}
function addHistory(entry = {}) {
  const url = String(entry.url || '').trim();
  if (!validEntry({ url })) return null;
  if (!S.data.settings.saveHistory && entry.manual !== true) return null;
  const at = Number(entry.at) || now();
  const title = String(entry.title || hostOf(url) || url).slice(0, 300);
  const list = S.data.history;
  const first = list[0];
  if (first && first.url === url && Math.abs(at - Number(first.at || 0)) < 45000) {
    first.at = at;
    if (title && title !== hostOf(url)) first.title = title;
    save(); changed('history');
    return first;
  }
  const item = { id: uid('h'), url, title, host: hostOf(url), at };
  list.unshift(item);
  if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
  save(); changed('history');
  return item;
}

function listHistory(opts = {}) {
  const q = String(opts.q || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(opts.limit) || 500, MAX_HISTORY));
  let list = S.data.history;
  if (q) {
    const parts = q.split(/\s+/).filter(Boolean);
    list = list.filter((h) => {
      const hay = `${h.title || ''} ${h.url || ''} ${h.host || ''}`.toLowerCase();
      return parts.every((p) => hay.includes(p));
    });
  }
  if (opts.from) list = list.filter((h) => Number(h.at) >= Number(opts.from));
  if (opts.to) list = list.filter((h) => Number(h.at) <= Number(opts.to));
  return list.slice(0, limit).map((h) => ({ ...h }));
}

function removeHistory(ids) {
  const set = new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean));
  if (!set.size) return 0;
  const before = S.data.history.length;
  S.data.history = S.data.history.filter((h) => !set.has(h.id));
  const removed = before - S.data.history.length;
  if (removed) { save(); changed('history'); }
  return removed;
}

function clearHistory() {
  const n = S.data.history.length;
  S.data.history = [];
  if (n) { save(); changed('history'); }
  return n;
}

function historyByDay() {
  const out = [];
  const map = new Map();
  for (const h of S.data.history) {
    const d = new Date(Number(h.at) || 0);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!map.has(key)) { const g = { day: key, items: [] }; map.set(key, g); out.push(g); }
    map.get(key).items.push({ ...h });
  }
  return out;
}

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportHistory(format = 'json') {
  const fmt = String(format || 'json').toLowerCase();
  const list = S.data.history.slice(0, HISTORY_EXPORT_LIMIT);
  if (fmt === 'csv') {
    const rows = [['date', 'time', 'title', 'url', 'host']];
    for (const h of list) {
      const d = new Date(Number(h.at) || 0);
      rows.push([d.toISOString().slice(0, 10), d.toISOString().slice(11, 19), h.title || '', h.url || '', h.host || '']);
    }
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  if (fmt === 'html') {
    const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const groups = historyByDay();
    const body = groups.map((g) => `<h2>${esc(g.day)}</h2>\n<ul>\n${g.items.map((h) => `<li><a href="${esc(h.url)}">${esc(h.title || h.url)}</a> <span>${esc(new Date(Number(h.at) || 0).toTimeString().slice(0, 5))}</span> <code>${esc(h.url)}</code></li>`).join('\n')}\n</ul>`).join('\n');
    return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>TreeAI böngésző előzmények</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 16px;color:#1c1c1e}h2{font-size:16px;border-bottom:1px solid #ddd;padding-bottom:6px;margin-top:28px}li{margin:6px 0}code{color:#666;font-size:12px}span{color:#888;font-size:12px}</style></head><body><h1>Böngésző előzmények</h1><p>${list.length} bejegyzés · TreeAI ${esc(new Date().toISOString().slice(0, 10))}</p>\n${body}\n</body></html>`;
  }
  return JSON.stringify({ app: 'TreeAI', kind: 'browser-history', exportedAt: new Date().toISOString(), count: list.length, items: list }, null, 2);
}

/* -------------------------------- könyvjelzők ---------------------------- */
function addBookmark(entry = {}) {
  const url = String(entry.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Érvénytelen cím.' };
  const existing = S.data.bookmarks.find((b) => b.url === url);
  if (existing) { if (entry.title) existing.title = String(entry.title).slice(0, 300); save(); changed('bookmarks'); return { ok: true, bookmark: existing, existed: true }; }
  const item = { id: uid('b'), url, title: String(entry.title || hostOf(url) || url).slice(0, 300), at: now() };
  S.data.bookmarks.unshift(item);
  save(); changed('bookmarks');
  return { ok: true, bookmark: item, existed: false };
}
function removeBookmark(idOrUrl) {
  const before = S.data.bookmarks.length;
  S.data.bookmarks = S.data.bookmarks.filter((b) => b.id !== idOrUrl && b.url !== idOrUrl);
  const n = before - S.data.bookmarks.length;
  if (n) { save(); changed('bookmarks'); }
  return n;
}
function listBookmarks() { return S.data.bookmarks.map((b) => ({ ...b })); }
function isBookmarked(url) { return S.data.bookmarks.some((b) => b.url === url); }

/* --------------------------------- jelszavak ----------------------------- */
function readPasswords() {
  if (!S.vault || typeof S.vault.getBlob !== 'function') return [];
  const raw = S.vault.getBlob(PW_BLOB);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((p) => p && typeof p === 'object') : [];
  } catch (_) { return []; }
}
function writePasswords(list) {
  if (!S.vault || typeof S.vault.setBlob !== 'function') throw new Error('A titkos tároló nem érhető el.');
  if (!Array.isArray(list) || !list.length) { S.vault.setBlob(PW_BLOB, ''); return; }
  S.vault.setBlob(PW_BLOB, JSON.stringify(list));
}
function cleanPassword(e = {}) {
  const url = String(e.url || '').trim();
  const site = String(e.site || '').trim() || hostOf(url) || 'Ismeretlen oldal';
  return {
    site: site.slice(0, 200),
    url: url.slice(0, 1000),
    username: String(e.username || '').trim().slice(0, 300),
    password: String(e.password === undefined || e.password === null ? '' : e.password).slice(0, 1000),
    note: String(e.note || '').trim().slice(0, 500)
  };
}
function listPasswords() { return readPasswords().map((p) => ({ ...p })); }
function passwordCount() { return readPasswords().length; }
/* Az AI-eszközök számára: oldal, felhasználónév, időpont – jelszó NÉLKÜL. */
function passwordMeta() {
  return readPasswords().map((p) => ({ id: p.id, site: p.site, url: p.url, username: p.username, updatedAt: p.updatedAt || p.createdAt || 0 }));
}
function addPassword(entry = {}) {
  const c = cleanPassword(entry);
  if (!c.password) return { ok: false, error: 'A jelszó nem lehet üres.' };
  const list = readPasswords();
  const dup = list.find((p) => p.url === c.url && p.username.toLowerCase() === c.username.toLowerCase());
  if (dup) { Object.assign(dup, c, { updatedAt: now() }); writePasswords(list); changed('passwords'); return { ok: true, id: dup.id, updated: true }; }
  const item = { id: uid('pw'), ...c, createdAt: now(), updatedAt: now() };
  list.unshift(item);
  writePasswords(list);
  changed('passwords');
  return { ok: true, id: item.id, updated: false };
}
function updatePassword(id, patch = {}) {
  const list = readPasswords();
  const item = list.find((p) => p.id === id);
  if (!item) return { ok: false, error: 'Nincs ilyen mentett jelszó.' };
  const next = cleanPassword({ ...item, ...patch });
  if (!next.password) return { ok: false, error: 'A jelszó nem lehet üres.' };
  Object.assign(item, next, { updatedAt: now() });
  writePasswords(list);
  changed('passwords');
  return { ok: true, id: item.id };
}
function removePassword(id) {
  const list = readPasswords();
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return 0;
  writePasswords(next);
  changed('passwords');
  return 1;
}
function clearPasswords() { const n = readPasswords().length; writePasswords([]); if (n) changed('passwords'); return n; }

/* Egyszerű, idézőjeleket is kezelő CSV-olvasó. */
function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = []; let cell = ''; let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  return rows;
}

/* CSV import: Chrome/Edge (name,url,username,password,note), Bitwarden (login_uri,login_username,login_password),
 * Firefox (url,username,password) és általános fejléc-változatok. */
function parsePasswordCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { entries: [], skipped: 0, format: 'ismeretlen' };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return -1; };
  let iUrl = find('url', 'login_uri', 'website', 'web site', 'uri', 'origin');
  let iUser = find('username', 'login_username', 'user', 'login', 'email');
  let iPass = find('password', 'login_password', 'pass');
  let iName = find('name', 'title', 'site', 'account');
  let iNote = find('note', 'notes', 'comment');
  let format = 'chrome';
  if (head.includes('login_uri') || head.includes('login_password')) format = 'bitwarden';
  else if (head.includes('httprealm') || head.includes('formactionorigin')) format = 'firefox';
  let dataRows = rows.slice(1);
  if (iUrl < 0 || iPass < 0) {
    // Fejléc nélküli, Chrome-sorrendű fájl (name,url,username,password[,note])
    if (rows[0].length >= 4 && /^https?:\/\//i.test(rows[0][1] || '')) { iName = 0; iUrl = 1; iUser = 2; iPass = 3; iNote = 4; dataRows = rows; format = 'chrome'; }
    else return { entries: [], skipped: rows.length, format: 'ismeretlen' };
  }
  const entries = [];
  let skipped = 0;
  for (const r of dataRows) {
    const get = (i) => (i >= 0 && i < r.length ? String(r[i] || '').trim() : '');
    const url = get(iUrl);
    const password = get(iPass);
    if (!password || (!url && !get(iName))) { skipped++; continue; }
    const username = get(iUser);
    const site = get(iName) || hostOf(url) || url || 'Ismeretlen oldal';
    entries.push(cleanPassword({ site, url: url || '', username, password, note: get(iNote) }));
  }
  return { entries, skipped, format };
}

function importPasswordsCsv(text) {
  const parsed = parsePasswordCsv(text);
  if (!parsed.entries.length) return { ok: false, error: 'Nem található importálható jelszó a fájlban.', added: 0, updated: 0, skipped: parsed.skipped, format: parsed.format };
  const list = readPasswords();
  let added = 0; let updated = 0;
  for (const e of parsed.entries) {
    const dup = list.find((p) => (p.url || '') === e.url && String(p.username || '').toLowerCase() === e.username.toLowerCase());
    if (dup) { Object.assign(dup, e, { updatedAt: now() }); updated++; }
    else { list.push({ id: uid('pw'), ...e, createdAt: now(), updatedAt: now() }); added++; }
  }
  writePasswords(list);
  changed('passwords');
  return { ok: true, added, updated, skipped: parsed.skipped, format: parsed.format };
}

function exportPasswords(format = 'json') {
  const list = readPasswords();
  const fmt = String(format || 'json').toLowerCase();
  if (fmt === 'csv') {
    const rows = [['name', 'url', 'username', 'password', 'note']];
    for (const p of list) rows.push([p.site || '', p.url || '', p.username || '', p.password || '', p.note || '']);
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  return JSON.stringify({ app: 'TreeAI', kind: 'browser-passwords', exportedAt: new Date().toISOString(), count: list.length, items: list.map((p) => ({ site: p.site, url: p.url, username: p.username, password: p.password, note: p.note || '' })) }, null, 2);
}

/* -------------------------------- letöltések ----------------------------- */
function addDownload(entry = {}) {
  const item = {
    id: uid('d'),
    url: String(entry.url || '').slice(0, 1000),
    filename: String(entry.filename || '').slice(0, 300),
    path: String(entry.path || '').slice(0, 1000),
    size: Number(entry.size) || 0,
    state: String(entry.state || 'done'),
    at: Number(entry.at) || now()
  };
  S.data.downloads.unshift(item);
  if (S.data.downloads.length > MAX_DOWNLOADS) S.data.downloads.length = MAX_DOWNLOADS;
  save(); changed('downloads');
  return item;
}
function listDownloads() { return S.data.downloads.map((d) => ({ ...d })); }
function removeDownload(id) {
  const before = S.data.downloads.length;
  S.data.downloads = S.data.downloads.filter((d) => d.id !== id);
  const n = before - S.data.downloads.length;
  if (n) { save(); changed('downloads'); }
  return n;
}
function clearDownloads() { const n = S.data.downloads.length; S.data.downloads = []; if (n) { save(); changed('downloads'); } return n; }

/* --------------------------------- szinkron ------------------------------- */
/* A browser-sync.js ezekkel készíti elő és fogadja a négy szinkron-elemet.
 * A jelszó-elem nyílt szövege csak a titkosított borítékban utazik (a szinkronkódból származó kulccsal). */
const SYNC_ITEMS = ['history', 'bookmarks', 'settings', 'passwords'];
function buildSyncItem(item) {
  if (item === 'history') return { v: 1, items: S.data.history.slice(0, HISTORY_EXPORT_LIMIT).map((h) => ({ url: h.url, title: h.title || '', at: Number(h.at) || 0 })) };
  if (item === 'bookmarks') return { v: 1, items: S.data.bookmarks.map((b) => ({ url: b.url, title: b.title || '', at: Number(b.at) || 0 })) };
  if (item === 'settings') return { v: 1, settings: getSettings() };
  if (item === 'passwords') return { v: 1, items: readPasswords().map((p) => ({ site: p.site, url: p.url, username: p.username, password: p.password, note: p.note || '', createdAt: p.createdAt || 0, updatedAt: p.updatedAt || 0 })) };
  return null;
}
function applySyncItem(item, payload) {
  if (!payload || typeof payload !== 'object') return 0;
  let n = 0;
  if (item === 'history') {
    const incoming = Array.isArray(payload.items) ? payload.items.filter(validEntry) : [];
    const seen = new Set(S.data.history.map((h) => `${h.url}|${Math.floor((Number(h.at) || 0) / 60000)}`));
    const merged = S.data.history.map((h) => ({ ...h }));
    for (const h of incoming) {
      const key = `${h.url}|${Math.floor((Number(h.at) || 0) / 60000)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ id: uid('h'), url: h.url, title: String(h.title || hostOf(h.url) || h.url).slice(0, 300), host: hostOf(h.url), at: Number(h.at) || now(), synced: true });
      n++;
    }
    merged.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
    S.data.history = merged.slice(0, MAX_HISTORY);
    save(); if (n) changed('history');
    return n;
  }
  if (item === 'bookmarks') {
    const incoming = Array.isArray(payload.items) ? payload.items.filter(validEntry) : [];
    const have = new Set(S.data.bookmarks.map((b) => b.url));
    for (const b of incoming) {
      if (have.has(b.url)) continue;
      have.add(b.url);
      S.data.bookmarks.push({ id: uid('b'), url: b.url, title: String(b.title || hostOf(b.url) || b.url).slice(0, 300), at: Number(b.at) || now(), synced: true });
      n++;
    }
    save(); if (n) changed('bookmarks');
    return n;
  }
  if (item === 'settings') {
    const next = normalizeSettings({ ...S.data.settings, ...(payload.settings || {}) });
    if (JSON.stringify(next) !== JSON.stringify(S.data.settings)) { S.data.settings = next; save(); changed('settings'); n = 1; }
    return n;
  }
  if (item === 'passwords') {
    const incoming = Array.isArray(payload.items) ? payload.items : [];
    const list = readPasswords();
    const key = (p) => `${p.url || ''}|${String(p.username || '').toLowerCase()}`;
    const map = new Map(list.map((p) => [key(p), p]));
    for (const raw of incoming) {
      const c = cleanPassword(raw);
      if (!c.password) continue;
      const k = key(c);
      const cur = map.get(k);
      if (cur) {
        if ((Number(raw.updatedAt) || 0) > (Number(cur.updatedAt) || 0)) { Object.assign(cur, c, { updatedAt: Number(raw.updatedAt) || now() }); n++; }
      } else {
        const item2 = { id: uid('pw'), ...c, createdAt: Number(raw.createdAt) || now(), updatedAt: Number(raw.updatedAt) || now() };
        list.push(item2); map.set(k, item2); n++;
      }
    }
    if (n) { writePasswords(list); changed('passwords'); }
    return n;
  }
  return 0;
}

/* A felületnek (nem AI-nak): állapot összefoglaló, jelszó nélkül. */
function summary() {
  return {
    settings: getSettings(),
    counts: { history: S.data.history.length, bookmarks: S.data.bookmarks.length, passwords: passwordCount(), downloads: S.data.downloads.length },
    engines: Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, name: e.name }))
  };
}

module.exports = {
  FILE, PW_BLOB, MAX_HISTORY, SEARCH_ENGINES, DEFAULT_SETTINGS, SYNC_ITEMS,
  init, defaultData, normalizeSettings, getSettings, setSettings, normalizeUrlInput, searchUrlFor, hostOf,
  addHistory, listHistory, removeHistory, clearHistory, historyByDay, exportHistory,
  addBookmark, removeBookmark, listBookmarks, isBookmarked,
  listPasswords, passwordMeta, passwordCount, addPassword, updatePassword, removePassword, clearPasswords,
  parseCsv, parsePasswordCsv, importPasswordsCsv, exportPasswords,
  addDownload, listDownloads, removeDownload, clearDownloads,
  buildSyncItem, applySyncItem, summary, csvCell
};
