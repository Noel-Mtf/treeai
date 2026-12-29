'use strict';
/* WebDAV biztonsági mentés: teljes mentés feltöltése és visszaállítása (Nextcloud, ownCloud, Hidrive, Synology, stb.). */

const fs = require('fs');
const path = require('path');
const { isInside } = require('./tools');

function normalizeBase(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u.replace(/\/+$/, '');
}
function authHeader(username, password) {
  if (!username && !password) return {};
  return { Authorization: 'Basic ' + Buffer.from(`${username || ''}:${password || ''}`, 'utf8').toString('base64') };
}
function encodePath(rel) {
  return String(rel || '').split('/').filter((p) => p && p !== '.' && p !== '..').map(encodeURIComponent).join('/');
}
function joinUrl(base, rel) {
  const b = normalizeBase(base);
  const p = encodePath(rel);
  return p ? `${b}/${p}` : b;
}
async function davRequest(url, { method = 'GET', headers = {}, body, timeout = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { method, headers, body, signal: ctrl.signal, redirect: 'follow' });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text };
  } catch (err) {
    const msg = err && err.name === 'AbortError' ? 'A WebDAV szerver nem válaszolt időben.' : `Nem sikerült elérni a WebDAV szervert: ${err.message || err}`;
    const e = new Error(msg); e.network = true; throw e;
  } finally { clearTimeout(timer); }
}

