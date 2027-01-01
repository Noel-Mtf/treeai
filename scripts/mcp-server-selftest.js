'use strict';
/*
 * TreeAI 0.4.0 – MCP-szerver mód önteszt.
 *
 * Electron nélkül, valódi HTTP kérésekkel végigpróbálja a teljes utat:
 *  - eszköz-politika: minden beépített eszköz vagy elérhető (biztonságos / engedélykéréses /
 *    saját engedélykérést használó), vagy tudatosan kizárt (titkok, fizetés, böngésző);
 *  - beállítás: alapból kikapcsolva; bekapcsolva a 127.0.0.1-en indul, info fájlt és stdio hidat ír;
 *  - HTTP: /ping token nélkül; /mcp 401 token nélkül és rossz tokennel; initialize, tools/list,
 *    tools/call (biztonságos eszköz, engedélykéréses eszköz elutasítva és jóváhagyva, „pass” eszköz);
 *  - engedélykérés: a kártya a külső MCP-klienst jelzi, és a kérés a felhasználóhoz megy;
 *  - új token: a régi tokennel a kérés 401;
 *  - kliens-konfigurációk (HTTP és stdio JSON), info fájl, híd fájl léte;
 *  - stdio híd: valódi gyerekfolyamatként initialize + tools/list, majd kikapcsolt szervernél
 *    egyértelmű hibaüzenet.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const { spawn } = require('child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcpsrv-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const tools = require('../src/main/tools');
const mcpServer = require('../src/main/mcp-server');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findFile(dir, name) {
  let found = '';
  const walk = (d) => {
    if (found) return;
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of list) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === name) { found = p; return; }
    }
  };
  walk(dir);
  return found;
}

/* Egyszerű stdio kliens a hídhoz: soronként küld, a válaszokat összegyűjti. */
function stdioSession(script, env, requests, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    const got = [];
    let out = ''; let err = ''; let done = false;
    const finish = (extra = {}) => {
      if (done) return; done = true;
      try { child.kill(); } catch (_) { /* ignore */ }
      resolve({ got, err, ...extra });
    };
    child.stdout.on('data', (c) => {
      out += c.toString('utf8');
      let idx;
      while ((idx = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, idx).trim(); out = out.slice(idx + 1);
        if (!line) continue;
        try { got.push(JSON.parse(line)); } catch (_) { /* ignore */ }
      }
      if (got.length >= requests.filter((r) => r.id !== undefined).length) setTimeout(() => finish(), 120);
    });
    child.stderr.on('data', (c) => { err += c.toString('utf8'); });
    child.on('exit', () => finish());
    const timer = setTimeout(() => finish({ timedOut: true }), timeoutMs);
    timer.unref?.();
    for (const r of requests) child.stdin.write(JSON.stringify(r) + '\n');
  });
}

