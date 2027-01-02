'use strict';
/*
 * TreeAI – MCP (Model Context Protocol) kliens
 * --------------------------------------------
 * Valódi MCP szervereket kezel a hivatalos @modelcontextprotocol/sdk klienssel:
 *   - stdio: helyi folyamat (pl. npx -y @modelcontextprotocol/server-filesystem ...)
 *   - http : Streamable HTTP végpont (távoli szerver, pl. Connectors katalógusból)
 *   - sse  : régi SSE végpont
 * Távoli szervereknél három hitelesítési mód:
 *   - none  : nyilvános végpont
 *   - oauth : OAuth 2.1 (PKCE + DCR vagy saját kliens-azonosító), a token titkosítva tárolva
 *   - apikey: saját API-kulcs / hozzáférési token fejlécben (szintén titkosítva tárolva)
 * A felfedezett eszközök `mcp__<szerver>__<eszköz>` néven kerülnek a modellek elé,
 * és minden hívás előtt a felhasználó jóváhagyását kéri az app.
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { SSEClientTransport } = require('@modelcontextprotocol/sdk/client/sse.js');
const catalog = require('./mcp-catalog');
const oauthLib = require('./mcp-oauth');
const connectors = require('./connectors');
const buildSecrets = require('./build-secrets');

const DEFAULT_PLAYWRIGHT_ID = 'io.github.microsoft/playwright-mcp';
const AUTH_TYPES = ['none', 'oauth', 'apikey'];

let dataFile = null;
let defaultsSeeded = false;
let emitFn = () => {};
let seq = 0;
let oauthMgr = null;
const servers = []; // { id, name, transport, command, args, env, url, headers, authType, oauth, apiKeyHeader, apiKeyPrefix, enabled, createdAt, updatedAt }
const runtime = new Map(); // id -> { status, error, client, transport, tools, connecting, logs }

function now() { return new Date().toISOString(); }
function uid() { return `mcp_${Date.now().toString(36)}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

function init({ dataDir, emit, seedDefaults = true, autoConnect = true, oauth = {} } = {}) {
  if (typeof emit === 'function') emitFn = emit;
  dataFile = path.join(dataDir, 'mcp.json');
  oauthMgr = new oauthLib.OAuthManager({
    dataDir,
    box: oauth.box || null,
    fetchImpl: oauth.fetchImpl || fetch,
    openExternal: oauth.openExternal || null,
    callbackTimeoutMs: oauth.callbackTimeoutMs,
    log: oauth.log || ((...a) => console.error(...a))
  });
  load();
  if (seedDefaults) seedDefaultsOnce();
  // Engedélyezett szerverek csatlakoztatása a háttérben, hogy az app indulása gyors maradjon.
  if (autoConnect) setImmediate(() => {
    for (const s of servers) if (s.enabled) connect(s.id).catch(() => {});
  });
  return module.exports;
}

function load() {
  servers.length = 0;
  try {
    if (dataFile && fs.existsSync(dataFile)) {
      const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      defaultsSeeded = Array.isArray(raw) ? true : !!raw.defaultsSeeded;
      const list = Array.isArray(raw) ? raw : (raw.servers || []);
      for (const s of list) {
        if (!s || !s.id) continue;
        servers.push(normalizeServer(s));
      }
    }
  } catch (err) {
    console.error('[mcp] nem sikerült betölteni az mcp.json-t:', err.message);
  }
}

function save() {
  try {
    if (!dataFile) return;
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    fs.writeFileSync(dataFile, JSON.stringify({ version: 2, defaultsSeeded, servers }, null, 2), 'utf8');
  } catch (err) {
    console.error('[mcp] mentési hiba:', err.message);
  }
}

/* Első indításkor a Playwright (Microsoft) MCP szerver alapból bekerül a listába. */
function seedDefaultsOnce() {
  if (defaultsSeeded) return;
  defaultsSeeded = true;
  try {
    const hasPlaywright = servers.some((s) => s.catalogId === DEFAULT_PLAYWRIGHT_ID || /playwright/i.test(s.name));
    if (!hasPlaywright) {
      const input = catalog.toServerInput(DEFAULT_PLAYWRIGHT_ID, { name: 'Playwright' });
      servers.unshift(normalizeServer({ ...input, id: 'mcp_playwright' }));
    }
  } catch (err) {
    console.error('[mcp] az alapértelmezett Playwright szerver nem adható hozzá:', err.message);
  }
  save();
}