async function testConnection({ baseUrl, username, password }) {
  const base = normalizeBase(baseUrl);
  if (!base) return { ok: false, error: 'Add meg a WebDAV szerver címét.' };
  try {
    const res = await davRequest(base + '/', { method: 'PROPFIND', headers: { ...authHeader(username, password), Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'A szerver elutasította a belépést (felhasználónév vagy jelszó hibás, vagy az app-jelszót kell használni).' };
    if (res.status === 404) return { ok: false, error: 'A megadott WebDAV cím nem található (404).' };
    if (res.status === 405) {
      const opt = await davRequest(base + '/', { method: 'OPTIONS', headers: authHeader(username, password) });
      if (opt.ok) return { ok: true, message: 'A szerver elérhető (OPTIONS válasz).' };
      return { ok: false, error: `A szerver nem támogatja a WebDAV műveleteket (${opt.status}).` };
    }
    if (!res.ok && res.status !== 207) return { ok: false, error: `A szerver hibával válaszolt (${res.status}).` };
    return { ok: true, message: 'A kapcsolat működik, a WebDAV mappa elérhető.' };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
}

async function ensureDir({ baseUrl, username, password, dir }) {
  const parts = String(dir || '').split('/').filter((p) => p && p !== '.' && p !== '..');
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    const url = joinUrl(baseUrl, current) + '/';
    const res = await davRequest(url, { method: 'MKCOL', headers: authHeader(username, password) });
    // 201 létrehozva, 405 már létezik, 301/302 átirányítás vagy 200 rendben
    if (![200, 201, 204, 301, 302, 405, 409].includes(res.status)) {
      if (res.status === 401 || res.status === 403) throw new Error('A WebDAV szerver elutasította a belépést.');
      if (res.status !== 409) throw new Error(`Nem sikerült létrehozni a(z) ${current} mappát (${res.status}).`);
    }
  }
}

async function upload({ baseUrl, username, password, dir, name, content, contentType = 'application/json; charset=utf-8' }) {
  if (!normalizeBase(baseUrl)) return { ok: false, error: 'Add meg a WebDAV szerver címét.' };
  if (!name || /[\\/]/.test(name)) return { ok: false, error: 'Érvénytelen fájlnév.' };
  const remoteDir = String(dir || '').replace(/^\/+|\/+$/g, '');
  try {
    if (remoteDir) await ensureDir({ baseUrl, username, password, dir: remoteDir });
    const rel = remoteDir ? `${remoteDir}/${name}` : name;
    const res = await davRequest(joinUrl(baseUrl, rel), { method: 'PUT', headers: { ...authHeader(username, password), 'Content-Type': contentType }, body: content, timeout: 60000 });
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'A WebDAV szerver elutasította a feltöltést (jogosultság).' };
    if (![200, 201, 204].includes(res.status)) return { ok: false, error: `A feltöltés nem sikerült (${res.status}).` };
    return { ok: true, name, path: rel, bytes: Buffer.byteLength(content, 'utf8') };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
}

function parseEntries(xml, baseUrl) {
  const out = [];
  const base = normalizeBase(baseUrl);
  let basePath = '';
  try { basePath = decodeURIComponent(new URL(base).pathname).replace(/\/+$/, ''); } catch (_) { basePath = ''; }
  const responses = String(xml || '').match(/<(?:d:|D:)?response[\s>][\s\S]*?<\/(?:d:|D:)?response>/g) || [];
  for (const block of responses) {
    const hrefMatch = /<(?:d:|D:)?href>([^<]+)<\/(?:d:|D:)?href>/.exec(block);
    if (!hrefMatch) continue;
    let href = hrefMatch[1].trim();
    let decoded;
    try { decoded = decodeURIComponent(href); } catch (_) { decoded = href; }
    let rel = decoded;
    if (decoded.startsWith(basePath)) rel = decoded.slice(basePath.length);
    rel = rel.replace(/^\/+|\/+$/g, '');
    if (!rel) continue;
    const name = rel.split('/').pop();
    const isDir = /<(?:d:|D:)?collection\s*\/>/.test(block) || /<(?:d:|D:)?resourcetype>[\s\S]*?collection/.test(block);
    const sizeMatch = /<(?:d:|D:)?getcontentlength>(\d+)<\/(?:d:|D:)?getcontentlength>/.exec(block);
    const modMatch = /<(?:d:|D:)?getlastmodified>([^<]+)<\/(?:d:|D:)?getlastmodified>/.exec(block);
    out.push({ name, path: rel, isDir, size: sizeMatch ? Number(sizeMatch[1]) : null, modified: modMatch ? modMatch[1] : '' });
  }
  return out;
}

async function list({ baseUrl, username, password, dir }) {
  if (!normalizeBase(baseUrl)) return { ok: false, error: 'Add meg a WebDAV szerver címét.' };
  const remoteDir = String(dir || '').replace(/^\/+|\/+$/g, '');
  try {
    const url = joinUrl(baseUrl, remoteDir) + '/';
    const res = await davRequest(url, {
      method: 'PROPFIND',
      headers: { ...authHeader(username, password), Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:getcontentlength/><d:getlastmodified/><d:resourcetype/></d:prop></d:propfind>'
    });
    if (res.status === 404) return { ok: true, entries: [] };
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'A WebDAV szerver elutasította a belépést.' };
    if (!res.ok && res.status !== 207) return { ok: false, error: `A mappa listázása nem sikerült (${res.status}).` };
    const entries = parseEntries(res.text, baseUrl).filter((e) => !e.isDir);
    return { ok: true, entries };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
}

async function download({ baseUrl, username, password, dir, name }) {
  if (!normalizeBase(baseUrl)) return { ok: false, error: 'Add meg a WebDAV szerver címét.' };
  if (!name || /[\\/]/.test(name) || name.includes('..')) return { ok: false, error: 'Érvénytelen fájlnév.' };
  const remoteDir = String(dir || '').replace(/^\/+|\/+$/g, '');
  try {
    const rel = remoteDir ? `${remoteDir}/${name}` : name;
    const res = await davRequest(joinUrl(baseUrl, rel), { method: 'GET', headers: authHeader(username, password), timeout: 60000 });
    if (res.status === 404) return { ok: false, error: 'A mentés nem található a szerveren.' };
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'A WebDAV szerver elutasította a belépést.' };
    if (!res.ok) return { ok: false, error: `A letöltés nem sikerült (${res.status}).` };
    return { ok: true, content: res.text, name };
  } catch (err) { return { ok: false, error: err.message || String(err) }; }
}

/* ------------------------- teljes mentés csomagolása -------------------- */
const SKIP_DIRS = new Set(['backups', 'exports', 'logs', 'Cache', 'GPUCache', 'Code Cache']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|zip|woff2?|ttf|otf|mp3|mp4|wav|webm)$/i;
const MAX_FILE = 25 * 1024 * 1024;

function createBundle(dataDir, extra = {}) {
  const files = {};
  let skipped = 0;
  const walk = (dir, relBase) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!relBase && SKIP_DIRS.has(entry.name)) continue;
        walk(abs, rel);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.broken') || entry.name.endsWith('.tmp')) { skipped++; continue; }
        const stat = fs.statSync(abs);
        if (stat.size > MAX_FILE) { skipped++; continue; }
        const buf = fs.readFileSync(abs);
        if (BINARY_EXT.test(entry.name) || buf.includes(0)) files[rel] = { encoding: 'base64', data: buf.toString('base64') };
        else files[rel] = { encoding: 'utf8', data: buf.toString('utf8') };
      }
    }
  };
  walk(dataDir, '');
  return { format: 'treeai-backup', version: 1, createdAt: new Date().toISOString(), ...extra, files, skipped };
}

function restoreBundle(dataDir, bundle) {
  if (!bundle || bundle.format !== 'treeai-backup' || typeof bundle.files !== 'object') throw new Error('Ez nem TreeAI biztonsági mentés.');
  let count = 0; let bytes = 0;
  for (const [rel, item] of Object.entries(bundle.files)) {
    if (!rel || rel.includes('..') || path.isAbsolute(rel) || !item || typeof item.data !== 'string') continue;
    const dest = path.join(dataDir, rel);
    if (!isInside(dest, dataDir)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const buf = item.encoding === 'base64' ? Buffer.from(item.data, 'base64') : Buffer.from(item.data, 'utf8');
    fs.writeFileSync(dest, buf);
    count++; bytes += buf.length;
  }
  if (!count) throw new Error('A mentés nem tartalmaz visszaállítható fájlt.');
  return { files: count, bytes };
}

module.exports = { normalizeBase, joinUrl, testConnection, ensureDir, upload, list, download, parseEntries, createBundle, restoreBundle };