(async () => {
  const events = [];
  const approvals = [];
  let approveNext = false;
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    vault.initVault();

    /* 1. Beállítás: alapból kikapcsolva. */
    assert.strictEqual(store.getSettings().mcpServer.enabled, false, 'az MCP-szerver mód alapból ki van kapcsolva');
    assert.strictEqual(store.getSettings().mcpServer.port, mcpServer.DEFAULT_PORT, 'az alapértelmezett port 47810');
    assert.strictEqual(store.getSettings().extension.enabled, true, 'a bővítmény-fogadó alapból be van kapcsolva');

    mcpServer.init({
      dataDir: paths.dataDir, version: '0.4.0-test', emit: (ch, p) => events.push({ ch, p }),
      requestApproval: async (req) => { approvals.push(req); return { approved: approveNext }; },
      remote: null
    });
    let st = mcpServer.status();
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.enabled, false, 'status: enabled=false');
    assert.strictEqual(st.running, false, 'status: alapból nem fut');
    assert.ok(st.token && st.token.length >= 32, 'van MCP token a tárolóban');

    /* 2. Eszköz-politika: lefedi-e mind a 101 beépített eszközt? */
    const lists = [mcpServer.SAFE_TOOLS, mcpServer.GATED_TOOLS, mcpServer.SELF_GATED_TOOLS, mcpServer.GATE_THEN_PASS_TOOLS, mcpServer.EXCLUDED_TOOLS];
    const all = [].concat(...lists);
    assert.strictEqual(new Set(all).size, all.length, 'a politikai listák nem fednek át egymással');
    for (const n of all) assert.ok(tools.TOOL_NAMES.has(n), `a politikai listában szereplő eszköz létezik: ${n}`);
    const uncovered = [];
    for (const name of tools.TOOL_NAMES) if (!mcpServer.policyOf(name)) uncovered.push(name);
    assert.deepStrictEqual(uncovered.sort(), mcpServer.EXCLUDED_TOOLS.slice().sort(), 'minden eszköz vagy elérhető, vagy a kizártak között van');
    for (const n of ['request_secret', 'fill_secret', 'list_secrets', 'shop_checkout', 'browser']) assert.strictEqual(mcpServer.policyOf(n), null, `kizárt eszköz: ${n}`);
    assert.strictEqual(mcpServer.policyOf('list_files'), 'safe');
    assert.strictEqual(mcpServer.policyOf('write_file'), 'gated');
    assert.strictEqual(mcpServer.policyOf('screen_screenshot'), 'self');
    assert.strictEqual(mcpServer.policyOf('run_shell'), 'pass');
    const exposed = mcpServer.exposedTools();
    assert.strictEqual(exposed.length, tools.TOOL_NAMES.size - mcpServer.EXCLUDED_TOOLS.length, 'az elérhető eszközök száma = összes − kizárt');
    assert.ok(exposed.every((t) => t.inputSchema && t.inputSchema.type === 'object'), 'minden elérhető eszköznek van JSON-sémája');
    assert.ok(exposed.some((t) => t.name === 'list_files') && !exposed.some((t) => t.name === 'request_secret'));
    assert.strictEqual(st.toolCount, exposed.length, 'status.toolCount egyezik');
    assert.strictEqual(st.safeCount + st.approvalCount, st.toolCount, 'safe + approval = összes');
    assert.ok(st.tools.find((t) => t.name === 'write_file').approval === true, 'a write_file engedélykéréses');
    assert.ok(st.tools.find((t) => t.name === 'list_files').approval === false, 'a list_files biztonságos');
    const desc = mcpServer.describeCall('write_file', { path: 'a.txt', content: 'x' });
    assert.ok(/Fájl írása: a\.txt/.test(desc.line), 'a leírás emberi mondat: ' + desc.line);
    console.log('OK politika:', exposed.length, 'elérhető eszköz,', mcpServer.EXCLUDED_TOOLS.length, 'kizárt');

    /* 3. Kikapcsolva nem indul. */
    let res = await mcpServer.applySettings();
    assert.strictEqual(res.running, false, 'kikapcsolt állapotban nem indul el');
    assert.strictEqual(fs.existsSync(path.join(paths.dataDir, 'mcp', 'server.json')), false, 'kikapcsolva nincs info fájl');

    /* 4. Bekapcsolva indul, info fájl + stdio híd. */
    const port = await freePort();
    store.updateSettings({ mcpServer: { enabled: true, port } });
    res = await mcpServer.applySettings();
    assert.strictEqual(res.running, true, 'bekapcsolva fut: ' + (res.lastError || ''));
    assert.strictEqual(res.port, port, 'a megadott porton figyel');
    assert.ok(events.some((e) => e.ch === 'mcpsrv:changed'), 'szól a felületnek (mcpsrv:changed)');
    const infoFile = path.join(paths.dataDir, 'mcp', 'server.json');
    assert.ok(fs.existsSync(infoFile), 'az info fájl létrejön');
    const info = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
    assert.strictEqual(info.port, port); assert.strictEqual(info.token, res.token); assert.strictEqual(info.url, `http://127.0.0.1:${port}/mcp`);
    assert.strictEqual(info.pid, process.pid, 'az info fájlban a futó app pid-je van');
    const bridge = path.join(paths.dataDir, 'mcp', 'treeai-mcp-stdio.js');
    assert.ok(fs.existsSync(bridge), 'a stdio híd a mappába másolódik');
    assert.strictEqual(fs.readFileSync(bridge, 'utf8'), fs.readFileSync(path.join(__dirname, 'treeai-mcp-stdio.js'), 'utf8'), 'a híd tartalma a forráséval egyezik');
    console.log('OK indulás: 127.0.0.1:' + port + ', info fájl és stdio híd a helyén');

    /* 5. HTTP végpont. */
    const base = `http://127.0.0.1:${port}`;
    let r = await fetch(`${base}/ping`);
    assert.strictEqual(r.status, 200);
    let j = await r.json();
    assert.strictEqual(j.ok, true); assert.strictEqual(j.mcp, true); assert.strictEqual(j.name, 'TreeAI');

    const post = (body, token, extraHeaders = {}) => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders },
      body: JSON.stringify(body)
    });
    r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, '');
    assert.strictEqual(r.status, 401, 'token nélkül 401');
    r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'rossz-token');
    assert.strictEqual(r.status, 401, 'rossz tokennel 401');
    r = await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${res.token}` } });
    assert.strictEqual(r.status, 405, 'GET /mcp nem kínál SSE-t (405)');

    const token = res.token;
    r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'TreeAI önteszt kliens', version: '1.0' } } }, token);
    assert.strictEqual(r.status, 200, 'initialize 200');
    j = await r.json();
    assert.ok(j.result && j.result.serverInfo && j.result.serverInfo.name === 'treeai', 'initialize válasz: ' + JSON.stringify(j).slice(0, 200));
    assert.ok(j.result.capabilities && j.result.capabilities.tools, 'tools képesség');
    r = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, token);
    assert.ok([200, 202, 204].includes(r.status), 'notifications/initialized elfogadva (' + r.status + ')');

    r = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, token);
    assert.strictEqual(r.status, 200);
    j = await r.json();
    assert.strictEqual(j.result.tools.length, exposed.length, 'tools/list = az elérhető eszközök');
    assert.ok(j.result.tools.some((t) => t.name === 'list_files') && !j.result.tools.some((t) => t.name === 'shop_checkout'), 'a lista a politikát tükrözi');
    const lf = j.result.tools.find((t) => t.name === 'list_files');
    assert.ok(lf.annotations && lf.annotations.readOnlyHint === true, 'a biztonságos eszköz readOnlyHint=true');
    const wf = j.result.tools.find((t) => t.name === 'write_file');
    assert.ok(wf.annotations && wf.annotations.destructiveHint === true && wf.annotations.readOnlyHint === false, 'az író eszköz destructiveHint=true');
    st = mcpServer.status();
    assert.strictEqual(st.clientName, 'TreeAI önteszt kliens', 'a kliens neve megjegyződik: ' + st.clientName);
    console.log('OK HTTP: /ping, 401, initialize, tools/list (' + j.result.tools.length + ' eszköz)');

    const callTool = async (name, args) => {
      const rr = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args || {} } }, token);
      assert.strictEqual(rr.status, 200, 'tools/call HTTP 200');
      const jj = await rr.json();
      assert.ok(jj.result && Array.isArray(jj.result.content), 'tools/call válasz: ' + JSON.stringify(jj).slice(0, 300));
      return { text: jj.result.content.map((c) => c.text || '').join('\n'), isError: !!jj.result.isError };
    };

    /* 6. Biztonságos eszköz: azonnal fut, engedélykérés nélkül. */
    let out = await callTool('list_files', {});
    assert.strictEqual(out.isError, false, 'list_files sikerül: ' + out.text.slice(0, 200));
    assert.strictEqual(approvals.length, 0, 'biztonságos eszköz nem kér engedélyt');
    st = mcpServer.status();
    assert.strictEqual(st.stats.calls, 1, 'stats.calls = 1');
    assert.strictEqual(st.log[0].tool, 'list_files'); assert.strictEqual(st.log[0].decision, 'safe', 'a naplóban safe döntés');
    assert.ok(st.log[0].client === 'TreeAI önteszt kliens', 'a naplóban a kliens neve');
    assert.strictEqual(typeof st.log[0].ms, 'number');
    console.log('OK biztonságos hívás: list_files →', out.text.split('\n')[0].slice(0, 80));

    /* 7. Engedélykéréses eszköz: elutasítva nem fut, a kártya a külső klienst jelzi. */
    approveNext = false;
    out = await callTool('write_file', { path: 'mcp-teszt.txt', content: 'Helló az MCP-kliensből!' });
    assert.strictEqual(out.isError, true, 'elutasítva hiba');
    assert.ok(/elutasította/.test(out.text), 'a válasz jelzi az elutasítást: ' + out.text);
    assert.strictEqual(approvals.length, 1, 'engedélykérést kapott a felhasználó');
    const req = approvals[0];
    assert.strictEqual(req.kind, 'mcp', 'a kártya típusa mcp');
    assert.ok(/Külső MCP-kliens: write_file/.test(req.title), 'a cím: ' + req.title);
    assert.ok(/Fájl írása: mcp-teszt\.txt/.test(req.path), 'a művelet leírása: ' + req.path);
    assert.ok(/TreeAI önteszt kliens/.test(req.requesterName), 'a kérő neve: ' + req.requesterName);
    assert.strictEqual(findFile(path.join(paths.dataDir, 'workspaces'), 'mcp-teszt.txt'), '', 'elutasítva nem jött létre a fájl');
    st = mcpServer.status();
    assert.strictEqual(st.stats.denied, 1, 'stats.denied = 1');
    assert.strictEqual(st.log[0].decision, 'denied', 'a naplóban denied');

    /* 8. Jóváhagyva: az eszköz lefut. */
    approveNext = true;
    out = await callTool('write_file', { path: 'mcp-teszt.txt', content: 'Helló az MCP-kliensből!' });
    assert.strictEqual(out.isError, false, 'jóváhagyva sikerül: ' + out.text.slice(0, 200));
    const written = findFile(path.join(paths.dataDir, 'workspaces'), 'mcp-teszt.txt');
    assert.ok(written, 'a fájl létrejött a munkaterületen: ' + written);
    assert.strictEqual(fs.readFileSync(written, 'utf8'), 'Helló az MCP-kliensből!', 'a fájl tartalma egyezik');
    st = mcpServer.status();
    assert.strictEqual(st.stats.approved, 1, 'stats.approved = 1');
    assert.strictEqual(st.log[0].decision, 'approved');
    console.log('OK engedélykérés: elutasítva nem fut, jóváhagyva létrejön a fájl');

    /* 9. A „pass” (saját engedélykérésű) eszköz: a külső kliensnél a kapu kérdez, jóváhagyás után a belső kapu átengedi. */
    approveNext = false;
    const before = approvals.length;
    out = await callTool('run_shell', { command: 'echo MCP-PARANCS-OK' });
    assert.strictEqual(out.isError, true, 'run_shell engedély nélkül nem fut');
    assert.strictEqual(approvals.length, before + 1, 'a kapu kérdezett');
    approveNext = true;
    out = await callTool('run_shell', { command: 'echo MCP-PARANCS-OK' });
    assert.strictEqual(out.isError, false, 'jóváhagyott run_shell lefut: ' + out.text.slice(0, 200));
    assert.ok(/MCP-PARANCS-OK/.test(out.text), 'a parancs kimenete megjön: ' + out.text.slice(0, 200));
    assert.strictEqual(approvals.length, before + 2, 'jóváhagyásnál nincs második kérdezés (a belső kapu átengedte)');
    console.log('OK run_shell: engedély nélkül elutasítva, jóváhagyva lefut');

    /* 10. Kizárt és ismeretlen eszköz. */
    out = await callTool('request_secret', { title: 'x' });
    assert.strictEqual(out.isError, true, 'a titokkérő eszköz nem érhető el');
    assert.ok(/nem érhető el/.test(out.text), 'egyértelmű hibaüzenet: ' + out.text);
    out = await callTool('nincs_ilyen_eszkoz', {});
    assert.strictEqual(out.isError, true, 'ismeretlen eszköz hiba');
    assert.ok(/nem érhető el|ismeretlen/i.test(out.text));

    /* 11. Új token: a régi azonnal érvénytelen. */
    const oldToken = res.token;
    const fresh = mcpServer.newToken();
    assert.ok(fresh && fresh !== oldToken, 'új token generálódik');
    r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, oldToken);
    assert.strictEqual(r.status, 401, 'a régi tokennel 401');
    r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, fresh);
    assert.strictEqual(r.status, 200, 'az új tokennel 200');
    st = mcpServer.status();
    assert.strictEqual(st.token, fresh, 'status.token az új token');
    assert.strictEqual(JSON.parse(fs.readFileSync(infoFile, 'utf8')).token, fresh, 'az info fájl is frissült');

    /* 12. Kliens-konfigurációk. */
    const cfgs = st.configs;
    const httpCfg = JSON.parse(cfgs.http);
    assert.strictEqual(httpCfg.mcpServers.treeai.url, `http://127.0.0.1:${port}/mcp`);
    assert.strictEqual(httpCfg.mcpServers.treeai.headers.Authorization, `Bearer ${fresh}`);
    const stdioCfg = JSON.parse(cfgs.stdio);
    assert.strictEqual(stdioCfg.mcpServers.treeai.command, 'node');
    assert.strictEqual(stdioCfg.mcpServers.treeai.args[0], bridge);
    assert.strictEqual(stdioCfg.mcpServers.treeai.env.TREEAI_DATA_DIR, paths.dataDir);
    assert.strictEqual(cfgs.httpUrl, `http://127.0.0.1:${port}/mcp`);
    console.log('OK konfigurációk: HTTP és stdio JSON rendben');

    /* 13. stdio híd valódi gyerekfolyamatként. */
    const session = await stdioSession(bridge, { TREEAI_DATA_DIR: paths.dataDir }, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'stdio önteszt', version: '1.0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
    ]);
    assert.strictEqual(session.timedOut, undefined, 'a híd időben válaszolt (stderr: ' + session.err.slice(0, 300) + ')');
    const initMsg = session.got.find((m) => m.id === 1);
    const listMsg = session.got.find((m) => m.id === 2);
    assert.ok(initMsg && initMsg.result && initMsg.result.serverInfo && initMsg.result.serverInfo.name === 'treeai', 'stdio: initialize válasz: ' + JSON.stringify(session.got).slice(0, 300));
    assert.ok(listMsg && listMsg.result && listMsg.result.tools.length === exposed.length, 'stdio: tools/list válasz');
    st = mcpServer.status();
    assert.ok(st.log.some((e) => e.tool === 'tools/list' || e.tool === 'list_files'), 'a híd kérései megjelennek a naplóban');
    console.log('OK stdio híd: initialize + tools/list (' + listMsg.result.tools.length + ' eszköz) gyerekfolyamatként');

    /* 14. Kikapcsolva a híd egyértelmű hibát ad, a HTTP végpont bezárul. */
    store.updateSettings({ mcpServer: { enabled: false } });
    st = await mcpServer.applySettings();
    assert.strictEqual(st.running, false, 'kikapcsolva leáll');
    assert.strictEqual(fs.existsSync(infoFile), false, 'leállásnál az info fájl törlődik');
    let down = false;
    try { await fetch(`${base}/ping`); } catch (_) { down = true; }
    assert.strictEqual(down, true, 'leállás után a port nem válaszol');
    const emptyDir = path.join(tmp, 'nincs-app');
    fs.mkdirSync(emptyDir, { recursive: true });
    const offSession = await stdioSession(bridge, { TREEAI_DATA_DIR: emptyDir, TREEAI_MCP_INFO: path.join(emptyDir, 'nincs.json'), TREEAI_MCP_URL: '', TREEAI_MCP_TOKEN: '' }, [
      { jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }
    ], 12000);
    const errMsg = offSession.got.find((m) => m.id === 7);
    assert.ok(errMsg && errMsg.error && /nem fut|nem érhető el/.test(errMsg.error.message), 'kikapcsolt appnál a híd jelzi: ' + JSON.stringify(offSession.got).slice(0, 300));
    assert.ok(/MCP-szerver mód/.test(errMsg.error.message), 'a hibaüzenet a beállításra irányít: ' + errMsg.error.message);
    console.log('OK kikapcsolás: a port bezárul, a híd jelzi, hogy a TreeAI nem fut');

    mcpServer.shutdown();
    console.log('Minden MCP-szerver önteszt sikeres.');
    setTimeout(() => process.exit(0), 50);
  } catch (err) {
    try { mcpServer.shutdown(); } catch (_) { /* ignore */ }
    console.error('MCP-szerver önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
