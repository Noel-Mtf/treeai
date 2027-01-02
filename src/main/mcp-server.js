'use strict';
/*
 * TreeAI 0.4.0 – MCP-szerver mód.
 *
 * A TreeAI saját eszközeit (fájlok, képernyő, távoli elérés, előnézet, jegyzetek, web stb.)
 * külső MCP-kliensekből (pl. Claude Desktop, Claude Code, Cursor) is elérhetővé teszi:
 *   - HTTP (Streamable HTTP) mód: 127.0.0.1:<port>/mcp, Bearer tokennel védve;
 *   - stdio mód: a scripts/treeai-mcp-stdio.js híd (a <dataDir>/mcp/ mappába másolva),
 *     ami ugyanerre a helyi HTTP végpontra továbbítja a kéréseket.
 *
 * Biztonság:
 *   - csak a 127.0.0.1-en figyel, és csak érvényes tokennel fogad kérést;
 *   - csak engedélyezett eszközök érhetők el (biztonságos / engedélykéréses / a saját
 *     engedélykérését használó lista); a titkokat és a fizetést kezelő eszközök kimaradnak;
 *   - a kockázatos eszközöknél a TreeAI a megszokott jóváhagyó ablakban engedélyt kér
 *     (a kártyán látszik, hogy külső MCP-kliens kérte, és mi a művelet).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const vault = require('./vault');
const tools = require('./tools');

const DEFAULT_PORT = 47810;
const TOKEN_BLOB = 'mcp.serverToken';
const MAX_BODY = 8 * 1024 * 1024;

/* ---------------------------- eszköz-politika --------------------------- */
/* Biztonságos: csak olvas, keres, számol, helyi előnézet – nem kér engedélyt. */
const SAFE_TOOLS = [
  'list_files', 'read_file', 'search_files', 'ocr_file', 'list_archive',
  'note_search', 'note_read', 'memory_list', 'task_list', 'job_list', 'job_status',
  'macro_list', 'undo_list', 'watch_list', 'kb_search', 'fk_list', 'fk_read',
  'editor_list', 'editor_read', 'web_search', 'web_fetch', 'weather_forecast',
  'route_plan', 'fx_rates', 'make_chart', 'shop_search', 'shop_product',
  'list_projects', 'list_project_files', 'preview_file', 'preview_project',
  'list_pages', 'tree_docs_list', 'tree_docs_get', 'tree_slides_list', 'tree_slides_get',
  'list_games', 'preview_game',
  'list_3d', 'preview_3d',
  'list_apps', 'team_board',
  // 0.5.0: a felhőszinkron állapota (titkot nem olvas).
  'sync_status',
  // 0.6.0: PDF olvasás, keresés, OCR (nem ír fájlt).
  'pdf_open', 'pdf_search', 'pdf_ocr',
  // 0.6.1: helyesírás-ellenőrzés és elválasztás (csak olvas, nem ír fájlt).
  'doc_spell'
];
/* Kockázatos: a TreeAI az MCP-kapu előtt engedélyt kér a felhasználótól. */
const GATED_TOOLS = [
  'write_file', 'delete_file', 'import_file', 'media_transcribe', 'image_edit', 'pdf_edit',
  'extract_archive', 'add_to_archive', 'delete_from_archive', 'edit_in_archive',
  'note_create', 'note_update', 'memory_add', 'memory_update', 'memory_remove',
  'task_create', 'task_update', 'handoff_task', 'message_agent', 'share_page', 'delegate_task',
  'fk_write', 'editor_edit', 'editor_write', 'editor_save', 'send_message', 'get_location',
  'job_start', 'job_cancel', 'job_resume', 'macro_run', 'macro_record_start', 'macro_record_stop', 'macro_delete',
  'undo_last', 'watch_add', 'watch_remove', 'watch_toggle',
  'remote_screen', 'remote_click', 'remote_swipe', 'remote_key', 'remote_type', 'remote_app',
  'remote_push_file', 'remote_pull_file', 'remote_ctl_start', 'remote_ctl_stop',
  'regenerate_image', 'generate_image', 'open_project', 'open_file',
  'create_page', 'update_page', 'publish_page', 'unpublish_page', 'delete_page',
  'tree_docs_create', 'tree_docs_edit', 'tree_docs_ai', 'tree_docs_export', 'tree_docs_publish', 'tree_docs_unpublish', 'tree_docs_template',
  'tree_slides_create', 'tree_slides_edit', 'tree_slides_ai', 'tree_slides_export', 'tree_slides_publish', 'tree_slides_unpublish', 'tree_slides_template',
  'create_game', 'update_game', 'rebuild_game', 'publish_game', 'unpublish_game', 'delete_game',
  'create_3d', 'update_3d', 'export_3d', 'publish_3d', 'unpublish_3d', 'delete_3d',
  'create_app', 'update_app', 'build_app', 'install_app', 'publish_app', 'unpublish_app', 'delete_app',
  'ios_status', 'ios_download', 'ios_xtool', 'ios_github',
  'team_add_task', 'team_assign', 'team_run', 'team_remove_task',
  // 0.4.9: a beépített böngésző adatai (külső MCP-kliensből csak a felhasználó engedélyével).
  'browser_history', 'browser_bookmarks', 'browser_settings', 'browser_passwords',
  // 0.5.0: szinkron indítása külső MCP-kliensből – csak a felhasználó engedélyével.
  'sync_now',
  // 0.6.0: PDF szerkesztés/mentés és az univerzális formátumkonvertálás (fájlt ír).
  'pdf_edit_file', 'pdf_save', 'pdf_convert', 'convert_file', 'pdf_batch', 'pdf_sync', 'collab_share'
];
/* Ezek az eszközök maguk is kérnek engedélyt a felhasználótól (a saját kártyájukkal). */
const SELF_GATED_TOOLS = ['screen_screenshot', 'screen_click', 'screen_type', 'screen_key'];
/* Ezek a parancsok „ne kérdezz újra” emlékezetet használnak, ezért külső kliensnél
 * a saját engedélykérésük kimaradhatna – náluk az MCP-kapu mindig kérdez, a belső
 * engedélykérést pedig (miután a felhasználó a kapun már jóváhagyta ugyanazt) átengedi. */
