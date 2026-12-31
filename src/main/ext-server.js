'use strict';
/*
 * TreeAI 0.4.0 – a böngésző-kiterjesztés (Chrome/Edge, Manifest V3) helyi fogadó végpontja.
 *
 * A kiterjesztés a megnyitott oldalt vagy a kijelölt szöveget egy kattintással ide küldi
 * (POST /send), a TreeAI pedig a TreeBit chatjének beírómezőjébe teszi, hogy a felhasználó
 * azonnal kérdezhessen róla. Csak a 127.0.0.1-en figyel, tokennel védve; a tokent a
 * Beállítások › Bővítmény nézetben lehet kimásolni a kiterjesztés beállításaiba.
 */
const http = require('http');
const crypto = require('crypto');
const store = require('./store');
const vault = require('./vault');

const DEFAULT_PORT = 47820;
const TOKEN_BLOB = 'ext.token';
const MAX_BODY = 4 * 1024 * 1024;

let S = { ctx: null, server: null, running: false, port: 0, lastError: '', startedAt: 0, last: null, log: [], stats: { received: 0, rejected: 0 } };

function settings() {
  const s = store.getSettings().extension || {};
  return { enabled: s.enabled !== false, port: Number(s.port) || DEFAULT_PORT };
}
function getToken(create = true) {
  let t = '';
  try { t = vault.getBlob(TOKEN_BLOB) || ''; } catch (_) { t = ''; }
  if (!t && create) {
    t = crypto.randomBytes(20).toString('hex');
    try { vault.setBlob(TOKEN_BLOB, t); } catch (_) { /* ignore */ }
  }
  return t;
}
function newToken() {
  const t = crypto.randomBytes(20).toString('hex');
  try { vault.setBlob(TOKEN_BLOB, t); } catch (_) { /* ignore */ }
  emitChanged();
  return t;
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (!x.length || x.length !== y.length) return false;
  try { return crypto.timingSafeEqual(x, y); } catch (_) { return false; }
}
function emitChanged() {
  try { if (S.ctx && typeof S.ctx.emit === 'function') S.ctx.emit('ext:changed', status()); } catch (_) { /* ignore */ }
}

function json(res, code, obj) {
  try {
    const body = JSON.stringify(obj);
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-treeai-token, authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
  } catch (_) { try { res.end(); } catch (__) { /* ignore */ } }
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('A tartalom túl nagy.')); try { req.destroy(); } catch (_) { /* ignore */ } return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function clip(s, n) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }

