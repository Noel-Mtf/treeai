'use strict';
/* TreeAI 0.3.5 – a telefon vezérlése a laptopról a Firebase átjárón át (a /workspace/treeai-035-spec.md 4. szakasza).
 *
 * A párosított telefon titkosított átjáró-szobájában két új alkolekció van:
 *   'k'  laptop → telefon   (kérés, parancs, leállítás)
 *   'f'  telefon → laptop   (jóváhagyás, elutasítás, válasz, képernyőkép-kocka, vége)
 * A boríték formátuma és titkosítása a meglévő: relay.writeEnvelope / collectEnvelopes a device.secret-tel.
 *
 * Üzenetek: {t:"ctl_req",rid,from,want}, {t:"ctl_grant",rid,sid}, {t:"ctl_deny",rid,reason},
 *            {t:"ctl_cmd",sid,cid,cmd}, {t:"ctl_res",sid,cid,ok,result?,error?},
 *            {t:"ctl_frame",sid,cid,jpeg,w,h,sw?,sh?,ts}, {t:"ctl_end",sid}
 * A kérés a telefonon jóváhagyó ablakot nyit (a telefon csak akkor engedi a vezérlést, ha a felhasználó
 * jóváhagyja); a vezérlés bármikor leállítható (ctl_end). A telefon képernyője csak jóváhagyás után érkezik.
 */
const crypto = require('crypto');
const relay = require('./relay');

const REQUEST_TIMEOUT_MS = 90000;
const CMD_TIMEOUT_MS = 20000;
const FRAME_TTL_MS = 15000;
const OLD_DOC_MS = 3 * 60 * 1000;

const S = { ctx: null, client: null, sessions: new Map(), pending: new Map(), cidSeq: 0 };

