'use strict';
/* Statisztika panel – valós, helyi adatokból (beszélgetések, ügynökök, MCP, tudásbázis, csatornák, ütemezett feladatok). */
function statsView() { return ui.panelViews.stats || null; }
let stLoading = false;

function buildStatsShell(container) {
  container.innerHTML = `
    <div class="st-shell">
      <div class="st-top">
        <div>
          <div class="st-title">Statisztika</div>
          <div class="st-sub">Valós számok a gépeden lévő adatokból: mennyit dolgoztak a TreeBit és a TreeByte, mi történt az elmúlt 14 napban, és mi van bekapcsolva. Semmi sem megy ki a gépről.</div>
        </div>
        <button class="btn btn-soft btn-sm" id="stRefresh" title="Újraszámolás">${I('refresh', 13)} Frissítés</button>
      </div>
      <div id="stBody" class="st-body"><div class="st-loading">Statisztika betöltése…</div></div>
    </div>`;
  container.querySelector('#stRefresh').addEventListener('click', () => loadStats(true));
}
function activateStatsForPanel() { loadStats(false); }

async function loadStats(force) {
  const v = statsView(); if (!v) return;
  const body = $('#stBody', v); if (!body) return;
  if (stLoading) return;
  stLoading = true;
  if (force) { const b = $('#stRefresh', v); if (b) b.disabled = true; }
  try {
    const res = await inv('stats:get');
    if (!res || !res.ok) { body.innerHTML = `<div class="st-empty">${I('alert', 18)}<span>${esc((res && res.error) || 'A statisztika nem érhető el.')}</span></div>`; return; }
    renderStats(body, res.stats || {}, Array.isArray(res.others) ? res.others : []);
  } catch (err) {
    body.innerHTML = `<div class="st-empty">${I('alert', 18)}<span>${esc((err && err.message) || 'A statisztika nem érhető el.')}</span></div>`;
  } finally {
    stLoading = false;
    const b = $('#stRefresh', v); if (b) b.disabled = false;
  }
}

