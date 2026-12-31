'use strict';
/*
 * TreeAI 0.3.2 – helyi Firestore + Identity Toolkit utánzat az átjáró öntesztjéhez.
 *
 * A valódi Firebase helyett ez a kis HTTP-szerver utánozza a relay.js által használt
 * végpontokat (névtelen signUp, token-frissítés, dokumentum írás/olvasás/törlés).
 * Nem kell hozzá internet és Firebase projekt, így az önteszt mindenhol, Windowson is lefut.
 *
 * Önállóan is indítható:  node scripts/relay-mock.js   (kiírja a címet, amíg le nem állítod)
 */
const http = require('http');
const crypto = require('crypto');

function json(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

function createMock({ mode = 'ok', project = 'treeai-app' } = {}) {
  const state = {
    mode, // 'ok' | 'disabled' | 'rules' | 'missing' | 'auth-fail'
    project,
    docs: new Map(), // 'collection/room/dir/docId' → { fields }
    tokens: new Set(),
    refresh: new Set(),
    stats: { signUp: 0, token: 0, list: 0, write: 0, patch: 0, remove: 0, denied: 0, authFail: 0 },
    lastWrite: null,
    failWrites: false // true: minden írás (POST/PATCH/DELETE) 403 „Missing or insufficient permissions.” – hibautak utánozásához
  };

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  }

  function firestoreError(res, kind) {
    state.stats.denied++;
    if (kind === 'disabled') {
      return json(res, 403, {
        error: {
          code: 403, message: `The Cloud Firestore API has not been used in project ${project} before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/firestore.googleapis.com/overview?project=${project} then retry.`, status: 'PERMISSION_DENIED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', domain: 'googleapis.com', metadata: { service: 'firestore.googleapis.com' } }]
        }
      });
    }
    if (kind === 'missing') return json(res, 404, { error: { code: 404, message: `Database '(default)' not found.`, status: 'NOT_FOUND' } });
    return json(res, 403, { error: { code: 403, message: 'Missing or insufficient permissions.', status: 'PERMISSION_DENIED' } });
  }

  function valueOf(field) {
    if (!field || typeof field !== 'object') return null;
    if ('stringValue' in field) return String(field.stringValue);
    if ('integerValue' in field) return Number(field.integerValue);
    if ('doubleValue' in field) return Number(field.doubleValue);
    if ('booleanValue' in field) return !!field.booleanValue;
    return null;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;
      const body = await readBody(req);

      /* ---- Identity Toolkit ---- */
      if (p === '/v1/accounts:signUp') {
        state.stats.signUp++;
        if (state.mode === 'auth-fail') return json(res, 403, { error: { code: 403, message: 'Anonymous sign-in is disabled.', status: 'PERMISSION_DENIED' } });
        const idToken = `id_${crypto.randomBytes(12).toString('hex')}`;
        const refreshToken = `rt_${crypto.randomBytes(12).toString('hex')}`;
        state.tokens.add(idToken);
        state.refresh.add(refreshToken);
        return json(res, 200, { kind: 'identitytoolkit#SignupNewUserResponse', idToken, refreshToken, expiresIn: '3600', localId: `anon_${crypto.randomBytes(4).toString('hex')}` });
      }
      if (p === '/v1/token') {
        state.stats.token++;
        const params = new URLSearchParams(body.toString('utf8'));
        const rt = params.get('refresh_token') || '';
        if (!state.refresh.has(rt)) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
        const idToken = `id_${crypto.randomBytes(12).toString('hex')}`;
        state.tokens.add(idToken);
        return json(res, 200, { access_token: idToken, id_token: idToken, refresh_token: rt, expires_in: '3600', token_type: 'Bearer', user_id: 'anon' });
      }

      /* ---- Firestore REST ---- */
      const prefix = `/v1/projects/${project}/databases/`;
      if (p.startsWith(prefix)) {
        const auth = String(req.headers.authorization || '');
        const token = /^Bearer\s+(.+)$/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
        if (!token || !state.tokens.has(token)) {
          state.stats.authFail++;
          return json(res, 401, { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });
        }
        if (state.mode === 'disabled') return firestoreError(res, 'disabled');
        if (state.mode === 'rules') return firestoreError(res, 'rules');
        if (state.mode === 'missing') return firestoreError(res, 'missing');

        const rest = p.slice(prefix.length); // e.g. (default)/documents/treeaiRelay/room/p
        const parts = rest.split('/').filter(Boolean);
        // parts: [db, 'documents', collection, room, dir, docId?]
        // Gyűjtemény-szintű dokumentum (pl. treeaiGroups/{groupId}): [db, 'documents', collection, docId]
        if (parts[1] === 'documents' && parts.length === 4) {
          const c2 = decodeURIComponent(parts[2]);
          const d2 = decodeURIComponent(parts[3]);
          const key2 = `${c2}/${d2}`;
          const base2 = `projects/${project}/databases/${decodeURIComponent(parts[0])}/documents/${c2}`;
          if (req.method === 'PATCH' || req.method === 'PUT') {
            if (state.failWrites) return firestoreError(res, 'rules');
            state.stats.patch++;
            let parsed2 = {};
            try { parsed2 = JSON.parse(body.toString('utf8') || '{}'); } catch (_) { parsed2 = {}; }
            const fields2 = parsed2 && parsed2.fields && typeof parsed2.fields === 'object' ? parsed2.fields : {};
            state.docs.set(key2, { fields: fields2, updateTime: new Date().toISOString() });
            return json(res, 200, { name: `${base2}/${d2}`, fields: fields2 });
          }
          if (req.method === 'GET') {
            const cur = state.docs.get(key2);
            if (!cur) return json(res, 404, { error: { code: 404, message: 'Not found.', status: 'NOT_FOUND' } });
            return json(res, 200, { name: `${base2}/${d2}`, fields: cur.fields, updateTime: cur.updateTime });
          }
          if (req.method === 'DELETE') {
            if (state.failWrites) return firestoreError(res, 'rules');
            state.stats.remove++;
            if (!state.docs.has(key2)) return json(res, 404, { error: { code: 404, message: 'No document to update.', status: 'NOT_FOUND' } });
            state.docs.delete(key2);
            return json(res, 200, {});
          }
          return json(res, 400, { error: { code: 400, message: 'Unsupported Firestore request.', status: 'INVALID_ARGUMENT' } });
        }
        if (parts[1] !== 'documents' || parts.length < 5) return json(res, 404, { error: { code: 404, message: 'Not found.', status: 'NOT_FOUND' } });
        const db = decodeURIComponent(parts[0]);
        const collection = decodeURIComponent(parts[2]);
        const room = decodeURIComponent(parts[3]);
        const dir = decodeURIComponent(parts[4]);
        const docId = parts[5] ? decodeURIComponent(parts[5]) : null;
        const base = `projects/${project}/databases/${db}/documents/${collection}/${room}/${dir}`;

        if (req.method === 'GET' && !docId) {
          state.stats.list++;
          const orderBy = url.searchParams.get('orderBy') || '';
          const pageSize = Math.min(300, Number(url.searchParams.get('pageSize')) || 20);
          const list = [];
          for (const [key, d] of state.docs.entries()) {
            const kp = key.split('/');
            if (kp[0] === collection && kp[1] === room && kp[2] === dir) list.push({ id: kp[3], fields: d.fields, updateTime: d.updateTime });
          }
          if (orderBy) {
            list.sort((a, b) => {
              const va = valueOf(a.fields[orderBy]);
              const vb = valueOf(b.fields[orderBy]);
              if (va === vb) return a.id.localeCompare(b.id);
              if (typeof va === 'number' && typeof vb === 'number') return va - vb;
              return String(va).localeCompare(String(vb));
            });
          }
          // lapozás: a pageToken egyszerű eltolás (0, pageSize, 2*pageSize, …), mint a Firestore nextPageTokenja
          const offset = Math.max(0, Number(url.searchParams.get('pageToken')) || 0);
          const page = list.slice(offset, offset + pageSize).map((d) => ({ name: `${base}/${d.id}`, fields: d.fields, updateTime: d.updateTime }));
          const out = page.length ? { documents: page } : {};
          if (offset + pageSize < list.length) out.nextPageToken = String(offset + pageSize);
          return json(res, 200, out);
        }
        if (req.method === 'POST' && !docId) {
          if (state.failWrites) return firestoreError(res, 'rules');
          state.stats.write++;
          const id = url.searchParams.get('documentId') || `auto_${crypto.randomBytes(4).toString('hex')}`;
          let parsed = {};
          try { parsed = JSON.parse(body.toString('utf8') || '{}'); } catch (_) { parsed = {}; }
          const fields = parsed && parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : {};
          state.docs.set(`${collection}/${room}/${dir}/${id}`, { fields, updateTime: new Date().toISOString() });
          state.lastWrite = { collection, room, dir, id };
          return json(res, 200, { name: `${base}/${id}`, fields });
        }
        if (req.method === 'PATCH' && docId) {
          if (state.failWrites) return firestoreError(res, 'rules');
          state.stats.patch++;
          const key = `${collection}/${room}/${dir}/${docId}`;
          const current = state.docs.get(key);
          const expectedUpdateTime = url.searchParams.get('currentDocument.updateTime');
          const expectedExists = url.searchParams.get('currentDocument.exists');
          if (expectedUpdateTime && (!current || current.updateTime !== expectedUpdateTime)) return json(res, 409, { error: { code: 409, message: 'Document was modified concurrently.', status: 'ABORTED' } });
          if (expectedExists === 'false' && current) return json(res, 409, { error: { code: 409, message: 'Document already exists.', status: 'ABORTED' } });
          let parsed = {};
          try { parsed = JSON.parse(body.toString('utf8') || '{}'); } catch (_) { parsed = {}; }
          const fields = parsed && parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : {};
          state.docs.set(key, { fields, updateTime: new Date().toISOString() });
          state.lastWrite = { collection, room, dir, id: docId, patch: true };
          return json(res, 200, { name: `${base}/${docId}`, fields });
        }
        if (req.method === 'DELETE' && docId) {
          if (state.failWrites) return firestoreError(res, 'rules');
          state.stats.remove++;
          const key = `${collection}/${room}/${dir}/${docId}`;
          if (!state.docs.has(key)) return json(res, 404, { error: { code: 404, message: 'No document to update.', status: 'NOT_FOUND' } });
          state.docs.delete(key);
          return json(res, 200, {});
        }
        return json(res, 400, { error: { code: 400, message: 'Unsupported Firestore request.', status: 'INVALID_ARGUMENT' } });
      }
      return json(res, 404, { error: { code: 404, message: 'Not found.', status: 'NOT_FOUND' } });
    } catch (err) {
      try { json(res, 500, { error: { code: 500, message: String(err && err.message || err), status: 'INTERNAL' } }); } catch (_) { /* ignore */ }
    }
  });

  return {
    state,
    get mode() { return state.mode; },
    setMode(m) { state.mode = m; },
    setFailWrites(v) { state.failWrites = !!v; },
    start() {
      // A Node kiszolgáló alapból 5 mp után zárja az álló kapcsolatokat – ha az app épp akkor ír rá
      // (a kapcsolat életben tartása miatt), a kérés „socket hang up” hibával elhasalhat. A valódi
      // Firestore-felület is hosszan tartja a kapcsolatot, ezért itt is hosszabb az időzítő.
      try { server.keepAliveTimeout = 65000; server.headersTimeout = 70000; } catch (_) { /* ignore */ }
      return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
    },
    stop() { return new Promise((resolve) => { try { server.close(() => resolve()); } catch (_) { resolve(); } setTimeout(resolve, 300); }); },
    docs() { return [...state.docs.entries()].map(([k, v]) => ({ key: k, fields: v.fields })); },
    reset() { state.docs.clear(); state.failWrites = false; state.stats = { signUp: 0, token: 0, list: 0, write: 0, patch: 0, remove: 0, denied: 0, authFail: 0 }; }
  };
}

module.exports = { createMock };

if (require.main === module) {
  const m = createMock({ mode: process.argv[2] || 'ok' });
  m.start().then((u) => {
    console.log(`Helyi Firestore utánzat fut: ${u} (mód: ${m.mode}). Leállítás: Ctrl+C`);
  });
}