function cleanEnv(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    if (!k || v === undefined || v === null) continue;
    out[String(k)] = String(v);
  }
  return out;
}

function normalizeServer(input = {}) {
  const transport = ['stdio', 'http', 'sse'].includes(input.transport) ? input.transport : 'stdio';
  let args = input.args;
  if (typeof args === 'string') args = args.split(/\r?\n|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean);
  if (!Array.isArray(args)) args = [];
  const oauthIn = input.oauth && typeof input.oauth === 'object' ? input.oauth : {};
  const authType = transport === 'stdio' ? 'none' : (AUTH_TYPES.includes(input.authType) ? input.authType : 'none');
  return {
    id: input.id || uid(),
    name: String(input.name || 'Névtelen MCP szerver').trim().slice(0, 60),
    transport,
    command: transport === 'stdio' ? String(input.command || '').trim() : '',
    args: transport === 'stdio' ? args.map(String) : [],
    env: cleanEnv(input.env),
    url: transport === 'stdio' ? '' : String(input.url || '').trim(),
    headers: cleanEnv(input.headers),
    authType,
    oauth: {
      clientId: String(oauthIn.clientId || '').trim().slice(0, 300),
      scope: String(oauthIn.scope || '').trim().slice(0, 400),
      useDcr: oauthIn.useDcr !== false,
      issuer: String(oauthIn.issuer || '').trim().slice(0, 300),
      // Ha a beépített Google kliens elérhető, a felhasználó kérheti, hogy mégis a sajátját használja.
      useOwnClient: oauthIn.useOwnClient === true
    },
    // Melyik beépített OAuth klienssel tud bejelentkezni ('google' vagy ''), a katalógusból.
    builtinClient: String(input.builtinClient || '').trim().slice(0, 20),
    apiKeyHeader: String(input.apiKeyHeader || 'Authorization').trim().slice(0, 80) || 'Authorization',
    apiKeyPrefix: input.apiKeyPrefix === undefined ? 'Bearer ' : String(input.apiKeyPrefix).slice(0, 40),
    catalogId: String(input.catalogId || '').slice(0, 120),
    connectorId: String(input.connectorId || '').slice(0, 120),
    enabled: input.enabled !== false,
    createdAt: input.createdAt || now(),
    updatedAt: now()
  };
}

function getServer(id) { return servers.find((s) => s.id === id) || null; }

function slug(text) {
  return String(text || 'server').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 18) || 'server';
}

