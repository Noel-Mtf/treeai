'use strict';
/*
 * TreeAI – helyi utánzó MCP szerver OAuth 2.1 bejelentkezéssel (tesztekhez).
 * Egyetlen HTTP szerver játssza el a védett MCP végpontot, a védett erőforrás
 * metaadatát, az engedélyező szervert, a dinamikus kliensregisztrációt, az
 * engedélyezési oldalt (azonnal visszairányít a loopback címre) és a token végpontot.
 */
const http = require('http');
const crypto = require('crypto');

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, ''); }

/*
 * googleIssuer: true – a metadata issuer mezője a Google kibocsátója (https://accounts.google.com),
 * a végpontok azonban a helyi utánzó szerverre mutatnak. Így a TreeAI Google-bejelentkezésként
 * ismeri fel (access_type=offline, prompt=consent, nincs resource paraméter), és a teszt
 * ellenőrizheti ezeket a paramétereket.
 */
function startMockOAuthServer({ requireDcr = true, withDcr = true, scope = 'mcp:tools', expiresIn = 3600, tokenEndpointAuthMethods = ['none'], clients = [], googleIssuer = false } = {}) {
  const state = {
    clients: new Map(), // client_id -> { redirect_uris, token_endpoint_auth_method }
    codes: new Map(), // code -> { client_id, redirect_uri, challenge, scope }
    access: new Map(), // token -> { client_id, expiresAt }
    refresh: new Map(), // token -> client_id
    stats: { requests: 0, unauthorized: 0, dcr: 0, authorize: 0, token: 0, refresh: 0, toolsList: 0, toolCalls: 0, metadata: 0, resourceMetadata: 0, lastChallenge: '', lastTokenRequest: null, lastAuthorizeQuery: null, lastAuthorizeUrl: '' }
  };
  // Előre regisztrált (saját) kliensek: a szolgáltatásnál létrehozott OAuth alkalmazás utánzása.
  for (const c of (clients || [])) {
    if (!c || !c.clientId) continue;
    state.clients.set(c.clientId, { redirect_uris: c.redirectUris || [], anyRedirect: c.anyRedirect !== false, token_endpoint_auth_method: c.clientSecret ? 'client_secret_post' : 'none', client_name: c.clientName || 'Saját kliens' });
  }
  let seq = 0;
  const issuedAccess = () => 'mock_at_' + crypto.randomBytes(12).toString('hex');
  const issuedRefresh = () => 'mock_rt_' + crypto.randomBytes(12).toString('hex');

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const origin = `http://127.0.0.1:${server.address().port}`;
    state.stats.requests++;
    const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    const readBody = (cb) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => cb(d)); };

    // --- védett MCP végpont ---
    if (u.pathname === '/mcp') {
      const auth = String(req.headers.authorization || '');
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const info = state.access.get(token);
      const valid = !!(info && info.expiresAt > Date.now());
      if (!valid) {
        state.stats.unauthorized++;
        state.stats.lastChallenge = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${scope}"`;
        return json(401, { error: 'unauthorized' }, { 'www-authenticate': state.stats.lastChallenge });
      }
      if (req.method === 'GET') { res.writeHead(405); res.end(); return; }
      return readBody((body) => {
        let msg = null;
        try { msg = JSON.parse(body || '{}'); } catch (_) { msg = null; }
        if (!msg || !msg.method) { res.writeHead(202); res.end(); return; }
        const id = msg.id;
        const reply = (result) => {
          if (id === undefined || id === null) { res.writeHead(202); res.end(); return; }
          json(200, { jsonrpc: '2.0', id, result });
        };
        if (msg.method === 'initialize') {
          return reply({ protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'TreeAI utánzó MCP', version: '1.0.0' } });
        }
        if (msg.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
        if (msg.method === 'tools/list') {
          state.stats.toolsList++;
          return reply({ tools: [
            { name: 'echo', description: 'Visszaadja a kapott szöveget', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
            { name: 'whoami', description: 'Megmondja, melyik kliens jelentkezett be', inputSchema: { type: 'object', properties: {} } }
          ] });
        }
        if (msg.method === 'tools/call') {
          state.stats.toolCalls++;
          const name = msg.params && msg.params.name;
          const args = (msg.params && msg.params.arguments) || {};
          if (name === 'echo') return reply({ content: [{ type: 'text', text: `Visszhang: ${args.text || ''}` }] });
          if (name === 'whoami') return reply({ content: [{ type: 'text', text: `Kliens: ${info.client_id}` }] });
          return reply({ content: [{ type: 'text', text: 'Ismeretlen eszköz' }], isError: true });
        }
        if (id === undefined) { res.writeHead(202); res.end(); return; }
        json(200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Ismeretlen metódus' } });
      });
    }

    // --- védett erőforrás metaadata (RFC 9728) ---
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp' || u.pathname === '/.well-known/oauth-protected-resource') {
      state.stats.resourceMetadata++;
      return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: [scope], bearer_methods_supported: ['header'] });
    }

    // --- engedélyező szerver metaadata (RFC 8414) ---
    if (u.pathname === '/.well-known/oauth-authorization-server' || u.pathname === '/.well-known/openid-configuration') {
      state.stats.metadata++;
      const meta = {
        issuer: googleIssuer ? 'https://accounts.google.com' : origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: tokenEndpointAuthMethods,
        scopes_supported: [scope]
      };
      if (withDcr) meta.registration_endpoint = `${origin}/register`;
      return json(200, meta);
    }

    // --- dinamikus kliensregisztráció (RFC 7591) ---
    if (u.pathname === '/register' && req.method === 'POST') {
      if (!withDcr) return json(404, { error: 'not_found' });
      return readBody((body) => {
        let b = {}; try { b = JSON.parse(body || '{}'); } catch (_) { b = {}; }
        if (!Array.isArray(b.redirect_uris) || !b.redirect_uris.length) return json(400, { error: 'invalid_redirect_uri' });
        if (requireDcr && !b.redirect_uris.every((x) => /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(x))) return json(400, { error: 'invalid_redirect_uri', error_description: 'Csak helyi loopback cím engedélyezett.' });
        state.stats.dcr++;
        const clientId = 'mock_client_' + (++seq);
        state.clients.set(clientId, { redirect_uris: b.redirect_uris, token_endpoint_auth_method: b.token_endpoint_auth_method || 'none', client_name: b.client_name || '' });
        json(201, { client_id: clientId, client_name: b.client_name || '', redirect_uris: b.redirect_uris, token_endpoint_auth_method: b.token_endpoint_auth_method || 'none', grant_types: b.grant_types || ['authorization_code', 'refresh_token'], response_types: ['code'] });
      });
    }

    // --- engedélyezési oldal: azonnal visszairányít a loopback címre (a böngészős bejelentkezés utánzása) ---
    if (u.pathname === '/authorize') {
      state.stats.authorize++;
      state.stats.lastAuthorizeUrl = req.url;
      state.stats.lastAuthorizeQuery = Object.fromEntries(u.searchParams.entries());
      const clientId = u.searchParams.get('client_id') || '';
      const redirectUri = u.searchParams.get('redirect_uri') || '';
      const client = state.clients.get(clientId);
      if (!client || !(client.anyRedirect || client.redirect_uris.includes(redirectUri))) return json(400, { error: 'invalid_client', error_description: 'Ismeretlen kliens vagy átirányítási cím.' });
      if (u.searchParams.get('response_type') !== 'code') return json(400, { error: 'unsupported_response_type' });
      if (u.searchParams.get('code_challenge_method') !== 'S256' || !u.searchParams.get('code_challenge')) return json(400, { error: 'invalid_request', error_description: 'PKCE S256 kötelező.' });
      const code = 'mock_code_' + crypto.randomBytes(10).toString('hex');
      state.codes.set(code, { client_id: clientId, redirect_uri: redirectUri, challenge: u.searchParams.get('code_challenge'), scope: u.searchParams.get('scope') || '', resource: u.searchParams.get('resource') || '' });
      const loc = new URL(redirectUri);
      loc.searchParams.set('code', code);
      loc.searchParams.set('state', u.searchParams.get('state') || '');
      res.writeHead(302, { location: loc.href });
      res.end();
      return;
    }

    // --- token végpont ---
    if (u.pathname === '/token' && req.method === 'POST') {
      return readBody((body) => {
        const p = new URLSearchParams(body);
        state.stats.lastTokenRequest = Object.fromEntries(p.entries());
        const grant = p.get('grant_type');
        const clientId = p.get('client_id') || '';
        if (!state.clients.has(clientId)) return json(401, { error: 'invalid_client', error_description: 'Ismeretlen kliens.' });
        if (grant === 'authorization_code') {
          state.stats.token++;
          const rec = state.codes.get(p.get('code') || '');
          if (!rec || rec.client_id !== clientId) return json(400, { error: 'invalid_grant', error_description: 'Érvénytelen vagy már felhasznált kód.' });
          state.codes.delete(p.get('code'));
          if (rec.redirect_uri !== p.get('redirect_uri')) return json(400, { error: 'invalid_grant', error_description: 'Az átirányítási cím nem egyezik.' });
          const verifier = p.get('code_verifier') || '';
          const calc = b64url(crypto.createHash('sha256').update(verifier).digest());
          if (!verifier || calc !== rec.challenge) return json(400, { error: 'invalid_grant', error_description: 'A PKCE kódellenőrző nem egyezik.' });
          const at = issuedAccess(); const rt = issuedRefresh();
          state.access.set(at, { client_id: clientId, expiresAt: Date.now() + expiresIn * 1000, scope: rec.scope || scope });
          state.refresh.set(rt, clientId);
          return json(200, { access_token: at, token_type: 'Bearer', expires_in: expiresIn, refresh_token: rt, scope: rec.scope || scope });
        }
        if (grant === 'refresh_token') {
          state.stats.refresh++;
          const rt = p.get('refresh_token') || '';
          if (state.refresh.get(rt) !== clientId) return json(400, { error: 'invalid_grant', error_description: 'Érvénytelen refresh token.' });
          const at = issuedAccess();
          state.access.set(at, { client_id: clientId, expiresAt: Date.now() + expiresIn * 1000, scope });
          return json(200, { access_token: at, token_type: 'Bearer', expires_in: expiresIn, scope });
        }
        json(400, { error: 'unsupported_grant_type' });
      });
    }

    json(404, { error: 'not_found' });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        port,
        url: `http://127.0.0.1:${port}/mcp`,
        origin: `http://127.0.0.1:${port}`,
        state,
        /* Token érvénytelenítése (lejárt token utánzása). */
        expireAllTokens() { state.access.clear(); },
        close() { return new Promise((res2) => { try { server.closeAllConnections && server.closeAllConnections(); } catch (_) { /* ignore */ } server.close(() => res2()); }); }
      });
    });
  });
}

module.exports = { startMockOAuthServer };

/* Közvetlen futtatás: node scripts/mcp-oauth-mock.js → kiírja az URL-t. */
if (require.main === module) {
  startMockOAuthServer().then((m) => { console.log(JSON.stringify({ url: m.url, origin: m.origin })); });
}
