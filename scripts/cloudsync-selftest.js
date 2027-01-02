'use strict';
/* TreeAI 0.3.8 – chat- és beállítás-szinkron önteszt (titkosítás, LWW, törlés, méretkorlát, beállítás-konfliktus). */
const assert = require('assert');
const chatSync = require('../src/main/chat-sync');
const settingsSync = require('../src/main/settings-sync');
const notesSync = require('../src/main/notes-sync');
const relay = require('../src/main/relay');

const CODE = 'szinkron-titkos-kód-038';
const SYNC_ID = notesSync.roomId(CODE);
const AT = 1767000000000;
const iso = (ms) => new Date(ms).toISOString();

function fakeChatStore(convs = []) {
  const map = new Map(convs.map((c) => [c.id, c]));
  return {
    map,
    listAllConversations: () => [...map.values()],
    applyCloudConversation(conv) {
      const cur = map.get(conv.id);
      if (cur && Date.parse(cur.updatedAt) > Date.parse(conv.updatedAt)) return false;
      map.set(conv.id, conv); return true;
    },
    removeConversationLocal(id) { return map.delete(id); }
  };
}
function clientWith(docs, writes = []) {
  return { async listPath() { return docs; }, async patchDoc(path, id, fields, precondition) { writes.push({ path, id, fields, precondition }); } };
}
function raw(id, payload, at, deleted, device) { return [{ ...chatSync.encryptedFields(id, payload, at, deleted, device, CODE, SYNC_ID), _id: id }]; }
function conv(over = {}) {
  return { id: 'conv_1', ownerType: 'agent', ownerId: 'bit', title: 'Próba', titleAuto: false, model: 'openai|gpt-4o', messages: [], createdAt: iso(AT - 5000), updatedAt: iso(AT), ...over };
}

