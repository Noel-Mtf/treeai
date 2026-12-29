'use strict';
/*
 * 0.2.8: ár- és tokenhasználat-önteszt.
 * - pricing.js: listaár, saját ár, ismeretlen modell, becslés
 * - llm.js: topP / maxTokens a kérésekben (OpenAI-kompatibilis, Anthropic, Gemini),
 *   a streamelt válasz usage mezőjének összegyűjtése, stream_options újrapróba,
 *   demó mód becsült tokenhasználata
 * A hálózat helyett a global.fetch-et cseréli le egy egyszerű utánzatra.
 */
const assert = require('assert');
const pricing = require('../src/main/pricing');
const llm = require('../src/main/llm');

/* ------------------------------- pricing -------------------------------- */
const p41 = pricing.priceFor('openai/gpt-4.1-mini');
assert.ok(p41 && p41.input > 0 && p41.output > 0, 'a gpt-4.1-mini ára ismert (provider/ prefix nélkül is)');
const c1 = pricing.costOf('gpt-4.1-mini', { input: 1000, output: 500 }, {});
assert.ok(c1 && c1.source === 'table', 'listaárból számol');
assert.ok(Math.abs(c1.usd - ((1000 * p41.input + 500 * p41.output) / 1e6)) < 1e-9, 'a költség képlete: bemenet*ár/1M + kimenet*ár/1M');
const custom = pricing.costOf('sajat-modell-xyz', { input: 1000000, output: 1000000 }, { priceIn: 1.5, priceOut: 4 });
assert.ok(custom && custom.source === 'custom', 'saját ár felülírja az ismeretlen modellt is');
assert.ok(Math.abs(custom.usd - 5.5) < 1e-9, 'saját ár: 1,5 + 4 = 5,5 USD / 1M+1M token');
const override = pricing.costOf('gpt-4.1-mini', { input: 1000000, output: 0 }, { priceIn: 2, priceOut: 2 });
assert.ok(override && override.source === 'custom' && Math.abs(override.usd - 2) < 1e-9, 'saját ár a listás modellnél is elsőbbséget kap');
assert.strictEqual(pricing.costOf('teljesen-ismeretlen-modell', { input: 10, output: 10 }, {}), null, 'ismeretlen modell saját ár nélkül: null (nincs költség)');
assert.strictEqual(pricing.costOf('gpt-4.1-mini', { input: 0, output: 0 }, {}), null, 'nulla token: nincs költség');
assert.ok(pricing.estimateTokens('a'.repeat(400)) === 100, 'tokenbecslés: 4 karakter = 1 token');
console.log('OK pricing: listaár, saját ár, ismeretlen modell, becslés');

