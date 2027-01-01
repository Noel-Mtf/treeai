'use strict';
/* 0.4.6 – TreeApps (app-stúdió) panel.
 * Szakaszok: „Új létrehozás” (leírás + név: „Készítés most” egy kattintással appot készít, „Beírás a
 * chatbe” a nyitott chat beírómezőjébe teszi a promptot, „Küldés most” azonnal elküldi), „Sablonok”
 * (hat kész app-ötlet, egy kattintásra kész), „Inspiráció” (tíz ötlet a mezőbe), „Appjaim” (kártyánként:
 * Megnyitás előnézet, AI módosítás, platformonként Fordítás / Telepítés / Export ZIP, közzététel a
 * WebPages alá, link + QR, mappa, törlés, napló).
 * A projektek a <dataDir>/apps/<id>/ munkamappákban vannak: android/ (Kotlin + Compose + Gradle
 * wrapper), windows/ (Electron + electron-builder portable .exe), ios/ (Expo React Native + EAS +
 * SwiftUI forrás), preview.html (telefonkeretes előnézet és a Windows app ablaka). */

const APPS_UI = {
  projects: [], templates: [], ideas: [], platforms: [], root: '', siteBase: 'https://treeai-app.web.app',
  loaded: false, busy: {}, tplBusy: {}, qr: null, error: '', idea: '', title: '', notice: '', logOpen: {}
};

const APPS_PLAT_EMOJI = { android: '🤖', windows: '🪟', ios: '🍎' };
const APPS_PLAT_INSTALL = { android: 'Telepítés a telefonra', windows: 'Telepítés (EXE)', ios: 'Letöltés' };

/* 0.4.8 – iOS ingyenes útjai: Expo/EAS bejelentkezés, felhőbeli build követése, .ipa letöltés, xtool,
 * Codemagic, GitHub Actions workflow. Csak ingyenes utak; a fizetős Apple Developer Program csak jelzés. */
