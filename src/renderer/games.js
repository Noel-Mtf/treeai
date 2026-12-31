'use strict';
/* 0.4.3 – Játékok (játékstúdió) panel.
 * Szakaszok: „Új létrehozás” (a leírt ötlet promptként az éppen nyitott chat beírómezőjébe kerül),
 * „Kész sablonok” (egy kattintásra azonnal játszható játék: 2D és 3D sablonok), „Inspiráció” (ötletek,
 * kattintásra a beírómezőbe), „Játékaim” (borítóképpel, indítás, AI módosítás, újraépítés, közzététel a
 * WebPages alá, visszavonás, megosztás linkkel és QR-kóddal, mappa, törlés).
 * A játékok a <dataDir>/games/<gameId>/ munkamappákban vannak (index.html, 3D-nél three.min.js).
 * A közzétett játék a https://treeai-app.web.app/pages/<pageId> címen érhető el (a WebPages
 * mechanizmusával, kind:'game' jelöléssel – így az Android app a Játékok listában mutatja). */

const GAMES_UI = { games: [], templates: [], root: '', siteBase: 'https://treeai-app.web.app', pagesRoute: '/pages/', loaded: false, busy: {}, qr: null, error: '', idea: '', title: '', tplBusy: {} };

const GAME_IDEAS = [
  { emoji: '🚀', title: 'Űrhajós lövöldözés', text: 'Egy szép, neonos űrhajós lövöldözés: a játékos űrhajója a képernyő alján mozog, hulló meteorokat és ellenséges hajókat lő, csillagok és részecskék hullanak, van pajzs, három élet, szintek és rekord. Legyenek WebAudio hangok, szünet és mobilos érintéses irányítás (húzás és lövés gomb).' },
  { emoji: '🏃', title: 'Ugrálós platformer', text: 'Egy színes, ugrálós platformer játék: a karakter platformokon ugrál, érméket gyűjt, ellenségeket kerül vagy tapos le, a célzásnál zászló van, több pálya egymás után. Legyen dupla ugrás, részecskék, hangok, szünet és érintéses gombok.' },
  { emoji: '🐍', title: 'Neon kígyó', text: 'Egy neonfényű kígyós játék: a kígyó almákat és bónuszokat eszik, egyre hosszabb lesz, a fal vagy a saját farka véget vet a játéknak. Legyen szép rács, világító effektek, gyorsulás, rekord és érintéses irányítás (húzás vagy nyilak).' },
  { emoji: '🌆', title: 'Végtelen futás', text: 'Egy naplementés, szintetikus hullámú városban futó játék: a karakter ugrik és guggol, akadályokat kerül, érméket gyűjt, a táv és a sebesség nő, van parallaxis háttér, porfelhő, hangok és érintéses vezérlés.' },
  { emoji: '💎', title: '3D kristálygyűjtő', text: 'Egy háromdimenziós (Three.js) kristálygyűjtő játék: egy világító golyót irányítasz egy sötét, neonfényű arénában, kristályokat gyűjtesz, akadályokat kerülsz, van fény, árnyék, részecskék, szintek, időmérő és rekord. Legyen érintéses joystick és billentyűzet is.' },
  { emoji: '🔮', title: '3D neon akadálypálya', text: 'Egy háromdimenziós (Three.js) végtelen akadálypálya: három sávon száguldasz egy fénygolyóval, sávváltással és ugrással kerülöd az akadályokat, korongokat gyűjtesz, a sebesség nő. Legyen szép neon világítás, részecske robbanás, hangok és érintéses irányítás.' },
  { emoji: '🧱', title: 'Téglatörő', text: 'Egy klasszikus téglatörő játék modern grafikával: az ütővel pattintod a labdát, a téglák színesek és néha bónuszt adnak, több szint, részecske robbanás, hangok, rekord és érintéses irányítás.' },
  { emoji: '🧩', title: 'Memóriajáték', text: 'Egy szép memóriajáték: kártyák fordulnak meg, párokat kell találni, van időmérő, lépésszámláló, nehézségi szintek (4x4, 6x6), animációk, hangok és rekord.' }
];

function gamesView() { return ui.panelViews.games || null; }