function init(ctx) {
  S.ctx = ctx || {};
  S.client = ctx.client || null;
  S.sessions.clear(); S.pending.clear();
  return S;
}
function ridOf() { return `r${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`; }
function sidOf() { return `s${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`; }
function findDevice(deviceId) {
  const devs = (S.ctx && S.ctx.devices && S.ctx.devices()) || [];
  const key = String(deviceId || '');
  return devs.find((d) => d.id === key) || devs.find((d) => d.name === key) || null;
}
function publicSession(s) {
  if (!s) return null;
  return {
    deviceId: s.deviceId, deviceName: s.deviceName || '', rid: s.rid || '', sid: s.sid || '', state: s.state,
    want: s.want || 'screen', createdAt: s.createdAt, grantedAt: s.grantedAt || 0, error: s.error || '',
    frameAt: s.frame ? s.frame.ts : 0, frameW: s.frame ? s.frame.w : 0, frameH: s.frame ? s.frame.h : 0
  };
}
function emitState(s, extra = {}) {
  try { S.ctx.emit('remote:ctl', { ok: true, type: 'state', session: publicSession(s), deviceId: s ? s.deviceId : '', ...extra }); } catch (_) { /* ignore */ }
}
async function sendEnvelope(dev, obj) {
  if (!dev) throw new Error('Ismeretlen telefon.');
  if (!S.client) throw new Error('Az átjáró kliens nem érhető el.');
  const room = relay.roomOf(dev.secret);
  const rs = S.ctx.relayState ? S.ctx.relayState(dev.id) : null;
  if (rs) { if (!rs.seqRef) rs.seqRef = { value: Date.now() * 1000 }; rs.lastTrafficAt = Date.now(); }
  const seqRef = (rs && rs.seqRef) || { value: Date.now() * 1000 };
  return relay.writeEnvelope(S.client, room, dev.secret, 'k', seqRef, obj);
}
/* Vezérlés kérése (a telefonon jóváhagyó ablak nyílik). */
async function request(deviceId, { want = 'screen' } = {}) {
  const dev = findDevice(deviceId);
  if (!dev) throw new Error('A telefon nincs párosítva.');
  if (dev.relay === false) throw new Error('Ennél a telefonnál az átjáró ki van kapcsolva; a laptopról indított vezérléshez az átjáró kell.');
  for (const s of [...S.pending.values(), ...S.sessions.values()]) {
    if (s.deviceId === dev.id && (s.state === 'pending' || s.state === 'granted')) {
      return { ok: true, session: publicSession(s), already: true };
    }
  }
  const s = { rid: ridOf(), sid: '', deviceId: dev.id, deviceName: dev.name || '', want: want === 'screen' ? 'screen' : 'screen', state: 'pending', createdAt: Date.now(), grantedAt: 0, error: '', frame: null, cmds: new Map() };
  S.pending.set(s.rid, s);
  try { await sendEnvelope(dev, { t: 'ctl_req', rid: s.rid, from: 'laptop', want: s.want }); }
  catch (err) { S.pending.delete(s.rid); throw new Error(`A kérés nem ment ki az átjárón: ${(err && err.message) || err}`); }
  emitState(s);
  const to = setTimeout(() => {
    if (s.state !== 'pending') return;
    s.state = 'denied'; s.error = 'A telefon nem válaszolt (a jóváhagyás elmaradt).';
    S.pending.delete(s.rid);
    emitState(s);
  }, REQUEST_TIMEOUT_MS);
  if (to.unref) to.unref();
  return { ok: true, session: publicSession(s) };
}
/* Parancs küldése a telefonnak, a válaszra várva. */
function sendCmd(deviceId, sid, cmd, { timeout = CMD_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const s = [...S.sessions.values()].find((x) => x.sid === sid && x.state === 'granted') || [...S.sessions.values()].find((x) => x.deviceId === deviceId && x.state === 'granted');
    if (!s) return reject(new Error('Nincs engedélyezett vezérlés ehhez a telefonhoz. Indíts vezérlést, és a telefonon hagyd jóvá.'));
    const dev = findDevice(s.deviceId);
    if (!dev) return reject(new Error('A telefon nincs párosítva.'));
    const cid = ++S.cidSeq;
    const timer = setTimeout(() => { s.cmds.delete(cid); reject(new Error('A telefon nem válaszolt a műveletre (időtúllépés).')); }, Math.max(3000, Number(timeout) || CMD_TIMEOUT_MS));
    if (timer.unref) timer.unref();
    s.cmds.set(cid, { resolve, reject, timer });
    sendEnvelope(dev, { t: 'ctl_cmd', sid: s.sid, cid, cmd: cmd || {} }).catch((err) => {
      clearTimeout(timer); s.cmds.delete(cid);
      reject(new Error(`A parancs nem ment ki az átjárón: ${(err && err.message) || err}`));
    });
  });
}
function resolveCmd(s, cid, payload) {
  const p = s.cmds.get(cid);
  if (!p) return;
  clearTimeout(p.timer); s.cmds.delete(cid);
  p.resolve(payload);
}
function endSession(s, reason) {
  if (!s || s.state === 'ended') return;
  s.state = 'ended'; s.error = reason || s.error || '';
  s.frame = null;
  for (const [, p] of s.cmds) { clearTimeout(p.timer); p.reject(new Error(s.error || 'A vezérlés véget ért.')); }
  s.cmds.clear();
  S.sessions.delete(s.sid); S.pending.delete(s.rid);
  emitState(s);
}
/* Bejövő boríték feldolgozása (a telefon üzenete). */
function handleIncoming(dev, msg) {
  if (!msg || typeof msg !== 'object') return;
  const t = String(msg.t || '');
  if (t === 'ctl_grant') {
    const s = S.pending.get(String(msg.rid || ''));
    if (!s) return;
    s.sid = String(msg.sid || sidOf());
    s.state = 'granted'; s.grantedAt = Date.now(); s.error = '';
    S.pending.delete(s.rid); S.sessions.set(s.sid, s);
    emitState(s, { approved: true });
    return;
  }
  if (t === 'ctl_deny') {
    const s = S.pending.get(String(msg.rid || ''));
    if (!s) return;
    s.state = 'denied'; s.error = String(msg.reason || 'A telefon elutasította a vezérlést.');
    S.pending.delete(s.rid);
    emitState(s);
    return;
  }
  const s = S.sessions.get(String(msg.sid || ''));
  if (!s) return;
  if (t === 'ctl_res') { resolveCmd(s, Number(msg.cid) || 0, { ok: msg.ok !== false, result: msg.result === undefined ? null : msg.result, error: msg.error ? String(msg.error) : '' }); return; }
  if (t === 'ctl_frame') {
    const jpeg = String(msg.jpeg || '');
    if (!jpeg) return;
    const w = Number(msg.w) || 0, h = Number(msg.h) || 0;
    s.frame = { jpeg, w, h, sw: Number(msg.sw || msg.screenW) || w, sh: Number(msg.sh || msg.screenH) || h, ts: Number(msg.ts) || Date.now() };
    try { S.ctx.emit('remote:ctl', { ok: true, type: 'frame', deviceId: s.deviceId, sid: s.sid, ts: s.frame.ts }); } catch (_) { /* ignore */ }
    return;
  }
  if (t === 'ctl_end') { endSession(s, String(msg.reason || 'A telefon befejezte a vezérlést.')); return; }
}
/* A telefon → laptop irány ('f') lekérdezése; a remote.js pollDevice hívja minden körben. */
async function pollDevice(dev, rs) {
  if (!S.client) return;
  const room = relay.roomOf(dev.secret);
  const docs = await S.client.list(room, 'f', { orderBy: 'seq', pageSize: 20 });
  if (docs.length) {
    const { envelopes, incomplete } = relay.collectEnvelopes(docs, dev.secret);
    const now = Date.now();
    for (const inc of incomplete) if (now - Number(inc.at || now) > OLD_DOC_MS) await deleteDocs(room, 'f', inc.docs);
    for (const env of envelopes) {
      await deleteDocs(room, 'f', env.docs);
      if (env.error) continue;
      try { handleIncoming(dev, env.obj); } catch (_) { /* ignore */ }
      if (rs) rs.lastTrafficAt = Date.now();
    }
  }
  // Régi, elhagyott borítékok takarítása (ha a telefon nem törölte).
  if (rs && Date.now() - (rs.lastCtlCleanup || 0) > 60000) {
    rs.lastCtlCleanup = Date.now();
    for (const dir of ['k', 'f']) {
      try {
        const old = await S.client.list(room, dir, { orderBy: 'at', pageSize: 50 });
        const ids = old.filter((d) => Number(d.at || 0) < Date.now() - OLD_DOC_MS).map((d) => d._id);
        if (ids.length) await deleteDocs(room, dir, ids);
      } catch (_) { /* ignore */ }
    }
  }
  // Lejárt kocka: a felület ne mutasson örökös régi képet.
  for (const s of S.sessions.values()) if (s.frame && Date.now() - s.frame.ts > FRAME_TTL_MS) s.frame = null;
}
async function deleteDocs(room, dir, ids) {
  for (const id of ids || []) { try { await S.client.remove(room, dir, id); } catch (_) { /* ignore */ } }
}
/* A legfrissebb képernyőkép-kocka (base64 JPEG + méretek) a vezérlő felületnek. */
function frame(deviceId) {
  const s = [...S.sessions.values()].find((x) => x.deviceId === deviceId && x.state === 'granted');
  if (!s || !s.frame) return { ok: false, session: publicSession(s || [...S.sessions.values()].find((x) => x.deviceId === deviceId) || null) };
  return { ok: true, jpeg: s.frame.jpeg, w: s.frame.w, h: s.frame.h, sw: s.frame.sw, sh: s.frame.sh, ts: s.frame.ts, sid: s.sid };
}
/* Vezérlés leállítása (a felhasználó vagy az AI kéri). */
async function stop(deviceId) {
  let n = 0;
  for (const s of [...S.sessions.values(), ...S.pending.values()]) {
    if (deviceId && s.deviceId !== deviceId) continue;
    n++;
    if (s.sid) {
      const dev = findDevice(s.deviceId);
      if (dev) { try { await sendEnvelope(dev, { t: 'ctl_end', sid: s.sid }); } catch (_) { /* best effort */ } }
    }
    endSession(s, 'A vezérlést leállítottad.');
  }
  return { ok: true, stopped: n };
}
function status(deviceId) {
  const all = [...S.sessions.values(), ...S.pending.values()].filter((s) => !deviceId || s.deviceId === deviceId);
  return all.map(publicSession);
}
function active(deviceId) {
  const s = [...S.sessions.values()].find((x) => x.deviceId === deviceId && x.state === 'granted');
  return s ? publicSession(s) : null;
}

module.exports = { init, request, sendCmd, handleIncoming, pollDevice, frame, stop, status, active, publicSession, _state: S };