const IOS_UI = { state: null, loaded: false, open: false, busy: {}, tokenOpen: false, msg: '', msgOk: true };
const APPS_IOS_STATUS = { new: 'várakozik', 'in-queue': 'sorban áll', 'in-progress': 'fut a felhőben', finished: 'kész', errored: 'hiba', canceled: 'megszakítva' };
function appsIosStatusLabel(s) { return APPS_IOS_STATUS[String(s || '')] || String(s || 'várakozás'); }
function iosSetMsg(text, ok = true) { IOS_UI.msg = String(text || ''); IOS_UI.msgOk = !!ok; }
function iosOpenUrl(url) { const u = String(url || '').trim(); if (/^https?:\/\//i.test(u)) inv('app:openExternal', u).catch(() => {}); }

async function refreshIos() {
  try {
    const st = await inv('ios:state');
    if (st && st.ok) { IOS_UI.state = st; IOS_UI.loaded = true; }
    else if (st && st.error) iosSetMsg(st.error, false);
  } catch (err) { /* az iOS panel állapot nélkül is használható */ }
  return IOS_UI.state;
}

function renderAppsIos() {
  const v = appsView(); if (!v) return;
  const box = v.querySelector('#apIos'); if (!box) return;
  const st = IOS_UI.state;
  const ex = (st && st.expo) || {};
  const xt = (st && st.xtool) || {};
  const cm = (st && st.codemagic) || {};
  const paid = (st && st.paid) || { appleDeveloper: 99 };
  const busy = (k) => !!IOS_UI.busy[k];
  const anyBusy = busy('login') || busy('logout') || busy('token') || busy('cm') || busy('state') || busy('xtool');
  const headState = !st
    ? (IOS_UI.loaded ? 'az állapot nem kérdezhető le' : 'állapot betöltése…')
    : `${ex.loggedIn ? `Expo: bejelentkezve${ex.username ? ` (${ex.username})` : ''}` : 'Expo: nincs bejelentkezve'} · xtool: ${xt.installed ? 'telepítve' : 'nincs'} · Codemagic: ${cm.connected ? 'csatlakozva' : (cm.hasToken ? 'token mentve' : 'nincs')}`;
  const srcLabel = ex.source === 'token' ? 'mentett token' : ex.source === 'vault' ? 'mentett token' : ex.source === 'env' ? 'EXPO_TOKEN környezeti változó' : ex.source === 'cli' ? 'böngészős belépés' : '';
  const body = !IOS_UI.open ? '' : `
    <div class="ios-body">
      ${IOS_UI.msg ? `<div class="ios-msg ${IOS_UI.msgOk ? 'ok' : 'err'}">${esc(IOS_UI.msg)}</div>` : ''}
      <div class="ios-grid">
        <div class="ios-card">
          <div class="ios-card-title">${I('sparkles', 13)} 1. Expo/EAS felhőbeli build <span class="ios-free">ingyenes</span></div>
          <div class="ios-state ${ex.loggedIn ? 'ok' : 'need'}">${st ? (ex.loggedIn ? `Bejelentkezve${ex.username ? `: <b>${esc(ex.username)}</b>` : ''}${srcLabel ? ` – ${esc(srcLabel)}` : ''}` : 'Nincs bejelentkezve – ingyenes Expo fiók kell (e-mail vagy GitHub, kártya és telefonszám nélkül)') : 'Betöltés…'}</div>
          <div class="ios-actions">
            <button class="btn btn-primary btn-sm" data-ap-act="iosLogin" ${anyBusy || (st && ex.npx === false) ? 'disabled' : ''} title="A böngészőben megnyílik az expo.dev bejelentkező oldala – lépj be vagy regisztrálj ingyenesen (e-mail vagy GitHub fiókkal), a TreeAI utána automatikusan megjegyzi a belépést">${busy('login') ? 'Böngésző megnyílik…' : 'Bejelentkezés böngészőben'}</button>
            ${ex.loggedIn ? `<button class="btn btn-soft btn-sm" data-ap-act="iosLogout" ${anyBusy ? 'disabled' : ''} title="Kijelentkezés és a tárolt token törlése">Kijelentkezés</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-ap-act="iosTokenToggle" title="Ha inkább kézzel adnád meg az Expo tokent (expo.dev → Settings → Access Tokens)">${IOS_UI.tokenOpen ? 'Token mező elrejtése' : 'Token megadása'}</button>
          </div>
          ${IOS_UI.tokenOpen ? `<div class="ios-token-row">
            <input id="iosToken" class="input ios-token-input" type="password" autocomplete="off" placeholder="Expo token (expo.dev → Settings → Access Tokens)">
            <button class="btn btn-soft btn-sm" data-ap-act="iosTokenSave" ${anyBusy ? 'disabled' : ''} title="A TreeAI ellenőrzi a tokent (eas whoami), és titkosítva tárolja">${busy('token') ? 'Ellenőrzés…' : 'Token mentése'}</button>
          </div>` : ''}
          ${st && ex.npx === false ? '<div class="ios-note err">A böngészős belépéshez Node.js kell (ingyenes: nodejs.org) – addig a tokent sem tudja ellenőrizni a TreeAI.</div>' : ''}
          <div class="ios-note">Havi <b>15 iOS + 15 Android build ingyen</b>, kártya és telefonszám nélkül. A bejelentkezés a böngészőben történik, a munkamenetet a TreeAI titkosítva megőrzi.</div>
          <div class="ios-links">
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(ex.signup || 'https://expo.dev/signup')}" title="Ingyenes Expo fiók regisztráció e-maillel vagy GitHubbal">Nincs fiókod? Regisztráció az expo.dev oldalon</button>
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(ex.tokens || 'https://expo.dev/settings/access-tokens')}" title="Kézi token készítése">Token készítése</button>
          </div>
        </div>
        <div class="ios-card">
          <div class="ios-card-title">${I('smartphone', 13)} 2. xtool – ingyenes Apple ID-val a saját iPhone-ra <span class="ios-free">ingyenes</span></div>
          <div class="ios-state ${xt.installed && xt.ok ? 'ok' : 'need'}">${st ? (xt.installed ? `Telepítve: <code>${esc(xt.path || 'xtool')}</code>${xt.ok ? '' : ' – a futtatás nem sikerült, ellenőrizd a telepítést'}` : 'A gépen nincs xtool (nyílt forráskódú, Mac nélkül: Linux / WSL / Windows)') : 'Betöltés…'}</div>
          <div class="ios-actions">
            <button class="btn ${xt.installed ? 'btn-soft' : 'btn-primary'} btn-sm" data-ap-act="iosXtoolSetup" ${anyBusy ? 'disabled' : ''} title="Terminálablak nyílik az „xtool setup” paranccsal: válaszd az 1: Password módot (ingyenes Apple ID) és add meg az Xcode.xip útvonalát – egyszeri beállítás">${I('settings', 13)} xtool beállítása (Apple ID)</button>
            <button class="btn btn-ghost btn-sm" data-ap-act="iosRefreshState" ${anyBusy ? 'disabled' : ''} title="Az Expo, xtool és Codemagic állapot újraellenőrzése">${I('refresh', 13)} Állapot frissítése</button>
          </div>
          <div class="ios-note">A telepítés az app kártyáján, az iOS sornál: <b>„Telepítés iPhone-ra (xtool)”</b> – USB-n csatlakoztatott iPhone, Trust és Fejlesztői mód kell hozzá. A telepítés <b>7 napig érvényes</b>, utána újra kell telepíteni (a TreeAI emlékeztet).</div>
          <div class="ios-links">
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(xt.site || 'https://xtool.sh')}" title="Az xtool telepítési útmutatója">xtool telepítése (xtool.sh)</button>
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(xt.github || 'https://github.com/xtool-org/xtool/releases')}" title="xtool kiadások (Linux/WSL AppImage)">xtool letöltése (GitHub)</button>
          </div>
        </div>
        <div class="ios-card">
          <div class="ios-card-title">${I('cloud', 13)} 3. Codemagic <span class="ios-free">ingyenes</span></div>
          <div class="ios-state ${cm.connected ? 'ok' : 'need'}">${st ? (cm.connected ? `Csatlakozva – ${cm.count} app a fiókban` : (cm.hasToken ? `A token mentve${cm.error ? ` – ${esc(cm.error)}` : ''}` : 'Nincs csatlakozva – GitHub fiókkal, kártya nélkül, havi 250 ingyenes macOS perc')) : 'Betöltés…'}</div>
          <div class="ios-token-row">
            <input id="iosCmToken" class="input ios-token-input" type="password" autocomplete="off" placeholder="Codemagic API token (codemagic.io → Teams → Integrations → Codemagic API)">
            <button class="btn btn-soft btn-sm" data-ap-act="iosCodemagic" ${anyBusy ? 'disabled' : ''} title="A TreeAI ellenőrzi a tokent a Codemagic API-val, és titkosítva tárolja">${busy('cm') ? 'Ellenőrzés…' : 'Csatlakozás'}</button>
          </div>
          <div class="ios-note">Alternatíva az Expo/EAS mellett: havi 250 ingyenes macOS M2 perc a személyes fiókon. Regisztráció GitHub fiókkal.</div>
          <div class="ios-links">
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(cm.site || 'https://codemagic.io/signup')}" title="Codemagic regisztráció GitHub fiókkal">Regisztráció a codemagic.io oldalon</button>
          </div>
        </div>
        <div class="ios-card">
          <div class="ios-card-title">${I('upload', 13)} 4. GitHub Actions macOS runner <span class="ios-free">ingyenes</span></div>
          <div class="ios-note">Nyilvános repónál ingyenes és korlátlan: aláírás nélküli .ipa készül. Az app kártyáján a <b>„GitHub workflow”</b> gomb elkészíti az <code>ios/.github/workflows/ios-unsigned.yml</code> fájlt és a <code>GITHUB-IOS.md</code> útmutatót. Az aláírás és a telepítés a saját gépen ingyenes Apple ID-val történik (Sideloadly / AltStore / xtool), 7 naponta újraírva, legfeljebb 3 app egyszerre.</div>
          <div class="ios-links">
            <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc((st && st.githubDoc) || 'https://docs.github.com/actions')}" title="GitHub Actions dokumentáció">GitHub Actions útmutató</button>
          </div>
        </div>
      </div>
      <div class="ios-paid">
        <b>Ami fizetős – csak jelzés:</b> Apple Developer Program (${Number(paid.appleDeveloper) || 99} USD/év) kell a TestFlighthez, az App Store-hoz és a 7 napnál hosszabb telepítéshez. A TreeAI soha nem kér kártyaadatot és nem indít fizetős regisztrációt – ha egyszer szeretnéd, a saját Apple fiókodban intézheted.
        <button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc((st && st.appleDev) || 'https://developer.apple.com/programs/')}" title="Apple Developer Program">Apple Developer Program</button>
      </div>
    </div>`;
  box.innerHTML = `<div class="ios-panel${IOS_UI.open ? ' open' : ''}">
      <button type="button" class="ios-head" data-ap-act="iosToggle" aria-expanded="${IOS_UI.open ? 'true' : 'false'}" title="iOS – ingyenes utak: Expo/EAS bejelentkezés, felhőbeli build, .ipa letöltés, xtool, Codemagic, GitHub Actions">
        <span class="ios-head-title">🍎 iOS – ingyenes utak</span>
        <span class="ios-head-state">${esc(headState)}</span>
        <span class="ios-head-caret">${IOS_UI.open ? '▴' : '▾'}</span>
      </button>
      ${body}
    </div>`;
}

function appsView() { return ui.panelViews.apps || null; }
function appsPlatLabel(p) {
  const found = (APPS_UI.platforms || []).find((x) => x.id === p);
  return (found && found.label) || (p === 'android' ? 'Android APK' : p === 'windows' ? 'Windows .exe' : 'iOS (felhő)');
}
function appsSourceLabel(g) {
  if (g.source === 'ai') return 'AI-val írt';
  if (g.source === 'demo') return 'demó (AI nélkül)';
  if (g.template) return `sablon: ${g.template}`;
  return 'saját';
}

function appsPromptText({ idea, title }) {
  const t = String(title || '').trim();
  const d = String(idea || '').trim();
  const parts = ['Készíts egy új appot a TreeApps stúdióval.'];
  if (t) parts.push(`A neve: „${t}”.`);
  if (d) parts.push(`A kérés: ${d}`);
  parts.push('A create_app eszközzel hozd létre a projektet (Android Kotlin/Compose, Windows Electron és iOS Expo forrással együtt), majd a build_app eszközzel fordítsd le Androidra (APK) – ha kell, Windows .exe-re is –, és az install_app eszközzel tedd elérhetővé a telefonomra. A végén add meg, mi készült el, és mit tud az app.');
  return parts.join(' ');
}

/* A prompt beírása az éppen megnyitott chat beírómezőjébe (vagy azonnali elküldés). */
function appsPutPrompt(text, { send = false } = {}) {
  const t = String(text || '').trim();
  if (!t) { toast('Előbb írd le, milyen appot szeretnél.', 'error'); return; }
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
    toast('A kérés elküldve a chatnek – az AI építi az appot.', 'ok');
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

function buildAppsShell(container) {
  container.innerHTML = `
    <div class="games-shell apps-shell">
      <div class="games-head">
        <div class="games-head-text">
          <div class="games-title">${I('puzzle', 15)} TreeApps – app-stúdió</div>
          <div class="games-sub">Írd le, milyen appot szeretnél, és az AI valódi appot készít a gépeden külön munkamappába: <b>Android APK</b> (Kotlin + Compose), <b>Windows .exe</b> (Electron) és <b>iOS</b> app (Expo, a felhőben fordítva – ingyenes Expo/EAS fiókkal –, valamint SwiftUI forrás). A kész app egy kattintással lefordul, a telefonodra kerül a Távoli elérésen át, és ha szeretnéd, közzétehető a <b>treeai-app.web.app/pages/…</b> címen.</div>
        </div>
      </div>
      <div class="games-new apps-new">
        <div class="games-sec-title">${I('sparkles', 13)} Új létrehozás</div>
        <textarea id="apIdea" class="input games-idea" rows="3" placeholder="Írd le, mit tudjon az app… pl. „Szokáskövető: napi szokások pipálása, sorozat számláló, napi emlékeztető” vagy „Kisbolt készletnyilvántartó: termékek, darabszám, alacsony készlet figyelmeztetés”."></textarea>
        <div class="games-new-row">
          <input id="apTitle" class="input games-title-input" type="text" placeholder="Az app neve (opcionális)" autocomplete="off">
        </div>
        <div class="games-new-row">
          <button class="btn btn-primary btn-sm" id="apCreateBtn" title="Azonnal elkészíti az appot (AI-val, vagy demó módban a leírásból felismert sablonnal)">${I('sparkles', 13)} Készítés most</button>
          <button class="btn btn-soft btn-sm" id="apChatBtn" title="A prompt bekerül az éppen megnyitott chat beírómezőjébe">${I('send', 13)} Beírás a chatbe</button>
          <button class="btn btn-soft btn-sm" id="apChatSend" title="Azonnal elküldi a most nyitott chatnek">Küldés most</button>
        </div>
        <div class="games-new-hint">A „Készítés most” egy kattintással elkészíti az app három platformra szóló forrását (Android, Windows, iOS) és az előnézetet – valódi AI szolgáltatónál a modell tervezi meg a képernyőket, demó módban a leírásból felismert témához illő kész app készül. A „Beírás a chatbe” a nyitott chat beírómezőjébe teszi a promptot: ott tovább beszélhetsz róla, és kérhetsz módosítást („legyen benne statisztika képernyő is”). A fordításhoz Android SDK + Java 17 (a TreeAI ezeket a gépen keresi), Windows .exe-hez Node.js, iOS-hez ingyenes Expo/EAS fiók kell.</div>
        <div id="apNotice" class="trd-notice" hidden></div>
      </div>
      <div id="apIos" class="apps-ios"></div>
      <div class="games-templates apps-templates">
        <div class="games-sec-title">${I('puzzle', 13)} Sablonok <span class="games-sec-hint">kattints – azonnal elkészül a forrás és az előnézet</span></div>
        <div id="apTemplates" class="games-tpl-grid"></div>
      </div>
      <div class="games-ideas">
        <div class="games-sec-title">${I('star', 13)} Inspiráció <span class="games-sec-hint">kattints egy ötletre – bekerül a fenti mezőbe</span></div>
        <div id="apIdeas" class="games-idea-grid"></div>
      </div>
      <div class="games-list-sec">
        <div class="games-sec-title">${I('puzzle', 13)} Appjaim <span class="games-count" id="apCount"></span></div>
        <div id="apList" class="games-list"></div>
      </div>
    </div>`;

  const v = container;
  const idea = v.querySelector('#apIdea');
  const title = v.querySelector('#apTitle');
  idea.value = APPS_UI.idea || '';
  title.value = APPS_UI.title || '';
  idea.addEventListener('input', () => { APPS_UI.idea = idea.value; });
  title.addEventListener('input', () => { APPS_UI.title = title.value; });
  v.querySelector('#apCreateBtn').addEventListener('click', () => {
    APPS_UI.idea = idea.value; APPS_UI.title = title.value;
    createAppsNow(v.querySelector('#apCreateBtn'));
  });
  v.querySelector('#apChatBtn').addEventListener('click', () => {
    APPS_UI.idea = idea.value; APPS_UI.title = title.value;
    appsPutPrompt(appsPromptText({ idea: idea.value, title: title.value }), { send: false });
  });
  v.querySelector('#apChatSend').addEventListener('click', () => {
    APPS_UI.idea = idea.value; APPS_UI.title = title.value;
    appsPutPrompt(appsPromptText({ idea: idea.value, title: title.value }), { send: true });
  });
  v.addEventListener('click', (e) => {
    const id = e.target.closest('[data-ap-idea]');
    if (id) {
      const it = (APPS_UI.ideas || [])[Number(id.dataset.apIdea)];
      if (!it) return;
      APPS_UI.idea = it.prompt || it.text || ''; APPS_UI.title = it.title || '';
      const a = v.querySelector('#apIdea'); const b = v.querySelector('#apTitle');
      if (a) { a.value = APPS_UI.idea; a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch (_) { /* ignore */ } }
      if (b) b.value = APPS_UI.title;
      $$('.games-idea-card', v).forEach((el) => el.classList.toggle('active', el === id));
      return;
    }
    const tplBtn = e.target.closest('[data-ap-tpl]');
    if (tplBtn) { createAppsFromTemplate(tplBtn.dataset.apTpl, tplBtn); return; }
    const btn = e.target.closest('[data-ap-act]');
    if (btn) { onAppsAction(btn.dataset.apAct, btn.dataset.id, btn); }
  });
  renderAppsNotice();
  renderAppsIdeas();
  renderAppsTemplates();
  renderAppsIos();
  refreshIos().then(() => renderAppsIos()).catch(() => {});
}

function renderAppsNotice() {
  const v = appsView(); if (!v) return;
  const box = v.querySelector('#apNotice'); if (!box) return;
  if (!APPS_UI.notice) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false;
  box.textContent = APPS_UI.notice;
}

function renderAppsIdeas() {
  const v = appsView(); if (!v) return;
  const box = v.querySelector('#apIdeas'); if (!box) return;
  const list = APPS_UI.ideas || [];
  if (!list.length) { box.innerHTML = '<div class="games-tpl-empty">Az ötletek betöltése…</div>'; return; }
  box.innerHTML = list.map((it, i) => `<button type="button" class="games-idea-card" data-ap-idea="${i}" title="${esc(it.prompt || it.text || '')}">
      <span class="games-idea-emoji">${esc(it.emoji || '✨')}</span>
      <span class="games-idea-name">${esc(it.title || 'Ötlet')}</span>
    </button>`).join('');
}

function renderAppsTemplates() {
  const v = appsView(); if (!v) return;
  const box = v.querySelector('#apTemplates'); if (!box) return;
  const all = APPS_UI.templates || [];
  if (!all.length) { box.innerHTML = '<div class="games-tpl-empty">A sablonok betöltése…</div>'; return; }
  box.innerHTML = all.map((t) => {
    const busy = !!APPS_UI.tplBusy[t.id];
    return `<div class="trd-tpl-wrap">
      <button type="button" class="games-tpl-card${busy ? ' busy' : ''}" data-ap-tpl="${esc(t.id)}" ${busy ? 'disabled' : ''} title="${esc(t.desc || t.title)} – kattints az azonnali létrehozáshoz">
        <span class="games-tpl-art" style="background:linear-gradient(135deg, #1d3a8a, #5aa7ff)"><span>${esc(t.emoji || '📱')}</span></span>
        <span class="games-tpl-body">
          <span class="games-tpl-name">${esc(t.title)}</span>
          <span class="games-tpl-desc">${esc(t.desc || '')}</span>
          <span class="games-tpl-tags"><span class="gtag m3d">Android + Windows + iOS</span></span>
        </span>
      </button>
    </div>`;
  }).join('');
}

async function createAppsFromTemplate(tplId, btn) {
  const tpl = (APPS_UI.templates || []).find((t) => t.id === tplId);
  if (!tpl) return;
  if (APPS_UI.tplBusy[tplId]) return;
  const v = appsView();
  const typed = v && v.querySelector('#apTitle') ? String(v.querySelector('#apTitle').value || '').trim() : '';
  APPS_UI.tplBusy[tplId] = true;
  if (btn) btn.disabled = true;
  renderAppsTemplates();
  const res = await inv('apps:create', { title: typed || '', template: tplId });
  delete APPS_UI.tplBusy[tplId];
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'Az app létrehozása nem sikerült.', 'error'); renderAppsTemplates(); return; }
  toast(`Elkészült: „${res.app.name}” – a Megnyitás gombbal kipróbálhatod.`, 'ok');
  if (v) { const t = v.querySelector('#apTitle'); if (t && typed) { t.value = ''; APPS_UI.title = ''; } }
  await refreshApps();
  renderAppsPanel();
  if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
}

/* „Készítés most”: a megadott leírásból azonnal app készül (AI-val, vagy demó módban sablonból). */
async function createAppsNow(btn) {
  const v = appsView(); if (!v) return;
  const idea = String((v.querySelector('#apIdea') || {}).value || '').trim();
  const title = String((v.querySelector('#apTitle') || {}).value || '').trim();
  if (!idea && !title) { toast('Írd le, milyen appot szeretnél (vagy válassz fent egy kész sablont).', 'error'); return; }
  if (APPS_UI.busy.__create) return;
  APPS_UI.busy.__create = true;
  if (btn) btn.disabled = true;
  const res = await inv('apps:create', { prompt: idea, title: title || (idea ? idea.slice(0, 40) : 'Saját app'), useAI: true });
  delete APPS_UI.busy.__create;
  if (btn) btn.disabled = false;
  if (!res || !res.ok) { toast((res && res.error) || 'Az app létrehozása nem sikerült.', 'error'); return; }
  APPS_UI.notice = res.notice || '';
  renderAppsNotice();
  const a = res.app;
  toast(`Elkészült: „${a.name}” (${(a.screens || []).length} képernyő) – a Megnyitás gombbal kipróbálhatod.`, 'ok');
  if (v) {
    const i = v.querySelector('#apIdea'); const t = v.querySelector('#apTitle');
    if (i) { i.value = ''; APPS_UI.idea = ''; }
    if (t) { t.value = ''; APPS_UI.title = ''; }
  }
  await refreshApps();
  renderAppsPanel();
  if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
}

function activateAppsForPanel() {
  refreshApps().then(renderAppsPanel).catch(() => renderAppsPanel());
  refreshIos().then(() => { if (appsView()) renderAppsIos(); }).catch(() => {});
  renderAppsPanel();
}

async function refreshApps() {
  try {
    const res = await inv('apps:state');
    if (res && res.ok) {
      APPS_UI.projects = Array.isArray(res.projects) ? res.projects : [];
      APPS_UI.templates = Array.isArray(res.templates) ? res.templates : [];
      APPS_UI.ideas = Array.isArray(res.ideas) ? res.ideas : [];
      APPS_UI.platforms = Array.isArray(res.platforms) ? res.platforms : [];
      APPS_UI.root = res.root || '';
      APPS_UI.siteBase = res.siteBase || APPS_UI.siteBase;
      APPS_UI.loaded = true;
      APPS_UI.error = '';
    } else if (res && res.error) {
      APPS_UI.error = res.error;
    }
  } catch (err) {
    APPS_UI.error = (err && err.message) || String(err);
  }
  return APPS_UI.projects;
}

function fmtAppsBytes(n) {
  const v = Number(n) || 0;
  if (!v) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}
function fmtAppsTime(ts) {
  const n = Number(ts) || 0;
  if (!n) return '';
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}.`;
}
function appsQrSvg(text, size = 168) {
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Az app QR-kódja"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#161512"/></svg>`;
  } catch (_) { return ''; }
}

/* Egy platform sora a kártyán: állapot, üzenet, Fordítás / Telepítés / Export gombok. */
function appsPlatRow(g, p) {
  const b = (g.builds && g.builds[p]) || null;
  const art = (g.artifacts && g.artifacts[p]) || null;
  const busy = !!APPS_UI.busy[g.id];
  const hasArt = !!(art && art.artifactPath);
  const label = appsPlatLabel(p);
  let state = 'még nem fordított';
  let cls = 'idle';
  if (b && b.ok) { state = `kész${b.seconds ? ` · ${Math.round(b.seconds)} mp` : ''}`; cls = 'ok'; }
  else if (b && !b.ok && b.needs) { state = `eszköz kell: ${b.needs}`; cls = 'need'; }
  else if (b && !b.ok) { state = 'hiba'; cls = 'err'; }
  const isIos = p === 'ios';
  /* 0.4.8 – iOS: a build a felhőben fut, az állapotát az EAS build:view adja. */
  if (isIos && b && b.buildId) {
    const stt = String(b.status || 'new');
    state = `felhő build: ${appsIosStatusLabel(stt)}${b.profile === 'simulator' ? ' (szimulátor)' : ''}`;
    cls = stt === 'finished' ? 'ok' : (stt === 'errored' || stt === 'canceled') ? 'err' : 'idle';
  }
  if (hasArt) state += ` · ${art.artifact} (${fmtAppsBytes(art.size)})`;
  const msg = b && b.message ? `<div class="apps-plat-msg ${cls}">${esc(b.message)}</div>` : '';
  const iosLink = isIos && b && b.pageUrl
    ? `<div class="apps-plat-links"><button class="apps-link-btn" data-ap-act="iosOpenLink" data-url="${esc(b.pageUrl)}" title="A build oldala az expo.dev oldalon (állapot, napló, letöltés)">${I('external', 12)} Build oldal megnyitása</button>${b.buildId ? ` <code class="apps-build-id">${esc(b.buildId)}</code>` : ''}</div>` : '';
  const gios = (g && g.ios) || {};
  const xtoolInfo = isIos && gios.xtoolAt
    ? (gios.xtoolOk
      ? `<div class="apps-plat-msg ${Number(gios.xtoolDaysLeft) <= 0 ? 'err' : (Number(gios.xtoolDaysLeft) <= 2 ? 'need' : 'ok')}">xtool: telepítve ${esc(fmtAppsTime(gios.xtoolAt))} – ${Number(gios.xtoolDaysLeft) > 0 ? `${Number(gios.xtoolDaysLeft)} nap múlva lejár, utána újra kell telepíteni` : 'a 7 napos érvényesség lejárt, telepítsd újra'}.</div>`
      : `<div class="apps-plat-msg err">xtool: ${esc(gios.xtoolMessage || 'a telepítés nem sikerült')}</div>`)
    : '';
  const logTail = b && b.log && !b.ok ? `<details class="apps-plat-log"><summary>Fordítási napló (utolsó sorok)</summary><pre>${esc(String(b.log).slice(-2500))}</pre></details>` : '';
  const installLabel = APPS_PLAT_INSTALL[p] || 'Telepítés';
  const installTitle = p === 'android'
    ? 'A kész APK a Távoli elérés outboxába kerül – a párosított telefon letölti és telepíti (ha nincs telefon, a mappa nyílik meg)'
    : p === 'windows' ? 'A kész .exe a Távoli elérés outboxába kerül, vagy a mappa nyílik meg' : 'Az iOS build az Expo/EAS oldaláról tölthető le';
  return `<div class="apps-plat apps-plat-${p}${cls === 'ok' ? ' ok' : ''}">
      <div class="apps-plat-head">
        <span class="apps-plat-name">${APPS_PLAT_EMOJI[p] || ''} ${esc(label)}</span>
        <span class="apps-plat-state ${cls}">${esc(state)}</span>
      </div>
      ${msg}${iosLink}${xtoolInfo}${logTail}
      <div class="apps-plat-actions">
        <button class="btn ${hasArt ? 'btn-soft' : 'btn-primary'} btn-sm" data-ap-act="build" data-plat="${p}" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A forrás újraíródik a specből, és lefordul (${esc(label)})${p === 'android' ? ' – Android SDK + Java 17 kell' : p === 'windows' ? ' – Node.js kell' : ' – felhőbeli build az ingyenes Expo/EAS fiókkal (a fenti „iOS – ingyenes utak” kártyán lehet bejelentkezni); eszközre szóló .ipa-hoz Apple Developer fiók kell'}">${I('refresh', 13)} ${b ? 'Újrafordítás' : 'Fordítás'}</button>
        ${isIos ? `<button class="btn btn-soft btn-sm" data-ap-act="iosSimBuild" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="INGYENES szimulátor build Apple fiók nélkül (eas build --profile simulator) – a böngészős iOS szimulátorban próbálható">${I('play', 13)} Szimulátor build (ingyenes)</button>
        ${b && b.buildId ? `<button class="btn btn-soft btn-sm" data-ap-act="iosStatus" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A felhőbeli build állapotának frissítése (eas build:view) – kész, fut, hiba">${I('refresh', 13)} Állapot frissítése</button>` : ''}
        ${b && (b.buildId || b.ipaUrl) ? `<button class="btn btn-soft btn-sm" data-ap-act="iosDownload" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A kész .ipa (vagy szimulátor build) letöltése a projekt ios/build mappájába, a bejelentkezett Expo fiókkal">${I('download', 13)} .ipa letöltése</button>` : ''}
        <button class="btn btn-soft btn-sm" data-ap-act="iosXtool" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="Ingyenes Apple ID-val közvetlen telepítés a csatlakoztatott iPhone-ra (xtool dev a SwiftUI csomagból), 7 naponta újraírva">${I('smartphone', 13)} Telepítés iPhone-ra (xtool)</button>
        <button class="btn btn-ghost btn-sm" data-ap-act="iosGithub" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="GitHub Actions macOS workflow (nyilvános repónál ingyenes, aláírás nélküli .ipa) és GITHUB-IOS.md útmutató az ios mappába">${I('upload', 13)} GitHub workflow</button>` : ''}
        <button class="btn btn-soft btn-sm" data-ap-act="install" data-plat="${p}" data-id="${esc(g.id)}" ${busy || !hasArt ? 'disabled' : ''} title="${esc(installTitle)}">${I('smartphone', 13)} ${esc(installLabel)}</button>
        <button class="btn btn-ghost btn-sm" data-ap-act="export" data-plat="${p}" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="A ${esc(p)} projekt forrása ZIP-ben (node_modules, build mappák nélkül)">${I('download', 13)} Export ZIP</button>
        ${hasArt ? `<button class="btn btn-ghost btn-sm" data-ap-act="openArtifact" data-plat="${p}" data-id="${esc(g.id)}" title="A kész fájl megmutatása a mappájában (Intéző)">${I('folderOpen', 13)} Mutatás</button>` : ''}
      </div>
    </div>`;
}

function appsCardHtml(g) {
  const busy = !!APPS_UI.busy[g.id];
  const pub = !!g.published;
  const url = pub ? (g.url || (APPS_UI.siteBase + '/pages/' + (g.pageId || g.id))) : '';
  const meta = [];
  meta.push(appsSourceLabel(g));
  meta.push(pub ? `v${g.version || 1}` : 'piszkozat');
  meta.push(`${(g.screens || []).length} képernyő`);
  if (g.updatedAt) meta.push(`frissítve ${fmtAppsTime(g.updatedAt)}`);
  const qrOpen = APPS_UI.qr === g.id && pub;
  const g1 = esc(g.accent || '#2563eb');
  const screens = (g.screens || []).map((s) => `<span class="gtag">${esc(s.icon || '•')} ${esc(s.title || '')}</span>`).join('');
  const logOpen = !!APPS_UI.logOpen[g.id];
  const logs = Array.isArray(g.log) ? g.log.slice(-14).reverse() : [];
  return `<div class="gcard apps-card${pub ? ' published' : ''}${busy ? ' busy' : ''}${g.dirty ? ' dirty' : ''}" data-id="${esc(g.id)}">
    <div class="gcard-cover apps-cover" style="background:linear-gradient(135deg, ${g1}, #0f172a)">
      <span class="gcard-emoji">${esc(g.emoji || '📱')}</span>
      <span class="gcard-mode m3d">TreeApp</span>
      <span class="gcard-state ${pub ? 'pub' : 'draft'}">${pub ? 'Közzétéve' : 'Piszkozat'}</span>
    </div>
    <div class="gcard-body">
      <div class="gcard-head">
        <div class="gcard-title">
          <span class="gcard-name">${esc(g.name || 'Névtelen app')}</span>
          ${g.dirty ? '<span class="gbadge dirty" title="Az app módosult a legutóbbi közzététel óta – újraközzététel ajánlott">változott</span>' : ''}
        </div>
        <div class="gcard-meta"><code>${esc(g.id)}</code>${meta.length ? ' · ' + esc(meta.join(' · ')) : ''}${g.exists === false ? ' · a mappa hiányzik' : ''}</div>
      </div>
      ${g.tagline ? `<div class="gcard-desc">${esc(g.tagline)}</div>` : ''}
      ${screens ? `<div class="games-tpl-tags apps-screens">${screens}</div>` : ''}
      ${pub ? `<div class="gcard-url"><a href="${esc(url)}" target="_blank" rel="noreferrer" title="Megnyitás a böngészőben">${esc(url)}</a></div>` : ''}
      ${qrOpen ? `<div class="gcard-qr"><div class="gcard-qr-code">${appsQrSvg(url, 168)}</div><div class="gcard-qr-text"><b>Megosztás QR-kóddal</b><span>Olvasd be telefonnal, és próbáld ki az appot a böngészőben.</span><code>${esc(url)}</code></div></div>` : ''}
      <div class="gcard-actions">
        <button class="btn btn-primary btn-sm" data-ap-act="preview" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="Az app előnézete telefonkeretben (a beépített böngészőben nyílik meg)">${I('play', 13)} Megnyitás</button>
        <button class="btn btn-soft btn-sm" data-ap-act="ai" data-id="${esc(g.id)}" ${busy || g.exists === false ? 'disabled' : ''} title="Az AI módosítja az appot a leírt utasítás szerint (képernyők, mezők, szövegek, színek)">${I('sparkles', 13)} AI módosítás</button>
        <button class="btn ${pub ? 'btn-soft' : 'btn-primary'} btn-sm" data-ap-act="publish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="${pub ? 'A mostani appból új csomag készül, és felülírja a közzétettet' : 'Közzététel a treeai-app.web.app/pages/ címen'}">${I('upload', 13)} ${pub ? 'Újraközzététel' : 'Közzététel'}</button>
        ${pub ? `<button class="btn btn-soft btn-sm" data-ap-act="open" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="A közzétett app megnyitása a rendszer böngészőjében">${I('external', 13)} Megnyitás a weben</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-ap-act="unpublish" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="Az app eltűnik a nyilvános címről, a munkamappa megmarad">Visszavonás</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm" data-ap-act="copy" data-id="${esc(g.id)}" title="A nyilvános link a vágólapra kerül">${I('copy', 13)} Link</button>` : ''}
        ${pub ? `<button class="btn btn-soft btn-sm${qrOpen ? ' active' : ''}" data-ap-act="qr" data-id="${esc(g.id)}" title="Megosztás QR-kóddal">${I('qr', 13)} QR</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-ap-act="folder" data-id="${esc(g.id)}" ${g.exists === false ? 'disabled' : ''} title="Az app munkamappájának megnyitása az Intézőben (android/, windows/, ios/)">${I('folder', 13)} Mappa</button>
        <button class="btn btn-ghost btn-sm${logOpen ? ' active' : ''}" data-ap-act="log" data-id="${esc(g.id)}" title="A stúdió naplója: készítés, fordítások, telepítés, közzététel">${I('tasks', 13)} Napló</button>
        <button class="btn btn-ghost btn-sm danger" data-ap-act="delete" data-id="${esc(g.id)}" ${busy ? 'disabled' : ''} title="Az app és a munkamappa törlése">${I('trash', 13)} Törlés</button>
      </div>
      ${logOpen ? `<div class="apps-log">${logs.length ? logs.map((l) => `<div class="apps-log-line ${esc(l.kind || 'info')}"><span class="apps-log-time">${esc(fmtAppsTime(l.at))}</span>${esc(l.text || '')}</div>`).join('') : '<div class="apps-log-line">Még nincs naplóbejegyzés.</div>'}</div>` : ''}
      <div class="apps-plats">
        ${['android', 'windows', 'ios'].map((p) => appsPlatRow(g, p)).join('')}
      </div>
    </div>
  </div>`;
}

function renderAppsPanel() {
  const v = appsView(); if (!v) return;
  renderAppsNotice();
  renderAppsTemplates();
  renderAppsIdeas();
  renderAppsIos();
  const list = v.querySelector('#apList'); if (!list) return;
  const count = v.querySelector('#apCount');
  const projects = APPS_UI.projects || [];
  if (count) count.textContent = projects.length ? `${projects.length} app · ${projects.filter((g) => g.published).length} közzétéve` : '';
  if (APPS_UI.error) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('alert', 24)}</div><strong>Nem sikerült betölteni az appokat</strong><span>${esc(APPS_UI.error)}</span><button class="btn btn-soft btn-sm" data-ap-act="reload">Újrapróbálás</button></div>`;
    return;
  }
  if (!projects.length) {
    list.innerHTML = `<div class="games-empty"><div class="games-empty-ico">${I('puzzle', 26)}</div><strong>Még nincs TreeAppod</strong><span>Válassz fent egy kész sablont (egy kattintással elkészül az Android, Windows és iOS forrás és az előnézet), vagy írj le egy ötletet – az AI elkészíti a munkamappában, te pedig lefordíthatod, a telefonodra küldheted és közzéteheted.</span></div>`;
    return;
  }
  list.innerHTML = projects.map(appsCardHtml).join('');
}

async function onAppsAction(act, id, btn) {
  if (act === 'reload') { await refreshApps(); renderAppsPanel(); return; }
  /* 0.4.8 – iOS ingyenes utak (a panel tetején, app nélkül) */
  if (act === 'iosToggle') {
    IOS_UI.open = !IOS_UI.open;
    renderAppsIos();
    if (IOS_UI.open) { refreshIos().then(() => renderAppsIos()).catch(() => {}); }
    return;
  }
  if (act === 'iosOpenLink') { iosOpenUrl(btn && btn.dataset ? btn.dataset.url : ''); return; }
  if (act === 'iosRefreshState') {
    IOS_UI.busy.state = true; renderAppsIos();
    await refreshIos();
    IOS_UI.busy.state = false;
    iosSetMsg('Az állapot frissítve.', true);
    renderAppsIos();
    return;
  }
  if (act === 'iosTokenToggle') { IOS_UI.tokenOpen = !IOS_UI.tokenOpen; renderAppsIos(); return; }
  if (act === 'iosLogin') {
    if (IOS_UI.busy.login) return;
    IOS_UI.busy.login = true; iosSetMsg('', true); renderAppsIos();
    toast('A böngészőben megnyílik az Expo bejelentkező oldala – lépj be vagy regisztrálj ingyenesen (e-mail vagy GitHub), majd gyere vissza.', 'info');
    const res = await inv('ios:expoLogin');
    IOS_UI.busy.login = false;
    iosSetMsg((res && (res.message || res.error)) || 'A bejelentkezés nem sikerült.', !!(res && res.ok));
    await refreshIos();
    renderAppsIos();
    if (res && res.ok) toast(res.message || 'Bejelentkeztél az Expo fiókodba.', 'ok');
    return;
  }
  if (act === 'iosLogout') {
    if (IOS_UI.busy.logout) return;
    IOS_UI.busy.logout = true; renderAppsIos();
    const res = await inv('ios:expoLogout');
    IOS_UI.busy.logout = false;
    iosSetMsg((res && (res.message || res.error)) || 'Kijelentkeztél.', !!(res && res.ok));
    await refreshIos();
    renderAppsIos();
    return;
  }
  if (act === 'iosTokenSave') {
    if (IOS_UI.busy.token) return;
    const inp = btn && btn.closest ? btn.closest('.ios-body').querySelector('#iosToken') : null;
    const token = inp ? String(inp.value || '').trim() : '';
    if (!token) { iosSetMsg('Írd be az Expo tokent (expo.dev → Settings → Access Tokens).', false); renderAppsIos(); return; }
    IOS_UI.busy.token = true; renderAppsIos();
    const res = await inv('ios:expoToken', { token });
    IOS_UI.busy.token = false;
    iosSetMsg((res && (res.message || res.error)) || 'A token mentése nem sikerült.', !!(res && res.ok));
    if (res && res.ok) IOS_UI.tokenOpen = false;
    await refreshIos();
    renderAppsIos();
    return;
  }
  if (act === 'iosCodemagic') {
    if (IOS_UI.busy.cm) return;
    const inp = btn && btn.closest ? btn.closest('.ios-card').querySelector('#iosCmToken') : null;
    const token = inp ? String(inp.value || '').trim() : '';
    if (!token) { iosSetMsg('Írd be a Codemagic API tokent (codemagic.io → Teams → Integrations → Codemagic API).', false); renderAppsIos(); return; }
    IOS_UI.busy.cm = true; renderAppsIos();
    const res = await inv('ios:codemagicConnect', { token });
    IOS_UI.busy.cm = false;
    iosSetMsg((res && (res.message || res.error)) || 'A Codemagic nem fogadta el a tokent.', !!(res && res.ok));
    await refreshIos();
    renderAppsIos();
    return;
  }
  if (act === 'iosXtoolSetup') {
    IOS_UI.busy.xtool = true; renderAppsIos();
    const res = await inv('ios:xtoolSetup');
    IOS_UI.busy.xtool = false;
    iosSetMsg((res && (res.message || res.error)) || 'Az xtool beállítása nem indult el.', !!(res && res.ok));
    await refreshIos();
    renderAppsIos();
    return;
  }
  const g = (APPS_UI.projects || []).find((x) => x.id === id);
  if (!g) return;
  const plat = btn && btn.dataset ? (btn.dataset.plat || 'android') : 'android';
  if (act === 'iosSimBuild') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:build', { id, platform: 'ios', profile: 'simulator' });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) toast((res && (res.error || res.message)) || 'A szimulátor build nem indult el.', 'error');
    else toast((res.build && res.build.message) || 'Az ingyenes szimulátor build elindult a felhőben.', 'ok');
    await refreshApps(); renderAppsPanel();
    if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
    return;
  }
  if (act === 'iosStatus') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:iosStatus', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) toast((res && (res.message || res.error)) || 'Az iOS build állapotát most nem sikerült lekérdezni.', 'error');
    else toast(res.message || 'Az iOS build állapota frissítve.', 'ok');
    await refreshApps(); renderAppsPanel();
    return;
  }
  if (act === 'iosDownload') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:iosDownload', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) toast((res && (res.message || res.error)) || 'Az iOS fájl letöltése nem sikerült.', 'error');
    else toast(`${res.message || 'Letöltve.'} – a projekt mappájában: ${res.path || ''}`, 'ok');
    await refreshApps(); renderAppsPanel();
    return;
  }
  if (act === 'iosXtool') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:iosXtool', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) toast((res && (res.message || res.error)) || 'Az xtool telepítés nem sikerült.', 'error');
    else toast(res.message || 'Az app telepítve az iPhone-ra – 7 napig érvényes.', 'ok');
    await refreshApps(); renderAppsPanel();
    return;
  }
  if (act === 'iosGithub') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:iosGithub', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) toast((res && (res.message || res.error)) || 'A GitHub workflow nem készült el.', 'error');
    else toast(res.message || 'Elkészült a GitHub Actions workflow.', 'ok');
    await refreshApps(); renderAppsPanel();
    return;
  }
  if (act === 'log') { APPS_UI.logOpen[id] = !APPS_UI.logOpen[id]; renderAppsPanel(); return; }
  if (act === 'qr') { APPS_UI.qr = APPS_UI.qr === id ? null : id; renderAppsPanel(); return; }
  if (act === 'copy') {
    const url = g.url || (APPS_UI.siteBase + '/pages/' + (g.pageId || g.id));
    const ok = typeof copyText === 'function' ? await copyText(url) : false;
    toast(ok ? `A link a vágólapra került: ${url}` : 'A link másolása nem sikerült.', ok ? 'ok' : 'error');
    return;
  }
  if (act === 'open') {
    const res = await inv('apps:openUrl', { id });
    if (!res || !res.ok) toast((res && res.error) || 'Az app megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'preview') {
    if (btn) btn.disabled = true;
    const res = await inv('apps:preview', { id });
    if (btn) btn.disabled = false;
    if (!res || !res.ok || !res.url) { toast((res && res.error) || 'Az előnézet nem indult el.', 'error'); return; }
    if (typeof openPreviewUrl === 'function') openPreviewUrl(res.url);
    else inv('preview:openExternal', { url: res.url });
    return;
  }
  if (act === 'folder') {
    const res = await inv('apps:openFolder', { id });
    if (!res || !res.ok) toast((res && res.error) || 'A mappa megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'openArtifact') {
    const res = await inv('apps:openArtifact', { id, platform: plat });
    if (!res || !res.ok) toast((res && res.error) || 'A fájl megnyitása nem sikerült.', 'error');
    return;
  }
  if (act === 'export') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:export', { id, platform: plat });
    delete APPS_UI.busy[id];
    renderAppsPanel();
    if (!res || !res.ok) { toast((res && res.error) || 'Az export nem sikerült.', 'error'); return; }
    toast(`Mentve: ${res.path} (${fmtAppsBytes(res.size)})`, 'ok');
    refreshApps().catch(() => {});
    return;
  }
  if (act === 'build') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:build', { id, platform: plat });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) {
      const msg = (res && (res.error || res.message)) || 'A fordítás nem sikerült.';
      toast(res && res.needs ? msg : `A fordítás nem sikerült: ${msg}`, 'error');
    } else {
      const b = res.build || {};
      if (plat === 'ios') toast(b.message || 'Az iOS build elindult a felhőben.', 'ok');
      else toast(`Elkészült: ${b.artifact || res.message || 'kész'}${b.size ? ` (${fmtAppsBytes(b.size)})` : ''}${b.autoFixed ? ' – automatikus javítás után' : ''}`, 'ok');
    }
    await refreshApps(); renderAppsPanel();
    if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
    return;
  }
  if (act === 'install') {
    if (APPS_UI.busy[id]) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:install', { id, platform: plat });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || 'A telepítés nem sikerült.', 'error');
      renderAppsPanel();
      return;
    }
    if (res.method === 'remote') toast(`${res.artifact} elküldve a telefonra (Távoli elérés) – a telefonon letölthető és telepíthető.`, 'ok');
    else toast(`${res.artifact} kész – a mappa megnyílt: ${res.path}`, 'ok');
    await refreshApps(); renderAppsPanel();
    return;
  }
  if (act === 'ai') {
    const instruction = await promptDialog({
      title: 'AI módosítás',
      sub: `„${g.name}” – írd le, mit változtasson az AI az appon (képernyők, mezők, szövegek, színek)`,
      label: 'Utasítás', placeholder: 'pl. „Legyen egy statisztika képernyő is, ami a pipált szokásokat mutatja.”',
      confirmLabel: 'Módosítás', multiline: true
    });
    if (!instruction) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:aiEdit', { id, instruction });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || 'Az AI nem tudta módosítani az appot.', 'error');
      renderAppsPanel();
      return;
    }
    APPS_UI.notice = res.notice || '';
    renderAppsNotice();
    toast('Az AI módosította az appot – a Megnyitás gombbal kipróbálhatod' + (res.app && res.app.published ? ' (a közzétett változat még a régi: „Újraközzététel”).' : '.'), 'ok');
    await refreshApps(); renderAppsPanel();
    if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
    return;
  }
  if (act === 'delete') {
    const ok = await confirmDialog({
      title: 'TreeApp törlése',
      message: `Biztosan törlöd a(z) „${g.name}” appot (${g.id})? A munkamappája a forrásokkal és a kész APK/EXE fájlokkal${g.published ? ' és a közzétett változat is' : ''} véglegesen törlődik.`,
      confirmLabel: 'Törlés', danger: true
    });
    if (!ok) return;
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv('apps:delete', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) { toast((res && res.error) || 'A törlés nem sikerült.', 'error'); renderAppsPanel(); return; }
    if (res.remoteOk === false && res.remoteError) toast(`A helyi appmappa törölve, de a közzétett változat megmaradt: ${res.remoteError}`, 'error');
    else toast(`A(z) „${g.name}” app törölve.`, 'ok');
    if (APPS_UI.qr === id) APPS_UI.qr = null;
    await refreshApps(); renderAppsPanel();
    if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
    return;
  }
  if (act === 'publish' || act === 'unpublish') {
    APPS_UI.busy[id] = true; renderAppsPanel();
    const res = await inv(act === 'publish' ? 'apps:publish' : 'apps:unpublish', { id });
    delete APPS_UI.busy[id];
    if (!res || !res.ok) {
      toast((res && res.error) || (act === 'publish' ? 'A közzététel nem sikerült.' : 'A visszavonás nem sikerült.'), 'error');
      renderAppsPanel();
      return;
    }
    if (act === 'publish') toast(`Közzétéve: ${(res.app && res.app.url) || res.url || ''}`, 'ok');
    else { toast(`A(z) „${g.name}” app közzététele visszavonva – a munkamappa megmaradt.`, 'ok'); if (APPS_UI.qr === id) APPS_UI.qr = null; }
    await refreshApps(); renderAppsPanel();
    if (state.panel.open && state.panel.tab === 'apps') renderPanelHeader();
    return;
  }
}

/* 0.4.8 – a főfolyamatból érkező ios:changed esemény (Expo bejelentkezés, token, Codemagic). */
window.__iosChanged = () => {
  refreshIos().then(() => { if (appsView()) renderAppsIos(); }).catch(() => {});
};

/* A főfolyamatból érkező apps:changed esemény (AI-eszköz, fordítás, közzététel, törlés). */
window.__appsChanged = () => {
  refreshApps().then(() => {
    if (state.panel.open && state.panel.tab === 'apps') { renderAppsPanel(); renderPanelHeader(); }
  }).catch(() => {});
};
