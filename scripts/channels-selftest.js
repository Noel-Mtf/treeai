'use strict';
/* Csatornák önteszt: valódi store + agent-runner + demó modell, mock üzenetküldő szerverekkel. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-ch-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const { createRunner } = require('../src/main/agent-runner');
const channels = require('../src/main/channels');
const events = [];
const emit = (channel, payload) => events.push({ channel, payload });
const secretStore = new Map();
const secrets = {
  get: (name) => secretStore.get(name) || '',
  set: (name, value) => { secretStore.set(name, value); },
  del: (name) => { secretStore.delete(name); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 30000, label = 'feltétel') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await sleep(120);
  }
  throw new Error(`Időtúllépés: ${label}`);
}

/* ---------------------------- mock üzenetküldők --------------------------- */
const calls = { telegram: [], discord: [], slack: [], messenger: [], whatsapp: [] };
let tgUpdatesServed = 0;
let dcServed = 0;
let slServed = 0;
function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (_) { resolve({}); } });
  });
}
const mock = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  // Telegram
  if (/^\/bot[^/]+\/getUpdates$/.test(p)) {
    await sleep(120);
    tgUpdatesServed++;
    if (tgUpdatesServed === 1) return json(200, { ok: true, result: [{ update_id: 10, message: { chat: { id: 111 }, from: { first_name: 'Anna' }, text: 'Kérdés a Telegramon' } }] });
    return json(200, { ok: true, result: [] });
  }
  if (/^\/bot[^/]+\/sendMessage$/.test(p)) { const b = await readJson(req); calls.telegram.push(b); return json(200, { ok: true, result: { message_id: 1 } }); }
  if (/^\/bot[^/]+\/getMe$/.test(p)) return json(200, { ok: true, result: { username: 'treeai_test_bot' } });
  // Discord
  if (p === '/channels/C1/messages' && req.method === 'GET') {
    dcServed++;
    if (dcServed === 1) return json(200, []);
    if (dcServed === 2) return json(200, [{ id: '20', content: 'Kérdés a Discordon', author: { username: 'bob', bot: false } }]);
    return json(200, [{ id: '20', content: 'Kérdés a Discordon', author: { username: 'bob', bot: false } }]);
  }
  if (p === '/channels/C1/messages' && req.method === 'POST') { const b = await readJson(req); calls.discord.push(b); return json(200, { id: '99' }); }
  if (p === '/users/@me') return json(200, { username: 'treeai-bot' });
  // Slack
  if (p === '/conversations.history') {
    slServed++;
    if (slServed === 1) return json(200, { ok: true, messages: [] });
    return json(200, { ok: true, messages: [{ ts: '1700000002.000100', text: 'Kérdés a Slacken', user: 'U1' }] });
  }
  if (p === '/chat.postMessage') { const b = await readJson(req); calls.slack.push(b); return json(200, { ok: true, ts: '1700000003.000100' }); }
  if (p === '/auth.test') return json(200, { ok: true, user: 'treeai' });
  // Meta Graph (Messenger + WhatsApp)
  if (p === '/graph/me/messages') { const b = await readJson(req); calls.messenger.push({ ...b, token: url.searchParams.get('access_token') }); return json(200, { recipient_id: b.recipient?.id }); }
  if (p === '/graph/me') return json(200, { id: 'PAGE1', name: 'Teszt Oldal' });
  if (p === '/graph/PHONE1/messages') { const b = await readJson(req); calls.whatsapp.push(b); return json(200, { messages: [{ id: 'wamid.1' }] }); }
  if (p === '/graph/PHONE1') return json(200, { id: 'PHONE1', display_phone_number: '+36 30 000 0000' });
  return json(404, { error: 'nincs ilyen mock útvonal: ' + p });
});

function post(url, body, headers = {}) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

