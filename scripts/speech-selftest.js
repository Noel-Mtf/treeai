'use strict';
/* Beszédleírás önteszt: OpenAI-kompatibilis /audio/transcriptions mock szerverrel. */
const http = require('http');
const assert = require('assert');
const speech = require('../src/main/speech');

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

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const provider = { type: 'openai', baseUrl: `http://127.0.0.1:${port}/v1` };
  const audio = Buffer.from('nem valódi hang, csak próba bájtok');

  // Állapot: kulcs nélkül (nem helyi végpont) nem indul
  const demo = speech.status({ provider: { type: 'demo' }, apiKey: '' });
  assert.strictEqual(demo.ready, false);
  assert.ok(/API-kulcs/.test(demo.reason));
  assert.strictEqual(speech.status({ provider, apiKey: '' }).ready, true, 'helyi végpont kulcs nélkül is elérhető');
  assert.strictEqual(speech.status({ provider, apiKey: 'sk-test' }).ready, true);

  // Demó módban érthető magyar hiba
  await assert.rejects(() => speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'demo' }, apiKey: '' }), /valódi modell és API-kulcs kell/);
  // Távoli végpont kulcs nélkül
  await assert.rejects(() => speech.transcribe({ audio, mime: 'audio/webm' }, { provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1' }, apiKey: '' }), /valódi modell és API-kulcs kell/);
  // Üres hang
  await assert.rejects(() => speech.transcribe({ audio: Buffer.alloc(0), mime: 'audio/webm' }, { provider, apiKey: 'sk-test' }), /Nem érkezett hangfelvétel/);

  // Sikeres átírás (data URL-lel érkező base64 hang is jó)
  const res = await speech.transcribe({ audio: `data:audio/webm;base64,${audio.toString('base64')}`, mime: 'audio/webm', language: 'hu' }, { provider, apiKey: 'sk-test', speech: { sttModel: 'whisper-1' } });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.text, 'Szia TreeAI, ez egy hangpróba.');
  assert.strictEqual(res.model, 'whisper-1');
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

  server.close();
  console.log('OK beszédleírás önteszt – multipart kérés, modell és nyelv átadása, hibakezelés rendben.');
})().catch((e) => { console.error('HIBA beszédleírás önteszt:', e); server.close(); process.exit(1); });
