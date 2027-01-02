'use strict';
/*
 * TreeAI 0.3.6 – Connectors önteszt.
 * 1. A távoli MCP katalógus (src/main/connectors.json) tartalmi és minőségi ellenőrzése.
 * 2. Teljes OAuth 2.1 bejelentkezés helyi utánzó szerverrel: felfedezés → DCR → PKCE →
 *    böngészős jóváhagyás (a nyitott oldal visszairányít a loopback callbackre) → token →
 *    csatlakozás → eszközlista → eszközhívás → lejárt token (refresh) → kijelentkezés.
 * 3. DCR nélküli szerver: „saját kliens-azonosító kell” hibaüzenet; saját kliens-azonosítóval működik.
 * 4. Beépített Google kliens (0.3.7): a Google Workspace Connectors a buildbe épített Google OAuth
 *    klienssel jelentkezik be (access_type=offline, prompt=consent, scope a katalógusból, nincs
 *    resource paraméter); a titok nem kerül nyilvános állapotba; saját kliens csak kérésre.
 * 5. API-kulcs: a kulcs a titkosított tárolóba kerül, nem az mcp.json-ba és nem a nyilvános állapotba.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const connectors = require('../src/main/connectors');
const { startMockOAuthServer } = require('./mcp-oauth-mock');

function tmpDir(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), `treeai-conn-${tag}-`)); }

async function waitFor(fn, timeout = 15000, label = 'feltétel') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Időtúllépés: ${label}`);
}

/* A böngészőt utánozzuk: a megnyitott oldal (authorize URL) visszairányít a loopback callbackre. */
function fakeBrowser(log) {
  return async (url) => {
    log.push(url);
    // A böngésző „megnyitja” az oldalt: a szerver 302-vel a helyi callbackre irányít, amit „betöltünk”.
    setTimeout(async () => {
      try {
        const r = await fetch(url, { redirect: 'manual' });
        const loc = r.headers.get('location');
        if (loc) { try { await fetch(loc, { redirect: 'manual' }); } catch (_) { /* a callback válasza nem érdekes */ } }
      } catch (_) { /* az utánzó szerver hibája a tesztben kiderül */ }
    }, 30);
  };
}