function fullToolName(server, toolName) {
  const raw = `mcp__${slug(server.name)}_${String(server.id).slice(-4)}__${String(toolName).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  return raw.slice(0, 64);
}

function rt(id) {
  if (!runtime.has(id)) runtime.set(id, { status: 'disconnected', error: null, client: null, transport: null, tools: [], logs: [], connecting: null });
  return runtime.get(id);
}

/* Melyik beépített OAuth kliens illik a szerverhez ('google' vagy '').
   A 0.3.7 előtt mentett Google-os Connectoroknál a builtinClient mező még üres, ezért
   az URL-ből is felismerjük: oauth + *.googleapis.com végpont → Google kliens. */
function builtinKindOf(server) {
  if (!server) return '';
  if (server.builtinClient === 'google') return 'google';
  if (server.builtinClient) return server.builtinClient;
  if (server.authType !== 'oauth' || !server.url) return '';
  try {
    const host = new URL(String(server.url)).hostname.toLowerCase();
    if (host === 'googleapis.com' || host.endsWith('.googleapis.com')) return 'google';
  } catch (_) { /* érvénytelen URL */ }
  return '';
}

/* A szerverhez elérhető beépített OAuth kliens (jelenleg a Google), ha a buildbe bekerült. */
function builtinClientFor(server) {
  if (builtinKindOf(server) !== 'google') return null;
  return buildSecrets.googleMcpClient(); // { clientId, clientSecret, builtin: true } vagy null
}

/* Van-e beépített Google kliens ebben a buildben (a felület ebből tudja, kell-e saját kliens űrlap). */
function hasBuiltinGoogleClient() { return !!buildSecrets.googleMcpClient(); }

/* A beépített Google kliens azonosítója (nem titok) – a felület ezt mutathatja jelzésként. */
function builtinGoogleClientId() {
  const c = buildSecrets.googleMcpClient();
  return c ? c.clientId : '';
}

function authDescribe(s) {
  const builtinAvailable = !!builtinClientFor(s);
  if (!oauthMgr || s.transport === 'stdio') {
    return { hasClientSecret: false, hasApiKey: false, connected: false, hasToken: false, clientId: '', issuer: '', builtinClient: builtinKindOf(s), builtinAvailable: false, usingBuiltin: false, useOwnClient: !!(s.oauth && s.oauth.useOwnClient) };
  }
  const d = oauthMgr.describe(s.id);
  const sec = oauthMgr.getSecrets(s.id);
  return {
    hasClientSecret: !!sec.clientSecret,
    hasApiKey: !!sec.apiKey,
    hasToken: !!d.hasToken,
    hasRefresh: !!d.hasRefresh,
    connected: !!d.connected,
    clientId: d.clientId || s.oauth.clientId || '',
    issuer: d.issuer || '',
    expiresAt: d.expiresAt || 0,
    useDcr: s.oauth.useDcr !== false,
    builtinClient: builtinKindOf(s),
    builtinAvailable,
    usingBuiltin: !!d.builtinClient,
    useOwnClient: !!(s.oauth && s.oauth.useOwnClient)
  };
}

function publicServer(s) {
  const r = rt(s.id);
  return {
    id: s.id, name: s.name, transport: s.transport,
    command: s.command, args: s.args, env: s.env, url: s.url, headers: s.headers,
    authType: s.authType, oauth: { clientId: s.oauth.clientId, scope: s.oauth.scope, useDcr: s.oauth.useDcr, issuer: s.oauth.issuer, useOwnClient: !!s.oauth.useOwnClient },
    builtinClient: builtinKindOf(s),
    apiKeyHeader: s.apiKeyHeader, apiKeyPrefix: s.apiKeyPrefix,
    auth: authDescribe(s),
    catalogId: s.catalogId || '', connectorId: s.connectorId || '',
    enabled: s.enabled, createdAt: s.createdAt, updatedAt: s.updatedAt,
    status: r.status, error: r.error, logs: r.logs.slice(-6),
    tools: r.tools.map((t) => ({ name: t.name, fullName: fullToolName(s, t.name), description: t.description || '' }))
  };
}

function publicState() {
  return { servers: servers.map(publicServer), defaultsSeeded, encryption: oauthMgr ? oauthMgr.box.kind : '' };
}

function changed() {
  try { emitFn('mcp:changed', publicState()); } catch (_) { /* ignore */ }
}

/* A titkos tárolóban őrzött titkok (API-kulcs, saját kliens titok) kezelése. */
function secretsOf(id) { return oauthMgr ? oauthMgr.getSecrets(id) : {}; }
function setSecret(id, key, value) { if (oauthMgr) oauthMgr.setSecret(id, key, value); }

function applySecrets(server, patch = {}) {
  // A titkok nem az mcp.json-ba, hanem a titkosított tárolóba kerülnek.
  const oauthPatch = patch && patch.oauth && typeof patch.oauth === 'object' ? patch.oauth : null;
  if (oauthPatch && Object.prototype.hasOwnProperty.call(oauthPatch, 'clientSecret')) {
    const v = String(oauthPatch.clientSecret || '').trim();
    if (v) setSecret(server.id, 'clientSecret', v);
    else if (oauthPatch.clientSecret === '') { /* üres érték: a meglévő titok marad */ }
  }
  if (patch && Object.prototype.hasOwnProperty.call(patch, 'apiKey')) {
    const v = String(patch.apiKey || '').trim();
    if (v) setSecret(server.id, 'apiKey', v);
  }
  if (patch && patch.clearApiKey) setSecret(server.id, 'apiKey', '');
}

/* A kérés fejlécei: a felhasználó saját fejlécei + a hitelesítés (OAuth token vagy API-kulcs). */
async function requestHeaders(server, { forceRefresh = false } = {}) {
  const headers = { ...(server.headers || {}) };
  if (server.transport === 'stdio') return headers;
  if (server.authType === 'oauth') {
    const token = oauthMgr ? await oauthMgr.ensureAccessToken(server.id, { force: forceRefresh, server }) : null;
    if (!token) { const err = new Error('Bejelentkezés szükséges'); err.code = 'NEEDS_AUTH'; throw err; }
    headers.Authorization = `Bearer ${token}`;
  } else if (server.authType === 'apikey') {
    const key = (secretsOf(server.id).apiKey || '').trim();
    if (key) headers[server.apiKeyHeader || 'Authorization'] = `${server.apiKeyPrefix || ''}${key}`;
  }
  return headers;
}

function buildTransport(server, headers) {
  if (server.transport === 'stdio') {
    if (!server.command) throw new Error('Hiányzik az indító parancs (pl. npx vagy node).');
    const transport = new StdioClientTransport({
      command: server.command,
      args: server.args || [],
      env: { ...process.env, ...(server.env || {}) },
      stderr: 'pipe'
    });
    return transport;
  }
  if (!server.url) throw new Error('Hiányzik az MCP szerver URL-je.');
  const url = new URL(server.url);
  const opts = { requestInit: Object.keys(headers || {}).length ? { headers } : undefined };
  return server.transport === 'sse' ? new SSEClientTransport(url, opts) : new StreamableHTTPClientTransport(url, opts);
}

async function fetchTools(client) {
  const all = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const res = await client.listTools(cursor ? { cursor } : undefined, { timeout: 20000 });
    if (res && Array.isArray(res.tools)) all.push(...res.tools);
    if (!res || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return all;
}

function looksUnauthorized(err) {
  const text = `${(err && err.message) || ''} ${(err && err.code) || ''} ${(err && err.status) || ''}`;
  return /(^|\D)401(\D|$)|unauthorized/i.test(text);
}

async function connect(id) {
  const server = getServer(id);
  if (!server) throw new Error('Nincs ilyen MCP szerver.');
  const r = rt(id);
  if (r.connecting) return r.connecting;
  if (r.client && r.status === 'connected') return r;
  r.connecting = (async () => {
    await disconnect(id, { silent: true });
    r.status = 'connecting'; r.error = null; r.logs = [];
    changed();
    try {
      const headers = await requestHeaders(server);
      const transport = buildTransport(server, headers);
      const client = new Client({ name: 'TreeAI', version: '1.0.0' }, { capabilities: {} });
      let stderrTail = '';
      if (transport.stderr) {
        transport.stderr.on('data', (chunk) => {
          stderrTail = (stderrTail + chunk.toString()).slice(-1500);
          r.logs = stderrTail.split(/\r?\n/).filter(Boolean).slice(-6);
        });
      }
      client.onerror = (err) => { r.error = err && err.message ? err.message : String(err); };
      client.onclose = () => {
        if (r.client === client) {
          r.client = null; r.transport = null; r.tools = [];
          r.status = 'disconnected';
          changed();
        }
      };
      await client.connect(transport, { timeout: 25000 });
      r.client = client; r.transport = transport;
      r.tools = await fetchTools(client);
      r.status = 'connected'; r.error = null;
      try {
        const { ToolListChangedNotificationSchema } = require('@modelcontextprotocol/sdk/types.js');
        if (ToolListChangedNotificationSchema) {
          client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
            try { r.tools = await fetchTools(client); changed(); } catch (_) { /* ignore */ }
          });
        }
      } catch (_) { /* opcionális */ }
      changed();
      return r;
    } catch (err) {
      const detail = err && err.message ? err.message : String(err);
      r.client = null; r.transport = null; r.tools = [];
      if ((err && err.code === 'NEEDS_AUTH') || looksUnauthorized(err)) {
        r.status = 'needs-auth';
        r.error = 'Bejelentkezés szükséges';
      } else {
        r.status = 'error';
        r.error = detail + (r.logs.length ? `\n${r.logs.join('\n')}` : '');
      }
      changed();
      throw err;
    } finally {
      r.connecting = null;
    }
  })();
  return r.connecting;
}

async function disconnect(id, { silent = false } = {}) {
  const r = runtime.get(id);
  if (!r) return;
  const client = r.client;
  r.client = null; r.transport = null; r.tools = [];
  if (r.status === 'connected' || r.status === 'connecting') r.status = 'disconnected';
  try { if (client) await Promise.race([client.close(), new Promise((res) => setTimeout(res, 1500))]); } catch (_) { /* ignore */ }
  if (!silent) changed();
}

/* ------------------------------ OAuth bejelentkezés ------------------------------ */
async function defaultOpenExternal(url) {
  try {
    const { shell } = require('electron');
    await shell.openExternal(url);
    return true;
  } catch (_) {
    const { spawn } = require('child_process');
    const cmd = process.platform === 'win32' ? 'cmd' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
}

async function login(id, { onAuthUrl = null, openExternal = null } = {}) {
  const server = getServer(id);
  if (!server) throw new Error('Nincs ilyen MCP szerver.');
  if (server.transport === 'stdio') throw new Error('A helyi (stdio) szerverekhez nem kell bejelentkezés.');
  if (!oauthMgr) throw new Error('A titkosított tároló még nem áll kész.');
  await disconnect(id, { silent: true });
  const r = rt(id);
  r.status = 'connecting'; r.error = null; changed();
  try {
    // A saját kliens titka a titkosított tárolóban van (nem az mcp.json-ban), ezért a bejelentkezéshez
    // átadjuk a szerver egy másolatának – az mcp.json-ba semmi nem kerül vissza.
    const vault = secretsOf(server.id);
    const oauthForLogin = { ...(server.oauth || {}), clientSecret: (server.oauth && server.oauth.clientSecret) || vault.clientSecret || '' };
    // A kért scope-ok a katalógusbejegyzésből jönnek, ha a szerveren nincs külön megadva.
    if (!oauthForLogin.scope && server.connectorId) {
      try {
        const fromCatalog = connectors.toServerInput(server.connectorId);
        if (fromCatalog.oauth && fromCatalog.oauth.scope) oauthForLogin.scope = fromCatalog.oauth.scope;
      } catch (_) { /* a connector kimaradt a katalógusból: marad az üres scope */ }
    }
    // Beépített Google kliens: ha a buildben megvan, és a felhasználó nem kért sajátot, automatikusan azt használjuk.
    const builtin = (!oauthForLogin.useOwnClient) ? builtinClientFor(server) : null;
    if (builtin) {
      oauthForLogin.clientId = builtin.clientId;
      oauthForLogin.clientSecret = builtin.clientSecret;
      oauthForLogin.useDcr = false;
      oauthForLogin.builtin = true;
    }
    const serverForLogin = { ...server, oauth: oauthForLogin };
    const res = await oauthMgr.login(serverForLogin, { onAuthUrl, openExternal: openExternal || oauthMgr.openExternal || defaultOpenExternal });
    try { await connect(id); } catch (_) { /* a connect beállítja a részletes állapotot */ }
    return { ok: true, ...res, server: publicServer(server), state: publicState() };
  } catch (err) {
    r.status = err && err.code === 'cancelled' ? 'disconnected' : (err && err.code === 'access-denied' ? 'needs-auth' : 'error');
    r.error = (err && err.message) || String(err);
    changed();
    throw err;
  }
}

function cancelLogin(id) {
  const ok = oauthMgr ? oauthMgr.cancelLogin(id) : false;
  const r = runtime.get(id);
  if (r && r.status === 'connecting') { r.status = 'disconnected'; r.error = null; changed(); }
  return ok;
}

async function logout(id) {
  const server = getServer(id);
  if (!server) throw new Error('Nincs ilyen MCP szerver.');
  await disconnect(id, { silent: true });
  if (oauthMgr) oauthMgr.logout(id);
  const r = rt(id);
  r.status = server.authType === 'oauth' ? 'needs-auth' : 'disconnected';
  r.error = server.authType === 'oauth' ? 'Bejelentkezés szükséges' : null;
  changed();
  return { ok: true, state: publicState() };
}

/* --------------------------------- Szerver CRUD --------------------------------- */
async function addServer(input) {
  const server = normalizeServer(input);
  servers.push(server);
  applySecrets(server, input);
  save();
  changed();
  if (server.enabled) connect(server.id).catch(() => {});
  return publicServer(server);
}

async function updateServer(id, patch = {}) {
  const server = getServer(id);
  if (!server) throw new Error('Nincs ilyen MCP szerver.');
  const wasEnabled = server.enabled;
  const merged = normalizeServer({ ...server, ...patch, id: server.id, createdAt: server.createdAt, oauth: { ...server.oauth, ...(patch.oauth || {}) } });
  Object.assign(server, merged);
  applySecrets(server, patch);
  save();
  await disconnect(id, { silent: true });
  changed();
  if (server.enabled) connect(server.id).catch(() => {});
  else if (wasEnabled) changed();
  return publicServer(server);
}

async function deleteServer(id) {
  const idx = servers.findIndex((s) => s.id === id);
  if (idx < 0) throw new Error('Nincs ilyen MCP szerver.');
  await disconnect(id, { silent: true });
  servers.splice(idx, 1);
  runtime.delete(id);
  if (oauthMgr) oauthMgr.clearEntry(id);
  save();
  changed();
  return { ok: true };
}

function getOpenAITools() {
  const out = [];
  for (const s of servers) {
    if (!s.enabled) continue;
    const r = rt(s.id);
    if (r.status !== 'connected' || !r.client) continue;
    for (const t of r.tools) {
      const full = fullToolName(s, t.name);
      const schema = t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} };
      const description = `[MCP: ${s.name}] ${t.description || t.title || t.name}`.slice(0, 900);
      out.push({
        type: 'function',
        function: {
          name: full,
          description,
          parameters: { type: 'object', ...schema }
        }
      });
    }
  }
  return out;
}

function findTool(fullName) {
  for (const s of servers) {
    if (!s.enabled) continue;
    const r = rt(s.id);
    if (r.status !== 'connected') continue;
    for (const t of r.tools) {
      if (fullToolName(s, t.name) === fullName) return { server: s, tool: t, runtime: r };
    }
  }
  return null;
}

function formatCallResult(res) {
  if (!res) return '(Az MCP szerver üres választ adott.)';
  const parts = [];
  if (Array.isArray(res.content)) {
    for (const c of res.content) {
      if (!c) continue;
      if (c.type === 'text') parts.push(c.text || '');
      else if (c.type === 'image') parts.push(`[kép: ${c.mimeType || 'image'}, ${c.data ? Math.round(c.data.length * 0.75) : 0} byte]`);
      else if (c.type === 'audio') parts.push(`[hang: ${c.mimeType || 'audio'}]`);
      else if (c.type === 'resource' && c.resource) {
        if (c.resource.text) parts.push(c.resource.text);
        else parts.push(`[erőforrás: ${c.resource.uri || ''}]`);
      } else if (c.type === 'resource_link') parts.push(`[hivatkozás: ${c.name || ''} ${c.uri || ''}]`);
      else parts.push(JSON.stringify(c));
    }
  }
  if (!parts.length && res.structuredContent !== undefined) parts.push(JSON.stringify(res.structuredContent, null, 2));
  if (!parts.length && res.toolResult !== undefined) parts.push(JSON.stringify(res.toolResult));
  let text = parts.join('\n').trim() || '(üres válasz)';
  if (res.isError) text = `MCP hiba: ${text}`;
  return text;
}

async function callTool(fullName, args = {}) {
  const found = findTool(fullName);
  if (!found) throw new Error(`Az MCP eszköz nem érhető el: ${fullName}`);
  const { server, tool, runtime: r } = found;
  try {
    const res = await r.client.callTool({ name: tool.name, arguments: args && typeof args === 'object' ? args : {} }, undefined, { timeout: 180000 });
    return formatCallResult(res);
  } catch (err) {
    // Lejárt hozzáférési token: csendes frissítés, újracsatlakozás, egy újrapróbálás.
    if (looksUnauthorized(err) && server.authType === 'oauth') {
      try {
        const token = await oauthMgr.ensureAccessToken(server.id, { force: true, server });
        if (!token) { r.status = 'needs-auth'; r.error = 'Bejelentkezés szükséges'; changed(); throw new Error('Bejelentkezés szükséges – a kapcsolat lejárt.'); }
        await disconnect(server.id, { silent: true });
        await connect(server.id);
        const again = findTool(fullName);
        if (!again) throw new Error('Az MCP szerver a frissítés után nem érhető el.');
        const res2 = await again.runtime.client.callTool({ name: again.tool.name, arguments: args && typeof args === 'object' ? args : {} }, undefined, { timeout: 180000 });
        return formatCallResult(res2);
      } catch (inner) {
        if (/Bejelentkezés szükséges/.test(inner.message || '')) throw inner;
      }
    }
    throw err;
  }
}

function getServerByToolName(fullName) {
  const found = findTool(fullName);
  return found ? { server: found.server, tool: found.tool } : null;
}

async function shutdown() {
  for (const s of servers) { try { await disconnect(s.id, { silent: true }); } catch (_) { /* ignore */ } }
}

/* 0.3.8: beállítás-szinkron – a szerverek és a titkos tárolóban lévő tokenek/kulcsok exportja/importja.
 * A titkok (kliens titok, API-kulcs, hozzáférési/frissítő token) a titkosított tárolóban vannak,
 * innen nyíltan kerülnek a hívó (settings-sync) kezébe, ami a szinkronkóddal titkosítva küldi tovább. */
function exportConfig() {
  const secrets = {};
  if (oauthMgr) for (const s of servers) { try { const e = oauthMgr.getEntry(s.id); if (e) secrets[s.id] = e; } catch (_) { /* ignore */ } }
  return { v: 1, servers: servers.map((s) => ({ ...s })), secrets };
}
function importConfig(cfg = {}) {
  let changed = 0;
  for (const s of Array.isArray(cfg && cfg.servers) ? cfg.servers : []) {
    if (!s || !s.id) continue;
    const norm = normalizeServer(s);
    const i = servers.findIndex((x) => x.id === norm.id);
    if (i >= 0) servers[i] = norm; else servers.push(norm);
    changed++;
  }
  if (changed) save();
  if (oauthMgr && cfg && cfg.secrets && typeof cfg.secrets === 'object') {
    for (const [id, entry] of Object.entries(cfg.secrets)) {
      if (!entry || typeof entry !== 'object') continue;
      try {
        // 0.5.1: ha a helyi bejegyzés frissebb tokent tart (pl. közben frissült), nem írjuk felül a régivel.
        const cur = oauthMgr.getEntry(id);
        const score = (e) => { const t = e && e.token ? (Number(e.token.expires_at) || Date.parse(String(e.token.obtained_at || '')) || 0) : 0; return Number(t) || 0; };
        if (cur && score(cur) > score(entry)) continue;
        if (cur && cur.token && cur.token.access_token && !(entry.token && entry.token.access_token)) continue;
        oauthMgr.setEntry(id, entry);
      } catch (_) { /* ignore */ }
    }
  }
  return changed;
}
/* 0.5.1 – a titkosított „mcpauth” szinkronhoz: a bejegyzések időbélyeggel, és a másik eszközről
 * érkező bejegyzés beírása (a tokenek a titkosított csomagban utaznak, itt a titkos tárolóba kerülnek). */
/* A szinkron kulcsa: connectornál „mcp-<connectorId>” – ugyanaz, mint a telefonon (McpOAuth.syncKey),
 * így a laptop és a telefon ugyanabban a dokumentumban tartja ugyanannak a connectorak a tokenjét.
 * Saját (nem connectoros) szervernél a szerver azonosítója marad. */
function oauthSyncKey(server) { return server && server.connectorId ? 'mcp-' + server.connectorId : (server ? server.id : ''); }
function serverForSyncKey(key) {
  return servers.find((s) => oauthSyncKey(s) === key) || servers.find((s) => s.id === key) || null;
}
function oauthList() {
  try {
    if (!oauthMgr) return [];
    const seen = new Set();
    const out = [];
    for (const r of oauthMgr.listSync()) {
      const s = servers.find((x) => x.id === r.id);
      const key = s && s.connectorId ? 'mcp-' + s.connectorId : r.id;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id: key, updatedAt: r.updatedAt, data: r.data });
    }
    return out;
  } catch (_) { return []; }
}
function oauthImport(key, entry, updatedAt) {
  if (!oauthMgr || !key || !entry) return false;
  try {
    const s = serverForSyncKey(String(key));
    const serverId = s ? s.id : String(key);
    const ok = oauthMgr.importEntry(serverId, entry, updatedAt);
    if (ok) { try { const r = rt(serverId); if (r && r.status === 'needs-auth') { r.status = 'disconnected'; r.error = null; } } catch (_) { /* ignore */ } changed(); }
    return ok;
  } catch (_) { return false; }
}
function oauthRemove(key) {
  if (!oauthMgr || !key) return false;
  try {
    const s = serverForSyncKey(String(key));
    const ok = oauthMgr.removeEntry(s ? s.id : String(key));
    if (ok) changed();
    return ok;
  } catch (_) { return false; }
}
module.exports = {
  init, load, list: () => servers.map(publicServer), publicState, DEFAULT_PLAYWRIGHT_ID, exportConfig, importConfig,
  oauthList, oauthImport, oauthRemove, oauthManager: () => oauthMgr,
  seedDefaults: seedDefaultsOnce,
  addServer, updateServer, deleteServer, connect, disconnect, reconnect: (id) => connect(id),
  login, logout, cancelLogin,
  hasBuiltinGoogleClient, builtinGoogleClientId, builtinClientFor, builtinKindOf,
  getOpenAITools, callTool, getServerByToolName, shutdown
};