(async () => {
  /* --- szoba és kulcs: ugyanaz, mint a jegyzeteknél --- */
  assert.strictEqual(chatSync.roomId(CODE), SYNC_ID, 'a chat-szoba azonos a jegyzet-szobával');
  assert.strictEqual(chatSync.pathFor(`  ${CODE}  `), `treeaiNotes/${SYNC_ID}/chats`, 'a chat-útvonal a treeaiNotes alatt van (a meglévő Firestore-szabály engedi)');
  assert.strictEqual(settingsSync.pathFor(CODE), `treeaiNotes/${SYNC_ID}/settings`);

  /* --- payload: titkosítás, bizalmas tartalom nem szivárog a mezőkbe --- */
  const c1 = conv({ messages: [{ id: 'm1', role: 'user', content: 'Titkos kérdés', createdAt: iso(AT - 4000), attachments: [{ name: 'kep.png', type: 'image/png', size: 12345, data: 'data:image/png;base64,AAAA' }] }, { id: 'm2', role: 'assistant', content: 'Titkos válasz', createdAt: iso(AT - 3000), model: 'gpt-4o', tokensIn: 12, tokensOut: 30, costUsd: 0.001 }] });
  const payload = chatSync.payloadOf(c1);
  assert.strictEqual(payload.v, 2);
  assert.strictEqual(payload.messages[0].attachments[0].name, 'kep.png');
  assert.ok(!JSON.stringify(payload).includes('data:image'), 'a csatolmány bináris tartalma nem kerül a payloadba');
  const fields = chatSync.encryptedFields('conv_1', payload, AT, false, 'desktop', CODE, SYNC_ID);
  assert.deepStrictEqual(Object.keys(fields).sort(), ['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt']);
  assert.ok(!JSON.stringify(fields).includes('Titkos'), 'a beszélgetés szövege nem olvasható a Firestore-mezőkben');
  const back = chatSync.decodeRemoteDocs([fields], CODE, SYNC_ID)[0];
  assert.deepStrictEqual(back.payload, payload, 'a titkosított boríték visszafejthető (körben ugyanaz a payload)');
  assert.throws(() => chatSync.decodeRemoteDocs([{ id: 'x', encVersion: 1, ct: 'abc', updatedAt: AT }], CODE, SYNC_ID), /encVersion/, 'idegen encVersion elutasítva');
  assert.throws(() => chatSync.decodeRemoteDocs([{ id: 'x', encVersion: 2, ct: fields.ct, updatedAt: AT }], 'másik-kód', SYNC_ID), /nem fejthető/, 'rossz kóddal nem nyitható meg');

  /* --- ismert vektor az Android oldalhoz (ugyanazt a vektort ellenőrzi a CloudSyncTest.kt) --- */
  const IV = Buffer.from('000102030405060708090a0b', 'hex');
  const vectorPlain = { v: 2, id: 'conv_vec', title: 'Vektor', updatedAt: AT, messages: [{ id: 'm', role: 'user', content: 'Szia 🌳', createdAt: AT }] };
  const vector = relay.RelayCrypto.sealRaw(CODE, SYNC_ID, vectorPlain, IV);
  assert.strictEqual(relay.RelayCrypto.openRaw(CODE, SYNC_ID, vector).title, 'Vektor');
  if (process.env.TREEAI_PRINT_VECTOR) console.log('VECTOR=' + vector);

  /* --- méretkorlát: a legrégebbi üzenetek elhagyása, idempotens --- */
  const many = []; for (let i = 0; i < 40; i++) many.push({ id: 'm' + i, role: 'user', content: 'x'.repeat(30000), createdAt: iso(AT + i) });
  const big = chatSync.trimPayload(chatSync.payloadOf(conv({ messages: many })));
  assert.ok(Buffer.byteLength(JSON.stringify(big), 'utf8') <= chatSync.MAX_CT_CHARS, 'a tömörített payload a Firestore limit alatt marad');
  assert.strictEqual(big.truncated, true);
  assert.ok(big.messages.length < 40 && big.messages[big.messages.length - 1].id === 'm39', 'a legfrissebb üzenetek maradnak meg');
  assert.deepStrictEqual(chatSync.trimPayload(big), big, 'a tömörítés idempotens (így a két eszköz össze tudja hasonlítani)');

  /* --- LWW: frissebb nyer, azonos időnél a desktop --- */
  const remoteOlder = raw('conv_1', chatSync.payloadOf(conv({ title: 'Telefon', updatedAt: iso(AT - 1000) })), AT - 1000, false, 'android');
  const store = fakeChatStore([conv()]);
  const writes = [];
  let res = await chatSync.syncWith({ store, client: clientWith(remoteOlder, writes), code: CODE, state: {} });
  assert.strictEqual(res.ok, true); assert.strictEqual(res.pushed, 1); assert.strictEqual(res.pulled, 0, 'a frissebb helyi verzió megy fel');
  assert.strictEqual(writes[0].precondition.updateTime, undefined); assert.ok(writes[0].fields.ct);

  const remoteNewer = raw('conv_1', chatSync.payloadOf(conv({ title: 'Telefon újabb', updatedAt: iso(AT + 2000) })), AT + 2000, false, 'android');
  const store2 = fakeChatStore([conv()]);
  res = await chatSync.syncWith({ store: store2, client: clientWith(remoteNewer, []), code: CODE, state: {} });
  assert.strictEqual(res.pulled, 1); assert.strictEqual(store2.map.get('conv_1').title, 'Telefon újabb', 'a frissebb távoli verzió felülírja a helyit');
  assert.strictEqual(store2.map.get('conv_1').model, 'openai|gpt-4o', 'a chatenként választott modell is átjön');

  const sameTimeRemote = raw('conv_1', chatSync.payloadOf(conv({ title: 'Android azonos idő', updatedAt: iso(AT) })), AT, false, 'android');
  const store3 = fakeChatStore([conv()]); const w3 = [];
  res = await chatSync.syncWith({ store: store3, client: clientWith(sameTimeRemote, w3), code: CODE, state: {} });
  assert.strictEqual(res.pushed, 1, 'azonos időnél a desktop írja felül (+1 ms)');
  assert.strictEqual(w3[0].fields.updatedAt, AT + 1);
  assert.strictEqual(store3.map.get('conv_1').title, 'Próba');

  /* --- törlés: helyi törlés → törlés-jelölő; távoli törlés → helyi törlés --- */
  const state = { conv_1: { syncedAt: AT, deletedAt: 0 } };
  const store4 = fakeChatStore([]); const w4 = [];
  res = await chatSync.syncWith({ store: store4, client: clientWith(remoteOlder, w4), code: CODE, state, nowMs: AT + 5000 });
  assert.strictEqual(res.pushed, 1); assert.strictEqual(w4[0].fields.deleted, true, 'a helyben törölt beszélgetés törlés-jelölőt kap');
  assert.strictEqual(w4[0].fields.updatedAt, AT + 5000);
  assert.strictEqual(state.conv_1.deletedAt, AT + 5000);

  const tomb = raw('conv_1', { v: 2, id: 'conv_1', deleted: true, updatedAt: AT + 9000 }, AT + 9000, true, 'android');
  const store5 = fakeChatStore([conv()]);
  res = await chatSync.syncWith({ store: store5, client: clientWith(tomb, []), code: CODE, state: { conv_1: { syncedAt: AT, deletedAt: 0 } } });
  assert.strictEqual(res.removed, 1); assert.strictEqual(store5.map.has('conv_1'), false, 'a távoli törlés helyben is töröl');

  /* --- új beszélgetés a telefonról megjelenik a laptopon --- */
  const fresh = raw('conv_new', chatSync.payloadOf(conv({ id: 'conv_new', title: 'Telefonról', updatedAt: iso(AT + 3000) })), AT + 3000, false, 'android');
  const store6 = fakeChatStore([]);
  res = await chatSync.syncWith({ store: store6, client: clientWith(fresh, []), code: CODE, state: {} });
  assert.strictEqual(res.pulled, 1); assert.strictEqual(store6.map.get('conv_new').title, 'Telefonról');
  assert.deepStrictEqual(res.changedIds, ['conv_new']);

  /* --- csoportos beszélgetés nem kerül a chat-szinkronba --- */
  const groupStore = fakeChatStore([conv({ id: 'g1', kind: 'group', ownerType: 'group' })]);
  const wg = [];
  res = await chatSync.syncWith({ store: groupStore, client: clientWith([], wg), code: CODE, state: {} });
  assert.strictEqual(wg.length, 0, 'a csoportos chat saját csatornán megy, nem a chat-szinkronban');

  /* --- beállítások: providers + mcp titkosított szinkron --- */
  const storeState = { provider: { type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', temperature: 0.7 }, webSearch: { provider: 'tavily', baseUrl: '' }, speech: { sttModel: 'whisper-large-v3-turbo', sttBaseUrl: 'https://api.groq.com/openai/v1', ttsLang: 'hu-HU', ttsRate: 1 } };
  const vaultA = { keys: { openai: 'sk-titkos-1' }, active: 'sk-aktív', search: 'tvly-titok', speech: 'sk-beszed-titok' };
  const fakeStore = { getSettings: () => storeState, updateSettings: (p) => Object.assign(storeState, p) };
  const fakeVault = {
    providerKeyPresets: () => Object.keys(vaultA.keys),
    getProviderKey: (p) => (p ? vaultA.keys[p] || '' : vaultA.active),
    setProviderKey: (k, p) => { if (p) vaultA.keys[p] = k; else vaultA.active = k; return true; },
    getSearchKey: () => vaultA.search,
    setSearchKey: (k) => { vaultA.search = k; return true; },
    getSpeechKey: () => vaultA.speech,
    setSpeechKey: (k) => { vaultA.speech = k; return true; }
  };
  const mcpA = { cfg: { v: 1, servers: [{ id: 'srv1', name: 'Gmail', transport: 'http', url: 'https://mcp.example/gmail' }], secrets: { srv1: { clientSecret: 'titok', token: { access_token: 'at' } } } } };
  const mcpB = { cfg: { v: 1, servers: [], secrets: {} } };
  const fakeMcp = (m) => ({ exportConfig: () => JSON.parse(JSON.stringify(m.cfg)), importConfig: (c) => { m.cfg = JSON.parse(JSON.stringify(c)); return 1; } });
  settingsSync.init({ store: fakeStore, vault: fakeVault, mcp: fakeMcp(mcpA), dataDir: require('os').tmpdir() + '/treeai-cloudsync-selftest-' + process.pid, emit: () => {} });
  const provPayload = settingsSync.buildProviders();
  assert.strictEqual(provPayload.providerKeys.openai, 'sk-titkos-1');
  assert.strictEqual(provPayload.speechApiKey, 'sk-beszed-titok', 'a saját beszédleírás-kulcs is a titkosított csomagba kerül (0.7.1)');
  assert.strictEqual(provPayload.speechBaseUrl, 'https://api.groq.com/openai/v1', 'a saját beszédleírás végpontja is átmegy');
  const wS = [];
  let sres = await settingsSync.syncWith({ client: clientWith([], wS), code: CODE, state: {} });
  assert.strictEqual(sres.ok, true); assert.strictEqual(sres.pushed, 2, 'providers és mcp felmegy');
  assert.ok(!JSON.stringify(wS).includes('sk-titkos'), 'az API-kulcs titkosítva utazik');
  const docs = wS.map((w) => ({ ...w.fields, updatedAt: AT, _id: w.id, _updateTime: 'T1' }));
  assert.deepStrictEqual(docs.map((d) => d.id).sort(), ['mcp', 'providers']);

  /* második eszköz (üres tároló) letölti a beállításokat */
  const vaultB = { keys: {}, active: '', search: '', speech: '' };
  const storeB = { provider: { type: '', baseUrl: '', model: '' }, webSearch: { provider: 'builtin', baseUrl: '' }, speech: { sttModel: 'whisper-1', sttBaseUrl: '', ttsLang: 'hu-HU', ttsRate: 1 } };
  const fakeStoreB = { getSettings: () => storeB, updateSettings: (p) => Object.assign(storeB, p) };
  const fakeVaultB = { providerKeyPresets: () => Object.keys(vaultB.keys), getProviderKey: (p) => (p ? vaultB.keys[p] || '' : vaultB.active), setProviderKey: (k, p) => { if (p) vaultB.keys[p] = k; else vaultB.active = k; return true; }, getSearchKey: () => vaultB.search, setSearchKey: (k) => { vaultB.search = k; return true; }, getSpeechKey: () => vaultB.speech, setSpeechKey: (k) => { vaultB.speech = k; return true; } };
  settingsSync.init({ store: fakeStoreB, vault: fakeVaultB, mcp: fakeMcp(mcpB), dataDir: require('os').tmpdir() + '/treeai-cloudsync-selftest-b-' + process.pid, emit: () => {} });
  sres = await settingsSync.syncWith({ client: clientWith(docs, []), code: CODE, state: {} });
  assert.strictEqual(sres.pulled, 2, JSON.stringify(sres));
  assert.strictEqual(vaultB.keys.openai, 'sk-titkos-1', 'az API-kulcs átjött a másik eszközre');
  assert.strictEqual(vaultB.active, 'sk-aktív'); assert.strictEqual(vaultB.search, 'tvly-titok');
  assert.strictEqual(vaultB.speech, 'sk-beszed-titok', 'a saját beszédleírás-kulcs is átjött a másik eszközre');
  assert.strictEqual(storeB.speech.sttBaseUrl, 'https://api.groq.com/openai/v1', 'a saját beszédleírás végpontja is átjött');
  assert.strictEqual(storeB.speech.sttModel, 'whisper-large-v3-turbo', 'a beszédleírás modellje is átjött');
  assert.strictEqual(storeB.provider.model, 'gpt-4o'); assert.strictEqual(storeB.provider.temperature, 0.7);
  assert.strictEqual(mcpB.cfg.servers[0].name, 'Gmail', 'az MCP szerverek átjöttek');
  assert.strictEqual(mcpB.cfg.secrets.srv1.clientSecret, 'titok', 'az MCP titkok/tokenek is átjöttek');

  /* változatlan állapotban nincs újraírás, nincs felesleges felküldés */
  const stB = { providers: { sig: settingsSync.sigOf(settingsSync.buildProviders()), at: AT }, mcp: { sig: settingsSync.sigOf(settingsSync.buildMcp()), at: AT } };
  const wIdle = [];
  sres = await settingsSync.syncWith({ client: clientWith(docs, wIdle), code: CODE, state: stB });
  assert.strictEqual(wIdle.length, 0, 'változatlan beállításoknál nincs írás');
  assert.strictEqual(sres.pulled, 0);

  /* helyi változás felmegy (ha a távoli nem változott közben) */
  vaultB.keys.openai = 'sk-új-kulcs';
  const wPush = [];
  sres = await settingsSync.syncWith({ client: clientWith(docs, wPush), code: CODE, state: stB, nowMs: AT });
  assert.strictEqual(wPush.length, 1); assert.strictEqual(wPush[0].id, 'providers');
  assert.strictEqual(wPush[0].fields.updatedAt, AT + 1, 'a helyi változás a távoli időpont fölé kerül (+1 ms)');

  /* ha közben a távoli is változott (újabb updatedAt), a távoli nyer */
  const docsNewer = docs.map((d) => (d.id === 'providers' ? { ...d, updatedAt: AT + 50000, _updateTime: 'T2' } : d));
  const stC = { providers: { sig: 'más', at: AT }, mcp: { sig: stB.mcp.sig, at: AT } };
  vaultB.keys.openai = 'sk-helyi-konfliktus';
  const wConflict = [];
  sres = await settingsSync.syncWith({ client: clientWith(docsNewer, wConflict), code: CODE, state: stC, nowMs: AT + 1000 });
  assert.strictEqual(wConflict.length, 0, 'konfliktusnál a frissebb távoli beállítás nyer');
  assert.strictEqual(vaultB.keys.openai, 'sk-titkos-1');

  console.log('cloudsync-selftest: minden chat- és beállítás-szinkron teszt rendben (titkosítás, LWW, törlés, méretkorlát, konfliktus)');
})().catch((err) => { console.error('cloudsync-selftest HIBA:', err.stack || err); process.exit(1); });