(async () => {
  /* ---------------------------- 1. Katalógus ---------------------------- */
  const file = connectors.DATA_FILE;
  assert.ok(fs.existsSync(file), 'a connectors.json létezik');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(Array.isArray(raw.connectors) && raw.connectors.length >= 200, `legalább 200 connector kell (van: ${raw.connectors.length})`);
  const ids = new Set(); const urls = new Set(); const cats = new Map();
  for (const c of raw.connectors) {
    assert.ok(c.id && /^[a-z0-9][a-z0-9-]*$/.test(c.id), `érvényes azonosító: ${c.id}`);
    assert.ok(!ids.has(c.id), `egyedi azonosító: ${c.id}`);
    ids.add(c.id);
    assert.ok(/^https:\/\//i.test(c.url || ''), `https URL: ${c.id}`);
    assert.ok(!urls.has(c.url), `egyedi URL: ${c.url}`);
    urls.add(c.url);
    assert.ok(c.name && c.name.length >= 2, `van címe: ${c.id}`);
    assert.ok(c.description && c.description.length >= 20, `van leírása: ${c.id}`);
    assert.ok(c.category && c.category.length >= 3, `van kategóriája: ${c.id}`);
    assert.ok(['oauth', 'apikey', 'none'].includes(c.auth), `érvényes hitelesítés: ${c.id}`);
    assert.ok(c.transport === 'http', `távoli (HTTP) szállítás: ${c.id}`);
    assert.ok(c.status && c.status.reachable === true, `élő végpont: ${c.id}`);
    if (c.auth === 'oauth') assert.ok(c.oauth && /^https?:\/\//.test(c.oauth.issuer || ''), `OAuth kibocsátó: ${c.id}`);
    if (c.manualClient) assert.strictEqual(c.auth, 'oauth', `csak OAuth lehet saját klienssel: ${c.id}`);
    cats.set(c.category, (cats.get(c.category) || 0) + 1);
  }
  const stats = connectors.stats();
  assert.ok(stats.total >= 200, 'stats.total ≥ 200');
  assert.strictEqual(stats.total, raw.connectors.length);
  assert.ok(stats.oauth >= 100, `legalább 100 OAuth-os connector (van: ${stats.oauth})`);
  assert.ok(stats.dcr >= 80, `legalább 80 automatikus (DCR) bejelentkezés (van: ${stats.dcr})`);
  assert.ok(stats.manualClient >= 10, `legalább 10 saját kliens-azonosítós (van: ${stats.manualClient})`);
  assert.ok(stats.featured >= 20, `legalább 20 kiemelt (van: ${stats.featured})`);
  assert.ok(stats.categories.length >= 10, `legalább 10 kategória (van: ${stats.categories.length})`);
  // A legismertebb alkalmazások benne vannak
  for (const id of ['gmail', 'google-drive', 'google-calendar', 'slack', 'notion', 'github', 'figma', 'stripe', 'hubspot', 'sentry']) {
    assert.ok(connectors.get(id), `van „${id}” connector`);
  }
  // A Google Workspace végpontok OAuth-t kérnek (nem hirdetnek DCR-t, saját kliens-azonosító kell)
  const gmail = connectors.get('gmail');
  assert.strictEqual(gmail.auth, 'oauth', 'a Gmail OAuth-t kér');
  assert.strictEqual(gmail.manualClient, true, 'a Gmailhez saját Google OAuth kliens-azonosító kell');
  assert.strictEqual(gmail.oauth.issuer, 'https://accounts.google.com', 'a Gmail kibocsátója a Google');
  // 0.3.7: Google Workspace gyűjtemény – mind a 11 hivatalos végpont benne van, kiemelt, OAuth + saját kliens
  const GOOGLE_WS = [
    ['gmail', 'https://gmailmcp.googleapis.com/mcp/v1', 'https://mail.google.com/'],
    ['google-drive', 'https://drivemcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/drive'],
    ['google-calendar', 'https://calendarmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/calendar'],
    ['google-contacts', 'https://people.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/contacts.readonly'],
    ['google-chat', 'https://chatmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/chat.spaces'],
    ['google-docs', 'https://docsmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/documents'],
    ['google-sheets', 'https://sheetsmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/spreadsheets'],
    ['google-slides', 'https://slidesmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/presentations'],
    ['google-tasks', 'https://tasksmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/tasks'],
    ['google-meet', 'https://meetmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/meetings.space.readonly'],
    ['google-keep', 'https://keepmcp.googleapis.com/mcp/v1', 'https://www.googleapis.com/auth/keep']
  ];
  for (const [gid, gurl, gscope] of GOOGLE_WS) {
    const c = connectors.get(gid);
    assert.ok(c, `van „${gid}” Google Workspace connector`);
    assert.strictEqual(c.url, gurl, `${gid}: helyes végpont`);
    assert.strictEqual(c.auth, 'oauth', `${gid}: OAuth`);
    assert.strictEqual(c.manualClient, true, `${gid}: saját kliens jelölés (manualClient)`);
    assert.strictEqual(c.oauth.issuer, 'https://accounts.google.com', `${gid}: Google kibocsátó`);
    assert.strictEqual(c.featured, true, `${gid}: kiemelt`);
    assert.strictEqual(c.family, 'Google Workspace', `${gid}: a Google Workspace gyűjteményben`);
    assert.ok(Array.isArray(c.oauth.requestScopes) && c.oauth.requestScopes.includes(gscope), `${gid}: kéri a(z) ${gscope} scope-ot`);
    assert.ok(c.oauth.scopes.length >= 1, `${gid}: a hirdetett scope-ok megvannak`);
    assert.strictEqual(c.builtinClient, 'google', `${gid}: beépített Google klienssel`);
    const ginp = connectors.toServerInput(gid);
    assert.strictEqual(ginp.builtinClient, 'google', `${gid}: a szerver bemenet jelzi a beépített klienst`);
    assert.ok(ginp.oauth.scope.split(' ').includes(gscope), `${gid}: a szerver bemenet a katalógus scope-ját kéri`);
    assert.strictEqual(ginp.oauth.useDcr, false, `${gid}: nincs DCR`);
  }
  const wsList = connectors.list({ query: 'workspace', limit: 100 });
  for (const [gid] of GOOGLE_WS) assert.ok(wsList.items.some((x) => x.id === gid), `a „workspace” keresés megtalálja: ${gid}`);
  const wsFam = connectors.list({ family: 'Google Workspace', limit: 100 });
  assert.strictEqual(wsFam.total, GOOGLE_WS.length, 'a Google Workspace gyűjtemény szűrő mind a 11-et adja');
  assert.ok(wsFam.items.every((x) => x.family === 'Google Workspace'), 'a gyűjtemény szűrő csak a gyűjtemény tagjait adja');
  assert.ok(connectors.families().some((f) => f.name === 'Google Workspace' && f.count === GOOGLE_WS.length), 'a families() tartalmazza a Google Workspace-t 11 darabbal');
  assert.ok(stats.builtinGoogle >= GOOGLE_WS.length, `stats.builtinGoogle >= 11 (van: ${stats.builtinGoogle})`);
  // Keresés: ékezet nélkül is talál, kiemeltek elöl, kategóriára és hitelesítésre szűrhető
  const q1 = connectors.list({ query: 'gmail', limit: 200 });
  assert.ok(q1.items.some((x) => x.id === 'gmail'), 'a kereső megtalálja a Gmailt');
  // Ékezet nélküli keresés: egy ékezetes magyar szót (pl. „keresése”) ékezet nélkül beírva is megtalál
  const accented = raw.connectors.find((c) => /[áéíóöőúüű]/i.test(c.name + ' ' + c.description));
  assert.ok(accented, 'van ékezetes szövegű bejegyzés');
  const accWord = (accented.name + ' ' + accented.description).split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű]+|[^A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű]+$/g, ''))
    .find((w) => w.length >= 5 && /[áéíóöőúüű]/i.test(w));
  assert.ok(accWord, 'van kereshető ékezetes szó');
  const plain = accWord.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q2 = connectors.list({ query: plain, limit: 200 });
  assert.ok(q2.items.some((x) => x.id === accented.id), `ékezet nélküli keresés is működik („${plain}” -> ${accented.id})`);
  const feat = connectors.list({ featuredOnly: true, limit: 500 });
  assert.ok(feat.items.length >= 20 && feat.items.every((x) => x.featured), 'a kiemelt szűrő csak kiemelteket ad');
  assert.ok(feat.items[0].featured, 'az első találat kiemelt');
  const oa = connectors.list({ auth: 'oauth' });
  assert.ok(oa.total === stats.oauth && oa.items.length === stats.oauth && oa.items.every((x) => x.auth === 'oauth'), `a hitelesítés szűrő működik (${oa.items.length}/${stats.oauth})`);
  const oneCat = connectors.list({ category: 'kommunikáció', limit: 500 });
  assert.ok(oneCat.items.length >= 5 && oneCat.items.every((x) => x.category === 'kommunikáció'), 'a kategória szűrő működik');
  const limited = connectors.list({ limit: 10 });
  assert.strictEqual(limited.items.length, 10, 'a limit működik');
  assert.ok(limited.total >= 200, 'a total a teljes találat szám');
  // Szerver bemenet a katalógusból
  const inp = connectors.toServerInput('gmail');
  assert.strictEqual(inp.transport, 'http');
  assert.strictEqual(inp.url, gmail.url);
  assert.strictEqual(inp.authType, 'oauth');
  assert.strictEqual(inp.connectorId, 'gmail');
  assert.strictEqual(inp.oauth.issuer, 'https://accounts.google.com');
  assert.strictEqual(inp.oauth.useDcr, false, 'a Gmailnél nincs automatikus kliensregisztráció');
  const dcrOne = raw.connectors.find((c) => c.auth === 'oauth' && !c.manualClient);
  assert.strictEqual(connectors.toServerInput(dcrOne.id).oauth.useDcr, true, 'a DCR-s connnectornál automatikus regisztráció');
  const keyOne = raw.connectors.find((c) => c.auth === 'apikey');
  assert.strictEqual(connectors.toServerInput(keyOne.id).authType, 'apikey', 'az API-kulcsos connector authType-ja apikey');
  console.log(`OK Connectors katalógus: ${stats.total} távoli MCP (${stats.oauth} OAuth, ebből ${stats.dcr} automatikus és ${stats.manualClient} saját kliens-azonosítós; ${stats.apikey} API-kulcs; ${stats.none} kulcs nélkül), ${stats.categories.length} kategória; Google Workspace gyűjtemény: ${wsFam.total} végpont, ebből ${stats.builtinGoogle} Google végpont beépített klienssel`);

  /* ------------------------ 2. OAuth folyamat (utánzóval) ------------------------ */
  const dataDir = tmpDir('oauth');
  const events = [];
  const mcp = require('../src/main/mcp');
  const opened = [];
  mcp.init({
    dataDir,
    emit: (channel, payload) => events.push({ channel, payload }),
    seedDefaults: false,
    autoConnect: false,
    oauth: { openExternal: fakeBrowser(opened), callbackTimeoutMs: 8000, fetchImpl: fetch }
  });

  const mock = await startMockOAuthServer({ scope: 'mcp:tools' });
  const srv = await mcp.addServer({
    name: 'Utánzó connector', transport: 'http', url: mock.url, enabled: true,
    authType: 'oauth', connectorId: 'mock-connector',
    oauth: { useDcr: true, clientId: '', scope: '', issuer: '' }
  });
  // Hitelesítés nélkül a szerver „Bejelentkezés szükséges” állapotú, és a csatlakozás 401-et kap.
  await waitFor(() => {
    const s = mcp.list().find((x) => x.id === srv.id);
    return s && s.status === 'needs-auth';
  }, 8000, 'bejelentkezés szükséges állapot');
  const srvState = () => mcp.publicState().servers.find((x) => x.id === srv.id);
  assert.strictEqual(srvState().status, 'needs-auth', 'token nélkül az OAuth-os szerver „Bejelentkezés szükséges” állapotú');
  assert.strictEqual(srvState().auth.hasToken, false, 'token nélkül nincs tárolt hozzáférési token');
  assert.ok(/Bejelentkezés szükséges/.test(srvState().error || ''), 'az állapot magyarul jelzi a teendőt');

  const login = await mcp.login(srv.id);
  assert.ok(login.ok, 'a bejelentkezés sikeres');
  assert.ok(mock.state.stats.resourceMetadata >= 1, 'a védett erőforrás metaadatát lekérte');
  assert.ok(mock.state.stats.metadata >= 1, 'az engedélyező szerver metaadatát lekérte');
  assert.ok(mock.state.stats.dcr >= 1, 'dinamikus kliensregisztráció történt');
  assert.ok(mock.state.stats.authorize >= 1, 'az engedélyezési oldalt megnyitotta a böngészőben');
  assert.ok(mock.state.stats.token >= 1, 'a token végpontot hívta');
  assert.ok(opened.length === 1 && /\/authorize\?/.test(opened[0]), 'a böngészőbe az engedélyezési URL ment');
  assert.ok(/code_challenge=[A-Za-z0-9_-]{40,}/.test(opened[0]) && /code_challenge_method=S256/.test(opened[0]), 'PKCE S256 a kérésben');
  assert.ok(/client_id=mock_client_1/.test(opened[0]), 'a DCR-rel kapott kliens-azonosítóval kér');
  assert.ok(/state=[A-Za-z0-9_-]{16,}/.test(opened[0]), 'véletlen state a kérésben');
  const tokReq = mock.state.stats.lastTokenRequest || {};
  assert.strictEqual(tokReq.grant_type, 'authorization_code');
  assert.ok(tokReq.code_verifier && tokReq.code_verifier.length >= 40, 'a PKCE kódellenőrző a token kérésben van');
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(tokReq.redirect_uri || ''), 'loopback callback cím');

  // Csatlakozva, eszközök elérhetők
  await waitFor(() => srvState().status === 'connected', 8000, 'csatlakozás bejelentkezés után');
  assert.ok(srvState().tools.some((t) => t.name === 'echo'), 'az eszközlista megjött');
  const toolName = srvState().tools.find((t) => t.name === 'echo').fullName;
  const out = await mcp.callTool(toolName, { text: 'Connectors' });
  assert.ok(out.includes('Visszhang: Connectors'), `eszközhívás eredménye: ${out}`);
  assert.ok(mock.state.stats.toolCalls >= 1, 'valódi eszközhívás történt');
  assert.strictEqual(srvState().status, 'connected');

  // A token nem kerül nyilvános állapotba és nem olvasható a tárolófájlban
  const pub = JSON.stringify(mcp.publicState());
  assert.ok(!/mock_at_|mock_rt_/.test(pub), 'a hozzáférési és refresh token nem szerepel a nyilvános állapotban');
  const oauthFile = path.join(dataDir, 'mcp-oauth.json');
  assert.ok(fs.existsSync(oauthFile), 'a titkosított OAuth tároló fájl létezik');
  const stored = fs.readFileSync(oauthFile, 'utf8');
  assert.ok(!/mock_at_|mock_rt_|mock_client_/.test(stored), 'a tárolófájl nem tartalmaz olvasható tokent vagy kliens-azonosítót');
  assert.ok(!/mock_at_/.test(fs.readFileSync(path.join(dataDir, 'mcp.json'), 'utf8')), 'az mcp.json sem tartalmaz tokent');
  assert.strictEqual(srvState().auth.hasToken, true, 'az állapot jelzi a meglévő tokent');
  assert.strictEqual(srvState().auth.hasRefresh, true, 'az állapot jelzi a refresh tokent');
  assert.ok(['safeStorage', 'aes-256-gcm'].includes(mcp.publicState().encryption), `a titkosított tároló védett (${mcp.publicState().encryption})`);

  // Lejárt token: a hívás automatikusan frissít, és újrapróbál
  mock.expireAllTokens();
  const before = mock.state.stats.refresh;
  const out2 = await mcp.callTool(toolName, { text: 'újra' });
  assert.ok(out2.includes('Visszhang: újra'), `lejárt token utáni hívás: ${out2}`);
  assert.ok(mock.state.stats.refresh > before, 'lejárt token után refresh történt');
  assert.ok(mock.state.stats.unauthorized >= 1, 'a szerver 401-gyel jelezte a lejárt tokent, a hívás frissítés után újrapróbálta');
  assert.strictEqual(srvState().status, 'connected');

  // Kijelentkezés: a token törlődik, az állapot „Bejelentkezés szükséges”
  const lo = await mcp.logout(srv.id);
  assert.ok(lo.ok, 'a kijelentkezés sikerült');
  assert.strictEqual(srvState().status, 'needs-auth', 'kijelentkezés után bejelentkezés szükséges');
  assert.strictEqual(srvState().auth.hasToken, false, 'a token törlődött');
  assert.ok(!/mock_at_|mock_rt_/.test(fs.readFileSync(oauthFile, 'utf8')), 'a token a tárolóból is törlődött');
  console.log(`OK OAuth 2.1 bejelentkezés helyi utánzattal: DCR (${mock.state.stats.dcr}), PKCE S256, böngészős jóváhagyás, token (${mock.state.stats.token}), eszközhívás (${mock.state.stats.toolCalls}), refresh (${mock.state.stats.refresh}), kijelentkezés`);
  await mock.close();

  /* ------------------ 3. DCR nélküli szerver: saját kliens-azonosító ------------------ */
  const mock2 = await startMockOAuthServer({ withDcr: false, clients: [{ clientId: 'sajat-kliens-123', clientSecret: 'sajat-titok-456', anyRedirect: true }] });
  const srv2 = await mcp.addServer({
    name: 'Saját kliens connector', transport: 'http', url: mock2.url, enabled: true,
    authType: 'oauth', connectorId: 'mock-manual',
    oauth: { useDcr: true, clientId: '', scope: '', issuer: '' }
  });
  await waitFor(() => (mcp.list().find((x) => x.id === srv2.id) || {}).status === 'needs-auth', 8000, 'második szerver állapota');
  let err1 = null;
  try { await mcp.login(srv2.id); } catch (err) { err1 = err; }
  assert.ok(err1, 'DCR nélkül, kliens-azonosító nélkül a bejelentkezés hibát ad');
  assert.ok(['no-dcr', 'no-client'].includes(err1.code), `a hiba kódja no-dcr/no-client (${err1.code})`);
  assert.ok(/saját kliens-azonosító/i.test(err1.message), `magyar hibaüzenet: ${err1.message}`);
  assert.strictEqual((mcp.list().find((x) => x.id === srv2.id) || {}).status, 'error', 'a szerver hibás állapotba kerül');
  assert.strictEqual(mock2.state.stats.dcr, 0, 'nem történt automatikus regisztráció');

  // Saját kliens-azonosítóval (és titokkal) a bejelentkezés működik, DCR nélkül
  await mcp.updateServer(srv2.id, { oauth: { clientId: 'sajat-kliens-123', clientSecret: 'sajat-titok-456', useDcr: false } });
  const opened2 = [];
  const login2 = await mcp.login(srv2.id, { openExternal: fakeBrowser(opened2) });
  assert.ok(login2.ok, 'saját kliens-azonosítóval sikerült a bejelentkezés');
  assert.ok(/client_id=sajat-kliens-123/.test(opened2[0]), 'a saját kliens-azonosítót használta');
  assert.strictEqual(mock2.state.stats.dcr, 0, 'nem történt automatikus regisztráció');
  assert.strictEqual(mock2.state.stats.token, 1, 'a token végpontot hívta');
  assert.ok(/sajat-titok-456/.test(mock2.state.stats.lastTokenRequest.client_secret || ''), 'a kliens-titok a token kérésben van');
  const stored2 = fs.readFileSync(oauthFile, 'utf8');
  assert.ok(!/sajat-titok-456/.test(stored2), 'a kliens-titok sem olvasható a tárolófájlban');
  assert.ok(!/sajat-titok-456/.test(fs.readFileSync(path.join(dataDir, 'mcp.json'), 'utf8')), 'a kliens-titok nincs az mcp.json-ban');
  await waitFor(() => (mcp.list().find((x) => x.id === srv2.id) || {}).status === 'connected', 8000, 'második szerver csatlakozása');
  console.log('OK DCR nélküli szerver: saját kliens-azonosító nélkül érthető hiba (no-client), saját kliens-azonosítóval és titokkal sikeres bejelentkezés');
  await mock2.close();

  /* ------------------- 4. Beépített Google kliens (0.3.7) ------------------- */
  const savedEnvId = process.env.GOOGLE_MCP_CLIENT_ID;
  const savedEnvSecret = process.env.GOOGLE_MCP_CLIENT_SECRET;
  const BUILTIN_ID = 'beepitett-google-kliens-123.apps.googleusercontent.com';
  const BUILTIN_SECRET = 'beepitett-google-titok-xyz-987';
  delete process.env.GOOGLE_MCP_CLIENT_ID; delete process.env.GOOGLE_MCP_CLIENT_SECRET;
  assert.strictEqual(mcp.hasBuiltinGoogleClient(), false, 'beépített kliens nélkül nincs beépített Google kliens');
  const DEFAULT_ID = require('../src/main/build-secrets').DEFAULT_GOOGLE_MCP_CLIENT_ID;
  assert.ok(/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(DEFAULT_ID), 'van beépített alapértelmezett Google kliens-azonosító');
  const mock3 = await startMockOAuthServer({
    withDcr: false, googleIssuer: true, scope: 'mcp:tools', tokenEndpointAuthMethods: ['client_secret_post'],
    clients: [
      { clientId: BUILTIN_ID, clientSecret: BUILTIN_SECRET, anyRedirect: true },
      { clientId: DEFAULT_ID, clientSecret: BUILTIN_SECRET, anyRedirect: true },
      { clientId: 'sajat-google-kliens-777', clientSecret: 'sajat-google-titok-888', anyRedirect: true }
    ]
  });
  const srv4 = await mcp.addServer({
    name: 'Google Docs (utánzó)', transport: 'http', url: mock3.url, enabled: true, authType: 'oauth',
    connectorId: 'google-docs', builtinClient: 'google', oauth: { useDcr: false, clientId: '', scope: '', issuer: '' }
  });
  await waitFor(() => (mcp.list().find((x) => x.id === srv4.id) || {}).status === 'needs-auth', 8000, 'Google-szerver állapota');
  const st4 = () => mcp.publicState().servers.find((x) => x.id === srv4.id);
  // Beépített kliens nélkül: a régi út – saját kliens-azonosító kell
  let errNoBuiltin = null;
  try { await mcp.login(srv4.id); } catch (err) { errNoBuiltin = err; }
  assert.ok(errNoBuiltin && errNoBuiltin.code === 'no-client', `beépített kliens nélkül no-client hiba (${errNoBuiltin && errNoBuiltin.code})`);
  assert.ok(/saját kliens-azonosító/i.test(errNoBuiltin.message), 'érthető hibaüzenet saját kliens-azonosítóról');
  assert.strictEqual(st4().auth.builtinAvailable, false, 'beépített kliens nélkül builtinAvailable false');
  assert.strictEqual(st4().builtinClient, 'google', 'a szerver jelzi, hogy Google végpont (beépített kliens lehetséges)');

  // Beépített kliens beállítva: automatikus bejelentkezés, nincs saját kliens űrlap
  process.env.GOOGLE_MCP_CLIENT_ID = BUILTIN_ID;
  process.env.GOOGLE_MCP_CLIENT_SECRET = BUILTIN_SECRET;
  assert.strictEqual(mcp.hasBuiltinGoogleClient(), true, 'a környezeti változókkal van beépített Google kliens');
  assert.strictEqual(st4().auth.builtinAvailable, true, 'az állapot jelzi az elérhető beépített klienst');
  const opened3 = [];
  const login4 = await mcp.login(srv4.id, { openExternal: fakeBrowser(opened3) });
  assert.ok(login4.ok, 'a beépített Google klienssel sikerült a bejelentkezés');
  const aq = mock3.state.stats.lastAuthorizeQuery || {};
  assert.strictEqual(aq.client_id, BUILTIN_ID, 'a beépített kliens-azonosítót használta');
  assert.strictEqual(aq.access_type, 'offline', 'access_type=offline (refresh tokenhez)');
  assert.strictEqual(aq.prompt, 'consent', 'prompt=consent (refresh tokenhez)');
  assert.ok(!('resource' in aq), 'Google-nél nincs resource paraméter');
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(aq.redirect_uri || ''), 'a visszatérési cím a loopback callback');
  assert.strictEqual(aq.scope, 'https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file', 'a kért scope-ok a katalógusból (Google Docs)');
  const tok3 = mock3.state.stats.lastTokenRequest || {};
  assert.strictEqual(tok3.client_id, BUILTIN_ID, 'a token kérésben a beépített kliens-azonosító');
  assert.strictEqual(tok3.client_secret, BUILTIN_SECRET, 'a token kérésben a beépített kliens titka (client_secret_post)');
  assert.ok(!('resource' in tok3), 'a token kérésben sincs resource paraméter');
  assert.ok(login4.builtinClient === true && login4.google === true, 'a bejelentkezés jelzi a beépített Google klienst');
  assert.strictEqual(mock3.state.stats.dcr, 0, 'nem történt automatikus kliensregisztráció');
  await waitFor(() => st4().status === 'connected', 8000, 'Google-szerver csatlakozása');
  assert.strictEqual(st4().auth.usingBuiltin, true, 'az állapot jelzi: beépített klienssel jelentkezett be');
  assert.strictEqual(st4().auth.builtinClient, 'google');
  const pub4 = JSON.stringify(mcp.publicState());
  assert.ok(!pub4.includes(BUILTIN_SECRET), 'a beépített titok nincs a nyilvános állapotban');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'mcp.json'), 'utf8').includes(BUILTIN_SECRET), 'a beépített titok nincs az mcp.json-ban');
  assert.ok(!fs.readFileSync(oauthFile, 'utf8').includes(BUILTIN_SECRET), 'a beépített titok titkosítva van a tárolóban');
  await mcp.logout(srv4.id);

  // Csak a titok van meg (kliens-azonosító nélkül): a beépített alapértelmezett kliens-azonosítóval megy
  await mcp.logout(srv4.id);
  delete process.env.GOOGLE_MCP_CLIENT_ID;
  const opened3b = [];
  const login4b = await mcp.login(srv4.id, { openExternal: fakeBrowser(opened3b) });
  assert.ok(login4b.ok, 'csak a titokkal (kliens-azonosító nélkül) is sikerül a beépített klienssel a bejelentkezés');
  assert.strictEqual((mock3.state.stats.lastAuthorizeQuery || {}).client_id, DEFAULT_ID, 'ilyenkor a beépített alapértelmezett kliens-azonosítót használja');
  assert.strictEqual((mock3.state.stats.lastTokenRequest || {}).client_secret, BUILTIN_SECRET, 'a titok a beépített titok');
  await waitFor(() => st4().status === 'connected', 8000, 'alapértelmezett klienses csatlakozás');
  process.env.GOOGLE_MCP_CLIENT_ID = BUILTIN_ID;
  await mcp.logout(srv4.id);

  // A felhasználó sajátot akar: useOwnClient + saját kliens-azonosító -> azt használja
  await mcp.updateServer(srv4.id, { oauth: { useOwnClient: true, clientId: 'sajat-google-kliens-777', clientSecret: 'sajat-google-titok-888', useDcr: false } });
  const opened4 = [];
  const login5 = await mcp.login(srv4.id, { openExternal: fakeBrowser(opened4) });
  assert.ok(login5.ok, 'saját Google klienssel is sikerül a bejelentkezés');
  assert.strictEqual((mock3.state.stats.lastAuthorizeQuery || {}).client_id, 'sajat-google-kliens-777', 'a saját kliens-azonosítót használta a beépített helyett');
  assert.strictEqual((mock3.state.stats.lastTokenRequest || {}).client_secret, 'sajat-google-titok-888', 'a saját kliens titka a token kérésben');
  assert.strictEqual(login5.builtinClient, false, 'nem a beépített klienst használta');
  assert.ok(!JSON.stringify(mcp.publicState()).includes('sajat-google-titok-888'), 'a saját titok sem kerül a nyilvános állapotba');
  await waitFor(() => st4().status === 'connected', 8000, 'saját klienses csatlakozás');
  await mcp.deleteServer(srv4.id);
  await mock3.close();
  if (savedEnvId === undefined) delete process.env.GOOGLE_MCP_CLIENT_ID; else process.env.GOOGLE_MCP_CLIENT_ID = savedEnvId;
  if (savedEnvSecret === undefined) delete process.env.GOOGLE_MCP_CLIENT_SECRET; else process.env.GOOGLE_MCP_CLIENT_SECRET = savedEnvSecret;
  console.log('OK Beépített Google kliens: titok nélkül no-client (saját kliens űrlap), a titokkal automatikus bejelentkezés a beépített klienssel (külön kliens-azonosító nélkül az alapértelmezett treeai-connectors klienssel), access_type=offline + prompt=consent, scope a katalógusból, nincs resource paraméter, useOwnClient esetén saját kliens');

  /* --------------------------- 5. API-kulcsos szerver --------------------------- */
  const srv3 = await mcp.addServer({
    name: 'Kulcsos szerver', transport: 'http', url: 'https://example.invalid/mcp', enabled: false,
    authType: 'apikey', connectorId: 'mock-apikey', apiKey: 'sk-titkos-kulcs-999', apiKeyHeader: 'Authorization', apiKeyPrefix: 'Bearer '
  });
  const st3 = mcp.publicState().servers.find((x) => x.id === srv3.id);
  assert.strictEqual(st3.authType, 'apikey');
  assert.strictEqual(st3.auth.hasApiKey, true, 'az állapot jelzi a mentett API-kulcsot');
  assert.ok(!/sk-titkos-kulcs-999/.test(JSON.stringify(mcp.publicState())), 'az API-kulcs nem szerepel a nyilvános állapotban');
  assert.ok(!/sk-titkos-kulcs-999/.test(fs.readFileSync(path.join(dataDir, 'mcp.json'), 'utf8')), 'az API-kulcs nincs az mcp.json-ban');
  assert.ok(!/sk-titkos-kulcs-999/.test(fs.readFileSync(oauthFile, 'utf8')), 'az API-kulcs titkosítva van a tárolóban');
  assert.strictEqual(st3.apiKeyHeader, 'Authorization');
  assert.strictEqual(st3.apiKeyPrefix, 'Bearer ');
  // A katalógusból előkészített szerver az API-kulcsot a titkos tárolóba teszi
  await mcp.deleteServer(srv3.id);
  mcp.shutdown();
  console.log('OK API-kulcsos connector: a kulcs a titkosított tárolóba kerül, a nyilvános állapotba és az mcp.json-ba nem');
  console.log('Minden Connectors önteszt sikeres.');
  process.exit(0);
})().catch((err) => { console.error('Connectors önteszt HIBA:', err && err.stack ? err.stack : err); process.exit(1); });