function gamesPromptText(idea, title) {
  const t = String(title || '').trim();
  const d = String(idea || '').trim();
  const parts = ['Készíts egy böngészős játékot a Játékok stúdióval.'];
  if (t) parts.push(`A játék neve: „${t}”.`);
  if (d) parts.push(`A kérés: ${d}`);
  parts.push('A create_game eszközzel készítsd el a játékot (teljes, önálló HTML-lel, vagy ha van hozzá illő kész sablon, azzal), majd a preview_game eszközzel indítsd el az előnézetet, hogy kipróbálhassam. Legyen szép a grafika, legyenek hangok, pontszám, rekord, szünet és érintéses vezérlés is. A végén a publish_game eszközzel tedd közzé, és add meg a nyilvános címet.');
  return parts.join(' ');
}

/* A prompt beírása az éppen megnyitott chat beírómezőjébe (vagy azonnali elküldés). */
function gamesPutPrompt(text, { send = false } = {}) {
  const t = String(text || '').trim();
  if (!t) { toast('Előbb írd le, milyen játékot szeretnél.', 'error'); return; }
  const convId = state.convId;
  if (!convId || !state.conversation) { toast('Előbb nyiss meg egy beszélgetést.', 'error'); return; }
  const prev = ui.drafts.get(convId) || '';
  if (send) {
    if (typeof sendCurrentText !== 'function') { toast('Most nem küldhető el az üzenet.', 'error'); return; }
    Promise.resolve(sendCurrentText(t)).then(() => {
      if (prev && !ui.drafts.get(convId)) {
        ui.drafts.set(convId, prev);
        if (state.convId === convId && typeof renderComposer === 'function') renderComposer();
      }
    }).catch(() => {});
    toast('A kérés elküldve a chatnek – az AI építi a játékot.', 'ok');
    return;
  }
  const draft = (prev ? prev.replace(/\s+$/, '') + '\n\n' : '') + t;
  ui.drafts.set(convId, draft);
  if (typeof renderComposer === 'function') renderComposer();
  const ta = $('#composerInput');
  if (ta) {
    ta.value = draft;
    try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) { /* ignore */ }
  }
  if (typeof autosizeComposer === 'function') autosizeComposer();
  if (typeof updateSendBtn === 'function') updateSendBtn();
  if (typeof updateTokenEst === 'function') updateTokenEst();
  toast('A prompt bekerült a chat beírómezőjébe – elküldheted az Enterrel.', 'ok');
}

