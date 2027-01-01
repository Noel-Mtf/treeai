'use strict';
/* TreeAI 0.6.1 – TreeSlides telefonos távvezérlő (LAN).
 * A laptopon futó lejátszó elindít egy kis HTTP kiszolgálót a helyi hálózaton; a telefon böngészőjében
 * megnyitott oldal (tokenes cím) látja az aktuális és a következő diát, az előadói jegyzetet, és lépteti a diákat.
 * A laptop a főfolyamattal IPC-n beszél (sync: állapot feltöltése, poll: a telefon parancsainak lekérése). */

const http = require('http');
const os = require('os');
const crypto = require('crypto');

const S = { server: null, token: '', port: 0, state: { index: 0, total: 0, title: '', cur: { title: '', notes: '' }, next: { title: '', notes: '' } }, cmd: null, seq: 0, lastSeen: 0 };

function lanAddresses() {
  const out = [];
  try {
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      for (const a of ifs[name] || []) {
        if (a && a.family === 'IPv4' && !a.internal) out.push(a.address);
      }
    }
  } catch (_) { /* ignore */ }
  return out;
}

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function pageHtml(token) {
  return `<!doctype html><html lang="hu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>TreeAI – előadás távvezérlő</title>
<style>
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#0b0f0d;color:#eaf5ee;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:560px;margin:0 auto;padding:14px 14px 26px}
.top{display:flex;align-items:center;justify-content:space-between;font-size:13px;color:#9fb3a6;margin-bottom:8px}
.card{background:#132019;border:1px solid #22382b;border-radius:14px;padding:12px 14px;margin-bottom:10px}
.lbl{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#7fa58f;margin-bottom:4px}
.cur{font-size:22px;font-weight:800;line-height:1.2}
.next{font-size:16px;font-weight:600;color:#c9dccf}
.notes{white-space:pre-wrap;font-size:15px;line-height:1.45;color:#d8e9dd}
.btns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}
button{appearance:none;border:0;border-radius:14px;padding:20px 10px;font-size:19px;font-weight:800;background:#1f3a2b;color:#eaf5ee;cursor:pointer}
button.next{background:#2f6b4f}button:active{transform:scale(.98)}button:disabled{opacity:.4}
.row{display:flex;gap:8px;align-items:center;justify-content:center;margin-top:8px}
.row button{padding:12px 16px;font-size:15px;font-weight:600;background:#16261d}
.stat{text-align:center;font-size:12px;color:#7f9a8a;margin-top:10px}
</style></head><body><div class="wrap">
<div class="top"><span>TreeAI – előadás</span><span id="st">…</span></div>
<div class="card"><div class="lbl">Aktuális dia</div><div class="cur" id="cur">–</div></div>
<div class="card"><div class="lbl">Következő dia</div><div class="next" id="nxt">–</div></div>
<div class="btns"><button id="prev">◀ Előző</button><button id="next" class="next">Következő ▶</button></div>
<div class="row"><button id="s0">1. dia</button><button id="sEnd">Utolsó dia</button></div>
<div class="card" style="margin-top:12px"><div class="lbl">Előadói jegyzet</div><div class="notes" id="notes">–</div></div>
<div class="stat" id="stat"></div>
</div><script>
var T=${JSON.stringify(token)};var last='';
function q(id){return document.getElementById(id)}
function draw(s){q('cur').textContent=(s.index+1)+' / '+s.total+(s.cur&&s.cur.title?' – '+s.cur.title:'');q('nxt').textContent=s.next&&s.next.title?s.next.title:(s.index+1>=s.total?'— (a diasor vége)':'Dia '+(s.index+2));q('notes').textContent=(s.cur&&s.cur.notes)?s.cur.notes:'Ehhez a diához nincs jegyzet.';q('st').textContent=s.clients>0?'élő':'várakozás…';q('prev').disabled=s.index<=0;q('next').disabled=s.index+1>=s.total}
function poll(){fetch('/state?t='+T,{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){draw(s);q('stat').textContent='Utolsó kapcsolat: '+new Date().toLocaleTimeString('hu-HU')}).catch(function(){q('st').textContent='nincs kapcsolat'})}
function cmd(c){fetch('/cmd?t='+T,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(c)}).then(function(r){return r.json()}).then(draw).catch(function(){q('st').textContent='nincs kapcsolat'})}
q('prev').onclick=function(){cmd({type:'prev'})};q('next').onclick=function(){cmd({type:'next'})};
q('s0').onclick=function(){cmd({type:'goto',i:0})};q('sEnd').onclick=function(){cmd({type:'goto',i:9999})};
document.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' '){cmd({type:'next'})}else if(e.key==='ArrowLeft'){cmd({type:'prev'})}});
poll();setInterval(poll,700);
</script></body></html>`;
}

