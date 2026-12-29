'use strict';
/* Modellszolgáltató önteszt: natív Anthropic és Gemini streaming helyi mock szerverekkel, eszközhívással. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-llm-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const llm = require('../src/main/llm');
const { ALL_TOOLS } = require('../src/main/tools');

const TOOLS = [{
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Időjárás lekérdezése',
    parameters: { type: 'object', properties: { city: { type: 'string', description: 'Város' } }, required: ['city'], additionalProperties: false }
  }
}];

// A Google Gemini Schema-nyelvének szigorú ellenőrzője: ami ezen kívül van, azt a Google 400-zal utasítja el
// („Unknown name "propertyNames" … Cannot find field”, „Unknown name "exclusiveMinimum" …”).
const GEMINI_ALLOWED_KEYS = new Set(['type', 'format', 'description', 'nullable', 'enum', 'items', 'properties', 'required', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'anyOf']);
const GEMINI_ALLOWED_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const GEMINI_ALLOWED_FORMATS = { string: ['date-time', 'enum'], number: ['float', 'double'], integer: ['int32', 'int64'] };
function geminiProblems(schema, where, out = []) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) { out.push(`${where}: nem séma objektum`); return out; }
  for (const k of Object.keys(schema)) if (!GEMINI_ALLOWED_KEYS.has(k)) out.push(`${where}.${k}: ismeretlen kulcs`);
  if (schema.type !== undefined && !GEMINI_ALLOWED_TYPES.has(schema.type)) out.push(`${where}.type: ${JSON.stringify(schema.type)}`);
  if (schema.nullable !== undefined && typeof schema.nullable !== 'boolean') out.push(`${where}.nullable`);
  if (schema.description !== undefined && typeof schema.description !== 'string') out.push(`${where}.description`);
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || !schema.enum.length || !schema.enum.every((v) => typeof v === 'string')) out.push(`${where}.enum: csak nem üres szöveges felsorolás lehet`);
    if (schema.type !== 'string') out.push(`${where}.enum: csak string típushoz`);
  }
  if (schema.format !== undefined) {
    const ok = GEMINI_ALLOWED_FORMATS[schema.type] || [];
    if (!ok.includes(schema.format)) out.push(`${where}.format: ${JSON.stringify(schema.format)} (${schema.type})`);
  }
  for (const k of ['minimum', 'maximum']) if (schema[k] !== undefined && (typeof schema[k] !== 'number' || !Number.isFinite(schema[k]))) out.push(`${where}.${k}`);
  for (const k of ['minItems', 'maxItems', 'minLength', 'maxLength']) if (schema[k] !== undefined && (!Number.isInteger(schema[k]) || schema[k] < 0)) out.push(`${where}.${k}`);
  if (schema.pattern !== undefined && typeof schema.pattern !== 'string') out.push(`${where}.pattern`);
  if (schema.properties !== undefined) {
    if (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) out.push(`${where}.properties`);
    else for (const [k, v] of Object.entries(schema.properties)) geminiProblems(v, `${where}.properties.${k}`, out);
  }
  if (schema.items !== undefined) geminiProblems(schema.items, `${where}.items`, out);
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || !schema.required.every((k) => typeof k === 'string')) out.push(`${where}.required`);
    else if (schema.properties) for (const k of schema.required) if (!(k in schema.properties)) out.push(`${where}.required.${k}: nincs ilyen tulajdonság`);
  }
  if (schema.anyOf !== undefined) {
    if (!Array.isArray(schema.anyOf) || !schema.anyOf.length) out.push(`${where}.anyOf`);
    else schema.anyOf.forEach((b, i) => geminiProblems(b, `${where}.anyOf[${i}]`, out));
  }
  return out;
}
function geminiToolsError(json) {
  const bad = [];
  for (const t of json.tools || []) {
    for (const d of t.functionDeclarations || []) {
      if (!d.parameters) continue;
      bad.push(...geminiProblems(d.parameters, d.name));
    }
  }
  return bad;
}

// Olyan eszközsémák, amilyeneket az MCP-szerverek (zod) adnak: a Gemini által nem ismert kulcsokkal.
const NASTY_TOOLS = [{
  type: 'function',
  function: {
    name: 'mcp_playwright_browser_click',
    description: '[MCP: Playwright] Kattintás egy elemre',
    parameters: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      propertyNames: { pattern: '^[a-z_]+$' },
      properties: {
        element: { type: 'string', description: 'Emberi leírás' },
        button: { type: 'string', enum: ['left', 'right'], default: 'left' },
        count: { type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 10 },
        mode: { const: 'fast' },
        ref: { $ref: '#/$defs/Ref' },
        nested: { $ref: '#/$defs/Node' },
        opt: { type: ['string', 'null'] },
        level: { enum: [1, 2, 3] },
        choice: { oneOf: [{ type: 'string' }, { type: 'number' }] },
        both: { allOf: [{ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, { type: 'object', properties: { b: { type: 'number' } } }] },
        fmt: { type: 'string', format: 'uuid' },
        okfmt: { type: 'string', format: 'date-time' },
        secret: { type: 'string', pattern: '^[a-z]+$', minLength: 2, maxLength: 8, title: 'Titok', examples: ['ab'], readOnly: true },
        map: { type: 'object', additionalProperties: { type: 'string' }, propertyNames: { pattern: '^[a-z]+$' }, minProperties: 1 },
        tuple: { type: 'array', items: [{ type: 'string' }], prefixItems: [{ type: 'number' }], minItems: 1 },
        empty: {}
      },
      required: ['element', 'missing'],
      $defs: {
        Ref: { type: 'string', description: 'Hivatkozás', pattern: '^e[0-9]+$' },
        Node: { type: 'object', properties: { name: { type: 'string' }, child: { $ref: '#/$defs/Node' } }, required: ['name'] }
      }
    }
  }
}];

function sse(res, events) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  for (const e of events) res.write(e);
  res.end();
}

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();

  const seen = { anthropic: [], gemini: [], gemini3: [] };
  let anthropicStep = 0;
  const anthropic = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'claude-haiku-4-5' }] }));
      }
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404); return res.end('{}'); }
      assert.strictEqual(req.headers['x-api-key'], 'sk-ant-test', 'az Anthropic kulcs a fejlécben megy');
      assert.strictEqual(req.headers['anthropic-version'], '2023-06-01', 'az Anthropic verziófejléc megvan');
      const json = JSON.parse(body);
      seen.anthropic.push(json);
      anthropicStep += 1;
      if (anthropicStep === 1) {
        // 1. kör: szöveg + tool_use
        sse(res, [
          'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","role":"assistant"}}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Megnézem "}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"az időjárást."}}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_weather","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"city\\":\\"Bud"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"apest\\"}"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ]);
      } else {
        // 2. kör: a tool_result megérkezett, jön a végső válasz
        sse(res, [
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Budapesten 21 fok van."}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n'
        ]);
      }
    });
  });
  const anthropicUrl = await new Promise((r) => anthropic.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${anthropic.address().port}/v1`)));

  let geminiStep = 0;
  let gemini3Step = 0;
  const gemini = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url.startsWith('/v1beta/models')) {
        assert.strictEqual(req.headers['x-goog-api-key'], 'gem-test', 'a Gemini kulcs a fejlécben megy');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ models: [
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
        ] }));
      }
      if (req.method === 'POST' && req.url.startsWith('/v1beta/models/gemini-3-flash-preview:streamGenerateContent')) {
        const json = JSON.parse(body);
        seen.gemini3.push(json);
        const bad3 = geminiToolsError(json);
        if (bad3.length) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: `Invalid JSON payload received. Unknown name at 'tools[0]': ${bad3.slice(0, 4).join('; ')}` } }));
        }
        gemini3Step += 1;
        // A Gemini 3 megköveteli az aláírás visszaküldését: ha hiányzik, 400-zal elutasítja a kérést.
        const modelParts = (json.contents || []).filter((c) => c.role === 'model').flatMap((c) => c.parts || []);
        const fcPart = modelParts.find((p) => p.functionCall);
        if (gemini3Step === 2 && (!fcPart || fcPart.thoughtSignature !== 'sig-fc-1')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'Function call is missing a thought_signature in functionCall parts.' } }));
        }
        if (gemini3Step === 1) {
          sse(res, [
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Belső gondolat...","thought":true,"thoughtSignature":"sig-thought-0"}]}}]}\n\n',
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Megnézem az időjárást."},{"functionCall":{"name":"get_weather","args":{"city":"Budapest"}},"thoughtSignature":"sig-fc-1"}]},"finishReason":"STOP"}]}\n\n'
          ]);
        } else {
          sse(res, [
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Budapesten 21 fok van."}]},"finishReason":"STOP"}]}\n\n'
          ]);
        }
        return;
      }
      if (req.method !== 'POST' || !req.url.startsWith('/v1beta/models/gemini-2.5-flash:streamGenerateContent')) { res.writeHead(404); return res.end('{}'); }
      assert.strictEqual(req.headers['x-goog-api-key'], 'gem-test', 'a Gemini kulcs a fejlécben megy');
      const json = JSON.parse(body);
      seen.gemini.push(json);
      const bad = geminiToolsError(json);
      if (bad.length) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: `Invalid JSON payload received. Unknown name at 'tools[0]': ${bad.slice(0, 4).join('; ')}` } }));
      }
      geminiStep += 1;
      if (geminiStep === 1) {
        sse(res, [
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Megnézem "}]}}]}\n\n',
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"az időjárást."},{"functionCall":{"name":"get_weather","args":{"city":"Budapest"}}}]},"finishReason":"STOP"}]}\n\n'
        ]);
      } else {
        sse(res, [
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Budapesten 21 fok van."}]},"finishReason":"STOP"}]}\n\n'
        ]);
      }
    });
  });
  const geminiUrl = await new Promise((r) => gemini.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${gemini.address().port}/v1beta`)));

  // ---- Anthropic: modelllista és kapcsolat ----
  let models = await llm.listModels({ type: 'anthropic', baseUrl: anthropicUrl }, 'sk-ant-test');
  assert.deepStrictEqual(models, ['claude-haiku-4-5', 'claude-sonnet-4-5'], 'Anthropic modelllista');
  let t = await llm.testConnection({ type: 'anthropic', baseUrl: anthropicUrl }, 'sk-ant-test');
  assert.ok(t.ok && /2 modell/.test(t.message), 'Anthropic kapcsolatteszt');
  console.log('OK Anthropic modelllista és kapcsolatteszt');

  // ---- Anthropic: 1. kör, tool_use ----
  let deltas = '';
  const messages = [
    { role: 'system', content: 'Te egy segítőkész asszisztens vagy.' },
    { role: 'user', content: 'Milyen idő van Budapesten?' }
  ];
  let r = await llm.streamChat({ provider: { type: 'anthropic', baseUrl: anthropicUrl, model: 'claude-sonnet-4-5' }, apiKey: 'sk-ant-test', messages, tools: TOOLS, temperature: 0.4, onDelta: (d) => { deltas += d; } });
  assert.strictEqual(r.content, 'Megnézem az időjárást.', 'Anthropic szöveg streamelve');
  assert.strictEqual(deltas, r.content, 'a delta visszahívás minden darabot megkap');
  assert.strictEqual(r.toolCalls.length, 1, 'egy tool_use');
  assert.strictEqual(r.toolCalls[0].function.name, 'get_weather');
  assert.deepStrictEqual(JSON.parse(r.toolCalls[0].function.arguments), { city: 'Budapest' }, 'a tool_use bemenete összeáll a darabokból');
  assert.strictEqual(r.finishReason, 'tool_calls');
  const req1 = seen.anthropic[0];
  assert.strictEqual(req1.system, 'Te egy segítőkész asszisztens vagy.', 'a rendszerüzenet külön system mezőbe kerül');
  assert.ok(!req1.messages.some((m) => m.role === 'system'), 'a rendszerüzenet kikerül a messages listából');
  assert.strictEqual(req1.tools[0].input_schema.properties.city.type, 'string', 'az eszköz input_schema formátumban megy');
  assert.strictEqual(req1.temperature, 0.4);
  console.log('OK Anthropic stream + tool_use');

  // ---- Anthropic: 2. kör, tool_result visszaküldése ----
  messages.push({ role: 'assistant', content: r.content, tool_calls: r.toolCalls });
  messages.push({ role: 'tool', tool_call_id: r.toolCalls[0].id, content: '{"temp":21}' });
  r = await llm.streamChat({ provider: { type: 'anthropic', baseUrl: anthropicUrl, model: 'claude-sonnet-4-5' }, apiKey: 'sk-ant-test', messages, tools: TOOLS });
  assert.strictEqual(r.content, 'Budapesten 21 fok van.');
  assert.strictEqual(r.toolCalls.length, 0);
  const req2 = seen.anthropic[1];
  const lastMsg = req2.messages[req2.messages.length - 1];
  assert.strictEqual(lastMsg.role, 'user', 'a tool_result user üzenetként megy');
  assert.strictEqual(lastMsg.content[0].type, 'tool_result');
  assert.strictEqual(lastMsg.content[0].tool_use_id, r.toolCalls[0] ? r.toolCalls[0].id : messages[2].tool_calls[0].id);
  const assistantMsg = req2.messages[req2.messages.length - 2];
  assert.ok(assistantMsg.content.some((b) => b.type === 'tool_use' && b.name === 'get_weather'), 'az assistant tool_use blokkot tartalmaz');
  console.log('OK Anthropic tool_result kör');

  // ---- Gemini: modelllista (csak generateContent képes modellek) ----
  models = await llm.listModels({ type: 'gemini', baseUrl: geminiUrl }, 'gem-test');
  assert.deepStrictEqual(models, ['gemini-2.5-flash'], 'Gemini modelllista szűrve');
  console.log('OK Gemini modelllista');

  // ---- Gemini: 1. kör, functionCall ----
  deltas = '';
  const gMessages = [
    { role: 'system', content: 'Te egy segítőkész asszisztens vagy.' },
    { role: 'user', content: 'Milyen idő van Budapesten?' }
  ];
  r = await llm.streamChat({ provider: { type: 'gemini', baseUrl: geminiUrl, model: 'gemini-2.5-flash' }, apiKey: 'gem-test', messages: gMessages, tools: [...TOOLS, ...NASTY_TOOLS], temperature: 0.5, onDelta: (d) => { deltas += d; } });
  assert.strictEqual(r.content, 'Megnézem az időjárást.');
  assert.strictEqual(deltas, r.content);
  assert.strictEqual(r.toolCalls.length, 1, 'egy functionCall');
  assert.strictEqual(r.toolCalls[0].function.name, 'get_weather');
  assert.deepStrictEqual(JSON.parse(r.toolCalls[0].function.arguments), { city: 'Budapest' });
  const g1 = seen.gemini[0];
  assert.strictEqual(g1.systemInstruction.parts[0].text, 'Te egy segítőkész asszisztens vagy.', 'a rendszerüzenet systemInstruction');
  assert.strictEqual(g1.contents[0].role, 'user');
  assert.strictEqual(g1.tools[0].functionDeclarations[0].name, 'get_weather');
  assert.ok(!('additionalProperties' in g1.tools[0].functionDeclarations[0].parameters), 'a Gemini nem támogatott séma kulcsai kimaradnak');
  assert.deepStrictEqual(geminiToolsError(g1), [], 'a Gemini elutasítaná a nem támogatott séma kulcsokat, de a kérés tiszta');
  assert.strictEqual(g1.tools[0].functionDeclarations.length, 2, 'az MCP-eszköz is bekerül a deklarációk közé');
  assert.strictEqual(g1.tools[0].functionDeclarations[1].name, 'mcp_playwright_browser_click');
  console.log('OK Gemini stream + functionCall');

  // ---- Gemini: eszközsémák tisztítása (MCP/zod sémák: propertyNames, exclusiveMinimum, const, $ref, oneOf, allOf…) ----
  const nastyDecl = g1.tools[0].functionDeclarations[1];
  const np = nastyDecl.parameters;
  assert.strictEqual(np.type, 'object', 'a paraméterek gyökere objektum');
  assert.ok(!('$schema' in np) && !('additionalProperties' in np) && !('propertyNames' in np) && !('$defs' in np), 'a nem támogatott gyökérkulcsok kimaradnak');
  assert.deepStrictEqual(np.required, ['element'], 'a required csak a létező tulajdonságokat sorolja fel');
  assert.deepStrictEqual(np.properties.count, { type: 'integer', minimum: 0, maximum: 10 }, 'exclusiveMinimum/Maximum → minimum/maximum');
  assert.deepStrictEqual(np.properties.mode, { type: 'string', enum: ['fast'] }, 'const szöveg → enum');
  assert.deepStrictEqual(np.properties.ref, { type: 'string', description: 'Hivatkozás', pattern: '^e[0-9]+$' }, '$ref feloldva a $defs-ből');
  assert.strictEqual(np.properties.nested.type, 'object', 'a hivatkozott objektum séma behelyettesítve');
  assert.deepStrictEqual(np.properties.nested.required, ['name']);
  assert.strictEqual(np.properties.nested.properties.child.type, 'object', 'az önmagára hivatkozó séma mélységig feloldva');
  assert.deepStrictEqual(np.properties.opt, { type: 'string', nullable: true }, 'type: [string, null] → string + nullable');
  assert.strictEqual(np.properties.level.type, 'integer', 'a szám-felsorolás típusa integer');
  assert.ok(!('enum' in np.properties.level) && /Lehetséges értékek: 1, 2, 3/.test(np.properties.level.description || ''), 'a nem szöveges enum a leírásba kerül');
  assert.deepStrictEqual(np.properties.choice, { anyOf: [{ type: 'string' }, { type: 'number' }] }, 'oneOf → anyOf');
  assert.deepStrictEqual(np.properties.both, { type: 'object', properties: { a: { type: 'string' }, b: { type: 'number' } }, required: ['a'] }, 'allOf összefésülve');
  assert.deepStrictEqual(np.properties.fmt, { type: 'string' }, 'az ismeretlen formátum (uuid) kimarad');
  assert.deepStrictEqual(np.properties.okfmt, { type: 'string', format: 'date-time' }, 'az ismert formátum megmarad');
  assert.deepStrictEqual(np.properties.secret, { type: 'string', description: 'Titok', pattern: '^[a-z]+$', minLength: 2, maxLength: 8 }, 'a címből leírás lesz, az examples/readOnly kimarad');
  assert.deepStrictEqual(np.properties.map, { type: 'object' }, 'a szabad kulcsú objektum propertyNames/additionalProperties nélkül');
  assert.deepStrictEqual(np.properties.tuple, { type: 'array', items: { type: 'string' }, minItems: 1 }, 'a tuple items sémából az első elem marad');
  assert.deepStrictEqual(np.properties.empty, { type: 'string' }, 'az üres séma szöveggé válik');
  assert.deepStrictEqual(np.properties.button, { type: 'string', enum: ['left', 'right'] }, 'a szöveges enum megmarad, a default kimarad');
  // A valódi 48 beépített eszköz és a rossz MCP-séma együtt is tiszta a Gemini számára.
  const allBody = llm.buildGeminiBody({ messages: [{ role: 'user', content: 'szia' }], tools: [...ALL_TOOLS, ...NASTY_TOOLS], model: 'gemini-2.5-flash' });
  assert.strictEqual(allBody.tools[0].functionDeclarations.length, ALL_TOOLS.length + 1, 'minden beépített eszköz és az MCP-eszköz is bekerül');
  const allBad = geminiToolsError(allBody);
  assert.deepStrictEqual(allBad, [], `a Gemini minden deklarációt elfogad (hibák: ${allBad.slice(0, 5).join(' | ')})`);
  for (const d of allBody.tools[0].functionDeclarations) {
    assert.strictEqual(d.parameters && d.parameters.type, 'object', `${d.name}: a paraméterek objektum sémával mennek`);
  }
  console.log('OK Gemini eszközséma-tisztítás (48 beépített eszköz + MCP/zod séma)');

  // ---- Gemini: 2. kör, functionResponse ----
  gMessages.push({ role: 'assistant', content: r.content, tool_calls: r.toolCalls });
  gMessages.push({ role: 'tool', tool_call_id: r.toolCalls[0].id, content: '{"temp":21}' });
  r = await llm.streamChat({ provider: { type: 'gemini', baseUrl: geminiUrl, model: 'gemini-2.5-flash' }, apiKey: 'gem-test', messages: gMessages, tools: TOOLS });
  assert.strictEqual(r.content, 'Budapesten 21 fok van.');
  const g2 = seen.gemini[1];
  const lastG = g2.contents[g2.contents.length - 1];
  assert.strictEqual(lastG.role, 'user', 'a functionResponse user körként megy');
  assert.strictEqual(lastG.parts[0].functionResponse.name, 'get_weather', 'a functionResponse az eszköz nevével megy');
  assert.ok(g2.contents.some((c) => c.role === 'model' && c.parts.some((p) => p.functionCall)), 'a modell functionCall kör benne van');
  console.log('OK Gemini functionResponse kör');

  // ---- Gemini 3: gondolati aláírás (thoughtSignature) visszaküldése ----
  deltas = '';
  const g3Messages = [
    { role: 'system', content: 'Te egy segítőkész asszisztens vagy.' },
    { role: 'user', content: 'Milyen idő van Budapesten?' }
  ];
  r = await llm.streamChat({ provider: { type: 'gemini', baseUrl: geminiUrl, model: 'gemini-3-flash-preview' }, apiKey: 'gem-test', messages: g3Messages, tools: TOOLS, onDelta: (d) => { deltas += d; } });
  assert.strictEqual(r.content, 'Megnézem az időjárást.', 'a gondolati összefoglaló (thought: true) nem kerül a válaszba');
  assert.strictEqual(deltas, r.content, 'a delta visszahívás sem kapja meg a gondolati szöveget');
  assert.strictEqual(r.toolCalls.length, 1, 'egy functionCall (Gemini 3)');
  assert.strictEqual(r.toolCalls[0].thoughtSignature, 'sig-fc-1', 'a functionCall aláírása megmarad a tool_calls-ban');
  assert.strictEqual(r.thoughtSignature, 'sig-thought-0', 'a válasz utolsó aláírása is megmarad');
  g3Messages.push({ role: 'assistant', content: r.content, tool_calls: r.toolCalls });
  g3Messages.push({ role: 'tool', tool_call_id: r.toolCalls[0].id, content: '{"temp":21}' });
  r = await llm.streamChat({ provider: { type: 'gemini', baseUrl: geminiUrl, model: 'gemini-3-flash-preview' }, apiKey: 'gem-test', messages: g3Messages, tools: TOOLS });
  assert.strictEqual(r.content, 'Budapesten 21 fok van.', 'a Gemini 3 elfogadja a visszaküldött aláírást');
  const g3Second = seen.gemini3[1];
  const g3FcPart = g3Second.contents.find((c) => c.role === 'model').parts.find((p) => p.functionCall);
  assert.strictEqual(g3FcPart.thoughtSignature, 'sig-fc-1', 'a kérésben a functionCall mellett változatlanul megy vissza az aláírás');
  // Aláírás nélküli előzmény (pl. más szolgáltatótól): a hivatalos kihagyás jelölő kerül a functionCall-ra, hogy ne legyen 400.
  await llm.streamChat({ provider: { type: 'gemini', baseUrl: geminiUrl, model: 'gemini-3-flash-preview' }, apiKey: 'gem-test', messages: [
    { role: 'user', content: 'Milyen idő van Budapesten?' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_x', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Budapest"}' } }] },
    { role: 'tool', tool_call_id: 'call_x', content: '{"temp":21}' }
  ], tools: TOOLS });
  const g3Third = seen.gemini3[2];
  const g3SkipPart = g3Third.contents.find((c) => c.role === 'model').parts.find((p) => p.functionCall);
  assert.strictEqual(g3SkipPart.thoughtSignature, 'skip_thought_signature_validator', 'aláírás nélküli előzménynél a kihagyás jelölő kerül a functionCall-ra');
  // Gemini 2.5 esetén nem kell aláírás: ott nem kerül kihagyás jelölő a functionCall-ra.
  const g25Second = seen.gemini[1];
  const g25FcPart = g25Second.contents.find((c) => c.role === 'model').parts.find((p) => p.functionCall);
  assert.ok(!g25FcPart.thoughtSignature, 'a Gemini 2.5 functionCall-ján nincs kényszerített aláírás');
  console.log('OK Gemini 3 thoughtSignature visszaküldése');

  // ---- Hibakezelés ----
  await assert.rejects(() => llm.streamChat({ provider: { type: 'anthropic', baseUrl: 'http://127.0.0.1:1/v1', model: 'x' }, apiKey: 'k', messages: [{ role: 'user', content: 'szia' }] }), /Nem sikerült elérni az Anthropic/, 'Anthropic elérési hibaüzenet');
  await assert.rejects(() => llm.streamChat({ provider: { type: 'gemini', baseUrl: 'http://127.0.0.1:1/v1beta', model: 'x' }, apiKey: 'k', messages: [{ role: 'user', content: 'szia' }] }), /Nem sikerült elérni a Google Gemini/, 'Gemini elérési hibaüzenet');
  console.log('OK hibakezelés');

  anthropic.close(); gemini.close();
  console.log('LLM önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
