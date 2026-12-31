'use strict';
/* Fordítás önteszt: valódi HTTP útvonal OpenAI-kompatibilis mock szerverrel. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-translate-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const llm = require('../src/main/llm');
const translate = require('../src/main/translate');

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();

  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.startsWith('/v1/chat/completions')) { res.writeHead(404); return res.end('{}'); }
      seen.push({ auth: req.headers.authorization, json: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.write('data: {"choices":[{"delta":{"role":"assistant","content":"Hello "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"world!"},"finish_reason":"stop"}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  const url = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}/v1`)));
  const provider = { type: 'openai', baseUrl: url, model: 'test-model' };

  // Nyelvek és üzenetépítés
  assert.strictEqual(translate.languageLabel('en'), 'angol');
  assert.strictEqual(translate.languageLabel('xx'), '');
  assert.ok(translate.LANGUAGES.length >= 30, 'legalább 30 nyelv');
  const msgs = translate.buildMessages({ text: 'Szia', targetLang: 'en', sourceLang: 'hu' });
  assert.strictEqual(msgs.length, 2);
  assert.strictEqual(msgs[0].role, 'system');
  assert.ok(/angol nyelvre/.test(msgs[0].content), 'a célnyelv benne van a rendszerüzenetben');
  assert.ok(/forrásnyelv: magyar/.test(msgs[0].content), 'a forrásnyelv is benne van, ha meg van adva');
  assert.ok(!/forrásnyelv/.test(translate.buildMessages({ text: 'Szia', targetLang: 'en' })[0].content), 'automatikus forrásnál nincs forrásnyelv');
  assert.strictEqual(msgs[1].content, 'Szia');
  console.log('OK nyelvek és üzenetépítés');

  // Valódi fordítás a mock szerveren át
  const r = await translate.translate({ text: 'Szia világ', targetLang: 'en', sourceLang: 'hu', provider, apiKey: 'sk-test', streamChat: llm.streamChat });
  assert.strictEqual(r.ok, true, 'a fordítás sikeres');
  assert.strictEqual(r.text, 'Hello world!', 'a streamelt válasz összeáll');
  assert.strictEqual(r.model, 'test-model');
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(seen[0].auth, 'Bearer sk-test', 'az API kulcs a fejlécben megy');
  assert.strictEqual(seen[0].json.model, 'test-model');
  assert.strictEqual(seen[0].json.messages[0].role, 'system');
  assert.ok(!seen[0].json.tools || seen[0].json.tools.length === 0, 'a fordítás nem küld eszközöket');
  console.log('OK fordítás mock szerveren át (OpenAI-kompatibilis stream)');

  // Demó mód
  const demo = await translate.translate({ text: 'Szia', targetLang: 'en', provider: { type: 'demo', model: 'demo' }, apiKey: '', streamChat: llm.streamChat });
  assert.strictEqual(demo.ok, false);
  assert.strictEqual(demo.demo, true, 'demóban egyértelmű jelzés');
  console.log('OK demó mód jelzése');

  // Hibák
  assert.ok(/fordítandó szöveget/i.test((await translate.translate({ text: '   ', targetLang: 'en', provider, apiKey: 'k', streamChat: llm.streamChat })).error));
  assert.ok(/célnyelvet/i.test((await translate.translate({ text: 'Szia', targetLang: 'auto', provider, apiKey: 'k', streamChat: llm.streamChat })).error));
  assert.ok(/modell/i.test((await translate.translate({ text: 'Szia', targetLang: 'en', provider: { type: 'openai', baseUrl: url, model: '' }, apiKey: 'k', streamChat: llm.streamChat })).error));
  const bad = await translate.translate({ text: 'Szia', targetLang: 'en', provider: { type: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'x' }, apiKey: 'k', streamChat: llm.streamChat });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error && bad.error.length > 3, 'hálózati hibaüzenet megjelenik');
  console.log('OK hibakezelés');

  server.close();
  console.log('Fordítás önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