function buildGamesShell(container) {
  container.innerHTML = `
    <div class="games-shell">
      <div class="games-head">
        <div class="games-head-text">
          <div class="games-title">${I('game', 15)} Játékok – játékstúdió</div>
          <div class="games-sub">Az AI valódi, böngészőben futó HTML5 játékot épít a gépeden egy munkamappába – 2D-ben (canvas) vagy 3D-ben (Three.js), szép grafikával, hangokkal, pontszámmal és érintéses vezérléssel. Azonnal kipróbálhatod, és egy kattintással közzéteheted a <b>treeai-app.web.app/pages/…</b> címen (mobilon is játszható).</div>
        </div>
      </div>
      <div class="games-new">
        <div class="games-sec-title">${I('sparkles', 13)} Új létrehozás</div>
        <textarea id="gmIdea" class="input games-idea" rows="3" placeholder="Írd le, milyen játékot szeretnél… pl. „Neon űrhajós lövöldözés meteorokkal, pajzzsal és rekorddal.”"></textarea>
        <div class="games-new-row">
          <input id="gmTitle" class="input games-title-input" type="text" placeholder="A játék neve (opcionális)" autocomplete="off">
          <button class="btn btn-primary btn-sm" id="gmCreateBtn" title="A prompt bekerül az éppen megnyitott chat beírómezőjébe">${I('send', 13)} Beírás a chatbe</button>
          <button class="btn btn-soft btn-sm" id="gmCreateSend" title="Azonnal elküldi a most nyitott chatnek">Küldés most</button>
        </div>
        <div class="games-new-hint">A gomb az éppen megnyitott chat beírómezőjébe teszi a promptot – elküldés előtt még módosíthatod. A chatből is indítható: elég annyit írni, hogy „Készíts egy játékot…”. Ha nincs kedved várni, alább a kész sablonokból egy kattintással azonnal játszható játék készül.</div>
      </div>
      <div class="games-templates">
        <div class="games-sec-title">${I('game', 13)} Kész sablonok <span class="games-sec-hint">kattints – azonnal elkészül és játszható</span></div>
        <div id="gmTemplates" class="games-tpl-grid"></div>
      </div>
      <div class="games-ideas">
        <div class="games-sec-title">${I('star', 13)} Inspiráció <span class="games-sec-hint">kattints egy ötletre – bekerül a fenti mezőbe</span></div>
        <div class="games-idea-grid">
          ${GAME_IDEAS.map((it, i) => `<button type="button" class="games-idea-card" data-gm-idea="${i}" title="${esc(it.text)}">
            <span class="games-idea-emoji">${esc(it.emoji)}</span>
            <span class="games-idea-name">${esc(it.title)}</span>
          </button>`).join('')}
        </div>
      </div>
      <div class="games-list-sec">
        <div class="games-sec-title">${I('layers', 13)} Játékaim <span class="games-count" id="gmCount"></span></div>
        <div id="gmList" class="games-list"></div>
      </div>
    </div>`;

  const v = container;
  const idea = v.querySelector('#gmIdea');
  const title = v.querySelector('#gmTitle');
  idea.value = GAMES_UI.idea || '';
  title.value = GAMES_UI.title || '';
  idea.addEventListener('input', () => { GAMES_UI.idea = idea.value; });
  title.addEventListener('input', () => { GAMES_UI.title = title.value; });
  v.querySelector('#gmCreateBtn').addEventListener('click', () => {
    GAMES_UI.idea = idea.value; GAMES_UI.title = title.value;
    gamesPutPrompt(gamesPromptText(idea.value, title.value), { send: false });
  });
  v.querySelector('#gmCreateSend').addEventListener('click', () => {
    GAMES_UI.idea = idea.value; GAMES_UI.title = title.value;
    gamesPutPrompt(gamesPromptText(idea.value, title.value), { send: true });
  });
  v.addEventListener('click', (e) => {
    const ic = e.target.closest('[data-gm-idea]');
    if (ic) {
      const it = GAME_IDEAS[Number(ic.dataset.gmIdea)];
      if (!it) return;
      GAMES_UI.idea = it.text; GAMES_UI.title = it.title;
      const a = v.querySelector('#gmIdea'); const b = v.querySelector('#gmTitle');
      if (a) { a.value = it.text; a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (_) { /* ignore */ } }
      if (b) b.value = it.title;
      $$('.games-idea-card', v).forEach((el) => el.classList.toggle('active', el === ic));
      return;
    }
    const tpl = e.target.closest('[data-gm-tpl]');
    if (tpl) { createGameFromTemplate(tpl.dataset.gmTpl, tpl); return; }
    const btn = e.target.closest('[data-gm-act]');
    if (btn) { onGamesAction(btn.dataset.gmAct, btn.dataset.id, btn); }
  });
  renderTemplates();
}

/* Kész sablonból azonnali játék: cím a fenti mezőből (ha van), különben a sablon neve. */
async function createGameFromTemplate(tplId, btn) {
  const tpl = (GAMES_UI.templates || []).find((t) => t.id === tplId);
  if (!tpl) return;
  if (GAMES_UI.tplBusy[tplId]) return;
  const v = gamesView();
  const typed = v && v.querySelector('#gmTitle') ? String(v.querySelector('#gmTitle').value || '').trim() : '';
  const title = typed || tpl.title;
  GAMES_UI.tplBusy[tplId] = true;
  if (btn) btn.disabled = true;
  const res = await inv('games:create', { title, template: tplId, description: tpl.desc || '', prompt: typed ? `${title} – ${tpl.title}` : '' });
  delete GAMES_UI.tplBusy[tplId];
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'A játék létrehozása nem sikerült.', 'error'); return; }
  toast(`Elkészült: „${res.game.title}” – a Játék gombbal kipróbálhatod.`, 'ok');
  if (v) {
    const t = v.querySelector('#gmTitle');
    if (t && typed) { t.value = ''; GAMES_UI.title = ''; }
  }
  await refreshGames();
  renderGamesPanel();
  if (state.panel.open && state.panel.tab === 'games') renderPanelHeader();
}

function activateGamesForPanel() {
  refreshGames().then(renderGamesPanel).catch(() => renderGamesPanel());
  renderGamesPanel();
}

async function refreshGames() {
  try {
    const res = await inv('games:state');
    if (res && res.ok) {
      GAMES_UI.games = Array.isArray(res.games) ? res.games : [];
      GAMES_UI.templates = Array.isArray(res.templates) ? res.templates : [];
      GAMES_UI.root = res.root || '';
      GAMES_UI.siteBase = res.siteBase || GAMES_UI.siteBase;
      GAMES_UI.loaded = true;
      GAMES_UI.error = '';
    } else if (res && res.error) {
      GAMES_UI.error = res.error;
    }
  } catch (err) {
    GAMES_UI.error = (err && err.message) || String(err);
  }
  return GAMES_UI.games;
}