const GATE_THEN_PASS_TOOLS = ['run_shell', 'open_app'];
/* Szándékosan nem érhető el külső kliensből: titkok, fizetés, kosár, a saját böngésző. */
const EXCLUDED_TOOLS = [
  'browser', 'request_secret', 'fill_secret', 'list_secrets',
  'basket_add', 'basket_update', 'basket_remove', 'basket_show', 'basket_clear',
  'shop_profile', 'shop_setup', 'shop_checkout'
];
const SAFE = new Set(SAFE_TOOLS);
const GATED = new Set(GATED_TOOLS);
const SELF = new Set(SELF_GATED_TOOLS);
const PASS = new Set(GATE_THEN_PASS_TOOLS);
const EXCLUDED = new Set(EXCLUDED_TOOLS);

/** Egy eszköz hozzáférése külső MCP-kliensből: 'safe' | 'gated' | 'self' | 'pass' | null. */
function policyOf(name) {
  if (EXCLUDED.has(name)) return null;
  if (SAFE.has(name)) return 'safe';
  if (GATED.has(name)) return 'gated';
  if (SELF.has(name)) return 'self';
  if (PASS.has(name)) return 'pass';
  return null;
}

let S = {
  ctx: null, server: null, running: false, port: 0, lastError: '', startedAt: 0,
  clientName: '', stats: { calls: 0, approved: 0, denied: 0, errors: 0 }, log: []
};

function settings() {
  const s = store.getSettings().mcpServer || {};
  return { enabled: !!s.enabled, port: Number(s.port) || DEFAULT_PORT };
}
function infoDir() { return path.join(S.ctx.dataDir, 'mcp'); }
function infoFile() { return path.join(infoDir(), 'server.json'); }
function bridgeFile() { return path.join(infoDir(), 'treeai-mcp-stdio.js'); }
function bridgeSource() { return path.join(__dirname, '..', '..', 'scripts', 'treeai-mcp-stdio.js'); }
/** A stdio hidat a saját adatmappába másolja (a kliens ezt a fájlt indítja). */
function ensureBridge() {
  try {
    fs.mkdirSync(infoDir(), { recursive: true });
    if (fs.existsSync(bridgeSource())) fs.copyFileSync(bridgeSource(), bridgeFile());
  } catch (_) { /* ignore */ }
  return fs.existsSync(bridgeFile());
}
function bridgePath() { return bridgeFile(); }
function dataDir() { return (S.ctx && S.ctx.dataDir) || ''; }