(async () => {
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockUrl = `http://127.0.0.1:${mock.address().port}`;
  const paths = config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  vault.initVault();
  const runner = createRunner({
    emit,
    rpc: async () => ({}),
    requestApproval: async () => ({ approved: true }),
    requestSecret: async () => ({ ok: false }),
    getActiveBrowserTarget: async () => null,
    fillSecretInPage: async () => ({ ok: false })
  });
  channels.init({ dataDir: paths.dataDir, emit, store, runner, secrets, webhookPort: 0, manualStart: true });
  const agent = store.listAgents().find((a) => a.kind === 'bit') || store.listAgents()[0];
  assert.ok(agent, 'van alapértelmezett ügynök');

  /* ------------------------------ Telegram ------------------------------ */
  const tg = channels.addChannel({
    type: 'telegram', name: 'Telegram teszt', agentId: agent.id, enabled: true,
    config: { baseUrl: mockUrl, pollTimeout: '1' },
    secrets: { botToken: '123:TEST' }
  });
  assert.ok(tg.id.startsWith('ch_'), 'a csatorna kapott azonosítót');
  assert.strictEqual(tg.secretSet.botToken, true, 'a titok megvan jelzése');
  assert.strictEqual(secretStore.get(`channel:${tg.id}:botToken`), '123:TEST', 'a titok a titoktárba kerül');
  await waitFor(() => calls.telegram.length > 0, 30000, 'Telegram válasz');
  assert.strictEqual(String(calls.telegram[0].chat_id), '111', 'a Telegram a megfelelő chatnek válaszol');
  assert.ok(calls.telegram[0].text.includes('Kérdés a Telegramon'), 'a Telegram válasz tartalmazza a kérdést');
  await waitFor(() => { const c = channels.publicState().channels.find((x) => x.id === tg.id); return c && c.stats.in >= 1 && c.stats.out >= 1; }, 10000, 'statisztika');
  const tgState = channels.publicState().channels.find((c) => c.id === tg.id);
  assert.strictEqual(tgState.status, 'running');
  assert.ok(tgState.lastMessageAt && tgState.lastReplyAt, 'az utolsó üzenet és válasz ideje mentve');
  const conv = store.listAllConversations().find((c) => c.channel && c.channel.channelId === tg.id);
  assert.ok(conv, 'a beszélgetés létrejött és a csatornához van kötve');
  assert.strictEqual(conv.messages.filter((m) => m.role === 'user')[0].content, 'Kérdés a Telegramon');
  assert.ok(conv.messages.some((m) => m.role === 'assistant'), 'az ügynök válaszolt a beszélgetésben');
  const tgTest = await channels.testChannel(tg.id);
  assert.strictEqual(tgTest.ok, true, 'a Telegram teszt sikeres');
  assert.ok(tgTest.message.includes('@treeai_test_bot'), 'a teszt kiírja a bot nevét');

  /* ------------------------------- Discord ------------------------------ */
  const dc = channels.addChannel({
    type: 'discord', name: 'Discord teszt', agentId: agent.id, enabled: true,
    config: { baseUrl: mockUrl, channelIds: 'C1', pollMs: '200' },
    secrets: { botToken: 'discord-token' }
  });
  await waitFor(() => calls.discord.length > 0, 30000, 'Discord válasz');
  assert.ok(calls.discord[0].content.includes('Kérdés a Discordon'), 'a Discord válasz tartalmazza a kérdést');
  const dcTest = await channels.testChannel(dc.id);
  assert.strictEqual(dcTest.ok, true, 'a Discord teszt sikeres');

  /* -------------------------------- Slack ------------------------------- */
  const sl = channels.addChannel({
    type: 'slack', name: 'Slack teszt', agentId: agent.id, enabled: true,
    config: { baseUrl: mockUrl, channelIds: 'C9', pollMs: '200' },
    secrets: { botToken: 'xoxb-test' }
  });
  await waitFor(() => calls.slack.length > 0, 30000, 'Slack válasz');
  assert.strictEqual(calls.slack[0].channel, 'C9', 'a Slack a megfelelő csatornába ír');
  assert.ok(calls.slack[0].text.includes('Kérdés a Slacken'), 'a Slack válasz tartalmazza a kérdést');
  const slTest = await channels.testChannel(sl.id);
  assert.strictEqual(slTest.ok, true, 'a Slack teszt sikeres');

  /* ------------------------------- Webhook ------------------------------ */
  const wh = channels.addChannel({
    type: 'webhook', name: 'Webhook teszt', agentId: agent.id, enabled: true,
    secrets: { sharedSecret: 'nagy-titok' }
  });
  await waitFor(() => !!channels.publicState().webhookBase, 10000, 'webhook szerver');
  const base = channels.publicState().webhookBase;
  assert.ok(base.startsWith('http://127.0.0.1:'), 'a webhook szerver helyi címen fut');
  assert.strictEqual(channels.publicState().channels.find((c) => c.id === wh.id).webhookPath, `/webhook/${wh.id}`);
  const noSecret = await post(`${base}/webhook/${wh.id}`, { text: 'Webhook kérdés' });
  assert.strictEqual(noSecret.status, 401, 'rossz/ hiányzó titokkal 401');
  const whRes = await post(`${base}/webhook/${wh.id}`, { text: 'Webhook kérdés', chatId: 'partner-1' }, { 'X-TreeAI-Secret': 'nagy-titok' });
  const whJson = await whRes.json();
  assert.strictEqual(whRes.status, 200);
  assert.strictEqual(whJson.ok, true, 'a webhook feldolgozta az üzenetet');
  assert.ok(String(whJson.reply).includes('Webhook kérdés'), 'a webhook visszaadja a választ');
  assert.ok(whJson.conversationId, 'a webhook válasz tartalmazza a beszélgetés azonosítóját');
  const badJson = await fetch(`${base}/webhook/${wh.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TreeAI-Secret': 'nagy-titok' }, body: 'nem json' });
  assert.strictEqual(badJson.status, 400, 'hibás JSON-ra 400');

  /* ------------------------------ Messenger ----------------------------- */
  const ms = channels.addChannel({
    type: 'messenger', name: 'Messenger teszt', agentId: agent.id, enabled: true,
    config: { graphBase: `${mockUrl}/graph` },
    secrets: { pageAccessToken: 'page-token', appSecret: 'app-secret-123', verifyToken: 'verify-abc' }
  });
  const msUrl = `${base}/webhook/${ms.id}`;
  const verifyOk = await fetch(`${msUrl}?hub.mode=subscribe&hub.verify_token=verify-abc&hub.challenge=challenge-42`);
  assert.strictEqual(verifyOk.status, 200, 'a Messenger webhook ellenőrzés 200');
  assert.strictEqual(await verifyOk.text(), 'challenge-42', 'visszaadja a challenge-et');
  const verifyBad = await fetch(`${msUrl}?hub.mode=subscribe&hub.verify_token=rossz&hub.challenge=x`);
  assert.strictEqual(verifyBad.status, 403, 'rossz ellenőrző tokennel 403');
  const msBody = JSON.stringify({ object: 'page', entry: [{ messaging: [{ sender: { id: '555' }, message: { text: 'Kérdés a Messengerben' } }] }] });
  const unsigned = await fetch(msUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: msBody });
  assert.strictEqual(unsigned.status, 401, 'aláírás nélküli Messenger üzenet 401');
  const sig = 'sha256=' + crypto.createHmac('sha256', 'app-secret-123').update(msBody).digest('hex');
  const signed = await fetch(msUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: msBody });
  assert.strictEqual(signed.status, 200, 'érvényes aláírással 200');
  await waitFor(() => calls.messenger.length > 0, 30000, 'Messenger válasz');
  assert.strictEqual(String(calls.messenger[0].recipient.id), '555', 'a Messenger a feladónak válaszol');
  assert.ok(calls.messenger[0].message.text.includes('Kérdés a Messengerben'), 'a Messenger válasz tartalmazza a kérdést');
  assert.strictEqual(calls.messenger[0].token, 'page-token', 'a Graph hívás az oldal tokenjével megy');
  const msTest = await channels.testChannel(ms.id);
  assert.strictEqual(msTest.ok, true, 'a Messenger teszt sikeres');
  assert.ok(msTest.message.includes('Teszt Oldal'), 'a teszt kiírja az oldal nevét');

  /* ------------------------------- WhatsApp ----------------------------- */
  const wa = channels.addChannel({
    type: 'whatsapp', name: 'WhatsApp teszt', agentId: agent.id, enabled: true,
    config: { phoneNumberId: 'PHONE1', graphBase: `${mockUrl}/graph` },
    secrets: { accessToken: 'wa-token', verifyToken: 'wa-verify' }
  });
  const waVerify = await fetch(`${base}/webhook/${wa.id}?hub.mode=subscribe&hub.verify_token=wa-verify&hub.challenge=wa-chal`);
  assert.strictEqual(await waVerify.text(), 'wa-chal', 'a WhatsApp webhook ellenőrzés');
  const waPost = await post(`${base}/webhook/${wa.id}`, { entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Pista' } }], messages: [{ from: '3630111', text: { body: 'Kérdés a WhatsAppon' } }] } }] }] });
  assert.strictEqual(waPost.status, 200, 'a WhatsApp esemény 200');
  await waitFor(() => calls.whatsapp.length > 0, 30000, 'WhatsApp válasz');
  assert.strictEqual(calls.whatsapp[0].to, '3630111', 'a WhatsApp a feladónak válaszol');
  assert.ok(calls.whatsapp[0].text.body.includes('Kérdés a WhatsAppon'), 'a WhatsApp válasz tartalmazza a kérdést');
  assert.strictEqual(calls.whatsapp[0].messaging_product, 'whatsapp');
  const waTest = await channels.testChannel(wa.id);
  assert.strictEqual(waTest.ok, true, 'a WhatsApp teszt sikeres');

  /* --------------------------- helyi teszt (dry-run) -------------------- */
  // Messenger: valódi, aláírt webhook kérés a helyi szerverre, de a válasz nem megy ki a Graph API-ra.
  const msBefore = calls.messenger.length;
  const simMs = await channels.simulate(ms.id, { text: 'Helyi teszt kérdés a Messengeren', chatId: '777' });
  assert.strictEqual(simMs.ok, true, 'Messenger helyi teszt sikeres: ' + (simMs.error || ''));
  assert.strictEqual(simMs.dryRun, true, 'a helyi teszt dry-run');
  assert.strictEqual(simMs.transport, 'webhook', 'a Messenger helyi teszt a webhook úton érkezik');
  assert.ok(/Helyi teszt kérdés a Messengeren/.test(simMs.reply), 'a Messenger helyi teszt válasza tartalmazza a kérdést: ' + simMs.reply);
  assert.ok(simMs.steps.length >= 2 && simMs.steps.every((s) => s.ok), 'minden lépés sikeres');
  assert.ok(/X-Hub-Signature-256/.test(simMs.steps[0].detail), 'a webhook kérés aláírva érkezett');
  assert.strictEqual(simMs.outbox.length, 1, 'egy kimenő üzenet a helyi kimenőlistában');
  assert.strictEqual(simMs.outbox[0].to, '777', 'a kimenő üzenet címzettje a feladó');
  assert.ok(simMs.outbox[0].text.includes('Helyi teszt kérdés a Messengeren'));
  assert.strictEqual(calls.messenger.length, msBefore, 'a helyi teszt nem hívta a külső Graph API-t');
  const msPub = channels.publicState().channels.find((c) => c.id === ms.id);
  assert.ok(msPub.lastSimAt && msPub.lastSimOk === true && msPub.lastSimReply.includes('Helyi teszt'), 'az utolsó helyi teszt adatai látszanak');
  assert.ok(/\/webhook\//.test(msPub.webhookPath), 'a webhook útvonal látszik');

  // Webhook csatorna: valódi HTTP POST a helyi végpontra, a válasz a HTTP válaszban jön.
  const simWh = await channels.simulate(wh.id, { text: 'Helyi teszt a webhookon', chatId: 'partner-2' });
  assert.strictEqual(simWh.ok, true, 'webhook helyi teszt sikeres: ' + (simWh.error || ''));
  assert.strictEqual(simWh.transport, 'http');
  assert.ok(/Helyi teszt a webhookon/.test(simWh.reply), 'a webhook helyi teszt válasza megvan');
  assert.ok(simWh.steps[0].detail.includes('X-TreeAI-Secret'), 'a közös titok fejléce elküldve');
  assert.strictEqual(simWh.outbox.length, 1);

  // Telegram: a poll helyett közvetlenül adjuk át az üzenetet; a válasz a kimenőlistába kerül, nem a Bot API-hoz.
  const tgBefore = calls.telegram.length;
  const simTg = await channels.simulate(tg.id, { text: 'Helyi teszt a Telegramon' });
  assert.strictEqual(simTg.ok, true, 'Telegram helyi teszt sikeres: ' + (simTg.error || ''));
  assert.strictEqual(simTg.transport, 'direct');
  assert.ok(/Helyi teszt a Telegramon/.test(simTg.reply), 'a Telegram helyi teszt válasza megvan');
  assert.strictEqual(simTg.outbox.length, 1);
  assert.strictEqual(calls.telegram.length, tgBefore, 'a helyi teszt nem hívta a Telegram API-t');
  assert.ok(channels.publicState().channels.find((c) => c.id === tg.id).lastPollAt, 'a Telegram utolsó lekérdezésének ideje látszik');
  // Ismeretlen csatorna: érthető hiba
  await assert.rejects(() => channels.simulate('nincs-ilyen', { text: 'x' }), /Nincs ilyen csatorna/);

  /* --------------------- módosítás, kikapcsolás, törlés ------------------ */
  const tgCh = channels.getChannel(tg.id);
  const tgTest2 = await channels.testChannel(tg.id);
  assert.strictEqual(tgTest2.ok, true);
  assert.ok(tgCh, 'a csatorna lekérdezhető');
  channels.updateChannel(tg.id, { enabled: false });
  assert.strictEqual(channels.publicState().channels.find((c) => c.id === tg.id).status, 'stopped', 'kikapcsolva leáll');
  channels.updateChannel(tg.id, { enabled: true });
  await waitFor(() => channels.publicState().channels.find((c) => c.id === tg.id).status === 'running', 10000, 'újraindítás');
  channels.deleteChannel(tg.id);
  assert.ok(!channels.publicState().channels.some((c) => c.id === tg.id), 'törlés után nincs a listában');
  assert.strictEqual(secretStore.has(`channel:${tg.id}:botToken`), false, 'a törölt csatorna titka is törlődik');
  // mentés és visszatöltés
  channels.stopAll();
  const before = channels.publicState().channels.length;
  assert.ok(before >= 4, 'maradnak csatornák');
  assert.ok(fs.existsSync(path.join(paths.dataDir, 'channels.json')), 'a channels.json létrejött');
  channels.init({ dataDir: paths.dataDir, emit, store, runner, secrets, webhookPort: 0, manualStart: true });
  assert.strictEqual(channels.publicState().channels.length, before, 'visszatöltés után ugyanannyi csatorna van');
  channels.stopAll();
  mock.close();
  console.log('Csatornák önteszt OK – Telegram, Discord, Slack, Webhook, Messenger (aláírás-ellenőrzéssel), WhatsApp, teszt, törlés, mentés.');
  process.exit(0);
})().catch((err) => {
  console.error('Csatornák önteszt HIBA:', err);
  try { channels.stopAll(); } catch (_) { /* ignore */ }
  try { mock.close(); } catch (_) { /* ignore */ }
  process.exit(1);
});