function fmtGameBytes(n) {
  const v = Number(n) || 0;
  if (!v) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}
function fmtGameTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}.`;
}
function gameQrSvg(text, size = 168) {
  if (typeof qrcode !== 'function' || !text) return '';
  try {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    const quiet = 2;
    const total = n + quiet * 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="A játék QR-kódja"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#161512"/></svg>`;
  } catch (_) { return ''; }
}

function renderTemplates() {
  const v = gamesView(); if (!v) return;
  const box = v.querySelector('#gmTemplates'); if (!box) return;
  const list = GAMES_UI.templates || [];
  if (!list.length) { box.innerHTML = '<div class="games-tpl-empty">A sablonok betöltése…</div>'; return; }
  box.innerHTML = list.map((t) => {
    const is3d = t.mode === '3d';
    const g1 = esc(t.accent || '#0b1d4d'); const g2 = esc(t.accent2 || '#7ff0ff');
    const busy = !!GAMES_UI.tplBusy[t.id];
    return `<button type="button" class="games-tpl-card${busy ? ' busy' : ''}" data-gm-tpl="${esc(t.id)}" ${busy ? 'disabled' : ''} title="${esc(t.desc || t.title)} – kattints az azonnali létrehozáshoz">
      <span class="games-tpl-art" style="background:linear-gradient(135deg, ${g1}, ${g2})"><span>${esc(t.emoji || '🎮')}</span></span>
      <span class="games-tpl-body">
        <span class="games-tpl-name">${esc(t.title)}</span>
        <span class="games-tpl-desc">${esc(t.desc || '')}</span>
        <span class="games-tpl-tags"><span class="gtag ${is3d ? 'm3d' : 'm2d'}">${is3d ? '3D · Three.js' : '2D · HTML5'}</span><span class="gtag">${esc(t.genre || 'Játék')}</span></span>
      </span>
    </button>`;
  }).join('');
}