/** A kiterjesztéstől érkező tartalom normalizálása. */
function normalize(body) {
  const b = body && typeof body === 'object' ? body : {};
  const mode = ['page', 'selection', 'link'].includes(b.mode) ? b.mode : 'page';
  const out = {
    id: `ext_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    mode,
    title: clip(b.title, 300),
    url: String(b.url || '').slice(0, 2000),
    text: mode === 'page' ? String(b.text || '').slice(0, 20000) : '',
    selection: mode === 'selection' ? String(b.selection || '').slice(0, 20000) : '',
    at: Date.now()
  };
  return out;
}

async function onRequest(req, res) {
  try {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const host = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return json(res, 403, { ok: false, error: 'Nem engedélyezett cím.' });
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-treeai-token, authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }); res.end(); return; }
    if (req.method === 'GET' && (u.pathname === '/ping' || u.pathname === '/health')) {
      return json(res, 200, { ok: true, name: 'TreeAI', version: (S.ctx && S.ctx.version) || '', ext: true, port: S.port });
    }
    if (u.pathname !== '/send') return json(res, 404, { ok: false, error: 'Ismeretlen végpont.' });
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Csak POST kérés támogatott.' });
    const token = String(req.headers['x-treeai-token'] || (String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''))).trim();
    if (!token || !safeEqual(token, getToken(false))) { S.stats.rejected++; return json(res, 401, { ok: false, error: 'Hiányzó vagy hibás token. Másold be a TreeAI Beállítások › Bővítmény nézetéből a kiterjesztés beállításaiba.' }); }
    let raw = '';
    try { raw = await readBody(req); } catch (err) { return json(res, 413, { ok: false, error: err.message || 'A tartalom túl nagy.' }); }
    let body;
    try { body = JSON.parse(raw || '{}'); } catch (_) { return json(res, 400, { ok: false, error: 'Hibás JSON.' }); }
    const payload = normalize(body);
    if (!payload.url && !payload.text && !payload.selection && !payload.title) return json(res, 400, { ok: false, error: 'Üres tartalom.' });
    let result = { ok: true };
    try { if (S.ctx && typeof S.ctx.deliver === 'function') result = S.ctx.deliver(payload) || { ok: true }; }
    catch (err) { return json(res, 500, { ok: false, error: err.message || 'A tartalmat nem sikerült átadni a TreeAI felületének.' }); }
    if (result && result.ok === false) return json(res, 503, { ok: false, error: result.error || 'A TreeAI ablaka nem érhető el.' });
    S.stats.received++;
    S.last = { at: payload.at, mode: payload.mode, title: payload.title, url: payload.url };
    S.log.push(S.last); if (S.log.length > 20) S.log.splice(0, S.log.length - 20);
    emitChanged();
    return json(res, 200, { ok: true, id: payload.id });
  } catch (err) {
    S.lastError = err.message || String(err);
    if (!res.headersSent) json(res, 500, { ok: false, error: S.lastError });
  }
}

function start() {
  return new Promise((resolve) => {
    if (S.running && S.server) return resolve({ ok: true, running: true, port: S.port });
    const cfg = settings();
    if (!cfg.enabled) return resolve({ ok: false, error: 'A böngésző-kiterjesztés fogadó végpontja ki van kapcsolva.' });
    S.lastError = '';
    const srv = http.createServer((req, res) => { onRequest(req, res); });
    srv.on('error', (err) => {
      S.lastError = err.code === 'EADDRINUSE' ? `A(z) ${cfg.port} port már foglalt.` : (err.message || String(err));
      S.running = false; S.server = null; emitChanged();
      resolve({ ok: false, error: S.lastError });
    });
    srv.listen(cfg.port, '127.0.0.1', () => {
      S.server = srv; S.running = true; S.startedAt = Date.now();
      S.port = (srv.address() && srv.address().port) || cfg.port; S.lastError = '';
      getToken(true);
      emitChanged();
      resolve({ ok: true, running: true, port: S.port });
    });
  });
}
function stop() {
  return new Promise((resolve) => {
    const srv = S.server; S.server = null; S.running = false; S.port = 0; emitChanged();
    if (!srv) return resolve({ ok: true });
    try { srv.close(() => resolve({ ok: true })); } catch (_) { resolve({ ok: true }); }
    try { if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); } catch (_) { /* ignore */ }
  });
}
async function applySettings() {
  const cfg = settings();
  if (cfg.enabled) {
    if (S.running && S.port === cfg.port) return status();
    if (S.running) await stop();
    await start();
  } else if (S.running) await stop();
  return status();
}
function init(ctx) { S.ctx = ctx || {}; S.log = []; S.last = null; S.stats = { received: 0, rejected: 0 }; getToken(true); }
function shutdown() { try { if (S.server) S.server.close(); } catch (_) { /* ignore */ } S.server = null; S.running = false; }
function status() {
  const cfg = settings();
  const port = S.running ? S.port : cfg.port;
  return {
    ok: true, enabled: cfg.enabled, running: S.running, port, configuredPort: cfg.port,
    url: `http://127.0.0.1:${port}`, token: getToken(true), startedAt: S.startedAt, lastError: S.lastError,
    last: S.last, log: S.log.slice(-10).reverse(), stats: { ...S.stats }
  };
}

module.exports = { init, start, stop, applySettings, shutdown, status, newToken, normalize, DEFAULT_PORT };