function json(res, code, obj) {
  try { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); } catch (_) { /* ignore */ }
}

function handle(req, res) {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    const t = u.searchParams.get('t') || '';
    if (u.pathname === '/' || u.pathname === '/index.html') {
      if (t !== S.token) { res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1>TreeAI távvezérlő</h1><p>Érvénytelen vagy lejárt hozzáférés. Olvasd be újra a QR-kódot a laptopon.</p>'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(pageHtml(S.token)); return;
    }
    if (t !== S.token) { json(res, 403, { ok: false, error: 'Érvénytelen token.' }); return; }
    if (u.pathname === '/state' && req.method === 'GET') {
      S.lastSeen = Date.now();
      json(res, 200, { ok: true, index: S.state.index, total: S.state.total, title: S.state.title, cur: S.state.cur, next: S.state.next, clients: 1, seq: S.seq });
      return;
    }
    if (u.pathname === '/cmd' && req.method === 'POST') {
      let body = ''; req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let c = {}; try { c = JSON.parse(body || '{}'); } catch (_) { c = {}; }
        const type = ['next', 'prev', 'goto'].includes(c.type) ? c.type : '';
        if (type) { S.cmd = { type, i: Number(c.i) || 0, seq: ++S.seq, at: Date.now() }; }
        json(res, 200, { ok: true, index: S.state.index, total: S.state.total, title: S.state.title, cur: S.state.cur, next: S.state.next, clients: 1, seq: S.seq });
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Nincs ilyen oldal.');
  } catch (_) { try { res.writeHead(500); res.end(); } catch (__) { /* ignore */ } }
}

function start(opts = {}) {
  return new Promise((resolve) => {
    try {
      if (S.server) { try { S.server.close(); } catch (_) { /* ignore */ } S.server = null; }
      S.token = crypto.randomBytes(12).toString('hex');
      S.seq = 0; S.cmd = null; S.lastSeen = Date.now();
      S.state = { index: Math.max(0, Number(opts.index) || 0), total: Math.max(0, Number(opts.total) || 0), title: String(opts.title || ''), cur: opts.cur || { title: '', notes: '' }, next: opts.next || { title: '', notes: '' } };
      const srv = http.createServer(handle);
      srv.on('error', (err) => { S.server = null; resolve({ ok: false, error: 'A távvezérlő kiszolgáló nem indult el: ' + (err && err.message ? err.message : 'hálózati hiba') }); });
      srv.listen(0, '0.0.0.0', () => {
        S.server = srv; S.port = srv.address().port;
        const pathq = `/?t=${S.token}`;
        const urls = lanAddresses().map((ip) => `http://${ip}:${S.port}${pathq}`);
        const local = `http://127.0.0.1:${S.port}${pathq}`;
        resolve({ ok: true, port: S.port, token: S.token, url: urls[0] || local, urls, local });
      });
    } catch (err) { resolve({ ok: false, error: 'A távvezérlő nem indítható: ' + (err && err.message ? err.message : 'hiba') }); }
  });
}

function sync(st = {}) {
  if (!S.server) return { ok: false, error: 'A távvezérlő nincs bekapcsolva.' };
  if (st.total != null) S.state.total = Math.max(0, Number(st.total) || 0);
  if (st.index != null) S.state.index = Math.max(0, Number(st.index) || 0);
  if (st.title != null) S.state.title = String(st.title || '');
  if (st.cur) S.state.cur = { title: String((st.cur && st.cur.title) || ''), notes: String((st.cur && st.cur.notes) || '').slice(0, 4000) };
  if (st.next) S.state.next = { title: String((st.next && st.next.title) || ''), notes: String((st.next && st.next.notes) || '').slice(0, 4000) };
  return { ok: true, seq: S.seq };
}

function poll() {
  if (!S.server) return { ok: false, error: 'A távvezérlő nincs bekapcsolva.', cmd: null };
  let cmd = null;
  if (S.cmd && Date.now() - S.cmd.at < 15000) cmd = { type: S.cmd.type, i: S.cmd.i, seq: S.cmd.seq };
  S.cmd = null;
  return { ok: true, cmd, seq: S.seq, clients: S.lastSeen && Date.now() - S.lastSeen < 5000 ? 1 : 0, index: S.state.index, total: S.state.total };
}

function stop() {
  if (S.server) { try { S.server.close(); } catch (_) { /* ignore */ } }
  S.server = null; S.cmd = null; S.token = '';
  return { ok: true };
}

function info() {
  if (!S.server) return { ok: false, running: false };
  return { ok: true, running: true, port: S.port, urls: lanAddresses().map((ip) => `http://${ip}:${S.port}/?t=${S.token}`), clients: S.lastSeen && Date.now() - S.lastSeen < 5000 ? 1 : 0 };
}

module.exports = { start, sync, poll, stop, info, lanAddresses };
