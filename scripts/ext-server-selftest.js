'use strict';
/*
 * TreeAI 0.4.0 – a böngésző-kiterjesztés fogadó végpontjának öntesztje.
 *
 * Valódi HTTP kérésekkel: /ping, CORS előellenőrzés (OPTIONS), token nélkül és rossz tokennel 401,
 * oldal / kijelölés / link küldése a kiterjesztés fejlécével és Bearer tokennel, normalizálás
 * (hossz-korlátok, mód), üres tartalom, elérhetetlen ablak (503), új token, kikapcsolás.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-extsrv-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const vault = require('../src/main/vault');
const extServer = require('../src/main/ext-server');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

(async () => {
  const events = [];
  const delivered = [];
  let deliverOk = true;
  try {
    const paths = config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    vault.initVault();

    assert.strictEqual(store.getSettings().extension.enabled, true, 'a fogadó végpont alapból be van kapcsolva');
    assert.strictEqual(store.getSettings().extension.port, extServer.DEFAULT_PORT, 'alapértelmezett port 47820');

    extServer.init({
      dataDir: paths.dataDir, version: '0.4.0-test', emit: (ch, p) => events.push({ ch, p }),
      deliver: (payload) => { if (!deliverOk) return { ok: false, error: 'A TreeAI ablaka nem érhető el.' }; delivered.push(payload); return { ok: true }; }
    });
    let st = extServer.status();
    assert.strictEqual(st.enabled, true); assert.strictEqual(st.running, false, 'init után még nem fut');
    assert.ok(st.token && st.token.length >= 32, 'van fogadó token');

    const port = await freePort();
    store.updateSettings({ extension: { enabled: true, port } });
    st = await extServer.applySettings();
    assert.strictEqual(st.running, true, 'a fogadó elindul: ' + (st.lastError || ''));
    assert.strictEqual(st.port, port);
    assert.ok(events.some((e) => e.ch === 'ext:changed'), 'szól a felületnek (ext:changed)');

    const base = `http://127.0.0.1:${port}`;
    let r = await fetch(`${base}/ping`);
    assert.strictEqual(r.status, 200);
    let j = await r.json();
    assert.strictEqual(j.ok, true); assert.strictEqual(j.ext, true); assert.strictEqual(j.name, 'TreeAI');

    r = await fetch(`${base}/send`, { method: 'OPTIONS' });
    assert.strictEqual(r.status, 204, 'CORS előellenőrzés 204');
    assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
    assert.ok(/x-treeai-token/i.test(r.headers.get('access-control-allow-headers') || ''), 'a token fejléc engedélyezett a CORS-ban');

    const send = (body, token, header = 'x-treeai-token') => fetch(`${base}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? (header === 'x-treeai-token' ? { 'X-TreeAI-Token': token } : { Authorization: `Bearer ${token}` }) : {}) },
      body: JSON.stringify(body)
    });

    r = await send({ mode: 'page', title: 'Cím', url: 'https://example.com', text: 'szöveg' }, '');
    assert.strictEqual(r.status, 401, 'token nélkül 401');
    j = await r.json();
    assert.ok(/token/i.test(j.error || ''), 'a hibaüzenet a tokenre utal: ' + j.error);
    r = await send({ mode: 'page', title: 'Cím', url: 'https://example.com', text: 'szöveg' }, 'rossz-token');
    assert.strictEqual(r.status, 401, 'rossz tokennel 401');
    assert.strictEqual(delivered.length, 0, 'tokennel védett: semmi nem ment át');
    st = extServer.status();
    assert.strictEqual(st.stats.rejected, 2, 'a visszautasítások száma 2');

    /* Oldal küldése a kiterjesztés fejlécével. */
    const token = st.token;
    r = await send({ mode: 'page', title: 'Hírek – Example', url: 'https://example.com/hirek', text: 'Első sor\nMásodik sor', selection: 'ez nem számít' }, token);
    assert.strictEqual(r.status, 200, 'érvényes tokennel 200');
    j = await r.json();
    assert.strictEqual(j.ok, true); assert.ok(/^ext_/.test(j.id), 'a válasz azonosítót ad: ' + j.id);
    assert.strictEqual(delivered.length, 1, 'a főablak megkapta a tartalmat');
    const p1 = delivered[0];
    assert.strictEqual(p1.mode, 'page'); assert.strictEqual(p1.title, 'Hírek – Example'); assert.strictEqual(p1.url, 'https://example.com/hirek');
    assert.strictEqual(p1.text, 'Első sor\nMásodik sor', 'az oldal szövege átjön'); assert.strictEqual(p1.selection, '', 'oldal módban nincs kijelölés');
    assert.ok(typeof p1.at === 'number' && p1.at > 0 && p1.id === j.id, 'van időbélyeg és egyező azonosító');

    /* Kijelölés küldése (Bearer tokennel). */
    r = await send({ mode: 'selection', title: 'Cikk', url: 'https://example.com/cikk', text: 'teljes oldal', selection: 'Ezt jelöltem ki.' }, token, 'bearer');
    assert.strictEqual(r.status, 200, 'Bearer tokennel is elfogadja');
    const p2 = delivered[1];
    assert.strictEqual(p2.mode, 'selection'); assert.strictEqual(p2.selection, 'Ezt jelöltem ki.'); assert.strictEqual(p2.text, '', 'kijelölés módban az oldal teljes szövege nem megy át');

    /* Link küldése. */
    r = await send({ mode: 'link', title: 'TreeAI', url: 'https://treeai-app.web.app/' }, token);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(delivered[2].mode, 'link'); assert.strictEqual(delivered[2].url, 'https://treeai-app.web.app/');

    st = extServer.status();
    assert.strictEqual(st.stats.received, 3, 'stats.received = 3');
    assert.ok(st.last && st.last.mode === 'link' && st.last.title === 'TreeAI', 'status.last az utolsó tartalom');
    assert.strictEqual(st.log.length, 3, 'a napló mindhárom tartalmat megőrzi');
    assert.ok(events.filter((e) => e.ch === 'ext:changed').length >= 4, 'minden tartalomnál szól a felületnek');

    /* Normalizálás és korlátok. */
    const n = extServer.normalize({ title: 'x'.repeat(500), text: 'y'.repeat(30000) });
    assert.strictEqual(n.mode, 'page', 'hiányzó mód → page');
    assert.strictEqual(n.title.length, 300, 'a cím legfeljebb 300 karakter');
    assert.strictEqual(n.text.length, 20000, 'az oldal szövege legfeljebb 20000 karakter');
    assert.strictEqual(extServer.normalize({ mode: 'ismeretlen', url: 'https://a.hu' }).mode, 'page', 'ismeretlen mód → page');
    const long = extServer.normalize({ mode: 'selection', selection: 'z'.repeat(25000) });
    assert.strictEqual(long.selection.length, 20000, 'a kijelölés is legfeljebb 20000 karakter');

    /* Hibás kérések. */
    r = await send({}, token);
    assert.strictEqual(r.status, 400, 'üres tartalom → 400');
    j = await r.json(); assert.ok(/üres/i.test(j.error || ''), 'üres tartalom hibaüzenet: ' + j.error);
    r = await fetch(`${base}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TreeAI-Token': token }, body: '{nem json' });
    assert.strictEqual(r.status, 400, 'hibás JSON → 400');
    r = await fetch(`${base}/send`, { headers: { 'X-TreeAI-Token': token } });
    assert.strictEqual(r.status, 405, 'GET /send → 405');
    r = await fetch(`${base}/mas`, { headers: { 'X-TreeAI-Token': token } });
    assert.strictEqual(r.status, 404, 'ismeretlen végpont → 404');

    /* Ha a TreeAI ablaka nem érhető el, a kiterjesztés egyértelmű hibit kap. */
    deliverOk = false;
    r = await send({ mode: 'page', title: 'A', url: 'https://a.hu', text: 'b' }, token);
    assert.strictEqual(r.status, 503, 'elérhetetlen ablak → 503');
    j = await r.json();
    assert.strictEqual(j.ok, false); assert.ok(/ablak/i.test(j.error || ''), 'az üzenet az ablakra utal: ' + j.error);
    deliverOk = true;

    /* Új token: a régi érvénytelen. */
    const fresh = extServer.newToken();
    assert.ok(fresh && fresh !== token);
    r = await send({ mode: 'link', title: 'x', url: 'https://x.hu' }, token);
    assert.strictEqual(r.status, 401, 'a régi tokennel 401');
    r = await send({ mode: 'link', title: 'x', url: 'https://x.hu' }, fresh);
    assert.strictEqual(r.status, 200, 'az új tokennel 200');
    assert.strictEqual(extServer.status().token, fresh);

    /* Kikapcsolás. */
    store.updateSettings({ extension: { enabled: false } });
    st = await extServer.applySettings();
    assert.strictEqual(st.running, false, 'kikapcsolva leáll');
    let down = false;
    try { await fetch(`${base}/ping`); } catch (_) { down = true; }
    assert.strictEqual(down, true, 'kikapcsolva a port nem válaszol');
    assert.strictEqual(store.getSettings().extension.port, port, 'a beállított port megmarad');

    /* Hibás port-visszaállás. */
    store.updateSettings({ extension: { port: 'abc' } });
    assert.strictEqual(store.getSettings().extension.port, extServer.DEFAULT_PORT, 'hibás port az alapértékre áll vissza');
    store.updateSettings({ mcpServer: { port: 99999 } });
    assert.strictEqual(store.getSettings().mcpServer.port, 65535, 'a port felső korlátja 65535');

    extServer.shutdown();
    console.log('Minden bővítmény-fogadó önteszt sikeres.');
    setTimeout(() => process.exit(0), 50);
  } catch (err) {
    try { extServer.shutdown(); } catch (_) { /* ignore */ }
    console.error('Bővítmény-fogadó önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
