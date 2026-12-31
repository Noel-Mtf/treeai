'use strict';
/*
 * TreeAI 0.3.2 – távoli elérés (laptop-oldal) önteszt.
 *
 * Végigpróbálja a helyi szerver és az átjáró teljes útját Electron nélkül:
 * beállítások, indítás, párosítás kóddal (rossz kód, lejárat, zárolás), hitelesítés,
 * beszélgetések, chat melléklettel, megosztás Bit/Byte címzettekkel, fájlok feltöltése és
 * letöltése, ügynökfájlok, jegyzetek, műveletek, visszavonás, majd az átjáró (relay) kör
 * egy helyi Firestore utánzattal (scripts/relay-mock.js).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-remote-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const remote = require('../src/main/remote');
const relay = require('../src/main/relay');
const { createMock } = require('./relay-mock');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

function httpApi(base, token, method, p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  else if (opts.raw !== undefined) { headers['Content-Type'] = 'application/octet-stream'; body = opts.raw; }
  return fetch(`${base}/api/v1${p}`, { method, headers, body }).then(async (r) => {
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch (_) { json = null; }
    return { status: r.status, headers: r.headers, buf, json };
  });
}

(async () => {
  const mock = createMock();
  const mockUrl = await mock.start();
  const events = [];
  const calls = { deliver: [], share: [], importFile: [], notify: [], openExternal: [], openPath: [], stop: [], pc: [] };
  let runSeq = 0;
  const running = new Set();
  const wsRoot = path.join(tmp, 'ws');
  fs.mkdirSync(path.join(wsRoot, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(wsRoot, 'notes', 'a.txt'), 'Helló az ügynök mappájából!', 'utf8');
  fs.writeFileSync(path.join(wsRoot, 'notes', 'nagy.bin'), Buffer.alloc(5 * 1024 * 1024, 7));

  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const port = await freePort();
    remote.init({
      store, dataDir: paths.dataDir, emit: (ch, p) => events.push({ ch, p }), version: '0.3.2-test',
      deliver: async (conv, payload) => {
        const cur = store.getConversation(conv.id);
        const userMsg = { id: store.uid('msg'), role: 'user', content: payload.text, attachments: payload.attachments || [], createdAt: store.now() };
        cur.messages.push(userMsg);
        cur.updatedAt = store.now();
        store.saveConversation(cur);
        calls.deliver.push({ conversationId: conv.id, payload });
        const runId = `run_${++runSeq}`;
        running.add(conv.id);
        const c2 = store.getConversation(conv.id);
        c2.messages.push({ id: store.uid('msg'), role: 'assistant', content: `Válasz: ${payload.text}`, createdAt: store.now(), sender: { type: 'agent', id: conv.ownerId, name: 'Bit' } });
        c2.updatedAt = store.now();
        store.saveConversation(c2);
        return { ok: true, runId, message: userMsg };
      },
      shareSend: async (payload) => {
        calls.share.push({ ...payload, files: (payload.files || []).map((f) => ({ ...f, existedAtShare: f.path ? fs.existsSync(f.path) : null })) });
        return { ok: true, results: payload.targets.map((t) => ({ targetType: t.type, targetId: t.id, targetName: t.id === 'bit' ? 'Bit' : 'Byte', ok: true, conversationId: 'conv_share', runId: 'run_share', messageId: 'msg_share', created: true })) };
      },
      targets: () => [
        { type: 'agent', id: 'bit', kind: 'bit', name: 'Bit', emoji: '🐦', label: 'TreeBit', conversations: [] },
        { type: 'agent', id: 'byte', kind: 'byte', name: 'Byte', emoji: '🤖', label: 'TreeByte', conversations: [] }
      ],
      importFile: (agentId, name, buf) => {
        calls.importFile.push({ agentId, name, size: buf.length });
        const dir = path.join(wsRoot, 'uploads');
        fs.mkdirSync(dir, { recursive: true });
        const abs = path.join(dir, name);
        fs.writeFileSync(abs, buf);
        return { name, path: `uploads/${name}`, size: buf.length, kind: 'text' };
      },
      listFiles: (agentId) => [{ path: 'notes/a.txt', name: 'a.txt', kind: 'text', size: 29 }, { path: 'notes/nagy.bin', name: 'nagy.bin', kind: 'other', size: 5 * 1024 * 1024 }],
      readAgentFile: (agentId, rel) => {
        const abs = path.resolve(wsRoot, String(rel || ''));
        if (!abs.startsWith(wsRoot)) throw new Error('Érvénytelen útvonal.');
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
        return { abs, name: path.basename(abs) };
      },
      isConversationRunning: (id) => running.has(id),
      stopConversation: (id) => { calls.stop.push(id); running.delete(id); return true; },
      openExternal: (url) => calls.openExternal.push(url),
      openPath: (p) => calls.openPath.push(p),
      notify: (payload) => calls.notify.push(payload),
      workspaces: () => [wsRoot],
      // 0.3.5: a telefonról vezérelt laptop utánzata (a valódi pcinput/screencap helyett).
      mac: 'aa:bb:cc:dd:ee:ff',
      downloadsDir: path.join(tmp, 'Downloads'),
      captureScreen: async ({ quality, maxWidth } = {}) => ({ jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), w: Math.min(1280, maxWidth || 1280), h: 720, screenW: 1920, screenH: 1080, quality }),
      pc: {
        click: async (x, y, o) => { calls.pc.push({ op: 'click', x, y, button: o && o.button }); return { ok: true }; },
        move: async (x, y) => { calls.pc.push({ op: 'move', x, y }); return { ok: true }; },
        scroll: async (x, y, dy, dx) => { calls.pc.push({ op: 'scroll', x, y, dy, dx }); return { ok: true }; },
        type: async (text) => { calls.pc.push({ op: 'type', text }); return { ok: true }; },
        key: async (key) => { calls.pc.push({ op: 'key', key }); return { ok: true }; },
        listApps: async () => ({ apps: [{ name: 'Számológép', pkg: 'com.example.calc' }] }),
        openApp: async (name) => { calls.pc.push({ op: 'app', name }); return { opened: name }; }
      },
      relayOptions: { firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl }
    });

    /* ---------- 1. Alapállapot: kikapcsolva nincs szerver ---------- */
    let st = remote.status();
    assert.strictEqual(st.enabled, false, 'alapból ki van kapcsolva');
    assert.strictEqual(st.running, false, 'alapból nem fut szerver');
    assert.strictEqual(store.getSettings().remote.port, 47800, 'alapértelmezett port 47800');
    assert.strictEqual(store.getSettings().remote.relay, true, 'az átjáró alapból be van kapcsolva');
    store.updateSettings({ remote: { port: 'abc', relay: 'igen' } });
    assert.strictEqual(store.getSettings().remote.port, 47800, 'hibás port visszaáll az alapértékre');
    assert.strictEqual(store.getSettings().remote.relay, true, 'a relay csak false értékkel kapcsolható ki');
    console.log('OK alapállapot és beállítások');

    /* ---------- 2. Beállítások érvényesítése (updateSettings allowed) ---------- */
    store.updateSettings({ remote: { enabled: true, port } });
    assert.strictEqual(store.getSettings().remote.enabled, true, 'az enabled mentődik');
    await remote.applySettings();
    st = remote.status();
    assert.strictEqual(st.running, true, 'a szerver elindult');
    assert.strictEqual(st.port, port, 'a beállított porton figyel');
    assert.ok(Array.isArray(st.urls) && st.urls.length >= 1, 'van legalább egy LAN cím');
    assert.ok(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(st.urls[0]), 'a cím http://IP:port alakú: ' + st.urls[0]);
    assert.ok(events.some((e) => e.ch === 'remote:changed'), 'a remote:changed esemény kimegy');
    const base = `http://127.0.0.1:${port}`;
    let r = await httpApi(base, null, 'GET', '/ping');
    assert.strictEqual(r.status, 200, '/ping 200');
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.app, 'TreeAI');
    assert.strictEqual(r.json.version, '0.3.2-test');
    console.log('OK bekapcsolás, helyi szerver, /ping');

    /* ---------- 3. Hitelesítés nélkül nincs hozzáférés ---------- */
    r = await httpApi(base, null, 'GET', '/me');
    assert.strictEqual(r.status, 401, '/me token nélkül 401');
    assert.strictEqual(r.json.code, 'unauthorized');
    r = await httpApi(base, 'hamis-token', 'GET', '/targets');
    assert.strictEqual(r.status, 401, 'hamis token 401');
    r = await httpApi(base, null, 'POST', '/chat', { json: { ownerId: 'bit', text: 'szia' } });
    assert.strictEqual(r.status, 401, '/chat token nélkül 401');
    console.log('OK hitelesítés nélkül minden zárt');

    /* ---------- 4. Párosítás: rossz kód, zárolás, helyes kód ---------- */
    st = remote.status();
    const code = st.pairing.code;
    assert.ok(/^\d{6}$/.test(code), '6 jegyű kód: ' + code);
    assert.ok(st.pairing.qr.startsWith('treeai://pair?'), 'QR tartalom treeai://pair?...');
    assert.ok(st.pairing.qr.includes(`c=${code}`), 'a QR tartalmazza a kódot');
    assert.ok(st.pairing.qr.includes(encodeURIComponent(st.pairing.urls[0])), 'a QR tartalmazza a címet');
    assert.ok(st.pairing.qr.includes('s='), 'a QR tartalmazza a titkot');
    assert.strictEqual(st.pairing.qr.includes(st.pairing.code) && st.pairing.qr.includes('s='), true);
    r = await httpApi(base, null, 'POST', '/pair', { json: { code: '000000' === code ? '111111' : '000000', name: 'Teszt telefon', platform: 'android' } });
    assert.strictEqual(r.status, 403, 'rossz kód 403');
    assert.strictEqual(r.json.code, 'bad-code');
    assert.strictEqual(r.json.attemptsLeft, 4, '4 próbálkozás maradt');
    // A QR titkának ellenőrzése: rossz titokkal nem párosít.
    r = await httpApi(base, null, 'POST', '/pair', { json: { code, name: 'Teszt telefon', platform: 'android', secret: 'nem-jo-titok' } });
    assert.strictEqual(r.status, 403, 'rossz QR titok 403');
    assert.strictEqual(r.json.code, 'bad-secret');
    // Lejárt kód.
    remote._state.pairing.expiresAt = Date.now() - 10;
    r = await httpApi(base, null, 'POST', '/pair', { json: { code, name: 'Teszt telefon', platform: 'android' } });
    assert.strictEqual(r.status, 410, 'lejárt kód 410');
    assert.strictEqual(r.json.code, 'expired');
    // Új kód, helyes párosítás.
    st = remote.newCode();
    const code2 = st.pairing.code;
    const secret2 = new URL(st.pairing.qr.replace('treeai://pair?', 'http://x/?')).searchParams.get('s');
    assert.ok(secret2 && secret2.length >= 40, 'a titok legalább 40 karakter');
    r = await httpApi(base, null, 'POST', '/pair', { json: { code: code2, name: 'Teszt telefon', platform: 'android', secret: secret2 } });
    assert.strictEqual(r.status, 200, 'helyes kód + titok 200: ' + JSON.stringify(r.json));
    assert.ok(r.json.token && r.json.token.length >= 40, '32 bájtos token');
    assert.strictEqual(r.json.secret, secret2, 'a titok egyezik');
    assert.ok(r.json.deviceId.startsWith('dev_'), 'deviceId');
    assert.ok(Array.isArray(r.json.targets) && r.json.targets.some((t) => t.id === 'bit') && r.json.targets.some((t) => t.id === 'byte'), 'párosításkor a Bit és a Byte címzett is jön');
    assert.ok(r.json.relay && typeof r.json.relay.state === 'string' && typeof r.json.relay.message === 'string', 'párosításkor az átjáró állapota is jön');
    const token = r.json.token;
    // A kód egyszer használatos: sikeres párosítás után már nem lehet vele újabb eszközt párosítani
    // (a laptop azonnal új kódot készít, a régi kód pedig érvénytelen).
    r = await httpApi(base, null, 'POST', '/pair', { json: { code: code2, name: 'Masodik telefon', platform: 'android' } });
    assert.ok(r.status === 403 || r.status === 410, 'a régi kód már nem használható: ' + r.status);
    assert.strictEqual(remote.devices().length, 1, 'nem jött létre második eszköz a régi kóddal');
    assert.notStrictEqual(remote.status().pairing.code, code2, 'új kód készült a következő eszközhöz');
    // A titok csak hash-elve van a lemezen.
    const devFile = fs.readFileSync(path.join(paths.dataDir, 'remote-devices.json'), 'utf8');
    assert.ok(!devFile.includes(token), 'a token nyíltan nem szerepel a fájlban');
    assert.ok(devFile.includes('tokenHash'), 'a token hash-e van mentve');
    // Zárolás 5 hibás próbálkozás után.
    remote.newCode();
    const code3 = remote.status().pairing.code;
    const bad = code3 === '123456' ? '654321' : '123456';
    let last = null;
    for (let i = 0; i < 5; i++) last = await httpApi(base, null, 'POST', '/pair', { json: { code: bad, name: 'Támadó', platform: 'x' } });
    assert.strictEqual(last.status, 429, '5 hibás próbálkozás után 429');
    assert.notStrictEqual(remote.status().pairing.code, code3, 'új kód készült');
    console.log('OK párosítás: rossz kód, lejárat, QR titok, zárolás, egyszer használatos kód');

    /* ---------- 5. /me és /targets ---------- */
    r = await httpApi(base, token, 'GET', '/me');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.device.name, 'Teszt telefon');
    assert.strictEqual(r.json.device.platform, 'android');
    assert.strictEqual(r.json.host.version, '0.3.2-test');
    assert.ok(r.json.features.chat && r.json.features.share && r.json.features.notes && r.json.features.relay, 'a funkciók listája');
    r = await httpApi(base, token, 'GET', '/targets');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.targets.length, 2);
    assert.strictEqual(r.json.targets[0].label, 'TreeBit');
    console.log('OK /me, /targets (Bit és Byte címzettek)');

    /* ---------- 6. Beszélgetések: létrehozás, lista, chat, válasz, lapozás ---------- */
    r = await httpApi(base, token, 'POST', '/conversations', { json: { ownerType: 'agent', ownerId: 'bit', title: 'Telefonról' } });
    assert.strictEqual(r.status, 200, 'beszélgetés létrehozva');
    const convId = r.json.conversation.id;
    r = await httpApi(base, token, 'GET', '/conversations?ownerType=agent&ownerId=bit');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.conversations.some((c) => c.id === convId), 'a lista tartalmazza');
    r = await httpApi(base, token, 'POST', '/chat', { json: { ownerId: 'bit', text: 'Mennyi az idő?' } });
    assert.strictEqual(r.status, 200, 'chat 200: ' + JSON.stringify(r.json));
    assert.ok(r.json.conversationId, 'conversationId');
    assert.strictEqual(r.json.runId, 'run_1');
    assert.strictEqual(r.json.total, 2, 'user + assistant üzenet');
    assert.strictEqual(calls.deliver.length, 1);
    assert.strictEqual(calls.deliver[0].payload.text, 'Mennyi az idő?');
    assert.strictEqual(calls.deliver[0].conversationId, r.json.conversationId);
    const chatConv = r.json.conversationId;
    r = await httpApi(base, token, 'GET', `/conversations/${chatConv}`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.total, 2);
    assert.strictEqual(r.json.messages[0].role, 'user');
    assert.strictEqual(r.json.messages[1].role, 'assistant');
    assert.ok(r.json.messages[1].content.includes('Válasz: Mennyi az idő?'));
    assert.strictEqual(r.json.messages[1].sender.name, 'Bit');
    r = await httpApi(base, token, 'GET', `/conversations/${chatConv}?after=1`);
    assert.strictEqual(r.json.messages.length, 1, 'after=1 csak az utolsó üzenetet adja');
    assert.strictEqual(r.json.messages[0].role, 'assistant');
    assert.strictEqual(r.json.next, 2);
    r = await httpApi(base, token, 'GET', `/conversations/${convId}?after=0`);
    assert.strictEqual(r.json.total, 0, 'az üres beszélgetés 0 üzenet');
    // Meglévő beszélgetésbe írás.
    r = await httpApi(base, token, 'POST', '/chat', { json: { conversationId: chatConv, text: 'Második kérdés' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.conversationId, chatConv, 'ugyanabba a beszélgetésbe ment');
    assert.strictEqual(r.json.total, 4);
    // Hibás címzettek.
    r = await httpApi(base, token, 'POST', '/chat', { json: { ownerId: 'nincs-ilyen', text: 'x' } });
    assert.strictEqual(r.status, 404, 'ismeretlen ügynök 404');
    r = await httpApi(base, token, 'POST', '/chat', { json: { conversationId: 'nincs', text: 'x' } });
    assert.strictEqual(r.status, 404, 'ismeretlen beszélgetés 404');
    r = await httpApi(base, token, 'POST', '/chat', { json: { ownerId: 'bit', text: '' } });
    assert.strictEqual(r.status, 400, 'üres üzenet 400');
    r = await httpApi(base, token, 'POST', '/chat', { raw: Buffer.from('nem json'), headers: { 'Content-Type': 'application/json' } });
    assert.strictEqual(r.status, 400, 'hibás JSON 400');
    console.log('OK beszélgetések: létrehozás, lista, chat, válasz, lapozás, hibák');

    /* ---------- 7. Chat melléklettel és megszakítás ---------- */
    r = await httpApi(base, token, 'POST', '/chat', { json: { conversationId: chatConv, text: 'Nézd meg ezt', attachments: [{ name: 'jegy.txt', contentBase64: Buffer.from('telefonról küldött szöveg').toString('base64') }] } });
    assert.strictEqual(r.status, 200, 'mellékletes chat 200');
    assert.strictEqual(calls.importFile.length, 1);
    assert.strictEqual(calls.importFile[0].agentId, 'bit');
    assert.strictEqual(calls.importFile[0].name, 'jegy.txt');
    const lastDeliver = calls.deliver[calls.deliver.length - 1];
    assert.strictEqual(lastDeliver.payload.attachments.length, 1, 'a melléklet átmegy a deliver-nek');
    assert.strictEqual(lastDeliver.payload.attachments[0].path, 'uploads/jegy.txt');
    assert.strictEqual(lastDeliver.payload.attachments[0].kind, 'text');
    // Megszakítás.
    r = await httpApi(base, token, 'GET', `/conversations/${chatConv}`);
    assert.strictEqual(r.json.running, true, 'futó válasz jelzése');
    r = await httpApi(base, token, 'POST', '/stop', { json: { conversationId: chatConv } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.stopped, true);
    assert.deepStrictEqual(calls.stop, [chatConv]);
    r = await httpApi(base, token, 'GET', `/conversations/${chatConv}`);
    assert.strictEqual(r.json.running, false, 'leállítás után nem fut');
    // Foglalt beszélgetés: a deliver hibát ad vissza → 409.
    const origDeliver = remote._state.ctx.deliver;
    remote._state.ctx.deliver = async () => ({ ok: false, error: 'Ebben a beszélgetésben már fut egy válasz.' });
    r = await httpApi(base, token, 'POST', '/chat', { json: { conversationId: chatConv, text: 'foglalt' } });
    assert.strictEqual(r.status, 409, 'futó válasz mellett 409');
    assert.strictEqual(r.json.code, 'busy');
    remote._state.ctx.deliver = origDeliver;
    console.log('OK chat melléklettel, /stop, foglalt beszélgetés');

    /* ---------- 8. Megosztás Bit/Byte címzettekkel ---------- */
    r = await httpApi(base, token, 'POST', '/share', { json: { targets: [{ type: 'agent', id: 'bit' }, { type: 'agent', id: 'byte' }], text: 'Ezt nézd meg', url: 'https://example.com', files: [{ name: 'kep.txt', contentBase64: Buffer.from('kép helyett szöveg').toString('base64') }, { name: 'jegyzet', text: '# Cím\n\nTartalom' }] } });
    assert.strictEqual(r.status, 200, 'share 200: ' + JSON.stringify(r.json));
    assert.strictEqual(r.json.results.length, 2);
    assert.ok(r.json.results.every((x) => x.ok));
    const sh = calls.share[calls.share.length - 1];
    assert.strictEqual(sh.targets.length, 2);
    assert.strictEqual(sh.targets[0].id, 'bit');
    assert.strictEqual(sh.targets[1].id, 'byte');
    assert.strictEqual(sh.text, 'Ezt nézd meg');
    assert.strictEqual(sh.url, 'https://example.com');
    assert.strictEqual(sh.files.length, 2);
    assert.ok(sh.files[0].path, 'a base64 fájl ideiglenes útra kerül');
    assert.strictEqual(sh.files[0].existedAtShare, true, 'a megosztás pillanatában létezik az ideiglenes fájl');
    assert.strictEqual(sh.files[1].content, '# Cím\n\nTartalom', 'a szöveges fájl tartalomként megy');
    assert.strictEqual(sh.files[1].name, 'jegyzet.md', 'a szöveges fájl .md kiterjesztést kap');
    assert.strictEqual(fs.existsSync(sh.files[0].path), false, 'az ideiglenes fájl törlődik');
    assert.strictEqual(sh.source, 'remote');
    r = await httpApi(base, token, 'POST', '/share', { json: { targets: [], text: 'x' } });
    assert.strictEqual(r.status, 400, 'címzett nélkül 400');
    console.log('OK megosztás Bit/Byte címzettekkel, fájlokkal és linkkel');

    /* ---------- 9. Feltöltés, letöltés, outbox, törlés ---------- */
    const payload = Buffer.from('Ez egy telefonról feltöltött fájl.\n'.repeat(20), 'utf8');
    r = await httpApi(base, token, 'POST', '/upload?name=' + encodeURIComponent('feljegyzés.txt'), { raw: payload });
    assert.strictEqual(r.status, 200, 'upload 200');
    assert.strictEqual(r.json.file.direction, 'inbox');
    assert.strictEqual(r.json.file.size, payload.length);
    assert.strictEqual(r.json.file.name, 'feljegyzés.txt');
    const inboxId = r.json.file.id;
    assert.ok(fs.existsSync(path.join(paths.dataDir, 'remote-files', 'inbox', 'feljegyzés.txt')), 'a fájl az inbox mappába kerül');
    r = await httpApi(base, token, 'POST', '/upload?name=' + encodeURIComponent('feljegyzés.txt'), { raw: Buffer.from('második') });
    assert.strictEqual(r.json.file.name, 'feljegyzés (2).txt', 'azonos névnél sorszámoz');
    r = await httpApi(base, token, 'POST', '/upload?name=ures.txt', { raw: Buffer.alloc(0) });
    assert.strictEqual(r.status, 400, 'üres feltöltés 400');
    r = await httpApi(base, token, 'GET', '/files?direction=inbox');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.files.some((f) => f.id === inboxId && f.name === 'feljegyzés.txt'));
    r = await httpApi(base, token, 'GET', `/files/${inboxId}`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.buf.equals(payload), 'a letöltött tartalom egyezik');
    assert.ok(String(r.headers.get('content-disposition')).includes('attachment'), 'letöltésként jön');
    // Outbox a laptopról.
    const srcFile = path.join(tmp, 'laptoprol.txt');
    fs.writeFileSync(srcFile, 'A laptopról a telefonra.', 'utf8');
    const added = remote.addOutboxFiles([srcFile]);
    assert.strictEqual(added.length, 1);
    assert.strictEqual(added[0].direction, 'outbox');
    r = await httpApi(base, token, 'GET', '/files?direction=outbox');
    assert.ok(r.json.files.some((f) => f.id === added[0].id));
    r = await httpApi(base, token, 'GET', `/files/${added[0].id}`);
    assert.strictEqual(r.buf.toString('utf8'), 'A laptopról a telefonra.');
    r = await httpApi(base, token, 'DELETE', `/files/${inboxId}`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(fs.existsSync(path.join(paths.dataDir, 'remote-files', 'inbox', 'feljegyzés.txt')), false, 'törlés után nincs a lemezen');
    r = await httpApi(base, token, 'GET', `/files/${inboxId}`);
    assert.strictEqual(r.status, 404, 'törölt fájl 404');
    r = await httpApi(base, token, 'GET', '/files/nincsilyen');
    assert.strictEqual(r.status, 404);
    console.log('OK fájlok: feltöltés (inbox), outbox, letöltés, törlés');

    /* ---------- 10. Ügynök mappája: lista és letöltés, útvonal-szűrés ---------- */
    r = await httpApi(base, token, 'GET', '/agents/bit/files');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.files.some((f) => f.path === 'notes/a.txt'));
    r = await httpApi(base, token, 'GET', '/agents/bit/file?path=' + encodeURIComponent('notes/a.txt'));
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.buf.toString('utf8'), 'Helló az ügynök mappájából!');
    r = await httpApi(base, token, 'GET', '/agents/bit/file?path=' + encodeURIComponent('../../etc/passwd'));
    assert.strictEqual(r.status, 404, 'kilépő útvonal nem olvasható');
    r = await httpApi(base, token, 'GET', '/agents/bit/files?x=1&path=' + encodeURIComponent('../x'));
    assert.strictEqual(r.status, 200, 'a lista nem sértül');
    r = await httpApi(base, token, 'GET', '/agents/nincsilyen/files');
    assert.strictEqual(r.status, 404);
    console.log('OK ügynökfájlok letöltése és útvonal-szűrés');

    /* ---------- 11. Jegyzetek ---------- */
    r = await httpApi(base, token, 'GET', '/notes');
    assert.strictEqual(r.status, 200);
    const notesBefore = r.json.notes.length;
    r = await httpApi(base, token, 'POST', '/notes', { json: { title: 'Telefonos jegyzet', body: 'Ez a telefonról jött.' } });
    assert.strictEqual(r.status, 200, 'jegyzet létrehozva');
    const noteId = r.json.note.id;
    assert.ok(noteId);
    assert.ok(events.some((e) => e.ch === 'notes:changed' && e.p && e.p.action === 'remote-created' && e.p.noteId === noteId), 'notes:changed kimegy');
    r = await httpApi(base, token, 'GET', '/notes');
    assert.strictEqual(r.json.notes.length, notesBefore + 1);
    r = await httpApi(base, token, 'POST', '/notes', { json: { id: noteId, body: 'Módosítva a telefonról.' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.note.body, 'Módosítva a telefonról.');
    assert.ok(events.some((e) => e.ch === 'notes:changed' && e.p && e.p.action === 'remote-updated' && e.p.silent === true), 'a távoli módosítás csendes jelzést ad');
    r = await httpApi(base, token, 'POST', '/notes', { json: { id: 'nincsilyen', body: 'x' } });
    assert.strictEqual(r.status, 404);
    r = await httpApi(base, token, 'DELETE', `/notes/${noteId}`);
    assert.strictEqual(r.status, 200);
    r = await httpApi(base, token, 'GET', '/notes');
    assert.ok(!r.json.notes.some((n) => n.id === noteId), 'a jegyzet törölve');
    r = await httpApi(base, token, 'DELETE', `/notes/${noteId}`);
    assert.strictEqual(r.status, 404);
    console.log('OK jegyzetek: lista, létrehozás, módosítás, törlés, csendes jelzés');

    /* ---------- 12. Műveletek a laptopon ---------- */
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'notify', title: 'Telefon', body: 'Kész a feladat.' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(calls.notify.length, 1);
    assert.strictEqual(calls.notify[0].title, 'Telefon');
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'open_url', url: 'https://example.com/a' } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(calls.openExternal, ['https://example.com/a']);
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'open_url', url: 'file:///etc/passwd' } });
    assert.strictEqual(r.status, 400, 'csak http(s) link nyitható');
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'open_path', path: '/etc/passwd' } });
    assert.strictEqual(r.status, 403, 'idegen útvonal nem nyitható meg');
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'open_path', path: path.join(wsRoot, 'notes', 'a.txt') } });
    assert.strictEqual(r.status, 200, 'az ügynök mappájában lévő fájl megnyitható');
    assert.strictEqual(calls.openPath.length, 1);
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'open_path', path: path.join(wsRoot, 'nincs.txt') } });
    assert.strictEqual(r.status, 404);
    r = await httpApi(base, token, 'POST', '/action', { json: { type: 'ismeretlen' } });
    assert.strictEqual(r.status, 400);
    console.log('OK műveletek: értesítés, link megnyitása, útvonal megnyitása (szűrve)');

    /* ---------- 13. Visszavonás ---------- */
    const devId = remote.status().devices[0].id;
    assert.strictEqual(remote.revoke(devId), true, 'a visszavonás sikerült');
    st = remote.status();
    assert.strictEqual(st.devices.length, 0, 'az eszköz lekerült');
    r = await httpApi(base, token, 'GET', '/me');
    assert.strictEqual(r.status, 401, 'a visszavont token nem érvényes');
    // Újrapárosítás a további (átjárós) tesztekhez.
    st = remote.newCode();
    r = await httpApi(base, null, 'POST', '/pair', { json: { code: st.pairing.code, name: 'Teszt telefon', platform: 'android' } });
    assert.strictEqual(r.status, 200);
    const token2 = r.json.token;
    const devSecret = r.json.secret;
    const devId2 = r.json.deviceId;
    console.log('OK eszköz visszavonása, újrapárosítás');

    /* ---------- 14. Átjáró: állapot ellenőrzés ---------- */
    let rp = await remote.checkRelay(true);
    assert.strictEqual(rp.available, true, 'a helyi utánzaton az átjáró elérhető: ' + JSON.stringify(rp));
    assert.strictEqual(rp.state, 'ok');
    assert.ok(rp.message.includes('működik'));
    mock.setMode('disabled');
    rp = await remote.checkRelay(true);
    assert.strictEqual(rp.available, false);
    assert.strictEqual(rp.reason, 'disabled', 'kikapcsolt Firestore felismerése');
    assert.ok(rp.message.includes('nincs bekapcsolva'));
    mock.setMode('rules');
    rp = await remote.checkRelay(true);
    assert.strictEqual(rp.reason, 'rules', 'szabályhiba felismerése');
    mock.setMode('missing');
    rp = await remote.checkRelay(true);
    assert.strictEqual(rp.reason, 'missing', 'hiányzó adatbázis felismerése');
    mock.setMode('ok');
    rp = await remote.checkRelay(true);
    assert.strictEqual(rp.available, true, 'ismét elérhető');
    console.log('OK átjáró állapot: ok, kikapcsolt Firestore, szabályhiba, hiányzó adatbázis');

    /* ---------- 15. Átjáró végponttól végpontig (telefon → laptop → telefon) ---------- */
    // A háttér-hurok (500 ms) és a teszt saját relayTick hívása ne fusson egyszerre: a teszt a saját ütemében pólingol.
    remote.stopRelayLoop();
    const phone = relay.createClient({ firestoreBase: mockUrl, identityBase: mockUrl, tokenBase: mockUrl, authFile: path.join(tmp, 'phone-auth.json') });
    const room = relay.roomOf(devSecret);
    const phoneSeq = { value: Date.now() * 1000 };
    const pollNow = async () => {
      // Ha épp egy másik kör fut (S.relay.ticking), a relayTick azonnal visszatér – addig próbáljuk újra, amíg le nem fut.
      for (let i = 0; i < 40; i++) {
        for (const rs of remote._state.relayState.values()) rs.nextAt = 0;
        await remote.relayTick();
        if (!remote._state.relay.ticking) return;
        await new Promise((res) => setTimeout(res, 25));
      }
    };
    const viaRelay = async (method, p, { token: tk, json } = {}) => {
      const headers = {};
      if (tk) headers.authorization = `Bearer ${tk}`;
      if (json !== undefined) headers['content-type'] = 'application/json';
      await relay.writeEnvelope(phone, room, devSecret, 'p', phoneSeq, { m: method, p: `/api/v1${p}`, q: {}, h: headers, b: json !== undefined ? Buffer.from(JSON.stringify(json), 'utf8').toString('base64') : '' });
      await pollNow();
      // A válasz boríték egy kicsit később is megérkezhet (a kérés feldolgozása aszinkron): rövid ideig várunk rá.
      let col = { envelopes: [] };
      for (let i = 0; i < 40; i++) {
        const replies = await phone.list(room, 'l', { orderBy: 'seq', pageSize: 20 });
        col = relay.collectEnvelopes(replies, devSecret);
        if (col.envelopes.length >= 1) break;
        await new Promise((res) => setTimeout(res, 50));
        await pollNow();
      }
      assert.ok(col.envelopes.length >= 1, 'megjött a válasz boríték');
      const env = col.envelopes[0];
      assert.ok(!env.error, 'a válasz visszafejthető: ' + env.error);
      const out = env.obj;
      for (const id of env.docs) await phone.remove(room, 'l', id);
      const body = Buffer.from(String(out.b || ''), 'base64');
      let parsed = null;
      try { parsed = JSON.parse(body.toString('utf8')); } catch (_) { parsed = null; }
      return { s: out.s, json: parsed, buf: body, headers: out.h };
    };
    // a) /me az átjárón át
    let rr = await viaRelay('GET', '/me', { token: token2 });
    assert.strictEqual(rr.s, 200, 'átjárón át /me 200: ' + JSON.stringify(rr.json));
    assert.strictEqual(rr.json.device.name, 'Teszt telefon');
    // A kérés dokumentumai törlődtek a Firestore-ból.
    let leftover = mock.docs().filter((d) => d.key.includes(`/${room}/p/`));
    assert.strictEqual(leftover.length, 0, 'a feldolgozott kérés törlődik az átjáróból');
    // b) chat az átjárón át
    const before = calls.deliver.length;
    rr = await viaRelay('POST', '/chat', { token: token2, json: { ownerId: 'byte', text: 'Átjárón át kérdezek' } });
    assert.strictEqual(rr.s, 200, 'átjárón át chat 200: ' + JSON.stringify(rr.json));
    assert.strictEqual(calls.deliver.length, before + 1, 'a laptop kiszolgálta a kérést');
    assert.strictEqual(calls.deliver[calls.deliver.length - 1].payload.text, 'Átjárón át kérdezek');
    assert.strictEqual(store.getAgent('byte').kind, 'byte');
    // c) Az átjárón a párosítási titok hitelesít: csak a párosított telefon tudja titkosítani a kérést,
    //    ezért itt nem kell külön token (a helyi hálózaton viszont kell, lásd a 3. pontot).
    rr = await viaRelay('GET', '/me', {});
    assert.strictEqual(rr.s, 200, 'átjárón át a párosítási titok a hitelesítés');
    assert.strictEqual(rr.json.device.id, devId2, 'a saját eszközét látja');
    // d) nagy válasz (5 MB fájl) → 413, érthető üzenet
    rr = await viaRelay('GET', `/agents/bit/file?path=${encodeURIComponent('notes/nagy.bin')}`, { token: token2 });
    assert.strictEqual(rr.s, 413, '5 MB-os válasz nem megy át, 413: ' + rr.s);
    assert.ok(rr.json.error.includes('4 MB'), 'az üzenet említi a 4 MB-os korlátot');
    // e) az átjáró kérései és a statisztika nő
    assert.ok(remote.status().stats.relayRequests >= 4, 'az átjárón kiszolgált kérések száma nő');
    assert.ok(remote.status().relay.polls >= 1, 'az átjáró pólingok száma nő');
    // f) hibás titokkal írt boríték nem oldható fel, de nem akasztja meg a hurkot
    const evilSeq = { value: Date.now() * 1000 };
    await relay.writeEnvelope(phone, room, Buffer.alloc(32, 9).toString('base64url'), 'p', evilSeq, { m: 'GET', p: '/api/v1/me', b: '' });
    await pollNow();
    leftover = mock.docs().filter((d) => d.key.includes(`/${room}/p/`));
    assert.strictEqual(leftover.length, 0, 'az idegen titokkal írt boríték törlődik');
    rr = await viaRelay('GET', '/ping', {});
    assert.strictEqual(rr.s, 200, 'az átjáró hurok tovább működik');
    console.log('OK átjáró végponttól végpontig: /me, chat, 401, 413, hibás boríték, takarítás');

    /* ---------- 15.5 Telefon vezérlése a laptopról az átjárón át (utánzott telefon) ---------- */
    const phoneCtl = remote.phoneCtl;
    const phoneRead = async (dir) => {
      const docs = await phone.list(room, dir, { orderBy: 'seq', pageSize: 20 });
      const col = relay.collectEnvelopes(docs, devSecret);
      for (const env of col.envelopes) for (const id of env.docs) await phone.remove(room, dir, id);
      return col.envelopes.filter((e) => !e.error).map((e) => e.obj);
    };
    const phoneWrite = async (obj) => relay.writeEnvelope(phone, room, devSecret, 'f', phoneSeq, obj);
    const waitK = async (pred) => {
      for (let i = 0; i < 40; i++) {
        const found = (await phoneRead('k')).find(pred);
        if (found) return found;
        await new Promise((res) => setTimeout(res, 25));
      }
      return null;
    };
    await assert.rejects(() => phoneCtl.request('nincs-ilyen-eszköz'), /nincs párosítva/, 'ismeretlen telefonra nem indul vezérlés');
    let preq = await phoneCtl.request(devId2);
    assert.strictEqual(preq.ok, true, 'a vezérlés kérése elindult');
    assert.strictEqual(preq.session.state, 'pending', 'a telefon jóváhagyására vár');
    const kReq = await waitK((m) => m.t === 'ctl_req' && m.rid === preq.session.rid);
    assert.ok(kReq, 'a kérés megérkezik a telefonra az átjárón át');
    assert.strictEqual(kReq.want, 'screen');
    assert.strictEqual(phoneCtl.active(devId2), null, 'jóváhagyás előtt nincs vezérlés');
    await assert.rejects(() => phoneCtl.sendCmd(devId2, 'nincs', { t: 'tap', x: 1, y: 1 }), /Nincs engedélyezett vezérlés/, 'jóváhagyás nélkül nem megy parancs');
    await phoneWrite({ t: 'ctl_grant', rid: kReq.rid, sid: 's-teszt-1' });
    await pollNow();
    let act = phoneCtl.active(devId2);
    assert.ok(act && act.sid === 's-teszt-1', 'a telefon jóváhagyása után aktív a vezérlés');
    assert.ok(events.some((e) => e.ch === 'remote:ctl' && e.p.type === 'state' && e.p.approved), 'a laptop értesül a jóváhagyásról');
    // koppintás parancs oda-vissza
    const pTap = phoneCtl.sendCmd(devId2, act.sid, { t: 'tap', x: 300, y: 500 });
    const kCmd = await waitK((m) => m.t === 'ctl_cmd' && m.sid === 's-teszt-1');
    assert.ok(kCmd && kCmd.cmd.t === 'tap' && kCmd.cmd.x === 300 && kCmd.cmd.y === 500, 'a koppintás parancs megérkezik a telefonra');
    await phoneWrite({ t: 'ctl_res', sid: act.sid, cid: kCmd.cid, ok: true, result: { done: true } });
    await pollNow();
    const tapRes = await pTap;
    assert.strictEqual(tapRes.ok, true, 'a telefon nyugtázza a parancsot');
    assert.deepStrictEqual(tapRes.result, { done: true });
    // képernyőkép-kocka a telefontól
    const jpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
    await phoneWrite({ t: 'ctl_frame', sid: act.sid, cid: 1, jpeg: jpegB64, w: 1080, h: 2400, sw: 1080, sh: 2400, ts: Date.now() });
    await pollNow();
    const fr = phoneCtl.frame(devId2);
    assert.strictEqual(fr.ok, true, 'megjön a telefon képernyőképe');
    assert.strictEqual(fr.jpeg, jpegB64);
    assert.strictEqual(fr.w, 1080); assert.strictEqual(fr.sh, 2400);
    assert.ok(events.some((e) => e.ch === 'remote:ctl' && e.p.type === 'frame'), 'a felület értesül az új kockáról');
    // leállítás a laptopról: ctl_end megy a telefonra
    const stopRes = await phoneCtl.stop(devId2);
    assert.strictEqual(stopRes.stopped, 1, 'egy munkamenet leállt');
    const kEnd = await waitK((m) => m.t === 'ctl_end' && m.sid === 's-teszt-1');
    assert.ok(kEnd, 'a leállítás üzenet megérkezik a telefonra');
    assert.strictEqual(phoneCtl.active(devId2), null, 'leállítás után nincs aktív vezérlés');
    // a telefon elutasítja a következő kérést
    preq = await phoneCtl.request(devId2);
    const kReq2 = await waitK((m) => m.t === 'ctl_req' && m.rid === preq.session.rid);
    assert.ok(kReq2, 'a második kérés is megérkezik');
    await phoneWrite({ t: 'ctl_deny', rid: kReq2.rid, reason: 'Nem engedem.' });
    await pollNow();
    assert.ok(events.some((e) => e.ch === 'remote:ctl' && e.p.type === 'state' && e.p.session && e.p.session.state === 'denied' && /Nem engedem/.test(e.p.session.error || '')), 'az elutasítás látszik a laptopon');
    assert.strictEqual(phoneCtl.active(devId2), null);
    console.log('OK telefon vezérlése a laptopról: kérés → jóváhagyás/elutasítás → parancs → kocka → leállítás');

    /* ---------- 15.6 A laptop vezérlése a telefonról (HTTP /ctl/*) ---------- */
    r = await httpApi(base, null, 'GET', '/ping');
    assert.strictEqual(r.json.ctl, true, '/ping ctl: true');
    assert.strictEqual(r.json.mac, 'aa:bb:cc:dd:ee:ff', '/ping mac');
    r = await httpApi(base, token2, 'GET', '/me?mac=11%3A22%3A33%3A44%3A55%3A66');
    assert.strictEqual(r.json.device.mac, '11:22:33:44:55:66', 'a telefon MAC-je mentődik (Wake-on-LAN)');
    assert.strictEqual(r.json.features.ctl, true, '/me features.ctl');
    assert.strictEqual(r.json.host.mac, 'aa:bb:cc:dd:ee:ff', '/me host.mac');
    r = await httpApi(base, null, 'POST', '/ctl/request', { json: { from: 'Teszt telefon' } });
    assert.strictEqual(r.status, 401, '/ctl/request token nélkül 401');
    r = await httpApi(base, token2, 'POST', '/ctl/request', { json: { from: 'Teszt telefon', want: 'screen' } });
    assert.strictEqual(r.status, 200, '/ctl/request 200: ' + JSON.stringify(r.json));
    const rid = r.json.rid;
    assert.ok(rid && r.json.state === 'pending', 'a kérés jóváhagyásra vár');
    assert.ok(events.some((e) => e.ch === 'remote:ctl-request' && e.p.rid === rid), 'a laptopon megjelenik a jóváhagyó kérés');
    assert.ok(calls.notify.some((n) => /vezérlési kérés/i.test(n.title || '')), 'értesítés a jóváhagyásról');
    r = await httpApi(base, token2, 'GET', `/ctl/status?rid=${rid}`);
    assert.strictEqual(r.json.state, 'pending');
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid: 'nincs-ilyen', cmd: { t: 'apps' } } });
    assert.strictEqual(r.status, 403, 'jóváhagyás nélkül nincs parancs');
    r = await httpApi(base, token2, 'GET', '/ctl/frame?sid=nincs-ilyen');
    assert.strictEqual(r.status, 403, 'jóváhagyás nélkül nincs képernyőkép');
    const allow = remote.respondCtl(rid, true);
    assert.strictEqual(allow.state, 'granted', 'a laptop jóváhagyta');
    const sid = allow.sid;
    r = await httpApi(base, token2, 'GET', `/ctl/status?rid=${rid}`);
    assert.strictEqual(r.json.state, 'granted'); assert.strictEqual(r.json.sid, sid);
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'apps' } } });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.ok, true);
    const appList = (r.json.result.apps && r.json.result.apps.apps) || r.json.result.apps || [];
    assert.strictEqual(appList[0].name, 'Számológép', 'az appok listája megjön: ' + JSON.stringify(r.json.result));
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'tap', x: 100, y: 200 } } });
    assert.strictEqual(r.status, 200);
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'type', text: 'Szia' } } });
    assert.strictEqual(r.status, 200);
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'key', key: 'enter' } } });
    assert.strictEqual(r.status, 200);
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'scroll', x: 50, y: 60, dy: -3 } } });
    assert.strictEqual(r.status, 200);
    assert.ok(calls.pc.some((c) => c.op === 'click' && c.x === 100 && c.y === 200), 'a koppintás a gépre megy');
    assert.ok(calls.pc.some((c) => c.op === 'type' && c.text === 'Szia'), 'a gépelés a gépre megy');
    assert.ok(calls.pc.some((c) => c.op === 'key' && c.key === 'enter'), 'a billentyű a gépre megy');
    assert.ok(calls.pc.some((c) => c.op === 'scroll' && c.dy === -3), 'a görgetés a gépre megy');
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'push', name: 'jegyzet.txt', data: Buffer.from('Helló laptop!', 'utf8').toString('base64') } } });
    assert.strictEqual(r.status, 200, 'fájl feltöltése a laptopra: ' + JSON.stringify(r.json));
    const pushed = r.json.result;
    assert.ok(String(pushed.path).startsWith(path.join(tmp, 'Downloads')), 'a feltöltött fájl a Letöltések/TreeAI mappába kerül: ' + pushed.path);
    assert.strictEqual(fs.readFileSync(pushed.path, 'utf8'), 'Helló laptop!');
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'pull', path: path.join(wsRoot, 'notes', 'a.txt') } } });
    assert.strictEqual(r.status, 200, 'fájl letöltése a laptopról: ' + JSON.stringify(r.json));
    assert.strictEqual(Buffer.from(r.json.result.data, 'base64').toString('utf8'), 'Helló az ügynök mappájából!');
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'pull', path: '/etc/hosts' } } });
    assert.strictEqual(r.status, 400, 'a TreeAI mappáin kívüli fájl nem olvasható');
    assert.ok(/nem engedélyezett/i.test(r.json.error || ''), 'érthető hibaüzenet: ' + (r.json && r.json.error));
    r = await fetch(`${base}/api/v1/ctl/frame?sid=${encodeURIComponent(sid)}&q=50&max=1024`, { headers: { Authorization: `Bearer ${token2}` } });
    assert.strictEqual(r.status, 200, 'képernyőkép 200');
    assert.strictEqual(r.headers.get('content-type'), 'image/jpeg');
    assert.strictEqual(r.headers.get('x-screen-w'), '1920'); assert.strictEqual(r.headers.get('x-screen-h'), '1080');
    const fbuf = Buffer.from(await r.arrayBuffer());
    assert.ok(fbuf[0] === 0xff && fbuf[1] === 0xd8, 'JPEG kocka jön');
    const stopBySid = remote.ctlStopBySid(sid);
    assert.strictEqual(stopBySid.ok, true, 'a laptop leállítja a vezérlést');
    r = await httpApi(base, token2, 'POST', '/ctl/cmd', { json: { sid, cmd: { t: 'apps' } } });
    assert.strictEqual(r.status, 403, 'leállítás után a telefon nem vezérelhet');
    r = await httpApi(base, token2, 'POST', '/ctl/request', { json: { from: 'Teszt telefon' } });
    const rid2 = r.json.rid;
    const allow2 = remote.respondCtl(rid2, true);
    r = await httpApi(base, token2, 'POST', '/ctl/stop', { json: { sid: allow2.sid } });
    assert.strictEqual(r.json.stopped, true, 'a telefon leállítja a saját vezérlését');
    r = await httpApi(base, token2, 'GET', `/ctl/frame?sid=${allow2.sid}`);
    assert.strictEqual(r.status, 403);
    r = await httpApi(base, token2, 'POST', '/ctl/request', { json: { from: 'Teszt telefon' } });
    const rid3 = r.json.rid;
    const deny = remote.respondCtl(rid3, false);
    assert.strictEqual(deny.state, 'denied', 'a laptop elutasítja');
    r = await httpApi(base, token2, 'GET', `/ctl/status?rid=${rid3}`);
    assert.strictEqual(r.json.state, 'denied'); assert.ok(/elutasítva/i.test(r.json.error || ''), 'az elutasítás oka látszik');
    console.log('OK laptop vezérlése a telefonról: kérés, jóváhagyás, egér/gépelés/appok, fájlok, képernyőkép, leállítás, elutasítás');

    /* ---------- 16. Átjáró kikapcsolva, majd a szerver leállítása ---------- */
    store.updateSettings({ remote: { relay: false } });
    await remote.applySettings();
    rp = remote.relayPublic();
    assert.strictEqual(rp.state, 'off', 'kikapcsolt átjáró');
    store.updateSettings({ remote: { enabled: false } });
    st = await remote.applySettings();
    assert.strictEqual(st.running, false, 'kikapcsolás után nem fut a szerver');
    await assert.rejects(fetch(`${base}/api/v1/ping`), 'a leállított szerver nem válaszol');
    // Újraindítás ugyanarra a portra (foglalt port esetén a következő szabad portot használja).
    const blocker = net.createServer();
    await new Promise((res) => blocker.listen(port, '0.0.0.0', res));
    store.updateSettings({ remote: { enabled: true, port } });
    st = await remote.applySettings();
    assert.strictEqual(st.running, true, 'foglalt port mellett is elindul');
    assert.notStrictEqual(st.port, port, 'a következő szabad portot választja: ' + st.port);
    await new Promise((res) => blocker.close(res));
    await remote.shutdown();
    console.log('OK kikapcsolás, újraindítás, foglalt port, leállítás');

    await mock.stop();
    console.log('OK távoli elérés önteszt – párosítás (kód/QR), LAN szerver, chat, megosztás Bit/Byte címzettekkel, fájlok, jegyzetek, műveletek, visszavonás, Firebase átjáró, kétirányú távvezérlés');
    process.exit(0);
  } catch (err) {
    try { await mock.stop(); } catch (_) { /* ignore */ }
    try { await remote.shutdown(); } catch (_) { /* ignore */ }
    console.error('Távoli elérés önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
