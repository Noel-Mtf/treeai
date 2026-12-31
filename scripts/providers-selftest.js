'use strict';
/*
 * TreeAI 0.3.6 – Több szolgáltató / több modell önteszt.
 * 1. Szolgáltatói előbeállítások: legalább 15 szolgáltató, köztük az NVIDIA NIM (OpenAI-kompatibilis,
 *    https://integrate.api.nvidia.com/v1), kész modell- és képmodell-listákkal, kulcs-beszerzési címekkel.
 * 2. „preset|modell” hivatkozások felbontása és a szolgáltatóváltás (végpont + protokoll).
 * 3. Szolgáltatónkénti API kulcsok a vaultban (titkosítva, nem olvasható szövegként a fájlban).
 * 4. Képgenerálás több úton, helyi utánzó szerverekkel:
 *    - OpenAI-kompatibilis /images/generations (b64_json) – NVIDIA NIM kulccsal,
 *    - NVIDIA NIM artifacts[0].base64 válasz,
 *    - Google Gemini generateContent inline kép (gemini-2.5-flash-image),
 *    - Stability AI v2beta multipart (Accept: image/*),
 *    - külön kép szolgáltató (imagePreset) a chat szolgáltatótól függetlenül,
 *    - hiányzó kulcs → érthető hibaüzenet, nem hív hálózatot.
 * 5. A generate_image eszköz be van építve (chatben kérhető kép, a kártya a festőben nyitható).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-providers-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const providers = require('../src/main/providers');
const imagegen = require('../src/main/imagegen');
const tools = require('../src/main/tools');
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
function tinyJpeg() { return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]); }

(async () => {
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();
  const agent = store.listAgents()[0];

  /* ---------- 1. Előbeállítások ---------- */
  assert.ok(Array.isArray(providers.PRESETS) && providers.PRESETS.length >= 15, 'legalább 15 szolgáltató');
  const ids = providers.PRESETS.map((p) => p.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'egyedi szolgáltató azonosítók');
  for (const need of ['openai', 'anthropic', 'gemini', 'deepseek', 'groq', 'openrouter', 'mistral', 'xai', 'nvidia', 'together', 'fireworks', 'cerebras', 'perplexity', 'ollama', 'lmstudio', 'custom']) {
    assert.ok(ids.includes(need), `van ${need} szolgáltató`);
  }
  const nv = providers.get('nvidia');
  assert.strictEqual(nv.baseUrl, 'https://integrate.api.nvidia.com/v1', 'NVIDIA NIM végpont');
  assert.strictEqual(nv.type, 'nvidia', 'NVIDIA NIM típus (OpenAI-kompatibilis út)');
  assert.ok(nv.models.length >= 4, 'NVIDIA chat modellek');
  assert.ok(nv.imageModels.some((m) => /flux/i.test(m)), 'NVIDIA NIM FLUX képmodell');
  assert.ok(/build\.nvidia\.com/.test(nv.keyUrl), 'NVIDIA kulcs beszerzési cím');
  for (const p of providers.PRESETS) {
    if (['demo', 'custom', 'ollama', 'lmstudio'].includes(p.id)) continue;
    assert.ok(/^https:\/\//.test(p.baseUrl), `${p.id} baseUrl https`);
    assert.ok(p.models.length > 0 || p.imageModels.length > 0, `${p.id} kész modelllista`);
  }
  const imgModels = providers.allImageModels().map((m) => m.model);
  for (const m of ['gpt-image-1', 'dall-e-3', 'gemini-2.5-flash-image', 'black-forest-labs/flux.1-dev', 'black-forest-labs/FLUX.1-schnell-Free', 'accounts/fireworks/models/flux-1-schnell', 'google/gemini-2.5-flash-image', 'grok-2-image']) {
    assert.ok(imgModels.includes(m), `képmodell a listában: ${m}`);
  }
  assert.ok(providers.allChatModels().some((m) => m.ref === 'nvidia|meta/llama-3.3-70b-instruct'), 'NVIDIA chat modell hivatkozás');
  assert.ok(providers.needsKey('nvidia') && !providers.needsKey('ollama') && !providers.needsKey('demo'), 'kulcsigény szolgáltatónként');
  console.log(`OK előbeállítások (${providers.PRESETS.length} szolgáltató, ${providers.allChatModels().length} chat modell, ${imgModels.length} képmodell)`);

  /* ---------- 2. Hivatkozás és váltás ---------- */
  assert.deepStrictEqual(providers.parseModelRef('nvidia|meta/llama-3.3-70b-instruct'), { preset: 'nvidia', model: 'meta/llama-3.3-70b-instruct' });
  assert.deepStrictEqual(providers.parseModelRef('gpt-4.1-mini'), { preset: '', model: 'gpt-4.1-mini' });
  assert.deepStrictEqual(providers.parseModelRef('ismeretlen|valami'), { preset: '', model: 'ismeretlen|valami' });
  const switched = providers.applyPreset({ type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' }, 'nvidia', 'meta/llama-3.3-70b-instruct');
  assert.strictEqual(switched.type, 'nvidia');
  assert.strictEqual(switched.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.strictEqual(switched.model, 'meta/llama-3.3-70b-instruct');
  const customKept = providers.applyPreset({ type: 'custom', baseUrl: 'https://sajat.example/v1', model: 'saját' }, 'custom', '');
  assert.strictEqual(customKept.baseUrl, 'https://sajat.example/v1', 'az egyéni végpont megmarad');
  console.log('OK preset|modell felbontás és szolgáltatóváltás');

  /* ---------- 3. Szolgáltatónkénti kulcsok ---------- */
  vault.setProviderKey('sk-openai-1', 'openai');
  vault.setProviderKey('nvapi-nvidia-2', 'nvidia');
  assert.strictEqual(vault.getProviderKey('openai'), 'sk-openai-1');
  assert.strictEqual(vault.getProviderKey('nvidia'), 'nvapi-nvidia-2');
  assert.strictEqual(vault.getProviderKey('gemini'), '', 'nincs kulcs -> üres');
  assert.strictEqual(vault.getProviderKey(), '', 'az aktív (legacy) kulcs még üres');
  vault.setProviderKey('aktív-kulcs-3');
  assert.strictEqual(vault.getProviderKey(), 'aktív-kulcs-3');
  assert.deepStrictEqual(vault.providerKeyPresets().sort(), ['nvidia', 'openai']);
  const vaultRaw = fs.readFileSync(paths.files.vault, 'utf8');
  assert.ok(!vaultRaw.includes('nvapi-nvidia-2'), 'a kulcs nem olvasható szövegként a vault.json-ban');
  assert.ok(!vaultRaw.includes('sk-openai-1'), 'a kulcs nem olvasható szövegként a vault.json-ban');
  vault.setProviderKey('', 'openai');
  assert.strictEqual(vault.getProviderKey('openai'), '', 'kulcs törlése szolgáltatónként');
  vault.setProviderKey('sk-openai-1', 'openai');
  console.log('OK szolgáltatónkénti titkosított API kulcsok');

  /* ---------- 4. Képgenerálás több úton (helyi utánzó szerverek) ---------- */
  let lastReq = null;
  const server = http.createServer((req, res2) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const entry = { url: req.url, method: req.method, auth: req.headers.authorization || '', accept: req.headers.accept || '', ctype: req.headers['content-type'] || '', body };
      lastReq = entry;
      if (req.url.includes('/images/generations')) {
        let json = {};
        try { json = JSON.parse(body); } catch (_) { /* ignore */ }
        res2.writeHead(200, { 'Content-Type': 'application/json' });
        if (/artifacts-test/.test(json.model || '')) res2.end(JSON.stringify({ artifacts: [{ base64: TINY_PNG }] }));
        else res2.end(JSON.stringify({ data: [{ b64_json: TINY_PNG }] }));
      } else if (req.url.includes(':generateContent')) {
        res2.writeHead(200, { 'Content-Type': 'application/json' });
        res2.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'íme' }, { inlineData: { mimeType: 'image/png', data: TINY_PNG } }] } }] }));
      } else if (req.url.includes('/v2beta/stable-image/generate/')) {
        res2.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res2.end(tinyJpeg());
      } else {
        res2.writeHead(404); res2.end('{}');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const local = `http://127.0.0.1:${port}/v1`;
  const baseProvider = () => ({ ...store.getSettings().provider });

  // 4a) NVIDIA NIM: OpenAI-kompatibilis /images/generations, Bearer kulcs, artifacts formátum is
  store.updateSettings({ provider: { ...baseProvider(), preset: 'nvidia', type: 'nvidia', baseUrl: local, model: 'meta/llama-3.3-70b-instruct', imagePreset: '', imageModel: 'black-forest-labs/flux.1-dev' } });
  vault.setProviderKey('nvapi-nvidia-2', 'nvidia');
  vault.setProviderKey('nvapi-nvidia-2'); // aktív kulcs is (mintha a Beállításokban mentették volna)
  let res = await imagegen.generate({ prompt: 'Kék hegyek naplementében', size: '1024x1024', agentId: agent.id, count: 1 });
  assert.ok(res.ok, `NVIDIA kép sikeres: ${res.error || ''}`);
  assert.strictEqual(res.demo, false);
  assert.strictEqual(res.imagePreset, 'nvidia');
  assert.strictEqual(res.imageModel, 'black-forest-labs/flux.1-dev');
  assert.ok(lastReq && lastReq.url === '/v1/images/generations', 'az /images/generations végpontot hívja');
  assert.strictEqual(lastReq.auth, 'Bearer nvapi-nvidia-2', 'a NVIDIA kulcsot küldi');
  assert.strictEqual(JSON.parse(lastReq.body).model, 'black-forest-labs/flux.1-dev');
  assert.ok(fs.existsSync(res.files[0].abs) && fs.readFileSync(res.files[0].abs).subarray(0, 4).toString('hex') === '89504e47', 'PNG mentve');
  // artifacts válasz
  res = await imagegen.generate({ prompt: 'Artifacts teszt', size: '512x512', agentId: agent.id, model: 'artifacts-test' });
  assert.ok(res.ok, `NVIDIA artifacts válasz: ${res.error || ''}`);
  assert.ok(res.files[0].abs.endsWith('.png'), 'az artifacts base64-ből PNG lesz');
  console.log('OK NVIDIA NIM képgenerálás (OpenAI-kompatibilis + artifacts válasz)');

  // 4b) Google Gemini inline kép
  store.updateSettings({ provider: { ...baseProvider(), preset: 'gemini', type: 'gemini', baseUrl: `http://127.0.0.1:${port}/v1beta`, model: 'gemini-2.5-flash', imagePreset: '', imageModel: 'gemini-2.5-flash-image' } });
  vault.setProviderKey('gemini-kulcs-4', 'gemini');
  vault.setProviderKey('gemini-kulcs-4');
  res = await imagegen.generate({ prompt: 'Víz alatti város', size: '1536x1024', agentId: agent.id });
  assert.ok(res.ok, `Gemini kép sikeres: ${res.error || ''}`);
  assert.ok(lastReq.url.includes('/models/gemini-2.5-flash-image:generateContent'), 'Gemini generateContent végpont');
  assert.ok(lastReq.url.includes('key=gemini-kulcs-4'), 'a Gemini kulcs a query-ben');
  const gBody = JSON.parse(lastReq.body);
  assert.deepStrictEqual(gBody.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
  assert.strictEqual(gBody.generationConfig.imageConfig.aspectRatio, '3:2', 'fekvő képhez 3:2 arány');
  console.log('OK Google Gemini képgenerálás (gemini-2.5-flash-image)');

  // 4c) Stability: a nyilvános képgeneráló végpontok megszűntek (410 endpoint_sunset) -> nem kínáljuk.
  //     A multipart kódút (fetchImageStability) egyéni végponttal (imageBaseUrl) működik.
  assert.ok(!providers.get('stability'), 'a Stability nem szerepel a kínált szolgáltatók között');
  assert.ok(!providers.allImageModels().some((m) => m.preset === 'stability'), 'nincs Stability képmodell a listában');
  const sbuf = await imagegen.fetchImageStability({ baseUrl: `http://127.0.0.1:${port}/stability`, apiKey: 'sk-stability-5', model: 'stable-image-core', prompt: 'Régi könyvtár' });
  assert.ok(lastReq.url.includes('/stability/v2beta/stable-image/generate/core'), 'Stability core végpont (egyéni base URL)');
  assert.strictEqual(lastReq.auth, 'Bearer sk-stability-5');
  assert.ok(/multipart\/form-data/.test(lastReq.ctype), 'multipart kérés');
  assert.ok(lastReq.accept.includes('image/'), 'Accept: image/*');
  assert.strictEqual(imagegen.mimeOf(sbuf), 'image/jpeg', 'JPEG válasz felismerése');
  store.updateSettings({ provider: { ...baseProvider(), preset: 'openai', type: 'openai', baseUrl: local, model: 'gpt-4.1-mini', imagePreset: 'custom', imageModel: 'stable-image-core', imageBaseUrl: `http://127.0.0.1:${port}/stability` } });
  vault.setProviderKey('sk-egyeni-5', 'custom');
  res = await imagegen.generate({ prompt: 'Régi könyvtár', size: '1024x1024', agentId: agent.id });
  assert.ok(res.ok, `egyéni képvégpont: ${res.error || ''}`);
  assert.ok(res.files[0].abs.endsWith('.png'), 'az egyéni (OpenAI-kompatibilis) végpont PNG-t ad vissza');
  assert.strictEqual(lastReq.url, '/stability/images/generations', 'az egyéni képvégpontot hívja (imageBaseUrl felülírás)');
  console.log('OK egyéni képvégpont (imageBaseUrl felülírás) és Stability multipart kódút');

  // 4d) külön kép szolgáltató: chat = OpenAI, kép = NVIDIA (a chat kulcsa nem keveredik a kép szolgáltatóéval)
  store.updateSettings({ provider: { ...baseProvider(), preset: 'openai', type: 'openai', baseUrl: local, model: 'gpt-4.1-mini', imagePreset: 'nvidia', imageModel: 'black-forest-labs/flux.1-schnell', imageBaseUrl: local } });
  res = await imagegen.generate({ prompt: 'Külön kép szolgáltató', size: '1024x1024', agentId: agent.id, model: 'nvidia|black-forest-labs/flux.1-schnell' });
  assert.ok(res.ok, `külön kép szolgáltató: ${res.error || ''}`);
  assert.strictEqual(lastReq.auth, 'Bearer nvapi-nvidia-2', 'a kép szolgáltató (NVIDIA) kulcsát használja, nem az OpenAI kulcsot');
  const tgt = imagegen.resolveImageTarget(store.getSettings(), '');
  assert.strictEqual(tgt.presetId, 'nvidia');
  // modell paraméter „preset|modell” alakkal vált
  const noLocal = { ...store.getSettings(), provider: { ...store.getSettings().provider, imageBaseUrl: '' } };
  const tgt2 = imagegen.resolveImageTarget(noLocal, 'together|black-forest-labs/FLUX.1-schnell-Free');
  assert.strictEqual(tgt2.presetId, 'together');
  assert.strictEqual(tgt2.model, 'black-forest-labs/FLUX.1-schnell-Free');
  assert.strictEqual(tgt2.missingKey, true, 'a Together kulcsa nélkül hiányzó kulcsot jelez');
  console.log('OK külön kép szolgáltató és preset|modell képhivatkozás');

  // 4e) hiányzó kulcs → érthető hiba, hálózati hívás nélkül
  store.updateSettings({ provider: { ...baseProvider(), preset: 'nvidia', type: 'nvidia', baseUrl: local, model: 'meta/llama-3.3-70b-instruct', imagePreset: 'together', imageModel: 'black-forest-labs/FLUX.1-schnell-Free', imageBaseUrl: '' } });
  lastReq = null;
  res = await imagegen.generate({ prompt: 'Kulcs nélkül', size: '1024x1024', agentId: agent.id });
  assert.strictEqual(res.ok, false);
  assert.ok(/API kulcs/i.test(res.error || ''), 'a hibaüzenet API kulcsot említ');
  assert.ok(/Together/.test(res.error || ''), 'a hibaüzenet megnevezi a szolgáltatót');
  assert.strictEqual(lastReq, null, 'kulcs nélkül nem hív hálózatot');
  console.log('OK hiányzó kulcs: érthető hiba hálózati hívás nélkül');

  // 4f) demó mód
  store.updateSettings({ provider: { ...baseProvider(), preset: 'demo', type: 'demo', baseUrl: '', model: 'treeai-demo', imagePreset: '', imageModel: '' } });
  res = await imagegen.generate({ prompt: 'Demó kép', size: '512x512', agentId: agent.id });
  assert.ok(res.ok && res.demo === true, 'demó generálás');
  server.close();
  console.log('OK demó mód képgenerálás');

  /* ---------- 5. generate_image eszköz ---------- */
  assert.ok(tools.TOOL_NAMES.has('generate_image'), 'a generate_image eszköz be van építve');
  const defs = tools.getToolsForAgent(agent);
  const def = defs.find((d) => d.function && d.function.name === 'generate_image') || defs.find((d) => d.name === 'generate_image');
  assert.ok(def, 'az ügynök megkapja a generate_image eszközt');
  const schema = def.function ? def.function.parameters : def.parameters;
  assert.ok(schema.required.includes('prompt'), 'a prompt kötelező');
  console.log('OK generate_image eszköz (chatben kérhető kép)');

  console.log('Minden szolgáltató-önteszt sikeres.');
})().catch((err) => { console.error('Szolgáltató önteszt HIBA:', err && err.stack ? err.stack : err); process.exit(1); });
