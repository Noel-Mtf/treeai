'use strict';
/* Beszédleírás önteszt (0.7.1): négy útvonal – saját kulcs → beépített Cloudflare Workers AI →
 * beépített Groq tartalék → a Modell fül szolgáltatója. A helyi szolgáltatót egy igazi HTTP mock
 * szerver játssza (127.0.0.1), a Cloudflare és a Groq végpontot egy fetch-stub (a Sandboxon nincs
 * internet, és éles kulcsot sem használunk tesztben).
 * A teszt a .env / build-secrets.json fájlokat figyelmen kívül hagyja, és a három környezeti változót
 * maga állítja be, majd visszaállítja – így a CI-ben (ahol a titkok a környezetben vannak) is ugyanez fut. */
const http = require('http');
const assert = require('assert');
const speech = require('../src/main/speech');
const buildSecrets = require('../src/main/build-secrets');

const SAVED_ENV = { t: process.env.WORKERS_AI_TOKEN, a: process.env.CF_ACCOUNT_ID, g: process.env.GROQ_API_KEY };
delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID; delete process.env.GROQ_API_KEY;
buildSecrets._ignoreFilesForTests(true);
function restoreEnv() {
  if (SAVED_ENV.t === undefined) delete process.env.WORKERS_AI_TOKEN; else process.env.WORKERS_AI_TOKEN = SAVED_ENV.t;
  if (SAVED_ENV.a === undefined) delete process.env.CF_ACCOUNT_ID; else process.env.CF_ACCOUNT_ID = SAVED_ENV.a;
  if (SAVED_ENV.g === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = SAVED_ENV.g;
}

let lastReq = null;
let mode = 'ok';
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    lastReq = { url: req.url, method: req.method, auth: req.headers.authorization || '', contentType: req.headers['content-type'] || '', body };
    if (mode === 'fail') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'szerver hiba a tesztben' } }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ text: 'Szia TreeAI, ez egy hangpróba.' }));
  });
});