function gameCardHtml(g) {
  const busy = !!GAMES_UI.busy[g.id];
  const pub = !!g.published;
  const url = pub ? (g.url || (GAMES_UI.siteBase + GAMES_UI.pagesRoute + (g.pageId || g.id))) : '';
  const is3d = g.mode === '3d';
  const meta = [];
  meta.push(is3d ? '3D · Three.js' : '2D · HTML5');
  if (g.genre) meta.push(g.genre);
  meta.push(pub ? `v${g.version || 1}` : 'piszkozat');
  if (g.template) meta.push(`sablon: ${g.template}`); else if (g.source === 'ai') meta.push('AI-val írt');
  if (g.plays) meta.push(`${g.plays} játék`);
  if (g.size) meta.push(fmtGameBytes(g.size));
  if (g.updatedAt) meta.push(`frissítve ${fmtGameTime(g.updatedAt)}`);
  const qrOpen = GAMES_UI.qr === g.id && pub;
  const cover = g.coverUrl ? `<img class="gcard-cover-img" src="${esc(g.coverUrl)}" alt="" loading="lazy">` : '';
  return `<div class="gcard${pub ? ' published' : ''}${busy ? ' busy' : ''}${g.dirty ? ' dirty' : ''}" data-id="${esc(g.id)}">
    <div class="gcard-cover">
      ${cover}
      <span class="gcard-emoji">${esc(g.emoji || '🎮')}</span>
      <span class="gcard-mode ${is3d ? 'm3d' : 'm2d'}">${is3d ? '3D · Three.js' : '2D · HTML5'}</span>
      <span class="gcard-state ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
    </div>
    <div class="gcard-body">
      <div class="gcard-head">
        <div class="gcard-title">
          <span class="gcard-name">${esc(g.title || 'Névtelen játék')}</span>
          ${g.dirty ? '<span class="gbadge dirty" title="A játék módosult a legutóbbi közzététel óta – újraközzététel ajánlott">változott</span>' : ''}
        </div>
        <div class="gcard-meta"><code>${esc(g.id)}</code>${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}${g.exists === false ? ' · a mappa hiányzik' : ''}</div>
      </div>
      ${g.description ? `<div class="gcard-desc">${esc(g.description)}</div>` : ''}
      ${pub ? `<div class="gcard-url"><a href="${esc(url)}" target="_blank" rel="noreferrer" title="Megnyitás a böngészőben">${esc(url)}</a></div>` : ''}
      ${qrOpen ? `<div class="gcard-qr"><div class="gcard-qr-code">${gameQrSvg(url, 168)}</div><div class="gcard-qr-text"><b>Megosztás QR-kóddal</b><span>Olvasd be telefonnal, és játszhatod a játékot.</span><code>${esc(url)}</code></div></div>` : ''}
      <div class="gcard-actions">
        <button class="btn btn-primary btn-sm" data-gm-act="play" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="A játék indítása a beépített böngészőben (helyi előnézet)">${I('play', 13)} Játék</button>
        <button class="btn btn-soft btn-sm" data-gm-act="ai" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="Az AI átírja a játékot a leírt utasítás szerint">${I('sparkles', 13)} AI módosítás</button>
        <button class="btn btn-soft btn-sm" data-gm-act="rebuild" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="Újraépítés: sablonból újra a címre szabva, AI-val írt játéknál új változat az ötletből">${I('refresh', 13)} Újraépítés</button>
        <button class="btn ${pub ? 'btn-soft' : 'btn-primary'} btn-sm" data-gm-act="publish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="${pub ? 'A mostani játékból új csomag készül, és felülírja a közzétettet' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${I('upload', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}</button>
        ${pub ? `<button class="btn btn-soft btn-sm" data-gm-act="open" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A közzétett játék megnyitása a rendszer böngészőjében">${I('external', 13)} Megnyitás</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-gm-act="unpublish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A játék eltűnik a nyilvános címről, a munkamappa megmarad">Visszavonás</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-gm-act="copy" data-id="${esc(g.id)}" title="A nyilvános link a vágólapra kerül">${I('copy', 13)} Link</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm${qrOpen ? ' active' : ''}" data-gm-act="qr" data-id="${esc(g.id)}" title="Megosztás QR-kóddal">${I('qr', 13)} QR</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-gm-act="folder" data-id="${esc(g.id)}" ${g.exists === false ? 'disabled' : ''} title="A játék munkamappájának megnyitása az Intézőben">${I('folder', 13)} Mappa</button>
        <button class="btn btn-ghost btn-sm danger" data-gm-act="delete" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A játék és a munkamappa törlése">${I('trash', 13)} Törlés</button>
      </div>
    </div>
  </div>`;
}

function renderGamesPanel() {
  const v = gamesView(); if (!v) return;
  renderTemplates();
  const list = v.querySelector('#gmList'); if (!list) return;
  const count = v.querySelector('#gmCount');
  const games = GAMES_UI.games || [];
  if (count) count.textContent = games.length ? `${games.length} játék · ${games.filter((g) => g.published).length} közzétéve` : '';
  if (GAMES_UI.error) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni a játékokat</strong><span>${esc(GAMES_UI.error)}</span><button class="btn btn-soft btn-sm" data-gm-act="reload">Újrapróbálás</button></div>`;
    return;
  }
  if (!games.length) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('game', 26)}</div><strong>Még nincs játékod</strong><span>Válassz egy kész sablont fent (egy kattintással azonnal játszható), vagy írj le egy ötletet – az AI elkészíti a munkamappában, te pedig kipróbálhatod és közzéteheted.</span></div>`;
    return;
  }
  list.innerHTML = games.map(gameCardHtml).join('');
}

async function onGamesAction(act, id, btn) {
  if (act === 'reload') { await refreshGames(); renderGamesPanel(); return; }
  const g = (GAMES_UI.games || []).find((x) => x.id === id);
  if (!g && act !== 'reload') return;
  if (act === 'qr') { GAMES_UI.qr = GAMES_UI.qr === id ? null : id; renderGamesPanel(); return; }
  if (act === 'copy') {
    const url = g.url || (GAMES_UI.siteBase + GAMES_UI.pagesRoute + (g.pageId || g.id));
    const ok = typeof copyText === 'function' ? await copyText(url) : false;
    toast(ok ? `A link a vágólapra került: ${url}` : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
    return;
  }
  if (act === 'open') {
    const res = await inv('games:openUrl', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A játék megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'play') {
    if (btn) btn.disabled = true;
    const res = await inv('games:preview', { id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.url) { toast((res && res.error) || 'A játék nem indult el.', 'error'); return; }
    if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
    else inv('preview:openExternal', { url: res.url });
    refreshGames().then(() => { if (state.panel.open && state.panel.tab === 'games') renderGamesPanel(); }).catch(() => {});
    return;
  }
  if (act === 'folder') {
    const res = await inv('games:openFolder', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A mappa megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'ai') {
    const instruction = await promptDialog({
      title: 'AI módosítás',
      sub: `„${g.title}” – írd le, mit változtasson az AI a játékon`,
      label: 'Utasítás', placeholder: 'pl. „Legyen dupla ugrás és pajzs, és gyorsuljon a játék minden szinten.”',
      confirmLabel: 'Módosítás', multiline: true
    });
    if (!instruction) return;
    GAMES_UI.busy[id] = true; renderGamesPanel();
    const res = await inv('games:aiEdit', { id, instruction });
    delete GAMES_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || 'Az AI nem tudta módosítani a játékot.', 'error');
      renderGamesPanel();
      return;
    }
    toast(res.republished ? 'Az AI átírta a játékot és újraközzétette.' : 'Az AI átírta a játékot – a Játék gombbal próbálhatod ki.', 'ok');
    await refreshGames(); renderGamesPanel();
    if (state.panel.open && state.panel.tab === 'games') renderPanelHeader();
    return;
  }
  if (act === 'rebuild') {
    const ok = await confirmDialog({
      title: 'Játék újraépítése',
      message: g.template
        ? `Újraépíted a(z) „${g.title}” játékot a(z) ${g.template} sablonból? A sablon újra a címre szabva készül el, a mostani játék felülíródik${g.published ? ' és automatikusan újraközzük' : ''}.`
        : `Újraépíted a(z) „${g.title}” játékot? AI-val írt játéknál az ötletből új változat készül (ha van beállított AI szolgáltató), különben a mostani játék marad${g.published ? '; közzétett játéknál újra is közzük' : ''}.`,
      confirmLabel: 'Újraépítés', danger: false
    });
    if (!ok) return;
    GAMES_UI.busy[id] = true; renderGamesPanel();
    const res = await inv('games:rebuild', { id });
    delete GAMES_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'Az újraépítés nem sikerült.', 'error'); renderGamesPanel(); return; }
    if (res.republishError) toast(`Újraépítve, de a közzététel nem sikerült: ${res.republishError}`, 'error');
    else toast(res.republished ? 'Újraépítve és újraközölve.' : 'A játék újraépítve.', 'ok');
    await refreshGames(); renderGamesPanel();
    if (state.panel.open && state.panel.tab === 'games') renderPanelHeader();
    return;
  }
  if (act === 'delete') {
    const ok = await confirmDialog({
      title: 'Játék törlése',
      message: `Biztosan törlöd a(z) „${g.title}” játékot (${g.id})? A játék munkamappája a fájljaival és${g.published ? ' a közzétett változat is' : ' a helyi adatok'} véglegesen törlődnek.`,
      confirmLabel: 'Törlés', danger: true
    });
    if (!ok) return;
    GAMES_UI.busy[id] = true; renderGamesPanel();
    const res = await inv('games:delete', { id });
    delete GAMES_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); renderGamesPanel(); return; }
    if (res.remoteOk === false && res.remoteError) toast(`A helyi játékmappa törölve, de a közzétett változat megmaradt: ${res.remoteError}`, 'error');
    else toast(`A(z) „${g.title}” játék törölve.`, 'ok');
    if (GAMES_UI.qr === id) GAMES_UI.qr = null;
    await refreshGames(); renderGamesPanel();
    if (state.panel.open && state.panel.tab === 'games') renderPanelHeader();
    return;
  }
  if (act === 'publish' || act === 'unpublish') {
    GAMES_UI.busy[id] = true; renderGamesPanel();
    const res = await inv(act === 'publish' ? 'games:publish' : 'games:unpublish', { id });
    delete GAMES_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || (act === 'publish' ? 'A közzététel nem sikerült.' : 'A visszavonás nem sikerült.'), 'error');
      renderGamesPanel();
      return;
    }
    if (act === 'publish') {
      toast(`Közzétéve: ${(res.game && res.game.url) || res.url || ''}`, 'ok');
    } else {
      toast(`A(z) „${g.title}” játék közzététele visszavonva – a munkamappa megmaradt.`, 'ok');
      if (GAMES_UI.qr === id) GAMES_UI.qr = null;
    }
    await refreshGames(); renderGamesPanel();
    if (state.panel.open && state.panel.tab === 'games') renderPanelHeader();
    return;
  }
}

/* A főfolyamatból érkező games:changed esemény (AI-eszköz, újraépítés, közzététel, törlés). */
window.__gamesChanged = () => {
  refreshGames().then(() => {
    if (state.panel.open && state.panel.tab === 'games') { renderGamesPanel(); renderPanelHeader(); }
  }).catch(() => {});
};