function stNum(n) { return Number(n || 0).toLocaleString('hu-HU'); }
function stTime(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' });
}
function renderStats(body, s, others = []) {
  const ag = s.agents || { total: 0, bit: 0, byte: 0 };
  const conv = s.conversations || { total: 0 };
  const msg = s.messages || { total: 0, user: 0, assistant: 0, tool: 0 };
  const tok = s.tokens || { prompt: 0, completion: 0, total: 0 };
  const mcp = s.mcp || { servers: 0, connected: 0, tools: 0 };
  const kb = s.kb || { bases: 0, documents: 0, chunks: 0, chars: 0 };
  const ch = s.channels || { total: 0, enabled: 0, connected: 0, in: 0, out: 0 };
  const sch = s.schedule || { tasks: 0, enabled: 0, runs: 0 };
  const nt = s.notes || { notes: 0, folders: 0 };
  const co = s.collab || { tasks: 0, pages: 0, done: 0 };
  const cards = [
    { icon: 'users', label: 'Ügynökök', value: stNum(ag.total), sub: `${stNum(ag.bit)} TreeBit · ${stNum(ag.byte)} TreeByte${s.groups ? ` · ${stNum(s.groups)} csapat` : ''}` },
    { icon: 'bot', label: 'Beszélgetések', value: stNum(conv.total), sub: 'összes beszélgetés' },
    { icon: 'send', label: 'Üzenetek', value: stNum(msg.total), sub: `${stNum(msg.user)} tőled · ${stNum(msg.assistant)} válasz · ${stNum(msg.tool)} eszköz` },
    { icon: 'terminal', label: 'Eszközhívások', value: stNum(s.toolCalls), sub: 'fájl, web, böngésző, futtatás…' },
    { icon: 'cpu', label: 'Becsült token', value: stNum(tok.total), sub: `${stNum(tok.prompt)} be · ${stNum(tok.completion)} ki (kb. számítás)` },
    { icon: 'plug', label: 'MCP szerverek', value: `${stNum(mcp.connected)} / ${stNum(mcp.servers)}`, sub: `${stNum(mcp.tools)} elérhető eszköz` },
    { icon: 'book', label: 'Tudásbázis', value: stNum(kb.documents), sub: `${stNum(kb.bases)} bázis · ${stNum(kb.chunks)} darab · ${stNum(kb.chars)} karakter` },
    { icon: 'link', label: 'Csatornák', value: `${stNum(ch.enabled)} / ${stNum(ch.total)}`, sub: `${stNum(ch.connected)} fut · ${stNum(ch.in)} be · ${stNum(ch.out)} ki üzenet` },
    { icon: 'clock', label: 'Ütemezett feladatok', value: `${stNum(sch.enabled)} / ${stNum(sch.tasks)}`, sub: `${stNum(sch.runs)} eddigi futás` },
    { icon: 'note', label: 'Jegyzetek és feladatok', value: stNum(nt.notes + co.tasks), sub: `${stNum(nt.notes)} jegyzet · ${stNum(co.tasks)} feladat (${stNum(co.done)} kész) · ${stNum(co.pages)} wiki oldal` }
  ];
  const daily = Array.isArray(s.daily) ? s.daily : [];
  const maxMsg = Math.max(1, ...daily.map((d) => d.messages || 0));
  const bars = daily.map((d) => {
    const h = Math.max(2, Math.round(((d.messages || 0) / maxMsg) * 100));
    return `<div class="st-bar-col" title="${esc(`${d.date}: ${d.messages} üzenet, ${d.toolCalls} eszközhívás, ~${d.tokens} token`)}">
      <div class="st-bar-val">${d.messages ? stNum(d.messages) : ''}</div>
      <div class="st-bar-track"><div class="st-bar ${d.messages ? '' : 'zero'}" style="height:${d.messages ? h : 2}%"></div></div>
      <div class="st-bar-lbl">${esc(d.label || '')}</div>
    </div>`;
  }).join('');
  const per = Array.isArray(s.perAgent) ? s.perAgent : [];
  const perRows = per.length ? per.map((a) => `<div class="st-agent-row">
      <span class="st-agent-name"><span class="st-agent-emoji">${esc(a.emoji || (a.kind === 'byte' ? '🦉' : '🌿'))}</span><span class="st-agent-label">${esc(a.name || '—')}</span><span class="meta-tag">${a.kind === 'byte' ? 'TreeByte' : 'TreeBit'}</span></span>
      <span class="st-agent-nums"><span title="Beszélgetések">${stNum(a.conversations)} beszélgetés</span><span title="Üzenetek">${stNum(a.messages)} üzenet</span><span title="Eszközhívások">${stNum(a.toolCalls)} eszköz</span><span title="Becsült token">~${stNum(a.tokens)} token</span></span>
    </div>`).join('') : `<div class="st-empty">Még nincs ügynök – hozz létre egy TreeBit vagy TreeByte ügynököt.</div>`;
  /* 0.5.1: a másik eszköz (pl. a telefon) saját statisztikája – eszközönként külön, nem összeadva. */
  const otherRows = (Array.isArray(others) ? others : []).map((o) => {
    const om = o.messages || {}; const ot = o.tokens || {};
    const dev = o.device === 'android' ? 'Android telefon' : (o.device === 'desktop' ? 'Laptop' : (o.device || 'Más eszköz'));
    const when = o.at || (o.updatedAt ? new Date(Number(o.updatedAt)).toISOString() : '');
    const cost = o.cost && Number(o.cost.spentUsd) > 0 ? `<span title="Becsült havi költség ezen az eszközön">${Number(o.cost.spentUsd).toFixed(2)} USD</span>` : '';
    return `<div class="st-agent-row">
      <span class="st-agent-name"><span class="st-agent-emoji">${o.device === 'android' ? '📱' : '💻'}</span><span class="st-agent-label">${esc(dev)}</span><span class="meta-tag">${esc(stTime(when) || '')}</span></span>
      <span class="st-agent-nums"><span title="Üzenetek">${stNum(om.total)} üzenet</span><span title="Becsült token">~${stNum(ot.total)} token</span><span title="Eszközhívások">${stNum(o.toolCalls)} eszköz</span>${cost}</span>
    </div>`;
  }).join('');
  const othersHtml = otherRows ? `<div class="st-section-title">Más eszközök</div>
    <div class="st-agents">${otherRows}</div>
    <div class="st-chart-note">A másik eszköz saját jelentése (ugyanazzal a szinkronkóddal, titkosítva érkezik). A szinkronizált beszélgetések miatt a két eszköz számait nem adjuk össze: mindegyik a sajátját mutatja.</div>` : '';
  body.innerHTML = `
    <div class="st-cards">${cards.map((c) => `<div class="st-card"><div class="st-card-head">${I(c.icon, 14)}<span>${esc(c.label)}</span></div><div class="st-card-val">${esc(c.value)}</div><div class="st-card-sub">${esc(c.sub)}</div></div>`).join('')}</div>
    <div class="st-section-title">Elmúlt 14 nap</div>
    <div class="st-chart" id="stChart">${bars || '<div class="st-empty">Nincs elég adat.</div>'}</div>
    <div class="st-chart-note">Az oszlopok az aznapi üzenetek számát mutatják (a lépték a legforgalmasabb naphoz igazodik). A token becsült érték (kb. 4 karakter / token).</div>
    <div class="st-section-title">Ügynökönként (a 8 legaktívabb)</div>
    <div class="st-agents">${perRows}</div>
    ${othersHtml}
    <div class="st-foot">Utolsó frissítés: ${esc(stTime(s.generatedAt))}</div>`;
}
window.__statsRefresh = () => { if (state.panel.open && state.panel.tab === 'stats') loadStats(true); };