function getToken(create = true) {
  let t = '';
  try { t = vault.getBlob(TOKEN_BLOB) || ''; } catch (_) { t = ''; }
  if (!t && create) {
    t = crypto.randomBytes(24).toString('hex');
    try { vault.setBlob(TOKEN_BLOB, t); } catch (_) { /* ignore */ }
  }
  return t;
}
function newToken() {
  const t = crypto.randomBytes(24).toString('hex');
  try { vault.setBlob(TOKEN_BLOB, t); } catch (_) { /* ignore */ }
  writeInfoFile();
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
  try { if (S.ctx && typeof S.ctx.emit === 'function') S.ctx.emit('mcpsrv:changed', lightStatus()); } catch (_) { /* ignore */ }
}
function lightStatus() {
  return { enabled: settings().enabled, running: S.running, port: S.port || settings().port, stats: { ...S.stats } };
}
function logEntry(entry) {
  S.log.push(entry);
  if (S.log.length > 40) S.log.splice(0, S.log.length - 40);
  emitChanged();
}

function writeInfoFile() {
  try {
    if (!S.running) return;
    fs.mkdirSync(infoDir(), { recursive: true });
    const info = { app: 'TreeAI', port: S.port, url: `http://127.0.0.1:${S.port}/mcp`, token: getToken(), pid: process.pid, version: (S.ctx && S.ctx.version) || '', updatedAt: new Date().toISOString() };
    fs.writeFileSync(infoFile(), JSON.stringify(info, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch (err) { S.lastError = err.message || String(err); }
}
function removeInfoFile() {
  try { if (fs.existsSync(infoFile())) fs.unlinkSync(infoFile()); } catch (_) { /* ignore */ }
}

/* ------------------------------ leírások -------------------------------- */
function clip(s, n = 300) {
  const t = String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}
const SUMMARIES = {
  write_file: (a) => `Fájl írása: ${a.path || ''}`,
  delete_file: (a) => `Fájl törlése: ${a.path || ''}`,
  import_file: (a) => `Fájl másolása a munkaterületre: ${a.path || ''}`,
  image_edit: (a) => `Kép szerkesztése: ${a.path || ''}`,
  pdf_edit: (a) => `PDF szerkesztése: ${a.path || ''}`,
  extract_archive: (a) => `Archívum kibontása: ${a.path || ''}`,
  add_to_archive: (a) => `Fájl hozzáadása az archívumhoz: ${a.path || ''}`,
  delete_from_archive: (a) => `Bejegyzés törlése az archívumból: ${a.path || ''}`,
  edit_in_archive: (a) => `Fájl szerkesztése az archívumban: ${a.path || ''}`,
  run_shell: (a) => `Parancs futtatása: ${a.command || ''}`,
  open_app: (a) => `Megnyitás a gépen: ${a.target || ''}`,
  generate_image: (a) => `Kép generálása: ${clip(a.prompt || '', 120)}`,
  regenerate_image: (a) => `Kép átgenerálása: ${clip(a.prompt || a.instruction || '', 120)}`,
  note_create: (a) => `Új jegyzet: ${clip(a.title || '', 80)}`,
  note_update: (a) => `Jegyzet módosítása: ${clip(a.title || a.id || '', 80)}`,
  fk_write: (a) => `Fájltudás írása: ${clip(a.name || a.path || '', 80)}`,
  editor_write: (a) => `Szerkesztő dokumentum: ${clip(a.name || '', 80)}`,
  editor_edit: (a) => `Szerkesztő dokumentum módosítása: ${clip(a.name || a.id || '', 80)}`,
  editor_save: (a) => `Szerkesztő dokumentum mentése: ${clip(a.name || a.id || '', 80)}`,
  remote_click: (a) => `Távoli kattintás (${a.deviceId || 'telefon'})`,
  remote_type: (a) => `Távoli gépelés (${a.deviceId || 'telefon'}): ${clip(a.text || '', 80)}`,
  remote_app: (a) => `Távoli alkalmazás megnyitása: ${clip(a.package || a.app || '', 60)}`,
  remote_push_file: (a) => `Fájl küldése a távoli eszközre: ${clip(a.path || a.name || '', 80)}`,
  remote_pull_file: (a) => `Fájl húzása a távoli eszközről: ${clip(a.path || '', 80)}`,
  send_message: (a) => `Üzenet küldése csatornára: ${clip(a.text || a.message || '', 100)}`,
  get_location: () => 'A pontos helyzet lekérése',
  share_page: (a) => `Megosztás: ${clip(a.url || a.title || '', 100)}`,
  message_agent: (a) => `Üzenet egy másik ügynöknek: ${clip(a.text || a.message || '', 100)}`,
  delegate_task: (a) => `Feladat átadása: ${clip(a.task || a.title || '', 100)}`,
  job_start: (a) => `Háttérfeladat indítása: ${clip(a.title || a.task || a.prompt || '', 100)}`,
  macro_run: (a) => `Makró futtatása: ${clip(a.name || a.id || '', 80)}`,
  undo_last: () => 'Az utolsó művelet visszavonása',
  watch_add: (a) => `Mappafigyelő hozzáadása: ${clip(a.path || '', 80)}`
};
function describeCall(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const fn = SUMMARIES[name];
  const line = fn ? fn(a) : name;
  let argText = '';
  try { argText = clip(JSON.stringify(a), 420); } catch (_) { argText = ''; }
  return { line, args: argText };
}

/* ------------------------------ eszközlista ----------------------------- */
let cachedList = null;
function exposedTools() {
  if (cachedList) return cachedList;
  const out = [];
  for (const t of tools.ALL_TOOLS) {
    const f = t && t.function;
    if (!f) continue;
    const pol = policyOf(f.name);
    if (!pol) continue;
    out.push({
      name: f.name,
      description: f.description || '',
      inputSchema: f.parameters || { type: 'object', properties: {} },
      annotations: {
        title: f.name,
        readOnlyHint: pol === 'safe',
        destructiveHint: pol !== 'safe',
        idempotentHint: pol === 'safe',
        openWorldHint: false
      }
    });
  }
  cachedList = out;
  return out;
}

/* ------------------------------ eszköz hívás ---------------------------- */
function mcpAgent() {
  const bit = store.getAgent('bit') || store.listAgents().find((a) => a.kind === 'bit') || store.listAgents()[0];
  // A TreeBit munkaterületén dolgozunk, de a külső kliens a teljes (engedélyhez kötött) eszközkészletet kapja.
  return { ...bit, capabilities: { ...(bit.capabilities || {}), files: true, notes: true, memory: true, web: true, knowledge: true, shell: true, collaboration: true, screen: true } };
}

function stripMarks(text) {
  let t = String(text === null || text === undefined ? '' : text);
  const ci = t.indexOf(tools.CARD_MARK);
  if (ci >= 0) t = t.slice(0, ci);
  const ui = t.indexOf(tools.UNDO_MARK);
  if (ui >= 0) t = t.slice(0, ui);
  return t;
}

async function callTool(name, rawArgs) {
  const started = Date.now();
  const client = S.clientName || 'külső MCP-kliens';
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const pol = policyOf(name);
  const fail = (text, decision) => {
    S.stats.calls++; if (decision === 'denied') S.stats.denied++; else S.stats.errors++;
    logEntry({ at: Date.now(), tool: name, client, decision, ms: Date.now() - started, note: clip(text, 160) });
    return { content: [{ type: 'text', text }], isError: true };
  };
  if (!pol) return fail(`Hiba: ez az eszköz külső MCP-kliensből nem érhető el: ${name}`, 'error');
  if (!tools.TOOL_NAMES.has(name)) return fail(`Hiba: ismeretlen eszköz: ${name}`, 'error');

  const desc = describeCall(name, args);
  const gate = pol === 'gated' || pol === 'pass';
  if (gate) {
    let res = null;
    try {
      res = await S.ctx.requestApproval({
        kind: 'mcp',
        title: `Külső MCP-kliens: ${name}`,
        path: desc.line,
        detail: `${desc.args ? `Argumentumok: ${desc.args}. ` : ''}A kérést a(z) ${client} küldte a TreeAI MCP-szerverének. Jóváhagyás után a TreeAI végrehajtja az eszközt.`,
        requesterName: `Külső MCP-kliens (${client})`,
        requesterEmoji: '🔌'
      });
    } catch (err) { return fail(`Hiba: az engedélykérés nem sikerült: ${err.message || err}`, 'error'); }
    if (!res || !res.approved) {
      return fail('A felhasználó elutasította a műveletet. Ne próbáld újra engedély nélkül; kérj engedélyt, ha a felhasználó kéri.', 'denied');
    }
    S.stats.approved++;
  }

  // A belső engedélykérés (pl. munkaterületen kívüli írás) ugyanígy a külső klienst jelzi.
  const innerApproval = async (req) => {
    if (pol === 'pass') return { approved: true };
    return S.ctx.requestApproval({
      ...req,
      detail: `${req.detail || ''} (Külső MCP-kliens: ${client}.)`.trim(),
      requesterName: `Külső MCP-kliens (${client})`,
      requesterEmoji: '🔌'
    });
  };

  let executor;
  try {
    executor = tools.createExecutor({
      agent: mcpAgent(), conversation: null, group: null, runId: `mcp_${crypto.randomBytes(4).toString('hex')}`,
      emit: S.ctx.emit, rpc: async () => { throw new Error('Ez a művelet MCP-kliensből nem érhető el.'); },
      requestApproval: innerApproval,
      requestSecret: async () => ({ ok: false, error: 'Titokbekérés MCP-kliensből nem érhető el.' }),
      remote: S.ctx.remote || null,
      getActiveBrowserTarget: async () => null,
      fillSecretInPage: async () => ({ ok: false }),
      runScriptInPage: async () => ({ ok: false }),
      signal: null,
      runSubAgent: async () => 'Hiba: alügynök indítása MCP-kliensből nem érhető el.'
    });
  } catch (err) { return fail(`Hiba: az eszközkészlet nem indítható: ${err.message || err}`, 'error'); }

  let out;
  try { out = await executor.execute(name, args); }
  catch (err) { return fail(`Hiba: ${err.message || err}`, 'error'); }
  const text = stripMarks(out);
  const isError = /^Hiba:/.test(String(text || '').trim());
  S.stats.calls++; if (isError) S.stats.errors++;
  logEntry({ at: Date.now(), tool: name, client, decision: pol === 'safe' ? 'safe' : (pol === 'self' ? 'self' : 'approved'), ms: Date.now() - started, note: clip(String(text || '').split('\n')[0], 160) });
  return { content: [{ type: 'text', text: String(text || '') || '(nincs válasz)' }], isError };
}

/* ------------------------------ HTTP kiszolgáló ------------------------- */
function json(res, code, obj) {
  try {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  } catch (_) { try { res.end(); } catch (__) { /* ignore */ } }
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('A kérés túl nagy.')); try { req.destroy(); } catch (_) { /* ignore */ } return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function onRequest(req, res) {
  try {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const host = String(req.headers.host || '');
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return json(res, 403, { ok: false, error: 'Nem engedélyezett cím.' });
    if (req.method === 'GET' && (u.pathname === '/ping' || u.pathname === '/health')) {
      return json(res, 200, { ok: true, name: 'TreeAI', version: (S.ctx && S.ctx.version) || '', mcp: true, port: S.port });
    }
    const auth = String(req.headers.authorization || '');
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (!token || !safeEqual(token, getToken(false))) return json(res, 401, { ok: false, error: 'Hiányzó vagy hibás token.' });
    if (u.pathname !== '/mcp' && u.pathname !== '/') return json(res, 404, { ok: false, error: 'Ismeretlen végpont.' });
    if (req.method === 'GET') return json(res, 405, { ok: false, error: 'Ez a végpont nem kínál SSE-csatornát; használj POST kéréseket (Streamable HTTP).' });
    if (req.method === 'DELETE') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Csak POST kérés támogatott.' });

    let raw = '';
    try { raw = await readBody(req); } catch (err) { return json(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: err.message || 'A kérés túl nagy.' } }); }
    let body;
    try { body = JSON.parse(raw || '{}'); } catch (_) { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Hibás JSON.' } }); }

    const first = Array.isArray(body) ? body[0] : body;
    if (first && first.method === 'initialize') {
      const ci = first.params && first.params.clientInfo;
      if (ci && ci.name) S.clientName = clip(ci.name, 60);
      emitChanged();
    }

    const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
    const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
    const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
    const server = new Server({ name: 'treeai', version: (S.ctx && S.ctx.version) || '0.4.0' }, { capabilities: { tools: { listChanged: false } } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: exposedTools() }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const params = (request && request.params) || {};
      return callTool(String(params.name || ''), params.arguments || {});
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { try { transport.close(); } catch (_) { /* ignore */ } try { server.close(); } catch (_) { /* ignore */ } });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    try { S.lastError = err.message || String(err); } catch (_) { /* ignore */ }
    if (!res.headersSent) json(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: err.message || 'Belső hiba.' } });
    else { try { res.end(); } catch (_) { /* ignore */ } }
  }
}

