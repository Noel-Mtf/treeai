'use strict';
/*
 * MCP szerverek valós ellenőrzése: a katalógus bejegyzéseit ténylegesen elindítja
 * (npx / docker), és megnézi, hogy csatlakoznak-e és van-e eszközük.
 * Futtatás: node scripts/verify-mcp-servers.js [id ...]
 * Az eredmény a src/main/mcp-catalog-verified.json fájlba kerül (a korábbi
 * eredményekkel összefűzve): csak az itt tényleg elindult szerverek lesznek
 * a katalógusban „Kész” állapotúak.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mcp = require('../src/main/mcp');
const catalog = require('../src/main/mcp-catalog');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcp-verify-'));
const sampleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcp-dir-'));
fs.writeFileSync(path.join(sampleDir, 'hello.txt'), 'Hello TreeAI', 'utf8');
const OUT = process.env.TREEAI_MCP_VERIFIED_OUT || path.join(__dirname, '..', 'src', 'main', 'mcp-catalog-verified.json');
const PER_SERVER_TIMEOUT = Number(process.env.TREEAI_MCP_VERIFY_TIMEOUT || 150000);
const only = process.argv.slice(2);
const ids = only.length ? only : ['io.github.microsoft/playwright-mcp', 'manual/filesystem', 'manual/memory', 'manual/sequential-thinking', 'manual/everything', 'manual/github'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let prev = { entries: {} };
try { const raw = JSON.parse(fs.readFileSync(OUT, 'utf8')); if (raw && raw.entries && typeof raw.entries === 'object') prev = raw; } catch (_) { /* még nincs */ }
(async () => {
  mcp.init({ dataDir, emit: () => {}, seedDefaults: false, autoConnect: false });
  const results = [];
  for (const id of ids) {
    const e = catalog.get(id);
    if (!e) { console.log(`[${id}] nincs a katalógusban`); results.push({ id, ok: false, why: 'nincs a katalógusban' }); continue; }
    let input;
    try {
      input = catalog.toServerInput(id, { name: e.title || e.name, placeholders: { 'MAPPÁK': sampleDir } });
    } catch (err) { console.log(`[${id}] konverzió hiba: ${err.message}`); results.push({ id, ok: false, why: err.message }); continue; }
    input.enabled = false;
    let srv;
    try { srv = await mcp.addServer(input); } catch (err) { console.log(`[${id}] hozzáadás hiba: ${err.message}`); results.push({ id, ok: false, why: err.message }); continue; }
    const started = Date.now();
    try { await mcp.connect(srv.id); } catch (err) { /* az állapotból látszik */ }
    let s = null;
    const deadline = Date.now() + PER_SERVER_TIMEOUT;
    while (Date.now() < deadline) {
      s = mcp.list().find((x) => x.id === srv.id);
      if (s && (s.status === 'connected' || s.status === 'error')) break;
      await sleep(500);
    }
    const secs = Number(((Date.now() - started) / 1000).toFixed(1));
    if (s && s.status === 'connected' && (s.tools || []).length > 0) {
      console.log(`OK   [${id}] csatlakozott ${secs} mp alatt, ${s.tools.length} eszköz: ${s.tools.slice(0, 6).map((t) => t.name).join(', ')}${s.tools.length > 6 ? '…' : ''}`);
      results.push({ id, ok: true, tools: s.tools.length, secs });
    } else {
      console.log(`HIBA [${id}] állapot: ${s ? s.status : '?'} ${s && s.error ? '– ' + String(s.error).slice(0, 300) : ''}`);
      results.push({ id, ok: false, why: s && s.error ? String(s.error).slice(0, 200) : (s ? s.status : 'nincs állapot') });
    }
    try { await mcp.deleteServer(srv.id); } catch (_) { /* ignore */ }
  }
  await mcp.shutdown();
  const okIds = results.filter((r) => r.ok).map((r) => r.id);
  console.log('SIKERES:', JSON.stringify(okIds));
  const now = new Date().toISOString();
  const entries = { ...(prev.entries || {}) };
  for (const r of results) {
    if (r.ok) entries[r.id] = { ok: true, tools: r.tools, secs: r.secs, checkedAt: now };
    else entries[r.id] = { ok: false, tools: 0, secs: 0, checkedAt: now, error: String(r.why || 'ismeretlen hiba').slice(0, 200) };
  }
  fs.writeFileSync(OUT, JSON.stringify({ checkedAt: now, note: 'Valódi indítási kísérletek ebben az appban (npx/docker). Csak az ok:true bejegyzések számítanak „Kész” állapotúnak.', entries }, null, 2), 'utf8');
  console.log('Eredmény mentve:', OUT);
  fs.writeFileSync(path.join(os.tmpdir(), 'treeai-mcp-verify-result.json'), JSON.stringify(results, null, 2));
  process.exit(0);
})().catch(async (err) => { console.error('HIBA:', err); try { await mcp.shutdown(); } catch (_) { /* ignore */ } process.exit(1); });
