'use strict';
/* Képfestő önteszt: demó generatív kép + valódi API-út helyi mock szerverrel. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-image-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const imagegen = require('../src/main/imagegen');

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();
  const agent = store.listAgents()[0];

  // 1) Demó mód: generatív PNG, mentés az ügynök kepek mappájába
  let res = await imagegen.generate({ prompt: 'Hegyi tó hajnalban', size: '512x512', agentId: agent.id, count: 2 });
  assert.ok(res.ok, 'demo generálás sikeres');
  assert.strictEqual(res.demo, true);
  assert.strictEqual(res.files.length, 2, 'két kép készült');
  for (const f of res.files) {
    const buf = fs.readFileSync(f.abs);
    assert.deepStrictEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG aláírás');
    assert.strictEqual(buf.readUInt32BE(16), 512, 'szélesség 512');
    assert.strictEqual(buf.readUInt32BE(20), 512, 'magasság 512');
    assert.ok(f.dataUrl.startsWith('data:image/png;base64,'));
    assert.ok(f.abs.includes(path.join('kepek', '')) || f.abs.includes('kepek'), 'a kepek mappában van');
  }
  console.log('OK demo generálás (2 PNG, 512x512)');

  // 2) Valódi API-út: OpenAI-kompatibilis /images/generations mock szerverrel
  let seen = null;
  const server = http.createServer((req, res2) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen = { url: req.url, method: req.method, auth: req.headers.authorization, body: JSON.parse(body || '{}') };
      res2.writeHead(200, { 'Content-Type': 'application/json' });
      res2.end(JSON.stringify({ data: [{ b64_json: TINY_PNG }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  store.updateSettings({ provider: { ...store.getSettings().provider, type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'mock-chat', imageModel: 'mock-image-1' } });
  vault.setProviderKey('test-key-123');
  res = await imagegen.generate({ prompt: 'Piros alma', size: '1024x1024', agentId: agent.id, count: 1 });
  server.close();
  assert.ok(res.ok, 'API generálás sikeres');
  assert.strictEqual(res.demo, false);
  assert.strictEqual(res.files.length, 1);
  assert.ok(seen, 'a mock szerver kapott kérést');
  assert.strictEqual(seen.url, '/v1/images/generations');
  assert.strictEqual(seen.auth, 'Bearer test-key-123');
  assert.strictEqual(seen.body.model, 'mock-image-1', 'a beállított képmodellek használja');
  assert.strictEqual(seen.body.prompt, 'Piros alma');
  assert.ok(seen.body.response_format === undefined || seen.body.response_format === 'b64_json');
  assert.strictEqual(res.files[0].model, 'mock-image-1');
  const saved = fs.readFileSync(res.files[0].abs);
  assert.strictEqual(saved.readUInt32BE(16), 1, 'a mock 1x1 PNG-t mentette el');
  console.log('OK valódi API-út (mock /images/generations, Bearer kulcs, modell, b64 mentés)');

  // 3) API kulcs nélkül nem demóz, hanem hibát jelez
  vault.setProviderKey('');
  res = await imagegen.generate({ prompt: 'Teszt', agentId: agent.id, count: 1 });
  assert.strictEqual(res.ok, false);
  assert.ok(res.error && res.error.length > 0);
  console.log('OK hiányzó API kulcs hibát jelez:', res.error);
  console.log('Minden képfestő teszt sikeres.');
})().catch((err) => { console.error('HIBA:', err); process.exit(1); });