/* --------------------------------- indulás ------------------------------- */
function start() {
  return new Promise((resolve) => {
    if (S.running && S.server) return resolve({ ok: true, running: true, port: S.port });
    const cfg = settings();
    if (!cfg.enabled) return resolve({ ok: false, error: 'Az MCP-szerver mód ki van kapcsolva.' });
    S.lastError = '';
    const srv = http.createServer((req, res) => { onRequest(req, res); });
    srv.on('error', (err) => {
      S.lastError = err.code === 'EADDRINUSE' ? `A(z) ${cfg.port} port már foglalt.` : (err.message || String(err));
      S.running = false; S.server = null;
      removeInfoFile();
      emitChanged();
      resolve({ ok: false, error: S.lastError });
    });
    srv.listen(cfg.port, '127.0.0.1', () => {
      S.server = srv; S.running = true; S.startedAt = Date.now();
      S.port = (srv.address() && srv.address().port) || cfg.port;
      S.lastError = '';
      getToken(true);
      try { ensureBridge(); } catch (err) { S.lastError = err.message || String(err); }
      writeInfoFile();
      emitChanged();
      resolve({ ok: true, running: true, port: S.port });
    });
  });
}

function stop() {
  return new Promise((resolve) => {
    removeInfoFile();
    const srv = S.server;
    S.server = null; S.running = false; S.port = 0;
    emitChanged();
    if (!srv) return resolve({ ok: true });
    try { srv.close(() => resolve({ ok: true })); } catch (_) { resolve({ ok: true }); }
    // A nyitva maradt kapcsolatok miatt ne várjunk sokáig.
    try { if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); } catch (_) { /* ignore */ }
  });
}

