'use strict';
/*
 * TreeAI 0.3.2 – éles átjáró-teszt a valódi treeai-app Firebase projekten.
 *
 * Futtatás:  node scripts/relay-live-test.js
 *
 * Azt ellenőrzi, hogy a laptop és a telefon közötti átjáró a valódi Firestore-on át működik-e:
 * névtelen bejelentkezés → próba (be van-e kapcsolva a Firestore és engedik-e a szabályok) →
 * párosítás → kérés és válasz titkosított borítékban (ping, /me, chat) → takarítás.
 *
 * Ha a Firestore nincs bekapcsolva (vagy a szabályok nem engedik), a teszt ezt kiírja, és
 * hiba nélkül (SKIP) lép tovább – ilyenkor a Firebase konzolon egyszeri beállítás kell:
 *   Firebase Console → treeai-app → Firestore → Create database → Native mode → eur3
 *   majd Rules:
 *     rules_version = '2';
 *     service cloud.firestore {
 *       match /databases/{database}/documents {
 *         match /treeaiRelay/{room}/{doc=**} { allow read, write: if request.auth != null; }
 *         match /{document=**} { allow read, write: if false; }
 *       }
 *     }
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-relay-live-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const remote = require('../src/main/remote');
const relay = require('../src/main/relay');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

(async () => {
  let started = false;
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const probeClient = relay.createClient({ authFile: path.join(paths.dataDir, 'remote-relay-auth.json') });
    const t0 = Date.now();
    const probe = await probeClient.probe();
    console.log(`Átjáró próba (${Date.now() - t0} ms): ${probe.ok ? 'elérhető' : `nem elérhető – ${probe.reason}`}`);
    if (!probe.ok) {
      const why = {
        disabled: 'a Firestore nincs bekapcsolva a treeai-app projektben (Firebase Console → Firestore → Create database → Native mode → eur3)',
        rules: 'a Firestore szabályai nem engedik az átjárót (a konzolon a Rules fülre be kell illeszteni a treeaiRelay szabályt)',
        missing: 'a (default) Firestore adatbázis nem található a projektben',
        auth: 'a névtelen Firebase-bejelentkezés nem sikerült'
      }[probe.reason] || `hiba: ${probe.message}`;
      console.log(`SKIP – az éles átjáró-teszt most nem futtatható: ${why}.`);
      console.log('A részletes beállítási lépések a README „Távoli elérés” fejezetében vannak.');
      process.exit(0);
    }

    /* Ugyanaz az út, mint az appban: a laptop szervere + az átjáró hurok, a telefon pedig a relay klienssel kérdez. */
    const port = await freePort();
    const calls = { deliver: [] };
    remote.init({
      store, dataDir: paths.dataDir, emit: () => {}, version: '0.3.2-live',
      deliver: async (conv, payload) => {
        const cur = store.getConversation(conv.id);
        const userMsg = { id: store.uid('msg'), role: 'user', content: payload.text, attachments: payload.attachments || [], createdAt: store.now() };
        cur.messages.push(userMsg);
        cur.updatedAt = store.now();
        store.saveConversation(cur);
        calls.deliver.push({ conversationId: conv.id, payload });
        const c2 = store.getConversation(conv.id);
        c2.messages.push({ id: store.uid('msg'), role: 'assistant', content: `Éles átjáró válasz: ${payload.text}`, createdAt: store.now(), sender: { type: 'agent', id: conv.ownerId, name: 'Bit' } });
        c2.updatedAt = store.now();
        store.saveConversation(c2);
        return { ok: true, runId: 'run_live', message: userMsg };
      },
      shareSend: async () => ({ ok: true, results: [] }),
      targets: () => [{ type: 'agent', id: 'bit', kind: 'bit', name: 'Bit', emoji: '🐦', label: 'TreeBit', conversations: [] }],
      importFile: () => null, listFiles: () => [], readAgentFile: () => null,
      isConversationRunning: () => false, stopConversation: () => false,
      openExternal: () => {}, openPath: async () => '', notify: () => {}, workspaces: () => []
    });
    store.updateSettings({ remote: { enabled: true, port, relay: true } });
    await remote.applySettings();
    started = true;
    let rp = await remote.checkRelay(true);
    assert.strictEqual(rp.available, true, 'az átjáró elérhető: ' + JSON.stringify(rp));
    console.log('OK próba: a Firestore be van kapcsolva, a szabályok engedik az átjárót');

    // Párosítás a helyi szerveren (mint amikor a telefon ugyanazon a Wi-Fi-n van).
    let st = remote.status();
    const base = `http://127.0.0.1:${port}`;
    const pairRes = await fetch(`${base}/api/v1/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: st.pairing.code, name: 'Éles teszt telefon', platform: 'android' }) });
    const pair = await pairRes.json();
    assert.strictEqual(pairRes.status, 200, 'párosítás: ' + JSON.stringify(pair));
    const devSecret = pair.secret;
    console.log('OK párosítás: eszköz létrejött, titok és token megvan');

    // A telefon oldala: külön névtelen Firebase-fiók, ugyanaz a titok.
    // A háttér-hurok (500 ms) és a teszt saját relayTick hívása ne fusson egyszerre.
    remote.stopRelayLoop();
    const phone = relay.createClient({ authFile: path.join(tmp, 'phone-auth.json') });
    const room = relay.roomOf(devSecret);
    const phoneSeq = { value: Date.now() * 1000 };
    const viaRelay = async (method, p, json) => {
      const headers = {};
      if (json !== undefined) headers['content-type'] = 'application/json';
      await relay.writeEnvelope(phone, room, devSecret, 'p', phoneSeq, { m: method, p: `/api/v1${p}`, q: {}, h: headers, b: json !== undefined ? Buffer.from(JSON.stringify(json), 'utf8').toString('base64') : '' });
      // A laptop hurokja 500 ms-onként néz rá az átjáróra; itt kézzel léptetjük, hogy gyors legyen.
      // Ha épp egy másik kör fut (S.relay.ticking), a relayTick azonnal visszatér – addig próbáljuk újra, amíg le nem fut.
      for (let i = 0; i < 40; i++) {
        for (const rs of remote._state.relayState.values()) rs.nextAt = 0;
        await remote.relayTick();
        if (!remote._state.relay.ticking) break;
        await new Promise((res) => setTimeout(res, 25));
      }
      // A válasz a Firestore-on át egy kicsit később is megérkezhet: rövid ideig várunk rá.
      let col = { envelopes: [] };
      for (let i = 0; i < 40; i++) {
        const replies = await phone.list(room, 'l', { orderBy: 'seq', pageSize: 20 });
        col = relay.collectEnvelopes(replies, devSecret);
        if (col.envelopes.length >= 1) break;
        await new Promise((res) => setTimeout(res, 250));
      }
      assert.ok(col.envelopes.length >= 1, 'megjött a válasz az átjárón át');
      const env = col.envelopes[0];
      assert.ok(!env.error, 'a válasz visszafejthető: ' + env.error);
      for (const id of env.docs) await phone.remove(room, 'l', id);
      const body = Buffer.from(String(env.obj.b || ''), 'base64');
      let parsed = null;
      try { parsed = JSON.parse(body.toString('utf8')); } catch (_) { parsed = null; }
      return { s: env.obj.s, json: parsed };
    };

    let t = Date.now();
    let r = await viaRelay('GET', '/me');
    assert.strictEqual(r.s, 200, '/me az átjárón át: ' + JSON.stringify(r.json));
    assert.strictEqual(r.json.device.name, 'Éles teszt telefon');
    console.log(`OK /me az átjárón át (${Date.now() - t} ms)`);

    t = Date.now();
    r = await viaRelay('POST', '/chat', { ownerId: 'bit', text: 'Éles átjáró próba' });
    assert.strictEqual(r.s, 200, 'chat az átjárón át: ' + JSON.stringify(r.json));
    assert.ok(r.json.conversationId && r.json.runId, 'a chat választ adott');
    assert.strictEqual(calls.deliver.length, 1, 'a laptop kiszolgálta a kérést');
    console.log(`OK chat az átjárón át (${Date.now() - t} ms)`);

    // A kérés dokumentumai törlődtek-e, és működik-e az „at” szerinti lekérdezés (a takarítás ezt használja).
    const leftP = await phone.list(room, 'p', { orderBy: 'seq', pageSize: 20 });
    assert.strictEqual(leftP.length, 0, 'a feldolgozott kérés eltűnt az átjáróból');
    const byAt = await phone.list(room, 'l', { orderBy: 'at', pageSize: 5 });
    assert.ok(Array.isArray(byAt), 'az at mező szerinti lekérdezés működik (takarítás)');
    console.log('OK takarítás: a kérés törlődött, az „at” szerinti lekérdezés működik');

    // Végül a saját próbadokumentumaink eltávolítása (hogy ne maradjon szemét a Firestore-ban).
    for (const d of [...leftP, ...byAt]) { try { await phone.remove(room, 'p', d._id); } catch (_) { /* ignore */ } try { await phone.remove(room, 'l', d._id); } catch (_) { /* ignore */ } }
    const afterL = await phone.list(room, 'l', { orderBy: 'seq', pageSize: 20 });
    for (const d of afterL) { try { await phone.remove(room, 'l', d._id); } catch (_) { /* ignore */ } }

    await remote.shutdown();
    started = false;
    console.log('OK éles átjáró-teszt – a treeai-app Firestore-on át a laptop és a telefon között a titkosított kérés-válasz működik');
    process.exit(0);
  } catch (err) {
    try { if (started) await remote.shutdown(); } catch (_) { /* ignore */ }
    console.error('Éles átjáró-teszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
