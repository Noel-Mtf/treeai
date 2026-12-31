'use strict';
/*
 * TreeAI 0.3.5 – csoportos chat meghívókóddal önteszt.
 *
 * Végigpróbálja Electron nélkül, helyi Firestore utánzattal (scripts/relay-mock.js):
 * kód normalizálás/formázás, groupId és kulcs determinisztikussága, titkosítás (AES-256-GCM),
 * @ai felismerés, csoport létrehozása, csatlakozás kóddal, üzenetküldés és szinkron két tag között,
 * az AI válasza a csoportba, a kód újragenerálása (a tag automatikusan átáll), tag eltávolítása,
 * kilépés, hibás kód, szabályhiba és hálózati hiba üzenetei, valamint hogy a Firestore-ban
 * semmi nem olvasható nyílt szövegként.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-group-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const groupchat = require('../src/main/groupchat');
const { createMock } = require('./relay-mock');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  const events = [];
  try {
    /* ---------- 1. Tiszta segédfüggvények ---------- */
    assert.strictEqual(groupchat.CODE_ALPHABET, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', 'a kódábécé a spec szerinti');
    assert.ok(!/[ILO01]/.test(groupchat.CODE_ALPHABET), 'nincs összetéveszthető karakter (I, L, O, 0, 1)');
    assert.strictEqual(groupchat.normalizeCode('abcde-fghjk'), 'ABCDEFGHJK', 'kisbetű és kötőjel normalizálása');
    assert.strictEqual(groupchat.normalizeCode('ab cd-ef_gh!ij'), 'ABCDEFGHJ', 'csak az ábécé karakterei maradnak (az I kiesik)');
    assert.strictEqual(groupchat.normalizeCode('OOOOO11111'), '', 'a tiltott karakterek kiesnek');
    assert.strictEqual(groupchat.normalizeCode('ABCDEFGHJKMNPQ'), 'ABCDEFGHJK', 'legfeljebb 10 jegy');
    assert.strictEqual(groupchat.formatCode('abcdefghjk'), 'ABCDE-FGHJK', 'kijelzés XXXXX-XXXXX');
    assert.strictEqual(groupchat.formatCode('ABC'), 'ABC', 'rövid kód nem kap kötőjelet');
    const gen = new Set();
    for (let i = 0; i < 50; i++) {
      const c = groupchat.generateCode();
      assert.strictEqual(c.length, 10, 'a generált kód 10 jegyű');
      assert.ok([...c].every((ch) => groupchat.CODE_ALPHABET.includes(ch)), 'a generált kód csak ábécé karakter');
      gen.add(c);
    }
    assert.ok(gen.size >= 48, 'a generált kódok különbözők');
    // groupId: base64url(sha256("treeai-group-room|" + kód)).slice(0, 32) – függetlenül újraszámolva
    const code = 'ABCDEFGHJK';
    const expectId = crypto.createHash('sha256').update('treeai-group-room|' + code).digest('base64url').slice(0, 32);
    assert.strictEqual(groupchat.groupIdOf(code), expectId, 'a groupId a spec szerinti hash');
    assert.strictEqual(groupchat.groupIdOf('abcde-fghjk'), expectId, 'a groupId a formázott kódtól független');
    assert.strictEqual(groupchat.groupIdOf(code).length, 32);
    assert.ok(!/[+/=]/.test(groupchat.groupIdOf(code)), 'a groupId base64url (nincs + / =)');
    assert.notStrictEqual(groupchat.groupIdOf('ABCDEFGHJ2'), expectId, 'más kód → más szoba');
    // kulcs: PBKDF2-HMAC-SHA256(kód, "treeai-group-salt-v1|" + groupId, 210000, 32)
    const expectKey = crypto.pbkdf2Sync(Buffer.from(code, 'utf8'), Buffer.from('treeai-group-salt-v1|' + expectId, 'utf8'), 210000, 32, 'sha256');
    assert.ok(groupchat.keyOf(code).equals(expectKey), 'a kulcs a spec szerinti PBKDF2');
    assert.ok(groupchat.keyOf('abcde-fghjk', expectId).equals(expectKey), 'a kulcs a formázott kódból is ugyanaz');
    assert.ok(!groupchat.keyOf('ABCDEFGHJ2').equals(expectKey), 'más kód → más kulcs');
    // titkosítás: AES-256-GCM, base64url(iv12 || tag16 || ct)
    const key = groupchat.keyOf(code);
    const packed = groupchat.sealWith(key, { text: 'Titkos üzenet', name: 'Anna', kind: 'user' });
    assert.ok(!/[+/=]/.test(packed), 'a titkosított csomag base64url');
    assert.ok(packed.length > 30);
    assert.deepStrictEqual(groupchat.openWith(key, packed), { text: 'Titkos üzenet', name: 'Anna', kind: 'user' }, 'visszafejthető');
    assert.notStrictEqual(groupchat.sealWith(key, { a: 1 }), groupchat.sealWith(key, { a: 1 }), 'minden titkosítás új IV-vel készül');
    assert.throws(() => groupchat.openWith(groupchat.keyOf('ABCDEFGHJ2'), packed), 'idegen kulccsal nem nyitható meg');
    const raw = Buffer.from(packed, 'base64url');
    raw[raw.length - 1] ^= 0x01;
    assert.throws(() => groupchat.openWith(key, raw.toString('base64url')), 'az üzenet módosítása észlelhető (GCM tag)');
    assert.throws(() => groupchat.openWith(key, 'rövid'), 'sérült csomag hibát ad');
    // @ai felismerés
    for (const t of ['@ai számold ki', 'Szia @bit!', 'hé @byte', '/ai terv', '  /bit csináld', '(@ai)']) assert.strictEqual(groupchat.triggerOf(t), true, `AI-trigger: ${t}`);
    for (const t of ['Szia mindenki', 'hello @aia', 'valami@bit.hu', 'írás /aix', '']) assert.strictEqual(groupchat.triggerOf(t), false, `nincs AI-trigger: ${t}`);
    // hibaüzenetek
    assert.ok(groupchat.errorText({ relayReason: 'rules' }).includes('szabályai'), 'szabályhiba magyar üzenete');
    assert.ok(groupchat.errorText({ relayReason: 'disabled' }).includes('nincs bekapcsolva'), 'kikapcsolt Firestore üzenete');
    assert.ok(groupchat.errorText(new Error('fetch failed')).includes('Nincs internetkapcsolat'), 'hálózati hiba üzenete');
    assert.strictEqual(groupchat.errorText(new Error('Egyedi hiba')), 'Egyedi hiba');
    console.log('OK kód, groupId, kulcs, AES-256-GCM titkosítás, @ai felismerés');

    /* ---------- 2. Tároló és csoport létrehozása ---------- */
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const agents = store.listAgents();
    const bit = agents.find((a) => a.kind === 'bit') || agents[0];
    const byte = agents.find((a) => a.kind === 'byte') || agents[0];
    assert.ok(bit && byte, 'van TreeBit és TreeByte');
    groupchat.init({ store, dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }), relayOptions: { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl } });
    groupchat.shutdown(); // a teszt saját ütemében szinkronizál
    const anna = await groupchat.createGroup({ name: 'Kirándulás', ownerName: 'Anna', agentId: bit.id });
    assert.strictEqual(anna.ok, true);
    assert.strictEqual(anna.conversation.kind, 'group', 'a beszélgetés csoportos');
    assert.strictEqual(anna.conversation.title, 'Kirándulás');
    assert.strictEqual(anna.group.owner, true, 'a létrehozó a tulajdonos');
    assert.strictEqual(anna.group.name, 'Kirándulás');
    assert.ok(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(anna.group.code), 'a kód formázva jelenik meg: ' + anna.group.code);
    assert.strictEqual(anna.group.groupId, groupchat.groupIdOf(anna.group.code), 'a groupId a kódból származik');
    assert.strictEqual(anna.group.members.length, 1);
    assert.strictEqual(anna.group.members[0].name, 'Anna');
    assert.strictEqual(anna.group.members[0].role, 'owner');
    assert.ok(events.some((e) => e.ch === 'group:changed' && e.p.conversationId === anna.conversation.id), 'group:changed esemény');
    assert.ok(events.some((e) => e.ch === 'conversations:changed'), 'conversations:changed esemény');
    const annaId = anna.conversation.id;
    const gid = anna.group.groupId;
    // a Firestore-ban a szoba létezik, de nyílt szöveg nincs benne
    const docs1 = mock.docs();
    assert.ok(docs1.some((d) => d.key === `treeaiGroups/${gid}`), 'a szoba dokumentuma létrejött');
    assert.ok(docs1.some((d) => d.key === `treeaiGroups/${gid}/meta/info`), 'a meta/info létrejött');
    assert.ok(docs1.some((d) => d.key.startsWith(`treeaiGroups/${gid}/members/`)), 'a tagdokumentum létrejött');
    const dump1 = JSON.stringify(docs1.map((d) => d.fields));
    assert.ok(!dump1.includes('Kirándulás') && !dump1.includes('Anna'), 'a csoport neve és a tag neve titkosítva van a felhőben');
    const metaDoc = docs1.find((d) => d.key === `treeaiGroups/${gid}/meta/info`);
    assert.deepStrictEqual(Object.keys(metaDoc.fields).sort(), ['at', 'enc'], 'a meta csak titkosított tartalmat és időpontot tartalmaz');
    console.log('OK csoport létrehozása, titkosított felhőbeli tartalom');

    /* ---------- 3. Csatlakozás meghívókóddal ---------- */
    await assert.rejects(() => groupchat.joinGroup({ code: 'ABC', name: 'Béla', agentId: byte.id }), /Érvénytelen vagy visszavont meghívókód/, 'rövid kód érvénytelen');
    const validButWrong = groupchat.formatCode(groupchat.generateCode());
    await assert.rejects(() => groupchat.joinGroup({ code: validButWrong, name: 'Béla', agentId: byte.id }), /Érvénytelen vagy visszavont meghívókód/, 'nem létező kód érvénytelen');
    const bela = await groupchat.joinGroup({ code: anna.group.code.toLowerCase(), name: 'Béla', agentId: byte.id });
    assert.strictEqual(bela.ok, true);
    assert.strictEqual(bela.conversation.kind, 'group');
    assert.strictEqual(bela.conversation.title, 'Kirándulás', 'a csoport nevét a felhőből olvassa');
    assert.strictEqual(bela.group.owner, false, 'a csatlakozó nem tulajdonos');
    assert.strictEqual(bela.group.members.length, 2, 'két tag van a csoportban');
    assert.deepStrictEqual(bela.group.members.map((m) => m.name).sort(), ['Anna', 'Béla']);
    assert.strictEqual(bela.group.members.find((m) => m.name === 'Anna').role, 'owner');
    const belaId = bela.conversation.id;
    const resAnna = await groupchat.sync(annaId);
    assert.strictEqual(resAnna.ok, true);
    assert.strictEqual(resAnna.group.members.length, 2, 'a tulajdonos is látja az új tagot');
    console.log('OK csatlakozás kóddal (kisbetű, kötőjel), rossz kód elutasítva, taglista mindkét oldalon');

    /* ---------- 4. Üzenetek, szinkron, AI válasz ---------- */
    const p1 = await groupchat.post(annaId, 'Szia mindenki!', { name: 'Anna' });
    assert.strictEqual(p1.ok, true);
    assert.strictEqual(p1.trigger, false, 'említés nélkül nincs AI-válasz');
    assert.strictEqual(p1.message.senderName, 'Anna');
    assert.strictEqual(p1.message.groupKind, 'user');
    let rB = await groupchat.sync(belaId);
    assert.strictEqual(rB.ok, true);
    assert.strictEqual(rB.added, 1, 'Béla megkapja az új üzenetet');
    let belaConv = store.getConversation(belaId);
    assert.strictEqual(belaConv.messages[belaConv.messages.length - 1].content, 'Szia mindenki!');
    assert.strictEqual(belaConv.messages[belaConv.messages.length - 1].senderName, 'Anna');
    rB = await groupchat.sync(belaId);
    assert.strictEqual(rB.added, 0, 'ismételt szinkron nem dupláz');
    const p2 = await groupchat.post(belaId, '@ai mennyi a hőmérséklet holnap?', { name: 'Béla' });
    assert.strictEqual(p2.trigger, true, '@ai említésre az AI válaszol');
    assert.ok(events.some((e) => e.ch === 'message:added' && e.p.message.content === '@ai mennyi a hőmérséklet holnap?'), 'message:added esemény a küldéskor');
    const rA = await groupchat.sync(annaId);
    assert.strictEqual(rA.added, 1, 'Anna megkapja Béla üzenetét');
    const annaConv = store.getConversation(annaId);
    const got = annaConv.messages[annaConv.messages.length - 1];
    assert.strictEqual(got.content, '@ai mennyi a hőmérséklet holnap?');
    assert.strictEqual(got.senderName, 'Béla');
    assert.strictEqual(got.role, 'user');
    // az AI válasza a csoportba (Béla appja válaszol, kind: ai)
    const aiMsg = await groupchat.postAi(belaId, 'Holnap 22 fok lesz, napos idő.', { name: byte.name });
    assert.ok(aiMsg && aiMsg.groupMsgId, 'az AI válasza felkerült a csoportba');
    assert.strictEqual(aiMsg.groupKind, 'ai');
    assert.strictEqual(aiMsg.role, 'assistant');
    assert.strictEqual(aiMsg.senderName, byte.name);
    const rA2 = await groupchat.sync(annaId);
    assert.strictEqual(rA2.added, 1, 'Anna megkapja az AI válaszát');
    const annaConv2 = store.getConversation(annaId);
    const gotAi = annaConv2.messages[annaConv2.messages.length - 1];
    assert.strictEqual(gotAi.content, 'Holnap 22 fok lesz, napos idő.');
    assert.strictEqual(gotAi.role, 'assistant');
    assert.strictEqual(gotAi.senderName, byte.name);
    assert.strictEqual(gotAi.groupKind, 'ai');
    // onChatEnd: a helyi futás végén a válasz felkerül a csoportba (ugyanahhoz a helyi üzenethez kötve)
    const conv = store.getConversation(annaId);
    const localAi = { id: store.uid('msg'), role: 'assistant', content: 'Ez a helyi futás válasza.', createdAt: new Date().toISOString() };
    conv.messages.push(localAi);
    store.saveConversation(conv);
    groupchat.onChatEnd({ conversationId: annaId });
    for (let i = 0; i < 40; i++) { if ((store.getConversation(annaId).messages.find((m) => m.id === localAi.id) || {}).groupMsgId) break; await sleep(25); }
    const bound = store.getConversation(annaId).messages.find((m) => m.id === localAi.id);
    assert.ok(bound.groupMsgId, 'onChatEnd: a válasz a csoportba kerül, a helyi üzenethez kötve');
    assert.strictEqual(bound.groupKind, 'ai');
    const rB2 = await groupchat.sync(belaId);
    assert.strictEqual(rB2.added, 1, 'Béla megkapja Anna AI-válaszát');
    assert.strictEqual(store.getConversation(belaId).messages.slice(-1)[0].content, 'Ez a helyi futás válasza.');
    // üres üzenet nem mehet ki
    await assert.rejects(() => groupchat.post(annaId, '   ', { name: 'Anna' }), /nem lehet üres/);
    // a Firestore-ban az üzenetek szövege nem olvasható nyíltan
    const dump2 = JSON.stringify(mock.docs().map((d) => d.fields));
    for (const s of ['Szia mindenki', 'hőmérséklet', '22 fok', 'helyi futás', 'Anna', 'Béla']) assert.ok(!dump2.includes(s), `a felhőben nincs nyílt szöveg: ${s}`);
    console.log('OK üzenetküldés, szinkron mindkét irányban, AI válasz a csoportba, titkosított felhő');

    /* ---------- 5. Állapot, nézet, tick ---------- */
    const st = groupchat.status(annaId);
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.group.name, 'Kirándulás');
    assert.strictEqual(groupchat.info(annaId).group.members.length, 2);
    assert.strictEqual(groupchat.status('nincs-ilyen'), null, 'nem csoportos beszélgetésre null');
    assert.strictEqual(groupchat.isGroupConv(store.getConversation(annaId)), true);
    groupchat.setVisible(annaId);
    assert.strictEqual(groupchat.status(annaId).visible, true, 'a megnyitott csoport látható');
    const c1 = store.getConversation(annaId); c1.groupChat.lastSyncAt = 0; store.saveConversation(c1);
    const c2 = store.getConversation(belaId); c2.groupChat.lastSyncAt = 0; store.saveConversation(c2);
    await groupchat.tick();
    assert.ok(store.getConversation(annaId).groupChat.lastSyncAt > 0, 'a tick szinkronizálja a csoportokat');
    assert.ok(store.getConversation(belaId).groupChat.lastSyncAt > 0);
    console.log('OK állapot, láthatóság, háttér-szinkron (tick)');

    /* ---------- 6. Új meghívókód: a tag automatikusan átáll ---------- */
    const oldCode = anna.group.code;
    const rot = await groupchat.rotate(annaId);
    assert.strictEqual(rot.ok, true);
    assert.notStrictEqual(rot.group.code, oldCode, 'új meghívókód készült');
    assert.notStrictEqual(rot.group.groupId, gid, 'új szoba (groupId) jött létre');
    assert.strictEqual(rot.group.owner, true);
    assert.ok(events.some((e) => e.ch === 'group:changed' && e.p.rotated), 'rotated esemény');
    const newGid = rot.group.groupId;
    const newCode = rot.group.code;
    // a régi kód többé nem használható
    await assert.rejects(() => groupchat.joinGroup({ code: oldCode, name: 'Idegen', agentId: byte.id }), /Érvénytelen vagy visszavont meghívókód/, 'a régi kód új belépésre nem használható');
    // a régi tag automatikusan átáll az új kódra, üzenetek nélkül is megvan a teljes előzmény
    const beforeBela = store.getConversation(belaId).messages.length;
    const rB3 = await groupchat.sync(belaId);
    assert.strictEqual(rB3.ok, true, 'Béla szinkronja sikeres: ' + JSON.stringify(rB3));
    const belaConv3 = store.getConversation(belaId);
    assert.strictEqual(groupchat.formatCode(belaConv3.groupChat.code), newCode, 'Béla átállt az új kódra');
    assert.strictEqual(belaConv3.groupChat.groupId, newGid, 'Béla az új szobában van');
    assert.strictEqual(rB3.added, 0, 'az átállás nem duplázza az üzeneteket');
    assert.strictEqual(belaConv3.messages.length, beforeBela, 'az előzmények megmaradtak');
    assert.ok(events.some((e) => e.ch === 'group:changed' && e.p.rotated && e.p.conversationId === belaId), 'Béla is rotated eseményt kap');
    const rA3 = await groupchat.sync(annaId);
    assert.strictEqual(rA3.ok, true);
    assert.strictEqual(rA3.added, 0, 'a tulajdonosnál sem duplázódnak az üzenetek');
    assert.strictEqual(rA3.group.members.length, 2, 'a tagok átkerültek az új szobába');
    // az új szobában a régi üzenetek titkosítva ott vannak, a régi szobában nincs üzenet
    const newMsgs = mock.docs().filter((d) => d.key.startsWith(`treeaiGroups/${newGid}/messages/`));
    assert.ok(newMsgs.length >= 4, 'a legutóbbi üzenetek átkerültek az új szobába: ' + newMsgs.length);
    assert.strictEqual(mock.docs().filter((d) => d.key.startsWith(`treeaiGroups/${gid}/messages/`)).length, 0, 'a régi szobából törlődtek az üzenetek');
    assert.ok(!mock.docs().some((d) => d.key === `treeaiGroups/${gid}/meta/info`), 'a régi szoba metaadata törlődött');
    // új üzenet már az új kódú szobában megy
    const p3 = await groupchat.post(annaId, 'Új kóddal folytatjuk.', { name: 'Anna' });
    assert.strictEqual(p3.ok, true);
    const rB4 = await groupchat.sync(belaId);
    assert.strictEqual(rB4.added, 1, 'Béla az új szobában kapja az új üzenetet');
    assert.strictEqual(store.getConversation(belaId).messages.slice(-1)[0].content, 'Új kóddal folytatjuk.');
    // harmadik tag az új kóddal lép be
    const cili = await groupchat.joinGroup({ code: newCode, name: 'Cili', agentId: bit.id });
    assert.strictEqual(cili.ok, true);
    assert.strictEqual(cili.group.members.length, 3, 'az új kóddal három tag van');
    assert.ok(cili.conversation.messages.some((m) => m.content === 'Új kóddal folytatjuk.'), 'az új tag megkapja az előzményeket');
    console.log('OK új meghívókód: régi kód érvénytelen, tagok automatikusan átállnak, előzmény megmarad, új tag belép');

    /* ---------- 7. Tag eltávolítása, kilépés ---------- */
    const belaMember = store.getConversation(belaId).groupChat.memberId;
    await assert.rejects(() => groupchat.removeMember(belaId, anna.group.members[0].id), /Csak a csoport tulajdonosa/, 'tag nem távolíthat el mást');
    await assert.rejects(() => groupchat.removeMember(annaId, store.getConversation(annaId).groupChat.memberId), /Saját magadat/, 'a tulajdonos nem távolíthatja el magát');
    const rm = await groupchat.removeMember(annaId, belaMember);
    assert.strictEqual(rm.ok, true);
    assert.strictEqual(rm.group.members.some((m) => m.name === 'Béla'), false, 'Béla lekerült a taglistáról');
    const rA5 = await groupchat.sync(annaId);
    assert.deepStrictEqual(rA5.group.members.map((m) => m.name).sort(), ['Anna', 'Cili'], 'a szinkron után a felhőbeli taglista a mérvadó');
    const rB5 = await groupchat.sync(belaId);
    assert.strictEqual(rB5.ok, false);
    assert.strictEqual(rB5.removed, true, 'Béla észleli, hogy eltávolították');
    assert.ok(/Eltávolítottak/.test(store.getConversation(belaId).groupChat.error));
    await assert.rejects(() => groupchat.post(belaId, 'még itt vagyok?', { name: 'Béla' }), /Eltávolítottak/, 'eltávolított tag nem írhat');
    assert.ok(events.some((e) => e.ch === 'group:changed' && e.p.group && e.p.group.removed), 'group:changed jelzi az eltávolítást');
    const ciliId = cili.conversation.id;
    const lv = await groupchat.leave(ciliId);
    assert.strictEqual(lv.ok, true);
    assert.strictEqual(lv.group.left, true, 'kilépés után left');
    const rC = await groupchat.sync(ciliId);
    assert.strictEqual(rC.ok, false); assert.strictEqual(rC.left, true, 'kilépett tag nem szinkronizál');
    await assert.rejects(() => groupchat.post(ciliId, 'szia', { name: 'Cili' }), /Kiléptél/, 'kilépett tag nem írhat');
    const rA4 = await groupchat.sync(annaId);
    assert.strictEqual(rA4.group.members.length, 1, 'a kilépés után egy tag maradt');
    // aki elment, újra beléphet a kóddal
    const cili2 = await groupchat.joinGroup({ code: newCode, name: 'Cili', agentId: bit.id });
    assert.strictEqual(cili2.ok, true);
    assert.notStrictEqual(cili2.group.memberId, cili.group.memberId, 'új belépéskor új tagazonosító');
    console.log('OK tag eltávolítása, kilépés, újrabelépés');

    /* ---------- 8. Hibák: Firestore szabályok, kikapcsolt adatbázis, hálózat ---------- */
    mock.setMode('rules');
    let err = null;
    try { await groupchat.createGroup({ name: 'Nem megy', ownerName: 'Anna', agentId: bit.id }); } catch (e) { err = e; }
    assert.ok(err && /szabályai/.test(err.message), 'szabályhibánál érthető üzenet: ' + (err && err.message));
    const rs = await groupchat.sync(annaId);
    assert.strictEqual(rs.ok, false, 'szabályhibánál a szinkron nem ok');
    assert.ok(/szabályai/.test(store.getConversation(annaId).groupChat.error), 'a hiba a csoport állapotában látszik');
    mock.setMode('disabled');
    err = null;
    try { await groupchat.joinGroup({ code: newCode, name: 'Dóri', agentId: bit.id }); } catch (e) { err = e; }
    assert.ok(err && /nincs bekapcsolva/.test(err.message), 'kikapcsolt Firestore üzenete: ' + (err && err.message));
    mock.setMode('ok');
    const rs2 = await groupchat.sync(annaId);
    assert.strictEqual(rs2.ok, true, 'a helyreállás után a szinkron újra megy');
    assert.strictEqual(store.getConversation(annaId).groupChat.error, '', 'a hiba eltűnik');
    // a szinkron nem csoportos beszélgetésre
    const normal = store.createConversation({ ownerType: 'agent', ownerId: bit.id, title: 'Sima chat' });
    store.saveConversation(normal);
    const rs3 = await groupchat.sync(normal.id);
    assert.strictEqual(rs3.ok, false);
    assert.ok(/nem csoportos/.test(rs3.error));
    console.log('OK hibakezelés: Firestore szabályok, kikapcsolt adatbázis, helyreállás');

    await mock.stop();
    console.log('OK csoportos chat önteszt – kód, titkosítás, létrehozás, csatlakozás, üzenetek, AI válasz, új kód, tagkezelés');
    process.exit(0);
  } catch (e) {
    try { await mock.stop(); } catch (_) { /* ignore */ }
    console.error('Csoportos chat önteszt HIBA:', e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
