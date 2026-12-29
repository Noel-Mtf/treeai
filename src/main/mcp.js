'use strict';
/*
 * TreeAI – MCP (Model Context Protocol) kliens
 * --------------------------------------------
 * Valódi MCP szervereket kezel a hivatalos @modelcontextprotocol/sdk klienssel:
 *   - stdio: helyi folyamat (pl. npx -y @modelcontextprotocol/server-filesystem ...)
 *   - http : Streamable HTTP végpont
 *   - sse  : régi SSE végpont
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

const DEFAULT_PLAYWRIGHT_ID = 'io.github.microsoft/playwright-mcp';

let dataFile = null;
let defaultsSeeded = false;
let emitFn = () => {};
let seq = 0;
const servers = []; // { id, name, transport, command, args, env, url, headers, enabled, createdAt, updatedAt }
const runtime = new Map(); // id -> { status, error, client, transport, tools, connecting, logs }

function now() { return new Date().toISOString(); }
function uid() { return `mcp_${Date.now().toString(36)}_${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

function init({ dataDir, emit, seedDefaults = true, autoConnect = true } = {}) {
  if (typeof emit === 'function') emitFn = emit;
  dataFile = path.join(dataDir, 'mcp.json');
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
    fs.writeFileSync(dataFile, JSON.stringify({ version: 1, defaultsSeeded, servers }, null, 2), 'utf8');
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
  return {
    id: input.id || uid(),
    name: String(input.name || 'Névtelen MCP szerver').trim().slice(0, 60),
    transport,
    command: transport === 'stdio' ? String(input.command || '').trim() : '',
    args: transport === 'stdio' ? args.map(String) : [],
    env: cleanEnv(input.env),
    url: transport === 'stdio' ? '' : String(input.url || '').trim(),
    headers: cleanEnv(input.headers),
    catalogId: String(input.catalogId || '').slice(0, 120),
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

function publicServer(s) {
  const r = rt(s.id);
  return {
    id: s.id, name: s.name, transport: s.transport,
    command: s.command, args: s.args, env: s.env, url: s.url, headers: s.headers,
    catalogId: s.catalogId || '',
    enabled: s.enabled, createdAt: s.createdAt, updatedAt: s.updatedAt,
    status: r.status, error: r.error, logs: r.logs.slice(-6),
    tools: r.tools.map((t) => ({ name: t.name, fullName: fullToolName(s, t.name), description: t.description || '' }))
  };
}

function publicState() {
  return { servers: servers.map(publicServer), defaultsSeeded };
}

function changed() {
  try { emitFn('mcp:changed', publicState()); } catch (_) { /* ignore */ }
}

function buildTransport(server) {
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
  const opts = { requestInit: Object.keys(server.headers || {}).length ? { headers: server.headers } : undefined };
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
      const transport = buildTransport(server);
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
      r.status = 'error';
      r.error = detail + (r.logs.length ? `\n${r.logs.join('\n')}` : '');
      r.client = null; r.transport = null; r.tools = [];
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

async function addServer(input) {
  const server = normalizeServer(input);
  servers.push(server);
  save();
  changed();
  if (server.enabled) connect(server.id).catch(() => {});
  return publicServer(server);
}

async function updateServer(id, patch = {}) {
  const server = getServer(id);
  if (!server) throw new Error('Nincs ilyen MCP szerver.');
  const wasEnabled = server.enabled;
  const merged = normalizeServer({ ...server, ...patch, id: server.id, createdAt: server.createdAt });
  Object.assign(server, merged);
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
  const res = await r.client.callTool({ name: tool.name, arguments: args && typeof args === 'object' ? args : {} }, undefined, { timeout: 180000 });
  return formatCallResult(res);
}

function getServerByToolName(fullName) {
  const found = findTool(fullName);
  return found ? { server: found.server, tool: found.tool } : null;
}

async function shutdown() {
  for (const s of servers) { try { await disconnect(s.id, { silent: true }); } catch (_) { /* ignore */ } }
}

module.exports = {
  init, load, list: () => servers.map(publicServer), publicState, DEFAULT_PLAYWRIGHT_ID,
  seedDefaults: seedDefaultsOnce,
  addServer, updateServer, deleteServer, connect, disconnect, reconnect: (id) => connect(id),
  getOpenAITools, callTool, getServerByToolName, shutdown
};
