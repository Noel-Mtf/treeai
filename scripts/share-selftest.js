'use strict';
/* 0.3.1 – Megosztás és továbbítás önteszt.
 * A személyek (címzettek) között ott van a Bit és minden Byte ügynök is; a megosztott tartalom
 * (szöveg, kép, fájl, link) a kiválasztott ügynök beszélgetésébe kerül, és az ügynök válaszol rá. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-share-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const share = require('../src/main/share');
const winshare = require('../src/main/winshare');
const { createRunner } = require('../src/main/agent-runner');
(async () => {
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const events = [];
    const runner = createRunner({
      emit: (ch, p) => events.push({ ch, p }),
      rpc: async (m) => { throw new Error('nincs rpc a tesztben: ' + m); },
      requestApproval: async () => ({ approved: true }),
      requestSecret: async () => ({ ok: false }),
      getActiveBrowserTarget: async () => null,
      fillSecretInPage: async () => ({})
    });
    const emit = (ch, p) => events.push({ ch, p });
    /* Megvárja a futás(ok) végét. Ha runIds meg van adva, mindegyik futás chat:end eseményére vár
     * (több címzettnél több futás indul, és ezek tetszőleges sorrendben végződhetnek). */
    function waitEnd(from, timeout = 20000, runIds = null) {
      return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          const ends = events.slice(from).filter((x) => x.ch === 'chat:end' && (!runIds || runIds.includes(x.p.runId)));
          const done = runIds ? runIds.every((id) => ends.some((e) => e.p.runId === id)) : ends.length >= 1;
          if (done) { clearInterval(iv); resolve(ends[ends.length - 1].p); }
          else if (Date.now() - t0 > timeout) { clearInterval(iv); reject(new Error('nincs chat:end ' + Math.round(timeout / 1000) + ' mp után')); }
        }, 40);
      });
    }
    const bit = store.getAgent('bit');
    const byte = store.getAgent('byte');
    assert.ok(bit && byte, 'van beépített Bit és Byte');

    /* ---------- 1. Címzettek: a személyek között a Bit és minden Byte ott van ---------- */
    let t = share.targets();
    const bitT = t.find((x) => x.type === 'agent' && x.id === bit.id);
    const byteT = t.find((x) => x.type === 'agent' && x.id === byte.id);
    assert.ok(bitT, 'a Bit a címzettek között van');
    assert.ok(byteT, 'a Byte a címzettek között van');
    assert.strictEqual(bitT.kind, 'bit'); assert.strictEqual(bitT.label, 'TreeBit');
    assert.strictEqual(byteT.kind, 'byte'); assert.strictEqual(byteT.label, 'TreeByte');
    assert.strictEqual(t[0].id, bit.id, 'a Bit az első személy');
    assert.ok(bitT.name && byteT.name, 'van nevük');
    // Új Byte ügynök létrehozása után is ott van a címzettek között.
    const newByte = store.createAgent({ kind: 'byte', name: 'Napsugár', tagline: 'Kertészeti segéd' });
    t = share.targets();
    const nbT = t.find((x) => x.type === 'agent' && x.id === newByte.id);
    assert.ok(nbT, 'az újonnan létrehozott Byte is címzett');
    assert.strictEqual(nbT.name, 'Napsugár');
    assert.ok(t.indexOf(nbT) > t.indexOf(byteT), 'a Bit után jönnek a Byte ügynökök');

    /* ---------- 2. Megosztás meglévő beszélgetésbe (szöveg + link) → üzenet és válasz ---------- */
    const conv = store.createConversation({ ownerType: 'agent', ownerId: byte.id, title: 'Munkanapló' });
    let from = events.length;
    let res = await share.send({ targets: [{ type: 'agent', id: byte.id, conversationId: conv.id }], text: 'Nézd meg ezt az oldalt:', url: 'https://example.com/hirek', source: 'message' }, { emit, runner });
    assert.strictEqual(res.ok, true, 'a megosztás sikerült: ' + JSON.stringify(res));
    assert.strictEqual(res.results.length, 1);
    assert.strictEqual(res.results[0].conversationId, conv.id, 'a meglévő beszélgetésbe került');
    assert.strictEqual(res.results[0].created, false, 'nem jött létre új beszélgetés');
    assert.ok(res.results[0].runId, 'elindult a válasz');
    let end = await waitEnd(from);
    assert.strictEqual(end.status, 'done', 'a válasz lezárult: ' + JSON.stringify(end).slice(0, 200));
    let c = store.getConversation(conv.id);
    const um = c.messages.find((m) => m.id === res.results[0].messageId);
    assert.ok(um, 'a megosztott üzenet a beszélgetésben van');
    assert.strictEqual(um.role, 'user');
    assert.ok(um.content.includes('Nézd meg ezt az oldalt:') && um.content.includes('https://example.com/hirek'), 'a szöveg és a link is benne van: ' + um.content);
    assert.strictEqual(um.shared.source, 'message');
    assert.ok(um.shared.at, 'van időbélyeg');
    const reply = c.messages.filter((m) => m.role === 'assistant' && m.createdAt >= um.createdAt);
    assert.ok(reply.length >= 1 && String(reply[reply.length - 1].content || '').trim().length > 0, 'az ügynök válaszolt a megosztott tartalomra');
    assert.ok(events.some((e) => e.ch === 'message:added' && e.p.conversationId === conv.id && e.p.message.id === um.id), 'message:added esemény ment');
    assert.ok(events.some((e) => e.ch === 'conversations:changed' && e.p.conversationId === conv.id), 'conversations:changed esemény ment');
    assert.ok(c.messages.length >= 2, 'a felhasználói üzenet és a válasz is a beszélgetésben van');

    /* ---------- 3. Új beszélgetés a Bitnek (nincs megadott beszélgetés) ---------- */
    from = events.length;
    res = await share.send({ targets: [{ type: 'agent', id: bit.id }], text: 'Szia Bit!\nEzt a képet osztom meg veled.', source: 'note' }, { emit, runner });
    assert.strictEqual(res.ok, true, 'új beszélgetésbe megosztás: ' + JSON.stringify(res));
    assert.strictEqual(res.results[0].created, true, 'új beszélgetés jött létre');
    const newConv = store.getConversation(res.results[0].conversationId);
    assert.ok(newConv, 'az új beszélgetés létezik');
    assert.strictEqual(newConv.ownerId, bit.id, 'a Bit beszélgetése');
    assert.ok(/^Megosztva: Szia Bit!/.test(newConv.title), 'a cím az üzenetből származik: ' + newConv.title);
    await waitEnd(from);
    c = store.getConversation(newConv.id);
    assert.ok(c.messages.some((m) => m.role === 'assistant' && String(m.content || '').trim()), 'a Bit válaszolt');
    t = share.targets();
    assert.strictEqual(t.find((x) => x.id === bit.id).lastConversationId, newConv.id, 'a címzett utolsó beszélgetése az új');

    /* ---------- 4. Fájl és kép megosztása: a munkaterületre másolva, mellékletként ---------- */
    const outsideDir = path.join(tmp, 'kulso'); fs.mkdirSync(outsideDir, { recursive: true });
    const outsideFile = path.join(outsideDir, 'számla 2026.txt');
    fs.writeFileSync(outsideFile, 'Összeg: 12 000 Ft\nDátum: 2026-12-01\n', 'utf8');
    const png = path.join(outsideDir, 'kep.png');
    fs.writeFileSync(png, Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex'));
    from = events.length;
    res = await share.send({
      targets: [{ type: 'agent', id: byte.id, conversationId: conv.id }],
      text: 'Itt van a számla és egy kép.',
      files: [{ path: outsideFile, name: 'számla 2026.txt' }, { path: png, name: 'kep.png' }, { name: 'jegyzet.md', content: '# Megosztott jegyzet\n\nEz egy megosztott szöveg.' }],
      source: 'file'
    }, { emit, runner });
    assert.strictEqual(res.ok, true, 'fájlokkal megosztás: ' + JSON.stringify(res));
    assert.strictEqual(res.results[0].error, null, 'nincs fájlhiba: ' + res.results[0].error);
    c = store.getConversation(conv.id);
    const um2 = c.messages.find((m) => m.id === res.results[0].messageId);
    assert.strictEqual(um2.attachments.length, 3, 'három melléklet került az üzenetbe: ' + JSON.stringify(um2.attachments));
    const ws = store.workspaceDir(byte.id);
    for (const att of um2.attachments) {
      assert.ok(/^shared\//.test(att.path), 'a melléklet a shared mappában van: ' + att.path);
      assert.ok(fs.existsSync(path.join(ws, att.path)), 'a fájl tényleg ott van a munkaterületen: ' + att.path);
    }
    const copy = um2.attachments.find((a) => a.name === 'számla 2026.txt');
    assert.ok(copy && fs.readFileSync(path.join(ws, copy.path), 'utf8').includes('12 000 Ft'), 'a fájl tartalma ép');
    assert.strictEqual(um2.attachments.find((a) => a.name === 'kep.png').kind, 'image', 'a kép típusa image');
    assert.strictEqual(um2.attachments.find((a) => a.name === 'jegyzet.md').kind, 'file');
    assert.ok(fs.readFileSync(path.join(ws, um2.attachments.find((a) => a.name === 'jegyzet.md').path), 'utf8').includes('Megosztott jegyzet'), 'a szöveges melléklet kiírva');
    assert.ok(fs.existsSync(outsideFile), 'az eredeti fájl érintetlen (másolat készült)');
    await waitEnd(from);

    /* ---------- 5. Több címzett egyszerre: Bit és Byte is megkapja ---------- */
    from = events.length;
    res = await share.send({ targets: [{ type: 'agent', id: bit.id }, { type: 'agent', id: newByte.id }], text: 'Egy körüzenet mindenkinek.', source: 'share' }, { emit, runner });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.results.length, 2);
    assert.ok(res.results.every((r) => r.ok && r.conversationId && r.runId), 'mindkét címzett megkapta: ' + JSON.stringify(res.results));
    assert.notStrictEqual(res.results[0].conversationId, res.results[1].conversationId, 'külön beszélgetésben');
    await waitEnd(from, 40000, res.results.map((r) => r.runId));
    assert.ok(store.getConversation(res.results[0].conversationId).messages.some((m) => m.role === 'assistant'), 'a Bit válaszolt a körüzenetre');
    assert.ok(store.getConversation(res.results[1].conversationId).messages.some((m) => m.role === 'assistant'), 'a Napsugár Byte válaszolt a körüzenetre');

    /* ---------- 6. Csapat címzettként (ha van csapat) ---------- */
    const grp = store.createGroup({ name: 'Kertész csapat', memberIds: [byte.id, newByte.id] });
    t = share.targets();
    assert.ok(t.some((x) => x.type === 'group' && x.id === grp.id && x.label === 'Csapat'), 'a csapat is címzett');
    from = events.length;
    res = await share.send({ targets: [{ type: 'group', id: grp.id }], text: 'Csapatnak szóló megosztás.', source: 'share' }, { emit, runner });
    assert.strictEqual(res.ok, true, 'csapatnak megosztás: ' + JSON.stringify(res));
    const gc = store.getConversation(res.results[0].conversationId);
    assert.strictEqual(gc.ownerType, 'group'); assert.strictEqual(gc.ownerId, grp.id);
    await waitEnd(from);
    assert.ok(store.getConversation(gc.id).messages.some((m) => m.role === 'assistant'), 'a csapat válaszolt');

    /* ---------- 7. Hibakezelés és szanálás ---------- */
    let bad = await share.send({ targets: [], text: 'x' }, { emit, runner });
    assert.strictEqual(bad.ok, false); assert.ok(/címzettet/i.test(bad.error), 'címzett nélkül hiba: ' + bad.error);
    bad = await share.send({ targets: [{ type: 'agent', id: 'nincs-ilyen' }], text: 'x' }, { emit, runner });
    assert.strictEqual(bad.ok, false); assert.ok(/nem található/i.test(bad.error), 'ismeretlen címzett: ' + bad.error);
    bad = await share.send({ targets: [{ type: 'agent', id: byte.id }], text: '   ' }, { emit, runner });
    assert.strictEqual(bad.ok, false); assert.ok(/nincs mit/i.test(bad.error), 'üres tartalom: ' + bad.error);
    bad = await share.send({ targets: [{ type: 'agent', id: byte.id }], text: 'x', url: 'ftp://valami.hu' }, { emit, runner });
    assert.strictEqual(bad.ok, false); assert.ok(/http/i.test(bad.error), 'nem http link: ' + bad.error);
    // Idegen beszélgetés azonosítója: nem írunk a másik ügynök beszélgetésébe, hanem újat nyitunk.
    const bitConv = store.getConversation(newConv.id);
    const before = bitConv.messages.length;
    from = events.length;
    res = await share.send({ targets: [{ type: 'agent', id: byte.id, conversationId: bitConv.id }], text: 'Ez nem a Bit beszélgetésébe való.', source: 'share' }, { emit, runner });
    assert.strictEqual(res.ok, true);
    assert.notStrictEqual(res.results[0].conversationId, bitConv.id, 'nem a Bit beszélgetésébe került');
    assert.strictEqual(res.results[0].created, true, 'új beszélgetés nyílt');
    assert.strictEqual(store.getConversation(bitConv.id).messages.length, before, 'a Bit beszélgetése érintetlen');
    await waitEnd(from);
    // Nagyon hosszú szöveg levágása.
    from = events.length;
    res = await share.send({ targets: [{ type: 'agent', id: byte.id, conversationId: conv.id }], text: 'a'.repeat(share.MAX_TEXT + 500), source: 'share' }, { emit, runner });
    assert.strictEqual(res.ok, true);
    const longMsg = store.getConversation(conv.id).messages.find((m) => m.id === res.results[0].messageId);
    assert.ok(longMsg.content.length <= share.MAX_TEXT + 2 && longMsg.content.endsWith('…'), 'a túl hosszú szöveg levágva: ' + longMsg.content.length);
    await waitEnd(from);
    // Nem létező fájlútvonal: kimarad, de a szöveg megosztása sikerül.
    from = events.length;
    res = await share.send({ targets: [{ type: 'agent', id: byte.id, conversationId: conv.id }], text: 'Csak szöveg.', files: [{ path: path.join(outsideDir, 'nincs.txt') }], source: 'share' }, { emit, runner });
    assert.strictEqual(res.ok, true);
    const m3 = store.getConversation(conv.id).messages.find((m) => m.id === res.results[0].messageId);
    assert.strictEqual(m3.attachments.length, 0, 'a hiányzó fájl nem kerül be');
    await waitEnd(from);

    /* ---------- 8. Windows megosztási felület: argv feldolgozás és platform-őr ---------- */
    const inc = share.incomingFromArgv(['/usr/bin/electron', outsideFile, 'https://example.com/cikk', '.', '--flag', path.join(outsideDir, 'nincs.txt'), outsideDir], { exePath: '/usr/bin/electron', appPath: '/workspace/treeai' });
    assert.strictEqual(inc.length, 3, 'a fájl, a link és a mappa jön be: ' + JSON.stringify(inc));
    assert.strictEqual(inc[0].name, 'számla 2026.txt'); assert.strictEqual(inc[0].kind, 'file');
    assert.strictEqual(inc[1].url, 'https://example.com/cikk');
    assert.strictEqual(inc[2].kind, 'folder');
    assert.ok(!inc.some((x) => x.path === '.' || x.path === '/usr/bin/electron'), 'az .exe és a . nem címzett');
    let w = winshare.install({ exePath: '/bin/sh', packaged: true, platform: 'linux' });
    assert.strictEqual(w.ok, false); assert.ok(/nem Windows/i.test(w.skipped), 'Linuxon nem nyúl a rendszerhez: ' + JSON.stringify(w));
    assert.strictEqual(winshare.isInstalled({ platform: 'linux' }), false);
    w = winshare.install({ exePath: '/bin/sh', packaged: false, platform: 'win32' });
    assert.ok(/fejlesztői/i.test(w.skipped), 'fejlesztői módban nem regisztrál: ' + JSON.stringify(w));
    assert.strictEqual(winshare.isInstalled({ platform: 'win32' }), false, 'ezen a gépen nincs TreeAI bejegyzés');
    assert.ok(winshare.VERB_KEY.includes('Classes\\*\\shell\\TreeAI'), 'a jobb klikk bejegyzés a fájlok menüjébe mutat');

    console.log('OK megosztás önteszt – címzettek (Bit, Byte, csapat), üzenet, melléklet, válasz, hibakezelés, Windows argv');
    process.exit(0);
  } catch (err) {
    console.error('Megosztás önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
