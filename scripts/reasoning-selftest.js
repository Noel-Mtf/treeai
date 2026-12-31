'use strict';
/* TreeAI 0.3.9 – chatenkénti gondolkodási szint önteszt:
 *   - szintnév-szűrő és modell-támogatás (OpenAI, Anthropic, Gemini)
 *   - Anthropic thinking blokk + thinking_delta → gondolatmenet
 *   - Gemini thinkingConfig.thinkingBudget + thought rész → gondolatmenet
 *   - OpenAI reasoning_effort + reasoning_content → gondolatmenet (stream és nem stream)
 *   - a szint mentése a beszélgetéshez és átvitele a chat-szinkronban */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-reasoning-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const llm = require('../src/main/llm');
const chatSync = require('../src/main/chat-sync');
const notesSync = require('../src/main/notes-sync');

function sse(res, events) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  for (const e of events) res.write(e);
  res.end();
}
const msgs = [{ role: 'user', content: 'Mennyi 17*23? Gondold át.' }];

(async () => {
  try {
    /* ---------- 1. szintek és modell-támogatás ---------- */
    assert.deepStrictEqual(llm.REASONING_LEVELS, ['off', 'low', 'medium', 'high']);
    assert.strictEqual(llm.normReasoning('HIGH'), 'high');
    assert.strictEqual(llm.normReasoning('  off '), 'off');
    assert.strictEqual(llm.normReasoning(''), '');
    assert.strictEqual(llm.normReasoning('turbo'), '');
    assert.strictEqual(llm.normReasoning(null), '');
    assert.ok(llm.modelSupportsReasoning('openai', 'o3-mini'), 'o3-mini támogatott');
    assert.ok(llm.modelSupportsReasoning('openai', 'gpt-5-mini'), 'gpt-5 támogatott');
    assert.ok(llm.modelSupportsReasoning('openai', 'deepseek/deepseek-r1'), 'deepseek-r1 támogatott');
    assert.ok(!llm.modelSupportsReasoning('openai', 'gpt-4o-mini'), 'gpt-4o-mini nem támogatott');
    assert.ok(llm.modelSupportsReasoning('anthropic', 'claude-sonnet-4-5'), 'claude-sonnet-4-5 támogatott');
    assert.ok(!llm.modelSupportsReasoning('anthropic', 'claude-3-haiku-20240307'), 'claude-3-haiku nem támogatott');
    assert.ok(llm.modelSupportsReasoning('gemini', 'gemini-2.5-flash'), 'gemini-2.5-flash támogatott');
    assert.ok(llm.modelSupportsReasoning('gemini', 'gemini-3-pro-preview'), 'gemini-3 támogatott');
    assert.ok(!llm.modelSupportsReasoning('gemini', 'gemini-1.5-pro'), 'gemini-1.5 nem támogatott');
    console.log('OK 1. szintek és modell-támogatás');

    /* ---------- 2. Anthropic kérés összeállítása ---------- */
    const aMed = llm.buildAnthropicBody({ provider: { model: 'claude-sonnet-4-5' }, messages: msgs, temperature: 0.5, reasoning: 'medium' });
    assert.deepStrictEqual(aMed.thinking, { type: 'enabled', budget_tokens: 4096 });
    assert.ok(aMed.max_tokens >= 4096 + 4096, 'a max_tokens nagyobb a gondolkodási keretnél');
    assert.strictEqual(aMed.temperature, undefined, 'thinking mellett nincs temperature');
    assert.strictEqual(aMed.top_p, undefined);
    assert.strictEqual(llm.buildAnthropicBody({ provider: { model: 'claude-sonnet-4-5' }, messages: msgs, reasoning: 'low' }).thinking.budget_tokens, 1024);
    assert.strictEqual(llm.buildAnthropicBody({ provider: { model: 'claude-sonnet-4-5' }, messages: msgs, reasoning: 'high' }).thinking.budget_tokens, 16000);
    const aOff = llm.buildAnthropicBody({ provider: { model: 'claude-sonnet-4-5' }, messages: msgs, temperature: 0.5, reasoning: 'off' });
    assert.strictEqual(aOff.thinking, undefined, 'kikapcsolt szintnél nincs thinking');
    assert.strictEqual(aOff.temperature, 0.5);
    const aOld = llm.buildAnthropicBody({ provider: { model: 'claude-3-haiku-20240307' }, messages: msgs, reasoning: 'high' });
    assert.strictEqual(aOld.thinking, undefined, 'nem támogató modellnél nincs thinking (nem hibázik)');
    console.log('OK 2. Anthropic thinking blokk');

    /* ---------- 3. Gemini kérés összeállítása ---------- */
    const gHigh = llm.buildGeminiBody({ model: 'gemini-2.5-flash', provider: {}, messages: msgs, reasoning: 'high' });
    assert.deepStrictEqual(gHigh.generationConfig.thinkingConfig, { thinkingBudget: 24576, includeThoughts: true });
    const gMed = llm.buildGeminiBody({ model: 'gemini-2.5-flash', provider: {}, messages: msgs, reasoning: 'medium' });
    assert.strictEqual(gMed.generationConfig.thinkingConfig.thinkingBudget, 8192);
    const gOff = llm.buildGeminiBody({ model: 'gemini-2.5-flash', provider: {}, messages: msgs, reasoning: 'off' });
    assert.deepStrictEqual(gOff.generationConfig.thinkingConfig, { thinkingBudget: 0, includeThoughts: false });
    const gProOff = llm.buildGeminiBody({ model: 'gemini-2.5-pro', provider: {}, messages: msgs, reasoning: 'off' });
    assert.strictEqual(gProOff.generationConfig.thinkingConfig.thinkingBudget, 128, 'a 2.5 Pro nem kapcsolható ki teljesen');
    const gOld = llm.buildGeminiBody({ model: 'gemini-1.5-pro', provider: {}, messages: msgs, reasoning: 'high' });
    assert.strictEqual(gOld.generationConfig && gOld.generationConfig.thinkingConfig, undefined, 'nem támogató Gemini modellnél nincs thinkingConfig');
    console.log('OK 3. Gemini thinkingConfig');

    /* ---------- 4. Anthropic stream: thinking_delta → onReasoning ---------- */
    const seen = { anthropic: null, gemini: null, openai: [] };
    const anth = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen.anthropic = JSON.parse(body);
        sse(res, [
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"17*23 = 391. "}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Ellenőrzöm: 17*20+17*3."}}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"391."}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ]);
      });
    });
    const anthUrl = await new Promise((r) => anth.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${anth.address().port}/v1`)));
    let rThink = '';
    const rA = await llm.streamChat({ provider: { type: 'anthropic', baseUrl: anthUrl, model: 'claude-sonnet-4-5' }, apiKey: 'sk-ant-test', messages: msgs, reasoning: 'medium', onReasoning: (d) => { rThink += d; } });
    assert.strictEqual(seen.anthropic.thinking.budget_tokens, 4096, 'a kérésben ott a thinking blokk');
    assert.strictEqual(rThink, '17*23 = 391. Ellenőrzöm: 17*20+17*3.');
    assert.strictEqual(rA.reasoning, rThink, 'a válaszban is megvan a gondolatmenet');
    assert.strictEqual(rA.content, '391.');
    console.log('OK 4. Anthropic stream gondolatmenet');

    /* ---------- 5. Gemini stream: thought rész → onReasoning ---------- */
    const gem = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen.gemini = JSON.parse(body);
        sse(res, [
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Először összeszorzom.","thought":true}]}}]}\n\n',
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"391."}]},"finishReason":"STOP"}]}\n\n'
        ]);
      });
    });
    const gemUrl = await new Promise((r) => gem.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${gem.address().port}/v1beta`)));
    let gThink = '';
    const rG = await llm.streamChat({ provider: { type: 'gemini', baseUrl: gemUrl, model: 'gemini-2.5-flash' }, apiKey: 'gem-test', messages: msgs, reasoning: 'high', onReasoning: (d) => { gThink += d; } });
    assert.deepStrictEqual(seen.gemini.generationConfig.thinkingConfig, { thinkingBudget: 24576, includeThoughts: true });
    assert.strictEqual(gThink, 'Először összeszorzom.');
    assert.strictEqual(rG.reasoning, 'Először összeszorzom.');
    assert.strictEqual(rG.content, '391.');
    console.log('OK 5. Gemini stream gondolatmenet');

    /* ---------- 6. OpenAI stream: reasoning_effort + reasoning_content ---------- */
    const oa = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen.openai.push(JSON.parse(body));
        sse(res, [
          'data: {"choices":[{"delta":{"reasoning_content":"Lépésenként számolok."}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"391."}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n'
        ]);
      });
    });
    const oaUrl = await new Promise((r) => oa.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${oa.address().port}/v1`)));
    let oThink = '';
    const rO = await llm.streamChat({ provider: { type: 'openai', baseUrl: oaUrl, model: 'o3-mini' }, apiKey: 'sk-test', messages: msgs, temperature: 0.5, reasoning: 'low', onReasoning: (d) => { oThink += d; } });
    assert.strictEqual(seen.openai[0].reasoning_effort, 'low');
    assert.strictEqual(seen.openai[0].temperature, undefined, 'reasoning_effort mellett nincs temperature');
    assert.strictEqual(oThink, 'Lépésenként számolok.');
    assert.strictEqual(rO.reasoning, 'Lépésenként számolok.');
    assert.strictEqual(rO.content, '391.');
    // nem támogató modell: a szintet egyszerűen kihagyjuk, a temperature marad
    await llm.streamChat({ provider: { type: 'openai', baseUrl: oaUrl, model: 'gpt-4o-mini' }, apiKey: 'sk-test', messages: msgs, temperature: 0.3, reasoning: 'high' });
    assert.strictEqual(seen.openai[1].reasoning_effort, undefined, 'nem támogató modellnél nincs reasoning_effort');
    assert.strictEqual(seen.openai[1].temperature, 0.3);
    // 'off' szint: szintén nincs reasoning_effort
    await llm.streamChat({ provider: { type: 'openai', baseUrl: oaUrl, model: 'o3-mini' }, apiKey: 'sk-test', messages: msgs, reasoning: 'off' });
    assert.strictEqual(seen.openai[2].reasoning_effort, undefined);
    console.log('OK 6. OpenAI reasoning_effort és gondolatmenet');

    /* ---------- 7. mentés a beszélgetéshez ---------- */
    config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const conv = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Gondolkodás próba' });
    store.setConversationReasoning(conv.id, 'HIGH');
    assert.strictEqual(store.getConversation(conv.id).reasoning, 'high', 'a szint a beszélgetéshez mentődik');
    store.setConversationReasoning(conv.id, '');
    assert.strictEqual(store.getConversation(conv.id).reasoning, undefined, 'az alap szint törli a mezőt');
    store.setConversationReasoning(conv.id, 'medium');
    assert.strictEqual(store.getConversation(conv.id).reasoning, 'medium');
    store.setConversationReasoning(conv.id, 'bogus');
    assert.strictEqual(store.getConversation(conv.id).reasoning, undefined, 'érvénytelen értéket nem fogad el');
    store.setConversationReasoning(conv.id, 'high');
    console.log('OK 7. szint mentése a beszélgetéshez');

    /* ---------- 8. chat-szinkron: a szint és a gondolatmenet átmegy ---------- */
    const saved = store.getConversation(conv.id);
    saved.messages.push({ id: 'm1', role: 'user', content: 'Mennyi 17*23?', createdAt: new Date().toISOString() });
    saved.messages.push({ id: 'm2', role: 'assistant', content: '391.', reasoning: '17*20=340, 17*3=51, összesen 391.', createdAt: new Date().toISOString() });
    const payload = chatSync.payloadOf(saved);
    assert.strictEqual(payload.reasoning, 'high', 'a payload tartalmazza a gondolkodási szintet');
    assert.strictEqual(payload.messages[1].reasoning, '17*20=340, 17*3=51, összesen 391.');
    const back = chatSync.convFromPayload(JSON.parse(JSON.stringify(payload)));
    assert.strictEqual(back.reasoning, 'high', 'visszaolvasva is megvan a szint');
    assert.strictEqual(back.messages[1].reasoning, '17*20=340, 17*3=51, összesen 391.');
    // titkosított boríték oda-vissza
    const fields = chatSync.encryptedFields(saved.id, payload, Date.parse(saved.updatedAt), false, 'desktop', 'szinkron-kód-039', notesSync.roomId('szinkron-kód-039'));
    const docs = chatSync.decodeRemoteDocs([{ _id: saved.id, ...fields }], 'szinkron-kód-039', notesSync.roomId('szinkron-kód-039'));
    assert.strictEqual(docs.length, 1);
    const dec = chatSync.convFromPayload(docs[0].payload);
    assert.strictEqual(dec.reasoning, 'high');
    assert.strictEqual(dec.messages[1].reasoning, '17*20=340, 17*3=51, összesen 391.');
    // alapértelmezett szint: a payload üres szöveget hordoz, a visszaolvasás nem tesz mezőt
    const plain = chatSync.convFromPayload(chatSync.payloadOf({ ...saved, reasoning: undefined }));
    assert.strictEqual(plain.reasoning, undefined);
    console.log('OK 8. chat-szinkron (szint + gondolatmenet)');

    anth.close(); gem.close(); oa.close();
    console.log('Gondolkodási szint önteszt: MINDEN RENDBEN');
    process.exit(0);
  } catch (err) {
    console.error('Gondolkodási szint önteszt HIBA:', err);
    process.exit(1);
  }
})();