/* Cloudflare Workers AI és Groq stub: a valódi végpontok helyett ezek válaszolnak, és feljegyzik, mit kérdeztünk. */
const realFetch = global.fetch;
const CF_ACCOUNT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CF_BASE = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/ai/v1`;
const CF_TOKEN = 'cf-teszt-token-123';
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GROQ_TOKEN = 'gsk_teszt_kulcs_123';
let cfCalls = [];
let cfMode = 'ok'; // ok | quota | fail
let groqCalls = [];
let groqMode = 'ok';
const cfRespond = (url, init) => {
  cfCalls.push({ url: String(url), auth: (init && init.headers && init.headers.Authorization) || '', body: init && init.body });
  if (cfMode === 'quota') {
    return { ok: false, status: 429, text: async () => JSON.stringify({ success: false, errors: [{ message: 'Daily free allocation of 10,000 neurons exceeded' }], result: null }) };
  }
  if (cfMode === 'fail') {
    return { ok: false, status: 500, text: async () => JSON.stringify({ success: false, errors: [{ message: 'belső hiba a tesztben' }], result: null }) };
  }
  // A Cloudflare OpenAI-kompatibilis végpontja ugyanúgy { text } választ ad, mint az OpenAI.
  return { ok: true, status: 200, text: async () => JSON.stringify({ text: 'Beépített kulccsal átírt hang.' }) };
};
const groqRespond = (url, init) => {
  groqCalls.push({ url: String(url), auth: (init && init.headers && init.headers.Authorization) || '', body: init && init.body });
  if (groqMode === 'quota') {
    return { ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'Rate limit reached for audio transcription: you have exceeded your free tier limit' } }) };
  }
  if (groqMode === 'fail') {
    return { ok: false, status: 500, text: async () => JSON.stringify({ error: { message: 'groq hiba a tesztben' } }) };
  }
  return { ok: true, status: 200, text: async () => JSON.stringify({ text: 'A Groq tartalékkal átírt hang.' }) };
};
global.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://api.cloudflare.com/')) return cfRespond(url, init);
  if (u.startsWith('https://api.groq.com/')) return groqRespond(url, init);
  return realFetch(url, init);
};

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const provider = { type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1` };
  const ownBase = `http://127.0.0.1:${port}/own`;
  const audio = Buffer.from('nem valódi hang, csak próba bájtok');

  /* ---------- A) kulcs nélkül: érthető magyar hiba, semmi nem indul ---------- */
  const noKey = speech.status({ provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(noKey.ready, false);
  assert.strictEqual(noKey.route, 'none');
  assert.strictEqual(noKey.routeLabel, 'Nincs kulcs');
  assert.ok(/nincs elérhető kulcs/.test(noKey.reason), 'a hibaüzenet megmondja, hogy nincs kulcs');
  assert.ok(/Beállítások → Adatok → Beszédleírás/.test(noKey.reason), 'a hibaüzenet megmutatja, hol adható meg saját kulcs');
  assert.ok(/saját kulcsot/i.test(noKey.reason));
  assert.deepStrictEqual(noKey.routes, { own: false, builtin: false, groq: false, provider: false });
  await assert.rejects(() => speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'demo' }, apiKey: '' }), /nincs elérhető kulcs/);
  // Távoli végpont kulcs nélkül szintén nem indul
  const remote = speech.status({ provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1' }, apiKey: '' });
  assert.strictEqual(remote.ready, false);
  await assert.rejects(() => speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1' }, apiKey: '' }), /nincs elérhető kulcs/);
  // Helyi végpont (Ollama/LM Studio/teszt) kulcs nélkül is elérhető
  assert.strictEqual(speech.status({ provider, apiKey: '' }).ready, true, 'helyi végpont kulcs nélkül is elérhető');
  assert.strictEqual(speech.status({ provider, apiKey: '' }).route, 'provider');

  /* ---------- B) a Modell fül szolgáltatója (a régi út) ---------- */
  assert.strictEqual(speech.status({ provider, apiKey: 'sk-test' }).ready, true);
  // Üres hang
  await assert.rejects(() => speech.transcribe({ audio: Buffer.alloc(0), mime: 'audio/webm' }, { provider, apiKey: 'sk-test' }), /Nem érkezett hangfelvétel/);
  // Sikeres átírás (data URL-lel érkező base64 hang is jó)
  const res = await speech.transcribe({ audio: `data:audio/webm;base64,${audio.toString('base64')}`, mime: 'audio/webm', language: 'hu' }, { provider, apiKey: 'sk-test', speech: { sttModel: 'whisper-1' } });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.text, 'Szia TreeAI, ez egy hangpróba.');
  assert.strictEqual(res.model, 'whisper-1');
  assert.strictEqual(res.route, 'provider');
  assert.strictEqual(res.routeLabel, 'Saját kulcs (a Modell fül szolgáltatója)');
  assert.strictEqual(lastReq.method, 'POST');
  assert.strictEqual(lastReq.url, '/v1/audio/transcriptions');
  assert.strictEqual(lastReq.auth, 'Bearer sk-test');
  assert.ok(/multipart\/form-data/i.test(lastReq.contentType), 'multipart feltöltés');
  const bodyText = lastReq.body.toString('latin1');
  assert.ok(bodyText.includes('name="model"') && bodyText.includes('whisper-1'), 'a modell neve a kérésben');
  assert.ok(bodyText.includes('name="file"') && bodyText.includes('filename="felvetel.webm"'), 'a hangfájl a kérésben');
  assert.ok(bodyText.includes('name="language"') && bodyText.includes('hu'), 'a nyelv a kérésben');
  // Egyéni modellnév a beállításokból
  await speech.transcribe({ audio }, { provider, apiKey: 'sk-test', speech: { sttModel: 'whisper-large-v3' } });
  assert.ok(lastReq.body.toString('latin1').includes('whisper-large-v3'), 'a beállított STT modell megy át');
  // Szerverhiba → magyar hibaüzenet a részlettel
  mode = 'fail';
  await assert.rejects(() => speech.transcribe({ audio }, { provider, apiKey: 'sk-test' }), /A beszédleírás nem sikerült \(HTTP 500\): szerver hiba a tesztben/);
  mode = 'ok';

  /* ---------- C) beépített kulcs (Cloudflare Workers AI) ---------- */
  process.env.WORKERS_AI_TOKEN = CF_TOKEN;
  process.env.CF_ACCOUNT_ID = CF_ACCOUNT;
  const cfg = speech.builtinConfig();
  assert.deepStrictEqual(cfg, { route: 'builtin', base: CF_BASE, key: CF_TOKEN, model: '@cf/openai/whisper-large-v3-turbo' }, 'a beépített útvonal a két titokból áll össze');
  assert.strictEqual(speech.groqConfig(), null, 'Groq kulcs nélkül nincs Groq tartalék');
  const stB = speech.status({ provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(stB.ready, true);
  assert.strictEqual(stB.route, 'builtin');
  assert.strictEqual(stB.routeLabel, 'Beépített kulcs');
  assert.strictEqual(stB.model, '@cf/openai/whisper-large-v3-turbo');
  assert.deepStrictEqual(stB.routes, { own: false, builtin: true, groq: false, provider: false });
  assert.deepStrictEqual(stB.fallbacks, []);
  assert.ok(!JSON.stringify(stB).includes(CF_TOKEN), 'a státusz (és így a felület) soha nem kapja meg a beépített kulcsot');
  cfCalls = [];
  const rB = await speech.transcribe({ audio, mime: 'audio/webm', language: 'hu' }, { provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(rB.ok, true);
  assert.strictEqual(rB.route, 'builtin');
  assert.strictEqual(rB.routeLabel, 'Beépített kulcs');
  assert.strictEqual(rB.text, 'Beépített kulccsal átírt hang.');
  assert.strictEqual(rB.model, '@cf/openai/whisper-large-v3-turbo');
  assert.strictEqual(cfCalls.length, 1);
  assert.strictEqual(cfCalls[0].url, `${CF_BASE}/audio/transcriptions`, 'a Cloudflare OpenAI-kompatibilis végpontjára megy');
  assert.strictEqual(cfCalls[0].auth, `Bearer ${CF_TOKEN}`, 'Bearer tokennel');
  assert.strictEqual(cfCalls[0].body.get('model'), '@cf/openai/whisper-large-v3-turbo', 'a Whisper large v3 turbo modell megy át');
  assert.strictEqual(cfCalls[0].body.get('response_format'), 'json');
  assert.strictEqual(cfCalls[0].body.get('language'), 'hu');
  const cfFile = cfCalls[0].body.get('file');
  assert.ok(cfFile && /felvetel\.webm$/.test(String(cfFile.name || '')), 'a hangfájl a kérésben (felvetel.webm)');
  assert.ok(Number(cfFile.size) === audio.length, 'a hang bájtjai mennek át');

  // Napi keret elfogyott (429) → érthető üzenet: holnap újra, vagy saját kulccsal azonnal
  cfMode = 'quota';
  await assert.rejects(() => speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' }), (err) => {
    assert.ok(/napi kerete elfogyott/.test(err.message), 'a napi keret kifutását megmondja: ' + err.message);
    assert.ok(/Holnap újra működik/.test(err.message), 'mondja, hogy holnap újra megy');
    assert.ok(/saját kulccsal azonnal/.test(err.message), 'mondja, hogy saját kulccsal azonnal');
    assert.ok(/Beállítások → Adatok → Beszédleírás/.test(err.message), 'megmutatja, hol lehet saját kulcsot megadni');
    assert.ok(!err.message.includes(CF_TOKEN), 'a token nem kerül a hibaüzenetbe');
    return true;
  });
  // Szolgáltatáshiba (500) → érthető üzenet
  cfMode = 'fail';
  await assert.rejects(() => speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' }), /A beépített beszédleírás szolgáltatása most hibát ad \(HTTP 500\)/);
  // A beépített bukása után a Modell fül szolgáltatója a tartalék
  const rFallback = await speech.transcribe({ audio, mime: 'audio/webm', language: 'hu' }, { provider, apiKey: 'sk-test', speech: { sttModel: 'whisper-1' } });
  assert.strictEqual(rFallback.route, 'provider', 'ha a beépített nem megy, a szolgáltatói kulcs viszi tovább');
  assert.strictEqual(rFallback.text, 'Szia TreeAI, ez egy hangpróba.');
  const stWithProvider = speech.status({ provider, apiKey: 'sk-test' });
  assert.strictEqual(stWithProvider.route, 'builtin');
  assert.deepStrictEqual(stWithProvider.fallbacks, ['provider'], 'a státusz mutatja a tartalékot');
  cfMode = 'ok';

  /* ---------- D) beépített Groq tartalék: a Cloudflare után lép be ---------- */
  process.env.GROQ_API_KEY = `  ${GROQ_TOKEN}  `;
  assert.deepStrictEqual(speech.groqConfig(), { route: 'groq', base: GROQ_BASE, key: GROQ_TOKEN, model: 'whisper-large-v3-turbo' }, 'a Groq tartalék a GROQ_API_KEY-ből jön, levágva');
  const stBG = speech.status({ provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(stBG.route, 'builtin', 'első a Cloudflare');
  assert.deepStrictEqual(stBG.fallbacks, ['groq'], 'a Cloudflare tartaléka a Groq');
  assert.deepStrictEqual(stBG.routes, { own: false, builtin: true, groq: true, provider: false });
  // Cloudflare napi keret elfogyott → a Groq viszi tovább
  cfMode = 'quota'; groqCalls = []; groqMode = 'ok';
  const rGroq = await speech.transcribe({ audio, mime: 'audio/webm', language: 'hu' }, { provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(rGroq.ok, true);
  assert.strictEqual(rGroq.route, 'groq', 'a Cloudflare keretének kifutása után a Groq tartalék dolgozik');
  assert.strictEqual(rGroq.routeLabel, 'Beépített kulcs (Groq)');
  assert.strictEqual(rGroq.text, 'A Groq tartalékkal átírt hang.');
  assert.strictEqual(rGroq.model, 'whisper-large-v3-turbo');
  assert.strictEqual(groqCalls.length, 1);
  assert.strictEqual(groqCalls[0].url, `${GROQ_BASE}/audio/transcriptions`, 'a Groq OpenAI-kompatibilis végpontjára megy');
  assert.strictEqual(groqCalls[0].auth, `Bearer ${GROQ_TOKEN}`, 'a Groq kulcsával');
  assert.strictEqual(groqCalls[0].body.get('model'), 'whisper-large-v3-turbo', 'a Groq Whisper modellje megy át');
  assert.strictEqual(groqCalls[0].body.get('language'), 'hu');
  assert.strictEqual(groqCalls[0].body.get('response_format'), 'json');
  // Cloudflare szolgáltatáshiba → Groq
  cfMode = 'fail'; groqCalls = [];
  const rGroq2 = await speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(rGroq2.route, 'groq');
  // Ha a Groq is elfogyott (és nincs más), az üzenet mindkét keretet megmagyarázza
  cfMode = 'quota'; groqMode = 'quota';
  await assert.rejects(() => speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' }), (err) => {
    assert.ok(/ingyenes keretei elfogytak/.test(err.message), 'mindkét keret kifutását megmondja: ' + err.message);
    assert.ok(/Cloudflare/.test(err.message) && /Groq/.test(err.message));
    assert.ok(/saját kulccsal most azonnal/.test(err.message), 'saját kulcsot ajánl');
    assert.ok(!err.message.includes(CF_TOKEN) && !err.message.includes(GROQ_TOKEN), 'egyik kulcs sem kerül az üzenetbe');
    return true;
  });
  // Cloudflare keret elfogyott, a Groq is hibázik → a Groq hibája a részletesebb (a Cloudflare kerete az első ok)
  cfMode = 'quota'; groqMode = 'fail';
  await assert.rejects(() => speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' }), (err) => {
    assert.ok(/napi kerete elfogyott/.test(err.message), 'első ok: a Cloudflare kerete');
    assert.ok(/A tartalék útvonalak sem működtek/.test(err.message) && /Beépített kulcs \(Groq\)/.test(err.message), 'a tartalék (Groq) hibája is benne van');
    return true;
  });
  cfMode = 'ok'; groqMode = 'ok';
  // Csak Groq van beállítva (Cloudflare titkok nélkül) → a Groq az első
  delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID;
  const stOnlyGroq = speech.status({ provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(stOnlyGroq.route, 'groq', 'Cloudflare nélkül a Groq tartalék lép előre');
  assert.deepStrictEqual(stOnlyGroq.fallbacks, []);
  assert.strictEqual(stOnlyGroq.builtin, false);
  assert.strictEqual(stOnlyGroq.groq, true);
  const rOnlyGroq = await speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(rOnlyGroq.route, 'groq');
  assert.strictEqual(rOnlyGroq.text, 'A Groq tartalékkal átírt hang.');
  // Vissza a Cloudflare-t is
  process.env.WORKERS_AI_TOKEN = CF_TOKEN; process.env.CF_ACCOUNT_ID = CF_ACCOUNT;

  /* ---------- E) a saját kulcs mindig felülírja a beépítetteket ---------- */
  assert.strictEqual(speech.routes({ ownKey: 'sk-sajat' })[0].base, 'https://api.openai.com/v1', 'saját végpont nélkül az OpenAI az alapértelmezett');
  const ctxOwn = { provider, apiKey: 'sk-test', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase, speech: { sttModel: 'whisper-1' } };
  const stOwn = speech.status(ctxOwn);
  assert.strictEqual(stOwn.ready, true);
  assert.strictEqual(stOwn.route, 'own');
  assert.strictEqual(stOwn.routeLabel, 'Saját kulcs');
  assert.deepStrictEqual(stOwn.routes, { own: true, builtin: true, groq: true, provider: true });
  assert.deepStrictEqual(stOwn.fallbacks, ['builtin', 'groq', 'provider'], 'sorrend: saját → Cloudflare → Groq → szolgáltató');
  cfCalls = []; groqCalls = [];
  const rOwn = await speech.transcribe({ audio, mime: 'audio/webm', language: 'hu' }, ctxOwn);
  assert.strictEqual(rOwn.ok, true);
  assert.strictEqual(rOwn.route, 'own');
  assert.strictEqual(rOwn.routeLabel, 'Saját kulcs');
  assert.strictEqual(lastReq.url, '/own/audio/transcriptions', 'a saját végpontra megy');
  assert.strictEqual(lastReq.auth, 'Bearer sk-sajat-teszt', 'a saját kulccsal');
  assert.strictEqual(cfCalls.length + groqCalls.length, 0, 'a saját kulcsnál a beépítetteket meg sem hívja');

  // Ha a saját kulcs hibázik, a beépített Cloudflare viszi tovább
  mode = 'fail'; cfCalls = []; groqCalls = [];
  const rOwnFail = await speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'demo' }, apiKey: '', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase });
  assert.strictEqual(rOwnFail.route, 'builtin', 'saját kulcs hibája után a beépített a tartalék');
  assert.strictEqual(cfCalls.length, 1); assert.strictEqual(groqCalls.length, 0);
  assert.strictEqual(rOwnFail.text, 'Beépített kulccsal átírt hang.');
  // Saját kulcs hibázik és a Cloudflare kerete is elfogyott → a Groq visz tovább
  cfMode = 'quota'; groqCalls = [];
  const rOwnFail2 = await speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase });
  assert.strictEqual(rOwnFail2.route, 'groq', 'saját kulcs és Cloudflare után a Groq tartalék');
  assert.strictEqual(groqCalls.length, 1);
  // Ha minden bukik, az üzenet megnevezi a tartalékokat is
  cfMode = 'fail'; groqMode = 'fail';
  await assert.rejects(() => speech.transcribe({ audio }, { provider: { type: 'demo' }, apiKey: '', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase }), (err) => {
    assert.ok(/A beszédleírás nem sikerült \(HTTP 500\)/.test(err.message), 'az első (saját kulcs) hibája áll elöl');
    assert.ok(/A tartalék útvonalak sem működtek/.test(err.message), 'jelzi, hogy a tartalékok sem mentek');
    assert.ok(/Beépített kulcs/.test(err.message) && /Beépített kulcs \(Groq\)/.test(err.message), 'mindkét beépített tartalék szerepel');
    assert.ok(!err.message.includes(CF_TOKEN) && !err.message.includes(GROQ_TOKEN), 'a kulcsok a hibaüzenetben sincsenek benne');
    return true;
  });
  mode = 'ok'; cfMode = 'ok'; groqMode = 'ok';

  /* ---------- F) beépített kulcsok nélkül (pl. fejlesztői build): a saját kulcs működik, a többiről érthető üzenet ---------- */
  delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID; delete process.env.GROQ_API_KEY;
  assert.strictEqual(speech.builtinConfig(), null);
  assert.strictEqual(speech.groqConfig(), null);
  const stOnlyOwn = speech.status({ provider: { type: 'demo' }, apiKey: '', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase });
  assert.strictEqual(stOnlyOwn.route, 'own');
  assert.strictEqual(stOnlyOwn.builtin, false);
  assert.strictEqual(stOnlyOwn.groq, false);
  assert.deepStrictEqual(stOnlyOwn.fallbacks, []);
  const rOnlyOwn = await speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'demo' }, apiKey: '', ownKey: 'sk-sajat-teszt', ownBaseUrl: ownBase });
  assert.strictEqual(rOnlyOwn.route, 'own');
  assert.strictEqual(rOnlyOwn.text, 'Szia TreeAI, ez egy hangpróba.');
  // Csak fiók-azonosítóval (token nélkül) sincs beépített útvonal; üres Groq kulccsal sincs Groq
  process.env.WORKERS_AI_TOKEN = '   '; process.env.GROQ_API_KEY = '  ';
  assert.strictEqual(speech.builtinConfig(), null, 'üres token nem elég');
  assert.strictEqual(speech.groqConfig(), null, 'üres Groq kulcs nem elég');
  delete process.env.WORKERS_AI_TOKEN; delete process.env.CF_ACCOUNT_ID; delete process.env.GROQ_API_KEY;

  global.fetch = realFetch;
  server.close();
  restoreEnv();
  buildSecrets._ignoreFilesForTests(false);
  console.log('OK beszédleírás önteszt – négy útvonal (saját kulcs → beépített Cloudflare Workers AI → beépített Groq tartalék → szolgáltató), a saját kulcs felülírja a beépítetteket, tartalékok sorrendben, a Cloudflare keretének kifutásakor a Groq lép be, mindkét keret kifutásakor érthető üzenet, kulcs nélkül érthető hiba, multipart kérés, modell és nyelv átadása rendben.');
})().catch((e) => {
  global.fetch = realFetch;
  try { server.close(); } catch (_) { /* ignore */ }
  restoreEnv();
  buildSecrets._ignoreFilesForTests(false);
  console.error('HIBA beszédleírás önteszt:', e);
  process.exit(1);
});