async function applySettings() {
  const cfg = settings();
  if (cfg.enabled) {
    if (S.running && S.port === cfg.port) return status();
    if (S.running) await stop();
    await start();
  } else if (S.running) {
    await stop();
  }
  return status();
}

function init(ctx) {
  S.ctx = ctx || {};
  S.log = []; S.stats = { calls: 0, approved: 0, denied: 0, errors: 0 }; S.clientName = '';
  getToken(true);
}

function shutdown() {
  removeInfoFile();
  try { if (S.server) S.server.close(); } catch (_) { /* ignore */ }
  S.server = null; S.running = false;
}

function clientConfigs() {
  const cfg = settings();
  const port = S.running ? S.port : cfg.port;
  const token = getToken(true);
  const httpCfg = {
    mcpServers: {
      treeai: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` } }
    }
  };
  const stdioCfg = {
    mcpServers: {
      treeai: { command: 'node', args: [bridgeFile()], env: { TREEAI_DATA_DIR: S.ctx ? S.ctx.dataDir : '' } }
    }
  };
  return { http: JSON.stringify(httpCfg, null, 2), stdio: JSON.stringify(stdioCfg, null, 2), httpUrl: `http://127.0.0.1:${port}/mcp`, stdioPath: bridgeFile(), nodeScript: bridgeSource() };
}

function status() {
  const cfg = settings();
  const toolsOut = exposedTools().map((t) => ({ name: t.name, description: clip(t.description, 160), approval: policyOf(t.name) !== 'safe' }));
  return {
    ok: true,
    enabled: cfg.enabled,
    running: S.running,
    port: S.running ? S.port : cfg.port,
    configuredPort: cfg.port,
    url: `http://127.0.0.1:${S.running ? S.port : cfg.port}/mcp`,
    token: getToken(true),
    startedAt: S.startedAt,
    lastError: S.lastError,
    clientName: S.clientName,
    stats: { ...S.stats },
    log: S.log.slice(-25).reverse(),
    tools: toolsOut,
    toolCount: toolsOut.length,
    safeCount: toolsOut.filter((t) => !t.approval).length,
    approvalCount: toolsOut.filter((t) => t.approval).length,
    configs: clientConfigs(),
    infoFile: infoFile(),
    dataDir: S.ctx ? S.ctx.dataDir : ''
  };
}

module.exports = {
  init, start, stop, applySettings, shutdown, status, newToken, clientConfigs,
  ensureBridge, bridgePath, dataDir,
  policyOf, describeCall, exposedTools, DEFAULT_PORT,
  SAFE_TOOLS, GATED_TOOLS, SELF_GATED_TOOLS, GATE_THEN_PASS_TOOLS, EXCLUDED_TOOLS
};