/* ------------------------------ fetch utánzat --------------------------- */
const calls = [];
let fetchHandler = null;
global.fetch = async (url, opts = {}) => {
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ url: String(url), body, headers: opts.headers || {} });
  return fetchHandler(String(url), body, opts);
};
const sseResp = (chunks) => new Response(chunks.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const jsonResp = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

(async () => {
  /* ------------------- OpenAI-kompatibilis: top_p, max_tokens, usage ------- */
  calls.length = 0;
  fetchHandler = () => sseResp([
    'data: {"choices":[{"delta":{"content":"Szia"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"!"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":5}}\n\n',
    'data: [DONE]\n\n'
  ]);
  let r = await llm.streamChat({
    provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', topP: 0.8, maxTokens: 256 },
    apiKey: 'sk-test', messages: [{ role: 'user', content: 'szia' }], temperature: 0.5
  });
  assert.strictEqual(r.content, 'Szia!', 'OpenAI streamelt válasz');
  assert.ok(r.usage && r.usage.input === 12 && r.usage.output === 5, 'az OpenAI stream utolsó, choices nélküli chunkjából is bejön a usage');
  const b1 = calls[0].body;
  assert.strictEqual(b1.top_p, 0.8, 'top_p bekerül a kérésbe');
  assert.strictEqual(b1.max_tokens, 256, 'max_tokens bekerül a kérésbe');
  assert.deepStrictEqual(b1.stream_options, { include_usage: true }, 'ismert szolgáltatónál kérjük a tokenhasználatot');
  assert.ok(calls[0].url.endsWith('/chat/completions'), 'a végpont /chat/completions');

  // o-sorozat / gpt-5: max_completion_tokens
  calls.length = 0;
  fetchHandler = () => sseResp(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', 'data: [DONE]\n\n']);
  await llm.streamChat({ provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'o3-mini', maxTokens: 900 }, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] });
  assert.strictEqual(calls[0].body.max_completion_tokens, 900, 'az o3-mini max_completion_tokens-t kap');
  assert.ok(!('max_tokens' in calls[0].body), 'az o3-mini nem kap max_tokens-t');
  assert.ok(!('top_p' in calls[0].body), 'topP nélkül nincs top_p a kérésben');

  // 400 + stream_options: újrapróba nélküle
  calls.length = 0;
  let n = 0;
  fetchHandler = () => {
    n += 1;
    if (n === 1) return jsonResp(400, { error: { message: "Unrecognized request argument supplied: stream_options" } });
    return sseResp(['data: {"choices":[{"delta":{"content":"másodszor"}}]}\n\n', 'data: [DONE]\n\n']);
  };
  r = await llm.streamChat({ provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' }, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] });
  assert.strictEqual(r.content, 'másodszor', 'stream_options miatti 400 után újrapróba nélküle');
  assert.strictEqual(calls.length, 2, 'két kérés történt');
  assert.ok(calls[0].body.stream_options && !calls[1].body.stream_options, 'az első kérésben volt, a másodikban már nincs stream_options');

  // nem streamelt válasz usage-dzsel
  calls.length = 0;
  fetchHandler = () => jsonResp(200, { choices: [{ message: { content: 'Nem streamelt' } }], usage: { prompt_tokens: 30, completion_tokens: 9 } });
  r = await llm.streamChat({ provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' }, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] });
  assert.strictEqual(r.content, 'Nem streamelt', 'nem streamelt válasz szövege');
  assert.ok(r.usage && r.usage.input === 30 && r.usage.output === 9, 'nem streamelt válasznál is van usage');

  // ismeretlen helyi végpont: nem kérünk stream_options-t
  calls.length = 0;
  fetchHandler = () => sseResp(['data: {"choices":[{"delta":{"content":"helyi"}}]}\n\n', 'data: [DONE]\n\n']);
  await llm.streamChat({ provider: { type: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3' }, apiKey: 'k', messages: [{ role: 'user', content: 'x' }] });
  assert.ok(!('stream_options' in calls[0].body), 'helyi (nem ismert) végpontnál nem kérünk stream_options-t');
  console.log('OK OpenAI-kompatibilis: top_p, maxTokens, usage, stream_options újrapróba');

  /* ------------------------------- Anthropic ------------------------------ */
  calls.length = 0;
  fetchHandler = () => sseResp([
    'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","role":"assistant","usage":{"input_tokens":21,"output_tokens":1}}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Helló"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n'
  ]);
  r = await llm.streamChat({
    provider: { type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5', topP: 0.9, maxTokens: 512 },
    apiKey: 'sk-ant', messages: [{ role: 'user', content: 'szia' }], temperature: 0.6
  });
  assert.strictEqual(r.content, 'Helló', 'Anthropic streamelt válasz');
  assert.ok(r.usage && r.usage.input === 21 && r.usage.output === 7, 'Anthropic usage: message_start bemenet + message_delta kimenet');
  const ab = calls[0].body;
  assert.strictEqual(ab.top_p, 0.9, 'Anthropic: top_p a kérésben');
  assert.ok(!('temperature' in ab), 'Anthropic: top_p mellett nem küldünk temperature-t');
  assert.strictEqual(ab.max_tokens, 512, 'Anthropic: max_tokens a beállított érték');
  const ab2 = llm.buildAnthropicBody({ provider: { type: 'anthropic', model: 'claude-sonnet-4-5', maxTokens: 100 }, messages: [{ role: 'user', content: 'x' }], temperature: 0.3 });
  assert.strictEqual(ab2.temperature, 0.3, 'Anthropic: topP nélkül a temperature megy');
  assert.ok(!('top_p' in ab2), 'Anthropic: topP nélkül nincs top_p');
  console.log('OK Anthropic: top_p/temperature csere, max_tokens, usage');

  /* --------------------------------- Gemini ------------------------------- */
  calls.length = 0;
  fetchHandler = () => sseResp([
    'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Gemini válasz"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":15,"candidatesTokenCount":6,"totalTokenCount":21}}\n\n'
  ]);
  r = await llm.streamChat({
    provider: { type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', topP: 0.7, maxTokens: 1024 },
    apiKey: 'gem-key', messages: [{ role: 'user', content: 'szia' }], temperature: 0.4
  });
  assert.strictEqual(r.content, 'Gemini válasz', 'Gemini streamelt válasz');
  assert.ok(r.usage && r.usage.input === 15 && r.usage.output === 6, 'Gemini usageMetadata -> usage');
  const gc = calls[0].body.generationConfig;
  assert.ok(gc && gc.topP === 0.7 && gc.maxOutputTokens === 1024, 'Gemini generationConfig: topP és maxOutputTokens');
  const gb = llm.buildGeminiBody({ messages: [{ role: 'user', content: 'x' }], tools: [], model: 'gemini-2.5-flash', provider: { topP: 0.5 } });
  assert.strictEqual(gb.generationConfig.topP, 0.5, 'buildGeminiBody: topP a providerből');
  assert.ok(!('maxOutputTokens' in gb.generationConfig), 'buildGeminiBody: maxTokens nélkül nincs maxOutputTokens');
  console.log('OK Gemini: generationConfig topP/maxOutputTokens, usageMetadata');

  /* --------------------------------- Demó --------------------------------- */
  r = await llm.streamChat({ provider: { type: 'demo' }, messages: [{ role: 'user', content: 'Szia, hogy vagy?' }] });
  assert.ok(r.usage && r.usage.estimated === true && r.usage.input > 0 && r.usage.output > 0, 'demó mód: becsült tokenhasználat');
  console.log('OK demó: becsült tokenhasználat');
  console.log('Minden ár- és tokenhasználat-önteszt sikeres.');
})().catch((e) => { console.error('HIBA:', e); process.exit(1); });
