'use strict';
/* MCP kliens önteszt: valódi stdio MCP szerver indítása, eszközfelderítés és hívás. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const mcp = require('../src/main/mcp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-mcp-test-'));
const events = [];

async function waitFor(fn, timeout = 15000, label = 'feltétel') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Időtúllépés: ${label}`);
}

(async () => {
  mcp.init({ dataDir, emit: (channel, payload) => events.push({ channel, payload }), seedDefaults: false });
  const added = await mcp.addServer({
    name: 'Teszt szerver',
    transport: 'stdio',
    command: process.execPath,
    args: [path.join(__dirname, 'mcp-test-server.js')],
    env: { TREEAI_TEST: '1' },
    enabled: true
  });
  assert.ok(added.id, 'a szerver kapott azonosítót');
  await waitFor(() => {
    const s = mcp.list().find((x) => x.id === added.id);
    return s && s.status === 'connected';
  }, 20000, 'MCP csatlakozás');

  const state = mcp.publicState();
  const srv = state.servers.find((x) => x.id === added.id);
  assert.strictEqual(srv.status, 'connected');
  assert.strictEqual(srv.tools.length, 2, 'két eszköznek kell lennie');
  assert.ok(srv.tools.some((t) => t.name === 'echo_text'));
  assert.ok(srv.tools.some((t) => t.name === 'add_numbers'));

  const tools = mcp.getOpenAITools();
  assert.strictEqual(tools.length, 2);
  const echo = tools.find((t) => /echo_text$/.test(t.function.name));
  assert.ok(echo && echo.function.name.startsWith('mcp__'));
  assert.ok(echo.function.parameters.properties.text, 'az inputSchema átkerül');

  const out1 = await mcp.callTool(echo.function.name, { text: 'Szia TreeAI!' });
  assert.ok(out1.includes('MCP válasz: Szia TreeAI!'), `echo eredmény: ${out1}`);
  const add = tools.find((t) => /add_numbers$/.test(t.function.name));
  const out2 = await mcp.callTool(add.function.name, { a: 2, b: 3 });
  assert.ok(out2.includes('5'), `összeg eredmény: ${out2}`);

  // Mentés és újratöltés
  mcp.load();
  assert.strictEqual(mcp.list().length, 1, 'az mcp.json-ből visszatöltődik');
  assert.ok(fs.existsSync(path.join(dataDir, 'mcp.json')));

  // Ismeretlen eszköz hibát dob
  let threw = false;
  try { await mcp.callTool('mcp__nincs__ilyen', {}); } catch (_) { threw = true; }
  assert.ok(threw, 'ismeretlen eszköz hibát dob');

  // Törlés lecsatlakozik
  await mcp.deleteServer(added.id);
  assert.strictEqual(mcp.list().length, 0);
  await mcp.shutdown();
  console.log('MCP önteszt OK – stdio kapcsolat, 2 eszköz, hívás, mentés/visszatöltés, törlés.');
  process.exit(0);
})().catch(async (err) => {
  console.error('MCP önteszt HIBA:', err);
  try { await mcp.shutdown(); } catch (_) { /* ignore */ }
  process.exit(1);
});
