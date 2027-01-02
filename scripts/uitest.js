const { _electron } = require('playwright-core');
const fs = require('fs');
const crypto = require('crypto');
const { createDavServer } = require('./mock-dav');
const { createShopServer, TEJ_HTML, KAVE_HTML } = require('./mock-shop');
const { createMock } = require('./relay-mock');
const path = require('path');
// Valódi X kurzor mozgatása (Xvfb alatt a Playwright mouse.move nem mozdítja a rendszerkurzort,
// így a főfolyamat screen.getCursorScreenPoint() nem látná). Ha nincs xdotool, marad a Playwright.
function moveRealCursor(x, y) {
  try {
    require('child_process').execFileSync('xdotool', ['mousemove', String(x), String(y)], { stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}
(async () => {
  const dataDir = '/tmp/treeai-uitest';
  fs.rmSync(dataDir, { recursive: true, force: true });
  // A kisállat önálló mozgását (célpontra szállás, unatkozó ugrás) a teszt kikapcsolja,
  // hogy a képernyőképek és a kattintások kiszámíthatók legyenek; a reakciókat és a
  // kalitkát így is végigpróbáljuk.
  // 0.3.1: a képként mentés (PNG export) a tesztmappába kerül, mentési ablak nélkül.
  const exportDir = '/tmp/treeai-uitest-export';
  fs.rmSync(exportDir, { recursive: true, force: true });
  fs.mkdirSync(exportDir, { recursive: true });
  process.env.TREEAI_UITEST_EXPORT_DIR = exportDir;
  // 0.3.3: a jegyzet-felhőszinkron helyi Firestore utánzathoz csatlakozik (nem kell internet).
  const firestoreMock = createMock();
  const firestoreMockUrl = await firestoreMock.start();
  const app = await _electron.launch({ args: ['.', '--no-sandbox'], env: { ...process.env, TREEAI_DATA_DIR: dataDir, TREEAI_PET_ROAM: '0', TREEAI_PET_BORED: '0', TREEAI_UITEST_EXPORT_DIR: exportDir, TREEAI_FIRESTORE_BASE: firestoreMockUrl } });
  const win = await app.firstWindow();
  win.setDefaultTimeout(20000);
  const logs = [];
  win.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  let currentStep = '(indulás)';
  win.on('pageerror', (e) => logs.push(`[pageerror @ ${currentStep}] ${e.message}`));
  // A többi ablak (titokbekérő, kisállat, Quick Chat) konzolhibáit is figyeljük.
  const winLogs = [];
  app.on('window', (w) => {
    if (w === win) return;
    w.on('console', (m) => { if (m.type() === 'error') winLogs.push(`[más ablak] ${m.text()}`); });
    w.on('pageerror', (e) => winLogs.push(`[más ablak pageerror] ${e.message}`));
  });
  const shot = async (n) => { await win.screenshot({ path: `artifacts/${n}.png` }); };
  const failures = [];
  const step = async (name, fn) => { currentStep = name; try { await fn(); console.log('OK', name); } catch (e) { failures.push({ name, error: e }); const lines = String(e.message || e).split('\n').map((l) => l.trim()).filter(Boolean); try { fs.appendFileSync('/tmp/uitest-fail.txt', '\n===== FAIL ' + name + ' =====\n' + String(e.stack || e.message || e) + '\n'); } catch (_) { /* ignore */ } console.log('FAIL', name, lines.slice(0, 7).join(' ⏎ ').slice(0, 1400)); } };
  // Panel fül megnyitása úgy, hogy az már nyitott fülre kattintva ne zárja be a panelt.
  const ensurePanel = async (tab) => {
    await dismissModals();
    const already = await win.evaluate((t) => {
      const s = document.querySelector('#sidepanel');
      const active = document.querySelector('#rightRail .panel-toggle.active');
      return !!(s && s.classList.contains('open') && active && active.dataset.panel === t);
    }, tab);
    if (!already) {
      await win.locator(`.panel-toggle[data-panel="${tab}"]`).click();
      const ok = await win.waitForFunction((t) => {
        const v = document.querySelector(`[data-panel-view="${t}"]`);
        return !!(v && v.classList.contains('active'));
      }, tab, { timeout: 4000 }).then(() => true).catch(() => false);
      if (!ok) { await win.evaluate((t) => window.openPanel(t), tab); }
    }
    await win.waitForFunction((t) => {
      const v = document.querySelector(`[data-panel-view="${t}"]`);
      return !!(v && v.classList.contains('active'));
    }, tab, { timeout: 15000 });
  };
  const send = async (text) => {
    await win.locator('#composerInput').fill(text);
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 15000 });
    await win.waitForTimeout(700);
  };
  // TreeBit / TreeByte fül váltása a bal oldali szegmensgombbal.
  const setKind = async (kind) => {
    await win.locator(`#kindSwitch [data-kind="${kind}"]`).click();
    await win.waitForFunction((k) => state.kindFilter === k, kind, { timeout: 5000 });
    await win.waitForTimeout(250);
  };
  // Visszatérés a chathez (AI) a jobb sáv AI gombjával, ha panel van nyitva.
  const backToChat = async () => {
    // Ha egy korábbi lépés nyitva hagyott egy ablakot, előbb bezárjuk – különben a vissza-gombra kattintás nem jut el.
    if (await win.locator('#modalRoot .modal-backdrop').count()) { try { await dismissModals(); } catch (_) { /* ignore */ } }
    const open = await win.evaluate(() => !!(state.panel && state.panel.open));
    if (open) {
      await win.locator('#rightRail [data-rail-chat]').click();
      await win.waitForFunction(() => !(state.panel && state.panel.open), null, { timeout: 5000 });
      await win.waitForTimeout(250);
    }
  };
  // A több-adat szinkron lecsillapodására vár (a felület saját, késleltetett szinkronja ne fusson közbe).
  const syncIdle = async () => {
    for (let i = 0; i < 40; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('moredatasync:status'));
      if (s && s.ok && s.status && !s.status.syncing) {
        await win.waitForTimeout(450);
        const s2 = await win.evaluate(() => window.treeai.invoke('moredatasync:status'));
        if (s2 && s2.status && !s2.status.syncing) return;
      }
      await win.waitForTimeout(300);
    }
  };
  // Fejléc-gomb kattintása az adaptív fejlécben (0.4.0): ha a gomb a fejlécben látszik, rákattintunk;
  // ha a fejléc a „…” menübe tette (kis ablak, nyitott oldalpanel vagy hosszú cím miatt), a menüből.
  const tbClick = async (sel) => {
    const loc = win.locator(sel).first();
    if (await loc.isVisible().catch(() => false)) { await loc.click(); return; }
    const more = win.locator('#topbarMoreBtn');
    if (!(await more.count()) || !(await more.isVisible().catch(() => false))) {
      throw new Error('A fejléc-gomb nem látszik, és nincs „…” menü sem: ' + sel);
    }
    await more.click();
    await win.waitForFunction(() => { const m = document.querySelector('#topbarMoreMenu'); return !!m && !m.hidden; }, null, { timeout: 3000 });
    const inMenu = win.locator('#topbarMoreMenu ' + sel).first();
    if (!(await inMenu.count())) throw new Error('A fejléc-gomb se nem látszik, se a „…” menüben nincs: ' + sel);
    await inMenu.click();
    await win.waitForTimeout(120);
  };
  // Ha egy korábbi lépés hibája miatt nyitva maradt egy modal, zárjuk be, hogy ne blokkolja a következő lépést.
  const dismissModals = async () => {
    if (await win.locator('#paletteInput').count()) { await win.keyboard.press('Escape').catch(() => {}); await win.waitForTimeout(250); }
    for (let i = 0; i < 3; i++) {
      const open = await win.evaluate(() => { const m = document.querySelector('#modalRoot'); return !!(m && m.childElementCount && (m.innerText || '').trim().length); });
      if (!open) break;
      const btn = win.locator('#modalRoot [data-close-modal]').first();
      if (await btn.count()) await btn.click({ timeout: 3000 }).catch(() => {});
      else await win.keyboard.press('Escape');
      await win.waitForTimeout(300);
    }
  };
  await win.waitForTimeout(1800);
  await shot('01-start');
  await step('first run: welcome screen, then start', async () => {
    await win.waitForSelector('#modalRoot .onboard-grid', { timeout: 10000 });
    const ob = await win.evaluate(() => ({
      title: (document.querySelector('#modalRoot .modal-head h2') || {}).textContent || '',
      cards: [...document.querySelectorAll('#modalRoot .onboard-card b')].map((e) => e.textContent),
      hasStart: !!document.querySelector('#obStart'), hasSettings: !!document.querySelector('#obSettings'),
      text: (document.querySelector('#modalRoot .modal').innerText || '').replace(/\s+/g, ' ').slice(0, 220)
    }));
    console.log('   onboarding:', JSON.stringify(ob));
    if (!/Üdvözöl a TreeAI/.test(ob.title)) throw new Error('Az első indításnál nincs üdvözlő ablak: ' + ob.title);
    if (ob.cards.length < 3 || !ob.hasStart || !ob.hasSettings) throw new Error('Az üdvözlő ablak hiányos.');
    await shot('01b-first-run');
    await win.locator('#obStart').click();
    await win.waitForFunction(() => !document.querySelector('#modalRoot .modal-backdrop'), null, { timeout: 5000 });
    const done = await win.evaluate(() => window.treeai.invoke('app:getState').then((s) => !!(s.settings && s.settings.onboardingDone)));
    if (!done) throw new Error('A „Kezdjük el” után az onboardingDone nem mentődött el.');
  });

  await step('built-in agents: only Bit and Byte', async () => {
    const agents = await win.evaluate(() => state.agents.map((a) => ({ id: a.id, name: a.name, kind: a.kind })));
    console.log('   agents:', JSON.stringify(agents));
    if (agents.length !== 2) throw new Error('Nem pontosan 2 beépített ügynök van: ' + JSON.stringify(agents));
    const bit = agents.find((a) => a.kind === 'bit');
    const byte = agents.find((a) => a.kind === 'byte');
    if (!bit || bit.name !== 'Bit' || bit.id !== 'bit') throw new Error('A beépített TreeBit nem „Bit”: ' + JSON.stringify(bit));
    if (!byte || byte.name !== 'Byte' || byte.id !== 'byte') throw new Error('A beépített TreeByte nem „Byte”: ' + JSON.stringify(byte));
    const legacy = ['bit-menta', 'byte-bagoly', 'byte-hangya', 'byte-toll'];
    if (agents.some((a) => legacy.includes(a.id))) throw new Error('Régi példaügynök maradt: ' + JSON.stringify(agents));
    const sel = await win.evaluate(() => state.selection);
    console.log('   default selection:', JSON.stringify(sel), '| kind:', await win.evaluate(() => state.kindFilter));
  });
  await step('demo file', async () => {
    await setKind('byte');
    await backToChat();
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(300);
    await send('Készíts egy fájlt!');
    await win.waitForSelector('.files-preview-title', { timeout: 20000 });
    console.log('   preview:', await win.locator('.files-preview-title').innerText(), '| panel:', await win.locator('#panelHeader').innerText());
    await shot('02-file-created');
  });
  // Szöveg kijelölése a WYSIWYG jegyzetben (a keresett szövegrész első előfordulása).
  const selectNoteText = async (needle) => win.evaluate((needle) => {
    const ed = document.querySelector('#noteEditor');
    if (!ed) return false;
    ed.focus();
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const i = node.nodeValue.indexOf(needle);
      if (i >= 0) {
        const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + needle.length);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        return true;
      }
    }
    return false;
  }, needle);
  // A beszúrójel a keresett szöveg mögé (vagy elé), a szerkesztő blokkján belül.
  const caretInNoteText = async (needle, atEnd = true) => win.evaluate(({ needle, atEnd }) => {
    const ed = document.querySelector('#noteEditor');
    if (!ed) return false;
    ed.focus();
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const i = node.nodeValue.indexOf(needle);
      if (i >= 0) {
        const r = document.createRange(); r.setStart(node, atEnd ? i + needle.length : i); r.collapse(true);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        return true;
      }
    }
    return false;
  }, { needle, atEnd });
  await step('notes panel: write directly in the preview (WYSIWYG), no mode switch', async () => {
    await ensurePanel('notes');
    await win.waitForSelector('.notes-shell', { timeout: 20000 });
    await win.locator('#noteNewBtn').click();
    await win.waitForSelector('#noteTitleInput');
    await win.locator('#noteTitleInput').fill('Teszt jegyzet');
    // Nincs szerkesztés/előnézet váltó gomb: a jegyzet maga az előnézet, közvetlenül szerkeszthető.
    const edInfo = await win.evaluate(() => {
      const ed = document.querySelector('#noteEditor');
      return { editable: !!ed && ed.isContentEditable === true, modes: document.querySelectorAll('[data-note-mode]').length, toolbar: document.querySelectorAll('#noteToolbar [data-md]').length, preview: !!document.querySelector('#notePreview'), placeholder: ed ? ed.getAttribute('data-placeholder') : '' };
    });
    if (!edInfo.editable) throw new Error('A jegyzet nem közvetlenül szerkeszthető (contenteditable).');
    if (edInfo.modes !== 0 || edInfo.preview) throw new Error('Maradt régi szerkesztés/előnézet váltó: ' + JSON.stringify(edInfo));
    if (edInfo.toolbar < 7) throw new Error('Hiányos a Markdown eszköztár: ' + edInfo.toolbar);
    // Gépelés valódi billentyűzeteseményekkel, közvetlenül a jegyzetbe.
    await win.locator('#noteEditor').click();
    await win.keyboard.type('Első bekezdés próba szöveggel.');
    await win.keyboard.press('Enter');
    await win.keyboard.type('Második bekezdés.');
    await win.waitForTimeout(1000);
    const saved = await win.evaluate(() => { const n = (state.notes.notes || []).find((x) => x.id === state.notesUI.selectedId); return n ? n.body : ''; });
    if (!/Első bekezdés próba szöveggel\./.test(saved)) throw new Error('A gépelt szöveg nem került a jegyzetbe: ' + JSON.stringify(saved));
    if (!/Második bekezdés\./.test(saved)) throw new Error('A második bekezdés nem került a jegyzetbe: ' + JSON.stringify(saved));
    console.log('   typed markdown:', JSON.stringify(saved));
    await shot('03-notes');
  });
  await step('notes toolbar: bold, heading, quote, list and link format the selection and save Markdown', async () => {
    await ensurePanel('notes');
    await win.waitForSelector('#noteEditor');
    const getNote = async () => win.evaluate(() => { const n = (state.notes.notes || []).find((x) => x.id === state.notesUI.selectedId); return n ? (n.body || '') : ''; });

    // Félkövér a kijelölt szóra
    if (!(await selectNoteText('próba'))) throw new Error('Nem található a kijelölendő szó.');
    await win.locator('#noteToolbar [data-md="bold"]').click();
    await win.waitForTimeout(400);
    const bold = await win.evaluate(() => { const ed = document.querySelector('#noteEditor'); const b = ed.querySelector('strong, b'); return b ? b.textContent : ''; });
    if (bold !== 'próba') throw new Error('A félkövér formázás nem a kijelölt szóra került: ' + JSON.stringify(bold));
    await win.waitForTimeout(900);
    let body = await getNote();
    if (!/\*\*próba\*\*/.test(body)) throw new Error('A mentett Markdown nem tartalmazza a félkövéret: ' + JSON.stringify(body));

    // Címsor az első bekezdésből
    if (!(await caretInNoteText('Első bekezdés'))) throw new Error('Nem található az első bekezdés.');
    await win.locator('#noteToolbar [data-md="heading"]').click();
    await win.waitForTimeout(400);
    const h2 = await win.evaluate(() => { const h = document.querySelector('#noteEditor h2'); return h ? h.textContent : ''; });
    if (!/Első bekezdés/.test(h2)) throw new Error('A címsor formázás nem sikerült: ' + JSON.stringify(h2));
    await win.waitForTimeout(900);
    body = await getNote();
    if (!/^## Első bekezdés/.test(body)) throw new Error('A mentett Markdown nem címsorral kezdődik: ' + JSON.stringify(body));

    // Idézet a második bekezdésből
    if (!(await caretInNoteText('Második bekezdés'))) throw new Error('Nem található a második bekezdés.');
    await win.locator('#noteToolbar [data-md="quote"]').click();
    await win.waitForTimeout(400);
    const quote = await win.evaluate(() => { const q = document.querySelector('#noteEditor blockquote'); return q ? q.textContent : ''; });
    if (!/Második bekezdés/.test(quote)) throw new Error('Az idézet formázás nem sikerült: ' + JSON.stringify(quote));
    await win.waitForTimeout(900);
    body = await getNote();
    if (!/> Második bekezdés/.test(body)) throw new Error('A mentett Markdown nem tartalmazza az idézetet: ' + JSON.stringify(body));

    // Az idézet kikapcsolása (ugyanaz a gomb visszaalakítja sima bekezdéssé)
    if (!(await caretInNoteText('Második bekezdés'))) throw new Error('Nem található az idézet szövege.');
    await win.locator('#noteToolbar [data-md="quote"]').click();
    await win.waitForTimeout(400);
    if (await win.evaluate(() => !!document.querySelector('#noteEditor blockquote'))) throw new Error('Az idézet kikapcsolása nem sikerült.');

    // Felsorolás a második bekezdésből
    if (!(await caretInNoteText('Második bekezdés'))) throw new Error('Nem található a listaelem szövege.');
    await win.locator('#noteToolbar [data-md="list"]').click();
    await win.waitForTimeout(400);
    const li = await win.evaluate(() => { const l = document.querySelector('#noteEditor ul li'); return l ? l.textContent : ''; });
    if (!/Második bekezdés/.test(li)) throw new Error('A felsorolás formázás nem sikerült: ' + JSON.stringify(li));
    await win.waitForTimeout(900);
    body = await getNote();
    if (!/- Második bekezdés/.test(body)) throw new Error('A mentett Markdown nem tartalmazza a listaelemet: ' + JSON.stringify(body));

    // Hivatkozás a kijelölt „Második” szóra (a cím bekérő ablakban)
    if (!(await selectNoteText('Második'))) throw new Error('Nem található a hivatkozáshoz kijelölendő szó.');
    await win.locator('#noteToolbar [data-md="link"]').click();
    await win.waitForSelector('#promptInput', { timeout: 5000 });
    await win.locator('#promptInput').fill('https://pelda.hu');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForTimeout(700);
    const link = await win.evaluate(() => { const a = document.querySelector('#noteEditor a'); return a ? { text: a.textContent, href: a.getAttribute('href') } : null; });
    if (!link || link.href !== 'https://pelda.hu' || link.text !== 'Második') throw new Error('A hivatkozás nem a kijelölt szóra került: ' + JSON.stringify(link));
    await win.waitForTimeout(900);
    body = await getNote();
    if (!/\[Második\]\(https:\/\/pelda\.hu\)/.test(body)) throw new Error('A mentett Markdown nem tartalmazza a hivatkozást: ' + JSON.stringify(body));
    console.log('   formatted markdown:', JSON.stringify(body));
    await shot('03c-notes-formatted');
  });
  await step('notes: clicking another note in the list loads that note', async () => {
    await ensurePanel('notes');
    await win.waitForSelector('.notes-shell', { timeout: 20000 });
    // Második jegyzet létrehozása és beírása
    await win.locator('#noteNewBtn').click();
    await win.waitForSelector('#noteTitleInput');
    await win.locator('#noteTitleInput').fill('Második jegyzet');
    await win.locator('#noteEditor').click();
    await win.keyboard.type('A második jegyzet tartalma.');
    await win.waitForTimeout(1000);
    const titles = await win.locator('#notesList .note-item .note-item-title').allTextContents();
    if (titles.length < 2) throw new Error('Két jegyzet kell a váltás teszteléséhez: ' + JSON.stringify(titles));
    // Kattintás az első („Teszt jegyzet”) elemre: a cím és a formázott tartalom is annak kell legyen.
    const firstItem = win.locator('#notesList .note-item', { hasText: 'Teszt jegyzet' }).first();
    const firstId = await firstItem.getAttribute('data-note-id');
    await firstItem.click();
    await win.waitForFunction(() => { const t = document.querySelector('#noteTitleInput'); return !!(t && t.value === 'Teszt jegyzet'); }, null, { timeout: 6000 });
    await win.waitForTimeout(300);
    const ed1 = await win.evaluate(() => { const ed = document.querySelector('#noteEditor'); return { text: ed ? ed.innerText : '', html: ed ? ed.innerHTML : '' }; });
    if (!ed1.text.includes('próba')) throw new Error('A kiválasztott jegyzet tartalma nem töltődött be: ' + ed1.text.slice(0, 80));
    if (!/<h2/i.test(ed1.html) || !/<a /i.test(ed1.html) || !/<strong|<b/i.test(ed1.html)) throw new Error('A kiválasztott jegyzet nem formázottan jelenik meg: ' + ed1.html.slice(0, 200));
    const activeId = await win.evaluate(() => state.notesUI.selectedId);
    if (activeId !== firstId) throw new Error('A kiválasztott jegyzet nem lett az aktív: ' + activeId + ' / ' + firstId);
    await shot('03b-notes-switch');
    // Vissza a második jegyzetre
    await win.locator('#notesList .note-item', { hasText: 'Második jegyzet' }).first().click();
    await win.waitForFunction(() => { const t = document.querySelector('#noteTitleInput'); return !!(t && t.value === 'Második jegyzet'); }, null, { timeout: 6000 });
    await win.waitForTimeout(300);
    const ed2 = await win.evaluate(() => { const ed = document.querySelector('#noteEditor'); return ed ? ed.innerText : ''; });
    if (!ed2.includes('második jegyzet tartalma')) throw new Error('Visszaváltásnál nem a második jegyzet töltődött be: ' + ed2.slice(0, 80));
    console.log('   note switch OK:', firstId, '→', activeId, '| notes:', titles.join(' / '));
  });
  await step('Bit: the notes permission is on by default (agent modal)', async () => {
    await setKind('bit');
    const item = win.locator('.agent-item[data-agent-id="bit"]');
    await item.hover();
    await item.locator('[data-edit-agent]').click();
    await win.waitForSelector('#agCaps', { timeout: 6000 });
    await win.waitForTimeout(300);
    const caps = await win.evaluate(() => {
      const get = (k) => { const cb = document.querySelector(`#agCaps [data-cap="${k}"]`); return cb ? { checked: cb.checked, disabled: cb.disabled } : null; };
      return { notes: get('notes'), memory: get('memory'), web: get('web'), browser: get('browser'), files: get('files'), hint: (document.querySelector('#agKindHint') || {}).textContent || '' };
    });
    if (!caps.notes || !caps.notes.checked || caps.notes.disabled) throw new Error('A Bit jegyzet-hozzáférése nincs bekapcsolva: ' + JSON.stringify(caps));
    if (!caps.memory.checked || caps.memory.disabled) throw new Error('A Bit memóriája nincs bekapcsolva: ' + JSON.stringify(caps));
    if (!caps.browser.disabled || !caps.files.disabled) throw new Error('A Bitnél a böngésző/fájlok nincsenek letiltva: ' + JSON.stringify(caps));
    if (!/jegyzetfüzetbe is írhat/.test(caps.hint)) throw new Error('A TreeBit leírása nem említi a jegyzetfüzetet: ' + caps.hint);
    console.log('   bit caps:', JSON.stringify(caps));
    await shot('03f-bit-notes-cap');
    await dismissModals();
  });
  await step('panels: sidebar, chat and side panel are resizable and the sizes are saved', async () => {
    await ensurePanel('notes');
    await win.waitForTimeout(300);
    const box = async (sel) => win.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right }; }, sel);
    // 1. Bal oldalsáv szélesítése a választó húzásával
    let sb = await box('#sidebar');
    let rz = await box('#sidebarResizer');
    if (rz.w < 2) throw new Error('Nincs húzható választó az oldalsáv és a chat között.');
    await win.mouse.move(rz.x + rz.w / 2, rz.y + rz.h / 2);
    await win.mouse.down();
    await win.mouse.move(rz.x + rz.w / 2 + 60, rz.y + rz.h / 2, { steps: 8 });
    await win.mouse.up();
    await win.waitForTimeout(500);
    const sb2 = await box('#sidebar');
    if (!(sb2.w > sb.w + 40)) throw new Error('Az oldalsáv nem szélesedett a húzásra: ' + sb.w + ' → ' + sb2.w);
    const afterSide = await win.evaluate(() => ({ sw: state.settings.sidebarWidth, main: document.querySelector('#main').getBoundingClientRect().width, css: getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w').trim() }));
    const savedSide = await win.evaluate(() => window.treeai.invoke('app:getState').then((s) => s.settings.sidebarWidth));
    if (Math.abs(savedSide - Math.round(sb2.w)) > 2) throw new Error('Az oldalsáv szélessége nem mentődött el: ' + savedSide + ' vs ' + sb2.w);
    console.log('   sidebar:', sb.w, '→', sb2.w, '| chat:', Math.round(afterSide.main), '| mentve:', savedSide);

    // 2. A chat szélesítése: az oldalpanel bal szélét húzzuk balra
    const panel1 = await box('#sidepanel');
    const main1 = await box('#main');
    const pr = await box('#panelResizer');
    await win.mouse.move(pr.x + 3, pr.y + pr.h / 2);
    await win.mouse.down();
    await win.mouse.move(pr.x + 3 - 90, pr.y + pr.h / 2, { steps: 8 });
    await win.mouse.up();
    await win.waitForTimeout(500);
    const panel2 = await box('#sidepanel');
    const main2 = await box('#main');
    if (!(panel2.w > panel1.w + 60)) throw new Error('Az oldalpanel nem szélesedett a húzásra: ' + panel1.w + ' → ' + panel2.w);
    if (!(main2.w < main1.w - 60)) throw new Error('A chat nem lett keskenyebb a panel szélesítésekor: ' + main1.w + ' → ' + main2.w);
    const savedPanel = await win.evaluate(() => window.treeai.invoke('app:getState').then((s) => s.settings.panelWidth));
    if (Math.abs(savedPanel - Math.round(panel2.w)) > 3) throw new Error('Az oldalpanel szélessége nem mentődött el: ' + savedPanel + ' vs ' + panel2.w);
    console.log('   panel:', panel1.w, '→', panel2.w, '| chat:', main1.w, '→', main2.w, '| mentve:', savedPanel);

    // 3. A chat szélesítése: az oldalsáv választóját balra húzzuk (az oldalsáv keskenyedik, a chat nő)
    const rz2 = await box('#sidebarResizer');
    const mainBefore = await box('#main');
    await win.mouse.move(rz2.x + rz2.w / 2, rz2.y + rz2.h / 2);
    await win.mouse.down();
    await win.mouse.move(rz2.x + rz2.w / 2 - 70, rz2.y + rz2.h / 2, { steps: 8 });
    await win.mouse.up();
    await win.waitForTimeout(500);
    const mainAfter = await box('#main');
    if (!(mainAfter.w > mainBefore.w + 50)) throw new Error('A chat nem szélesedett az oldalsáv keskenyítésekor: ' + mainBefore.w + ' → ' + mainAfter.w);
    console.log('   chat:', mainBefore.w, '→', mainAfter.w);
    await shot('03g-panels-resized');
  });
  await step('side panel zoom mode: the panel takes the chat and sidebar area, the chat moves to the sidebar slot', async () => {
    await ensurePanel('notes');
    await win.waitForTimeout(300);
    const base = await win.evaluate(() => ({ sw: state.settings.sidebarWidth, pw: state.settings.panelWidth, vw: window.innerWidth }));
    await win.locator('#panelZoomBtn').click();
    await win.waitForFunction(() => document.body.classList.contains('panel-zoom'), null, { timeout: 4000 });
    await win.waitForTimeout(700);
    const z = await win.evaluate(() => {
      const r = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, w: b.width, right: b.right }; };
      return {
        zoom: state.panel.zoom, panelZoom: document.body.classList.contains('panel-zoom'), main: r('#main'), panel: r('#sidepanel'),
        sidebarDisplay: getComputedStyle(document.querySelector('#sidebar')).display,
        back: !!document.querySelector('#zoomBackBtn') && getComputedStyle(document.querySelector('#zoomBackBtn')).display !== 'none',
        rightDisplay: getComputedStyle(document.querySelector('.topbar-right')).display
      };
    });
    if (!z.zoom) throw new Error('A nagyítás mód nem kapcsolt be.');
    if (z.sidebarDisplay !== 'none') throw new Error('Nagyítás módban az oldalsáv nem tűnt el.');
    if (!z.back) throw new Error('Nincs visszanyíl a chat tetején.');
    if (z.rightDisplay !== 'none') throw new Error('A felső sáv jobb oldali gombjai nem tűntek el nagyítás módban.');
    if (z.main.x > 2) throw new Error('A chat nem a bal szélre (az oldalsáv helyére) került: ' + z.main.x);
    if (Math.abs(z.main.w - base.sw) > 3) throw new Error('A chat nem az oldalsáv szélességében van: ' + z.main.w + ' vs ' + base.sw);
    if (!(z.panel.w > 600)) throw new Error('A panel nem vette át a helyet: ' + z.panel.w);
    if (Math.abs(z.panel.x - z.main.right) > 14) throw new Error('A panel nem közvetlenül a chat mellett kezdődik: panel ' + z.panel.x + ', chat jobb széle ' + z.main.right);
    console.log('   zoom: chat', z.main.x, z.main.w, '| panel', z.panel.x, z.panel.w);
    await shot('03h-zoom-mode');

    // Visszanyíl: megjelenik a TreeBit/TreeByte lista a chat helyén
    await win.locator('#zoomBackBtn').click();
    await win.waitForFunction(() => document.body.classList.contains('zoom-list'), null, { timeout: 4000 });
    await win.waitForTimeout(400);
    const list = await win.evaluate(() => { const sb = document.querySelector('#sidebar'); const b = sb.getBoundingClientRect(); return { display: getComputedStyle(sb).display, w: b.width, x: b.x, items: document.querySelectorAll('#sidebar .agent-item').length }; });
    if (list.display === 'none' || list.w < 150 || list.items < 1) throw new Error('A TreeBit/TreeByte lista nem jelent meg a visszanyílra: ' + JSON.stringify(list));
    await shot('03i-zoom-list');

    // Másik chat kiválasztása: ugyanabban a nagy méretben nyílik meg, a lista eltűnik
    await win.locator('#kindSwitch [data-kind="bit"]').click();
    await win.waitForFunction(() => state.kindFilter === 'bit', null, { timeout: 4000 });
    await win.waitForTimeout(300);
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(1400);
    const after = await win.evaluate(() => ({
      zoomList: document.body.classList.contains('zoom-list'), zoom: state.panel.zoom, panelZoom: document.body.classList.contains('panel-zoom'),
      mainW: document.querySelector('#main').getBoundingClientRect().width, mainX: document.querySelector('#main').getBoundingClientRect().x,
      sidebarDisplay: getComputedStyle(document.querySelector('#sidebar')).display, sel: state.selection, panelW: document.querySelector('#sidepanel').getBoundingClientRect().width,
      title: (document.querySelector('.topbar-title') || {}).textContent || '', conv: state.convId
    }));
    if (after.zoomList) throw new Error('Másik chat kiválasztása után a lista nem tűnt el.');
    if (!after.zoom || !after.panelZoom) throw new Error('Másik chat kiválasztása után megszűnt a nagyítás mód: ' + JSON.stringify(after));
    if (after.sel.id !== 'bit') throw new Error('Nem a Bit chatje nyílt meg: ' + JSON.stringify(after.sel));
    if (after.sidebarDisplay !== 'none') throw new Error('A lista nem tűnt el a chat elől.');
    if (Math.abs(after.mainW - base.sw) > 3) throw new Error('Az új chat nem ugyanabban a méretben nyílt meg: ' + after.mainW + ' vs ' + base.sw);
    if (!(after.panelW > 600)) throw new Error('A panel mérete megváltozott a chatváltáskor: ' + after.panelW);
    if (!/Bit/.test(after.title)) throw new Error('A felső sáv nem a Bit chatjét mutatja: ' + after.title);
    console.log('   switched in zoom:', JSON.stringify({ sel: after.sel.id, mainW: Math.round(after.mainW), panelW: Math.round(after.panelW), title: after.title.trim().slice(0, 30) }));
    await shot('03j-zoom-switched');
  });
  await step('side panel: the restore button brings back the default three-column layout and sizes', async () => {
    await win.locator('#panelRestoreBtn').click();
    await win.waitForTimeout(800);
    const r = await win.evaluate(() => { const b = (s) => { const el = document.querySelector(s); const x = el.getBoundingClientRect(); return { x: x.x, w: x.width }; }; return { zoom: state.panel.zoom, panelZoom: document.body.classList.contains('panel-zoom'), zoomList: document.body.classList.contains('zoom-list'), sw: state.settings.sidebarWidth, pw: state.settings.panelWidth, sidebar: b('#sidebar'), main: b('#main'), panel: b('#sidepanel'), sidebarDisplay: getComputedStyle(document.querySelector('#sidebar')).display, panelOpen: state.panel.open, vw: window.innerWidth }; });
    if (r.zoom || r.panelZoom) throw new Error('A visszaállítás nem lépett ki a nagyítás módból.');
    if (r.sw !== 270 || r.pw !== 520) throw new Error('Nem az alapméretek álltak vissza: ' + JSON.stringify(r));
    if (r.sidebarDisplay === 'none' || Math.abs(r.sidebar.w - 270) > 2) throw new Error('Az oldalsáv nem az alap helyén/méretében van: ' + JSON.stringify(r));
    if (!r.panelOpen || Math.abs(r.panel.w - 520) > 3) throw new Error('A panel nem az alapméretben van nyitva: ' + JSON.stringify(r));
    if (!(r.sidebar.x < 2 && r.sidebar.w + r.main.w + r.panel.w <= r.vw + 2)) throw new Error('A három oszlop nem fér ki egymás mellé: ' + JSON.stringify(r));
    const saved = await win.evaluate(() => window.treeai.invoke('app:getState').then((s) => ({ sw: s.settings.sidebarWidth, pw: s.settings.panelWidth })));
    if (saved.sw !== 270 || saved.pw !== 520) throw new Error('A visszaállított méretek nem mentődtek el: ' + JSON.stringify(saved));
    console.log('   restored:', JSON.stringify({ sidebar: Math.round(r.sidebar.w), chat: Math.round(r.main.w), panel: Math.round(r.panel.w) }));
    await shot('03k-panel-restored');
    // Vissza a Byte ügynökre (a következő lépések onnan folytatódnak)
    await setKind('byte');
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(900);
  });
  await step('tasks panel', async () => {
    await ensurePanel('tasks');
    await win.waitForSelector('.tasks-shell');
    await win.locator('#taskAddBtn').click();
    await win.waitForSelector('#taskTitle');
    await win.locator('#taskTitle').fill('Teszt feladat');
    await win.locator('#taskDesc').fill('Írj egy rövid összefoglalót.');
    const opts = await win.locator('#taskAssignee option').allTextContents();
    console.log('   assignees:', opts.join(', '));
    await win.locator('#taskAssignee').selectOption({ index: 1 });
    await win.locator('#taskSaveBtn').click();
    await win.waitForTimeout(600);
    console.log('   kanban:', (await win.locator('#kanban').innerText()).replace(/\n+/g, ' | ').slice(0, 160));
    await shot('04-tasks');
  });
  await step('agent modal', async () => {
    await ensurePanel('tasks');
    await win.locator('#newAgentBtn').click();
    await win.waitForSelector('#agName');
    await win.locator('#agName').fill('Teszt ügynök');
    await win.locator('#agTagline').fill('Próba munkatárs');
    await win.locator('[data-emoji="🦊"]').click();
    await win.locator('[data-cap="browser"]').uncheck();
    await win.locator('input[name="agAccess"][value="computer"]').check();
    await win.locator('#agAccessModes').getByText('Az egész gép').click();
    await shot('05-agent-modal');
    await win.locator('#agSaveBtn').click();
    await win.waitForTimeout(800);
    console.log('   topbar after create:', (await win.locator('#topbar').innerText()).replace(/\n/g, ' | ').slice(0, 160));
  });
  await step('memory modal', async () => {
    await tbClick('#memoryBtn');
    await win.waitForSelector('#memoryNew');
    await win.locator('#memoryNew').fill('Mindig magyarul válaszolj.');
    await win.locator('#memoryAddBtn').click();
    await win.locator('#memorySaveBtn').click();
    await win.waitForTimeout(500);
    console.log('   memory btn:', await win.locator('#memoryBtn').innerText());
  });
  await step('settings modal', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await shot('06-settings');
    await win.locator('[data-settings-tab="appearance"]').click();
    await win.waitForTimeout(300);
    await win.locator('[data-theme-choice="dark"]').click();
    await win.waitForTimeout(500);
    await shot('07-settings-dark');
    await win.locator('[data-settings-tab="secrets"]').click();
    await win.waitForTimeout(300);
    await shot('08-settings-secrets');
    await win.locator('[data-settings-tab="appearance"]').click();
    await win.waitForTimeout(200);
    await win.locator('[data-theme-choice="light"]').click();
    await win.waitForTimeout(300);
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('group modal', async () => {
    await setKind('byte');
    if (!(await win.locator('#groupsSection').isVisible())) throw new Error('A Csapatok szekció nem látszik a TreeByte fülön.');
    await win.locator('#newGroupBtn').click();
    await win.waitForSelector('#grName');
    await win.locator('#grName').fill('Teszt csapat');
    await win.locator('[data-member]').first().check();
    await win.locator('[data-member]').nth(1).check();
    await shot('09-group-modal');
    await win.locator('#grSaveBtn').click();
    await win.waitForTimeout(700);
    console.log('   group topbar:', (await win.locator('#topbar').innerText()).replace(/\n/g, ' | ').slice(0, 160));
    await shot('10-group');
  });
  await step('scheduled task', async () => {
    await ensurePanel('schedule');
    await win.waitForSelector('.schedule-shell', { timeout: 20000 });
    await win.locator('#scheduleNewBtn').click();
    await win.waitForSelector('#schedTitle');
    await win.locator('#schedTitle').fill('Teszt ütemezés');
    await win.locator('#schedPrompt').fill('Szia!');
    await win.locator('#schedEvery').fill('60');
    await shot('11-schedule-modal');
    await win.locator('#schedSaveBtn').click();
    await win.waitForSelector('.schedule-card', { timeout: 20000 }).catch(async (e) => {
      const diag = await win.evaluate(() => ({
        modal: (document.querySelector('#modalRoot')?.innerText || '').replace(/\s+/g, ' ').slice(0, 220),
        toasts: (document.querySelector('#toastRoot')?.innerText || '').replace(/\s+/g, ' ').slice(0, 220),
        tasks: ((state.schedule && state.schedule.tasks) || []).map((t) => `${t.id}:${t.title}:${t.agentId}`),
        agents: state.agents.map((a) => `${a.id}:${a.name}`),
        panel: { open: state.panel.open, tab: state.panel.tab, cls: document.querySelector('#sidepanel')?.className, body: document.body.className },
        cards: document.querySelectorAll('.schedule-card').length,
        viewHtml: (document.querySelector('[data-panel-view="schedule"]')?.innerText || '').replace(/\s+/g, ' ').slice(0, 200)
      }));
      console.log('   schedule diagnostics:', JSON.stringify(diag));
      throw e;
    });
    await win.waitForTimeout(400);
    await shot('11b-schedule-created');
    await win.locator('[data-sched-run]').click();
    await win.waitForFunction(() => {
      const el = document.querySelector('.schedule-card .schedule-status');
      return el && /Sikeres|Hiba/.test(el.textContent || '');
    }, null, { timeout: 25000 });
    console.log('   schedule card:', (await win.locator('.schedule-card').innerText()).replace(/\n+/g, ' | ').slice(0, 260));
    await win.locator('.schedule-result summary').click();
    await win.waitForTimeout(300);
    await shot('11-schedule');
  });
  await step('painting demo image', async () => {
    await ensurePanel('paint');
    await win.waitForSelector('.paint-shell', { timeout: 20000 });
    await win.locator('#paintPrompt').fill('Pasztell hegyi tó hajnalban, finom ködben');
    await win.locator('#paintGo').click();
    await win.waitForSelector('.paint-card img', { timeout: 20000 });
    await win.waitForTimeout(500);
    console.log('   paint:', (await win.locator('.paint-result-head').innerText()).replace(/\n+/g, ' | ').slice(0, 160));
    await shot('11c-paint');
  });
  await step('MCP settings add server', async () => {
    await win.keyboard.press('Control+,');
    await win.waitForSelector('#settingsNav');
    await win.locator('[data-settings-tab="mcp"]').click();
    // 0.3.6: az MCP fül alapnézete a Connectors katalógus; a helyi/egyéni szerverek külön nézetben vannak.
    await win.waitForSelector('[data-mcp-view="connectors"]', { timeout: 15000 });
    const defView = await win.evaluate(() => ({
      sel: (document.querySelector('[data-mcp-view="connectors"]') || {}).getAttribute('aria-selected'),
      conn: !!document.querySelector('#connSection'),
      local: !!document.querySelector('#mcpAddBtn')
    }));
    if (defView.sel !== 'true' || !defView.conn || defView.local) throw new Error('Az MCP fül alapnézete nem a Connectors katalógus: ' + JSON.stringify(defView));
    await win.locator('[data-mcp-view="local"]').click();
    await win.waitForSelector('#mcpAddBtn');
    await win.waitForTimeout(400);
    console.log('   mcp cards at open:', await win.locator('.mcp-card').count(), '| first:', (await win.locator('.mcp-card').first().innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 160));
    await shot('12-mcp-empty');
    await win.locator('#mcpAddBtn').click();
    await win.waitForSelector('#mcpName');
    await win.locator('#mcpName').fill('Teszt MCP szerver');
    await win.locator('#mcpCommand').fill(process.execPath);
    await win.locator('#mcpArgs').fill(require('path').join(__dirname, 'mcp-test-server.js'));
    await shot('12-mcp-editor');
    await win.locator('#mcpSaveBtn').click();
    await win.waitForFunction(() => {
      const card = [...document.querySelectorAll('.mcp-card')].find((c) => /Teszt MCP szerver/.test(c.textContent || ''));
      return card && /Csatlakozva/.test(card.textContent || '');
    }, null, { timeout: 25000 });
    console.log('   mcp card:', (await win.locator('.mcp-card', { hasText: 'Teszt MCP szerver' }).first().innerText()).replace(/\n+/g, ' | ').slice(0, 240));
    await shot('12-mcp-settings');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('MCP tool call with approval', async () => {
    await win.evaluate(() => {
      const a = state.agents.find((x) => x.kind === 'byte' && x.capabilities && x.capabilities.collaboration);
      selectOwner('agent', a.id);
    });
    await win.waitForTimeout(600);
    await win.locator('#composerInput').fill('Használd az MCP szervert!');
    await win.locator('#sendBtn').click();
    await win.waitForSelector('#approvalRoot .approval-card', { timeout: 10000 });
    console.log('   approval:', (await win.locator('#approvalRoot .approval-card').innerText()).replace(/\n+/g, ' | ').slice(0, 220));
    await shot('13-mcp-approval');
    await win.locator('#apprAllow').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(800);
    const chatText = await win.locator('#chatScroll').innerText();
    console.log('   chat has MCP answer:', chatText.includes('MCP válasz'), '| snippet:', chatText.replace(/\n+/g, ' ').slice(-240));
    await shot('14-mcp-chat');
  });
  await step('shell command approval', async () => {
    await win.locator('#composerInput').fill('Futtass egy parancsot!');
    await win.locator('#sendBtn').click();
    await win.waitForSelector('#approvalRoot .approval-card', { timeout: 10000 });
    await win.waitForSelector('#apprRemember');
    await shot('15-shell-approval');
    await win.locator('#apprRemember').check();
    await win.locator('#apprAllow').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(800);
    const chatText = await win.locator('#chatScroll').innerText();
    console.log('   shell output visible:', chatText.includes('Hello from TreeAI'));
    await shot('15b-shell-result');
  });
  await step('secret modal', async () => {
    const secretWinPromise = app.waitForEvent('window', { timeout: 12000 }).catch(() => null);
    await win.locator('#composerInput').fill('Kérek jelszót!');
    await win.locator('#sendBtn').click();
    const sec = await secretWinPromise;
    if (!sec) throw new Error('Nem jelent meg a titokbekérő ablak.');
    await sec.waitForSelector('#submitBtn', { timeout: 10000 });
    // A titokbekérő ablak a megnyílás után 60 ms-mal az első mezőre fókuszál (korábban itt hiányzó
    // safeFocus függvény miatt ReferenceError volt); ellenőrizzük a fókuszt és hogy nincs konzolhiba.
    await sec.waitForTimeout(350);
    const focusedName = await sec.evaluate(() => (document.activeElement && document.activeElement.name) || '');
    if (focusedName !== 'password') throw new Error('A titokbekérő ablakban nem a jelszó mező kapott fókuszt: ' + focusedName);
    const secErr = winLogs.filter((l) => /safeFocus|ReferenceError|TypeError/.test(l));
    if (secErr.length) throw new Error('A titokbekérő ablakban konzolhiba volt: ' + secErr.join(' | '));
    await sec.locator('input[name="password"]').fill('Titkos-Jelszo-123');
    await sec.screenshot({ path: 'artifacts/16-secret-modal.png' });
    // A titokablak a beküldés után azonnal bezárul, ezért a kattintás hibája (bezárult oldal) nem baj.
    await sec.locator('#submitBtn').click({ timeout: 8000 }).catch(async (e) => {
      console.log('   (titokablak bezárult a kattintás közben)', String(e.message).split('\n')[0]);
      await sec.evaluate(() => { const b = document.querySelector('#submitBtn'); if (b) b.click(); }).catch(() => {});
    });
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(900);
    const chatText = await win.locator('#chatScroll').innerText();
    console.log('   secret not leaked:', !chatText.includes('Titkos-Jelszo-123'), '| saved:', chatText.includes('biztonságos') || chatText.includes('sikerült'));
    await shot('16-secret-result');
  });
  await step('regenerate reply', async () => {
    await tbClick('#newConvBtn');
    await win.waitForTimeout(500);
    await win.locator('#composerInput').fill('Szia!');
    await win.keyboard.press('Enter');
    await win.waitForFunction(() => document.querySelectorAll('.msg.assistant .msg-bubble').length > 0 && !document.querySelector('#streamingMsg'), null, { timeout: 15000 });
    await win.waitForTimeout(500);
    const before = await win.locator('.msg').count();
    const firstText = await win.locator('.msg.assistant .msg-bubble').last().innerText();
    const regenBtn = win.locator('[data-regen-msg]');
    console.log('   regen button count:', await regenBtn.count());
    await regenBtn.click();
    await win.waitForTimeout(700);
    await win.waitForFunction(() => document.querySelectorAll('.msg.assistant .msg-bubble').length > 0 && !document.querySelector('#streamingMsg') && !document.querySelector('.msg.assistant.streaming'), null, { timeout: 15000 });
    await win.waitForTimeout(600);
    const after = await win.locator('.msg').count();
    const secondText = await win.locator('.msg.assistant .msg-bubble').last().innerText();
    console.log('   msgs before/after:', before, after, '| reply non-empty:', firstText.trim().length > 0 && secondText.trim().length > 0);
    if (!(before === after && before === 2)) throw new Error('Az újragenerálás nem tartotta meg az üzenetszámot.');
    await shot('17-regenerate');
  });
  await step('web search and fetch', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.waitForSelector('#setWebProvider', { timeout: 20000 });
    const providers = await win.locator('#setWebProvider option').allTextContents();
    console.log('   web providers:', providers.join(' | '));
    await win.locator('#settingsPanel').evaluate((el) => { const w = el.querySelector('#setWebProvider'); if (w) w.scrollIntoView({ block: 'center' }); });
    await win.waitForTimeout(300);
    await shot('19-web-settings');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
    await tbClick('#newConvBtn');
    await win.waitForTimeout(400);
    await win.locator('#composerInput').fill('Keress rá a weben, mi az az Electron');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(700);
    const searchText = await win.locator('#chatScroll').innerText();
    console.log('   search reply:', searchText.replace(/\n+/g, ' ').slice(0, 240));
    if (!/Megnéztem a webet/.test(searchText) || !/találat|Keresés:/.test(searchText)) throw new Error('A webes keresés válasza hiányos.');
    await shot('20-web-search');
    await win.locator('#composerInput').fill('Olvasd el a https://example.com oldalt');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(700);
    const fetchText = await win.locator('#chatScroll').innerText();
    console.log('   fetch reply:', fetchText.replace(/\n+/g, ' ').slice(-260));
    if (!/Example Domain|Elolvastam az oldalt/.test(fetchText)) throw new Error('Az oldalolvasás válasza hiányos.');
    await shot('21-web-fetch');
  });
  await step('knowledge base', async () => {
    await ensurePanel('knowledge');
    await win.waitForSelector('.kb-shell', { timeout: 15000 });
    await win.waitForTimeout(300);
    await win.locator('#kbNewBase').click();
    await win.waitForSelector('#kbNewName', { timeout: 15000 });
    await win.locator('#kbNewName').fill('Kertészet');
    await win.locator('#kbNewDesc').fill('Növények gondozása saját jegyzetekből');
    console.log('   kb new base form:', JSON.stringify(await win.evaluate(() => ({ name: document.querySelector('#kbNewName') && document.querySelector('#kbNewName').value, desc: document.querySelector('#kbNewDesc') && document.querySelector('#kbNewDesc').value }))));
    await win.locator('#kbNewSave').click();
    await win.waitForSelector('.kb-detail', { timeout: 15000 });
    await win.locator('#kbAddText').click();
    await win.waitForSelector('#kbDocTitle', { timeout: 15000 });
    await win.locator('#kbDocTitle').fill('Paradicsom gondozás');
    await win.locator('#kbDocText').fill('A paradicsom szereti a napos helyet, és hetente kétszer kell öntözni. A föld legyen gazdag komposztban, és a leveleket ne érje víz, hogy elkerüljük a betegségeket. A palántákat május közepén ültessük ki a kertbe, legalább 60 centiméter távolságra egymástól.');
    await win.locator('#kbDocSave').click();
    await win.waitForSelector('.kb-doc', { timeout: 15000 });
    await win.waitForTimeout(500);
    await win.locator('#kbQuery').fill('paradicsom');
    await win.locator('#kbSearchBtn').click();
    await win.waitForSelector('.kb-res', { timeout: 15000 });
    const kbText = (await win.locator('.kb-shell').innerText()).replace(/\n+/g, ' | ');
    console.log('   kb:', kbText.slice(0, 420));
    if (!/Paradicsom gondozás/.test(kbText)) throw new Error('A tudásbázis panelből hiányzik a dokumentum: ' + kbText.slice(0, 420));
    if (!/Kertészet/.test(kbText)) throw new Error('A tudásbázis panelből hiányzik a bázis neve: ' + kbText.slice(0, 420));
    await shot('22-kb');
  });
  await step('knowledge search in chat', async () => {
    await tbClick('#newConvBtn');
    await win.waitForTimeout(500);
    await win.locator('#composerInput').fill('Keress a tudásbázisban: paradicsom gondozás');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(800);
    const chatText = await win.locator('#chatScroll').innerText();
    console.log('   kb chat:', chatText.replace(/\n+/g, ' ').slice(0, 320));
    if (!/Megnéztem a tudásbázist/.test(chatText) || !/Paradicsom/.test(chatText)) throw new Error('A tudásbázis-keresés válasza hiányos.');
    await shot('23-kb-chat');
  });
  await step('command palette and snippet insert', async () => {
    await win.locator('#composerInput').fill('');
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteRoot .palette', { timeout: 20000 });
    await win.waitForTimeout(300);
    const allCount = await win.locator('.palette-item').count();
    await win.locator('#paletteInput').fill('foglald');
    await win.waitForTimeout(250);
    const filtered = await win.locator('.palette-item').allInnerTexts();
    console.log('   palette items all:', allCount, '| filtered:', filtered.map((t) => t.replace(/\n+/g, ' / ')).join(' || ').slice(0, 160));
    if (allCount < 10) throw new Error('A parancspaletta túl kevés elemet mutat.');
    await shot('24-palette');
    await win.keyboard.press('Enter');
    await win.waitForTimeout(500);
    const composerVal = await win.locator('#composerInput').inputValue();
    console.log('   composer after snippet:', composerVal.replace(/\n+/g, ' ').slice(0, 120));
    if (!/Foglald össze az alábbi szöveget/.test(composerVal)) throw new Error('A snippet nem került a beírómezőbe.');
    await win.locator('#composerInput').fill('');
  });
  await step('snippet manager', async () => {
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteRoot .palette', { timeout: 20000 });
    await win.locator('#paletteInput').fill('prompt-könyvtár kezel');
    await win.waitForTimeout(250);
    await win.keyboard.press('Enter');
    await win.waitForSelector('#snipNew', { timeout: 20000 });
    try {
    const before = await win.locator('.snip-row').count();
    await win.locator('#snipNew').click();
    await win.waitForSelector('#snipTitle');
    await win.locator('#snipTitle').fill('Teszt snippet');
    await win.locator('#snipText').fill('Ez egy próba snippet szövege, amelyet a teszt hozott létre.');
    await win.locator('#snipSave').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.snip-row')].some((r) => /Teszt snippet/.test(r.textContent || '')), null, { timeout: 20000 }).catch(async (e) => {
      console.log('   snippet save diagnostics: modal=', (await win.locator('#modalRoot').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200), '| toasts=', (await win.locator('#toastRoot').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200), '| rows=', await win.locator('.snip-row').count());
      throw e;
    });
    await win.waitForTimeout(300);
    const after = await win.locator('.snip-row').count();
    console.log('   snippets before/after:', before, after, '| list:', (await win.locator('.snip-list').innerText()).replace(/\n+/g, ' | ').slice(0, 180));
    if (after !== before + 1) throw new Error('Az új snippet nem jelent meg a listában.');
    await shot('25-snippets');
    } finally {
      await dismissModals();
    }
  });
  await step('edit and resend message', async () => {
    const editBtn = win.locator('[data-edit-msg]').last();
    await editBtn.click();
    await win.waitForSelector('#editMsgText', { timeout: 20000 });
    await win.locator('#editMsgText').fill('Keress a tudásbázisban: paradicsom');
    await shot('26-edit-modal');
    await win.locator('#editMsgSave').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop') && !document.querySelector('#streamingMsg') && document.querySelectorAll('.msg.assistant .msg-bubble').length >= 1, null, { timeout: 30000 });
    await win.waitForTimeout(900);
    const chatText = await win.locator('#chatScroll').innerText();
    console.log('   edited chat:', chatText.replace(/\n+/g, ' ').slice(0, 240));
    if (!/paradicsom/.test(chatText) || !/módosítva/.test(chatText)) throw new Error('A szerkesztés nem érvényesült.');
    const msgCount = await win.locator('.msg.user').count();
    if (msgCount !== 1) throw new Error('A szerkesztés után nem egy felhasználói üzenet maradt.');
    await shot('27-edited');
  });
  await step('compare agents', async () => {
    const before = await win.locator('.msg.assistant .msg-bubble').count();
    await tbClick('#compareBtn');
    await win.waitForSelector('#compareSave', { timeout: 20000 });
    await win.waitForTimeout(300);
    await win.locator('[data-compare-agent]').nth(0).check();
    await win.locator('[data-compare-agent]').nth(1).check();
    await shot('28-compare-modal');
    await win.locator('#compareSave').click();
    await win.waitForFunction(() => /Összehasonlítás · 2/.test(document.querySelector('#compareBtn')?.textContent || ''), null, { timeout: 20000 });
    // Az összehasonlítás csak arra a beszélgetésre érvényes, amelyikben bekapcsolták (az új nem örökli),
    // ezért itt, ugyanebben a beszélgetésben küldünk egy üzenetet: három ügynök válaszol.
    await win.locator('#composerInput').fill('Szia!');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(1500);
    const after = await win.locator('.msg.assistant .msg-bubble').count();
    const names = (await win.locator('.msg.assistant .msg-meta .meta-name').allInnerTexts()).slice(-3);
    console.log('   compare replies:', after - before, '| senders:', names.join(', '), '| topbar:', (await win.locator('#compareBtn').innerText()).trim());
    if (after - before < 3) throw new Error('Az összehasonlítás nem adott három választ (kapott: ' + (after - before) + ').');
    await shot('29-compare');
    // Összehasonlítás kikapcsolása a modálban, hogy a következő üzenetekre már egy ügynök válaszoljon.
    await tbClick('#compareBtn');
    await win.waitForSelector('#compareClear', { timeout: 20000 });
    await win.locator('#compareClear').click();
    await win.waitForFunction(() => !/Összehasonlítás ·/.test(document.querySelector('#compareBtn')?.textContent || ''), null, { timeout: 20000 });
    // Új beszélgetés: nem örökli az összehasonlítást, pontosan egy ügynök válaszol.
    await tbClick('#newConvBtn');
    await win.waitForTimeout(700);
    const cmpNew = await win.evaluate(() => ((state.conversation && state.conversation.compareAgents) || []).length);
    console.log('   new conversation compareAgents:', cmpNew, '| topbar:', (await win.locator('#compareBtn').innerText()).trim());
    if (cmpNew !== 0) throw new Error('Az új beszélgetés örökölte az összehasonlítást: ' + cmpNew);
    await win.locator('#composerInput').fill('Szia, egyedül!');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(900);
    const one = await win.locator('.msg.assistant .msg-bubble').count();
    console.log('   new conversation replies:', one);
    if (one !== 1) throw new Error('Az új beszélgetésben nem pontosan egy válasz érkezett: ' + one);
  });
  await step('export conversation', async () => {
    await tbClick('#exportConvBtn');
    await win.waitForSelector('.export-path', { timeout: 20000 });
    const file = (await win.locator('.export-path').innerText()).trim();
    const exists = fs.existsSync(file);
    const content = exists ? fs.readFileSync(file, 'utf8') : '';
    console.log('   export path:', file, '| exists:', exists, '| chars:', content.length, '| has compare:', /Összehasonlítás:/.test(content));
    if (!exists || !/## Te/.test(content) || !/## /.test(content)) throw new Error('Az exportált fájl hiányos.');
    await shot('30-export');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('translate modal', async () => {
    await win.keyboard.press('Control+Shift+T');
    await win.waitForSelector('#trSource', { timeout: 20000 });
    const langCount = await win.locator('#trTo option').count();
    await win.locator('#trFrom').selectOption('hu');
    await win.locator('#trTo').selectOption('en');
    await win.locator('#trSource').fill('A kertben virágzanak a paradicsomok, és minden reggel meglocsolom őket.');
    await win.locator('#trRun').click();
    await win.waitForSelector('.tr-note', { timeout: 20000 });
    const trText = (await win.locator('#trResult').innerText()).replace(/\n+/g, ' ');
    console.log('   translate languages:', langCount, '| result:', trText.slice(0, 160));
    if (langCount < 30) throw new Error('Kevés nyelv a fordítás ablakban.');
    if (!/Valódi modell kell/.test(trText)) throw new Error('A demó jelzés hiányzik.');
    await shot('31-translate');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('full backup', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForTimeout(300);
    await win.locator('#setBackupBtn').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Biztonsági mentés elkészült/.test(t.textContent || '')), null, { timeout: 15000 });
    const toastText = await win.locator('.toast').last().innerText();
    console.log('   backup toast:', toastText.replace(/\n+/g, ' ').slice(0, 200));
    await shot('18-backup');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('webdav backup', async () => {
    const dav = createDavServer();
    const davUrl = await dav.start();
    try {
      await win.locator('#settingsBtn').click();
      await win.waitForSelector('#settingsPanel');
      await win.locator('[data-settings-tab="data"]').click();
      await win.waitForSelector('#webdavSection');
      await win.locator('#wdUrl').fill(davUrl);
      await win.locator('#wdUser').fill('noel');
      await win.locator('#wdPass').fill('app-pass');
      await win.locator('#wdDir').fill('TreeAI');
      await win.locator('#wdSave').click();
      await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /WebDAV beállítások mentve/.test(t.textContent || '')), null, { timeout: 10000 });
      await win.waitForSelector('#webdavSection');
      const ph = await win.locator('#wdPass').getAttribute('placeholder');
      if (!/Mentve/.test(ph || '')) throw new Error('A jelszó nem került a titkos tárolóba (nincs Mentve jelzés).');
      console.log('   saved: jelszó a titkos tárolóban,', ph);
      await win.locator('#wdTest').click();
      await win.waitForFunction(() => /kapcsolat működik/i.test(document.querySelector('#wdStatus')?.textContent || ''), null, { timeout: 10000 });
      console.log('   test:', (await win.locator('#wdStatus').innerText()).replace(/\n+/g, ' '));
      await win.locator('#wdUpload').click();
      await win.waitForFunction(() => /Feltöltve/.test(document.querySelector('#wdStatus')?.textContent || ''), null, { timeout: 30000 });
      console.log('   upload:', (await win.locator('#wdStatus').innerText()).replace(/\n+/g, ' ').slice(0, 220));
      await win.waitForSelector('#wdList .wd-item', { timeout: 10000 });
      console.log('   list:', (await win.locator('#wdList').innerText()).replace(/\n+/g, ' | ').slice(0, 200));
      const stored = [...dav.files.keys()];
      if (!stored.length) throw new Error('A mock szerverre nem került mentés.');
      const bundle = JSON.parse(dav.files.get(stored[0]).buf.toString('utf8'));
      if (bundle.format !== 'treeai-backup' || !bundle.files['settings.json']) throw new Error('A feltöltött mentés szerkezete hibás.');
      console.log('   bundle:', bundle.format, 'v' + bundle.version, Object.keys(bundle.files).length, 'fájl,', stored[0]);
      await win.locator('#webdavSection').scrollIntoViewIfNeeded();
      await win.waitForTimeout(300);
      await shot('32-webdav');
      await win.locator('#modalRoot [data-close-modal]').first().click();
      await win.waitForTimeout(300);
    } finally { await dav.stop(); }
  });
  await step('right rail: AI, Jegyzet, Festés, Fájltudás and the other panels', async () => {
    await backToChat();
    if (!(await win.locator('#rightRail').isVisible())) throw new Error('Nincs látható jobb oldali sáv (#rightRail).');
    const rail = await win.evaluate(() => Array.from(document.querySelectorAll('#rightRail .rail-btn')).map((b) => ({ t: (b.querySelector('.rail-label') || b).textContent.trim(), chat: b.hasAttribute('data-rail-chat'), panel: b.dataset.panel || '' })));
    console.log('   rail:', rail.map((r) => r.t).join(' | '));
    if (rail.length < 12) throw new Error('Túl kevés gomb a jobb sávon: ' + rail.length);
    const head = rail.slice(0, 5).map((r) => r.t).join(',');
    if (head !== 'AI,Jegyzet,Festés,Fájltudás,+ File') throw new Error('A jobb sáv eleje nem AI, Jegyzet, Festés, Fájltudás, + File: ' + head);
    if (!rail.some((r) => r.panel === 'editor')) throw new Error('A jobb sávon nincs + File (szerkesztő) gomb.');
    if (!rail[0].chat) throw new Error('A legfelső AI gomb nem a chat-váltó gomb.');
    const geo = await win.evaluate(() => { const r = document.querySelector('#rightRail').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), vw: window.innerWidth }; });
    console.log('   rail geometry:', JSON.stringify(geo));
    if (geo.right > geo.vw + 1 || geo.left < geo.vw * 0.85) throw new Error('A jobb sáv nincs a jobb szélen: ' + JSON.stringify(geo));
    const cut = await win.evaluate(() => {
      const out = [];
      document.querySelectorAll('#rightRail .rail-label').forEach((el) => {
        const r = document.createRange(); r.selectNodeContents(el);
        const tw = r.getBoundingClientRect().width, cw = el.clientWidth;
        if (tw > cw + 0.5) out.push({ t: el.textContent.trim(), tw: Math.round(tw * 10) / 10, cw });
      });
      const rail = document.querySelector('#rightRail');
      return { cut: out, overflowY: rail.scrollHeight - rail.clientHeight };
    });
    console.log('   rail labels truncated:', JSON.stringify(cut));
    if (cut.cut.length) throw new Error('A jobb sáv feliratai csonkítva vannak: ' + JSON.stringify(cut.cut));
    if (cut.overflowY > 1) throw new Error('A jobb sáv tartalma nem fér el 920px magasságban: ' + cut.overflowY + 'px');
    // Panel nyitva: az AI gomb nem aktív, a Jegyzet gomb igen.
    await ensurePanel('notes');
    await win.waitForTimeout(600); // a panel kicsúszó animációja után mérünk
    const openState = await win.evaluate(() => ({ note: document.querySelector('#rightRail .panel-toggle[data-panel="notes"]').classList.contains('active'), ai: document.querySelector('#rightRail [data-rail-chat]').classList.contains('active'), body: document.body.classList.contains('panel-open') }));
    console.log('   notes open:', JSON.stringify(openState));
    if (!openState.note || openState.ai || !openState.body) throw new Error('A Jegyzet gomb/panel állapota rossz: ' + JSON.stringify(openState));
    const ov = await win.evaluate(() => { const p = document.querySelector('#sidepanel').getBoundingClientRect(); const r = document.querySelector('#rightRail').getBoundingClientRect(); return { panelRight: Math.round(p.right), railLeft: Math.round(r.left) }; });
    console.log('   panel vs rail:', JSON.stringify(ov));
    if (ov.panelRight > ov.railLeft + 1) throw new Error('A panel rálóg a jobb sávra: ' + JSON.stringify(ov));
    await shot('50-right-rail-notes');
    // Az AI gombbal visszaváltunk a chathez: a panel bezárul, az AI gomb aktív lesz.
    await win.locator('#rightRail [data-rail-chat]').click();
    await win.waitForFunction(() => !document.querySelector('#sidepanel').classList.contains('open'), null, { timeout: 5000 });
    await win.waitForTimeout(300);
    const backState = await win.evaluate(() => ({ ai: document.querySelector('#rightRail [data-rail-chat]').classList.contains('active'), body: document.body.classList.contains('panel-open') }));
    if (!backState.ai || backState.body) throw new Error('Az AI gombbal nem váltottunk vissza a chathez: ' + JSON.stringify(backState));
    // A Jegyzet gomb a sávról nyitja a panelt.
    await win.locator('#rightRail .panel-toggle[data-panel="notes"]').click();
    await win.waitForFunction(() => { const v = document.querySelector('[data-panel-view="notes"]'); return v && v.classList.contains('active') && document.querySelector('#sidepanel').classList.contains('open'); }, null, { timeout: 8000 });
    await backToChat();
    await win.waitForTimeout(300);
  });
  await step('topbar: buttons do not overlap and nothing is duplicated', async () => {
    const info = await win.evaluate(() => {
      const right = document.querySelector('.topbar-right');
      const items = right ? Array.from(right.children).filter((el) => el.getBoundingClientRect().width > 0) : [];
      const boxes = items.map((el) => { const r = el.getBoundingClientRect(); return { id: el.id || el.className, l: Math.round(r.left), r: Math.round(r.right) }; });
      const left = document.querySelector('.topbar-left');
      const lr = left ? left.getBoundingClientRect() : null;
      return { boxes, leftRight: lr ? Math.round(lr.right) : 0 };
    });
    console.log('   topbar-right boxes:', JSON.stringify(info.boxes));
    for (let i = 1; i < info.boxes.length; i++) {
      const a = info.boxes[i - 1], b = info.boxes[i];
      if (b.l < a.r - 1) throw new Error(`A topbar gombjai átfedik egymást: ${a.id} (${a.r}) és ${b.id} (${b.l})`);
    }
    if (info.boxes.length && info.boxes[0].l < info.leftRight - 1) throw new Error('A topbar jobb oldali gombjai rálógnak a bal oldali címre.');
    // A topbarban csak egy új beszélgetés gomb van (+ ikon), szöveges „Új beszélgetés” gomb nincs mellette.
    const newBtns = await win.evaluate(() => Array.from(document.querySelectorAll('#topbar button')).filter((b) => /Új beszélgetés/.test(b.title || '') || /^\s*\+\s*Új\b/i.test((b.textContent || '').trim())).map((b) => b.id || b.className));
    console.log('   topbar new-conversation buttons:', JSON.stringify(newBtns));
    if (newBtns.length !== 1 || newBtns[0] !== 'newConvBtn') throw new Error('A topbar új beszélgetés gombjai nem egyediek: ' + JSON.stringify(newBtns));
    // Üres beszélgetésnél a chatben ott a „+ Új beszélgetés”, de csak egy.
    const subNew = await win.evaluate(() => Array.from(document.querySelectorAll('.conv-sub.new')).filter((b) => b.offsetParent).length);
    console.log('   chat „+ Új beszélgetés” gombok:', subNew);
    if (subNew > 1) throw new Error('Dupla „+ Új beszélgetés” gomb van a chatben.');
    await shot('50b-topbar');
  });
  await step('file knowledge: new file, edit, save, AI tools from chat', async () => {
    await backToChat();
    await ensurePanel('fk');
    await win.waitForSelector('#fkList', { timeout: 10000 });
    await win.waitForFunction(() => { const l = document.querySelector('#fkList'); return l && !/Betöltés/.test(l.textContent || ''); }, null, { timeout: 10000 }).catch(() => {});
    await win.locator('#fkNewBtn').click();
    await win.waitForSelector('#promptInput', { timeout: 8000 });
    await win.locator('#promptInput').fill('teszt-jegyzet.md');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => { const n = document.querySelector('#fkName'); return n && n.value === 'teszt-jegyzet.md'; }, null, { timeout: 10000 });
    await win.waitForTimeout(400);
    await win.locator('#fkContent').fill('Ez a Fájltudás teszt tartalma.\n\n- első pont\n- második pont');
    await win.waitForTimeout(300);
    await win.locator('#fkSaveBtn').click();
    await win.waitForFunction(() => (state.fk.files || []).some((f) => f.path === 'teszt-jegyzet.md'), null, { timeout: 10000 });
    await win.waitForTimeout(400);
    console.log('   fk files after save:', JSON.stringify(await win.evaluate(() => (state.fk.files || []).map((f) => f.path))));
    await win.locator('#fkSearch').fill('teszt');
    await win.waitForFunction(() => document.querySelectorAll('#fkList .fk-item').length >= 1, null, { timeout: 8000 });
    const listText = (await win.locator('#fkList').innerText()).replace(/\n+/g, ' | ').slice(0, 180);
    console.log('   fk list (search "teszt"):', listText);
    if (!/teszt-jegyzet\.md/.test(listText)) throw new Error('A Fájltudás kereső nem találta a fájlt: ' + listText);
    await shot('51-fk-panel');
    // Az AI ír a Fájltudásba (fk_write), majd listázza (fk_list) – TreeByte chatből.
    await backToChat();
    await setKind('byte');
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(400);
    await tbClick('#newConvBtn');
    await win.waitForTimeout(600);
    await send('Írj egy fájlt a fájltudásba: ai-jegyzet.md');
    await win.waitForFunction(() => (state.fk.files || []).some((f) => f.path === 'ai-jegyzet.md'), null, { timeout: 15000 });
    console.log('   fk files after AI write:', JSON.stringify(await win.evaluate(() => (state.fk.files || []).map((f) => f.path))));
    const lastMsg = () => win.evaluate(() => { const c = state.conversation; const ms = (c && c.messages) || []; const m = ms[ms.length - 1]; return m ? String(m.content || '') : ''; });
    const writeReply = (await lastMsg()).replace(/\s+/g, ' ').slice(0, 220);
    console.log('   fk_write reply:', writeReply);
    if (!/ai-jegyzet\.md/.test(writeReply)) throw new Error('Az fk_write válasz nem említi az ai-jegyzet.md fájlt: ' + writeReply);
    await send('Mi van a fájltudásban?');
    const listReply = (await lastMsg()).replace(/\s+/g, ' ').slice(0, 260);
    console.log('   fk_list reply (Byte):', listReply);
    if (!/ai-jegyzet\.md/.test(listReply)) throw new Error('A „Mi van a fájltudásban?” válasz nem sorolja fel az ai-jegyzet.md-t: ' + listReply);
    // Ugyanez TreeBit chatből is elérhető.
    await setKind('bit');
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(400);
    await tbClick('#newConvBtn');
    await win.waitForTimeout(600);
    await send('Mi van a fájltudásban?');
    const bitReply = (await lastMsg()).replace(/\s+/g, ' ').slice(0, 260);
    console.log('   fk_list reply (Bit):', bitReply);
    if (!/ai-jegyzet\.md/.test(bitReply)) throw new Error('A TreeBit chat nem éri el a Fájltudást: ' + bitReply);
    await ensurePanel('fk');
    await win.locator('#fkSearch').fill('');
    await win.waitForTimeout(500);
    await win.waitForFunction(() => { const l = document.querySelector('#fkList'); return l && /ai-jegyzet\.md/.test(l.textContent || ''); }, null, { timeout: 10000 });
    await shot('52-fk-ai-written');
    await backToChat();
    await win.waitForTimeout(300);
  });
  await step('+ File editor: type, AI targeted edit, diff, undo, save as, save with confirm, left sidebar button', async () => {
    await backToChat();
    await ensurePanel('editor');
    await win.waitForSelector('#edText', { timeout: 10000 });
    await win.waitForFunction(() => { const t = document.querySelector('#edText'); return t && !t.disabled; }, null, { timeout: 10000 });
    const initial = 'A reggeli italom a Kávé.\nA második sor változatlan marad.\nA harmadik sor is érintetlen.';
    const getDoc = () => win.evaluate(async () => {
      const docs = state.editor.docs || [];
      if (!docs.length) return null;
      const res = await inv('editor:get', { id: docs[0].id });
      return res && res.ok ? res.doc : null;
    });
    const lastMsg = () => win.evaluate(() => { const ms = (state.conversation && state.conversation.messages) || []; const m = ms[ms.length - 1]; return m ? String(m.content || '') : ''; });
    await win.locator('#edText').fill(initial);
    await win.waitForTimeout(800); // 320 ms debounce + IPC
    let doc = await getDoc();
    console.log('   editor doc after typing:', doc && doc.content.split('\n').length, 'sor |', (doc && doc.content.split('\n')[0]));
    if (!doc || doc.content !== initial) throw new Error('A beírt szöveg nem jutott el a főfolyamat szerkesztőjébe: ' + JSON.stringify(doc && doc.content));
    const docId = doc.id;
    await shot('53-editor-typed');
    // 1) AI célzott szerkesztés a chatből: csak a „Kávé” szó cserélődik „Tea”-ra.
    await backToChat();
    await send('A szerkesztőben cseréld ki a „Kávé” szót „Tea” szóra.');
    doc = await getDoc();
    const afterAi = 'A reggeli italom a Tea.\nA második sor változatlan marad.\nA harmadik sor is érintetlen.';
    console.log('   editor doc after AI edit:', JSON.stringify(doc && doc.content));
    if (!doc || doc.content !== afterAi) throw new Error('Az AI nem csak a kért részt módosította: ' + JSON.stringify(doc && doc.content));
    const aiReply = (await lastMsg()).replace(/\s+/g, ' ').slice(0, 160);
    console.log('   editor AI reply:', aiReply);
    if (!/szerkeszt/i.test(aiReply)) throw new Error('Az AI válasza nem említi a szerkesztést: ' + aiReply);
    // A panelen is ez látszik. Még nincs mentve: a Változások nézet a teljes tartalmat hozzáadottként mutatja.
    await ensurePanel('editor');
    await win.waitForFunction(() => { const t = document.querySelector('#edText'); return t && /Tea/.test(t.value || ''); }, null, { timeout: 10000 });
    await win.locator('#edDiffBtn').click();
    await win.waitForFunction(() => { const d = document.querySelector('#edDiff'); return d && !d.hidden && d.querySelectorAll('.ed-diff-line.add').length >= 1; }, null, { timeout: 8000 });
    const unsavedDiff = await win.evaluate(() => ({ head: (document.querySelector('#edDiff .ed-diff-head') || {}).textContent || '', add: document.querySelectorAll('#edDiff .ed-diff-line.add').length, del: document.querySelectorAll('#edDiff .ed-diff-line.del').length }));
    console.log('   editor diff (unsaved):', JSON.stringify(unsavedDiff));
    if (unsavedDiff.add !== 3 || unsavedDiff.del !== 0 || !/nincs mentve/.test(unsavedDiff.head)) throw new Error('A mentetlen dokumentum változásnézete rossz: ' + JSON.stringify(unsavedDiff));
    await win.locator('#edDiffBtn').click();
    // 2) Visszavonás: az AI szerkesztése a felhasználó Ctrl+Z-jével visszamegy.
    await win.locator('#edUndoBtn').click();
    await win.waitForFunction((orig) => { const t = document.querySelector('#edText'); return t && t.value === orig; }, initial, { timeout: 10000 });
    doc = await getDoc();
    if (!doc || doc.content !== initial) throw new Error('A visszavonás után nem az eredeti szöveg áll vissza: ' + JSON.stringify(doc && doc.content));
    // 3) Mentés másként: bárhová, bármilyen névvel és kiterjesztéssel.
    const outPath = '/tmp/treeai-uitest-out/teszt-' + Date.now() + '.md';
    await win.locator('#edSaveAsBtn').click();
    await win.waitForSelector('#edSavePath', { timeout: 8000 });
    await win.locator('#edSavePath').fill(outPath);
    await win.waitForTimeout(150);
    const typeHint = await win.locator('#edSaveType').innerText();
    console.log('   editor save-as hint:', typeHint);
    if (!/Markdown/.test(typeHint)) throw new Error('A mentés másként ablak nem ismeri fel a típust: ' + typeHint);
    await win.locator('#edSaveGoBtn').click();
    await win.waitForFunction(() => !document.querySelector('#edSavePath'), null, { timeout: 10000 });
    await win.waitForTimeout(600);
    if (!fs.existsSync(outPath)) throw new Error('A fájl nem jött létre: ' + outPath);
    if (fs.readFileSync(outPath, 'utf8') !== initial) throw new Error('A mentett fájl tartalma nem egyezik: ' + fs.readFileSync(outPath, 'utf8'));
    doc = await getDoc();
    console.log('   editor saved doc:', JSON.stringify(doc && { name: doc.name, path: doc.path, dirty: doc.dirty }));
    if (!doc || doc.path !== outPath || doc.dirty) throw new Error('A szerkesztő állapota mentés után rossz: ' + JSON.stringify(doc));
    // 4) Mentett dokumentum: egy újabb AI-szerkesztés után a Változások nézet csak a tényleges különbséget mutatja.
    await backToChat();
    await send('A szerkesztőben cseréld ki a „Kávé” szót „Tea” szóra.');
    doc = await getDoc();
    if (!doc || doc.content !== afterAi || doc.dirty !== true) throw new Error('A mentett dokumentum AI-szerkesztése után rossz az állapot: ' + JSON.stringify(doc && { c: doc.content, d: doc.dirty }));
    await ensurePanel('editor');
    await win.waitForFunction(() => { const t = document.querySelector('#edText'); return t && /Tea/.test(t.value || ''); }, null, { timeout: 10000 });
    await win.locator('#edDiffBtn').click();
    await win.waitForFunction(() => { const d = document.querySelector('#edDiff'); return d && !d.hidden && d.querySelectorAll('.ed-diff-line.add').length >= 1 && d.querySelectorAll('.ed-diff-line.del').length >= 1; }, null, { timeout: 8000 });
    const diffInfo = await win.evaluate(() => ({
      add: Array.from(document.querySelectorAll('#edDiff .ed-diff-line.add .ed-diff-text')).map((e) => e.textContent),
      del: Array.from(document.querySelectorAll('#edDiff .ed-diff-line.del .ed-diff-text')).map((e) => e.textContent),
      head: (document.querySelector('#edDiff .ed-diff-head') || {}).textContent || ''
    }));
    console.log('   editor diff (saved):', JSON.stringify(diffInfo));
    if (diffInfo.add.length !== 1 || diffInfo.del.length !== 1 || diffInfo.add[0] !== 'A reggeli italom a Tea.' || diffInfo.del[0] !== 'A reggeli italom a Kávé.') {
      throw new Error('A Változások nézet nem csak a megváltozott sort mutatja: ' + JSON.stringify(diffInfo));
    }
    if (/második sor|harmadik sor/.test(JSON.stringify(diffInfo))) throw new Error('A változatlan sorok is megjelentek a diffben: ' + JSON.stringify(diffInfo));
    await shot('53b-editor-diff');
    await win.locator('#edDiffBtn').click();
    // 5) Mentés a saját helyére: előbb megmutatja a változásokat, és megerősítést kér.
    await win.locator('#edSaveBtn').click();
    await win.waitForSelector('#edConfirmSave', { timeout: 8000 });
    const confirmInfo = await win.evaluate(() => { const m = document.querySelector('#modalRoot'); return { summary: (m.querySelector('.ed-diff-summary') || {}).textContent || '', add: m.querySelectorAll('.ed-diff-line.add').length, del: m.querySelectorAll('.ed-diff-line.del').length, sub: (m.querySelector('.modal-head') || m).textContent.slice(0, 160) }; });
    console.log('   editor save confirm:', JSON.stringify(confirmInfo));
    if (confirmInfo.add !== 1 || confirmInfo.del !== 1 || !/\+1 sor/.test(confirmInfo.summary)) throw new Error('A mentés előtti megerősítő ablak nem a változást mutatja: ' + JSON.stringify(confirmInfo));
    await shot('53c-editor-save-confirm');
    await win.locator('#edConfirmSave').click();
    await win.waitForFunction(() => !document.querySelector('#edConfirmSave'), null, { timeout: 10000 });
    await win.waitForTimeout(600);
    if (fs.readFileSync(outPath, 'utf8') !== afterAi) throw new Error('A mentés után a fájl tartalma nem a módosított szöveg: ' + JSON.stringify(fs.readFileSync(outPath, 'utf8')));
    doc = await getDoc();
    if (!doc || doc.dirty !== false) throw new Error('A mentés után a dokumentum még módosítottnak látszik: ' + JSON.stringify(doc && { d: doc.dirty }));
    // 6) A bal oldalsáv „+ File szerkesztő” gombja is nyitja a panelt.
    await backToChat();
    if (!(await win.locator('#openEditorBtn').isVisible())) throw new Error('A bal oldalsávon nincs látható „+ File szerkesztő” gomb.');
    await win.locator('#openEditorBtn').click();
    await win.waitForFunction(() => { const v = document.querySelector('[data-panel-view="editor"]'); return v && v.classList.contains('active') && document.querySelector('#sidepanel').classList.contains('open'); }, null, { timeout: 8000 });
    await win.waitForTimeout(500);
    const headTxt = (await win.locator('#panelHeader').innerText().catch(() => '')) || '';
    console.log('   editor panel title:', headTxt.replace(/\n+/g, ' | ').slice(0, 100));
    if (!/Szerkesztő \(\+ File\)/.test(headTxt)) throw new Error('A szerkesztő panel fejléce rossz: ' + headTxt);
    await shot('53d-editor-saved');
    await backToChat();
    await win.waitForTimeout(300);
  });
  await step('conversation search: one search, scoped to the active kind tab', async () => {
    const search = async (q) => {
      await win.locator('#sidebarSearch').fill(q);
      await win.waitForTimeout(650);
    };
    // Régi, törölt keresők ne legyenek a felületen.
    for (const gone of ['#convSearch', '#convResults', '#agentSearch', '#newAgentInline']) {
      if (await win.locator(gone).count()) throw new Error('Régi kereső/gomb maradt a felületen: ' + gone);
    }
    // TreeBit beszélgetés két egyedi szóval: az egyik a címbe, a másik csak üzenetbe kerül.
    await backToChat();
    await setKind('bit');
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(500);
    await send('Almafa projekt ötlet');
    await send('Koboldfa mese vázlat');
    console.log('   bit conversations:', JSON.stringify(await win.evaluate(() => state.conversations.map((c) => c.title || ''))).slice(0, 200));
    if (await win.locator('#groupsSection').isVisible()) throw new Error('A Csapatok szekció látszik a TreeBit fülön.');
    await search('almafa');
    const bitHits = await win.locator('#searchResults .conv-hit').count();
    const bitText = (await win.locator('#searchResults').innerText()).replace(/\n+/g, ' | ').slice(0, 180);
    console.log('   bit search "almafa":', bitHits, 'találat |', bitText);
    if (!bitHits) throw new Error('A TreeBit fülön nincs találat a TreeBit beszélgetésre.');
    if (!(await win.locator('#sidebarLists').isHidden())) throw new Error('Keresés közben a lista nem rejtőzött el.');
    await search('koboldfa');
    const msgHits = await win.locator('#searchResults .conv-hit').count();
    console.log('   bit search "koboldfa" (üzenet):', msgHits, 'találat |', (await win.locator('#searchResults').innerText()).replace(/\n+/g, ' | ').slice(0, 180));
    if (!msgHits) throw new Error('Az üzenet-keresés nem talált rá a kérdésre.');
    await search('zzzz-nincs-ilyen-123');
    if (!/Nincs találat/.test(await win.locator('#searchResults').innerText())) throw new Error('Hiányzó „Nincs találat” üzenet.');
    await search('Byte');
    if (await win.locator('#searchResults .agent-hit').count()) throw new Error('A TreeBit fülön TreeByte ügynök-találat jelent meg.');
    // Találatra kattintva a kereső kiürül, és a beszélgetés megnyílik.
    await search('almafa');
    await win.locator('#searchResults .conv-hit').first().click();
    await win.waitForTimeout(800);
    if ((await win.locator('#sidebarSearch').inputValue()) !== '') throw new Error('Keresés után a mező nem ürült ki.');
    if (await win.locator('#searchResults').isVisible()) throw new Error('Találat kiválasztása után a találati lista nem tűnt el.');
    console.log('   opened from hit:', (await win.locator('#topbar').innerText()).replace(/\n+/g, ' | ').slice(0, 120));
    // TreeByte fül: a TreeBit beszélgetésre nincs találat, a Csapatok látszanak, a TreeByte találat megjelenik.
    await setKind('byte');
    if (!(await win.locator('#groupsSection').isVisible())) throw new Error('A Csapatok szekció nem látszik a TreeByte fülön.');
    await search('almafa');
    if (await win.locator('#searchResults .conv-hit').count()) throw new Error('A TreeByte fülön TreeBit beszélgetés-találat jelent meg.');
    if (!/Nincs találat/.test(await win.locator('#searchResults').innerText())) throw new Error('A TreeByte fülön hiányzik a „Nincs találat” üzenet.');
    await search('Készíts egy fájlt');
    const byteHits = await win.locator('#searchResults .conv-hit').count();
    const byteText = (await win.locator('#searchResults').innerText()).replace(/\n+/g, ' | ').slice(0, 180);
    console.log('   byte search "Készíts egy fájlt":', byteHits, 'találat |', byteText);
    if (!byteHits) throw new Error('A TreeByte fülön nincs találat a TreeByte beszélgetésre.');
    if (/· Bit\b/.test(byteText)) throw new Error('TreeBit találat keveredett a TreeByte fülre: ' + byteText);
    await search('Byte');
    if (!(await win.locator('#searchResults .agent-hit').count())) throw new Error('A TreeByte fülön nincs TreeByte ügynök-találat.');
    await shot('33-conv-search');
    await search('');
    if (!(await win.locator('#searchResults').isHidden())) throw new Error('Üres keresésnél a találati lista nem tűnt el.');
    if (!(await win.locator('#sidebarLists').isVisible())) throw new Error('Üres keresésnél a lista nem tért vissza.');
    await win.locator('#composerInput').fill('Ez egy próba szöveg a token becsléshez.');
    await win.waitForTimeout(250);
    const est = await win.locator('#tokenEst').innerText();
    if (!/≈\s*\d+\s*token/.test(est)) throw new Error('Nincs token-becslés: ' + est);
    console.log('   token estimate:', est);
    await win.locator('#composerInput').fill('');
    await win.waitForTimeout(200);
  });
  let qw = null;
  let petWin = null;
  await step('treeai bot: settings switch shows desktop pet', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="bot"]').click();
    await win.waitForSelector('#botEnabled');
    await win.waitForTimeout(400);
    await shot('34-bot-settings');
    const petP = app.waitForEvent('window', { timeout: 20000 });
    // A kapcsoló egy stílusozott switch: a rejtett checkbox-ot kattintjuk programozottan.
    await win.locator('#botEnabled').evaluate((el) => el.click());
    const pet = await petP;
    petWin = pet;
    await pet.waitForSelector('#pet', { timeout: 15000 });
    await pet.waitForTimeout(900);
    const ptitle = await pet.title();
    const enabled = await win.evaluate(() => !!(state.settings.bot && state.settings.bot.enabled));
    console.log('   pet window:', JSON.stringify(ptitle), '| file:', pet.url().split('/').pop(), '| settings.bot.enabled:', enabled);
    if (!/TreeAI Bot/.test(ptitle)) throw new Error('A kisállat ablak címe: ' + ptitle);
    if (!enabled) throw new Error('A beállításban a TreeAI Bot nem kapcsolt be.');
    await pet.screenshot({ path: 'artifacts/35-treeai-bot.png' }).catch(() => {});
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('quick chat: ctrl+shift+space opens the redesigned Quick Chat', async () => {
    const qP = app.waitForEvent('window', { timeout: 15000 });
    await win.locator('#composerInput').focus();
    await win.keyboard.press('Control+Shift+Space');
    qw = await qP;
    await qw.waitForSelector('#qcInput', { timeout: 15000 });
    await qw.waitForTimeout(900);
    const groups = await qw.locator('#qcAgent optgroup').evaluateAll((els) => els.map((g) => g.label));
    const nAg = await qw.locator('#qcAgent option').count();
    console.log('   quick chat agents:', nAg, '| groups:', groups.join(', '), '| empty title:', await qw.locator('.qc-empty-title').innerText().catch(() => ''));
    if (nAg < 2) throw new Error('A Quick Chatben nincsenek ügynökök.');
    if (!groups.includes('TreeBit') || !groups.includes('TreeByte')) throw new Error('Az ügynöklista nem TreeBit/TreeByte csoportos: ' + groups.join(', '));
    await qw.screenshot({ path: 'artifacts/36-quick-chat.png' });
    await qw.locator('#qcInput').fill('Készíts egy fájlt a gyorskérdésből!');
    await qw.waitForTimeout(200);
    await qw.locator('#qcInput').press('Enter');
    await qw.waitForFunction(() => {
      const b = [...document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble')].filter((x) => !x.closest('.qc-stream') && !x.closest('.qc-thinking'));
      return b.some((x) => (x.textContent || '').trim().length > 15) && !document.querySelector('#qcSend.stop');
    }, null, { timeout: 30000 });
    await qw.waitForTimeout(600);
    const msgs = await qw.locator('#qcMsgs .qc-msg, #qcMsgs .qc-tool').evaluateAll((els) => els.map((e) => (e.className.includes('qc-user') ? 'U: ' : e.className.includes('qc-tool') ? 'T: ' : 'B: ') + (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 64)));
    console.log('   quick chat transcript:', msgs.join(' || ').slice(0, 420));
    if (!msgs.some((t) => /^(B: )/.test(t) && t.length > 20)) throw new Error('A Quick Chatben nem érkezett meg a demó válasz.');
    await qw.screenshot({ path: 'artifacts/37-quick-answer.png' });
    const st = await win.evaluate(() => window.treeai.invoke('quick:status'));
    console.log('   quick window visible:', st && st.visible, '| shortcut registered:', st && st.shortcut);
  });
  await step('quick chat: switch to TreeByte and drop a file as attachment', async () => {
    const list = await qw.locator('#qcAgent option').evaluateAll((els) => els.map((o) => ({ id: o.value, group: o.parentElement.label, label: o.textContent })));
    const byte = list.find((o) => o.group === 'TreeByte');
    if (!byte) throw new Error('Nincs TreeByte a Quick Chat ügynöklistájában.');
    await qw.locator('#qcAgent').selectOption(byte.id);
    await qw.waitForTimeout(900);
    const qstate = await win.evaluate(() => window.treeai.invoke('quick:init').then((r) => r.state));
    const convText = await qw.locator('#qcConv').evaluate((s) => s.selectedOptions[0].textContent);
    console.log('   switched to:', byte.label.trim(), '| quick state agent ok:', qstate.agentId === byte.id, '| conv:', convText);
    if (qstate.agentId !== byte.id) throw new Error('A főfolyamat Quick Chat állapota nem követte az ügynökváltást.');
    const dropPath = '/tmp/treeai-uitest-drop.txt';
    fs.writeFileSync(dropPath, 'TreeAI Bot teszt melléklet\n');
    const res = await win.evaluate((p) => window.treeai.invoke('pet:drop', { paths: [p] }), dropPath);
    if (!res || !res.ok) throw new Error('pet:drop hiba: ' + JSON.stringify(res));
    await qw.waitForSelector('#qcAtts .qc-chip', { timeout: 8000 });
    console.log('   dropped attachment:', (await qw.locator('#qcAtts .qc-chip').first().innerText()).replace(/\s+/g, ' '));
    await qw.screenshot({ path: 'artifacts/38-quick-attachment.png' });
    await qw.locator('#qcInput').fill('Foglald össze, mi van ebben a fájlban!');
    await qw.waitForTimeout(200);
    await qw.locator('#qcInput').press('Enter');
    await qw.waitForFunction(() => {
      const b = [...document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble')].filter((x) => !x.closest('.qc-stream') && !x.closest('.qc-thinking'));
      return !!document.querySelector('#qcMsgs .qc-user .qc-matts .qc-chip') && b.some((x) => (x.textContent || '').trim().length > 10) && !document.querySelector('#qcSend.stop');
    }, null, { timeout: 30000 });
    await qw.waitForTimeout(500);
    const sentAtt = await qw.locator('#qcMsgs .qc-user .qc-matts .qc-chip').first().innerText();
    console.log('   sent with attachment:', sentAtt.replace(/\s+/g, ' '), '| composer chips hidden:', await qw.locator('#qcAtts').isHidden());
    await qw.screenshot({ path: 'artifacts/39-quick-attachment-sent.png' });
  });
  await step('quick chat: maximize opens the same conversation in the main window', async () => {
    const qTitle = await qw.locator('#qcConv').evaluate((s) => s.selectedOptions[0].textContent);
    console.log('   quick chat conversation title:', qTitle);
    await qw.locator('#qcMax').click();
    await win.waitForFunction((t) => {
      const sel = document.querySelector('#convSelect');
      const cur = sel && sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent || '' : '';
      return cur === t && document.querySelectorAll('#chatScroll .msg').length >= 2;
    }, qTitle, { timeout: 20000 });
    await win.waitForTimeout(900);
    const title = await win.locator('#convSelect').evaluate((s) => s.selectedOptions[0].textContent);
    const qst = await win.evaluate(() => window.treeai.invoke('quick:status'));
    console.log('   main window conversation:', title, '| messages:', await win.locator('#chatScroll .msg').count(), '| quick visible:', qst && qst.visible, '| attachment visible:', /treeai-uitest-drop/.test(await win.locator('#chatScroll').innerText()));
    if (qst && qst.visible) throw new Error('Nagyítás után a Quick Chat ablaka nem rejtődött el.');
    await shot('40-quick-maximized');
  });
  await step('mcp catalog: search and add a server', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="mcp"]').click();
    await win.waitForSelector('[data-mcp-view="local"]', { timeout: 15000 });
    if (await win.locator('#mcpCatalog').count() === 0) { await win.locator('[data-mcp-view="local"]').click(); }
    await win.waitForSelector('#mcpCatalog', { timeout: 15000 });
    await win.waitForFunction(() => { const c = document.querySelector('#catCount'); return c && /\d/.test(c.textContent || ''); }, null, { timeout: 15000 });
    console.log('   catalog:', await win.locator('#catCount').innerText(), '|', (await win.locator('#catNote').innerText()).replace(/\s+/g, ' ').slice(0, 170));
    await win.locator('#mcpCatalog').scrollIntoViewIfNeeded();
    await win.locator('#mcpCatSearch').fill('Lépésenkénti');
    await win.waitForSelector('.cat-card[data-cat-id="manual/sequential-thinking"]', { timeout: 10000 });
    await win.waitForTimeout(300);
    await win.locator('[data-cat-add="manual/sequential-thinking"]').click();
    await win.waitForFunction(() => state.mcp && state.mcp.servers && state.mcp.servers.some((s) => s.catalogId === 'manual/sequential-thinking'), null, { timeout: 30000 });
    const connected = await win.waitForFunction(() => {
      const s = (state.mcp && state.mcp.servers || []).find((x) => x.catalogId === 'manual/sequential-thinking');
      return s && s.status === 'connected' ? s : null;
    }, null, { timeout: 60000 }).then((h) => h.jsonValue()).catch(() => null);
    const srv = connected || await win.evaluate(() => { const s = state.mcp.servers.find((x) => x.catalogId === 'manual/sequential-thinking'); return s ? { name: s.name, status: s.status, error: s.error } : null; });
    console.log('   added server:', JSON.stringify({ name: srv && srv.name, status: srv && srv.status, tools: srv && srv.tools ? srv.tools.length : 0, error: srv && srv.error || '' }));
    await win.locator('#mcpCatSearch').fill('');
    await win.waitForTimeout(800);
    await win.locator('#mcpCatalog').scrollIntoViewIfNeeded();
    await win.waitForTimeout(200);
    await shot('41-mcp-catalog');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('channels panel: webhook add, test, delete', async () => {
    await ensurePanel('channels');
    await win.waitForSelector('#chList', { timeout: 10000 });
    await win.waitForTimeout(400);
    console.log('   channels empty state:', await win.locator('#chList .ch-empty').count(), '| quick tiles:', (await win.locator('#chList .ch-tile-name').allTextContents()).join(', '));
    await shot('42-channels-empty');
    await win.locator('#chNewBtn').click();
    await win.waitForSelector('#chType');
    await win.locator('#chType').selectOption('webhook');
    await win.waitForTimeout(300);
    await win.locator('#chName').fill('Teszt webhook');
    await win.locator('#chSaveBtn').click();
    await win.waitForSelector('.ch-card', { timeout: 10000 });
    await win.waitForTimeout(700);
    const url = await win.locator('.ch-card .ch-url').first().innerText();
    console.log('   channel card:', (await win.locator('.ch-card .ch-name').first().innerText()).replace(/\s+/g, ' '), '| url:', url);
    if (!/\/webhook\//.test(url)) throw new Error('A webhook URL hiányzik: ' + url);
    await win.locator('.ch-card [data-ch-test]').first().click();
    await win.waitForFunction(() => { const o = document.querySelector('.ch-card .ch-test-out.ok'); return o && (o.textContent || '').trim().length > 0; }, null, { timeout: 15000 });
    console.log('   channel test:', await win.locator('.ch-card .ch-test-out').first().innerText());
    await win.waitForTimeout(300);
    await shot('43-channels');
    await win.locator('.ch-card [data-ch-del]').first().click();
    await win.waitForSelector('#modalRoot [data-confirm]', { timeout: 8000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => document.querySelectorAll('.ch-card').length === 0, null, { timeout: 8000 });
    console.log('   after delete: cards', await win.locator('.ch-card').count(), '| empty state back:', await win.locator('#chList .ch-empty').count());
  });
  await step('account tab: built-in Firebase and Google, check, override', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="account"]').click();
    await win.waitForSelector('#accBox', { timeout: 10000 });
    const acc = await win.evaluate(() => state.account || {});
    console.log('   built-in account:', JSON.stringify({ configured: acc.configured, projectId: acc.projectId, authDomain: acc.authDomain, builtin: acc.builtin, googleEnabled: acc.googleEnabled, googleReady: acc.googleReady, googleBuiltin: acc.googleBuiltin }));
    if (acc.configured !== true) throw new Error('A fiók nincs beépített Firebase-sel konfigurálva.');
    if (acc.projectId !== 'treeai-app' || acc.authDomain !== 'treeai-app.firebaseapp.com') throw new Error('A beépített Firebase projekt nem treeai-app: ' + JSON.stringify({ projectId: acc.projectId, authDomain: acc.authDomain }));
    if (acc.builtin !== true) throw new Error('A beépített Firebase jelző nem igaz.');
    if (acc.googleEnabled !== true) throw new Error('A Google-bejelentkezés nem engedélyezett.');
    // 0.3.5 Firebase-zár: a Fiók fülön a Firebase-mezők nem szerkeszthetők (nincs beviteli mezőjük),
    // a beépített értékek rejtve vannak, és csak a Google OAuth kliens-titok adható meg újra.
    const fields = await win.evaluate(() => {
      const q = (id) => document.querySelector(id);
      const acc = (state.settings && state.settings.account) || {};
      const secretEl = q('#accGoogleSecret');
      return {
        lockChip: !!q('#accFbLocked'), lockText: (q('#accFbLocked') && q('#accFbLocked').textContent) || '',
        secret: secretEl ? secretEl.value : null, secretPlaceholder: secretEl ? secretEl.placeholder : '',
        oldFields: ['#accApiKey', '#accAuthDomain', '#accProjectId', '#accAppId', '#accGoogleClientId'].filter((s) => !!q(s)),
        accountKeys: Object.keys(acc),
        panelHtml: document.querySelector('#settingsPanel').innerHTML,
        statusKeys: Object.keys(state.account || {}),
        noSecretNote: !!document.querySelector('#accGoogleNoSecret'), googleBtnDisabled: !!(document.querySelector('#accGoogle') || {}).disabled
      };
    });
    console.log('   locked firebase:', JSON.stringify({ lockText: fields.lockText.trim(), oldFields: fields.oldFields, secret: fields.secret ? 'kitöltve' : '', placeholder: fields.secretPlaceholder, accountKeys: fields.accountKeys, noSecretNote: fields.noSecretNote, googleBtnDisabled: fields.googleBtnDisabled }));
    if (fields.oldFields.length) throw new Error('A Fiók fülön még mindig szerkeszthető Firebase-mezők vannak: ' + fields.oldFields.join(', '));
    if (!fields.lockChip || !/treeai-app/.test(fields.lockText) || !/nem módosítható/i.test(fields.lockText)) throw new Error('Hiányzik a beépített Firebase projektet jelző, nem módosítható címke: ' + fields.lockText);
    if (fields.secret !== '') throw new Error('A Google OAuth kliens-titok mezője ki van töltve a felületen.');
    if (!/Beépített érték/.test(fields.secretPlaceholder || '')) throw new Error('A kliens-titok mezőben nincs „Beépített érték” helyőrző: ' + fields.secretPlaceholder);
    if (fields.accountKeys.length) throw new Error('A renderer megkapja a beépített Firebase account adatokat: ' + fields.accountKeys.join(', '));
    if (/AIzaSy|664392221558-/.test(fields.panelHtml)) throw new Error('A beépített Firebase kulcs vagy Google kliens-azonosító benne van a Fiók fül HTML-jében.');
    if (fields.statusKeys.includes('apiKey') || fields.statusKeys.includes('googleClientSecret')) throw new Error('Az account.status() kiadja a Firebase kulcsot vagy a kliens-titkot.');
    // A kliens-titok a forrásban nincs benne: vagy bekerült a buildbe / be van állítva (.env, környezeti változó),
    // vagy hiányzik – utóbbkor az appnak érthetően jeleznie kell, hogy mi hiányzik, és a többi funkció megy.
    if (acc.googleReady) {
      if (fields.noSecretNote || fields.googleBtnDisabled) throw new Error('Kész Google-bejelentkezésnél nem lehet hiányzó-titok figyelmeztetés vagy letiltott gomb.');
    } else {
      if (!fields.noSecretNote) throw new Error('Hiányzó kliens-titoknál nincs figyelmeztetés a Google kliens-titokról (GOOGLE_CLIENT_SECRET).');
      if (!fields.googleBtnDisabled) throw new Error('Hiányzó kliens-titoknál a „Folytatás Google-fiókkal” gomb legyen letiltva.');
    }
    const boxText = (await win.locator('#accBox').innerText()).replace(/\s+/g, ' ');
    console.log('   account box (before):', boxText.slice(0, 220));
    if (!/treeai-app|beépített/i.test(boxText)) throw new Error('A fiók doboz nem említi a beépített projektet: ' + boxText.slice(0, 160));
    if (!/Beépített treeai-app projekt/.test(await win.locator('#settingsPanel').innerText())) throw new Error('Hiányzik a „Beépített treeai-app projekt” jelző.');
    if (!(await win.locator('#accGoogle').isVisible())) throw new Error('Hiányzik a „Folytatás Google-fiókkal” gomb.');
    await shot('44-account-builtin');
    // Kapcsolat ellenőrzése: valós hálózat, a Firebase projekt Authentication állapotától függő üzenettel.
    await win.locator('#accCheck').click();
    await win.waitForFunction(() => {
      const m = document.querySelector('#accCheckMsg');
      const t = (m && m.textContent) || '';
      return t.trim().length > 0 && !/Kapcsolat ellenőrzése a Firebase felé/.test(t);
    }, null, { timeout: 45000 }).catch(() => {});
    const checkMsg = (await win.locator('#accCheckMsg').innerText()).replace(/\s+/g, ' ');
    console.log('   account check:', checkMsg.slice(0, 300));
    if (!checkMsg || /Kapcsolat ellenőrzése a Firebase felé/.test(checkMsg)) throw new Error('A Kapcsolat ellenőrzése nem adott eredményt: ' + checkMsg);
    await shot('44-account-check');
    // Üres kliens-titok mezővel mentve sem változik semmi (a beépített konfiguráció marad).
    await win.locator('#accSaveCfg').click();
    await win.waitForFunction(() => /mentve|változatlan/i.test((document.querySelector('#accMsg') || {}).textContent || ''), null, { timeout: 8000 });
    await win.waitForTimeout(300);
    const afterEmpty = await win.evaluate(() => ({ acc: state.account || {}, keys: Object.keys((state.settings && state.settings.account) || {}) }));
    console.log('   save with empty fields:', JSON.stringify({ configured: afterEmpty.acc.configured, builtin: afterEmpty.acc.builtin, googleReady: afterEmpty.acc.googleReady, overrides: afterEmpty.keys }));
    if (afterEmpty.acc.configured !== true || afterEmpty.acc.builtin !== true) throw new Error('Az üres mezőkkel mentés eltörölte a beépített Firebase konfigurációt.');
    if (afterEmpty.acc.googleReady !== acc.googleReady) throw new Error('Az üres kliens-titok mezővel mentés megváltoztatta a Google-bejelentkezés állapotát.');
    if (afterEmpty.keys.length) throw new Error('Az üres mezőkkel mentés után felülírás jelent meg: ' + afterEmpty.keys.join(', '));
    // Firebase-zár: egyéni Firebase projekt még közvetlen IPC-hívással sem adható meg.
    const lockRes = await win.evaluate(() => window.treeai.invoke('settings:update', { patch: { account: { apiKey: 'teszt-kulcs', authDomain: 'teszt-projekt.firebaseapp.com', projectId: 'teszt-projekt', appId: '1:2:web:3', googleClientId: 'teszt-kliens.apps.googleusercontent.com' } } }));
    const lockStatus = await win.evaluate(() => window.treeai.invoke('account:status'));
    const lockState = await win.evaluate(() => window.treeai.invoke('app:getState'));
    console.log('   firebase lock after override attempt:', JSON.stringify({ ok: !!(lockRes && lockRes.ok), projectId: lockStatus && lockStatus.projectId, authDomain: lockStatus && lockStatus.authDomain, builtin: lockStatus && lockStatus.builtin, rendererAccountKeys: Object.keys((lockState.settings && lockState.settings.account) || {}) }));
    if (!lockRes || !lockRes.ok) throw new Error('A beállítás mentése hibát adott a zárt Firebase mezőkkel: ' + JSON.stringify(lockRes));
    if (lockStatus.projectId !== 'treeai-app' || lockStatus.authDomain !== 'treeai-app.firebaseapp.com' || lockStatus.builtin !== true) throw new Error('Egyéni Firebase projekt bekerült a beállításokba: ' + JSON.stringify({ projectId: lockStatus.projectId, authDomain: lockStatus.authDomain, builtin: lockStatus.builtin }));
    if (lockState.settings && lockState.settings.account && Object.keys(lockState.settings.account).length) throw new Error('A renderer felé mégis megjelent Firebase felülírás: ' + JSON.stringify(lockState.settings.account));
    await shot('44-account');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('mcp catalog: real readiness states and filter', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="mcp"]').click();
    await win.waitForSelector('[data-mcp-view="local"]', { timeout: 15000 });
    if (await win.locator('#mcpCatState').count() === 0) { await win.locator('[data-mcp-view="local"]').click(); }
    await win.waitForSelector('#mcpCatState', { timeout: 10000 });
    await win.waitForFunction(() => { const c = document.querySelector('#catCount'); return c && /\d/.test(c.textContent || ''); }, null, { timeout: 15000 });
    const opts = await win.locator('#mcpCatState option').evaluateAll((els) => els.map((o) => ({ v: o.value, t: o.textContent })));
    console.log('   readiness filter:', opts.map((o) => `${o.v || 'mind'}=${o.t}`).join(' | '));
    const note = (await win.locator('#catNote').innerText()).replace(/\s+/g, ' ');
    console.log('   catalog note:', note.slice(0, 260));
    if (!/kész/i.test(note) || !/nem ellenőrzött/i.test(note)) throw new Error('A katalógus megjegyzése nem tartalmazza a valós állapotokat.');
    if (opts.length < 6) throw new Error('Hiányos állapotszűrő: ' + opts.length + ' opció');
    await win.locator('#mcpCatState').selectOption('ready');
    await win.waitForFunction(() => {
      const cards = [...document.querySelectorAll('#catList .cat-card')];
      return cards.length > 0 && cards.every((c) => c.querySelector('.cat-badge.state.ok'));
    }, null, { timeout: 15000 });
    const readyIds = await win.locator('#catList .cat-card').evaluateAll((els) => els.map((e) => e.dataset.catId));
    console.log('   ready only:', readyIds.length, '->', readyIds.slice(0, 12).join(', '));
    if (readyIds.length < 5) throw new Error('Túl kevés „Kész” bejegyzés: ' + readyIds.length);
    await win.locator('#mcpCatalog').scrollIntoViewIfNeeded();
    await win.waitForTimeout(300);
    await shot('45-mcp-ready');
    await win.locator('#mcpCatState').selectOption('');
    await win.waitForTimeout(700);
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('settings data tab: OCR and speech sections save', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#textToolsSection', { timeout: 10000 });
    await win.locator('#textToolsSection').scrollIntoViewIfNeeded();
    const langs = await win.locator('#textToolsSection [data-ocr-lang]').count();
    console.log('   ocr languages offered:', langs, '| pick button:', await win.locator('#setOcrPick').count(), '| stt model:', await win.locator('#setSttModel').inputValue());
    if (langs < 8) throw new Error('Túl kevés OCR nyelv: ' + langs);
    await win.locator('#setOcrPages').fill('6');
    await win.locator('#setOcrSave').click();
    await win.waitForFunction(() => state.settings && state.settings.ocr && Number(state.settings.ocr.maxPages) === 6, null, { timeout: 8000 });
    await win.locator('#setTtsRate').fill('1.3');
    await win.locator('#setSpeechSave').click();
    await win.waitForFunction(() => state.settings && state.settings.speech && Math.abs(Number(state.settings.speech.ttsRate) - 1.3) < 0.01, null, { timeout: 8000 });
    const stt = await win.evaluate(() => window.treeai.invoke('ocr:status'));
    console.log('   ocr status:', JSON.stringify({ engine: stt.engine, languages: stt.languages, maxPages: stt.maxPages, langs: (stt.langs || []).length }));
    if (!stt || !stt.ok || !Array.isArray(stt.langs) || stt.langs.length < 8) throw new Error('Az ocr:status válasza hiányos.');
    await shot('46-ocr-speech');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('0.7.1 beépített beszédleírás: az útvonal látszik a Beállításokban, a saját kulcs felülírja, a törlés visszaállítja', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#textToolsSection', { timeout: 10000 });
    await win.waitForFunction(() => { const el = document.querySelector('#speechRoute'); return el && /^Beszédleírás: /.test(el.textContent || ''); }, null, { timeout: 8000 });
    await win.locator('#textToolsSection').scrollIntoViewIfNeeded();
    const st0 = await win.evaluate(() => window.treeai.invoke('speech:status'));
    const route0 = (await win.locator('#speechRoute').innerText()).replace(/\s+/g, ' ');
    console.log('   beszédleírás útvonal kezdetben:', route0, '| kész:', st0.ready, '| saját kulcs:', st0.hasOwnKey, '| utak:', JSON.stringify(st0.routes));
    if (!st0 || !st0.ok) throw new Error('A speech:status válasza hiányos.');
    if (st0.hasOwnKey) throw new Error('A teszt kezdetén nem várt saját beszédleírás-kulcs.');
    if (typeof st0.ready !== 'boolean' || !st0.routes || ['own', 'builtin', 'groq', 'provider'].some((k) => typeof st0.routes[k] !== 'boolean')) throw new Error('A speech:status nem adja vissza a négy útvonalat: ' + JSON.stringify(st0.routes));
    if (!/^Beszédleírás: /.test(route0)) throw new Error('A felületen nem látszik a beszédleírás útvonala: ' + route0);
    if (!/Beszédleírás: (Nincs kulcs|Beépített kulcs|Saját kulcs)/.test(route0)) throw new Error('Ismeretlen útvonal-felirat: ' + route0);
    if (await win.locator('#setSpeechKeyClear').isEnabled()) throw new Error('Saját kulcs nélkül a törlés gomb legyen letiltva.');
    if (!(await win.locator('#setSpeechKeyClear').isDisabled())) throw new Error('Saját kulcs nélkül a törlés gomb nem letiltott.');
    await win.locator('#setSpeechKey').fill('sk-uitest-beszedleiras-kulcs-0001');
    await win.locator('#setSpeechBase').fill('https://api.groq.com/openai/v1');
    await win.locator('#setSttModel').fill('whisper-large-v3-turbo');
    await win.locator('#setSpeechKeySave').click();
    await win.waitForFunction(() => { const el = document.querySelector('#speechRoute'); return el && el.textContent === 'Beszédleírás: Saját kulcs'; }, null, { timeout: 8000 });
    const st1 = await win.evaluate(() => window.treeai.invoke('speech:status'));
    const route1 = (await win.locator('#speechRoute').innerText()).replace(/\s+/g, ' ');
    console.log('   saját kulcs után:', route1, '| kész:', st1.ready, '| útvonal:', st1.route, '| modell:', st1.model, '| tartalékok:', JSON.stringify(st1.fallbacks));
    if (st1.route !== 'own' || st1.ready !== true || st1.hasOwnKey !== true) throw new Error('A saját kulcs mentése után nem a saját útvonal az aktív: ' + JSON.stringify({ route: st1.route, ready: st1.ready, hasOwnKey: st1.hasOwnKey }));
    if (st1.model !== 'whisper-large-v3-turbo') throw new Error('A saját kulcshoz mentett modell nem érvényesült: ' + st1.model);
    if (st1.fallbacks.includes('own')) throw new Error('A saját kulcs nem szerepelhet a tartalékok között.');
    // A beépített kulcsok csak a titkokkal épült buildben vannak meg (itt általában nincsenek):
    // a tartalékok pontosan a meglevő beépített utak, Cloudflare elöl, Groq utána.
    const wantFb = st1.routes.builtin ? (st1.routes.groq ? ['builtin', 'groq'] : ['builtin']) : (st1.routes.groq ? ['groq'] : []);
    if (JSON.stringify(st1.fallbacks) !== JSON.stringify(wantFb)) throw new Error('A tartalékok sorrendje hibás (a meglevő beépített utak kellenek, Cloudflare elöl, Groq utána): ' + JSON.stringify(st1.fallbacks) + ' – várt: ' + JSON.stringify(wantFb));
    if (!/saját kulcsod dolgozik/.test(await win.locator('#speechKeyStatus').innerText())) throw new Error('A saját kulcs állapotsora nem az elvárt magyarázatot mutatja: ' + (await win.locator('#speechKeyStatus').innerText()));
    if ((await win.locator('#setSpeechKey').inputValue()) !== '') throw new Error('A saját kulcs a mentés után is látható maradt a mezőben.');
    if (!(await win.locator('#setSpeechKeyClear').isEnabled())) throw new Error('Saját kulcs után a törlés gomb nem engedélyezett.');
    const own = await win.evaluate(() => window.treeai.invoke('speech:status'));
    if (JSON.stringify(own).includes('sk-uitest-beszedleiras-kulcs-0001')) throw new Error('A speech:status visszaadta a kulcs értékét.');
    await win.waitForTimeout(200);
    await shot('46b-speech-key');
    await win.locator('#setSpeechKeyClear').click();
    await win.waitForFunction(() => { const el = document.querySelector('#speechRoute'); return el && el.textContent !== 'Beszédleírás: Saját kulcs' && /^Beszédleírás: /.test(el.textContent || ''); }, null, { timeout: 8000 });
    const st2 = await win.evaluate(() => window.treeai.invoke('speech:status'));
    const route2 = (await win.locator('#speechRoute').innerText()).replace(/\s+/g, ' ');
    console.log('   törlés után:', route2, '| kész:', st2.ready, '| saját kulcs:', st2.hasOwnKey, '| útvonal:', st2.route);
    if (st2.hasOwnKey !== false || st2.route === 'own') throw new Error('A saját kulcs törlése után még mindig a saját útvonal aktív.');
    if (route2 !== (st2.ready ? `Beszédleírás: ${st2.routeLabel}` : 'Beszédleírás: Nincs kulcs')) throw new Error('A törlés utáni felirat nem egyezik az állapottal: ' + route2);
    if (await win.locator('#setSpeechKeyClear').isEnabled()) throw new Error('Törlés után a törlés gomb nem letiltott.');
    // a teszt ne hagyjon maga után beállítást: a végpont és a modell vissza az alapértelmezésre
    await win.evaluate(() => window.treeai.invoke('settings:update', { patch: { speech: { sttBaseUrl: '', sttModel: 'whisper-1' } } }));
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('settings about tab: update section', async () => {
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="about"]').click();
    await win.waitForSelector('#updBox', { timeout: 10000 });
    await win.locator('#updBox').scrollIntoViewIfNeeded();
    await win.waitForTimeout(500);
    const before = (await win.locator('#updStateText').innerText()).replace(/\s+/g, ' ');
    console.log('   update box:', before, '| check button:', await win.locator('#updCheck').count(), '| feed input:', await win.locator('#updFeed').count());
    if (!(await win.locator('#updCheck').count())) throw new Error('Nincs „Frissítés keresése” gomb.');
    await win.locator('#updCheck').click();
    await win.waitForTimeout(1200);
    const after = (await win.locator('#updStateText').innerText()).replace(/\s+/g, ' ');
    const ust = await win.evaluate(() => window.treeai.invoke('update:status'));
    console.log('   update state after check:', after, '| ipc state:', ust && ust.state, '| packaged:', ust && ust.packaged);
    if (!ust || !ust.state) throw new Error('Az update:status nem adott állapotot.');
    await shot('47-update');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('stats panel: cards, 14-day chart, agents', async () => {
    await ensurePanel('stats');
    await win.waitForSelector('#stBody .st-card', { timeout: 15000 });
    await win.waitForFunction(() => document.querySelectorAll('#stBody .st-bar-col').length >= 14, null, { timeout: 15000 });
    const cards = await win.locator('#stBody .st-card').count();
    const bars = await win.locator('#stBody .st-bar-col').count();
    const head = (await win.locator('#stBody').innerText()).replace(/\s+/g, ' ').slice(0, 260);
    console.log('   stats cards:', cards, '| bars:', bars, '| text:', head);
    if (cards < 8) throw new Error('Túl kevés statisztika kártya: ' + cards);
    await win.waitForTimeout(400);
    await shot('48-stats');
  });
  await step('dictation and read-aloud controls', async () => {
    const mic = await win.locator('#micBtn').count();
    const speak = await win.locator('[data-speak-msg]').count();
    console.log('   mic button:', mic, '| read-aloud buttons:', speak);
    if (!mic) throw new Error('Nincs #micBtn a beviteli sávban.');
    if (!speak) throw new Error('Nincs [data-speak-msg] gomb az asszisztens üzeneteknél.');
    await win.locator('[data-speak-msg]').last().scrollIntoViewIfNeeded();
    await win.locator('[data-speak-msg]').last().click();
    await win.waitForTimeout(700);
    const speaking = await win.locator('[data-speak-msg].speaking').count();
    await win.locator('[data-speak-msg]').last().click().catch(() => {});
    await win.waitForTimeout(400);
    console.log('   speaking class while active:', speaking, '| after stop:', await win.locator('[data-speak-msg].speaking').count());
    const petchat = app.windows().find((w) => w.url().includes('petchat'));
    if (petchat) console.log('   quick chat mic button:', await petchat.locator('#qcMic').count());
  });
  await step('channels: Messenger local test without a Meta app', async () => {
    await ensurePanel('channels');
    await win.waitForSelector('#chList', { timeout: 10000 });
    const added = await win.evaluate(() => window.treeai.invoke('channels:add', { type: 'messenger', name: 'Teszt Messenger', config: {} }));
    if (!added || !added.ok) throw new Error('Nem sikerült a Messenger csatorna: ' + JSON.stringify(added));
    const id = added.channel.id;
    await win.waitForSelector('.ch-card', { timeout: 10000 });
    await win.waitForTimeout(600);
    const card = (await win.locator('.ch-card').first().innerText()).replace(/\s+/g, ' ').slice(0, 200);
    console.log('   messenger card:', card);
    const simBtn = win.locator('.ch-card [data-ch-sim]').first();
    if (!(await simBtn.count())) throw new Error('Nincs „Helyi teszt” gomb a csatornakártyán.');
    await simBtn.scrollIntoViewIfNeeded();
    await simBtn.click();
    await win.waitForSelector('.ch-card .ch-sim', { timeout: 10000 });
    await win.waitForFunction(() => {
      const o = document.querySelector('.ch-card .ch-sim .ch-sim-head');
      return o && (o.classList.contains('ok') || o.classList.contains('err'));
    }, null, { timeout: 60000 }).catch(async (e) => { console.log('   sim output so far:', (await win.locator('.ch-card .ch-sim').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)); throw e; });
    const sim = (await win.locator('.ch-card .ch-sim').first().innerText()).replace(/\s+/g, ' ').slice(0, 320);
    console.log('   messenger local test:', sim);
    if (!/sikeres|Helyi teszt/i.test(sim)) throw new Error('A helyi teszt nem adott értékelhető eredményt: ' + sim);
    await win.waitForTimeout(300);
    await shot('49-channels-sim');
    await win.evaluate((cid) => window.treeai.invoke('channels:delete', cid), id);
    await win.waitForFunction(() => document.querySelectorAll('.ch-card').length === 0, null, { timeout: 8000 });
    console.log('   after cleanup: cards', await win.locator('.ch-card').count());
  });
  // ---- 7. kör: több üzenet egymás után, lépéskártyák nézetei, fájlok a chatben, Quick Chat ----
  await step('chat: several messages in a row (send_message)', async () => {
    await setKind('byte');
    await backToChat();
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(300);
    const before = await win.locator('.msg.assistant:not(.activity-msg)').count();
    await send('Írj több üzenetben!');
    const after = await win.locator('.msg.assistant:not(.activity-msg)').count();
    const added = after - before;
    console.log('   assistant bubbles added:', added);
    if (added < 3) throw new Error('Nem érkezett legalább 3 üzenet egymás után (kapott: ' + added + ').');
    const last3 = await win.locator('.msg.assistant:not(.activity-msg) .msg-bubble').evaluateAll((els) => els.slice(-3).map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 70)));
    console.log('   last bubbles:', last3.join(' || '));
    await shot('54a-multi-message');
  });
  await step('chat: step card opens the File knowledge view', async () => {
    await send('Írj egy fájlt a fájltudásba: terv7.md');
    await win.waitForSelector('.activity[data-tool="fk_write"]', { timeout: 15000 });
    const card = win.locator('.activity[data-tool="fk_write"]').last();
    const info = await card.evaluate((el) => ({
      view: el.dataset.view, label: (el.querySelector('.activity-label') || {}).textContent || '',
      detail: (el.querySelector('.activity-detail') || {}).textContent || '', hasOpen: !!el.querySelector('[data-activity-open]'),
      status: el.className.replace(/\s+/g, ' ')
    }));
    console.log('   fk_write card:', JSON.stringify(info));
    if (info.view !== 'fk') throw new Error('A kártya nézete nem fk: ' + info.view);
    if (!info.hasOpen) throw new Error('Nincs Megnyitás gomb a kártyán.');
    await backToChat();
    await card.locator('[data-activity-open]').click();
    await win.waitForFunction(() => state.panel && state.panel.open && state.panel.tab === 'fk', null, { timeout: 8000 });
    await win.waitForTimeout(600);
    const sel = await win.evaluate(() => (typeof fkUI === 'function' ? (fkUI().selected || '') : ''));
    console.log('   panel tab:', await win.evaluate(() => state.panel.tab), '| selected fk file:', sel);
    await shot('54b-card-opens-fk');
    await backToChat();
  });
  await step('chat: editor step card and the edited document in the chat', async () => {
    const r = await win.evaluate(() => window.treeai.invoke('editor:create', { name: 'uitest7.txt', content: 'régi szöveg a sorban\nmásodik sor' }));
    console.log('   editor doc created:', !!(r && r.ok), (r && r.doc && r.doc.id) || '');
    await send('A szerkesztőben cseréld a „régi” szót „új” szóra');
    await win.waitForSelector('.activity[data-tool="editor_edit"]', { timeout: 15000 });
    const card = win.locator('.activity[data-tool="editor_edit"]').last();
    const info = await card.evaluate((el) => ({
      view: el.dataset.view, hasOpen: !!el.querySelector('[data-activity-open]'), status: el.className.replace(/\s+/g, ' ')
    }));
    console.log('   editor_edit card:', JSON.stringify(info));
    if (info.view !== 'editor') throw new Error('A kártya nézete nem editor: ' + info.view);
    const fcard = win.locator('.chat-file').last();
    const fname = (await fcard.locator('.chat-file-name').innerText().catch(() => '')).trim();
    const fsub = (await fcard.locator('.chat-file-sub').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    console.log('   chat file card:', fname, '|', fsub);
    if (fname !== 'uitest7.txt') throw new Error('A chatben nem a szerkesztett dokumentum kártyája jelenik meg: ' + fname);
    await backToChat();
    await card.locator('[data-activity-open]').click();
    await win.waitForFunction(() => state.panel && state.panel.open && state.panel.tab === 'editor', null, { timeout: 8000 });
    const edOk = await win.waitForFunction(() => { const t = document.querySelector('#edText'); return !!(t && (t.value || '').startsWith('új szöveg a sorban')); }, null, { timeout: 10000 }).then(() => true).catch(() => false);
    const edVal = await win.evaluate(() => { const t = document.querySelector('#edText'); return t ? t.value : ''; });
    console.log('   editor panel shows the edit:', edOk, '|', JSON.stringify(edVal.slice(0, 60)));
    if (!edOk) throw new Error('A megnyitott szerkesztőben nem a módosított szöveg látszik: ' + JSON.stringify(edVal.slice(0, 80)));
    await shot('54c-editor-card-open');
    await backToChat();
  });
  await step('chat: file card in the chat opens the file', async () => {
    await send('Készíts egy fájlt!');
    await win.waitForSelector('.chat-file', { timeout: 15000 });
    const card = win.locator('.chat-file').last();
    const info = await card.evaluate((el) => ({
      name: (el.querySelector('.chat-file-name') || {}).textContent || '', sub: (el.querySelector('.chat-file-sub') || {}).textContent || '',
      open: !!el.querySelector('[data-file-open]'), save: !!el.querySelector('[data-file-save]'), reveal: !!el.querySelector('[data-file-reveal]')
    }));
    console.log('   chat file card:', JSON.stringify(info));
    if (!info.open || !info.save || !info.reveal) throw new Error('A fájlkártyán hiányzik egy gomb (Megnyitás / Mentés / Mappa).');
    await backToChat();
    await card.locator('[data-file-open]').click();
    await win.waitForFunction(() => state.panel && state.panel.open && state.panel.tab === 'files', null, { timeout: 8000 });
    await win.waitForTimeout(700);
    const pv = await win.locator('.files-preview-title').innerText().catch(() => '');
    console.log('   files panel preview:', pv);
    if (!pv.includes('udvozlo.md')) throw new Error('A Fájlok panel nem a chatbeli fájlt nyitotta meg: ' + pv);
    await shot('54d-chat-file-open');
    await backToChat();
  });
  await step('chat: run_shell card shows the command and its output', async () => {
    // Egy korábbi lépésből már lehet kész parancskártya, ezért az újak számát figyeljük.
    const doneBefore = await win.locator('.activity[data-tool="run_shell"].done').count();
    await win.locator('#composerInput').fill('Futtass egy parancsot!');
    await win.locator('#sendBtn').click();
    let approved = false;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await win.locator('#apprAllow').isVisible().catch(() => false)) { await win.locator('#apprAllow').click(); approved = true; break; }
      const doneNow = await win.locator('.activity[data-tool="run_shell"].done').count();
      if (doneNow > doneBefore) break; // nem kért engedélyt, már le is futott
      await win.waitForTimeout(150);
    }
    console.log('   approval needed:', approved);
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(900);
    const doneAfter = await win.locator('.activity[data-tool="run_shell"].done').count();
    console.log('   run_shell cards done:', doneBefore, '->', doneAfter);
    if (doneAfter <= doneBefore) throw new Error('Nem jelent meg új, kész parancskártya.');
    const card = win.locator('.activity[data-tool="run_shell"].done').last();
    await card.waitFor({ timeout: 10000 });
    const info = await card.evaluate((el) => ({
      open: el.classList.contains('open'), cmd: (el.querySelector('.activity-cmd code') || {}).textContent || '',
      out: (el.querySelector('pre') || {}).textContent || '', view: el.dataset.view || ''
    }));
    console.log('   shell card:', JSON.stringify({ open: info.open, cmd: info.cmd, out: info.out.replace(/\s+/g, ' ').trim().slice(0, 120), view: info.view }));
    if (!info.open) throw new Error('A parancskártya nem nyitva mutatja a parancsot és a kimenetet.');
    if (info.cmd.trim() !== 'echo Hello from TreeAI') throw new Error('A kártyán nem a futtatott parancs látszik: ' + info.cmd);
    if (!info.out.includes('Hello from TreeAI')) throw new Error('A kártyán nincs ott a parancs kimenete.');
    if (info.view) throw new Error('A parancskártyának nem kellene panelnézetet nyitnia: ' + info.view);
    await shot('54e-shell-card');
  });
  await step('quick chat: several messages in a row', async () => {
    // A Quick Chat a korábbi nagyítás óta rejtve lehet: ilyenkor a rejtett ablakban a requestAnimationFrame
    // alapú várakozás nem fut, ezért megjelenítjük az ablakot (ahogy a felhasználó is a gyorsbillentyűvel tenné),
    // és időzítéses várakozást használunk.
    await win.evaluate(() => window.treeai.invoke('quick:show'));
    await win.waitForTimeout(700);
    const petw = app.windows().find((w) => !w.isClosed() && w.url().includes('petchat'));
    if (!petw) throw new Error('A Quick Chat ablaka nincs nyitva.');
    await petw.bringToFront().catch(() => {});
    const countBubbles = () => petw.evaluate(() => [...document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble')]
      .filter((x) => !x.closest('.qc-stream') && !x.closest('.qc-thinking')).length);
    // Nyugodt állapot: nincs futás, nincs gondolkodás- vagy stream-buborék.
    await petw.waitForFunction(() => !document.querySelector('#qcSend.stop') && !document.querySelector('#qcMsgs .qc-stream') && !document.querySelector('#qcMsgs .qc-thinking'), null, { timeout: 20000, polling: 200 });
    const before = await countBubbles();
    await petw.locator('#qcInput').fill('Írj több üzenetben!');
    await petw.waitForTimeout(200);
    await petw.locator('#qcInput').press('Enter');
    await petw.waitForFunction((b) => {
      const n = [...document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble')].filter((x) => !x.closest('.qc-stream') && !x.closest('.qc-thinking')).length;
      return n >= b + 3 && !document.querySelector('#qcSend.stop');
    }, before, { timeout: 30000, polling: 200 }).catch(async (e) => {
      const diag = await petw.evaluate(() => ({
        sendClass: document.querySelector('#qcSend') ? document.querySelector('#qcSend').className : '(nincs)',
        status: (document.querySelector('#qcStatus') || {}).textContent || '',
        bubbles: document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble').length,
        excl: [...document.querySelectorAll('#qcMsgs .qc-msg.qc-bot .qc-abubble')].filter((x) => !x.closest('.qc-stream') && !x.closest('.qc-thinking')).length,
        stream: document.querySelectorAll('#qcMsgs .qc-stream').length,
        thinking: document.querySelectorAll('#qcMsgs .qc-thinking').length,
        conv: (document.querySelector('#qcConv') || {}).value || '',
        lastText: (document.querySelector('#qcMsgs') ? document.querySelector('#qcMsgs').innerText : '').replace(/\s+/g, ' ').slice(-220),
        input: (document.querySelector('#qcInput') || {}).value || '',
        agent: (document.querySelector('#qcAgent') || {}).value || ''
      }));
      console.log('   quick chat diagnostics: before=' + before, JSON.stringify(diag));
      throw e;
    });
    await petw.waitForTimeout(500);
    const after = await countBubbles();
    console.log('   quick chat bot bubbles added:', after - before);
    if (after - before < 3) throw new Error('A Quick Chatben nem érkezett legalább 3 üzenet egymás után.');
    await petw.screenshot({ path: 'artifacts/54f-quick-multi.png' });
  });
  await step('quick chat: file card in the chat, open in the main window', async () => {
    await win.evaluate(() => window.treeai.invoke('quick:show'));
    await win.waitForTimeout(700);
    const petw = app.windows().find((w) => !w.isClosed() && w.url().includes('petchat'));
    if (!petw) throw new Error('A Quick Chat ablaka nincs nyitva.');
    await petw.bringToFront().catch(() => {});
    await petw.waitForFunction(() => !document.querySelector('#qcSend.stop'), null, { timeout: 20000, polling: 200 });
    const before = await petw.locator('.qc-file').count();
    await petw.locator('#qcInput').fill('Készíts egy fájlt!');
    await petw.waitForTimeout(200);
    await petw.locator('#qcInput').press('Enter');
    await petw.waitForFunction((b) => document.querySelectorAll('.qc-file').length > b && !document.querySelector('#qcSend.stop'), before, { timeout: 30000, polling: 200 });
    await petw.waitForTimeout(600);
    const card = petw.locator('.qc-file').last();
    const info = await card.evaluate((el) => ({
      name: (el.querySelector('.qc-file-name') || {}).textContent || '', sub: (el.querySelector('.qc-file-sub') || {}).textContent || '',
      open: !!el.querySelector('[data-qc-file-open]'), save: !!el.querySelector('[data-qc-file-save]')
    }));
    console.log('   quick chat file card:', JSON.stringify(info));
    if (!info.open || !info.save) throw new Error('A Quick Chat fájlkártyáján hiányzik a Megnyitás vagy a Mentés gomb.');
    if (!/\.(md|txt)$/.test(info.name)) throw new Error('A Quick Chat fájlkártyáján nincs értelmes fájlnév: ' + info.name);
    await petw.screenshot({ path: 'artifacts/54g-quick-file-card.png' });
    await card.locator('[data-qc-file-open]').click();
    await win.waitForFunction(() => state.panel && state.panel.open && state.panel.tab === 'files', null, { timeout: 10000 });
    await win.waitForTimeout(900);
    const pv = await win.locator('.files-preview-title').innerText().catch(() => '');
    console.log('   main window opened from quick chat card:', pv, '| quick chat status:', (await petw.locator('#qcStatus').innerText().catch(() => '')).replace(/\s+/g, ' ').trim());
    if (!pv || !pv.includes(info.name)) throw new Error('A főablak nem a Quick Chat fájlkártyáján lévő fájlt nyitotta meg: ' + pv);
    await shot('54h-quick-file-open-main');
    await backToChat();
  });
  await step('settings place tab: location access switch and manual place', async () => {
    await dismissModals();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const tab = win.locator('[data-settings-tab="place"]');
    await tab.scrollIntoViewIfNeeded().catch(() => {});
    await tab.click();
    await win.waitForSelector('#placeEnabled', { timeout: 10000 });
    await win.waitForTimeout(500);
    const info = await win.evaluate(() => ({
      enabled: document.querySelector('#placeEnabled').checked,
      mode: document.querySelector('#placeMode').value,
      hasManual: !!document.querySelector('#placeManual'),
      hasDetect: !!document.querySelector('#placeDetect'),
      text: (document.querySelector('#settingsPanel').innerText || '').replace(/\s+/g, ' ').slice(0, 180)
    }));
    console.log('   place tab:', JSON.stringify(info));
    if (info.enabled !== false) throw new Error('A helyadat-hozzáférés a teszt elején nem lehet bekapcsolva.');
    if (info.mode !== 'ask') throw new Error('Az alapértelmezett mód nem „kérdezzen engedélyt”: ' + info.mode);
    if (!info.hasManual || !info.hasDetect) throw new Error('Hiányzik a kézi hely mező vagy a „Helyzet meghatározása” gomb.');
    await shot('55a-place-settings');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('chat: chart card from numbers (make_chart)', async () => {
    await setKind('bit');
    await backToChat();
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(400);
    await send('Készíts diagramot: 10, 20, 35, 28');
    await win.waitForSelector('.msg-cards .chart-card svg', { timeout: 15000 });
    const ch = await win.evaluate(() => {
      const el = [...document.querySelectorAll('.msg-cards .chart-card')].pop();
      return {
        title: (el.querySelector('.chart-title') || {}).textContent || '',
        svg: !!el.querySelector('svg'), shapes: el.querySelectorAll('svg .ch-bar, svg .ch-slice, svg .ch-line, svg path, svg rect, svg circle').length,
        legend: (el.querySelector('.ch-legend') || {}).innerText || '',
        bubbleHasMark: (el.closest('.msg').querySelector('.msg-bubble') || {}).innerText ? /\u2063|\bCARD\b/.test(el.closest('.msg').querySelector('.msg-bubble').innerText) : false
      };
    });
    console.log('   chart card:', JSON.stringify(ch));
    if (!ch.svg || ch.shapes < 1) throw new Error('A diagramkártyán nincs kirajzolt SVG.');
    await win.locator('.msg-cards .chart-card').last().scrollIntoViewIfNeeded();
    await win.waitForTimeout(300);
    await shot('55b-chart-card');
  });
  await step('chat: weather by current location, approval card, Siri-style weather card', async () => {
    await win.locator('#composerInput').fill('Milyen az időjárás most a pontos helyzetem alapján?');
    await win.locator('#sendBtn').click();
    await win.waitForSelector('#approvalRoot .approval-card', { timeout: 25000 });
    const a = (await win.locator('#approvalRoot .approval-card').innerText()).replace(/\n+/g, ' | ');
    console.log('   approval:', a.slice(0, 260));
    if (!/helyadat|helyzet/i.test(a)) throw new Error('Nem helyadat-engedélykártya jelent meg: ' + a.slice(0, 140));
    const remember = await win.locator('#apprRememberLocation').isChecked().catch(() => null);
    console.log('   remember checkbox checked by default:', remember);
    if (remember !== true) throw new Error('A „tartósan engedélyezem” négyzet alapból nincs bejelölve.');
    await shot('55c-location-approval');
    await win.locator('#apprAllow').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 40000 });
    await win.waitForSelector('.msg-cards .wcard', { timeout: 20000 });
    await win.waitForTimeout(700);
    const w = await win.evaluate(() => {
      const el = [...document.querySelectorAll('.msg-cards .wcard')].pop();
      return {
        place: (el.querySelector('.wcard-place') || {}).innerText || '', temp: (el.querySelector('.wcard-temp') || {}).innerText || '',
        desc: (el.querySelector('.wcard-desc') || {}).innerText || '', hours: el.querySelectorAll('.whour').length, days: el.querySelectorAll('.wday').length,
        demo: el.classList.contains('demo'), badges: [...el.querySelectorAll('.wbadge')].map((b) => b.textContent).join(','),
        text: el.innerText.replace(/\s+/g, ' ').slice(0, 170)
      };
    });
    console.log('   weather card:', JSON.stringify(w));
    if (!w.place || !w.temp) throw new Error('Az időjárás-kártya hiányos.');
    if (w.hours < 1 || w.days < 1) throw new Error('Az időjárás-kártyán nincs óránkénti vagy napi előrejelzés.');
    const st = await win.evaluate(() => window.treeai.invoke('place:state'));
    console.log('   place state after approval:', JSON.stringify({ enabled: st.enabled, label: st.place && st.place.label, source: st.place && st.place.source }));
    if (!st.enabled) throw new Error('Az engedélyezés után a helyadat-hozzáférés nem kapcsolt be tartósan.');
    await win.locator('.msg-cards .wcard').last().scrollIntoViewIfNeeded();
    await win.waitForTimeout(300);
    await shot('55d-weather-card');
  });
  await step('chat: route card with Google Maps link from the current location', async () => {
    await win.locator('#composerInput').fill('Hogyan jutok el Bécsbe?');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 45000 });
    await win.waitForSelector('.msg-cards .rcard', { timeout: 20000 });
    await win.waitForTimeout(600);
    const r = await win.evaluate(() => {
      const el = [...document.querySelectorAll('.msg-cards .rcard')].pop();
      const link = el.querySelector('.rcard-link');
      return {
        text: el.innerText.replace(/\s+/g, ' ').slice(0, 220), href: link ? link.getAttribute('href') : '',
        target: link ? link.getAttribute('target') : '', from: (el.querySelector('.rcard-pt') || {}).innerText || '',
        hasApproval: !!document.querySelector('#approvalRoot .approval-card')
      };
    });
    console.log('   route card:', JSON.stringify(r).slice(0, 420));
    if (r.hasApproval) throw new Error('Az útvonaltervezéshez újra engedélyt kért, pedig a helyadat már engedélyezve van.');
    if (!r.href || !r.href.startsWith('https://www.google.com/maps/dir/')) throw new Error('Nincs Google Maps útvonallink a kártyán: ' + r.href);
    if (r.target !== '_blank') throw new Error('A Google Maps link nem új lapon nyílik.');
    if (!/Bécs/.test(r.text)) throw new Error('A kártyán nincs ott a cél: ' + r.text);
    await win.locator('.msg-cards .rcard').last().scrollIntoViewIfNeeded();
    await win.waitForTimeout(300);
    await shot('55e-route-card');
  });
  await step('chat: exchange rates with chart and Markdown table', async () => {
    await win.locator('#composerInput').fill('Mennyi az árfolyam?');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 45000 });
    await win.waitForSelector('.msg-cards .chart-card svg', { timeout: 20000 });
    await win.waitForTimeout(700);
    const fx = await win.evaluate(() => {
      const msgs = [...document.querySelectorAll('.msg.assistant')];
      const last = msgs[msgs.length - 1];
      const tbl = last.querySelector('.msg-bubble table');
      const card = last.querySelector('.msg-cards .chart-card');
      return {
        rows: tbl ? tbl.querySelectorAll('tbody tr').length : 0, head: tbl ? tbl.querySelector('thead').innerText.replace(/\s+/g, ' ') : '',
        chart: card ? { title: (card.querySelector('.chart-title') || {}).textContent || '', legend: (card.querySelector('.ch-legend') || {}).innerText || '', shapes: card.querySelectorAll('svg path, svg rect, svg circle').length } : null,
        text: (last.querySelector('.msg-bubble').innerText || '').replace(/\s+/g, ' ').slice(0, 160)
      };
    });
    console.log('   fx:', JSON.stringify(fx).slice(0, 460));
    if (fx.rows < 2) throw new Error('Nincs árfolyam-táblázat a válaszban (sorok: ' + fx.rows + ').');
    if (!fx.chart || fx.chart.shapes < 1) throw new Error('Nincs árfolyam-diagram a válaszban.');
    await win.locator('.msg.assistant').last().locator('.msg-cards .chart-card').scrollIntoViewIfNeeded();
    await win.waitForTimeout(300);
    await shot('55f-fx-chart');
  });
  await step('settings place tab: granted state is visible after approval', async () => {
    await dismissModals();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const tab = win.locator('[data-settings-tab="place"]');
    await tab.scrollIntoViewIfNeeded().catch(() => {});
    await tab.click();
    await win.waitForSelector('#placeEnabled', { timeout: 10000 });
    await win.waitForTimeout(500);
    const st = await win.evaluate(() => ({
      enabled: document.querySelector('#placeEnabled').checked,
      state: (document.querySelector('.place-state') || {}).innerText ? document.querySelector('.place-state').innerText.replace(/\s+/g, ' ').slice(0, 200) : ''
    }));
    console.log('   place tab after approval:', JSON.stringify(st));
    if (st.enabled !== true) throw new Error('A Beállítások › Hely fülön nem látszik az engedélyezett állapot.');
    await shot('55g-place-granted');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('treeai bot: live animation, gaze, blush, cry, three clicks and poses', async () => {
    if (!petWin) throw new Error('A kisállat ablaka nincs meg.');
    const st0 = await petWin.evaluate(() => window.__pet.state());
    await petWin.waitForTimeout(600);
    const st1 = await petWin.evaluate(() => window.__pet.state());
    console.log('   pet state:', JSON.stringify({ pose: st0.pose, frames0: st0.frames, frames1: st1.frames, gaze: st1.gaze }));
    if (st1.frames - st0.frames < 10) throw new Error('A kisállat animációs ciklusa nem fut (frames: ' + st0.frames + ' → ' + st1.frames + ').');
    if (st1.pose !== 'stand') throw new Error('A tálcán álló kisállat póza nem „stand”: ' + st1.pose);
    // szemkövetés: az egér a jobb felső sarokba -> a pupillák felfelé és jobbra néznek
    if (!moveRealCursor(1430, 15)) await win.mouse.move(1430, 15);
    await petWin.waitForTimeout(700);
    const g1 = (await petWin.evaluate(() => window.__pet.state())).gaze;
    if (!moveRealCursor(20, 900)) await win.mouse.move(20, 900);
    await petWin.waitForTimeout(700);
    const g2 = (await petWin.evaluate(() => window.__pet.state())).gaze;
    console.log('   gaze top-right:', JSON.stringify(g1), '| bottom-left:', JSON.stringify(g2));
    if (!(g1.x > 0.1 && g1.y < -0.4)) throw new Error('A szem nem követi az egeret (jobb felső): ' + JSON.stringify(g1));
    if (!(g2.x < -0.1 && g2.y > 0.1)) throw new Error('A szem nem követi az egeret (bal alsó): ' + JSON.stringify(g2));
    // az egér a madáron marad -> elpirul
    // (a főfolyamat a valódi kurzor pozíciójából tudja, hogy az egér a madáron van-e)
    const pb = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => /TreeAI Bot/.test(x.getTitle())); return w ? w.getBounds() : null; });
    if (!pb) throw new Error('A kisállat ablaka nem található a hover teszthez.');
    console.log('   pet bounds for hover:', JSON.stringify(pb));
    if (!moveRealCursor(Math.round(pb.x + pb.width / 2), Math.round(pb.y + pb.height / 2))) await petWin.mouse.move(60, 60);
    await petWin.waitForTimeout(1500);
    const st2 = await petWin.evaluate(() => window.__pet.state());
    console.log('   hover state:', JSON.stringify({ pose: st2.pose, blush: st2.blush }));
    if (!st2.blush) throw new Error('Az egér rátartására nem pirult el a madár.');
    await petWin.screenshot({ path: 'artifacts/56-pet-blush.png' });
    // egy kattintás: „Csipp!” buborék és boldog póz
    await petWin.mouse.click(60, 60);
    await petWin.waitForTimeout(260);
    const st3 = await petWin.evaluate(() => window.__pet.state());
    console.log('   click state:', JSON.stringify({ pose: st3.pose, bubble: st3.bubble, petted: st3.petted }));
    if (!st3.petted || !/Csipp/.test(st3.bubble)) throw new Error('Egy kattintásra nincs „Csipp!” reakció: ' + JSON.stringify({ petted: st3.petted, bubble: st3.bubble }));
    await petWin.screenshot({ path: 'artifacts/56b-pet-happy.png' });
    if (!moveRealCursor(700, 400)) await win.mouse.move(700, 400);
    await petWin.waitForTimeout(900);
    // gyors ide-oda rángatás: elsírja magát (szintetikus mutatóesemények, gyors irányváltásokkal)
    await petWin.evaluate(() => {
      const fire = (type, x) => {
        const e = new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 7, isPrimary: true, clientX: 60, clientY: 60, screenX: x, screenY: 860 });
        window.dispatchEvent(e);
      };
      fire('pointerdown', 1300);
      const xs = [1420, 1290, 1420, 1290, 1420, 1290, 1420, 1290];
      xs.forEach((x) => fire('pointermove', x));
      fire('pointerup', 1290);
    });
    await petWin.waitForTimeout(350);
    const st4 = await petWin.evaluate(() => window.__pet.state());
    console.log('   shake state:', JSON.stringify({ pose: st4.pose, crying: st4.crying }));
    if (!st4.crying || st4.pose !== 'cry') throw new Error('A gyors rázásra nem sírt el: ' + JSON.stringify({ crying: st4.crying, pose: st4.pose }));
    await petWin.screenshot({ path: 'artifacts/56c-pet-cry.png' });
    await petWin.waitForTimeout(3200);
    const afterCry = await win.evaluate(() => window.treeai.invoke('pet:status'));
    console.log('   pet status:', JSON.stringify({ mode: afterCry && afterCry.mode, backend: afterCry && afterCry.backend && afterCry.backend.kind, brain: afterCry && afterCry.brain }));
    // pózok előnézete: repülés és fejbe verés (csillagok)
    const pv = await win.evaluate(() => window.treeai.invoke('pet:preview', { pose: 'fly', ms: 2500 }));
    if (!pv || !pv.ok) throw new Error('pet:preview (fly) hiba: ' + JSON.stringify(pv));
    await petWin.waitForTimeout(500);
    const flyState = await petWin.evaluate(() => window.__pet.state());
    if (flyState.pose !== 'fly') throw new Error('A repülő póz nem jelent meg: ' + flyState.pose);
    await petWin.screenshot({ path: 'artifacts/57-pet-fly.png' });
    await win.evaluate(() => window.treeai.invoke('pet:preview', { pose: 'bump', ms: 2500 }));
    await petWin.waitForTimeout(450);
    const bumpState = await petWin.evaluate(() => window.__pet.state());
    if (bumpState.pose !== 'bump') throw new Error('A fejbe verés póz nem jelent meg: ' + bumpState.pose);
    const stars = await petWin.evaluate(() => { const s = document.getElementById('stars'); return s ? getComputedStyle(s).opacity : 'nincs'; });
    console.log('   bump pose:', bumpState.pose, '| stars opacity:', stars);
    await petWin.screenshot({ path: 'artifacts/58-pet-bump.png' });
    await win.evaluate(() => window.treeai.invoke('pet:preview', { pose: 'stand', ms: 400 }));
    await petWin.waitForTimeout(500);
    // 3 kattintás gyorsan -> megnyílik a Quick Chat
    // (a korábbi lépések után a Quick Chat ablaka nyitva lehet: a 3 kattintás vált, ezért előbb bezárjuk)
    await win.evaluate(() => window.treeai.invoke('quick:hide'));
    await petWin.waitForTimeout(400);
    await petWin.mouse.click(60, 60);
    await petWin.mouse.click(60, 60);
    await petWin.mouse.click(60, 60);
    await petWin.waitForTimeout(900);
    const qst = await win.evaluate(() => window.treeai.invoke('quick:status'));
    console.log('   after 3 clicks quick visible:', qst && qst.visible, '| bubble:', (await petWin.evaluate(() => window.__pet.state())).bubble);
    if (!qst || !qst.visible) throw new Error('Három kattintásra nem nyílt meg a Quick Chat.');
    // még 3 kattintás: a Quick Chat bezárul (váltó viselkedés)
    await petWin.waitForTimeout(900);
    await petWin.mouse.click(60, 60);
    await petWin.mouse.click(60, 60);
    await petWin.mouse.click(60, 60);
    await petWin.waitForTimeout(900);
    const qst2 = await win.evaluate(() => window.treeai.invoke('quick:status'));
    console.log('   quick visible after second 3 clicks:', qst2 && qst2.visible);
    if (qst2 && qst2.visible) throw new Error('A Quick Chat a második 3 kattintásra nem záródott be.');
    await win.evaluate(() => window.treeai.invoke('quick:hide'));
    await petWin.waitForTimeout(400);
    // viselkedési mód: csak húzásra mozog -> a madár nem mozdul magától
    await win.evaluate(() => window.treeai.invoke('settings:update', { patch: { bot: { liveMode: 'drag' } } }));
    await petWin.waitForTimeout(400);
    const b1 = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => /TreeAI Bot/.test(x.getTitle())); return w ? w.getBounds() : null; });
    await petWin.waitForTimeout(1200);
    const b2 = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => /TreeAI Bot/.test(x.getTitle())); return w ? w.getBounds() : null; });
    const stMode = await win.evaluate(() => window.treeai.invoke('pet:status'));
    console.log('   drag mode bounds:', JSON.stringify(b1), '→', JSON.stringify(b2), '| mode:', stMode && stMode.mode);
    if (!b1 || !b2 || b1.x !== b2.x || b1.y !== b2.y) throw new Error('„Csak húzásra mozog” módban a madár elmozdult.');
    if (!stMode || stMode.mode !== 'drag') throw new Error('A pet:status nem a drag módot mutatja: ' + (stMode && stMode.mode));
    await win.evaluate(() => window.treeai.invoke('settings:update', { patch: { bot: { liveMode: 'full' } } }));
    await petWin.waitForTimeout(300);
  });
  await step('treeai bot: close pet flies into a birdcage and disappears', async () => {
    if (!petWin) throw new Error('A kisállat ablaka nincs meg.');
    const cageP = app.waitForEvent('window', { timeout: 30000 });
    const closeP = win.evaluate(() => window.treeai.invoke('pet:close'));
    const cage = await cageP;
    await cage.waitForSelector('#cage', { timeout: 15000 });
    console.log('   cage window:', cage.url().split('/').pop());
    await cage.waitForTimeout(1050);
    const ph1 = await cage.evaluate(() => (window.__cage ? window.__cage.phase() : document.body.dataset.phase));
    await cage.screenshot({ path: 'artifacts/59-cage-bird-in.png' });
    await cage.waitForFunction(() => document.body.dataset.phase === 'wave', null, { timeout: 15000 });
    await cage.waitForTimeout(450);
    const ph2 = await cage.evaluate(() => (window.__cage ? window.__cage.phase() : document.body.dataset.phase));
    await cage.screenshot({ path: 'artifacts/60-cage-wave.png' });
    console.log('   cage phases:', ph1, '→', ph2);
    const res = await closeP;
    console.log('   pet:close result:', JSON.stringify(res));
    if (!res || !res.ok || !res.caged) throw new Error('A kalitka animáció nem fejeződött be rendesen: ' + JSON.stringify(res));
    await win.waitForTimeout(600);
    const after = await win.evaluate(() => ({ enabled: !!(state.settings.bot && state.settings.bot.enabled) }));
    const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()));
    console.log('   after close: bot.enabled', after.enabled, '| windows:', JSON.stringify(wins));
    if (after.enabled) throw new Error('A madár bezárása után a beállításban még be van kapcsolva.');
    if (wins.some((t) => /TreeAI Bot|kalitka/.test(t))) throw new Error('A madár vagy a kalitka ablaka megmaradt: ' + JSON.stringify(wins));
  });
  await step('markdown: LaTeX formulas and Mermaid diagrams in the chat', async () => {
    await dismissModals();
    await backToChat();
    const info = await win.evaluate(async () => {
      const conv = state.conversation;
      if (!conv) return { error: 'nincs megnyitott beszélgetés' };
      conv.__mdOrig = conv.messages.slice();
      conv.messages.push({
        id: 'tmp_md_test', role: 'assistant', senderName: 'Teszt', createdAt: new Date().toISOString(),
        content: 'Soron belüli képlet: $a^2 + b^2 = c^2$.\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\n```mermaid\ngraph LR\n  A[Indulás] --> B[Vége]\n```\n\nAz ár $5 és $10 között van.'
      });
      renderChat(false);
      return { ok: true };
    });
    if (info.error) throw new Error(info.error);
    await win.waitForFunction(() => {
      const host = document.querySelector('#chatScroll');
      return !!(host && host.querySelector('.md-math .katex') && host.querySelector('.md-math-block .katex') && host.querySelector('.md-mermaid.ok svg'));
    }, null, { timeout: 40000 });
    const res = await win.evaluate(() => {
      const host = document.querySelector('#chatScroll');
      return {
        katex: host.querySelectorAll('.katex').length,
        blocks: host.querySelectorAll('.md-math-block').length,
        mermaidNodes: host.querySelectorAll('.md-mermaid').length,
        mermaidSvg: host.querySelectorAll('.md-mermaid.ok svg').length,
        mermaidErr: host.querySelectorAll('.md-mermaid.err').length,
        money: /\$5 és \$10/.test(host.textContent || '')
      };
    });
    console.log('   markdown render:', JSON.stringify(res));
    if (res.katex < 2) throw new Error('A KaTeX képletek nem jelentek meg: ' + JSON.stringify(res));
    if (res.blocks < 1) throw new Error('A kijelző ($$...$$) képlet blokk nem jelent meg.');
    if (res.mermaidSvg < 1 || res.mermaidErr) throw new Error('A Mermaid diagram nem rajzolódott ki: ' + JSON.stringify(res));
    if (!res.money) throw new Error('A pénznem ($5, $10) eltűnt a szövegből.');
    await win.evaluate(() => { const el = document.querySelector('#chatScroll .md-mermaid'); if (el) el.scrollIntoView({ block: 'center' }); });
    await win.waitForTimeout(350);
    await shot('61-markdown-math-mermaid');
    await win.evaluate(() => { const c = state.conversation; if (c && c.__mdOrig) { c.messages = c.__mdOrig; delete c.__mdOrig; renderChat(true); } });
    await win.waitForTimeout(300);
  });
  await step('chat: token usage and cost badge on the reply', async () => {
    await dismissModals();
    await backToChat();
    await send('Mennyi a 2 meg a 2? Ez egy hosszú kérdés, hogy az automatikus cím is beálljon.');
    const u = await win.evaluate(() => {
      const els = [...document.querySelectorAll('#chatScroll .msg.assistant .meta-usage')];
      const el = els[els.length - 1];
      return el ? { count: els.length, text: el.textContent.trim(), title: el.getAttribute('title') || '' } : null;
    });
    console.log('   usage badge:', JSON.stringify(u));
    if (!u) throw new Error('Nincs tokenhasználat-jelző a válaszon.');
    if (!/\d+ be\b/.test(u.text) || !/ki\b/.test(u.text)) throw new Error('A jelzőből hiányzik a bemenet/kimenet: ' + u.text);
    if (!/Modell:/.test(u.title)) throw new Error('A tooltip nem mutatja a modellt: ' + u.title);
    if (!/≈/.test(u.text)) throw new Error('A demó becsült használatát nem jelzi ≈: ' + u.text);
    await shot('62-usage-badge');
  });
  await step('conversation: automatic title from the first message', async () => {
    await dismissModals();
    await tbClick('#newConvBtn');
    await win.waitForFunction(() => state.conversation && state.conversation.messages && state.conversation.messages.length === 0, null, { timeout: 10000 });
    await win.waitForTimeout(350);
    const convId = await win.evaluate(() => state.convId);
    await send('Hogyan készítsünk jó magyar levest? Ez egy hosszú kérdés az automatikus címhez.');
    await win.waitForFunction((id) => {
      const c = (state.conversations || []).find((x) => x.id === id);
      return !!(c && c.title && c.title !== 'Új beszélgetés');
    }, convId, { timeout: 10000 });
    const t = await win.evaluate((id) => {
      const c = (state.conversations || []).find((x) => x.id === id);
      return c ? { title: c.title, titleAuto: c.titleAuto } : null;
    }, convId);
    console.log('   auto title:', JSON.stringify(t));
    if (!t || t.title === 'Új beszélgetés') throw new Error('A cím nem állt be automatikusan.');
    if (!/Hogyan készítsünk jó magyar levest/.test(t.title)) throw new Error('A cím nem az első kérdésből származik: ' + t.title);
    if (t.titleAuto !== true) throw new Error('A cím nincs automatikusként jelölve: ' + JSON.stringify(t));
  });
  await step('prompt library: search, categories, favourites and new prompt', async () => {
    await dismissModals();
    await backToChat();
    await win.locator('#snippetBtn').click();
    await win.waitForSelector('#snipSearch', { timeout: 10000 });
    const head = await win.evaluate(() => (document.querySelector('#modalRoot .modal-head h2') || {}).textContent || '');
    if (!/Prompt-könyvtár/.test(head)) throw new Error('A fejléc nem Prompt-könyvtár: ' + head);
    const total = await win.locator('#snipList .snip-row').count();
    if (total < 6) throw new Error('Túl kevés prompt a könyvtárban: ' + total);
    // keresés
    await win.locator('#snipSearch').fill('fordítsd');
    await win.waitForTimeout(250);
    const found = await win.locator('#snipList .snip-row').allInnerTexts();
    console.log('   prompt search "fordítsd":', found.length, '|', found.map((x) => x.replace(/\s+/g, ' ').slice(0, 40)).join(' || ').slice(0, 140));
    if (!found.length || found.length >= total) throw new Error('A keresés nem szűrt: ' + found.length + '/' + total);
    if (!found.every((x) => /fordítsd/i.test(x))) throw new Error('A keresés találata nem tartalmazza a keresett szót.');
    await win.locator('#snipSearch').fill('');
    await win.waitForTimeout(200);
    // kategória-chipek
    const chips = await win.locator('#snipChips .snip-chip').allInnerTexts();
    console.log('   prompt chips:', chips.map((c) => c.trim()).join(' | '));
    if (!chips.some((c) => /Kedvencek/.test(c))) throw new Error('Nincs Kedvencek chip.');
    await win.locator('#snipChips [data-snip-cat="Fordítás"]').click();
    await win.waitForTimeout(250);
    const trans = await win.locator('#snipList .snip-row').allInnerTexts();
    if (!trans.length || !trans.every((x) => /fordítás/i.test(x))) throw new Error('A Fordítás kategória szűrése nem működik.');
    // kedvenc csillag: az első Fordítás prompt kedvenc lesz, majd a Kedvencek chip alatt megjelenik, végül visszavonjuk
    const starId = await win.locator('#snipList .snip-row .snip-star').first().getAttribute('data-snip-star');
    await win.locator(`#snipList .snip-star[data-snip-star="${starId}"]`).click();
    await win.waitForFunction((id) => { const s = (state.snippets || []).find((x) => x.id === id); return !!(s && s.favorite); }, starId, { timeout: 8000 });
    await win.locator('#snipChips [data-snip-cat="fav"]').click();
    await win.waitForTimeout(250);
    const favs = await win.locator('#snipList .snip-row').allInnerTexts();
    if (!favs.length || !favs.some((x) => /Fordítsd/.test(x))) throw new Error('A kedvencnek jelölt prompt nem jelent meg a Kedvencek alatt.');
    await shot('63-prompt-library');
    await win.locator(`#snipList .snip-star[data-snip-star="${starId}"]`).click();
    await win.waitForFunction((id) => { const s = (state.snippets || []).find((x) => x.id === id); return !!(s && !s.favorite); }, starId, { timeout: 8000 });
    // új prompt kategóriával és kedvenccel
    await win.locator('#snipNew').click();
    await win.waitForSelector('#snipTitle');
    await win.locator('#snipTitle').fill('Teszt kategóriás prompt');
    await win.locator('#snipCat').fill('Teszt kategória');
    await win.locator('#snipFav').evaluate((el) => { el.checked = true; });
    await win.locator('#snipText').fill('Ez egy kategóriás próba prompt a könyvtár tesztjéhez.');
    await win.locator('#snipSave').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.snip-chip')].some((c) => /Teszt kategória/.test(c.textContent || '')), null, { timeout: 10000 });
    await win.locator('#snipChips [data-snip-cat="Teszt kategória"]').click();
    await win.waitForTimeout(250);
    const rows = await win.locator('#snipList .snip-row').allInnerTexts();
    console.log('   new prompt in category:', rows.map((x) => x.replace(/\s+/g, ' ').slice(0, 50)).join(' || '));
    if (!rows.length || !/Teszt kategóriás prompt/.test(rows.join(' '))) throw new Error('Az új kategóriás prompt nem jelent meg a kategóriájában.');
    // törlés, hogy ne maradjon szemét
    await win.locator('#snipList [data-snip-del]').first().click();
    await win.waitForFunction(() => ![...document.querySelectorAll('.snip-row')].some((r) => /Teszt kategóriás prompt/.test(r.textContent || '')), null, { timeout: 8000 });
    await dismissModals();
  });
  await step('selection quick actions: explain the selected text in the chat', async () => {
    await dismissModals();
    await backToChat();
    // Egy megbízható, hosszú szövegű asszisztens-válasz kijelölése a Range API-val
    const before = await win.locator('#chatScroll .msg.assistant').count();
    const selInfo = await win.evaluate(() => {
      const host = document.querySelector('#chatScroll');
      const bubbles = [...host.querySelectorAll('.msg.assistant .markdown')];
      for (const b of bubbles) {
        const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const txt = node.textContent || '';
          if (txt.trim().length >= 12) {
            const start = txt.indexOf(txt.trim().slice(0, 4));
            const range = document.createRange();
            range.setStart(node, Math.max(0, start));
            range.setEnd(node, Math.min(txt.length, Math.max(0, start) + 12));
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            host.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
            return { text: sel.toString(), len: sel.toString().length };
          }
        }
      }
      return null;
    });
    console.log('   selection:', JSON.stringify(selInfo));
    if (!selInfo || selInfo.len < 4) throw new Error('Nem sikerült szöveget kijelölni a chatben.');
    await win.waitForSelector('#selBar.show', { timeout: 5000 });
    const bar = await win.evaluate(() => ({ buttons: [...document.querySelectorAll('#selBar .sel-bar-btn')].map((b) => b.textContent.trim()), text: (document.querySelector('#selBar') || {}).dataset ? document.querySelector('#selBar').dataset.text : '' }));
    console.log('   selection bar:', JSON.stringify(bar));
    if (bar.buttons.length !== 3) throw new Error('A kijelölés-sávon nem 3 művelet van: ' + JSON.stringify(bar.buttons));
    for (const need of ['Magyarázd el', 'Fordítsd le', 'Fogalmazd át']) if (!bar.buttons.some((b) => b.includes(need))) throw new Error('Hiányzó gyors művelet: ' + need);
    await shot('64-selection-bar');
    await win.locator('#selBar [data-sel-act="explain"]').click();
    await win.waitForFunction((n) => document.querySelectorAll('#chatScroll .msg.assistant').length > n, before, { timeout: 20000 });
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 15000 });
    await win.waitForTimeout(700);
    const sent = await win.evaluate(() => {
      const users = [...document.querySelectorAll('#chatScroll .msg.user')];
      return users.length ? users[users.length - 1].textContent.replace(/\s+/g, ' ').slice(0, 200) : '';
    });
    console.log('   sent with selection:', sent);
    if (!/Magyarázd el/.test(sent) || !/>/.test(sent)) throw new Error('A gyors művelet nem küldte el a kijelölt részletet: ' + sent);
    const hidden = await win.evaluate(() => !document.querySelector('#selBar.show'));
    if (!hidden) throw new Error('A kijelölés-sáv a művelet után is látszik.');
  });
  // ------------------- 0.2.9: bevásárlókosár több áruházból -------------------
  const shopA = createShopServer({ host: '127.0.0.1', html: TEJ_HTML });
  const shopB = createShopServer({ host: '127.0.0.2', html: KAVE_HTML });
  const shopUrlA = await shopA.start();
  const shopUrlB = await shopB.start();
  const lastBasketCard = () => win.evaluate(() => {
    const cards = [...document.querySelectorAll('#chatScroll .bcard')];
    const c = cards[cards.length - 1];
    if (!c) return null;
    const flat = (e) => (e ? String(e.textContent || '').replace(/\s+/g, ' ').trim() : '');
    return {
      stores: [...c.querySelectorAll('.bcard-store')].map((s) => ({
        name: flat(s.querySelector('.bcard-store-head b')),
        domain: flat(s.querySelector('.bcard-store-head small')),
        badge: flat(s.querySelector('.bcard-badge')),
        items: [...s.querySelectorAll('.bcard-item')].map((i) => flat(i)),
        sums: [...s.querySelectorAll('.bcard-sums > div')].map((d) => flat(d))
      })),
      totals: [...c.querySelectorAll('.bcard-total')].map((d) => flat(d)),
      note: flat(c.querySelector('.bcard-note'))
    };
  });
  await step('shop: product URL goes into the basket with a basket card', async () => {
    await dismissModals();
    await backToChat();
    const before = await win.evaluate(() => document.querySelectorAll('#chatScroll .bcard').length);
    await send(`Tedd a kosárba: ${shopUrlA}/termek/tej-1l (2 db)`);
    await win.waitForFunction((n) => document.querySelectorAll('#chatScroll .bcard').length > n, before, { timeout: 25000 });
    await win.waitForTimeout(500);
    const card = await lastBasketCard();
    console.log('   basket card:', JSON.stringify(card).slice(0, 800));
    if (!card || card.stores.length !== 1) throw new Error('Nem egy áruház-csoport jelent meg: ' + JSON.stringify(card && card.stores.length));
    const s = card.stores[0];
    if (s.name !== '127.0.0.1') throw new Error('Az áruház neve a domain kell legyen: ' + s.name);
    if (!/általános út/.test(s.badge)) throw new Error('Ismeretlen áruháznál „általános út” jelzés kell: ' + s.badge);
    const item = s.items[0] || '';
    if (!/Mock Tej 1,5% 1 l/.test(item) || !/MockTej/.test(item)) throw new Error('A terméknév/márka hiányzik a kártyáról: ' + item);
    if (!/2 db × 429 Ft/.test(item)) throw new Error('A mennyiség × ár hiányzik a kártyáról: ' + item);
    if (!/858 Ft/.test(item)) throw new Error('A sorösszeg nem 858 Ft: ' + item);
    const sums = s.sums.join(' | ');
    if (!/Részösszeg\s*858 Ft/.test(sums)) throw new Error('A részösszeg hibás: ' + sums);
    if (!/Kiszállítás/.test(sums)) throw new Error('A kiszállítás sor hiányzik: ' + sums);
    if (!/Áruház-végösszeg\s*858 Ft/.test(sums)) throw new Error('Az áruház-végösszeg hibás: ' + sums);
    if (!card.totals.some((t) => /Végösszeg\s*858 Ft/.test(t))) throw new Error('A nagy végösszeg hibás: ' + JSON.stringify(card.totals));
    if (!/jóváhagyást kér/.test(card.note)) throw new Error('A kártya megjegyzése hiányos: ' + card.note);
    const txt = await win.locator('#chatScroll .msg.assistant').last().innerText();
    if (!/Végösszeg: 858 Ft/.test(txt)) throw new Error('A szöveges összegzés nem tartalmazza a végösszeget: ' + txt.slice(0, 300));
    await shot('65-basket-card');
  });
  await step('shop: a second store joins the same basket (two store groups)', async () => {
    const before = await win.evaluate(() => document.querySelectorAll('#chatScroll .bcard').length);
    await send(`Tedd a kosárba: ${shopUrlB}/termek/kave-500g (1 db)`);
    await win.waitForFunction((n) => document.querySelectorAll('#chatScroll .bcard').length > n, before, { timeout: 25000 });
    await win.waitForTimeout(500);
    const card = await lastBasketCard();
    console.log('   two-store basket:', JSON.stringify(card).slice(0, 900));
    if (!card || card.stores.length !== 2) throw new Error('Nem két áruház-csoport jelent meg: ' + JSON.stringify(card && card.stores.map((x) => x.name)));
    if (card.stores[0].name !== '127.0.0.1' || card.stores[1].name !== '127.0.0.2') throw new Error('Az áruház-csoportok nem a két domain: ' + JSON.stringify(card.stores.map((x) => x.name)));
    const kave = card.stores[1].items[0] || '';
    if (!/Mock Kávé szem 500 g/.test(kave) || !/MockRoast/.test(kave) || !/1 db × 2 990 Ft/.test(kave)) throw new Error('A második áruház tétele hibás: ' + kave);
    if (!/Áruház-végösszeg\s*2 990 Ft/.test(card.stores[1].sums.join(' | '))) throw new Error('A második áruház végösszege hibás: ' + card.stores[1].sums.join(' | '));
    if (!card.totals.some((t) => /Végösszeg\s*3 848 Ft/.test(t))) throw new Error('A nagy végösszeg nem 3 848 Ft: ' + JSON.stringify(card.totals));
    await shot('66-basket-two-stores');
    // „Mutasd a kosarat” → ugyanaz a kosár-kártya, változatlan tartalommal.
    const before2 = await win.evaluate(() => document.querySelectorAll('#chatScroll .bcard').length);
    await send('Mutasd a kosarat');
    await win.waitForFunction((n) => document.querySelectorAll('#chatScroll .bcard').length > n, before2, { timeout: 20000 });
    await win.waitForTimeout(400);
    const shown = await lastBasketCard();
    if (!shown || shown.stores.length !== 2 || !shown.totals.some((t) => /Végösszeg\s*3 848 Ft/.test(t))) throw new Error('A „Mutasd a kosarat” nem a két áruházas kosarat hozta: ' + JSON.stringify(shown && shown.totals));
  });
  await step('shop: address and card are asked once in the secret window (shop_setup)', async () => {
    const addrP = app.waitForEvent('window', { timeout: 15000 }).catch(() => null);
    await win.locator('#composerInput').fill('Vedd fel a bankkártyámat és a szállítási címemet');
    await win.locator('#sendBtn').click();
    const addrWin = await addrP;
    if (!addrWin) throw new Error('Nem jelent meg a titkos ablak (szállítási cím).');
    await addrWin.waitForSelector('#submitBtn', { timeout: 10000 });
    await addrWin.waitForTimeout(350);
    const addrFields = await addrWin.evaluate(() => [...document.querySelectorAll('#secretForm input')].map((i) => i.name));
    console.log('   address form fields:', JSON.stringify(addrFields));
    for (const k of ['fullName', 'phone', 'postalCode', 'city', 'street', 'note']) if (!addrFields.includes(k)) throw new Error('Hiányzó cím-mező a titkos ablakban: ' + k);
    const addrHead = await addrWin.evaluate(() => String((document.querySelector('.title') || document.body).innerText || '').replace(/\s+/g, ' ').slice(0, 200));
    console.log('   address window:', addrHead);
    await addrWin.locator('input[name="fullName"]').fill('Kiss Péter');
    await addrWin.locator('input[name="phone"]').fill('+36 30 123 4567');
    await addrWin.locator('input[name="postalCode"]').fill('1052');
    await addrWin.locator('input[name="city"]').fill('Budapest');
    await addrWin.locator('input[name="street"]').fill('Deák Ferenc tér 1. 3. em. 12.');
    await addrWin.locator('input[name="note"]').fill('Kapucsengő: 3');
    await addrWin.screenshot({ path: 'artifacts/67-secret-address.png' });
    const cardP = app.waitForEvent('window', { timeout: 15000 }).catch(() => null);
    await addrWin.locator('#submitBtn').click({ timeout: 8000 }).catch(async () => { await addrWin.evaluate(() => { const b = document.querySelector('#submitBtn'); if (b) b.click(); }).catch(() => {}); });
    const cardWin = await cardP;
    if (!cardWin) throw new Error('Nem jelent meg a titkos ablak (bankkártya).');
    await cardWin.waitForSelector('#submitBtn', { timeout: 10000 });
    await cardWin.waitForTimeout(350);
    const cardFields = await cardWin.evaluate(() => [...document.querySelectorAll('#secretForm input')].map((i) => i.name));
    console.log('   card form fields:', JSON.stringify(cardFields));
    for (const k of ['cardName', 'cardNumber', 'expiry', 'cvc']) if (!cardFields.includes(k)) throw new Error('Hiányzó kártya-mező a titkos ablakban: ' + k);
    await cardWin.locator('input[name="cardName"]').fill('KISS PETER');
    await cardWin.locator('input[name="cardNumber"]').fill('4111111111111111');
    await cardWin.locator('input[name="expiry"]').fill('0527');
    await cardWin.locator('input[name="cvc"]').fill('123');
    await cardWin.waitForTimeout(200);
    await cardWin.screenshot({ path: 'artifacts/68-secret-card.png' });
    await cardWin.locator('#submitBtn').click({ timeout: 8000 }).catch(async () => { await cardWin.evaluate(() => { const b = document.querySelector('#submitBtn'); if (b) b.click(); }).catch(() => {}); });
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(900);
    const chatText = await win.locator('#chatScroll').innerText();
    if (!/szállítási cím elmentve/.test(chatText) || !/bankkártya elmentve/.test(chatText)) throw new Error('A válasz nem jelzi a cím és a kártya elmentését.');
    for (const leak of ['4111 1111 1111 1111', '4111111111111111', 'Kiss Péter', 'Deák Ferenc tér']) if (chatText.includes(leak)) throw new Error('A titkos adat megjelent a chatben: ' + leak);
    // Mentett adatok lekérdezése: csak a tény látszik, az érték nem.
    await send('Van mentett szállítási címem és bankkártyám?');
    const profText = await win.locator('#chatScroll .msg.assistant').last().innerText();
    console.log('   shop profile:', profText.replace(/\s+/g, ' ').slice(0, 220));
    if (!/Mentett szállítási cím: igen/.test(profText) || !/Mentett bankkártya: igen/.test(profText)) throw new Error('A shop_profile nem jelzi a mentett címet és kártyát: ' + profText.slice(0, 300));
    if (/Kiss Péter|4111/.test(profText)) throw new Error('A shop_profile kiadta a titkos értékeket.');
    await shot('69-shop-profile');
  });
  await step('shop: payment approval shows the full basket; denying keeps it, approving stops before the order button', async () => {
    await win.locator('#composerInput').fill('Fizesd ki a kosarat');
    await win.locator('#sendBtn').click();
    await win.waitForSelector('#approvalRoot .approval-card .approval-basket .bcard', { timeout: 25000 });
    await win.waitForTimeout(400);
    const ap = await win.evaluate(() => {
      const flat = (e) => (e ? String(e.textContent || '').replace(/\s+/g, ' ').trim() : '');
      return {
        title: flat(document.querySelector('#approvalRoot .approval-top h3')),
        btn: flat(document.querySelector('#apprAllow')),
        stores: document.querySelectorAll('#approvalRoot .approval-basket .bcard-store').length,
        totals: [...document.querySelectorAll('#approvalRoot .approval-basket .bcard-total')].map((d) => flat(d)),
        body: flat(document.querySelector('#approvalRoot .approval-body'))
      };
    });
    console.log('   payment approval:', JSON.stringify({ title: ap.title, btn: ap.btn, stores: ap.stores, totals: ap.totals }).slice(0, 500));
    if (ap.title !== 'Fizetés jóváhagyása') throw new Error('A jóváhagyás címe hibás: ' + ap.title);
    if (!/Jóváhagyom a fizetést/.test(ap.btn)) throw new Error('A jóváhagyó gomb felirata hibás: ' + ap.btn);
    if (ap.stores !== 2) throw new Error('A jóváhagyás nem a teljes két áruházas kosarat mutatja: ' + ap.stores);
    if (!ap.totals.some((t) => /Végösszeg\s*3 848 Ft/.test(t))) throw new Error('A jóváhagyásban hibás a végösszeg: ' + JSON.stringify(ap.totals));
    if (!/mentett szállítási címet/.test(ap.body) || !/mentett bankkártyát/.test(ap.body)) throw new Error('A jóváhagyás nem jelzi a mentett címet és kártyát: ' + ap.body.slice(0, 300));
    if (!/Megrendelés \/ Fizetés\s*gombot nem nyomom meg/.test(ap.body)) throw new Error('A jóváhagyás nem jelzi, hogy a Megrendelés gombot nem nyomja meg: ' + ap.body.slice(-200));
    await shot('70-payment-approval');
    // Elutasítás: a kosár változatlan, a válasz jelzi.
    await win.locator('#apprDeny').click();
    await win.waitForFunction(() => !document.querySelector('#approvalRoot .approval-card'), null, { timeout: 10000 });
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(800);
    const denied = await win.locator('#chatScroll .msg.assistant').last().innerText();
    if (!/nem hagyta jóvá/i.test(denied)) throw new Error('Elutasítás után a válasz nem jelzi a jóváhagyás elmaradását: ' + denied.slice(0, 200));
    // Jóváhagyás: az áruházakhoz nincs ismert kosár-oldal (ismeretlen áruházak), ezért csak jelentést ad, és NEM nyomja meg a Megrendelés gombot.
    await win.locator('#composerInput').fill('Fizesd ki a kosarat');
    await win.locator('#sendBtn').click();
    await win.waitForSelector('#apprAllow', { timeout: 25000 });
    await win.waitForTimeout(300);
    await win.locator('#apprAllow').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 30000 });
    await win.waitForTimeout(1000);
    const done = await win.locator('#chatScroll .msg.assistant').last().innerText();
    console.log('   payment result:', done.replace(/\s+/g, ' ').slice(0, 260));
    if (!/NEM nyomtam meg/.test(done)) throw new Error('Jóváhagyás után a válasz nem jelzi, hogy a Megrendelés gombot nem nyomta meg: ' + done.slice(0, 300));
    if (!/127\.0\.0\.1/.test(done) || !/127\.0\.0\.2/.test(done)) throw new Error('A jelentés nem sorolja fel a kosár mindkét áruházát: ' + done.slice(0, 400));
    if (/4111|Kiss Péter/.test(done)) throw new Error('A fizetési jelentés kiadott titkos adatot.');
    await shot('71-payment-result');
  });
  // ------------------- 0.3.0: Automatizálás (háttérfeladatok, makrók, mappafigyelők, visszavonás, zárt appnál) -------------------
  const autoTab = async (t) => {
    await win.locator(`.auto-tab[data-auto-tab="${t}"]`).click();
    await win.waitForFunction((x) => { const b = document.querySelector('.auto-tab.active'); return !!(b && b.dataset.autoTab === x); }, t, { timeout: 5000 });
    await win.waitForTimeout(300);
  };
  await step('automation: panel opens with five tabs and the jobs overview', async () => {
    await dismissModals();
    await backToChat();
    await ensurePanel('automation');
    await win.waitForSelector('.auto-shell .auto-tabs', { timeout: 10000 });
    await win.waitForTimeout(400);
    const info = await win.evaluate(() => ({
      header: (document.querySelector('#panelHeader').innerText || '').replace(/\s+/g, ' ').trim(),
      rail: !!document.querySelector('#rightRail .panel-toggle[data-panel="automation"]'),
      tabs: [...document.querySelectorAll('.auto-shell .auto-tab')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
      active: (document.querySelector('.auto-shell .auto-tab.active') || {}).dataset?.autoTab,
      title: (document.querySelector('#automationBody .auto-title') || {}).textContent || '',
      chips: [...document.querySelectorAll('#automationBody .auto-chip')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()),
      empty: (document.querySelector('#automationBody .auto-empty h4') || {}).textContent || '',
      bodyText: (document.querySelector('#automationBody').innerText || '').replace(/\s+/g, ' ').slice(0, 240)
    }));
    console.log('   automation panel:', JSON.stringify(info).slice(0, 760));
    if (!info.rail) throw new Error('A jobb oldali sávban nincs Automatizálás gomb.');
    if (!/Automatizálás/.test(info.header)) throw new Error('A panel fejléce nem „Automatizálás”: ' + info.header);
    if (info.tabs.length !== 5) throw new Error('Nem öt fül van: ' + JSON.stringify(info.tabs));
    for (const label of ['Háttérfeladatok', 'Makrók', 'Mappa-figyelők', 'Visszavonás', 'Zárt appnál']) if (!info.tabs.some((t) => t.includes(label))) throw new Error('Hiányzó fül: ' + label);
    if (info.active !== 'jobs') throw new Error('Alapból nem a Háttérfeladatok fül aktív: ' + info.active);
    if (info.title !== 'Háttérfeladatok') throw new Error('A fül címe hibás: ' + info.title);
    if (info.chips.length !== 5) throw new Error('Hiányoznak az állapotjelzők: ' + JSON.stringify(info.chips));
    for (const label of ['Fut:', 'Segítség kell:', 'Megszakadt:', 'Kész:', 'Hiba:']) if (!info.chips.some((c) => c.includes(label))) throw new Error('Hiányzó állapotjelző: ' + label);
    if (!/Még nincs háttérfeladat|auto-card job-card/.test(info.bodyText + info.empty)) throw new Error('A Háttérfeladatok fül tartalma hibás: ' + info.bodyText);
    await shot('72-automation-jobs');
  });
  await step('automation: macros, watchers, undo and closed-app tabs render', async () => {
    await autoTab('macros');
    const m = await win.evaluate(() => ({
      title: (document.querySelector('#automationBody .auto-title') || {}).textContent || '',
      hasRecord: !!document.querySelector('#automationBody [data-auto-record]'),
      empty: (document.querySelector('#automationBody .auto-empty h4') || {}).textContent || '',
      cards: document.querySelectorAll('#automationBody .macro-card').length
    }));
    console.log('   macros tab:', JSON.stringify(m));
    if (m.title !== 'Makrók' || !m.hasRecord) throw new Error('A Makrók fül hiányos: ' + JSON.stringify(m));
    if (!m.cards && !/Még nincs makró/.test(m.empty)) throw new Error('A Makrók fül üres állapota hiányzik.');
    await autoTab('watchers');
    const w = await win.evaluate(() => ({
      title: (document.querySelector('#automationBody .auto-title') || {}).textContent || '',
      add: document.querySelectorAll('#automationBody [data-watch-new]').length,
      empty: (document.querySelector('#automationBody .auto-empty h4') || {}).textContent || ''
    }));
    console.log('   watchers tab:', JSON.stringify(w));
    if (w.title !== 'Mappa-figyelők' || !w.add) throw new Error('A Mappa-figyelők fül hiányos: ' + JSON.stringify(w));
    if (!w.empty && !(await win.locator('#automationBody .watcher-card').count())) throw new Error('A Mappa-figyelők fülnek nincs sem üres állapota, sem kártyája.');
    await autoTab('undo');
    const u = await win.evaluate(() => ({
      title: (document.querySelector('#automationBody .auto-title') || {}).textContent || '',
      last: !!document.querySelector('#automationBody [data-undo-last]'),
      empty: (document.querySelector('#automationBody .auto-empty h4') || {}).textContent || '',
      cards: document.querySelectorAll('#automationBody .undo-card').length
    }));
    console.log('   undo tab:', JSON.stringify(u));
    if (u.title !== 'Visszavonás' || !u.last) throw new Error('A Visszavonás fül hiányos: ' + JSON.stringify(u));
    if (!u.cards && !/Még nincs visszavonható/.test(u.empty)) throw new Error('A Visszavonás fül üres állapota hiányzik.');
    await autoTab('background');
    await win.waitForSelector('#bgRunNow', { timeout: 8000 });
    await win.waitForTimeout(400);
    const bg = await win.evaluate(() => ({
      text: (document.querySelector('#automationBody').innerText || '').replace(/\s+/g, ' ').slice(0, 500),
      toggle: !!document.querySelector('#bgRunToggle'),
      toggleDisabled: document.querySelector('#bgRunToggle') ? document.querySelector('#bgRunToggle').disabled : null,
      interval: document.querySelector('#bgInterval') ? [...document.querySelector('#bgInterval').options].map((o) => o.textContent.trim()) : [],
      task: [...document.querySelectorAll('#automationBody .bg-kv')].map((d) => d.textContent.replace(/\s+/g, ' ').trim()),
      log: (document.querySelector('#bgLog') || {}).textContent || ''
    }));
    console.log('   background tab:', JSON.stringify({ toggle: bg.toggle, disabled: bg.toggleDisabled, interval: bg.interval, task: bg.task }).slice(0, 500));
    if (!bg.toggle) throw new Error('Hiányzik a „Zárt appnál” fül kapcsolója (#bgRunToggle).');
    if (!bg.text.includes('Automatikus háttérfutás zárt appnál')) throw new Error('Hiányzik a kapcsoló címe.');
    if (!bg.task.some((t) => /TreeAI-Background-Run/.test(t))) throw new Error('Hiányzik a Feladatütemező-feladat neve: ' + JSON.stringify(bg.task));
    if (!bg.task.some((t) => /--background/.test(t))) throw new Error('Hiányzik a csendes háttérfutás parancsa: ' + JSON.stringify(bg.task));
    if (bg.interval.join(',') !== '1 percenként,5 percenként,10 percenként,15 percenként,30 percenként') throw new Error('Az időköz választék hibás: ' + JSON.stringify(bg.interval));
    if (process.platform !== 'win32') {
      if (bg.toggleDisabled !== true) throw new Error('Nem Windowson a Feladatütemező-kapcsolónak letiltottnak kell lennie.');
      if (!/Windowson működik|csak Windowson/i.test(bg.text)) throw new Error('Nem jelzi a felület, hogy a kapcsoló Windowson működik: ' + bg.text.slice(0, 300));
    }
    await shot('73-automation-background');
  });
  await step('automation: settings tab has the closed-app background switch and jumps to the panel', async () => {
    await dismissModals();
    await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const tabBtn = win.locator('[data-settings-tab="automation"]');
    await tabBtn.scrollIntoViewIfNeeded().catch(() => {});
    await tabBtn.click();
    await win.waitForSelector('#setBgToggle', { timeout: 10000 });
    await win.waitForTimeout(500);
    const st = await win.evaluate(() => ({
      navLabel: (document.querySelector('[data-settings-tab="automation"]') || {}).textContent?.trim() || '',
      toggle: !!document.querySelector('#setBgToggle'),
      disabled: document.querySelector('#setBgToggle') ? document.querySelector('#setBgToggle').disabled : null,
      interval: !!document.querySelector('#setBgInterval'),
      open: !!document.querySelector('#setBgOpen'),
      text: (document.querySelector('#settingsPanel').innerText || '').replace(/\s+/g, ' ').slice(0, 420)
    }));
    console.log('   settings automation tab:', JSON.stringify({ navLabel: st.navLabel, toggle: st.toggle, disabled: st.disabled, interval: st.interval, open: st.open }).slice(0, 300));
    if (!/Automatizálás/.test(st.navLabel)) throw new Error('A Beállításokban nincs Automatizálás fül: ' + st.navLabel);
    if (!st.toggle || !st.interval || !st.open) throw new Error('Az Automatizálás beállítás-fül hiányos.');
    if (!st.text.includes('Automatikus háttérfutás zárt appnál')) throw new Error('Hiányzik a kapcsoló leírása a Beállításokban.');
    if (process.platform !== 'win32' && st.disabled !== true) throw new Error('Nem Windowson a beállítási kapcsolónak letiltottnak kell lennie.');
    await shot('74-settings-automation');
    await win.locator('#setBgOpen').click();
    await win.waitForFunction(() => !(document.querySelector('#modalRoot') && document.querySelector('#modalRoot').childElementCount), null, { timeout: 8000 }).catch(() => {});
    await win.waitForSelector('#bgRunNow', { timeout: 10000 });
    await win.waitForTimeout(400);
    const after = await win.evaluate(() => ({
      active: (document.querySelector('.auto-tab.active') || {}).dataset?.autoTab,
      panelOpen: !!(state.panel && state.panel.open && state.panel.tab === 'automation')
    }));
    console.log('   after "panel megnyitása":', JSON.stringify(after));
    if (after.active !== 'background') throw new Error('A beállításból nem a „Zárt appnál” fül nyílt meg: ' + after.active);
  });
  await step('automation: a folder watcher is added, scanned, switched off and removed from the panel', async () => {
    const watchDir = '/tmp/treeai-uitest-watch';
    fs.rmSync(watchDir, { recursive: true, force: true });
    fs.mkdirSync(watchDir, { recursive: true });
    fs.writeFileSync(`${watchDir}/mar-ott.txt`, 'régi fájl', 'utf8');
    await dismissModals();
    await ensurePanel('automation');
    await autoTab('watchers');
    await win.locator('#automationBody [data-watch-new]').first().click();
    await win.waitForSelector('#watchFolder', { timeout: 8000 });
    await win.locator('#watchFolder').fill(watchDir);
    await win.locator('#watchInstr').fill('Olvasd el a(z) {{name}} fájlt, és foglald össze.');
    await win.locator('#watchPatterns').fill('*.txt, *.pdf');
    await win.waitForTimeout(200);
    await shot('75-watcher-modal');
    await win.locator('#watchSave').click();
    await win.waitForFunction(() => !document.querySelector('#watchSave'), null, { timeout: 10000 });
    await win.waitForSelector('#automationBody .watcher-card', { timeout: 10000 });
    await win.waitForTimeout(500);
    const card = await win.evaluate(() => {
      const c = document.querySelector('#automationBody .watcher-card');
      return {
        id: c.dataset.watcherId,
        path: (c.querySelector('.watcher-path') || {}).textContent || '',
        badge: (c.querySelector('.auto-badge') || {}).textContent || '',
        meta: (c.querySelector('.auto-card-meta') || {}).innerText.replace(/\s+/g, ' '),
        text: (c.querySelector('.auto-card-text') || {}).textContent || '',
        count: document.querySelectorAll('#automationBody .watcher-card').length
      };
    });
    console.log('   watcher card:', JSON.stringify(card).slice(0, 500));
    if (card.path !== watchDir) throw new Error('A figyelt mappa nem a megadott: ' + card.path);
    if (!/Figyeli/.test(card.badge)) throw new Error('A figyelő állapotjelzője nem „Figyeli”: ' + card.badge);
    if (!/Byte/.test(card.meta)) throw new Error('A kártya nem mutatja a feldolgozó ügynököt: ' + card.meta);
    if (!/\*\.txt, \*\.pdf/.test(card.meta)) throw new Error('A fájlminta hiányzik a kártyáról: ' + card.meta);
    if (!/Olvasd el a\(z\) \{\{name\}\} fájlt/.test(card.text)) throw new Error('Az utasítás hiányzik a kártyáról: ' + card.text);
    // „Most nézze át”: a már ott lévő fájl nem új, nincs feladat.
    const toastsBefore = await win.locator('.toast').count();
    await win.locator('#automationBody [data-watch-scan]').first().click();
    await win.waitForFunction((n) => document.querySelectorAll('.toast').length > n, toastsBefore, { timeout: 15000 });
    await win.waitForTimeout(600);
    const scanToast = (await win.locator('.toast').last().innerText()).replace(/\s+/g, ' ');
    console.log('   scan toast:', scanToast);
    if (!/Nincs új fájl a mappában/.test(scanToast)) throw new Error('A már meglévő fájlra nem ezt kellett volna írni: ' + scanToast);
    // Kikapcsolás a kártya kapcsolójával.
    await win.locator('#automationBody [data-watch-toggle]').first().evaluate((el) => { el.click(); });
    await win.waitForFunction(() => { const b = document.querySelector('#automationBody .watcher-card .auto-badge'); return b && /Kikapcsolva/.test(b.textContent || ''); }, null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const off = await win.evaluate(() => ({ badge: (document.querySelector('#automationBody .watcher-card .auto-badge') || {}).textContent || '', active: state.watchers && state.watchers.active }));
    console.log('   watcher off:', JSON.stringify(off));
    if (!/Kikapcsolva/.test(off.badge)) throw new Error('A kikapcsolt figyelő jelzése hibás: ' + off.badge);
    if (off.active !== 0) throw new Error('A kikapcsolt figyelő aktívnak számít: ' + off.active);
    await shot('76-watcher-card');
    // Törlés megerősítéssel.
    await win.locator('#automationBody [data-watch-remove]').first().click();
    await win.waitForSelector('#modalRoot [data-confirm]', { timeout: 8000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => document.querySelectorAll('#automationBody .watcher-card').length === 0, null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const gone = await win.evaluate(() => ({ empty: (document.querySelector('#automationBody .auto-empty h4') || {}).textContent || '', total: state.watchers && state.watchers.total }));
    if (gone.total !== 0 || !/Még nincs figyelt mappa/.test(gone.empty)) throw new Error('A figyelő törlése után nem az üres állapot látszik: ' + JSON.stringify(gone));
  });
  await step('automation: macro recorded from real steps, saved and replayed from the panel', async () => {
    await dismissModals();
    await backToChat();
    // A felvétel a mostani beszélgetésben folyik, és valódi fájlműveletet kell rögzítenie: TreeByte (Byte) beszélgetésbe váltunk.
    await setKind('byte');
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(700);
    const curKind = await win.evaluate(() => (state.conversation ? state.conversation.ownerType : ''));
    if (curKind !== 'agent') throw new Error('Nem TreeByte beszélgetés az aktív: ' + curKind);
    await ensurePanel('automation');
    await autoTab('macros');
    await win.locator('#automationBody [data-auto-record]').click();
    await win.waitForSelector('#macroRecName', { timeout: 8000 });
    await win.locator('#macroRecName').fill('Demó recept');
    await win.locator('#macroRecDesc').fill('A felületi teszt által felvett műveletsor.');
    await shot('77-macro-record-modal');
    await win.locator('#macroRecStart').click();
    await win.waitForFunction(() => !document.querySelector('#macroRecStart'), null, { timeout: 10000 });
    await win.waitForSelector('#automationBody .auto-rec', { timeout: 10000 });
    await win.waitForTimeout(400);
    const rec = await win.evaluate(() => ({
      title: (document.querySelector('#automationBody .auto-rec-title') || {}).textContent || '',
      sub: (document.querySelector('#automationBody .auto-rec-sub') || {}).textContent || '',
      convId: (document.querySelector('#automationBody .auto-rec') || {}).dataset?.recConv || '',
      stateRec: ((state.macros && state.macros.recordings) || []).length
    }));
    console.log('   recording started:', JSON.stringify(rec).slice(0, 300));
    if (!/Demó recept/.test(rec.title) || rec.stateRec !== 1) throw new Error('A felvétel sávja hibás: ' + JSON.stringify(rec));
    // A felvétel a mostani beszélgetésben folyik: végzünk egy valódi fájlműveletet.
    await backToChat();
    await win.locator('#composerInput').fill('Készíts egy fájlt!');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(900);
    await ensurePanel('automation');
    await autoTab('macros');
    // Frissítés a főfolyamattól: a felvett lépések száma megjelenik.
    await win.locator('#automationBody [data-auto-refresh="macros"]').click();
    await win.waitForFunction(() => { const s = document.querySelector('#automationBody .auto-rec-sub'); return !!(s && /[1-9]\d* lépés felvéve/.test(s.textContent || '')); }, null, { timeout: 10000 });
    await win.waitForTimeout(300);
    const recSub = (await win.locator('#automationBody .auto-rec-sub').innerText()).replace(/\s+/g, ' ');
    console.log('   recording progress:', recSub.slice(0, 200));
    if (!/[1-9]\d* lépés felvéve/.test(recSub)) throw new Error('A felvétel nem számolt lépést: ' + recSub);
    await shot('78-macro-recording');
    await win.locator('#automationBody [data-rec-stop]').click();
    await win.waitForSelector('#automationBody .macro-card', { timeout: 10000 });
    await win.waitForFunction(() => !document.querySelector('#automationBody .auto-rec'), null, { timeout: 8000 });
    await win.waitForTimeout(500);
    const saved = await win.evaluate(() => {
      const c = document.querySelector('#automationBody .macro-card');
      return {
        title: (c.querySelector('.auto-card-title') || {}).textContent.replace(/\s+/g, ' ').trim(),
        meta: (c.querySelector('.auto-card-meta') || {}).innerText.replace(/\s+/g, ' '),
        text: (c.querySelector('.auto-card-text') || {}).textContent || '',
        steps: [...c.querySelectorAll('.auto-step-list li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim()).slice(0, 6),
        hasRun: !!c.querySelector('[data-macro-run]'),
        macroId: c.dataset.macroId
      };
    });
    console.log('   saved macro:', JSON.stringify(saved).slice(0, 600));
    if (!/Demó recept/.test(saved.title)) throw new Error('A mentett makró neve hibás: ' + saved.title);
    if (!/[1-9]\d* lépés/.test(saved.meta)) throw new Error('A makró nem tartalmaz lépést: ' + saved.meta);
    if (!saved.steps.some((t) => /write_file/.test(t))) throw new Error('A felvett lépések között nincs write_file: ' + JSON.stringify(saved.steps));
    if (!/A felületi teszt által felvett/.test(saved.text)) throw new Error('A makró leírása hiányzik: ' + saved.text);
    if (!saved.hasRun) throw new Error('Hiányzik a Futtatás gomb.');
    await shot('79-macro-card');
    // Újrajátszás a panelről egy kattintással.
    await win.locator('#automationBody [data-macro-run]').click();
    await win.waitForFunction(() => !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(1200);
    const chat = await win.locator('#chatScroll').innerText();
    const last = await win.locator('#chatScroll .msg.assistant').last().innerText();
    console.log('   replay reply:', last.replace(/\s+/g, ' ').slice(0, 420));
    if (!/Demó recept/.test(chat)) throw new Error('A lejátszott makró beszélgetése nem a makróról szól.');
    if (!/lejátszása/.test(last)) throw new Error('A válasz nem a makró lejátszásáról szól: ' + last.slice(0, 200));
    if (!/Összegzés:\s*\d+ lépés sikeres/.test(last)) throw new Error('A lejátszás összegzése hiányzik vagy hibás: ' + last.slice(-260));
    if (/hibás/.test(last)) throw new Error('A makró lejátszása hibás lépést tartalmaz: ' + last.slice(-260));
    await shot('80-macro-replayed');
    // A makró kártyája most már mutatja, hogy futott.
    await ensurePanel('automation');
    await autoTab('macros');
    await win.waitForTimeout(400);
    const ran = await win.evaluate(() => {
      const c = document.querySelector('#automationBody .macro-card');
      return { meta: (c.querySelector('.auto-card-meta') || {}).innerText.replace(/\s+/g, ' '), open: !!c.querySelector('[data-macro-open]') };
    });
    console.log('   macro after run:', JSON.stringify(ran));
    if (!/1× futtatva/.test(ran.meta) || !ran.open) throw new Error('A makró kártyája nem jelzi a futást: ' + JSON.stringify(ran));
  });
  await step('automation: undo tab lists the snapshots and reverts the latest one', async () => {
    await dismissModals();
    await ensurePanel('automation');
    await autoTab('undo');
    await win.waitForTimeout(500);
    const list = await win.evaluate(() => ({
      cards: [...document.querySelectorAll('#automationBody .undo-card')].map((c) => ({
        id: c.dataset.undoId,
        title: (c.querySelector('.auto-card-title') || {}).textContent.replace(/\s+/g, ' ').trim(),
        badge: (c.querySelector('.auto-badge') || {}).textContent || '',
        meta: (c.querySelector('.auto-card-meta') || {}).innerText.replace(/\s+/g, ' '),
        btn: !!c.querySelector('[data-undo-revert]')
      })),
      lastBtn: (document.querySelector('#automationBody [data-undo-last]') || {}).disabled
    }));
    console.log('   undo cards:', JSON.stringify(list.cards.slice(0, 3)).slice(0, 600), '| lastBtn disabled:', list.lastBtn);
    if (!list.cards.length) throw new Error('A Visszavonás fül nem listázza a fájlműveletek pillanatképeit.');
    if (!list.cards.some((c) => /Visszavonható/.test(c.badge) && c.btn)) throw new Error('Nincs visszavonható bejegyzés a listában.');
    await shot('81-undo-list');
    const target = list.cards.find((c) => /Visszavonható/.test(c.badge));
    await win.locator(`#automationBody [data-undo-revert="${target.id}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#automationBody .undo-card[data-undo-id="${id}"]`); return !!(c && c.classList.contains('reverted')); }, target.id, { timeout: 10000 });
    await win.waitForTimeout(400);
    const after = await win.evaluate((id) => {
      const c = document.querySelector(`#automationBody .undo-card[data-undo-id="${id}"]`);
      return { badge: (c.querySelector('.auto-badge') || {}).textContent || '', text: (c.innerText || '').replace(/\s+/g, ' ').slice(0, 200), reverted: !!(state.undo && state.undo.entries || []).find((e) => e.id === id && e.reverted) };
    }, target.id);
    console.log('   reverted entry:', JSON.stringify(after).slice(0, 300));
    if (!/Visszavonva/.test(after.badge) || !after.reverted) throw new Error('A visszaállítás után a bejegyzés nem „Visszavonva”: ' + JSON.stringify(after));
    if (!/Visszavonva:/.test(after.text)) throw new Error('A visszavonás időpontja nem látszik: ' + after.text);
    await shot('82-undo-reverted');
  });
  /* ===================== 0.3.1 – az öt új funkció felületi tesztje ===================== */
  const newBitChat = async () => {
    await dismissModals(); await backToChat();
    await setKind('bit');
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(350);
    await win.evaluate(() => newConversationForSelection());
    await win.waitForFunction(() => !!document.querySelector('#planToggle'), null, { timeout: 10000 });
    await win.waitForTimeout(400);
  };
  await step('0.3.1 plan mode: composer toggle, plan card, approve → agent runs', async () => {
    await newBitChat();
    const init = await win.evaluate(() => ({ toggle: !!document.querySelector('#planToggle'), active: document.querySelector('#planToggle').classList.contains('active'), mode: state.conversation ? state.conversation.planMode : 'nincs', hint: (document.querySelector('#planToggle') || {}).title || '' }));
    console.log('   plan toggle:', JSON.stringify(init));
    if (!init.toggle) throw new Error('Nincs terv mód kapcsoló a beírómező mellett.');
    if (init.active) throw new Error('Alapállapotban (auto) a kapcsoló nem lehet aktív.');
    await win.locator('#planToggle').click();
    await win.waitForFunction(() => state.conversation && state.conversation.planMode === true, null, { timeout: 6000 });
    await win.waitForTimeout(350);
    const on = await win.evaluate(() => ({ active: document.querySelector('#planToggle').classList.contains('active'), meta: (convMetaById(state.convId) || {}).planMode }));
    if (!on.active || on.meta !== true) throw new Error('A kapcsoló bekapcsolása nem érvényesült: ' + JSON.stringify(on));
    await shot('83-plan-toggle');
    await send('Készíts egy tervet a munkáról, aztán kezdj neki.');
    await win.waitForSelector('.plan-card.pending', { timeout: 15000 });
    await win.waitForTimeout(300);
    const card = await win.evaluate(() => {
      const c = document.querySelector('.plan-card.pending');
      return { title: (c.querySelector('.plan-title') || {}).textContent, sub: (c.querySelector('.plan-sub') || {}).textContent, status: (c.querySelector('.plan-status') || {}).textContent, steps: [...c.querySelectorAll('.plan-steps li')].map((x) => (x.querySelector('.plan-step-text') || x).textContent), approve: !!c.querySelector('[data-plan-approve]'), edit: !!c.querySelector('[data-plan-edit]'), cancel: !!c.querySelector('[data-plan-cancel]'), assistant: document.querySelectorAll('#chatScroll .msg.assistant').length };
    });
    console.log('   plan card:', JSON.stringify(card).slice(0, 500));
    if (card.steps.length < 2) throw new Error('A tervkártyán nincsenek lépések.');
    if (!card.approve || !card.edit || !card.cancel) throw new Error('Hiányzik a jóváhagyás / módosítás / mégse gomb: ' + JSON.stringify(card));
    if (card.assistant !== 0) throw new Error('Jóváhagyás előtt nem szabad assistant válasznak lennie: ' + card.assistant);
    if (!/Jóváhagyásra vár/.test(card.status)) throw new Error('A terv állapota nem „Jóváhagyásra vár”: ' + card.status);
    await shot('84-plan-card');
    await win.locator('.plan-card.pending [data-plan-approve]').click();
    await win.waitForFunction(() => { const c = document.querySelector('.plan-card'); return !!(c && c.classList.contains('approved')); }, null, { timeout: 10000 });
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(800);
    const done = await win.evaluate(() => ({
      status: (document.querySelector('.plan-card .plan-status') || {}).textContent,
      note: ((document.querySelector('.plan-card .plan-note') || {}).textContent || '').replace(/\s+/g, ' '),
      buttons: document.querySelectorAll('.plan-card [data-plan-approve], .plan-card [data-plan-cancel]').length,
      assistant: [...document.querySelectorAll('#chatScroll .msg.assistant')].map((e) => (e.innerText || '').replace(/\s+/g, ' ').slice(0, 160))
    }));
    console.log('   approved:', JSON.stringify(done).slice(0, 500));
    if (!/Jóváhagyva/.test(done.status) || !/Jóváhagyva/.test(done.note)) throw new Error('A jóváhagyás után a kártya nem jelzi a jóváhagyást: ' + JSON.stringify(done));
    if (done.buttons !== 0) throw new Error('Jóváhagyás után maradtak akciógombok a tervkártyán.');
    if (!done.assistant.length || !done.assistant[done.assistant.length - 1].trim()) throw new Error('A jóváhagyás után nem jött assistant válasz.');
    await shot('85-plan-approved');
  });
  await step('0.3.1 plan mode: „Módosítom” → edited steps are saved and started', async () => {
    await newBitChat();
    await send('Készíts egy tervet a munkáról.');
    await win.waitForSelector('.plan-card.pending', { timeout: 15000 });
    await win.locator('.plan-card.pending [data-plan-edit]').click();
    await win.waitForSelector('#planEditInput', { timeout: 6000 });
    const pre = await win.evaluate(() => ({ rows: document.querySelector('#planEditInput').value.split('\n').length, note: !!document.querySelector('#planReviseNote'), editing: !!document.querySelector('.plan-card.editing') }));
    console.log('   editor:', JSON.stringify(pre));
    if (!pre.editing || !pre.note || pre.rows < 2) throw new Error('A terv szerkesztője nem megfelelő: ' + JSON.stringify(pre));
    await win.locator('#planEditInput').fill('Első lépés: adatok begyűjtése\n2. Második lépés: táblázat készítése\n- Harmadik lépés: összefoglaló írása');
    await shot('86-plan-edit');
    await win.locator('[data-plan-save]').click();
    await win.waitForFunction(() => { const c = document.querySelector('.plan-card'); return !!(c && c.classList.contains('approved')); }, null, { timeout: 10000 });
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 25000 });
    await win.waitForTimeout(700);
    const res = await win.evaluate(() => ({ steps: [...document.querySelectorAll('.plan-card .plan-steps li')].map((x) => (x.querySelector('.plan-step-text') || x).textContent), sub: (document.querySelector('.plan-card .plan-sub') || {}).textContent, status: (document.querySelector('.plan-card .plan-status') || {}).textContent, editOpen: !!document.querySelector('#planEditInput') }));
    console.log('   edited plan:', JSON.stringify(res).slice(0, 400));
    if (JSON.stringify(res.steps) !== JSON.stringify(['Első lépés: adatok begyűjtése', 'Második lépés: táblázat készítése', 'Harmadik lépés: összefoglaló írása'])) throw new Error('A módosított lépések nem mentődtek: ' + JSON.stringify(res.steps));
    if (!/3 lépés/.test(res.sub)) throw new Error('A kártya alcíme nem 3 lépést mutat: ' + res.sub);
    if (res.status !== 'Jóváhagyva' || res.editOpen) throw new Error('A szerkesztő nem záródott le / a terv nem indult: ' + JSON.stringify(res));
    await shot('87-plan-edited-started');
  });
  await step('0.3.1 plan mode: „Kérek új tervet” then „Mégse”', async () => {
    await newBitChat();
    await send('Készíts egy tervet a munkáról.');
    await win.waitForSelector('.plan-card.pending', { timeout: 15000 });
    await win.locator('.plan-card.pending [data-plan-edit]').click();
    await win.waitForSelector('#planReviseNote', { timeout: 6000 });
    await win.locator('#planReviseNote').fill('előbb nézd meg a weboldalt');
    await win.locator('[data-plan-revise]').click();
    await win.waitForFunction(() => document.querySelectorAll('.plan-card').length >= 2, null, { timeout: 15000 });
    await win.waitForTimeout(500);
    const rev = await win.evaluate(() => ({ cards: [...document.querySelectorAll('.plan-card')].map((c) => ({ status: (c.querySelector('.plan-status') || {}).textContent, steps: [...c.querySelectorAll('.plan-steps li')].map((x) => (x.querySelector('.plan-step-text') || x).textContent) })) }));
    console.log('   revised:', JSON.stringify(rev).slice(0, 600));
    if (rev.cards.length !== 2) throw new Error('Az új terv nem külön kártyaként jelent meg: ' + rev.cards.length);
    if (rev.cards[0].status !== 'Elavult') throw new Error('A régi terv nem „Elavult”: ' + rev.cards[0].status);
    if (rev.cards[1].status !== 'Jóváhagyásra vár') throw new Error('Az új terv nem vár jóváhagyásra: ' + rev.cards[1].status);
    if (!rev.cards[1].steps.some((s) => s.includes('weboldalt'))) throw new Error('Az új terv nem vette figyelembe a megjegyzést: ' + JSON.stringify(rev.cards[1].steps));
    await shot('88-plan-revised');
    await win.locator('.plan-card.pending [data-plan-cancel]').click();
    await win.waitForFunction(() => !!document.querySelector('.plan-card.cancelled'), null, { timeout: 8000 });
    await win.waitForTimeout(600);
    const canc = await win.evaluate(() => ({ cancelled: document.querySelectorAll('.plan-card.cancelled').length, note: ((document.querySelector('.plan-card.cancelled .plan-note') || {}).textContent || '').replace(/\s+/g, ' '), assistant: document.querySelectorAll('#chatScroll .msg.assistant').length, pending: document.querySelectorAll('.plan-card.pending').length }));
    console.log('   cancelled:', JSON.stringify(canc));
    if (canc.cancelled !== 1 || canc.pending !== 0) throw new Error('A „Mégse” nem zárta le a tervet: ' + JSON.stringify(canc));
    if (!/Elvetve/.test(canc.note)) throw new Error('Az elvetett terv megjegyzése hiányzik: ' + canc.note);
    if (canc.assistant !== 0) throw new Error('Elvetett terv után nem szabad munkának indulnia.');
    await shot('89-plan-cancelled');
  });
  await step('0.3.1 settings → Behavior tab: plan mode, notifications, monthly budget → topbar pill', async () => {
    await dismissModals();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="behavior"]').click();
    await win.waitForSelector('#setBudgetLimit', { timeout: 8000 });
    await win.waitForTimeout(300);
    const form = await win.evaluate(() => ({
      planMode: !!document.querySelector('#setPlanMode'), options: [...document.querySelectorAll('#setPlanMode option')].map((o) => o.value),
      notif: !!document.querySelector('#setNotifEnabled'), sound: !!document.querySelector('#setNotifSound'), limit: !!document.querySelector('#setBudgetLimit'),
      box: !!document.querySelector('.budget-box'), table: !!document.querySelector('.budget-table'), rows: [...document.querySelectorAll('.budget-table tbody tr')].map((r) => r.innerText.replace(/\s+/g, ' ')),
      note: ((document.querySelector('.budget-note') || {}).textContent || '').replace(/\s+/g, ' ')
    }));
    console.log('   behavior form:', JSON.stringify(form).slice(0, 600));
    if (!form.planMode || !form.notif || !form.sound || !form.limit || !form.box || !form.table) throw new Error('Hiányos a Viselkedés fül: ' + JSON.stringify(form));
    if (JSON.stringify(form.options) !== JSON.stringify(['auto', 'always', 'off'])) throw new Error('A terv mód opciói nem auto/always/off: ' + JSON.stringify(form.options));
    if (!form.rows.length) throw new Error('A havi bontás táblázata üres.');
    await win.locator('#setPlanMode').selectOption('always');
    await win.locator('#setBudgetLimit').fill('5');
    // Az értesítés kapcsoló kikapcsolása és visszakapcsolása (a rejtett checkbox-ot a címkéjén keresztül váltjuk).
    await win.evaluate(() => document.querySelector('#setNotifEnabled').click());
    await win.waitForTimeout(150);
    const off = await win.evaluate(() => ({ enabled: document.querySelector('#setNotifEnabled').checked, soundDisabled: document.querySelector('#setNotifSound').disabled }));
    console.log('   notif off:', JSON.stringify(off));
    if (off.enabled !== false) throw new Error('Az értesítés kapcsoló nem kapcsolható ki.');
    await win.evaluate(() => document.querySelector('#setNotifEnabled').click());
    await win.waitForTimeout(150);
    const onAgain = await win.evaluate(() => document.querySelector('#setNotifEnabled').checked);
    if (onAgain !== true) throw new Error('Az értesítés kapcsoló nem kapcsolható vissza.');
    await shot('90-settings-behavior');
    await win.locator('#settingsSaveBtn').click();
    await win.waitForFunction(() => !document.querySelector('#settingsPanel'), null, { timeout: 10000 });
    await win.waitForTimeout(900);
    const st = await win.evaluate(() => ({ planMode: state.settings.planMode, notif: state.settings.notifications, budget: state.budget ? { limitUsd: state.budget.limitUsd, level: state.budget.level, pct: state.budget.pct, month: state.budget.month, byMonth: (state.budget.byMonth || []).length } : null, pill: ((document.querySelector('#budgetPill') || {}).textContent || '').trim(), pillClass: (document.querySelector('#budgetPill') || {}).className || '' }));
    console.log('   saved behavior:', JSON.stringify(st).slice(0, 500));
    if (st.planMode !== 'always') throw new Error('A terv mód beállítás nem mentődött: ' + st.planMode);
    if (!st.notif || st.notif.enabled !== true || st.notif.sound !== true) throw new Error('Az értesítés beállítások nem mentődtek: ' + JSON.stringify(st.notif));
    if (!st.budget || st.budget.limitUsd !== 5) throw new Error('A havi limit nem mentődött: ' + JSON.stringify(st.budget));
    if (!st.pill) throw new Error('A fejlécben nem jelent meg a költségkeret jelző.');
    if (!/budget-pill/.test(st.pillClass) || !/%/.test(st.pill)) throw new Error('A keret jelző formátuma hibás: ' + JSON.stringify(st.pillClass) + ' ' + st.pill);
    await tbClick('#budgetPill');
    await win.waitForSelector('#setBudgetLimit', { timeout: 8000 });
    const tabActive = await win.evaluate(() => ({ cls: (document.querySelector('#settingsNav [data-settings-tab="behavior"]') || {}).className || '', limit: (document.querySelector('#setBudgetLimit') || {}).value }));
    console.log('   pill click → settings:', JSON.stringify(tabActive));
    if (!/active/.test(tabActive.cls) || String(tabActive.limit) !== '5') throw new Error('A keret jelzőre kattintva nem a Viselkedés fül nyílik a limittel: ' + JSON.stringify(tabActive));
    await shot('91-budget-pill-settings');
    await dismissModals();
    await win.waitForTimeout(300);
  });
  await step('0.3.1 topbar: the new buttons (search, budget pill, image export) do not overlap', async () => {
    await dismissModals(); await backToChat();
    await win.waitForTimeout(300);
    const rects = await win.evaluate(() => {
      const els = [...document.querySelectorAll('.topbar-right > *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; });
      return els.map((e) => { const r = e.getBoundingClientRect(); return { id: e.id || e.className || e.tagName, x: Math.round(r.x), r: Math.round(r.right), y: Math.round(r.y), w: Math.round(r.width) }; });
    });
    console.log('   topbar-right:', JSON.stringify(rects).slice(0, 800));
    for (let i = 1; i < rects.length; i++) {
      if (rects[i].x < rects[i - 1].r - 1) throw new Error(`A fejléc gombjai átfedik egymást: ${rects[i - 1].id} (jobb széle ${rects[i - 1].r}) és ${rects[i].id} (bal széle ${rects[i].x})`);
    }
    const overflow = await win.evaluate(() => { const el = document.querySelector('.topbar-right'); return el ? { sw: el.scrollWidth, cw: el.clientWidth, hasSearch: !!document.querySelector('#globalSearchBtn'), hasExport: !!document.querySelector('#exportImgBtn'), hasPill: !!document.querySelector('#budgetPill') } : null; });
    console.log('   topbar overflow:', JSON.stringify(overflow));
    if (!overflow || !overflow.hasSearch || !overflow.hasExport || !overflow.hasPill) throw new Error('Hiányzik a fejléc új gombja (kereső / kép export / keret jelző): ' + JSON.stringify(overflow));
    if (overflow.sw > overflow.cw + 2) throw new Error('A fejléc jobb oldala túlcsordul: ' + JSON.stringify(overflow));
    await shot('92-topbar');
  });
  await step('0.3.1 global search (Ctrl+K): message hit → jumps to the conversation and flashes the message', async () => {
    await dismissModals(); await backToChat();
    // Egy ismert, egyedi szövegű beszélgetés a kereséshez.
    await newBitChat();
    await win.evaluate(() => document.querySelector('#planToggle').click());
    await win.waitForFunction(() => state.conversation && state.conversation.planMode === false, null, { timeout: 6000 });
    await win.waitForTimeout(300);
    const needle = 'Zebrapapagáj-különlegesség';
    await send(`Mesélj röviden a ${needle} nevű kitalált fogalomról.`);
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    const targetConv = await win.evaluate(() => state.convId);
    // Egy másik beszélgetésbe megyünk, hogy a keresés tényleg odaugorjon.
    await newBitChat();
    if ((await win.evaluate(() => state.convId)) === targetConv) throw new Error('Nem sikerült másik beszélgetésbe lépni.');
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteInput', { timeout: 6000 });
    await win.locator('#paletteInput').fill(needle.slice(0, 12));
    await win.waitForFunction(() => { const g = document.querySelector('#paletteGlobalInfo'); const items = document.querySelectorAll('#paletteList .palette-item').length; return !!(g && /Mindenhol:/.test(g.textContent) && items > 0); }, null, { timeout: 15000 });
    const info = await win.evaluate(() => ({ info: (document.querySelector('#paletteGlobalInfo') || {}).textContent, items: [...document.querySelectorAll('#paletteList .palette-item')].map((b) => ({ title: (b.querySelector('.palette-item-title') || {}).textContent, sub: ((b.querySelector('.palette-item-sub') || {}).textContent || '').slice(0, 80), hint: (b.querySelector('.palette-item-hint') || {}).textContent, group: (b.closest('.palette-group') || {}).textContent ? '' : '' })) }));
    console.log('   search info:', JSON.stringify(info).slice(0, 700));
    if (!/üzenet/.test(info.info)) throw new Error('A kereső összesítője nem mutat üzenet találatot: ' + info.info);
    const hit = info.items.findIndex((i) => /Zebrapapagáj/.test(i.sub) || /Ugrás/.test(i.hint || ''));
    if (hit < 0) throw new Error('Nincs üzenet találat a listában: ' + JSON.stringify(info.items).slice(0, 400));
    await shot('93-global-search-message');
    await win.locator(`#paletteList .palette-item[data-palette-idx="${hit}"]`).click();
    await win.waitForFunction((id) => state.convId === id, targetConv, { timeout: 10000 });
    await win.waitForSelector('#chatScroll .msg.msg-flash', { timeout: 8000 });
    const flash = await win.evaluate(() => { const el = document.querySelector('#chatScroll .msg.msg-flash'); return { text: (el.innerText || '').replace(/\s+/g, ' ').slice(0, 140), paletteOpen: !!document.querySelector('#paletteInput') }; });
    console.log('   flashed:', JSON.stringify(flash));
    if (!/Zebrapapagáj/.test(flash.text)) throw new Error('A kiemelt üzenet nem a találat: ' + flash.text);
    if (flash.paletteOpen) throw new Error('A kereső nem záródott be ugrás után.');
    await shot('94-global-search-jumped');
  });
  await step('0.3.1 global search: note hit opens the note panel, file-name hit opens the workspace file', async () => {
    await dismissModals(); await backToChat();
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteInput', { timeout: 6000 });
    await win.locator('#paletteInput').fill('Teszt jegyzet');
    await win.waitForFunction(() => { const g = document.querySelector('#paletteGlobalInfo'); return !!(g && /Mindenhol:/.test(g.textContent)); }, null, { timeout: 15000 });
    await win.waitForTimeout(400);
    const noteItem = await win.evaluate(() => { const b = [...document.querySelectorAll('#paletteList .palette-item')].find((x) => /Megnyitás|Jegyzet/.test(((x.querySelector('.palette-item-hint') || {}).textContent || '')) && /Teszt jegyzet/.test(((x.querySelector('.palette-item-title') || {}).textContent || ''))); return b ? b.dataset.paletteIdx : null; });
    console.log('   note palette item:', noteItem);
    if (noteItem === null) throw new Error('A kereső nem találta a „Teszt jegyzet” jegyzetet.');
    await shot('95-global-search-note');
    await win.locator(`#paletteList .palette-item[data-palette-idx="${noteItem}"]`).click();
    await win.waitForFunction(() => { const t = document.querySelector('#noteTitleInput'); return !!(t && t.value === 'Teszt jegyzet' && state.panel && state.panel.open); }, null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const noteOpen = await win.evaluate(() => ({ panel: state.panel.tab, title: document.querySelector('#noteTitleInput').value, body: (document.querySelector('#noteEditor') || {}).innerText || '' }));
    console.log('   note opened:', JSON.stringify({ panel: noteOpen.panel, title: noteOpen.title }));
    if (noteOpen.panel !== 'notes') throw new Error('A jegyzet találat nem a jegyzetpanelt nyitotta: ' + noteOpen.panel);
    await shot('96-global-search-note-open');
    // Fájlnév-találat: a demó fájl (demo/udvozlo.md) a munkaterületen.
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteInput', { timeout: 6000 });
    await win.locator('#paletteInput').fill('udvozlo');
    await win.waitForFunction(() => { const g = document.querySelector('#paletteGlobalInfo'); return !!(g && /Mindenhol:/.test(g.textContent)); }, null, { timeout: 15000 });
    await win.waitForTimeout(400);
    const fileInfo = await win.evaluate(() => ({ info: (document.querySelector('#paletteGlobalInfo') || {}).textContent, items: [...document.querySelectorAll('#paletteList .palette-item')].map((b) => ({ idx: b.dataset.paletteIdx, title: (b.querySelector('.palette-item-title') || {}).textContent, sub: ((b.querySelector('.palette-item-sub') || {}).textContent || '').slice(0, 70), hint: (b.querySelector('.palette-item-hint') || {}).textContent })) }));
    console.log('   file search:', JSON.stringify(fileInfo).slice(0, 700));
    if (!/fájl/.test(fileInfo.info)) throw new Error('A kereső összesítője nem mutat fájl találatot: ' + fileInfo.info);
    const fileHit = fileInfo.items.find((i) => /udvozlo\.md/.test(i.title || '') && /Megnyitás/.test(i.hint || ''));
    if (!fileHit) throw new Error('Nincs fájl találat az „udvozlo” névre: ' + JSON.stringify(fileInfo.items).slice(0, 500));
    await win.locator(`#paletteList .palette-item[data-palette-idx="${fileHit.idx}"]`).click();
    await win.waitForFunction(() => state.panel && state.panel.open, null, { timeout: 8000 });
    await win.waitForTimeout(700);
    const filesPanel = await win.evaluate(() => ({ tab: state.panel.tab, text: (document.querySelector('#filesBody') || document.querySelector('[data-panel-view="files"]') || {}).innerText || '' }));
    console.log('   files panel:', JSON.stringify({ tab: filesPanel.tab, has: /udvozlo/.test(filesPanel.text) }).slice(0, 300));
    if (filesPanel.tab !== 'files' || !/udvozlo/.test(filesPanel.text)) throw new Error('A fájl találat nem a fájlok panelen nyitotta meg a fájlt: ' + JSON.stringify({ tab: filesPanel.tab }).slice(0, 200));
    await shot('97-global-search-file');
    await backToChat();
  });
  await step('0.3.1 branch from a message: new „– ág” conversation with the part up to the message, original kept', async () => {
    await dismissModals(); await backToChat();
    await setKind('bit');
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(350);
    await win.evaluate(() => newConversationForSelection());
    await win.waitForSelector('#planToggle', { timeout: 8000 });
    await win.evaluate(() => { if (state.conversation && state.conversation.planMode !== false) document.querySelector('#planToggle').click(); });
    await win.waitForTimeout(400);
    await send('Írj egy rövid verset a fáról.');
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await send('Folytasd még egy versszakkal.');
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 1 && !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(600);
    const before = await win.evaluate(() => ({ convId: state.convId, count: state.conversation.messages.length, ids: state.conversation.messages.map((m) => m.id), title: state.conversation.title, convs: state.conversations.length }));
    console.log('   source conv:', JSON.stringify({ count: before.count, title: before.title, convs: before.convs }));
    if (before.count < 4) throw new Error('A forrásbeszélgetésben nincs elég üzenet az elágazáshoz: ' + before.count);
    const firstUser = before.ids[0];
    await shot('98-branch-before');
    await win.locator(`[data-branch-msg="${firstUser}"]`).click();
    await win.waitForFunction((old) => state.convId !== old, before.convId, { timeout: 10000 });
    await win.waitForFunction(() => { const t = (document.querySelector('#convSelect') || {}).selectedOptions; return !!(t && t[0] && / – ág$/.test(t[0].textContent || '')); }, null, { timeout: 8000 });
    await win.waitForTimeout(700);
    const after = await win.evaluate(() => ({ convId: state.convId, title: state.conversation.title, count: state.conversation.messages.length, ids: state.conversation.messages.map((m) => m.id), branchedFrom: state.conversation.branchedFrom || null, convs: state.conversations.length, sourceStillThere: state.conversations.some((c) => c.id === (state.conversation.branchedFrom || {}).conversationId), meta: convMetaById(state.convId) || null }));
    console.log('   branch conv:', JSON.stringify({ title: after.title, count: after.count, convs: after.convs, branchedFrom: after.branchedFrom }).slice(0, 400));
    if (!/ – ág$/.test(after.title || '')) throw new Error('Az új ág címe nem „– ág” utótagú: ' + after.title);
    if (after.count !== 1) throw new Error('Az ág az első üzenettől indult, egy üzenetet kell tartalmaznia: ' + after.count);
    if (after.ids[0] === firstUser) throw new Error('Az ág üzenete nem kapott új azonosítót.');
    if (!after.branchedFrom || after.branchedFrom.conversationId !== before.convId || after.branchedFrom.messageId !== firstUser) throw new Error('Az ág származása nincs mentve: ' + JSON.stringify(after.branchedFrom));
    if (!after.sourceStillThere) throw new Error('Az eredeti beszélgetés nem maradt meg.');
    if (!(after.meta && after.meta.branchedFrom)) throw new Error('A beszélgetéslistában (meta) nincs ott az ág eredete.');
    await shot('99-branch-new');
    // Az eredeti megnyitása: változatlan (az összes üzenet a helyén).
    await win.evaluate((id) => openConversation(id), before.convId);
    await win.waitForFunction((id) => state.convId === id && state.conversation && state.conversation.messages.length >= 4, before.convId, { timeout: 8000 });
    const orig = await win.evaluate(() => ({ count: state.conversation.messages.length, title: state.conversation.title }));
    console.log('   original after branch:', JSON.stringify(orig));
    if (orig.count !== before.count || orig.title !== before.title) throw new Error('Az elágazás megváltoztatta az eredeti beszélgetést: ' + JSON.stringify(orig));
    await shot('100-branch-original');
  });
  await step('0.3.1 export as PNG: whole conversation and a single message (saved to disk)', async () => {
    await dismissModals(); await backToChat();
    const exportDir = process.env.TREEAI_UITEST_EXPORT_DIR;
    if (!exportDir) throw new Error('A TREEAI_UITEST_EXPORT_DIR nincs beállítva a teszthez.');
    const listPng = () => (fs.existsSync(exportDir) ? fs.readdirSync(exportDir).filter((f) => /\.png$/i.test(f)) : []).map((f) => ({ f, size: fs.statSync(exportDir + '/' + f).size }));
    const beforeFiles = listPng();
    const title = await win.evaluate(() => state.conversation.title || '');
    await tbClick('#exportImgBtn');
    let afterFiles = beforeFiles;
    for (let i = 0; i < 60 && afterFiles.length <= beforeFiles.length; i++) { await win.waitForTimeout(300); afterFiles = listPng(); }
    console.log('   exported files:', JSON.stringify(afterFiles).slice(0, 400), '| title:', title);
    if (afterFiles.length <= beforeFiles.length) throw new Error('A beszélgetés képként mentése nem hozott létre PNG fájlt a tesztmappában.');
    const fresh = afterFiles.find((x) => !beforeFiles.some((b) => b.f === x.f));
    if (!fresh || fresh.size < 5000) throw new Error('A mentett kép túl kicsi vagy hiányzik: ' + JSON.stringify(fresh));
    const buf = fs.readFileSync(exportDir + '/' + fresh.f);
    if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) throw new Error('A mentett fájl nem PNG (rossz aláírás).');
    const w = buf.readUInt32BE(16); const h = buf.readUInt32BE(20);
    console.log('   png:', fresh.f, 'size:', fresh.size, 'dims:', w + 'x' + h);
    if (w < 900 || h < 200) throw new Error('A kép mérete nem megfelelő: ' + w + 'x' + h);
    await win.waitForTimeout(400);
    await shot('101-export-conversation');
    // Egyetlen üzenet exportja a fejléc sora alatti „Képként” gombbal.
    const beforeMsg = listPng();
    const msgId = await win.evaluate(() => { const m = document.querySelector('#chatScroll .msg.assistant, #chatScroll .msg.user'); return m ? m.dataset.msgId : null; });
    if (!msgId) throw new Error('Nincs exportálható üzenet a chatben.');
    await win.locator(`[data-export-msg="${msgId}"]`).click({ force: true });
    let afterMsg = beforeMsg;
    for (let i = 0; i < 60 && afterMsg.length <= beforeMsg.length; i++) { await win.waitForTimeout(300); afterMsg = listPng(); }
    const freshMsg = afterMsg.find((x) => !beforeMsg.some((b) => b.f === x.f));
    console.log('   message png:', JSON.stringify(freshMsg || null));
    if (!freshMsg || freshMsg.size < 3000) throw new Error('Az egy üzenet képként mentése nem hozott létre PNG fájlt.');
    const buf2 = fs.readFileSync(exportDir + '/' + freshMsg.f);
    if (!(buf2[0] === 0x89 && buf2[1] === 0x50)) throw new Error('Az üzenet képe nem PNG.');
    await win.waitForTimeout(300);
    await shot('102-export-message');
  });
  /* ------------------- 0.3.1 megosztás / továbbítás: Bit és minden Byte címzettként ------------------- */
  await step('0.3.1 share: „Továbbítás” → recipients include Bit and every Byte; sending opens the agent conversation and it replies', async () => {
    await dismissModals(); await backToChat();
    await newBitChat();
    await win.evaluate(() => { if (state.conversation && state.conversation.planMode !== false) document.querySelector('#planToggle').click(); });
    await win.waitForFunction(() => state.conversation && state.conversation.planMode === false, null, { timeout: 8000 });
    await win.waitForTimeout(300);
    const sharedText = 'Megosztott üzenet: a Zebrapapagáj-jelentés rövid összefoglalója.';
    await send(sharedText);
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(400);
    const srcConv = await win.evaluate(() => state.convId);
    const shareBtns = win.locator('#chatScroll .msg.user [data-share-msg]');
    if ((await shareBtns.count()) < 1) throw new Error('A saját üzenetnél nincs „Továbbítás” gomb.');
    await shareBtns.last().click();
    await win.waitForSelector('#shareText', { timeout: 8000 });
    await win.waitForTimeout(500);
    const info = await win.evaluate(() => {
      const persons = [...document.querySelectorAll('.share-person')].map((p) => ({ key: p.dataset.sharePerson, name: ((p.querySelector('.share-person-name') || {}).textContent || '').replace(/\s+/g, ' ').trim(), badge: ((p.querySelector('.share-badge') || {}).textContent || '').trim(), cls: (p.querySelector('.share-badge') || {}).className || '' }));
      return { title: (document.querySelector('#modalRoot .modal h2') || {}).textContent, text: (document.querySelector('#shareText') || {}).value || '', persons, agents: state.agents.map((a) => ({ id: a.id, kind: a.kind })), sendDisabled: !!document.querySelector('#shareSendBtn').disabled };
    });
    console.log('   share persons:', JSON.stringify(info.persons).slice(0, 700));
    if (!/Megosztás/.test(info.title || '')) throw new Error('Nem a megosztás ablak nyílt meg: ' + info.title);
    if (info.text.indexOf('Zebrapapagáj-jelentés') < 0) throw new Error('A megosztás ablaka nem a kiválasztott üzenetet tartalmazza: ' + info.text.slice(0, 120));
    const keys = info.persons.map((p) => p.key);
    if (!keys.includes('agent:bit')) throw new Error('A címzettek között nincs ott a Bit: ' + JSON.stringify(keys));
    const bytes = info.agents.filter((a) => a.kind === 'byte').map((a) => 'agent:' + a.id);
    if (!bytes.length) throw new Error('Nincs TreeByte ügynök a tesztállapotban.');
    const missing = bytes.filter((k) => !keys.includes(k));
    if (missing.length) throw new Error('A címzettek között nem szerepel minden Byte ügynök: ' + JSON.stringify(missing));
    const bitP = info.persons.find((p) => p.key === 'agent:bit');
    if (!/TreeBit/.test(bitP.badge) || !/kind-bit/.test(bitP.cls)) throw new Error('A Bit megjelölése hibás: ' + JSON.stringify(bitP));
    const byteP = info.persons.find((p) => p.key === bytes[0]);
    if (!/TreeByte/.test(byteP.badge) || !/kind-byte/.test(byteP.cls)) throw new Error('A Byte megjelölése hibás: ' + JSON.stringify(byteP));
    if (!info.sendDisabled) throw new Error('Címzett nélkül a „Megosztás” gomb nem lehet aktív.');
    await shot('103-share-modal');
    await win.locator('.share-person[data-share-person="agent:bit"] [data-share-target]').click();
    await win.waitForTimeout(250);
    await win.locator(`.share-person[data-share-person="${bytes[0]}"] [data-share-target]`).click();
    await win.waitForTimeout(250);
    const sel = await win.evaluate(() => ({ info: (document.querySelector('#shareSendInfo') || {}).textContent, sel: [...document.querySelectorAll('.share-person.selected')].map((p) => p.dataset.sharePerson), convSelects: document.querySelectorAll('[data-share-conv]').length, disabled: document.querySelector('#shareSendBtn').disabled }));
    console.log('   share selection:', JSON.stringify(sel));
    if (sel.sel.length !== 2 || sel.disabled) throw new Error('A két címzett kiválasztása nem működik: ' + JSON.stringify(sel));
    if (sel.convSelects !== 2) throw new Error('A kiválasztott személyeknél nincs „Hová kerüljön?” választó.');
    await shot('104-share-selected');
    await win.locator('#shareSendBtn').click();
    await win.waitForFunction(() => !document.querySelector('#shareText'), null, { timeout: 15000 });
    await win.waitForFunction((id) => state.convId && state.convId !== id, srcConv, { timeout: 10000 });
    await win.waitForFunction(() => document.querySelectorAll('#chatScroll .msg.assistant').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 20000 });
    await win.waitForTimeout(800);
    const after = await win.evaluate((srcId) => {
      const conv = state.conversation || {};
      const msgs = conv.messages || [];
      const user = msgs.find((m) => m.role === 'user' && /Zebrapapagáj/.test(m.content || ''));
      const bitConvs = state.conversations.filter((c) => c.ownerType === 'agent' && c.ownerId === 'bit').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const assistants = msgs.filter((m) => m.role === 'assistant');
      return { convId: state.convId, owner: { type: state.selection.type, id: state.selection.id }, title: conv.title, shared: user ? user.shared || null : null, userFound: !!user, assistant: assistants.length, assistantText: assistants.length ? String(assistants[assistants.length - 1].content || '').slice(0, 120) : '', bitConvs: bitConvs.length, newestBitTitle: (bitConvs[0] || {}).title, srcStillThere: state.conversations.some((c) => c.id === srcId) };
    }, srcConv);
    console.log('   shared conversation:', JSON.stringify(after).slice(0, 700));
    if (after.owner.id !== 'bit') throw new Error('A megosztás után nem a Bit beszélgetése nyílt meg: ' + JSON.stringify(after.owner));
    if (!after.userFound || !after.shared) throw new Error('A megosztott üzenet nem került a Bit beszélgetésébe.');
    if (!/^Megosztva: /.test(after.title || '')) throw new Error('Az új megosztott beszélgetés címe nem „Megosztva: …”: ' + after.title);
    if (after.assistant < 1) throw new Error('A Bit nem válaszolt a megosztott tartalomra.');
    if (!after.srcStillThere) throw new Error('A forrás beszélgetés eltűnt a megosztás után.');
    await shot('105-share-sent');
    // A második címzett (a Byte ügynök) is megkapta: a beszélgetéslistájában ott van a „Megosztva: …” beszélgetés.
    const byteGot = await win.evaluate((bkey) => {
      const id = bkey.slice(6);
      const c = state.conversations.filter((x) => x.ownerType === 'agent' && x.ownerId === id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      return c ? { id: c.id, title: c.title, preview: c.preview || '', msgs: c.messageCount || 0 } : null;
    }, bytes[0]);
    console.log('   byte recipient conversation:', JSON.stringify(byteGot));
    if (!byteGot || !/^Megosztva: /.test(byteGot.title || '')) throw new Error('A Byte ügynök nem kapott megosztott beszélgetést: ' + JSON.stringify(byteGot));
  });
  await step('0.3.1 share: note „Megosztás” button and the Ctrl+K command open the share dialog', async () => {
    await dismissModals(); await backToChat();
    await ensurePanel('notes');
    await win.waitForSelector('#noteNewBtn', { timeout: 8000 });
    await win.locator('#noteNewBtn').click();
    await win.waitForSelector('#noteTitleInput');
    await win.locator('#noteTitleInput').fill('Megosztható jegyzet');
    await win.waitForTimeout(300);
    await win.locator('#noteEditor').click();
    await win.keyboard.type('Fontos jegyzet a megosztáshoz.');
    await win.waitForTimeout(700);
    await win.locator('#noteShareBtn').click();
    await win.waitForSelector('#shareText', { timeout: 8000 });
    await win.waitForTimeout(500);
    const noteShare = await win.evaluate(() => ({ title: (document.querySelector('#modalRoot .modal h2') || {}).textContent, text: (document.querySelector('#shareText') || {}).value || '', from: (document.querySelector('#shareBody .share-from') || {}).textContent || '', persons: document.querySelectorAll('.share-person').length }));
    console.log('   note share:', JSON.stringify(noteShare).slice(0, 400));
    if (noteShare.text.indexOf('# Megosztható jegyzet') !== 0) throw new Error('A jegyzet megosztása nem a jegyzet Markdown tartalmával nyílt: ' + noteShare.text.slice(0, 120));
    if (!/Megosztható jegyzet/.test(noteShare.from)) throw new Error('A megosztás ablaka nem jelzi, hogy jegyzetről van szó: ' + noteShare.from);
    if (noteShare.persons < 2) throw new Error('A jegyzet megosztásánál sincs ott a Bit és a Byte.');
    await shot('106-share-note');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForFunction(() => !document.querySelector('#shareText'), null, { timeout: 6000 });
    await backToChat();
    await win.keyboard.press('Control+k');
    await win.waitForSelector('#paletteInput', { timeout: 6000 });
    await win.locator('#paletteInput').fill('megoszt');
    await win.waitForFunction(() => [...document.querySelectorAll('#paletteList .palette-item')].some((b) => /Megosztás vagy továbbítás/.test(b.textContent || '')), null, { timeout: 8000 });
    // A globális találatok kb. 170 ms + IPC után érkeznek és a lista elé kerülnek: megvárjuk, hogy a lista megállapodjon,
    // majd a szövege szerint kattintunk (nem fix indexre, ami a találatok megérkezésekor elcsúszhat).
    await win.waitForFunction(() => { const g = document.querySelector('#paletteGlobalInfo'); return !!(g && /Mindenhol:/.test(g.textContent)); }, null, { timeout: 15000 });
    await win.waitForTimeout(350);
    await win.locator('#paletteList .palette-item', { hasText: 'Megosztás vagy továbbítás' }).first().click();
    await win.waitForSelector('#shareText', { timeout: 8000 });
    await win.waitForTimeout(400);
    const cmdShare = await win.evaluate(() => ({ title: (document.querySelector('#modalRoot .modal h2') || {}).textContent, persons: document.querySelectorAll('.share-person').length, disabled: document.querySelector('#shareSendBtn').disabled, text: (document.querySelector('#shareText') || {}).value }));
    console.log('   palette share:', JSON.stringify(cmdShare).slice(0, 300));
    if (!/Megosztás/.test(cmdShare.title || '')) throw new Error('A Ctrl+K „Megosztás” parancs nem a megosztás ablakot nyitotta: ' + cmdShare.title);
    if (cmdShare.persons < 2) throw new Error('A Ctrl+K-ból nyitott megosztásnál nincs címzett.');
    if (!cmdShare.disabled) throw new Error('Üres tartalommal a „Megosztás” gomb nem lehet aktív.');
    await shot('107-share-palette');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  /* ===================== 0.3.2 – Távoli elérés (telefon) felületi teszt ===================== */
  const rmt = { base: '', token: '', convId: '', code: '', qr: '', port: 0 };
  const rmtFetch = async (p, opt = {}) => {
    const res = await fetch(rmt.base + p, opt);
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    return { status: res.status, body };
  };
  await step('0.3.2 remote: a Távoli panel megnyílik, alapból kikapcsolva', async () => {
    await ensurePanel('remote');
    await win.waitForSelector('.rm-shell', { timeout: 8000 });
    await win.waitForFunction(() => /Távoli elérés/.test((document.querySelector('.rm-title') || {}).textContent || '') && !!document.querySelector('#rmEnabled'), null, { timeout: 10000 });
    await win.waitForTimeout(500);
    const off = await win.evaluate(() => ({
      checked: !!(document.querySelector('#rmEnabled') || {}).checked,
      intro: /most ki van kapcsolva/.test((document.querySelector('#rmBody') || {}).innerText || ''),
      btn: !!document.querySelector('[data-rm="enable"]'),
      title: (document.querySelector('.rm-title') || {}).textContent
    }));
    console.log('   remote off:', JSON.stringify(off));
    if (off.checked) throw new Error('A távoli elérés alapból be lenne kapcsolva.');
    if (!off.intro || !off.btn) throw new Error('Kikapcsolt állapotban hiányzik a magyarázó kártya vagy a bekapcsoló gomb.');
    await shot('108-remote-off');
  });
  await step('0.3.2 remote: bekapcsolás → fut a szerver, látszik a cím, a 6 jegyű kód és a QR', async () => {
    await win.locator('.rm-toggle').click();
    await win.waitForFunction(() => !!document.querySelector('.rm-qr svg path') && document.querySelectorAll('.rm-digit').length === 6 && document.querySelectorAll('.rm-url code').length >= 1, null, { timeout: 20000 });
    await win.waitForTimeout(700);
    const info = await win.evaluate(() => ({
      digits: [...document.querySelectorAll('.rm-digit')].map((d) => d.textContent).join(''),
      urls: [...document.querySelectorAll('.rm-url code')].map((c) => c.textContent),
      qrLen: (document.querySelector('.rm-qr svg path') || { getAttribute: () => '' }).getAttribute('d').length,
      badges: [...document.querySelectorAll('.rm-badge')].map((b) => b.textContent),
      count: (document.querySelector('#rmCount') || {}).textContent,
      devices: document.querySelectorAll('.rm-device').length,
      hasPort: !!document.querySelector('#rmPort')
    }));
    console.log('   remote on:', JSON.stringify(info));
    if (!/^\d{6}$/.test(info.digits)) throw new Error('A párosítási kód nem 6 jegyű: ' + info.digits);
    if (info.qrLen < 200) throw new Error('A QR-kód SVG üresnek tűnik (' + info.qrLen + ' karakter).');
    if (!info.badges.includes('Fut')) throw new Error('A helyi szerver nem fut: ' + JSON.stringify(info.badges));
    if (!/^\d:\d\d$/.test(info.count || '')) throw new Error('A visszaszámláló nem mm:ss: ' + info.count);
    if (info.devices !== 0) throw new Error('Párosítás előtt nem lehet eszköz a listán.');
    const st = await win.evaluate(() => window.treeai.invoke('remote:status'));
    console.log('   status:', JSON.stringify({ running: st.running, port: st.port, urls: st.urls, relay: st.relay && st.relay.state, uploadDir: st.uploadDir }).slice(0, 400));
    if (!st.running || !st.port) throw new Error('A remote:status szerint a szerver nem fut.');
    if (!st.pairing || !/^\d{6}$/.test(st.pairing.code)) throw new Error('Nincs érvényes párosítási kód a státuszban.');
    rmt.port = st.port; rmt.code = st.pairing.code; rmt.qr = st.pairing.qr; rmt.base = `http://127.0.0.1:${st.port}/api/v1`;
    if (!/^treeai:\/\/pair\?/.test(rmt.qr) || !rmt.qr.includes(rmt.code)) throw new Error('A QR tartalma nem a várt párosító link: ' + rmt.qr.slice(0, 80));
    await shot('109-remote-on');
  });
  await step('0.3.2 remote: HTTP /ping, 401 párosítás nélkül, /pair a kóddal és a QR titkával, /me, /targets', async () => {
    const ping = await rmtFetch('/ping');
    if (!ping.body || !ping.body.ok || ping.body.app !== 'TreeAI') throw new Error('/ping nem válaszol rendesen: ' + JSON.stringify(ping).slice(0, 200));
    const noAuth = await rmtFetch('/me');
    if (noAuth.status !== 401) throw new Error('Párosítás nélkül a /me nem 401: ' + noAuth.status);
    const q = new URLSearchParams(rmt.qr.split('?')[1]);
    const pair = await rmtFetch('/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: rmt.code, secret: q.get('s'), name: 'UITest telefon', platform: 'android' }) });
    if (!pair.body || !pair.body.ok || !pair.body.token) throw new Error('A párosítás nem sikerült: ' + JSON.stringify(pair).slice(0, 300));
    rmt.token = pair.body.token;
    rmt.deviceId = pair.body.deviceId;
    const H = { Authorization: 'Bearer ' + rmt.token };
    const me = await rmtFetch('/me', { headers: H });
    const tg = await rmtFetch('/targets', { headers: H });
    console.log('   me:', JSON.stringify(me.body && { device: me.body.device && me.body.device.name, host: me.body.host && me.body.host.name }).slice(0, 200));
    console.log('   targets:', JSON.stringify((tg.body && tg.body.targets) || []).slice(0, 300));
    if (!me.body || !me.body.ok || !me.body.device) throw new Error('/me nem adott eszközt.');
    if (!tg.body || !tg.body.ok || !Array.isArray(tg.body.targets) || tg.body.targets.length < 2) throw new Error('/targets nem adja vissza Bitet és Byte-ot.');
    rmt.bit = tg.body.targets.find((t) => t.kind === 'bit');
    rmt.byte = tg.body.targets.find((t) => t.kind === 'byte');
    if (!rmt.bit || !rmt.byte) throw new Error('A /targets között nincs Bit és Byte.');
    // A panel a párosítás után eszközt és új kódot mutat.
    await win.waitForFunction(() => document.querySelectorAll('.rm-device').length === 1 && /UITest telefont|UITest telefon/.test((document.querySelector('.rm-device') || {}).innerText || ''), null, { timeout: 8000 });
    const dev = await win.evaluate(() => ({ text: (document.querySelector('.rm-device') || {}).innerText.replace(/\s+/g, ' '), code: [...document.querySelectorAll('.rm-digit')].map((d) => d.textContent).join('') }));
    console.log('   panel device:', JSON.stringify(dev).slice(0, 300));
    if (dev.code === rmt.code) throw new Error('A párosítás után a régi kód maradt a panelen.');
    const reused = await rmtFetch('/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: rmt.code, name: 'Ismétlő', platform: 'android' }) });
    if (reused.body && reused.body.ok) throw new Error('A már felhasznált kódot újra el lehetett fogadni.');
  });
  await step('0.3.2 remote: /chat a telefonról Bitnek → válasz a beszélgetésben, a panel naplója frissül', async () => {
    const H = { Authorization: 'Bearer ' + rmt.token, 'Content-Type': 'application/json' };
    // A 0.3.1-es tervmód-teszt 'always' értéken hagyta a beállítást; a távoli chathez legyen automatikus (különben terv kártya jön válasz helyett).
    await win.evaluate(() => window.treeai.invoke('settings:update', { patch: { planMode: 'auto' } }));
    await win.waitForTimeout(400);
    let chat = null;
    for (let i = 0; i < 30; i++) {
      chat = await rmtFetch('/chat', { method: 'POST', headers: H, body: JSON.stringify({ ownerType: 'agent', ownerId: rmt.bit.id, text: 'Szia! Mi a neved?' }) });
      if (chat.status !== 409) break;
      await win.waitForTimeout(800);
    }
    if (!chat.body || !chat.body.ok || !chat.body.conversationId) throw new Error('/chat nem sikerült: ' + JSON.stringify(chat).slice(0, 300));
    rmt.convId = chat.body.conversationId;
    let msgs = [];
    for (let i = 0; i < 60; i++) {
      await win.waitForTimeout(500);
      const c = await rmtFetch('/conversations/' + rmt.convId + '?limit=100', { headers: { Authorization: 'Bearer ' + rmt.token } });
      msgs = (c.body && c.body.messages) || [];
      const running = c.body && c.body.running;
      if (msgs.length >= 2 && !running) break;
    }
    console.log('   chat messages:', msgs.length, JSON.stringify(msgs.map((m) => ({ r: m.role, t: String(m.content || '').slice(0, 40) }))).slice(0, 400));
    if (msgs.length < 2) throw new Error('A telefonról küldött üzenetre nem érkezett válasz (üzenetek: ' + msgs.length + ').');
    if (!msgs.some((m) => m.role === 'user' && /Mi a neved\?/.test(m.content || ''))) throw new Error('A felhasználói üzenet nem került be a beszélgetésbe.');
    if (!msgs.some((m) => m.role === 'assistant' && String(m.content || '').trim().length > 0)) throw new Error('Üres asszisztens válasz.');
    await win.waitForFunction(() => [...document.querySelectorAll('.rm-log-row')].some((r) => /\/chat/.test(r.innerText) && /POST/.test(r.innerText)), null, { timeout: 8000 });
    const log = await win.evaluate(() => ({ rows: document.querySelectorAll('.rm-log-row').length, chatRows: [...document.querySelectorAll('.rm-log-row')].filter((r) => /\/chat/.test(r.innerText)).length, stats: [...document.querySelectorAll('.rm-stat')].map((s) => s.innerText.replace(/\n/g, ':')) }));
    console.log('   panel log:', JSON.stringify(log).slice(0, 300));
    if (!log.chatRows) throw new Error('A panel naplójában nincs /chat sor.');
  });
  await step('0.3.2 remote: /share Bit és Byte címzettekkel a telefonról', async () => {
    const H = { Authorization: 'Bearer ' + rmt.token, 'Content-Type': 'application/json' };
    const before = await rmtFetch('/conversations/' + rmt.convId + '?limit=100', { headers: { Authorization: 'Bearer ' + rmt.token } });
    const beforeCount = (before.body && before.body.messages || []).length;
    const sh = await rmtFetch('/share', { method: 'POST', headers: H, body: JSON.stringify({ text: 'Telefonról megosztott jegyzet a távoli elérésből.', targets: [{ type: 'agent', id: rmt.bit.id, conversationId: rmt.convId }, { type: 'agent', id: rmt.byte.id }] }) });
    console.log('   share:', sh.status, JSON.stringify(sh.body).slice(0, 300));
    if (!sh.body || !sh.body.ok) throw new Error('/share nem sikerült: ' + JSON.stringify(sh).slice(0, 300));
    const okResults = (sh.body.results || []).filter((r) => r.ok);
    if (okResults.length < 2) throw new Error('A megosztás nem jutott el mindkét címzetthez: ' + JSON.stringify(sh.body.results || []).slice(0, 300));
    const bitRes = okResults.find((r) => r.targetId === rmt.bit.id);
    if (!bitRes || bitRes.conversationId !== rmt.convId) throw new Error('A Bitnek szánt megosztás nem a meglévő beszélgetésbe került: ' + JSON.stringify(okResults).slice(0, 300));
    let after = 0;
    for (let i = 0; i < 20; i++) {
      await win.waitForTimeout(400);
      const c = await rmtFetch('/conversations/' + rmt.convId + '?limit=100', { headers: { Authorization: 'Bearer ' + rmt.token } });
      after = (c.body && c.body.messages || []).length;
      if (after > beforeCount) break;
    }
    if (after <= beforeCount) throw new Error('A Bitnek küldött megosztott tartalom nem jelent meg a beszélgetésében.');
    await win.waitForFunction(() => [...document.querySelectorAll('.rm-log-row')].some((r) => /\/share/.test(r.innerText)), null, { timeout: 6000 });
    await shot('110-remote-paired');
  });
  await step('0.3.2 remote: feltöltés a telefonról az inboxba, outbox fájl letöltése, törlés', async () => {
    const H = { Authorization: 'Bearer ' + rmt.token };
    const up = await rmtFetch('/upload?name=' + encodeURIComponent('telefon-jegyzet.txt'), { method: 'POST', headers: { ...H, 'Content-Type': 'text/plain' }, body: 'Helló a telefontól!' });
    if (!up.body || !up.body.ok || !up.body.file) throw new Error('A feltöltés nem sikerült: ' + JSON.stringify(up).slice(0, 200));
    // Outbox: a laptop oldaláról a telefonra szánt fájl (a fájlrendszerbe tesszük, ahogy az „addOutbox” tenné).
    const st = await win.evaluate(() => window.treeai.invoke('remote:status'));
    const outDir = require('path').join(st.uploadDir, 'outbox');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(require('path').join(outDir, 'laptop-ajanlat.txt'), 'Ajánlat a laptoppal.\n');
    // A panel a fájllistát (.rm-file-name) mutatja; az outbox fájlt közvetlenül írtuk a lemezre, ezért frissítjük a státuszt.
    await win.evaluate(() => window.TreeRemote.loadStatus());
    await win.waitForFunction(() => {
      const names = [...document.querySelectorAll('#rmBody .rm-file-name')].map((e) => (e.textContent || '').trim());
      return names.includes('telefon-jegyzet.txt') && names.includes('laptop-ajanlat.txt');
    }, null, { timeout: 10000 });
    const files = await rmtFetch('/files?direction=outbox', { headers: H });
    const list = (files.body && files.body.files) || [];
    const out = list.find((f) => f.name === 'laptop-ajanlat.txt');
    if (!out) throw new Error('/files?direction=outbox nem adja vissza a fájlt: ' + JSON.stringify(files.body).slice(0, 200));
    const dl = await fetch(rmt.base + '/files/' + out.id, { headers: H });
    const txt = await dl.text();
    if (dl.status !== 200 || !/Ajánlat a laptoppal/.test(txt)) throw new Error('A letöltött fájl tartalma nem egyezik: ' + dl.status + ' ' + txt.slice(0, 60));
    const del = await rmtFetch('/files/' + up.body.file.id, { method: 'DELETE', headers: H });
    if (!del.body || !del.body.ok) throw new Error('A törlés nem sikerült: ' + JSON.stringify(del).slice(0, 200));
    await win.waitForFunction(() => ![...document.querySelectorAll('#rmBody .rm-file-name')].some((e) => (e.textContent || '').trim() === 'telefon-jegyzet.txt'), null, { timeout: 8000 });
    const stat = await win.evaluate(() => window.treeai.invoke('remote:status'));
    console.log('   files after delete:', JSON.stringify({ inbox: stat.files.inbox.map((f) => f.name), outbox: stat.files.outbox.map((f) => f.name), stats: stat.stats }).slice(0, 300));
    if (stat.files.inbox.some((f) => f.name === 'telefon-jegyzet.txt')) throw new Error('A törölt fájl még az inbox listában van.');
    if (!stat.files.outbox.some((f) => f.name === 'laptop-ajanlat.txt')) throw new Error('Az outbox fájl nincs a státuszban.');
  });
  await step('0.3.2 remote: az átjáró kártya állapotot mutat (működik vagy a beállítási lépések a szabályokkal)', async () => {
    const relay = await win.evaluate(() => {
      const cards = [...document.querySelectorAll('.rm-card')];
      const card = cards.find((c) => /Átjáró/.test((c.querySelector('.rm-card-title') || {}).innerText || ''));
      if (!card) return null;
      return { badge: (card.querySelector('.rm-badge') || {}).textContent || '', text: (card.querySelector('.rm-text') || {}).innerText || '', rules: !!card.querySelector('.rm-rules'), rulesLen: (card.querySelector('.rm-rules') || {}).textContent ? card.querySelector('.rm-rules').textContent.length : 0, check: !!card.querySelector('[data-rm="relayCheck"]'), switchOn: !!(card.querySelector('[data-rm="toggleRelay"]') || {}).checked };
    });
    console.log('   relay card:', JSON.stringify(relay).slice(0, 300));
    if (!relay) throw new Error('Nincs átjáró kártya a panelen.');
    if (!relay.check) throw new Error('Az átjáró kártyán nincs „Újraellenőrzés” gomb.');
    if (!relay.switchOn) throw new Error('Az átjáró kapcsoló alapból be van kapcsolva.');
    if (!/Működik|Beállítás kell|Ellenőrzés|Kikapcsolva/.test(relay.badge)) throw new Error('Ismeretlen átjáró állapotjelző: ' + relay.badge);
    if (/Beállítás kell/.test(relay.badge) && relay.rulesLen < 100) throw new Error('Beállításra váró átjárónál nincs ott a Firestore szabály szövege.');
    // Újraellenőrzés gomb működik (nem dob hibát, és az állapot frissül).
    await win.locator('[data-rm="relayCheck"]').click();
    await win.waitForTimeout(1500);
    const after = await win.evaluate(() => window.treeai.invoke('remote:status'));
    console.log('   relay after check:', JSON.stringify(after.relay && { state: after.relay.state, checkedAt: after.relay.checkedAt }).slice(0, 200));
    if (!after.relay || !after.relay.checkedAt) throw new Error('Az „Újraellenőrzés” után nincs ellenőrzési időpont.');
    await shot('111-remote-relay');
  });
  await step('0.3.2 remote: eszköz visszavonása → a telefon tokenje 401, a panel kiürül', async () => {
    win.once('dialog', (d) => d.accept());
    await win.locator('.rm-device [data-rm="revoke"]').first().click();
    await win.waitForFunction(() => document.querySelectorAll('.rm-device').length === 0, null, { timeout: 8000 });
    const after = await rmtFetch('/me', { headers: { Authorization: 'Bearer ' + rmt.token } });
    if (after.status !== 401) throw new Error('A visszavont token nem 401: ' + after.status);
    const st = await win.evaluate(() => window.treeai.invoke('remote:status'));
    if (st.devices.length !== 0) throw new Error('A visszavont eszköz még a státuszban van.');
  });
  await step('0.3.2 remote: kikapcsolás → a szerver leáll, a port nem válaszol', async () => {
    await win.locator('.rm-toggle').click();
    await win.waitForFunction(() => /most ki van kapcsolva/.test((document.querySelector('#rmBody') || {}).innerText || ''), null, { timeout: 10000 });
    const st = await win.evaluate(() => window.treeai.invoke('remote:status'));
    if (st.running) throw new Error('Kikapcsolás után is fut a szerver.');
    let alive = true;
    try { await fetch(rmt.base + '/ping'); } catch (_) { alive = false; }
    if (alive) throw new Error('Kikapcsolás után a /ping még válaszol.');
    const saved = await win.evaluate(() => window.treeai.invoke('app:getState').then((s) => !!(s.settings && s.settings.remote && s.settings.remote.enabled === false)));
    if (!saved) throw new Error('A kikapcsolt állapot nem mentődött el a beállításokba.');
    await shot('112-remote-off-again');
  });
  /* ===================== 0.3.3 – Jegyzet-felhőszinkron (telefon + laptop) felületi teszt ===================== */
  // A szinkronkód (teszt-kod-123) szobája ugyanaz, mint a notes-sync-selftest.js vektorában.
  const nsRoom = 'Kx2dj3maJvG84H113JMGRHNvrJLQ0zPq';
  const nsCode = 'teszt-kod-123';
  const nsDecode = (ct) => {
    const raw = Buffer.from(String(ct), 'base64url');
    if (raw.length < 28) throw new Error('A ct túl rövid.');
    const key = crypto.pbkdf2Sync(Buffer.from(nsCode, 'utf8'), Buffer.from('treeai-notes-salt-v1|' + nsRoom, 'utf8'), 210000, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  };
  const nsEncode = (value) => {
    const key = crypto.pbkdf2Sync(Buffer.from(nsCode, 'utf8'), Buffer.from('treeai-notes-salt-v1|' + nsRoom, 'utf8'), 210000, 32, 'sha256');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value), 'utf8')), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
  };
  // 0.4.2: a nagy (képes) dokumentumok titkosított tartalma darabokban van (treeaiNotes/<room>/docchunks/<id>~c<i>),
  // a fő dokumentumban csak a boríték (chunked, chunks). Ez a segéd összefűzi a teljes ct-t.
  const nsDocCt = (room, id) => {
    const main = firestoreMock.state.docs.get(`treeaiNotes/${room}/docs/${id}`);
    if (!main) throw new Error('Nincs ilyen dokumentum a Firestore-utánzatban: ' + id);
    const f = main.fields || {};
    if (f.chunked && f.chunked.booleanValue) {
      const n = Number((f.chunks && f.chunks.integerValue) || 0); const parts = [];
      for (let i = 0; i < n; i++) {
        const c = firestoreMock.state.docs.get(`treeaiNotes/${room}/docchunks/${id}~c${i}`);
        if (!c) throw new Error('Hiányzó dokumentum-darab: ' + id + '~c' + i);
        parts.push(String((c.fields.ct || {}).stringValue || ''));
      }
      return parts.join('');
    }
    return String((f.ct || {}).stringValue || '');
  };
  const nsFields = (id, updatedAt, rev, deleted, device, ct) => ({
    id: { stringValue: id }, updatedAt: { integerValue: String(updatedAt) }, rev: { integerValue: String(rev) },
    deleted: { booleanValue: !!deleted }, device: { stringValue: device }, encVersion: { integerValue: '1' }, ct: { stringValue: ct }
  });
  const nsWait = async (fn, label, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      if (await fn()) return;
      if (Date.now() - t0 > ms) throw new Error('Időtúllépés: ' + label);
      await win.waitForTimeout(200);
    }
  };
  const nsStatus = () => win.evaluate(() => { const el = document.querySelector('#nsStatus'); return { text: (el && el.innerText) || '', cls: (el && el.className) || '' }; });
  const nsOpenSettingsData = async () => {
    if (!(await win.locator('#settingsPanel').count())) { await win.locator('#settingsBtn').click(); await win.waitForSelector('#settingsPanel'); }
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#notesSyncSection');
    await win.locator('#notesSyncSection').scrollIntoViewIfNeeded();
  };
  await step('0.3.3 notes sync: a Beállítások Adat fülén van a jegyzet-felhőszinkron szekció', async () => {
    await nsOpenSettingsData();
    const txt = await win.locator('#notesSyncSection').innerText();
    if (!/Jegyzet-felhőszinkron/i.test(txt) || !/Android/i.test(txt)) throw new Error('A szekció szövege hiányos: ' + txt.slice(0, 120));
    await win.waitForTimeout(250);
    await shot('113-notes-sync-settings');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(250);
  });
  await step('0.3.3 notes sync: szinkronkód mentése a titkos tárolóba, bekapcsolás, automatikus szinkron', async () => {
    await nsOpenSettingsData();
    const cb = win.locator('#nsEnabled');
    if (!(await cb.isChecked())) await cb.click();
    await win.locator('#nsCode').fill('teszt-kod-123');
    await win.locator('#nsSave').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Jegyzet-felhőszinkron beállítások mentve/.test(t.textContent || '')), null, { timeout: 10000 });
    await win.waitForSelector('#notesSyncSection');
    const ph = await win.locator('#nsCode').getAttribute('placeholder');
    if (!/Mentve/.test(ph || '')) throw new Error('A szinkronkód nem került a titkos tárolóba (nincs Mentve jelzés).');
    const stR = await win.evaluate(() => window.treeai.invoke('notesSync:status'));
    const st = (stR && stR.status) || stR || {};
    if (!st.enabled || !st.hasCode) throw new Error('A szinkron állapota nem bekapcsolt/kód nélküli: ' + JSON.stringify(stR));
    // a beállításfájl nem tartalmazhatja a szinkronkódot (az a titkos tárolóban van)
    for (const f of fs.readdirSync(dataDir).filter((x) => x.endsWith('.json'))) {
      if (fs.readFileSync(path.join(dataDir, f), 'utf8').includes('teszt-kod-123')) throw new Error('A szinkronkód nyíltan benne van a beállításfájlban: ' + f);
    }
    console.log('   status:', (await nsStatus()).text);
  });
  await step('0.3.3 notes sync: a laptopos jegyzet felkerül a felhőbe, az Androidéval azonos formátumban', async () => {
    const cr = await win.evaluate(() => window.treeai.invoke('notes:create', { title: 'Felhő próba', body: 'Ez a laptopról indul, a felhőn át a telefonra.' }));
    const note = (cr && cr.note) || cr;
    if (!note || !note.id) throw new Error('Nem jött létre a jegyzet: ' + JSON.stringify(cr));
    const key = `treeaiNotes/${nsRoom}/notes/${note.id}`;
    await win.locator('#nsNow').click();
    await nsWait(async () => { const d = firestoreMock.state.docs.get(key); return !!(d && d.fields.ct && d.fields.encVersion && !d.fields.title && !d.fields.body); }, 'a titkosított jegyzet felkerülése a felhőbe');
    const doc = firestoreMock.state.docs.get(key);
    const flat = Object.fromEntries(Object.entries(doc.fields).map(([k, v]) => [k, Object.values(v)[0]]));
    console.log('   cloud doc:', JSON.stringify(flat).slice(0, 230));
    const keys = Object.keys(doc.fields).sort();
    if (JSON.stringify(keys) !== JSON.stringify(['ct', 'deleted', 'device', 'encVersion', 'id', 'rev', 'updatedAt'])) throw new Error('A felhőbeli jegyzet mezői eltérnek a titkosított Android-formátumtól: ' + keys.join(','));
    if (doc.fields.device.stringValue !== 'desktop') throw new Error('Az eszköz mező nem desktop: ' + doc.fields.device.stringValue);
    if (doc.fields.encVersion.integerValue !== '1') throw new Error('Az encVersion nem 1.');
    if (doc.fields.title || doc.fields.body) throw new Error('A felhőbeli doc plaintext title/body mezőt tartalmaz.');
    const opened = nsDecode(doc.fields.ct.stringValue);
    if (opened.title !== 'Felhő próba' || opened.body !== 'Ez a laptopról indul, a felhőn át a telefonra.') throw new Error('A titkosított jegyzet nem dekódolható a várt tartalomra: ' + JSON.stringify(opened));
    if (doc.fields.deleted.booleanValue !== false) throw new Error('Az élő jegyzet deleted mezője nem false.');
    const stR2 = await win.evaluate(() => window.treeai.invoke('notesSync:status'));
    const st = (stR2 && stR2.status) || stR2 || {};
    if (st.lastError) throw new Error('A szinkron állapota hibás: ' + JSON.stringify(stR2));
    // csak jegyzet megy felhőbe: kulcs, jelszó, token nem kerülhet a tárolt dokumentumokba
    const all = JSON.stringify([...firestoreMock.state.docs.values()]);
    if (/apiKey|api_key|secret|password|oauth|refreshToken/i.test(all)) throw new Error('A felhőbe jegyzeten kívüli adat (kulcs/titok) került.');
  });
  await step('0.3.3 notes sync: a telefonon írt jegyzet megjelenik a laptopon (a legutóbbi módosítás nyer)', async () => {
    const at = Date.now() + 60000;
    firestoreMock.state.docs.set(`treeaiNotes/${nsRoom}/notes/phone-1`, { fields: nsFields('phone-1', at, 1, false, 'android', nsEncode({ title: 'Telefonos jegyzet', body: 'A telefonról jött, a laptopon is látszik.' })) });
    await win.locator('#nsNow').click();
    await nsWait(async () => win.evaluate(() => (state.notes.notes || []).some((n) => n.id === 'phone-1' && n.title === 'Telefonos jegyzet' && /telefonról jött/.test(n.body || ''))), 'a telefonos jegyzet megjelenése');
    const local = await win.evaluate(() => { const n = (state.notes.notes || []).find((x) => x.id === 'phone-1'); return n ? { title: n.title, body: n.body, updatedAt: n.updatedAt } : null; });
    console.log('   pulled:', JSON.stringify(local).slice(0, 200));
    console.log('   status:', (await nsStatus()).text);
    await win.locator('#notesSyncSection').scrollIntoViewIfNeeded();
    await win.waitForTimeout(250);
    await shot('114-notes-sync-ok');
  });
  await step('0.3.3 notes sync: a telefonon törölt jegyzet eltűnik a laptopról', async () => {
    const key = `treeaiNotes/${nsRoom}/notes/phone-1`;
    const f = firestoreMock.state.docs.get(key).fields;
    f.deleted = { booleanValue: true };
    f.updatedAt = { integerValue: String(Date.now() + 120000) };
    f.rev = { integerValue: '2' };
    await win.locator('#nsNow').click();
    await nsWait(async () => win.evaluate(() => !(state.notes.notes || []).some((n) => n.id === 'phone-1')), 'a törölt jegyzet eltűnése');
    if (firestoreMock.state.docs.get(key).fields.deleted.booleanValue !== true) throw new Error('A telefonos törlési tombstone nem maradt meg.');
    console.log('   status:', (await nsStatus()).text);
  });
  await step('0.3.3 notes sync: legacy plaintext import is migrated to encrypted format', async () => {
    const at = Date.now() + 180000;
    const key = `treeaiNotes/${nsRoom}/notes/legacy-1`;
    firestoreMock.state.docs.set(key, { fields: {
      id: { stringValue: 'legacy-1' }, title: { stringValue: 'Régi jegyzet' }, body: { stringValue: 'Régi plaintext tartalom.' },
      updatedAt: { integerValue: String(at) }, rev: { integerValue: '3' }, deleted: { booleanValue: false }, device: { stringValue: 'android' }
    } });
    await win.locator('#nsNow').click();
    await nsWait(async () => win.evaluate(() => (state.notes.notes || []).some((n) => n.id === 'legacy-1' && n.title === 'Régi jegyzet' && n.body === 'Régi plaintext tartalom.')), 'a legacy jegyzet importja');
    await nsWait(async () => { const d = firestoreMock.state.docs.get(key); return !!(d && d.fields.encVersion && d.fields.ct && !d.fields.title && !d.fields.body); }, 'a legacy jegyzet titkosított migrációja');
    const migrated = firestoreMock.state.docs.get(key).fields;
    const opened = nsDecode(migrated.ct.stringValue);
    if (opened.title !== 'Régi jegyzet' || opened.body !== 'Régi plaintext tartalom.') throw new Error('A legacy migráció tartalma hibás: ' + JSON.stringify(opened));
  });
  await step('0.3.3 notes sync: encrypted Android document download and deletion', async () => {
    const at = Date.now() + 240000;
    const key = `treeaiNotes/${nsRoom}/notes/android-2`;
    firestoreMock.state.docs.set(key, { fields: nsFields('android-2', at, 4, false, 'android', nsEncode({ title: 'Androidos jegyzet', body: 'Titkosított telefonos tartalom.' })) });
    await win.locator('#nsNow').click();
    await nsWait(async () => win.evaluate(() => (state.notes.notes || []).some((n) => n.id === 'android-2' && n.title === 'Androidos jegyzet' && n.body === 'Titkosított telefonos tartalom.')), 'az Android titkosított jegyzet letöltése');
    const f = firestoreMock.state.docs.get(key).fields;
    f.deleted = { booleanValue: true }; f.updatedAt = { integerValue: String(at + 60000) }; f.rev = { integerValue: '5' };
    await win.locator('#nsNow').click();
    await nsWait(async () => win.evaluate(() => !(state.notes.notes || []).some((n) => n.id === 'android-2')), 'az Androidos jegyzet törlésének alkalmazása');
    if (firestoreMock.state.docs.get(key).fields.deleted.booleanValue !== true) throw new Error('A titkosított Android tombstone nem maradt meg.');
  });
  await step('0.3.3 notes sync: írási hiba (szabályok) esetén a felület hibaüzenetet mutat, majd helyreáll', async () => {
    firestoreMock.state.failWrites = true;
    const cr2 = await win.evaluate(() => window.treeai.invoke('notes:create', { title: 'Hiba próba', body: 'Szabályhiba idején írva.' }));
    const note = (cr2 && cr2.note) || cr2;
    await win.locator('#nsNow').click();
    await nsWait(async () => { const s = await nsStatus(); return s.cls.includes('err') && /szabályai nem engedik/.test(s.text); }, 'a hibaüzenet megjelenése');
    console.log('   error:', (await nsStatus()).text.slice(0, 150));
    await win.locator('#notesSyncSection').scrollIntoViewIfNeeded();
    await win.waitForTimeout(250);
    await shot('115-notes-sync-error');
    firestoreMock.state.failWrites = false;
    await win.locator('#nsNow').click();
    await nsWait(async () => { const d = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/notes/${note.id}`); return !!(d && d.fields.ct && !d.fields.title && !d.fields.body && nsDecode(d.fields.ct.stringValue).title === 'Hiba próba'); }, 'a hiba után titkosítva felküldött jegyzet');
  });
  await step('0.3.3 notes sync: a jegyzetpanelen látszik a szinkron sáv, a gombjával azonnal szinkronizál', async () => {
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(250);
    await ensurePanel('notes');
    await win.waitForSelector('#notesSyncBar');
    const bar = (await win.locator('#notesSyncBar').innerText()).replace(/\n+/g, ' ').trim();
    if (!/Szinkron/.test(bar)) throw new Error('A jegyzet szinkron sáv szövege hibás: ' + bar);
    const dotOk = await win.evaluate(() => { const d = document.querySelector('#notesSyncBar .notes-sync-dot'); return !!(d && d.classList.contains('ok')); });
    if (!dotOk) throw new Error('A szinkron sáv pöttye nem zöld (ok) állapotú.');
    await win.locator('#notesSyncBarBtn').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /szinkron|Szinkron/.test(t.textContent || '')), null, { timeout: 15000 });
    console.log('   bar:', bar.slice(0, 140));
    await win.waitForTimeout(250);
    await shot('116-notes-sync-bar');
    await backToChat();
    await win.waitForTimeout(200);
  });
  // ------------------------------ 0.3.4: fájlmegnyitó ------------------------------
  const ofDir = '/tmp/treeai-uitest-files';
  fs.rmSync(ofDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(ofDir, 'ziproot', 'mappa', 'also'), { recursive: true });
  const txtPath = path.join(ofDir, 'udvozles.txt');
  fs.writeFileSync(txtPath, 'Helló TreeAI!\nEz egy megnyitott szövegfájl.\n', 'utf8');
  const pngPath = path.join(ofDir, 'pont.png');
  fs.writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR4nGP8z8DwnwEJMDEgA0YGAG0FAwH6h4hRAAAAAElFTkSuQmCC', 'base64'));
  const csvPath = path.join(ofDir, 'arak.csv');
  fs.writeFileSync(csvPath, 'nev,ar\nAlma,120\nKorte,340\n', 'utf8');
  fs.writeFileSync(path.join(ofDir, 'ziproot', 'mappa', 'udvozlet.txt'), 'Szia a ZIP-ből!\n', 'utf8');
  fs.writeFileSync(path.join(ofDir, 'ziproot', 'mappa', 'also', 'belso.txt'), 'Mélyen a mappában.\n', 'utf8');
  fs.writeFileSync(path.join(ofDir, 'ziproot', 'gyoker.txt'), 'Gyökér fájl.\n', 'utf8');
  const zipPath = path.join(ofDir, 'csomag.zip');
  require('child_process').execFileSync('python3', ['-c', 'import zipfile,sys,os\nroot=sys.argv[1]; out=sys.argv[2]\nz=zipfile.ZipFile(out,"w",zipfile.ZIP_DEFLATED)\nfor d,_,fs_ in os.walk(root):\n    for f in sorted(fs_):\n        p=os.path.join(d,f); z.write(p, os.path.relpath(p, root).replace(os.sep,"/"))\nz.close()', path.join(ofDir, 'ziproot'), zipPath]);
  await step('0.3.4 opener: a Fájlok panelen ott a „Fájl megnyitása a TreeAI-val” gomb és a Megnyitott fájl sáv', async () => {
    await dismissModals();
    await backToChat();
    await ensurePanel('files');
    await win.waitForSelector('#filesOpenBtn', { timeout: 10000 });
    const label = (await win.locator('#filesOpenBtn').innerText()).replace(/\s+/g, ' ').trim();
    if (!/Fájl megnyitása/.test(label)) throw new Error('A nyitógomb szövege hibás: ' + label);
    await win.waitForSelector('#filesOpened', { timeout: 5000 });
    await win.waitForTimeout(300);
    await shot('117-files-open-button');
    console.log('   gomb:', label.slice(0, 90));
  });
  await step('0.3.4 opener: szövegfájl megnyitása → a szerkesztőben nyílik, szerkesztés és mentés a lemezre', async () => {
    await dismissModals();
    const res = await win.evaluate((p) => openFileInTreeAI(p), txtPath);
    if (!res || !res.ok || !res.editor) throw new Error('A szövegfájl nem a szerkesztőben nyílt meg: ' + JSON.stringify((res && res.error) || res));
    await win.waitForSelector('#edText', { timeout: 10000 });
    await win.waitForFunction(() => { const t = document.querySelector('#edText'); return t && /Helló TreeAI/.test(t.value || ''); }, null, { timeout: 10000 });
    await win.locator('#edText').fill('Helló TreeAI!\nEzt a sort a szerkesztőben írtam át.\n');
    await win.locator('#edSaveBtn').click();
    await win.waitForSelector('#edConfirmSave', { timeout: 8000 });
    await win.locator('#edConfirmSave').click();
    await win.waitForFunction(() => !document.querySelector('#edConfirmSave'), null, { timeout: 10000 });
    let saved = '';
    for (let i = 0; i < 40; i++) { saved = fs.readFileSync(txtPath, 'utf8'); if (/szerkesztőben írtam át/.test(saved)) break; await win.waitForTimeout(200); }
    if (!/szerkesztőben írtam át/.test(saved)) throw new Error('A mentés nem írta vissza a fájlt: ' + saved);
    const list = await win.evaluate(() => window.treeai.invoke('editor:list'));
    const docs = (list && list.docs) || [];
    if (!docs.some((d) => /udvozles\.txt/.test(d.name || ''))) throw new Error('Az editor:list nem tartalmazza a megnyitott fájlt: ' + JSON.stringify(docs.map((d) => d.name)));
    await win.waitForTimeout(300);
    await shot('118-opener-text-editor');
  });
  await step('0.3.4 opener: kép megnyitása a Fájlok panel kép megnyitójában (nagyítás, bezárás), a chatben látszik a jelzés', async () => {
    await dismissModals();
    const res = await win.evaluate((p) => openFileInTreeAI(p), pngPath);
    if (!res || !res.ok || res.editor) throw new Error('A kép nem nyílt meg: ' + JSON.stringify((res && res.error) || res));
    // 0.3.9: a kép a Fájlok panel saját kép megnyitójában nyílik (nem a külön fájlmegnyitó ablakban)
    if (res.kind !== 'image' || !/Kép megnyitó/.test(res.where || '')) throw new Error('A kép nem a Fájlok panel kép megnyitójában nyílt meg: ' + JSON.stringify(res));
    await win.waitForSelector('#filesPreview .ip-img', { timeout: 10000 });
    const before = await win.locator('#filesPreview .ip-img').evaluate((el) => el.getAttribute('style') || '');
    await win.locator('#filesPreview [data-ip-zoom="in"]').click();
    await win.waitForTimeout(300);
    const after = await win.locator('#filesPreview .ip-img').evaluate((el) => el.getAttribute('style') || '');
    if (before === after) throw new Error('A nagyítás nem változtatta a képet: ' + after);
    if (!/scale\(1\.25\)/.test(after)) throw new Error('A nagyítás mértéke nem 125%: ' + after);
    await shot('119-opener-image');
    await win.locator('#filesPreview [data-ip-close]').click();
    await win.waitForFunction(() => !document.querySelector('#filesPreview .ip-img'), null, { timeout: 5000 });
    await win.waitForFunction(() => { const c = document.querySelector('#openedFileChips'); return c && /pont\.png/.test(c.textContent || ''); }, null, { timeout: 5000 });
  });
  await step('0.3.4 opener: CSV táblázat megnyitása, cella szerkesztése, mentés a lemezre', async () => {
    await dismissModals();
    const res = await win.evaluate((p) => openFileInTreeAI(p), csvPath);
    if (!res || !res.ok || res.kind !== 'spreadsheet') throw new Error('A CSV nem táblázatként nyílt meg: ' + JSON.stringify((res && res.error) || res));
    if (!/Táblázat/.test(res.where || '')) throw new Error('A CSV megnyitási helye hibás: ' + res.where);
    await win.waitForSelector('#openerOverlay:not(.hidden) .op-cell', { timeout: 10000 });
    const cell = win.locator('#openerOverlay .op-cell[data-r="1"][data-c="1"]');
    await cell.fill('999');
    await cell.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
    await win.waitForSelector('#openerDirtyDot', { timeout: 5000 });
    await win.locator('#openerOverlay [data-op="save"]').click();
    let saved = '';
    for (let i = 0; i < 40; i++) { saved = fs.readFileSync(csvPath, 'utf8'); if (/Alma,999/.test(saved)) break; await win.waitForTimeout(200); }
    if (!/Alma,999/.test(saved)) throw new Error('A táblázat mentése nem írta vissza a cellát: ' + saved);
    await win.waitForTimeout(300);
    await shot('120-opener-spreadsheet');
  });
  await step('0.3.4 opener: ZIP archívum tartalomjegyzék mappákkal, bejegyzés megnyitása a TreeAI-ban', async () => {
    await dismissModals();
    const res = await win.evaluate((p) => openFileInTreeAI(p), zipPath);
    if (!res || !res.ok || res.kind !== 'archive') throw new Error('A ZIP nem archívumként nyílt meg: ' + JSON.stringify((res && res.error) || res));
    if (!/Archívum/.test(res.where || '')) throw new Error('A ZIP megnyitási helye hibás: ' + res.where);
    await win.waitForSelector('#openerOverlay:not(.hidden) .op-arc-row', { timeout: 10000 });
    const rows = await win.locator('#openerOverlay .op-arc-row').allInnerTexts();
    const all = rows.join(' | ').replace(/\s+/g, ' ');
    if (!/mappa/.test(all) || !/udvozlet\.txt/.test(all) || !/belso\.txt/.test(all) || !/gyoker\.txt/.test(all)) throw new Error('Az archívum tartalomjegyzéke hiányos: ' + all);
    const dirs = await win.locator('#openerOverlay .op-arc-row.dir').count();
    if (dirs < 2) throw new Error('A mappák nem jelennek meg külön sorban: ' + dirs);
    await win.waitForTimeout(300);
    await shot('121-opener-archive');
    await win.locator('#openerOverlay [data-op-open-entry="mappa/udvozlet.txt"]').click();
    await win.waitForFunction(() => { const t = document.querySelector('#edText'); return t && /Szia a ZIP/.test(t.value || ''); }, null, { timeout: 10000 });
    const opened = await win.evaluate(() => window.treeai.invoke('editor:list'));
    const docs = (opened && opened.docs) || [];
    if (!docs.some((d) => /udvozlet\.txt/.test(d.name || ''))) throw new Error('Az archívumból megnyitott fájl nem került a szerkesztőbe.');
    await win.waitForTimeout(300);
    await shot('122-opener-archive-entry');
    // a fájlmegnyitó ablak bezárása, hogy a következő lépések a chatből induljanak
    // az archívumból megnyitott fájl a szerkesztőben nyílt meg, a fájlmegnyitó ablaka ilyenkor elrejtődik
    if (await win.locator('#openerOverlay:not(.hidden) #openerCloseBtn').count()) await win.locator('#openerCloseBtn').click().catch(() => {});
    await win.waitForFunction(() => document.querySelector('#openerOverlay')?.classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
    await dismissModals();
    await backToChat();
    await win.waitForTimeout(200);
  });
  /* ===================== 0.3.5 – chatenkénti modell, csoportos chat, kétirányú távvezérlés ===================== */
  await step('0.3.5 per-chat model: picker in the chat header, chip in the conversation list, saved on the conversation', async () => {
    await dismissModals(); await backToChat();
    if (!(await win.evaluate(() => !!state.convId))) { await win.locator('.conv-sub[data-conv-id]').first().click(); await win.waitForTimeout(400); }
    const convId = await win.evaluate(() => state.convId);
    const btn = win.locator('#chatModelBtn');
    if (!(await btn.count())) throw new Error('Hiányzik a #chatModelBtn gomb a chat fejlécében.');
    await btn.click();
    await win.waitForSelector('#modelPickInput');
    const n = await win.locator('.model-choice').count();
    if (n < 10) throw new Error('Kevés előre beállított modell a választóban: ' + n);
    await shot('123-model-picker');
    await win.locator('.model-choice[data-model="gemini-2.5-flash"]').click();
    await win.locator('#modelPickSave').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /A beszélgetés modellje: gemini-2\.5-flash/.test(t.textContent || '')), null, { timeout: 8000 });
    await win.waitForTimeout(300);
    const got = await win.evaluate(async () => {
      const r = await window.treeai.invoke('conversation:get', state.convId);
      return { convId: state.convId, model: state.conversation && state.conversation.model, stored: r && r.conversation ? r.conversation.model : null, btn: (document.querySelector('#chatModelBtn') || {}).innerText || '', chip: (document.querySelector('.conv-sub.active .conv-model-chip') || {}).innerText || '', chips: document.querySelectorAll('.conv-model-chip').length };
    });
    console.log('   model:', JSON.stringify(got));
    if (got.convId !== convId) throw new Error('A modell mentése közben másik beszélgetés nyílt meg.');
    if (got.stored !== 'gemini-2.5-flash' || got.model !== 'gemini-2.5-flash') throw new Error('A modell nem mentődött a beszélgetéshez: ' + JSON.stringify(got));
    if (!/gemini-2\.5-flash/.test(got.btn)) throw new Error('A chat fejlécében nem látszik a választott modell: ' + got.btn);
    if (!/gemini-2\.5-flash/.test(got.chip)) throw new Error('A beszélgetéslistában nincs modell-jelvény: ' + got.chip);
    await shot('124-model-selected');
    // a másik beszélgetésre nem szól át: ott nincs saját modell
    const other = await win.evaluate(() => state.conversations.filter((c) => c.id !== state.convId).map((c) => ({ id: c.id, model: c.model || '' })));
    if (!other.length) throw new Error('Nincs másik beszélgetés az összehasonlításhoz.');
    if (other.some((o) => o.model)) throw new Error('A modell átfolyt egy másik beszélgetésre: ' + JSON.stringify(other.filter((o) => o.model)));
    // visszaállítás a globális alapértelmezettre
    await tbClick('#chatModelBtn');
    await win.waitForSelector('.model-choice[data-model=""]');
    await win.locator('.model-choice[data-model=""]').click();
    await win.locator('#modelPickSave').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /globális alapértelmezett modellt/.test(t.textContent || '')), null, { timeout: 8000 });
    await win.waitForTimeout(250);
    const after = await win.evaluate(() => ({ model: state.conversation && state.conversation.model, chip: document.querySelector('.conv-sub.active .conv-model-chip') ? 1 : 0 }));
    if (after.model) throw new Error('A modell visszaállítása nem sikerült: ' + after.model);
    if (after.chip) throw new Error('Az alapértelmezett modellnél is látszik a modell-jelvény.');
  });
  await step('0.3.5 group chat: create with invite code, invite button and chip, message goes to the encrypted group', async () => {
    await dismissModals(); await backToChat();
    const gbtn = win.locator('#groupInviteBtn');
    if (!(await gbtn.count())) throw new Error('Hiányzik a #groupInviteBtn a fejlécben.');
    await gbtn.click();
    await win.waitForSelector('#grpNewName');
    if (!(await win.locator('#grpJoinCode').count()) || !(await win.locator('#grpJoinAgent').count())) throw new Error('A csoport modálból hiányzik a csatlakozó űrlap.');
    await shot('125-group-modal');
    await win.locator('#grpNewName').fill('UITest csoport');
    await win.locator('#grpNewOwner').fill('Noel');
    await win.locator('#grpCreateBtn').click();
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /A csoport létrejött/.test(t.textContent || '')), null, { timeout: 20000 });
    await win.waitForFunction(() => state.conversation && state.conversation.kind === 'group', null, { timeout: 10000 });
    await win.waitForTimeout(500);
    const g1 = await win.evaluate(() => ({
      convId: state.convId, kind: state.conversation.kind, code: state.conversation.groupChat && state.conversation.groupChat.code,
      gid: state.conversation.groupChat && state.conversation.groupChat.groupId,
      memberId: state.conversation.groupChat && state.conversation.groupChat.memberId,
      chip: (document.querySelector('.conv-sub.active .conv-group-chip') || {}).innerText || '',
      chips: document.querySelectorAll('.conv-group-chip').length,
      btn: (() => { const b = document.querySelector('#groupInviteBtn'); return b ? ((b.innerText || '').trim() || b.getAttribute('aria-label') || '') : ''; })(),
      ph: (document.querySelector('#composerInput') || {}).placeholder || '',
      plan: !!document.querySelector('#planToggle')
    }));
    console.log('   group:', JSON.stringify(g1));
    if (!/^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(g1.code || '')) throw new Error('A meghívókód nem XXXXX-XXXXX: ' + g1.code);
    if (!/Csoport/.test(g1.chip)) throw new Error('A beszélgetéslistában nincs „Csoport” jelvény: ' + g1.chip);
    if (!/Meghívás/.test(g1.btn)) throw new Error('A csoport fejlécében nem „Meghívás” gomb van: ' + g1.btn);
    if (!/Írj a csoportnak/.test(g1.ph)) throw new Error('A beírómező nem csoportos szöveget mutat: ' + g1.ph);
    // a felhőben (helyi utánzat) megvan a szoba és a titkosított meta
    if (!firestoreMock.state.docs.has(`treeaiGroups/${g1.gid}`)) throw new Error('A csoport szobája nem jött létre a Firestore utánzatban.');
    const metaFields = firestoreMock.state.docs.get(`treeaiGroups/${g1.gid}/meta/info`).fields;
    if (!metaFields.enc || JSON.stringify(metaFields).includes('UITest csoport')) throw new Error('A csoport neve nyíltan került a felhőbe.');
    // a modál újranyitva mutatja a kódot és a taglistát
    await tbClick('#groupInviteBtn');
    await win.waitForSelector('#grpCode');
    const inv = await win.evaluate(() => ({ code: (document.querySelector('#grpCode') || {}).innerText.trim(), body: (document.querySelector('#grpModalBody') || {}).innerText.replace(/\s+/g, ' ') }));
    console.log('   invite:', JSON.stringify(inv).slice(0, 260));
    if (inv.code !== g1.code) throw new Error('A modálban más kód látszik: ' + inv.code);
    if (!/Noel/.test(inv.body) || !/Tulajdonos/.test(inv.body)) throw new Error('A taglista nem mutatja a tulajdonost: ' + inv.body.slice(0, 200));
    if (!/Új kód generálása/.test(inv.body) || !/Kilépés/.test(inv.body)) throw new Error('Hiányoznak a tulajdonosi gombok.');
    await shot('126-group-invite');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
    // üzenet a csoportba
    await win.locator('#composerInput').fill('Szia csoport!');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => (state.conversation.messages || []).some((m) => m.content === 'Szia csoport!'), null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const msgInfo = await win.evaluate(() => { const m = state.conversation.messages.slice(-1)[0]; return { content: m.content, senderName: m.senderName, role: m.role, groupMsgId: m.groupMsgId, chat: (document.querySelector('#chatScroll') || {}).innerText || '' }; });
    console.log('   group msg:', JSON.stringify({ content: msgInfo.content, senderName: msgInfo.senderName, groupMsgId: !!msgInfo.groupMsgId }).slice(0, 200));
    if (msgInfo.content !== 'Szia csoport!' || msgInfo.role !== 'user') throw new Error('A csoportos üzenet nem a várt módon került be: ' + JSON.stringify(msgInfo).slice(0, 200));
    if (msgInfo.senderName !== 'Noel') throw new Error('A csoportos üzenetnél nem látszik a küldő neve: ' + msgInfo.senderName);
    if (!/Szia csoport!/.test(msgInfo.chat)) throw new Error('A csoportos üzenet nem jelenik meg a chatben.');
    const msgs1 = firestoreMock.docs().filter((d) => d.key.startsWith(`treeaiGroups/${g1.gid}/messages/`));
    if (!msgs1.length) throw new Error('A csoportos üzenet nem került fel a felhőbe.');
    if (JSON.stringify(msgs1.map((d) => d.fields)).includes('Szia csoport')) throw new Error('A csoportos üzenet nyíltan került a felhőbe.');
    // csatlakozás ugyanahhoz a csoporthoz a kóddal (második tag, új beszélgetés)
    await tbClick('#groupInviteBtn');
    await win.waitForSelector('details.group-more summary');
    await win.locator('details.group-more summary').click();
    await win.waitForSelector('#grpJoinCode');
    await win.locator('#grpJoinCode').fill(g1.code.replace('-', '').toLowerCase());
    await win.locator('#grpJoinName').fill('Béla');
    await win.locator('#grpJoinBtn').click();
    // A csatlakozás eredménye vagy sikeres tájékoztatás, vagy hibaüzenet a modálban.
    // Ha az első kattintás után hiba jött (pl. átmeneti hálózati hiba), a felhasználó is újrapróbálná:
    // a teszt egyszer újrakattint, és a naplóba kiírja az első hibaüzenetet.
    const joinOutcome = await win.waitForFunction(() => {
      if ([...document.querySelectorAll('.toast')].some((t) => /Csatlakoztál a csoporthoz/.test(t.textContent || ''))) return 'ok';
      const m = ((document.querySelector('#grpMsg') || {}).innerText || '').trim();
      return (m && /nem sikerült|hiba|Hiba|érvénytelen|Firestore|Hálózati|internetkapcsolat|Ismeretlen|elérhető|Sikertelen/i.test(m)) ? ('err: ' + m) : false;
    }, null, { timeout: 30000 }).then((h) => h.jsonValue()).catch(() => 'timeout');
    if (joinOutcome !== 'ok') {
      console.log('   join first attempt:', String(joinOutcome).slice(0, 300));
      await win.locator('#grpJoinBtn').click();
      await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /Csatlakoztál a csoporthoz/.test(t.textContent || '')), null, { timeout: 30000 }).catch(async () => {
        const m = await win.evaluate(() => ((document.querySelector('#grpMsg') || {}).innerText || '').trim());
        throw new Error('A csatlakozás nem sikerült. A modál üzenete: „' + String(m).slice(0, 300) + '”. Első próba: ' + String(joinOutcome).slice(0, 300));
      });
    }
    await win.waitForFunction((oldId) => state.conversation && state.conversation.kind === 'group' && state.convId !== oldId, g1.convId, { timeout: 10000 });
    await win.waitForTimeout(400);
    const g2 = await win.evaluate(() => ({
      convId: state.convId, code: state.conversation.groupChat && state.conversation.groupChat.code, memberId: state.conversation.groupChat && state.conversation.groupChat.memberId,
      members: ((state.conversation.groupChat && state.conversation.groupChat.members) || []).map((m) => m.name),
      hasFirst: (state.conversation.messages || []).some((m) => m.content === 'Szia csoport!'),
      owner: state.conversation.groupChat && state.conversation.groupChat.owner
    }));
    console.log('   joined:', JSON.stringify(g2));
    if (g2.memberId === g1.memberId) throw new Error('A csatlakozó ugyanazzal a tagazonosítóval került be.');
    if (g2.owner) throw new Error('A csatlakozó nem lehet tulajdonos.');
    if (g2.code !== g1.code) throw new Error('A csatlakozó más kódot kapott: ' + g2.code);
    if (!g2.members.includes('Noel') || !g2.members.includes('Béla')) throw new Error('A taglista hiányos: ' + JSON.stringify(g2.members));
    if (!g2.hasFirst) throw new Error('A csatlakozó nem kapta meg a korábbi csoportos üzenetet.');
    // a második tag ír, az első beszélgetés szinkronnal megkapja
    await win.locator('#composerInput').fill('Szia a második tagtól!');
    await win.locator('#sendBtn').click();
    await win.waitForFunction(() => (state.conversation.messages || []).some((m) => m.content === 'Szia a második tagtól!'), null, { timeout: 10000 });
    await win.locator(`.conv-sub[data-conv-id="${g1.convId}"]`).click();
    await win.waitForFunction((id) => state.convId === id && state.conversation && state.conversation.id === id, g1.convId, { timeout: 10000 });
    await win.waitForTimeout(300);
    await tbClick('#groupInviteBtn');
    await win.waitForSelector('#grpSync');
    await win.locator('#grpSync').click();
    await win.waitForFunction(() => /új üzenet érkezett|Minden friss/.test((document.querySelector('#grpMsg') || {}).innerText || ''), null, { timeout: 15000 });
    const syncTxt = await win.evaluate(() => (document.querySelector('#grpMsg') || {}).innerText);
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(400);
    const gotOther = await win.evaluate(() => ({ has: (state.conversation.messages || []).some((m) => m.content === 'Szia a második tagtól!'), sender: ((state.conversation.messages || []).slice(-1)[0] || {}).senderName || '', body: (document.querySelector('#chatScroll') || {}).innerText || '' }));
    console.log('   sync:', JSON.stringify({ syncTxt, has: gotOther.has, sender: gotOther.sender }).slice(0, 200));
    if (!gotOther.has) throw new Error('Az első tag nem kapta meg a második tag üzenetét szinkronnal.');
    if (gotOther.sender !== 'Béla') throw new Error('A második tag üzeneténél nem Béla neve látszik: ' + gotOther.sender);
    if (!/Szia a második tagtól!/.test(gotOther.body)) throw new Error('A szinkronizált üzenet nem jelenik meg a chatben.');
    await shot('127-group-chat');
  });
  await step('0.3.5 remote control: the Távoli panel offers Vezérlés for a paired phone and shows the control hint', async () => {
    await dismissModals(); await backToChat();
    await ensurePanel('remote');
    if (!(await win.locator('.rm-qr svg path').count())) {
      await win.locator('.rm-toggle').click();
      await win.waitForFunction(() => !!document.querySelector('.rm-qr svg path'), null, { timeout: 20000 });
    }
    const st = await win.evaluate(() => window.treeai.invoke('remote:status'));
    if (!st.running || !st.pairing || !/^\d{6}$/.test(st.pairing.code)) throw new Error('A távoli elérés szervere nem fut vagy nincs párosítási kód.');
    const base = `http://127.0.0.1:${st.port}/api/v1`;
    const q = new URLSearchParams(st.pairing.qr.split('?')[1]);
    const pair = await fetch(`${base}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: st.pairing.code, secret: q.get('s'), name: 'Vezérlés telefon', platform: 'android', mac: '11:22:33:44:55:66' }) }).then((r) => r.json());
    if (!pair || !pair.ok) throw new Error('A párosítás nem sikerült: ' + JSON.stringify(pair).slice(0, 200));
    await win.waitForFunction(() => document.querySelectorAll('.rm-device').length === 1 && !!document.querySelector('.rm-device [data-rm="ctlOpen"]'), null, { timeout: 10000 });
    const info = await win.evaluate(() => ({
      btn: (document.querySelector('.rm-device [data-rm="ctlOpen"]') || {}).innerText.trim(),
      body: (document.querySelector('#rmBody') || {}).innerText.replace(/\s+/g, ' '),
      mac: (document.querySelector('.rm-device') || {}).innerText.replace(/\s+/g, ' ')
    }));
    console.log('   ctl:', JSON.stringify({ btn: info.btn, mac: info.mac.slice(0, 120) }).slice(0, 260));
    if (!/Vezérlés/.test(info.btn)) throw new Error('Az eszköz sorában nincs Vezérlés gomb: ' + info.btn);
    if (!/kattinthatsz|kattintgathatsz|kattinthatsz/.test(info.body) && !/Vezérlés/.test(info.body)) throw new Error('A vezérlés leírása nem jelenik meg a panelen.');
    // a /ping és a /me is jelzi a távvezérlést
    const ping = await fetch(`${base}/ping`).then((r) => r.json());
    if (ping.ctl !== true) throw new Error('/ping nem jelzi a távvezérlést: ' + JSON.stringify(ping).slice(0, 200));
    if (ping.mac !== 'aa:bb:cc:dd:ee:ff' && ping.mac !== '' && !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(ping.mac || '')) throw new Error('/ping mac formátum hibás: ' + ping.mac);
    const me = await fetch(`${base}/me`, { headers: { Authorization: 'Bearer ' + pair.token } }).then((r) => r.json());
    if (!me.features || me.features.ctl !== true) throw new Error('/me nem jelzi a távvezérlést: ' + JSON.stringify(me.features));
    if (me.device.mac !== '11:22:33:44:55:66') throw new Error('A telefon MAC-je nem mentődött: ' + me.device.mac);
    // vezérlés engedély nélkül nem indul
    const noReq = await fetch(`${base}/ctl/cmd`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + pair.token }, body: JSON.stringify({ sid: 'nincs', cmd: { t: 'apps' } }) });
    if (noReq.status !== 403) throw new Error('Engedély nélküli vezérlő parancs nem 403: ' + noReq.status);
    await win.waitForTimeout(300);
    await shot('128-remote-control');
    // takarítás: eszköz visszavonása, hogy a többi lépést ne zavarja
    win.once('dialog', (d) => d.accept());
    await win.locator('.rm-device [data-rm="revoke"]').first().click();
    await win.waitForFunction(() => document.querySelectorAll('.rm-device').length === 0, null, { timeout: 8000 });
    await backToChat();
  });
  // ------------------------------ 0.3.6: Connectors, szolgáltatók, festő, chat kép ------------------------------
  await step('0.3.6 connectors: catalogue view, search, featured, status, local view switch', async () => {
    await dismissModals();
    await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsNav');
    await win.locator('[data-settings-tab="mcp"]').click();
    await win.waitForSelector('[data-mcp-view="connectors"]', { timeout: 15000 });
    if (await win.locator('#connSection').count() === 0) { await win.locator('[data-mcp-view="connectors"]').click(); }
    await win.waitForSelector('#connSection', { timeout: 15000 });
    await win.waitForFunction(() => { const c = document.querySelector('#connCount'); return c && /\d+ találat/.test(c.textContent || ''); }, null, { timeout: 20000 });
    await win.waitForFunction(() => document.querySelectorAll('.conn-card').length >= 6, null, { timeout: 20000 });
    const first = await win.evaluate(() => ({
      stats: (document.querySelector('#connStats') || {}).innerText.replace(/\s+/g, ' ').trim(),
      count: (document.querySelector('#connCount') || {}).innerText.trim(),
      cards: document.querySelectorAll('.conn-card').length,
      states: [...document.querySelectorAll('.conn-card .conn-state')].slice(0, 6).map((e) => e.innerText.trim()),
      auth: [...document.querySelectorAll('.conn-card .conn-tags')].slice(0, 4).map((e) => e.innerText.replace(/\s+/g, ' ').trim())
    }));
    console.log('   connectors:', JSON.stringify({ count: first.count, cards: first.cards, states: first.states }).slice(0, 300));
    console.log('   stats:', first.stats.slice(0, 260));
    if (!/távoli MCP-alkalmazás/.test(first.stats)) throw new Error('A Connectors statisztika nem jelenik meg: ' + first.stats);
    const total = Number((/(\d+)\s*távoli MCP-alkalmazás/.exec(first.stats) || [])[1] || 0);
    if (!(total >= 200)) throw new Error('A Connectors katalógusban nincs legalább 200 alkalmazás: ' + total);
    if (!first.states.length || first.states.some((x) => !x)) throw new Error('Valamelyik kártyán nincs állapotjelzés: ' + JSON.stringify(first.states));
    if (!first.auth.some((t) => /Bejelentkezés|API-kulcs|Kulcs nélkül|kliens/.test(t))) throw new Error('A kártyákon nincs hitelesítési jelzés: ' + JSON.stringify(first.auth));
    // keresés: Gmail
    await win.locator('#connSearch').fill('gmail');
    await win.waitForFunction(() => {
      const l = document.querySelector('#connList'); const c = document.querySelector('#connCount');
      return l && /Gmail/i.test(l.innerText) && c && /\d+ találat/.test(c.textContent || '');
    }, null, { timeout: 20000 });
    await win.waitForTimeout(400);
    const gm = await win.evaluate(() => ({
      count: (document.querySelector('#connCount') || {}).innerText.trim(),
      cards: [...document.querySelectorAll('.conn-card')].slice(0, 3).map((c) => ({ name: (c.querySelector('.conn-name') || {}).innerText.trim(), state: (c.querySelector('.conn-state') || {}).innerText.trim(), text: c.innerText.replace(/\s+/g, ' ').slice(0, 220) }))
    }));
    console.log('   gmail search:', JSON.stringify({ count: gm.count, cards: gm.cards.map((c) => c.name + ' / ' + c.state) }).slice(0, 300));
    const gmTotal = Number((/(\d+)\s*találat/.exec(gm.count) || [])[1] || 0);
    if (!(gmTotal > 0) || gmTotal >= total) throw new Error('A Gmail keresés nem szűkít: ' + gm.count);
    const gmCard = gm.cards.find((c) => /gmail/i.test(c.name));
    if (!gmCard) throw new Error('Nincs Gmail találat a listában.');
    if (!/Bejelentkezés|kliens|API-kulcs|Kulcs/.test(gmCard.text)) throw new Error('A Gmail kártyán nincs hitelesítési mód: ' + gmCard.text);
    await shot('129-connectors-search');
    // kiemelt szűrő
    await win.locator('#connFeatured').check();
    await win.waitForTimeout(900);
    const feat = await win.evaluate(() => ({
      count: (document.querySelector('#connCount') || {}).innerText.trim(),
      bad: [...document.querySelectorAll('.conn-card')].filter((c) => !/kiemelt/.test((c.querySelector('.conn-tags') || {}).innerText || '')).length,
      cards: document.querySelectorAll('.conn-card').length
    }));
    console.log('   featured:', JSON.stringify(feat));
    if (feat.bad > 0) throw new Error('A kiemelt szűrő mellett nem kiemelt kártya is megjelent: ' + feat.bad);
    if (feat.cards < 1) throw new Error('A kiemelt szűrő üres listát adott.');
    await win.locator('#connFeatured').uncheck();
    await win.locator('#connSearch').fill('');
    await win.waitForTimeout(700);
    // helyi nézet váltás és vissza
    await win.locator('[data-mcp-view="local"]').click();
    await win.waitForFunction(() => !!document.querySelector('#mcpAddBtn') || !!document.querySelector('#mcpCatalog'), null, { timeout: 15000 });
    await win.locator('[data-mcp-view="connectors"]').click();
    await win.waitForSelector('#connSection', { timeout: 15000 });
    await win.waitForFunction(() => document.querySelectorAll('.conn-card').length >= 6, null, { timeout: 20000 });
    await shot('129-connectors');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
    await backToChat();
  });
  // ------------------------------ 0.3.7: Google Workspace Connectors + beépített Google kliens ------------------------------
  await step('0.3.7 google workspace: collection chip, family tag, Google Docs card, builtin client form', async () => {
    await dismissModals();
    await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsNav');
    await win.locator('[data-settings-tab="mcp"]').click();
    await win.waitForSelector('[data-mcp-view="connectors"]', { timeout: 15000 });
    if (await win.locator('#connSection').count() === 0) { await win.locator('[data-mcp-view="connectors"]').click(); }
    await win.waitForSelector('#connSection', { timeout: 15000 });
    await win.waitForFunction(() => document.querySelectorAll('#connFamilies .conn-fam-chip').length >= 1, null, { timeout: 20000 });
    const fams = await win.evaluate(() => [...document.querySelectorAll('#connFamilies .conn-fam-chip')].map((b) => ({ name: b.dataset.connFam, label: b.innerText.replace(/\s+/g, ' ').trim(), count: (b.querySelector('.conn-fam-count') || {}).innerText.trim() })));
    console.log('   collections:', JSON.stringify(fams).slice(0, 220));
    const gw = fams.find((f) => f.name === 'Google Workspace');
    if (!gw) throw new Error('Nincs „Google Workspace” gyűjtemény chip: ' + JSON.stringify(fams));
    if (gw.count !== '11') throw new Error('A Google Workspace gyűjtemény nem 11 végpontot mutat: ' + gw.count);
    // a gyűjtemény kiválasztása: pont a 11 Google Workspace végpont
    await win.locator('#connFamilies .conn-fam-chip[data-conn-fam="Google Workspace"]').click();
    await win.waitForFunction(() => document.querySelectorAll('.conn-card').length === 11, null, { timeout: 20000 });
    await win.waitForTimeout(500);
    const fam = await win.evaluate(() => ({
      count: (document.querySelector('#connCount') || {}).innerText.trim(),
      active: (document.querySelector('#connFamilies .conn-fam-chip.active') || {}).innerText.replace(/\s+/g, ' ').trim(),
      cards: [...document.querySelectorAll('.conn-card')].map((c) => ({
        id: c.dataset.connCard,
        name: (c.querySelector('.conn-name') || {}).innerText.trim(),
        famTag: ((c.querySelector('[data-conn-family-tag]') || {}).innerText || '').trim(),
        tags: (c.querySelector('.conn-tags') || {}).innerText.replace(/\s+/g, ' ').trim(),
        btn: ((c.querySelector('[data-conn-connect]') || {}).innerText || '').replace(/\s+/g, ' ').trim()
      }))
    }));
    console.log('   google workspace:', JSON.stringify({ count: fam.count, active: fam.active, ids: fam.cards.map((c) => c.id) }).slice(0, 420));
    if (fam.cards.length !== 11) throw new Error('A gyűjtemény szűrő nem 11 kártyát ad: ' + fam.cards.length);
    if (!/Google Workspace/.test(fam.active || '')) throw new Error('A gyűjtemény chip nem aktív: ' + fam.active);
    for (const id of ['gmail', 'google-drive', 'google-calendar', 'google-contacts', 'google-chat', 'google-docs', 'google-sheets', 'google-slides', 'google-tasks', 'google-meet', 'google-keep']) {
      if (!fam.cards.some((c) => c.id === id)) throw new Error('Hiányzik a Google Workspace gyűjteményből: ' + id);
    }
    if (fam.cards.some((c) => c.famTag !== 'Google Workspace')) throw new Error('Valamelyik Google kártyán nincs „Google Workspace” gyűjtemény-címke.');
    const docs = fam.cards.find((c) => c.id === 'google-docs');
    if (!docs) throw new Error('Nincs Google Docs kártya a gyűjteményben.');
    if (!/kiemelt/.test(docs.tags)) throw new Error('A Google Docs kártyán nincs kiemelt címke: ' + docs.tags);
    const hasBuiltin = !!require('../src/main/build-secrets').hasGoogleMcpClient();
    const isBuiltinCard = /Beépített Google kliens/.test(docs.tags);
    console.log('   google docs card:', JSON.stringify({ tags: docs.tags, btn: docs.btn, hasBuiltin }).slice(0, 320));
    if (hasBuiltin !== isBuiltinCard) throw new Error(`A Google Docs kártya hitelesítés-jelzése nem egyezik a beépített kliens állapotával (beépített: ${hasBuiltin}): ${docs.tags}`);
    if (isBuiltinCard) {
      if (!/Google-fiókkal/.test(docs.btn)) throw new Error('Beépített kliensnél a gomb felirata „Csatlakozás Google-fiókkal” kell legyen: ' + docs.btn);
    } else {
      if (!/Saját kliens-azonosító kell/.test(docs.tags)) throw new Error('Beépített kliens nélkül „Saját kliens-azonosító kell” jelzés kell: ' + docs.tags);
      if (!/Csatlakozás/.test(docs.btn) || /Google-fiókkal/.test(docs.btn)) throw new Error('Beépített kliens nélkül a gomb „Csatlakozás” kell legyen: ' + docs.btn);
    }
    await shot('133-google-workspace');
    // a Google Docs szerkesztője: beépített kliensnél jelzés + „saját kliens” jelölő, nélküle a kliens-azonosító mező
    // Csatlakoztatott kártyánál a „Beállítások” gomb nyitja a szerkesztőt; még nem csatlakoztatott
    // saját kliensű kártyánál a „Csatlakozás” gomb: a főfolyamat „no-client” válasza nyitja a szerkesztőt.
    const docsEdit = win.locator('.conn-card[data-conn-card="google-docs"] [data-conn-edit]');
    if (await docsEdit.count()) await docsEdit.first().click();
    else await win.locator('.conn-card[data-conn-card="google-docs"] [data-conn-connect]').click();
    await win.waitForSelector('#mcpClientId, #mcpUseOwnClient', { timeout: 10000 });
    await win.waitForTimeout(300);
    const ed = await win.evaluate(() => {
      const vis = (el) => !!(el && el.offsetParent !== null);
      const own = document.querySelector('#mcpUseOwnClient');
      return {
        own: !!own, ownChecked: !!(own && own.checked),
        cidVisible: vis(document.querySelector('#mcpClientId')),
        notice: ((document.querySelector('.mcp-notice.builtin') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
        text: ((document.querySelector('#mcpEditor, .modal-panel') || {}).innerText || '').replace(/\s+/g, ' ').slice(0, 400)
      };
    });
    console.log('   google docs editor:', JSON.stringify(ed).slice(0, 320));
    if (isBuiltinCard) {
      if (!ed.own) throw new Error('Beépített kliensnél nincs „saját kliens” jelölő a szerkesztőben.');
      if (!/Beépített Google kliens/.test(ed.notice)) throw new Error('A szerkesztőben nincs jelzés a beépített Google kliensről: ' + ed.notice);
      if (ed.cidVisible) throw new Error('Beépített kliensnél a kliens-azonosító mező csak kérésre látszódhat.');
      await win.locator('#mcpUseOwnClient').check();
      await win.waitForFunction(() => { const el = document.querySelector('#mcpClientId'); return !!(el && el.offsetParent !== null); }, null, { timeout: 5000 });
      await win.locator('#mcpUseOwnClient').uncheck();
    } else {
      if (!ed.cidVisible) throw new Error('Beépített kliens nélkül a szerkesztőben látszania kell a kliens-azonosító mezőnek.');
      if (ed.own) throw new Error('Beépített kliens nélkül nem kell „saját kliens” jelölő.');
    }
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(400);
    // A szerkesztő a Beállítások → MCP „Helyi szerverek” nézetében van, ezért bezárás után
    // újra meg kell nyitni a Connectors katalógust.
    if (await win.locator('#connSection').count() === 0) {
      await win.locator('#settingsBtn').click();
      await win.waitForSelector('#settingsNav');
      await win.locator('[data-settings-tab="mcp"]').click();
      await win.waitForSelector('[data-mcp-view="connectors"]', { timeout: 15000 });
      if (await win.locator('#connSection').count() === 0) { await win.locator('[data-mcp-view="connectors"]').click(); }
      await win.waitForSelector('#connSection', { timeout: 15000 });
      await win.waitForFunction(() => document.querySelectorAll('#connFamilies .conn-fam-chip').length >= 1, null, { timeout: 20000 });
    }
    // keresés a „workspace” szóra: a Google végpontok a gyűjtemény szűrő nélkül is előjönnek
    await win.locator('#connFamilies .conn-fam-chip[data-conn-fam="Google Workspace"]').click();
    await win.waitForTimeout(500);
    await win.locator('#connSearch').fill('workspace');
    await win.waitForFunction(() => {
      const l = document.querySelector('#connList'); const c = document.querySelector('#connCount');
      return l && /Google Docs/i.test(l.innerText) && c && /\d+ találat/.test(c.textContent || '');
    }, null, { timeout: 20000 });
    const ws = await win.evaluate(() => ({
      count: (document.querySelector('#connCount') || {}).innerText.trim(),
      cards: [...document.querySelectorAll('.conn-card')].map((c) => c.dataset.connCard),
      docs: !!document.querySelector('.conn-card[data-conn-card="google-docs"]')
    }));
    console.log('   workspace search:', JSON.stringify({ count: ws.count, cards: ws.cards.length, docs: ws.docs }).slice(0, 260));
    const wsTotal = Number((/(\d+)\s*találat/.exec(ws.count) || [])[1] || 0);
    if (!(wsTotal >= 11)) throw new Error('A „workspace” keresés nem találja meg a Google Workspace végpontokat: ' + ws.count);
    if (!ws.docs) throw new Error('A „workspace” keresésben nincs Google Docs kártya.');
    await win.locator('#connSearch').fill('');
    await win.waitForTimeout(600);
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
    await backToChat();
  });
  await step('0.3.6 providers: NVIDIA NIM preset and image model selector', async () => {
    await dismissModals();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsNav');
    await win.locator('[data-settings-tab="model"]').click();
    await win.waitForSelector('.preset-grid', { timeout: 10000 });
    const presets = await win.locator('.preset-grid .preset').evaluateAll((els) => els.map((e) => e.dataset.preset));
    console.log('   presets:', presets.join(', '));
    for (const id of ['openai', 'anthropic', 'gemini', 'deepseek', 'groq', 'openrouter', 'mistral', 'xai', 'nvidia', 'together', 'fireworks', 'cerebras', 'perplexity', 'ollama', 'lmstudio', 'custom']) {
      if (!presets.includes(id)) throw new Error('Hiányzó szolgáltató előbeállítás: ' + id);
    }
    await win.locator('.preset-grid .preset[data-preset="nvidia"]').click();
    await win.waitForFunction(() => (document.querySelector('#setBaseUrl') || {}).value === 'https://integrate.api.nvidia.com/v1', null, { timeout: 5000 });
    const nv = await win.evaluate(() => ({
      base: document.querySelector('#setBaseUrl').value,
      model: document.querySelector('#setModel').value,
      nvModels: (window.__providerImageModels && window.__providerImageModels.nvidia) || [],
      img: [...document.querySelectorAll('#setImageModel option')].map((o) => o.value),
      hint: (document.querySelector('.modal-panel, #settingsPanel') || {}).innerText || ''
    }));
    if (!nv.nvModels.some((m) => /flux/i.test(m))) throw new Error('A NVIDIA kész képmodell-listája nem tartalmaz flux modellt: ' + JSON.stringify(nv.nvModels));
    for (const v of ['nvidia|black-forest-labs/flux.1-dev', 'openai|gpt-image-1', 'openai|dall-e-3', 'gemini|gemini-2.5-flash-image']) {
      if (!nv.img.includes(v)) throw new Error('A képmodell-választóból hiányzik: ' + v);
    }
    if (!/API kulcs|kulcsot/i.test(nv.hint)) throw new Error('A szolgáltató fülön nincs utalás az API kulcsra.');
    await win.locator('#setImageModel').selectOption('nvidia|black-forest-labs/flux.1-dev');
    await shot('130-providers-nvidia');
    await win.locator('.preset-grid .preset[data-preset="openai"]').click();
    await win.waitForTimeout(300);
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  // Nagyobb (240×180) próbakép a festőhöz – tiszta JS PNG-író, hogy Windowson se kelljen külső eszköz.
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const pngChunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const makeTestPng = (w, h) => {
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) { const off = y * (w * 3 + 1); raw[off] = 0; for (let x = 0; x < w; x++) { raw[off + 1 + x * 3] = 235 - (x % 40); raw[off + 2 + x * 3] = 240 - (y % 30); raw[off + 3 + x * 3] = 250; } }
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', require('zlib').deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
  };
  const festoPng = path.join(ofDir, 'festo.png');
  fs.writeFileSync(festoPng, makeTestPng(240, 180));
  await step('0.3.6 painter: open image, brush, undo, save to the same file', async () => {
    await dismissModals();
    await backToChat();
    const before = fs.statSync(festoPng);
    await win.evaluate((p) => window.paintOpenFromPath(p), festoPng);
    await win.waitForSelector('#peCanvas', { timeout: 15000 });
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && !e.busy && e.history && e.history.length === 1); }, null, { timeout: 15000 });
    const info = await win.evaluate(() => ({ w: document.querySelector('#peCanvas').width, h: document.querySelector('#peCanvas').height, name: document.querySelector('.pe-name').innerText.trim(), tools: [...document.querySelectorAll('[data-pe-tool]')].map((b) => b.dataset.peTool), save: !!document.querySelector('[data-pe="save"]') }));
    console.log('   painter:', JSON.stringify(info).slice(0, 260));
    if (info.w < 2 || info.h < 2) throw new Error('A festő vászna nem kapott képet: ' + JSON.stringify(info));
    for (const t of ['brush', 'eraser', 'line', 'rect', 'ellipse']) { if (!info.tools.includes(t)) throw new Error('Hiányzó festő eszköz: ' + t); }
    // ecsetvonás a vászonra
    const box = await win.locator('#peCanvas').boundingBox();
    if (!box) throw new Error('A festő vászna nem látszik.');
    await win.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.55, { steps: 6 });
    await win.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.4, { steps: 4 });
    await win.mouse.up();
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && e.dirty && e.history.length >= 2); }, null, { timeout: 8000 });
    await win.waitForFunction(() => { const b = document.querySelector('[data-pe="undo"]'); return b && !b.disabled; }, null, { timeout: 5000 });
    await shot('131-painter-edited');
    // visszavonás
    await win.locator('[data-pe="undo"]').click();
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && e.history.length === 1); }, null, { timeout: 8000 });
    // újabb vonal (téglalap eszközzel), majd mentés az eredeti fájlba
    await win.locator('[data-pe-tool="rect"]').click();
    await win.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.15);
    await win.mouse.down();
    await win.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.85, { steps: 6 });
    await win.mouse.up();
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && e.dirty && e.history.length >= 2); }, null, { timeout: 8000 });
    await win.locator('[data-pe="save"]').click();
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && !e.dirty); }, null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const after = fs.statSync(festoPng);
    console.log('   saved:', after.size, 'bytes (volt', before.size + ')');
    if (!(after.size > 0)) throw new Error('A mentett kép üres.');
    if (after.mtimeMs === before.mtimeMs && after.size === before.size) throw new Error('A mentés nem írta felül az eredeti fájlt.');
    if (fs.readFileSync(festoPng).subarray(0, 4).toString('hex') !== '89504e47') throw new Error('A mentett fájl nem PNG.');
    await shot('131-painter-saved');
    await win.locator('[data-pe="close"]').click();
    await win.waitForFunction(() => !state.paint.edit, null, { timeout: 5000 });
    await backToChat();
  });
  await step('0.3.6 chat image card: „Megnyitás a festőben” opens the painter', async () => {
    await dismissModals();
    await backToChat();
    // A beszúrt (nem mentett) kártyaüzenet egy későbbi újrarenderelésnél eltűnhet, ezért mindig újra beszúrjuk.
    const injectImageCard = () => win.evaluate((p) => {
      if (!state.conversation) return;
      if (!state.conversation.messages.some((m) => m.id === 'uitest-kep-uzenet')) {
        state.conversation.messages.push({ id: 'uitest-kep-uzenet', role: 'assistant', content: 'Elkészült a kép (felületi teszt).', files: [{ id: 'uitest-kep-fajl', kind: 'image', name: 'festo.png', path: p, sizeText: 'kép', agentId: '' }], at: Date.now() });
      }
      renderChat(true);
    }, festoPng);
    await injectImageCard();
    await win.waitForSelector('.chat-file[data-file-kind="image"] [data-file-paint]', { timeout: 8000 });
    const label = (await win.locator('.chat-file[data-file-kind="image"] [data-file-paint]').last().innerText()).replace(/\s+/g, ' ').trim();
    if (!/festőben/i.test(label)) throw new Error('A kép kártyán nincs „Megnyitás a festőben” gomb: ' + label);
    await shot('132-chat-image-card');
    let paintClicked = false;
    for (let i = 0; i < 6 && !paintClicked; i++) {
      const btn = win.locator('.chat-file[data-file-kind="image"] [data-file-paint]').last();
      if (await btn.count()) {
        paintClicked = await btn.click({ timeout: 4000 }).then(() => true).catch(() => false);
      }
      if (!paintClicked) { await injectImageCard(); await win.waitForTimeout(400); }
    }
    if (!paintClicked) throw new Error('A kép kártya „Megnyitás a festőben” gombjára nem sikerült kattintani (a kártya újrarenderelésnél eltűnt).');
    await win.waitForSelector('#peCanvas', { timeout: 15000 });
    await win.waitForFunction(() => { const e = state.paint.edit; return !!(e && !e.busy && e.history && e.history.length === 1); }, null, { timeout: 15000 });
    const opened = await win.evaluate(() => ({ name: state.paint.edit.name, panel: state.panel.tab, open: state.panel.open }));
    if (!/festo\.png/.test(opened.name) || opened.panel !== 'paint' || !opened.open) throw new Error('A kártya gombja nem a festőben nyitotta meg a képet: ' + JSON.stringify(opened));
    await win.locator('[data-pe="close"]').click();
    await win.waitForFunction(() => !state.paint.edit, null, { timeout: 5000 });
    await backToChat();
  });
  /* ===================== 0.3.9 – gondolkodási szint, Fájlok panel (mappafa, projektek), előnézet ===================== */
  const httpGet = (url) => new Promise((resolve, reject) => {
    try {
      require('http').get(url, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8') }));
      }).on('error', reject);
    } catch (e) { reject(e); }
  });
  await step('0.3.9 gondolkodási szint: a chat fejlécében a választó, a beszélgetéshez mentődik', async () => {
    await dismissModals(); await backToChat();
    if (!(await win.evaluate(() => !!state.convId))) { await win.locator('.conv-sub[data-conv-id]').first().click(); await win.waitForTimeout(400); }
    const sel = win.locator('#chatReasoningSel');
    if (!(await sel.count())) throw new Error('Hiányzik a #chatReasoningSel a chat fejlécében.');
    const opts = await sel.locator('option').allInnerTexts();
    if (opts.length !== 5 || !opts.includes('Alap') || !opts.includes('Magas') || !opts.includes('Ki')) throw new Error('A gondolkodási szint opciói hiányosak: ' + JSON.stringify(opts));
    await sel.selectOption('high');
    await win.waitForFunction(() => !!(state.conversation && state.conversation.reasoning === 'high'), null, { timeout: 8000 });
    const stored = await win.evaluate(async () => {
      const r = await window.treeai.invoke('conversation:get', state.convId);
      return { id: state.convId, stored: r && r.conversation ? r.conversation.reasoning : null, sel: (document.querySelector('#chatReasoningSel') || {}).value || '' };
    });
    if (stored.stored !== 'high') throw new Error('A gondolkodási szint nem mentődött a beszélgetéshez: ' + JSON.stringify(stored));
    if (stored.sel !== 'high') throw new Error('A választó nem a mentett értéket mutatja: ' + stored.sel);
    await shot('133-reasoning-level');
    await sel.selectOption('');
    await win.waitForFunction(() => !!(state.conversation && !state.conversation.reasoning), null, { timeout: 8000 });
    const cleared = await win.evaluate(async () => { const r = await window.treeai.invoke('conversation:get', state.convId); return r && r.conversation ? r.conversation.reasoning || '' : 'x'; });
    if (cleared) throw new Error('A gondolkodási szint visszaállítása nem sikerült: ' + cleared);
  });
  const projDir = '/tmp/treeai-uitest-proj';
  const projHtml = path.join(projDir, 'index.html');
  const projMd = path.join(projDir, 'README.md');
  const projApp = path.join(projDir, 'app.js');
  await step('0.3.9 Fájlok panel: projektsáv, mappafa, kereső, projekt hozzáadása és váltás', async () => {
    await dismissModals(); await backToChat();
    fs.rmSync(projDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(projDir, 'mappa'), { recursive: true });
    fs.writeFileSync(projHtml, '<!doctype html><html><head><meta charset="utf-8"><title>Projekt</title></head><body><h1 id="cim">Helló előnézet</h1><script src="app.js"></script></body></html>');
    fs.writeFileSync(projApp, 'console.log("projekt");\n');
    fs.writeFileSync(projMd, '# Projekt\n\n| Név | Ár |\n|---|---|\n| Alma | 350 |\n\n```js\nconst x = 1;\n```\n\n- első\n- második\n');
    fs.writeFileSync(path.join(projDir, 'mappa', 'jegyzet.txt'), 'Mappa fájl.\n');
    const added = await win.evaluate((p) => window.treeai.invoke('projects:addPath', { path: p, name: 'UI teszt projekt' }), projDir);
    if (!added || !added.ok || !added.project) throw new Error('A projekt hozzáadása nem sikerült: ' + JSON.stringify(added));
    const pid = added.project.id;
    await ensurePanel('files');
    await win.waitForFunction((id) => !!document.querySelector(`#filesProjects [data-proj="${id}"]`), pid, { timeout: 10000 });
    const chips = await win.locator('#filesProjects [data-proj]').count();
    if (chips < 2) throw new Error('A projektsávon nincs ott a munkaterület és a hozzáadott projekt: ' + chips);
    await win.locator(`#filesProjects [data-proj="${pid}"]`).click();
    await win.waitForFunction(() => { const f = state.filesUI; return !!(f && f.activeProjectId); }, null, { timeout: 8000 });
    await win.waitForSelector('#filesList .ft-row.dir', { timeout: 10000 });
    const tree = await win.evaluate(() => ({ rows: [...document.querySelectorAll('#filesList .ft-row')].map((r) => r.dataset.treePath), active: state.filesUI.activeProjectId, dir: document.querySelectorAll('#filesList .ft-row.dir').length }));
    console.log('   projektfa:', JSON.stringify(tree));
    if (!tree.rows.includes('index.html') || !tree.rows.includes('README.md') || !tree.rows.includes('mappa')) throw new Error('A projekt mappafája hiányos: ' + JSON.stringify(tree.rows));
    if (tree.dir < 1) throw new Error('A mappa nem külön mappasorként jelenik meg.');
    // mappa kinyitása: a benne lévő fájl megjelenik
    await win.locator('#filesList .ft-row.dir[data-tree-path="mappa"]').click();
    await win.waitForFunction(() => [...document.querySelectorAll('#filesList .ft-row.file')].some((r) => r.dataset.treePath === 'mappa/jegyzet.txt'), null, { timeout: 8000 });
    // kereső: csak a találat marad
    await win.locator('#filesSearch').fill('readme');
    await win.waitForFunction(() => { const rows = [...document.querySelectorAll('#filesList .ft-row')]; return rows.length === 1 && rows[0].dataset.treePath === 'README.md'; }, null, { timeout: 5000 });
    await win.locator('#filesSearch').fill('');
    await win.waitForFunction(() => document.querySelectorAll('#filesList .ft-row').length >= 3, null, { timeout: 5000 });
    await win.waitForTimeout(200);
    await shot('134-files-project-tree');
  });
  await step('0.3.9 Fájlok panel: a szöveg a szerkesztőben nyílik, élő előnézet gépelés közben (mentés nélkül)', async () => {
    await dismissModals();
    await win.locator('#filesList .ft-row.file[data-tree-path="index.html"]').click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'editor', null, { timeout: 10000 });
    await win.waitForSelector('#edText', { timeout: 10000 });
    await win.waitForFunction(() => /Helló előnézet/.test((document.querySelector('#edText') || {}).value || ''), null, { timeout: 10000 });
    await win.waitForFunction(() => { const b = document.querySelector('#edPrevBtn'); return !!(b && !b.hidden); }, null, { timeout: 5000 });
    await win.locator('#edPrevBtn').click();
    await win.waitForFunction(() => { const f = document.querySelector('#edPrevFrame'); return !!(f && /^http/.test(f.getAttribute('src') || '')); }, null, { timeout: 10000 });
    const src1 = await win.locator('#edPrevFrame').getAttribute('src');
    const g1 = await httpGet(src1);
    if (g1.status !== 200 || !/Helló előnézet/.test(g1.body)) throw new Error('Az élő előnézet tartalma hibás: ' + g1.status + ' ' + g1.body.slice(0, 120));
    await shot('135-editor-live-preview');
    // gépelés: mentés nélkül frissül az előnézet
    const cur = await win.locator('#edText').inputValue();
    await win.locator('#edText').fill(cur.replace('Helló előnézet', 'ÉLŐ_MÓDOSÍTÁS_039'));
    await win.waitForFunction((old) => { const f = document.querySelector('#edPrevFrame'); const s = f && f.getAttribute('src'); return !!(s && s !== old && /^http/.test(s)); }, src1, { timeout: 10000 });
    const src2 = await win.locator('#edPrevFrame').getAttribute('src');
    let g2 = { status: 0, body: '' };
    for (let i = 0; i < 20; i++) { g2 = await httpGet(src2); if (/ÉLŐ_MÓDOSÍTÁS_039/.test(g2.body)) break; await win.waitForTimeout(150); }
    if (!/ÉLŐ_MÓDOSÍTÁS_039/.test(g2.body)) throw new Error('Az élő előnézet nem követte a gépelést (mentés nélkül): ' + g2.body.slice(0, 160));
    if (/Helló előnézet/.test(fs.readFileSync(projHtml, 'utf8')) === false) throw new Error('A tesztfájl elveszett.');
    if (/ÉLŐ_MÓDOSÍTÁS_039/.test(fs.readFileSync(projHtml, 'utf8'))) throw new Error('Az élő előnézet mentés nélkül átírta volna a fájlt.');
    await shot('136-editor-live-preview-typed');
  });
  await step('0.3.9 előnézet: Markdown és projekt előnézet a helyi kiszolgálóról, kép megnyitó előnézete a beépített böngészőben', async () => {
    await dismissModals();
    // Markdown előnézet: táblázat, kóddoboz, lista a kiszolgált HTML-ben
    const md = await win.evaluate((p) => window.treeai.invoke('preview:file', { path: p }), projMd);
    if (!md || !md.ok || !/^http:\/\/127\.0\.0\.1/.test(md.url || '')) throw new Error('A Markdown előnézet nem jött létre: ' + JSON.stringify(md));
    const m = await httpGet(md.url);
    if (m.status !== 200) throw new Error('A Markdown előnézet URL-je nem érhető el: ' + m.status);
    if (!/<table/i.test(m.body) || !/<pre><code/i.test(m.body) || !/<li>első<\/li>/i.test(m.body) || !/Alma/.test(m.body)) throw new Error('A Markdown előnézet hiányos (táblázat/kód/lista): ' + m.body.slice(0, 300));
    // Projekt előnézet: az index.html-t szolgálja ki a helyi kiszolgáló
    const pj = await win.evaluate((p) => window.treeai.invoke('preview:project', { path: p }), projDir);
    if (!pj || !pj.ok || !/^http:\/\/127\.0\.0\.1/.test(pj.url || '')) throw new Error('A projekt előnézet nem jött létre: ' + JSON.stringify(pj));
    const ph = await httpGet(pj.url);
    if (ph.status !== 200 || !/Helló előnézet/.test(ph.body)) throw new Error('A projekt előnézet nem az index.html-t szolgálja ki: ' + ph.status + ' ' + ph.body.slice(0, 120));
    // kép: a Fájlok panel kép megnyitójából az „Előnézet” a beépített böngészőben nyílik meg
    const res = await win.evaluate((p) => openFileInTreeAI(p), pngPath);
    if (!res || !res.ok || res.kind !== 'image') throw new Error('A kép nem nyílt meg: ' + JSON.stringify(res));
    await win.waitForSelector('#filesPreview [data-ip-preview]', { timeout: 10000 });
    await win.locator('#filesPreview [data-ip-preview]').click();
    await win.waitForFunction(() => !!(state.panel.open && state.panel.tab === 'browser'), null, { timeout: 10000 });
    await win.waitForFunction(() => /127\.0\.0\.1/.test((document.querySelector('#browserAddress') || {}).value || ''), null, { timeout: 10000 });
    const addr = await win.locator('#browserAddress').inputValue();
    const img = await httpGet(addr);
    if (img.status !== 200 || !/image\/png/.test(img.type)) throw new Error('A kép előnézete nem érhető el a beépített böngésző címéről: ' + img.status + ' ' + img.type);
    await shot('137-preview-in-browser');
    await backToChat();
  });
  await step('0.3.9 a fájlmegnyitó szerkesztése a felületen: PDF oldal forgatása és mentése, archívumba új mappa', async () => {
    await dismissModals(); await backToChat();
    const { PDFDocument } = require('pdf-lib');
    const pdfPath = '/tmp/treeai-uitest-doc.pdf';
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 300]).drawText('Elso oldal');
    pdf.addPage([300, 300]).drawText('Masodik oldal');
    fs.writeFileSync(pdfPath, await pdf.save());
    const res = await win.evaluate((p) => openFileInTreeAI(p), pdfPath);
    if (!res || !res.ok || !/PDF/.test(res.where || '')) throw new Error('A PDF nem a PDF nézetben nyílt meg: ' + JSON.stringify(res));
    await win.waitForSelector('#openerOverlay:not(.hidden) [data-op="togglePdfEdit"]', { timeout: 10000 });
    await win.locator('#openerOverlay [data-op="togglePdfEdit"]').click();
    const rot = win.locator('#openerOverlay .op-pdf-edit [data-op="pdfRotate"][data-page="1"][data-deg="90"]');
    await rot.waitFor({ state: 'visible', timeout: 10000 });
    await win.waitForTimeout(300);
    await shot('138-pdf-editor');
    await rot.click();
    await win.waitForFunction(() => { const d = state.opener && state.opener.doc; return !!(d && d.dirty); }, null, { timeout: 10000 });
    const saveBtn = win.locator('#openerOverlay [data-op="save"]').first();
    if (!(await saveBtn.isEnabled().catch(() => false))) throw new Error('A Mentés gomb nem használható a PDF-módosítás után.');
    await saveBtn.click();
    await win.waitForFunction(() => { const d = state.opener && state.opener.doc; return !!(d && !d.dirty); }, null, { timeout: 15000 });
    const saved = await PDFDocument.load(fs.readFileSync(pdfPath));
    const ang = saved.getPage(0).getRotation().angle;
    if (ang !== 90) throw new Error('A PDF első oldala nem forgott el 90°-kal a mentés után (szög: ' + ang + ').');
    if (saved.getPageCount() !== 2) throw new Error('A PDF oldalainak száma megváltozott: ' + saved.getPageCount());
    await shot('139-pdf-editor-rotated');
    // zárás, majd az archívum-szerkesztő: új mappa a ZIP-ben
    await win.locator('#openerOverlay #openerCloseBtn').click();
    await win.waitForFunction(() => document.querySelector('#openerOverlay')?.classList.contains('hidden'), null, { timeout: 5000 });
    const res2 = await win.evaluate((p) => openFileInTreeAI(p), zipPath);
    if (!res2 || !res2.ok || res2.kind !== 'archive') throw new Error('A ZIP nem nyílt meg újra: ' + JSON.stringify(res2));
    await win.waitForSelector('#openerOverlay:not(.hidden) [data-op="arcNewFolder"]', { timeout: 10000 });
    await win.locator('#openerOverlay [data-op="arcNewFolder"]').click();
    await win.waitForSelector('#promptInput', { timeout: 5000 });
    await win.locator('#promptInput').fill('ujmappa');
    await win.locator('[data-confirm]').click();
    await win.waitForFunction(() => [...document.querySelectorAll('#openerOverlay .op-arc-row')].some((r) => /ujmappa/.test(r.textContent || '')), null, { timeout: 10000 });
    const AdmZip = require('adm-zip');
    const zipNow = new AdmZip(zipPath).getEntries().map((e) => e.entryName);
    if (!zipNow.some((n) => /^ujmappa\/?$/.test(n))) throw new Error('Az új mappa nem került be a ZIP-fájlba: ' + JSON.stringify(zipNow));
    await win.waitForTimeout(200);
    await shot('140-archive-new-folder');
    await win.locator('#openerOverlay #openerCloseBtn').click();
    await win.waitForFunction(() => document.querySelector('#openerOverlay')?.classList.contains('hidden'), null, { timeout: 5000 });
    await backToChat();
  });
  await step('0.4.0 MCP-szerver mód: a Beállítások MCP fülén a szerver nézet, bekapcsolás, token, kliens-beállítások, valódi HTTP hívás', async () => {
    await dismissModals(); await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const mcpTab = win.locator('[data-settings-tab="mcp"]');
    await mcpTab.scrollIntoViewIfNeeded().catch(() => {});
    await mcpTab.click();
    await win.waitForSelector('[data-mcp-view="server"]', { timeout: 10000 });
    const before = await win.evaluate(() => window.treeai.invoke('mcpsrv:status'));
    if (before.enabled !== false || before.running !== false) throw new Error('Az MCP-szerver alapból nem kikapcsolt: ' + JSON.stringify({ e: before.enabled, r: before.running }));
    if (before.toolCount < 80) throw new Error('Túl kevés elérhető eszköz: ' + before.toolCount);
    await win.locator('[data-mcp-view="server"]').click();
    await win.waitForSelector('#srvPane #srvEnabled', { timeout: 10000 });
    await win.waitForTimeout(400);
    const html1 = await win.evaluate(() => ({ token: (document.querySelector('#srvTokenMask') || {}).textContent || '', http: (document.querySelector('#srvCfgHttp') || {}).textContent || '', stdio: (document.querySelector('#srvCfgStdio') || {}).textContent || '', tools: document.querySelectorAll('#srvPane .srv-tool').length, gated: document.querySelectorAll('#srvPane .srv-tool.gated').length, state: (document.querySelector('#srvPane .srv-state') || {}).textContent || '', checked: !!document.querySelector('#srvEnabled').checked, port: (document.querySelector('#srvPort') || {}).value || '' }));
    console.log('   mcp server pane (off):', JSON.stringify({ state: html1.state, checked: html1.checked, tools: html1.tools, gated: html1.gated, token: html1.token, port: html1.port }).slice(0, 300));
    if (html1.checked) throw new Error('A kapcsoló bekapcsolva látszik, pedig alapból ki van.');
    if (!/Kikapcsolva/.test(html1.state)) throw new Error('Kikapcsolt állapotban nem azt mutatja: ' + html1.state);
    if (!/•/.test(html1.token) || html1.token === before.token) throw new Error('A token maszkolva jelenik meg: ' + html1.token);
    if (!/mcpServers/.test(html1.http) || !/127\.0\.0\.1/.test(html1.http)) throw new Error('A HTTP kliens-beállítás nem megfelelő: ' + html1.http.slice(0, 160));
    if (!/treeai-mcp-stdio\.js/.test(html1.stdio) || !/mcpServers/.test(html1.stdio)) throw new Error('A stdio kliens-beállítás nem megfelelő: ' + html1.stdio.slice(0, 160));
    if (html1.tools < 80 || html1.gated < 5) throw new Error('Az eszközlista hiányos: ' + html1.tools + ' / engedélyköteles ' + html1.gated);
    await shot('141-mcp-server-off');
    // bekapcsolás: elindul a helyi szerver
    await win.waitForSelector('#srvPane #srvEnabled', { timeout: 10000 });
    await win.evaluate(() => document.querySelector('#srvEnabled').click());
    let on = null;
    for (let i = 0; i < 60; i++) { await win.waitForTimeout(250); on = await win.evaluate(() => window.treeai.invoke('mcpsrv:status')); if (on && on.running) break; }
    if (!on || !on.running) throw new Error('Az MCP-szerver nem indult el: ' + JSON.stringify(on && on.lastError));
    await win.waitForFunction(() => /Fut/.test(((document.querySelector('#srvPane .srv-state') || {}).textContent) || ''), null, { timeout: 15000 });
    await win.waitForTimeout(300);
    await shot('142-mcp-server-on');
    // valódi HTTP hívás a futó szerverre: initialize + tools/list a beállításokban megjelenő tokennel
    const mcpPost = (body) => fetch(`http://127.0.0.1:${on.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${on.token}` }, body: JSON.stringify(body) });
    const r1 = await mcpPost({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'TreeAI felületi teszt', version: '1.0' } } });
    const j1 = await r1.json();
    if (r1.status !== 200 || !(j1.result && j1.result.serverInfo && j1.result.serverInfo.name === 'treeai')) throw new Error('Az initialize nem a TreeAI MCP-szervertől jött: ' + JSON.stringify(j1).slice(0, 200));
    const r2 = await mcpPost({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const j2 = await r2.json();
    if (!j2.result || j2.result.tools.length !== on.toolCount) throw new Error('A tools/list darabszáma eltér: ' + ((j2.result || {}).tools || []).length + ' vs ' + on.toolCount);
    if (j2.result.tools.some((t) => t.name === 'request_secret' || t.name === 'shop_checkout' || t.name === 'fill_secret')) throw new Error('Tiltott eszköz szerepel az MCP listában.');
    console.log('   mcp server live: port', on.port, '| tools', j2.result.tools.length, '| client', on.clientName || '');
    // kikapcsolás: a port bezárul, a felület is ezt mutatja
    // (az initialize hívás mcpsrv:changed eseményt vált ki, ilyenkor a panel újratöltődik – megvárjuk a kapcsolót)
    await win.waitForSelector('#srvPane #srvEnabled', { timeout: 10000 });
    await win.evaluate(() => document.querySelector('#srvEnabled').click());
    let off2 = null;
    for (let i = 0; i < 60; i++) { await win.waitForTimeout(250); off2 = await win.evaluate(() => window.treeai.invoke('mcpsrv:status')); if (off2 && !off2.running && !off2.enabled) break; }
    if (!off2 || off2.running || off2.enabled) throw new Error('Az MCP-szerver nem állt le kikapcsolva.');
    await win.waitForFunction(() => /Kikapcsolva/.test(((document.querySelector('#srvPane .srv-state') || {}).textContent) || ''), null, { timeout: 15000 });
    let stillUp = false; try { await fetch(`http://127.0.0.1:${on.port}/ping`); stillUp = true; } catch (_) { stillUp = false; }
    if (stillUp) throw new Error('Kikapcsolva a szerver portja még válaszol.');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('0.4.0 böngésző-kiterjesztés: a Bővítmény fül mutatja a futó fogadó végpontot, a küldés a TreeBit beírómezőjébe kerül', async () => {
    await dismissModals(); await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const extTab = win.locator('[data-settings-tab="extension"]');
    await extTab.scrollIntoViewIfNeeded().catch(() => {});
    await extTab.click();
    await win.waitForSelector('#extPane #extEnabled', { timeout: 10000 });
    await win.waitForTimeout(400);
    const ex = await win.evaluate(() => ({ token: (document.querySelector('#extTokenMask') || {}).textContent || '', state: (document.querySelector('#extPane .srv-state') || {}).textContent || '', checked: !!document.querySelector('#extEnabled').checked, steps: document.querySelectorAll('#extPane .srv-steps li').length, port: (document.querySelector('#extPort') || {}).value || '' }));
    console.log('   extension pane:', JSON.stringify(ex).slice(0, 300));
    if (!ex.checked) throw new Error('A fogadó végpont kapcsolója alapból be van kapcsolva.');
    if (!/Fut/.test(ex.state)) throw new Error('A fogadó végpont nem fut: ' + ex.state);
    if (!/•/.test(ex.token)) throw new Error('A token maszkolva jelenik meg: ' + ex.token);
    if (ex.steps < 3) throw new Error('Hiányzik a betöltési útmutató a fülről.');
    await shot('143-extension-settings');
    const st = await win.evaluate(() => window.treeai.invoke('extsrv:status'));
    if (!st.running || !st.token) throw new Error('A fogadó végpont nem fut: ' + JSON.stringify(st).slice(0, 160));
    const send = (body, token) => fetch(`http://127.0.0.1:${st.port}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TreeAI-Token': token }, body: JSON.stringify(body) });
    // rossz tokennel a végpont elutasít
    let r = await send({ mode: 'page', title: 'x', url: 'https://example.com', text: 'x' }, 'rossz-token');
    if (r.status !== 401) throw new Error('Rossz tokennel nem 401: ' + r.status);
    // oldal küldése: a nyitva lévő Beállítások bezárul, a tartalom a TreeBit beírómezőjébe kerül
    r = await send({ mode: 'page', title: 'Bővítmény teszt oldal', url: 'https://example.com/ext', text: 'Ez a bővítményből érkezett oldalszöveg.' }, st.token);
    if (r.status !== 200) throw new Error('A bővítmény küldése nem 200: ' + r.status + ' ' + (await r.text()).slice(0, 160));
    await win.waitForFunction(() => { const t = document.querySelector('#composerInput'); return !!(t && /Ez a bővítményből érkezett oldalszöveg\./.test(t.value)); }, null, { timeout: 15000 });
    const got = await win.evaluate(() => ({ v: document.querySelector('#composerInput').value, modal: !!document.querySelector('#modalRoot .modal'), selType: state.selection && state.selection.type, selKind: (state.agents.find((a) => a.id === (state.selection && state.selection.id)) || {}).kind || '', toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent || '').join(' | ') }));
    console.log('   ext page -> composer:', JSON.stringify({ selType: got.selType, selKind: got.selKind, modal: got.modal, toast: got.toast }).slice(0, 260));
    if (got.modal) throw new Error('A Beállítások ablaka nem záródott be a tartalom érkezésekor.');
    if (got.selType !== 'agent' || got.selKind !== 'bit') throw new Error('A tartalom nem a TreeBit chatjébe került: ' + got.selType + '/' + got.selKind);
    if (!/Megnyitott oldal a böngészőből: „Bővítmény teszt oldal”/.test(got.v) || !/URL: https:\/\/example\.com\/ext/.test(got.v)) throw new Error('A beírómezőbe került szöveg hiányos: ' + got.v.slice(0, 200));
    if (!/oldal tartalma megérkezett/.test(got.toast)) throw new Error('Nem jelent meg a visszajelzés a tartalomról: ' + got.toast);
    // kijelölés küldése: a meglévő szöveg után, idézetként kerül be
    r = await send({ mode: 'selection', title: 'Cikk', url: 'https://example.com/cikk', selection: 'Kijelölt rész a bővítményből.' }, st.token);
    if (r.status !== 200) throw new Error('A kijelölés küldése nem 200: ' + r.status);
    await win.waitForFunction(() => { const t = document.querySelector('#composerInput'); return !!(t && /Kijelölt rész a bővítményből\./.test(t.value)); }, null, { timeout: 15000 });
    const v2 = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/> Kijelölt rész a bővítményből\./.test(v2) || !/Kijelölt szöveg a\(z\) „Cikk” oldalról/.test(v2)) throw new Error('A kijelölés nem idézetként került be: ' + v2.slice(-240));
    if (!/Ez a bővítményből érkezett oldalszöveg\./.test(v2)) throw new Error('A korábbi tartalom elveszett a második küldéskor.');
    await shot('144-extension-received');
    const st2 = await win.evaluate(() => window.treeai.invoke('extsrv:status'));
    if (st2.stats.received !== 2 || st2.stats.rejected !== 1) throw new Error('A fogadó statisztikája hibás: ' + JSON.stringify(st2.stats));
    if (!st2.last || st2.last.mode !== 'selection' || st2.last.title !== 'Cikk') throw new Error('A legutóbbi tartalom nem a kijelölés: ' + JSON.stringify(st2.last));
    // a beírómezőt kitakarítjuk, hogy a következő lépések tiszta lappal induljanak
    await win.locator('#composerInput').fill('');
    await win.waitForTimeout(200);
  });
  await step('0.4.0 PDF export: a beszélgetés mentése PDF-be A4 oldalakon, a mentett fájl valódi PDF', async () => {
    await dismissModals(); await backToChat();
    const bitConv = await win.evaluate(() => { const c = (state.conversations || []).filter((x) => x.ownerType === 'agent' && x.ownerId === 'bit' && (x.messageCount || 0) >= 4).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]; return c ? c.id : null; });
    if (!bitConv) throw new Error('Nincs elég hosszú TreeBit beszélgetés a PDF exporthoz.');
    await win.evaluate((id) => openConversation(id), bitConv);
    await win.waitForFunction((id) => state.conversation && state.conversation.id === id, bitConv, { timeout: 10000 });
    await win.waitForTimeout(500);
    const listPdf = () => (fs.existsSync(exportDir) ? fs.readdirSync(exportDir).filter((f) => /\.pdf$/i.test(f)) : []);
    const beforePdf = listPdf();
    await tbClick('#exportPdfBtn');
    let afterPdf = beforePdf;
    for (let i = 0; i < 80 && afterPdf.length <= beforePdf.length; i++) { await win.waitForTimeout(300); afterPdf = listPdf(); }
    if (afterPdf.length <= beforePdf.length) throw new Error('A PDF export nem hozott létre fájlt a tesztmappában.');
    const fresh = afterPdf.find((f) => !beforePdf.includes(f));
    const full = exportDir + '/' + fresh;
    const buf = fs.readFileSync(full);
    if (buf.slice(0, 5).toString('latin1') !== '%PDF-') throw new Error('A mentett fájl nem PDF (rossz aláírás).');
    const { PDFDocument: PdfDoc } = require('pdf-lib');
    const doc = await PdfDoc.load(buf);
    const pages = doc.getPageCount();
    const sz = doc.getPage(0).getSize();
    console.log('   pdf:', fresh, '| bytes:', buf.length, '| pages:', pages, '| size:', Math.round(sz.width) + 'x' + Math.round(sz.height), '| title:', doc.getTitle());
    if (pages < 1) throw new Error('A PDF nem tartalmaz oldalt.');
    if (Math.abs(sz.width - 595.28) > 1 || Math.abs(sz.height - 841.89) > 1) throw new Error('A PDF nem A4 méretű: ' + sz.width + 'x' + sz.height);
    if (buf.length < 20000) throw new Error('A PDF gyanúsan kicsi: ' + buf.length + ' bájt.');
    await win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t) => /PDF mentve/.test(t.textContent || '')), null, { timeout: 8000 }).catch(() => {});
    await shot('145-export-pdf');
  });
  await step('0.4.0 csoportos chat: üzenetek keresése (találat, kiemelés, léptetés, Esc) és export PDF-be és képként', async () => {
    await dismissModals(); await backToChat();
    const gid = await win.evaluate(() => { const c = (state.conversations || []).find((x) => x.kind === 'group'); return c ? c.id : null; });
    if (!gid) throw new Error('Nincs csoportos beszélgetés a listában.');
    await win.evaluate((id) => openConversation(id), gid);
    await win.waitForFunction(() => state.conversation && state.conversation.kind === 'group', null, { timeout: 10000 });
    await win.waitForTimeout(500);
    const btns = await win.evaluate(() => ({ search: !!document.querySelector('#chatSearchBtn'), pdf: !!document.querySelector('#exportPdfBtn'), png: !!document.querySelector('#exportImgBtn'), msgs: (state.conversation.messages || []).length }));
    if (!btns.search || !btns.pdf || !btns.png) throw new Error('Hiányzik a kereső vagy az export gomb a csoportos chat fejlécéből: ' + JSON.stringify(btns));
    // a kereső megnyílik a fejléc gombjával és a Ctrl+F billentyűvel is
    await tbClick('#chatSearchBtn');
    await win.waitForSelector('#chatSearchBar.open', { timeout: 5000 });
    await win.locator('#chatSearchInput').fill('Szia');
    await win.waitForFunction(() => chatSearch.hits.length >= 2 && !chatSearch.timer, null, { timeout: 5000 });
    const s1 = await win.evaluate(() => ({ count: (document.querySelector('#chatSearchCount') || {}).textContent || '', hits: chatSearch.hits.map((h) => ({ id: h.id, sender: h.sender, byText: h.byText })), idx: chatSearch.idx, marked: [...document.querySelectorAll('.msg.chat-hit')].map((el) => el.dataset.msgId), total: (state.conversation.messages || []).length }));
    console.log('   chat search "Szia":', JSON.stringify({ count: s1.count, hits: s1.hits.length, idx: s1.idx, senders: s1.hits.map((h) => h.sender) }).slice(0, 300));
    if (s1.count !== `1 / ${s1.hits.length}`) throw new Error('A találat-számláló nem jó: ' + s1.count);
    if (s1.hits.length < 2 || s1.hits.length > s1.total) throw new Error('A találatok száma hibás: ' + s1.hits.length + ' / ' + s1.total);
    if (s1.marked.length !== 1 || s1.marked[0] !== s1.hits[0].id) throw new Error('Az első találat nincs kiemelve: ' + JSON.stringify(s1.marked));
    // a csoportos chatben más tag üzenete is találat (a küldő nevével)
    const senders = new Set(s1.hits.map((h) => h.sender).filter(Boolean));
    if (senders.size < 2) throw new Error('A csoportos chat keresése nem találja mindkét tag üzenetét: ' + JSON.stringify([...senders]));
    // a kiemelő gyűrű beúszik a buborékra: megvárjuk, hogy teljes erővel látszódjon
    const ringVisible = (s) => /rgba?\((?!0, 0, 0, 0)\d+/.test(s || '') && !/rgba\([^)]*,\s*0\.\d+\)/.test(s || '');
    await win.waitForFunction(() => { const b = document.querySelector('.msg.chat-hit .msg-bubble'); if (!b) return false; const s = getComputedStyle(b).boxShadow; return /rgba?\((?!0, 0, 0, 0)\d+/.test(s) && !/rgba\([^)]*,\s*0\.\d+\)/.test(s); }, null, { timeout: 6000 }).catch(() => {});
    const ring = await win.evaluate(() => { const b = document.querySelector('.msg.chat-hit .msg-bubble'); return b ? getComputedStyle(b).boxShadow : ''; });
    console.log('   chat-hit ring:', ring.slice(0, 90));
    if (!ringVisible(ring)) throw new Error('A keresés kiemelése nem látszik a találat buborékján: ' + ring);
    await shot('146-group-chat-search');
    // Enter: következő találat
    await win.locator('#chatSearchInput').press('Enter');
    await win.waitForFunction(() => chatSearch.idx === 1, null, { timeout: 5000 });
    await win.waitForTimeout(120);
    const s2 = await win.evaluate(() => ({ count: (document.querySelector('#chatSearchCount') || {}).textContent || '', idx: chatSearch.idx, marked: [...document.querySelectorAll('.msg.chat-hit')].map((el) => el.dataset.msgId), hitId: (chatSearch.hits[chatSearch.idx] || {}).id }));
    if (s2.idx !== 1 || s2.count !== `2 / ${s1.hits.length}`) throw new Error('Az Enter nem lépett a következő találatra: ' + JSON.stringify({ c: s2.count, i: s2.idx }));
    if (s2.marked.length !== 1 || s2.marked[0] !== s2.hitId) throw new Error('A következő találat nincs kiemelve.');
    // Shift+Enter: vissza az előzőre
    await win.locator('#chatSearchInput').press('Shift+Enter');
    await win.waitForFunction(() => chatSearch.idx === 0, null, { timeout: 5000 });
    await win.waitForTimeout(120);
    const s3 = await win.evaluate(() => ({ count: (document.querySelector('#chatSearchCount') || {}).textContent || '', idx: chatSearch.idx }));
    if (s3.idx !== 0 || s3.count !== `1 / ${s1.hits.length}`) throw new Error('A Shift+Enter nem lépett vissza: ' + JSON.stringify(s3));
    // a kereső szűr: a „csoport” csak Noel üzenetében van, a másik tag üzenetében nincs
    await win.locator('#chatSearchInput').fill('csoport');
    await win.waitForFunction(() => !chatSearch.timer && chatSearch.hits.length === 1, null, { timeout: 5000 });
    const sF = await win.evaluate(() => ({ count: (document.querySelector('#chatSearchCount') || {}).textContent || '', hits: chatSearch.hits.map((h) => ({ id: h.id, sender: h.sender })), total: (state.conversation.messages || []).length, marked: [...document.querySelectorAll('.msg.chat-hit')].map((el) => el.dataset.msgId) }));
    console.log('   chat search filter "csoport":', JSON.stringify({ count: sF.count, hits: sF.hits.length, total: sF.total, sender: sF.hits[0] && sF.hits[0].sender }));
    if (sF.total < 2 || sF.hits.length !== 1 || sF.count !== '1 / 1') throw new Error('A kereső nem szűri az üzeneteket: ' + JSON.stringify({ c: sF.count, h: sF.hits.length, t: sF.total }));
    if (sF.hits[0].sender !== 'Noel' || sF.marked.length !== 1 || sF.marked[0] !== sF.hits[0].id) throw new Error('A szűrt találat nem a Noel üzenete vagy nincs kiemelve: ' + JSON.stringify(sF).slice(0, 200));
    // keresés a küldő nevére
    await win.locator('#chatSearchInput').fill('Noel');
    await win.waitForFunction(() => !chatSearch.timer && chatSearch.hits.length >= 1 && chatSearch.hits.every((h) => /Noel/.test(h.sender || '')), null, { timeout: 5000 });
    // nincs találat: 0 / 0 és nincs kiemelés
    await win.locator('#chatSearchInput').fill('nincsilyenszo_xyz');
    await win.waitForFunction(() => !chatSearch.timer && chatSearch.hits.length === 0, null, { timeout: 5000 });
    const s4 = await win.evaluate(() => ({ count: (document.querySelector('#chatSearchCount') || {}).textContent || '', none: document.querySelector('#chatSearchCount').classList.contains('none'), marked: document.querySelectorAll('.msg.chat-hit').length }));
    if (s4.count !== '0 / 0' || !s4.none || s4.marked) throw new Error('A találat nélküli állapot hibás: ' + JSON.stringify(s4));
    // Esc: bezárja a keresőt, a kiemelés eltűnik
    await win.locator('#chatSearchInput').press('Escape');
    await win.waitForFunction(() => !document.querySelector('#chatSearchBar').classList.contains('open') && !document.querySelectorAll('.msg.chat-hit').length, null, { timeout: 5000 });
    // Ctrl+F újranyitja (üres kereséssel), majd bezárjuk
    await win.locator('#composerInput').focus();
    await win.keyboard.press('Control+f');
    await win.waitForSelector('#chatSearchBar.open', { timeout: 5000 });
    const opened = await win.evaluate(() => ({ open: chatSearch.open, val: document.querySelector('#chatSearchInput').value }));
    if (!opened.open || opened.val !== '') throw new Error('A Ctrl+F nem üres keresőt nyitott: ' + JSON.stringify(opened));
    await win.keyboard.press('Escape');
    await win.waitForFunction(() => !document.querySelector('#chatSearchBar').classList.contains('open'), null, { timeout: 5000 });
    // a csoportos beszélgetés exportja PDF-be
    const listExt = (re) => (fs.existsSync(exportDir) ? fs.readdirSync(exportDir).filter((f) => re.test(f)) : []);
    const beforePdf = listExt(/\.pdf$/i);
    await tbClick('#exportPdfBtn');
    let afterPdf = beforePdf;
    for (let i = 0; i < 80 && afterPdf.length <= beforePdf.length; i++) { await win.waitForTimeout(300); afterPdf = listExt(/\.pdf$/i); }
    if (afterPdf.length <= beforePdf.length) throw new Error('A csoportos beszélgetés PDF exportja nem hozott létre fájlt.');
    const gpdf = afterPdf.find((f) => !beforePdf.includes(f));
    const gbuf = fs.readFileSync(exportDir + '/' + gpdf);
    if (gbuf.slice(0, 5).toString('latin1') !== '%PDF-') throw new Error('A csoportos PDF nem valódi PDF.');
    const { PDFDocument: PdfDoc2 } = require('pdf-lib');
    const gdoc = await PdfDoc2.load(gbuf);
    console.log('   group pdf:', gpdf, '| bytes:', gbuf.length, '| pages:', gdoc.getPageCount(), '| title:', gdoc.getTitle());
    if (gdoc.getPageCount() < 1 || gbuf.length < 20000) throw new Error('A csoportos PDF hiányos: ' + gbuf.length + ' bájt, ' + gdoc.getPageCount() + ' oldal.');
    await win.waitForTimeout(300);
    // és képként (PNG)
    const beforePng = listExt(/\.png$/i);
    await tbClick('#exportImgBtn');
    let afterPng = beforePng;
    for (let i = 0; i < 60 && afterPng.length <= beforePng.length; i++) { await win.waitForTimeout(300); afterPng = listExt(/\.png$/i); }
    if (afterPng.length <= beforePng.length) throw new Error('A csoportos beszélgetés képként mentése nem hozott létre PNG-t.');
    const gpng = afterPng.find((f) => !beforePng.includes(f));
    const pbuf = fs.readFileSync(exportDir + '/' + gpng);
    if (!(pbuf[0] === 0x89 && pbuf[1] === 0x50 && pbuf[2] === 0x4e && pbuf[3] === 0x47)) throw new Error('A csoportos kép nem PNG.');
    console.log('   group png:', gpng, '| bytes:', pbuf.length);
    await win.waitForTimeout(400);
    await shot('147-group-chat-export');
  });
  await step('0.4.0 adaptív fejléc: oldalpanel nélkül minden gomb a fejlécben, panel nyitva a „…” menü veszi át a kiesőket, semmi nem lóg ki', async () => {
    await dismissModals(); await backToChat();
    await win.waitForTimeout(400);
    const measure = () => win.evaluate(() => {
      const top = document.querySelector('#topbar');
      const more = document.querySelector('#topbarMoreBtn');
      const menuEl = document.querySelector('#topbarMoreMenu');
      const inline = [...document.querySelectorAll('.topbar-right > *')]
        .filter((el) => el !== more && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
        .map((el) => el.id || String(el.className).split(' ')[0]);
      const menu = menuEl ? [...menuEl.children].map((el) => el.id || String(el.className).split(' ')[0]) : [];
      return {
        win: window.innerWidth, compact: top.classList.contains('tb-compact'), moreHidden: more ? more.hidden : true,
        overflow: top.scrollWidth - top.clientWidth, inline, menu, menuHidden: menuEl ? menuEl.hidden : true,
        panelOpen: document.body.classList.contains('panel-open'),
      };
    });
    const closed = await measure();
    console.log('   topbar (panel zárva):', JSON.stringify({ win: closed.win, compact: closed.compact, moreHidden: closed.moreHidden, overflow: closed.overflow, inline: closed.inline.length, menu: closed.menu.length }));
    if (closed.panelOpen) throw new Error('Az oldalpanel nyitva maradt a mérés előtt.');
    if (closed.overflow > 1) throw new Error('A fejléc túlcsordul oldalpanel nélkül: ' + closed.overflow + ' px');
    if (!closed.moreHidden || closed.menu.length) throw new Error('Oldalpanel nélkül nem kell „…” menü: ' + JSON.stringify({ h: closed.moreHidden, m: closed.menu.length }));
    for (const id of ['compareBtn', 'memoryBtn', 'exportPdfBtn', 'chatSearchBtn']) {
      if (!closed.inline.includes(id)) throw new Error('Oldalpanel nélkül a(z) ' + id + ' nincs a fejlécben: ' + closed.inline.join(','));
    }
    // Oldalpanel nyitva: a fejléc összehúzódik, a kieső gombok a „…” menübe kerülnek, de semmi nem lóg ki.
    await ensurePanel('notes');
    await win.waitForFunction(() => document.body.classList.contains('panel-open'), null, { timeout: 5000 });
    await win.waitForTimeout(500);
    const open = await measure();
    console.log('   topbar (panel nyitva):', JSON.stringify({ compact: open.compact, moreHidden: open.moreHidden, overflow: open.overflow, inline: open.inline, menu: open.menu }));
    if (open.overflow > 1) throw new Error('A fejléc túlcsordul az oldalpanellel: ' + open.overflow + ' px');
    if (open.moreHidden || open.menu.length < 1) throw new Error('Oldalpanel nyitva nincs „…” menü: ' + JSON.stringify({ h: open.moreHidden, m: open.menu.length }));
    // A „…” menü nyílik, és a kiesett gombok felirattal látszanak benne (a fejlécben rejtett felirat is).
    await win.locator('#topbarMoreBtn').click();
    await win.waitForFunction(() => { const m = document.querySelector('#topbarMoreMenu'); return m && !m.hidden && m.children.length > 0; }, null, { timeout: 3000 });
    const menuInfo = await win.evaluate(() => {
      const rows = [...document.querySelectorAll('#topbarMoreMenu > *')];
      const cmp = document.querySelector('#topbarMoreMenu #compareBtn');
      const lbl = cmp ? cmp.querySelector('.btn-label') : null;
      return {
        rows: rows.length, labels: rows.map((r) => (r.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean),
        cmpLabel: lbl ? getComputedStyle(lbl).display : null,
        rect: (() => { const r = document.querySelector('#topbarMoreMenu').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })(),
      };
    });
    console.log('   topbar menu:', JSON.stringify(menuInfo).slice(0, 420));
    if (menuInfo.rows < 1) throw new Error('A „…” menü üres.');
    if (menuInfo.cmpLabel && menuInfo.cmpLabel === 'none') throw new Error('A menüben a rejtett gombfelirat nem látszik: ' + menuInfo.cmpLabel);
    if (!menuInfo.labels.some((l) => l.includes('Összehasonlítás'))) throw new Error('A menüben nincs ott az Összehasonlítás: ' + menuInfo.labels.join(' | '));
    await shot('148-adaptive-topbar-menu');
    // A menü egyik gombja valóban működik: az Összehasonlítás megnyitja a modált, a menü bezárul.
    await win.locator('#topbarMoreMenu #compareBtn').click();
    await win.waitForFunction(() => { const m = document.querySelector('#modalRoot'); const menu = document.querySelector('#topbarMoreMenu'); return !!(m && m.childElementCount && (m.innerText || '').trim().length) && !!menu && menu.hidden; }, null, { timeout: 5000 });
    // A modál és az oldalpanel bezárása után a fejléc visszaáll a teljes, menü nélküli állapotra.
    await dismissModals(); await backToChat();
    await win.waitForTimeout(500);
    const back = await measure();
    console.log('   topbar (panel újra zárva):', JSON.stringify({ compact: back.compact, moreHidden: back.moreHidden, overflow: back.overflow, inline: back.inline.length, menu: back.menu.length }));
    if (back.panelOpen || back.overflow > 1 || !back.moreHidden || back.menu.length) throw new Error('A panel bezárása után nem állt vissza a teljes fejléc: ' + JSON.stringify(back).slice(0, 220));
  });
  /* ------------------------------ 0.4.1 WebPages ------------------------------ */
  let pageId = '';
  await step('0.4.1 WebPages: Oldalak panel – inspiráció és Új létrehozás (a prompt a chatbe kerül)', async () => {
    await dismissModals();
    await ensurePanel('pages');
    await win.waitForFunction(() => document.querySelectorAll('.pages-idea-card').length >= 8 && !!document.querySelector('#pgIdea') && !!document.querySelector('#pgList'), null, { timeout: 15000 });
    const head = await win.evaluate(() => ({
      title: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
      ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim(),
      ideas: document.querySelectorAll('.pages-idea-card').length,
      create: !!document.querySelector('#pgCreateBtn') && !!document.querySelector('#pgCreateSend'),
    }));
    console.log('   Oldalak panel:', JSON.stringify(head));
    if (!/WebPages/.test(head.title)) throw new Error('Az Oldalak panel címe nem a WebPages: ' + head.title);
    if (!head.create) throw new Error('Hiányzik az Új létrehozás (Beírás a chatbe / Küldés most).');
    if (head.ideas < 8) throw new Error('Kevesebb mint 8 inspirációs ötlet: ' + head.ideas);
    // Ötlet kártya: kitölti a leírást és a címet.
    await win.locator('.pages-idea-card[data-pg-idea="0"]').click();
    await win.waitForTimeout(250);
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#pgIdea').value, title: document.querySelector('#pgTitle').value, active: document.querySelectorAll('.pages-idea-card.active').length }));
    if (!filled.idea || filled.idea.length < 20 || !filled.title) throw new Error('Az ötlet kártya nem töltötte ki a mezőket: ' + JSON.stringify(filled));
    if (filled.active !== 1) throw new Error('Az ötlet kártya nincs kijelölve: ' + filled.active);
    // „Beírás a chatbe”: a prompt az éppen nyitott chat beírómezőjébe kerül (nem megy el azonnal).
    await win.locator('#pgCreateBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('WebPages stúdió'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!comp.includes('Készíts egy weboldalt a WebPages stúdióval.') || !comp.includes(filled.title)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 160));
    if (!/create_page/.test(comp) || !/publish_page/.test(comp)) throw new Error('A prompt nem mondja meg az AI-nak a WebPages eszközöket.');
    const notSent = await win.evaluate(() => !document.querySelector('#sendBtn.stop'));
    if (!notSent) throw new Error('A „Beírás a chatbe” azonnal elküldte a promptot.');
    await shot('149-pages-panel');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
  });

  await step('0.4.1 WebPages: oldal létrehozása, előnézet, közzététel a Firestore-utánzatba, QR', async () => {
    await ensurePanel('pages');
    const created = await win.evaluate(() => window.treeai.invoke('pages:create', {
      title: 'Kerti napló',
      description: 'Bemutató oldal a kertészetnek',
      html: '<!doctype html><html lang="hu"><head><meta charset="utf-8"><title>Kerti napló</title><style>body{font-family:sans-serif;background:#eef7ee;color:#234;padding:24px}h1{color:#2c6e49}</style></head><body><h1>Kerti napló</h1><p>Mit ültettem ma?</p><ul><li>Paradicsom</li><li>Bazsalikom</li></ul><script>document.body.dataset.kert = String((localStorage.getItem("ta-proba")||"0"));localStorage.setItem("ta-proba","1");</script></body></html>'
    }));
    if (!created || !created.ok) throw new Error('Az oldal létrehozása nem sikerült: ' + JSON.stringify(created));
    pageId = created.page.id;
    console.log('   új oldal:', pageId, '| közzétételi cím:', created.page.url || '(még nincs)');
    if (!/^[a-z0-9-]+-[a-z0-9]{4}$/.test(pageId)) throw new Error('Az oldal azonosítója nem rövid, olvasható slug+kód: ' + pageId);
    await win.waitForFunction((id) => !!document.querySelector(`.pgcard[data-id="${id}"], .pgcard [data-id="${id}"]`), pageId, { timeout: 8000 });
    const draft = await win.evaluate((id) => {
      const card = document.querySelector(`.pgcard [data-id="${id}"]`)?.closest('.pgcard') || document.querySelector('.pgcard');
      return { text: (card ? card.innerText : '').replace(/\s+/g, ' ').trim(), badge: card && card.querySelector('.pgbadge') ? card.querySelector('.pgbadge').className : '' };
    }, pageId);
    if (!/Kerti napló/.test(draft.text)) throw new Error('Az oldal kártyája nem a Kerti napló: ' + draft.text.slice(0, 120));
    if (!/draft|piszkozat/i.test(draft.badge + ' ' + draft.text)) throw new Error('A piszkozat jelvény hiányzik: ' + JSON.stringify(draft).slice(0, 160));
    await shot('150-pages-draft');
    // Előnézet: a helyi munkamappából, a beépített böngészőben (127.0.0.1-es előnézeti kiszolgáló).
    await win.locator(`[data-pg-act="preview"][data-id="${pageId}"]`).click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'browser' && !!document.querySelector('#browserAddress'), null, { timeout: 10000 });
    const pv = await win.evaluate(() => ({ tab: state.panel.tab, url: (document.querySelector('#browserAddress') || {}).value || '' }));
    console.log('   előnézet:', JSON.stringify(pv));
    if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(pv.url)) throw new Error('Az előnézet nem a helyi kiszolgálóról nyílt: ' + pv.url);
    const pvHtml = await (await fetch(pv.url)).text();
    if (!/Kerti napló/.test(pvHtml)) throw new Error('Az előnézeti oldal nem a létrehozott oldalt tartalmazza.');
    // Vissza az Oldalak panelre, majd közzététel.
    await ensurePanel('pages');
    await win.locator(`[data-pg-act="publish"][data-id="${pageId}"]`).click();
    await win.waitForFunction((id) => {
      const btn = document.querySelector(`[data-pg-act="publish"][data-id="${id}"]`);
      return !!btn && !btn.disabled && btn.textContent && /Újraközzététel/.test(btn.textContent);
    }, pageId, { timeout: 15000 });
    const pub = await win.evaluate((id) => {
      const card = document.querySelector(`.pgcard [data-id="${id}"]`)?.closest('.pgcard');
      return { text: (card ? card.innerText : '').replace(/\s+/g, ' ').trim(), links: card ? [...card.querySelectorAll('a')].map((a) => a.href) : [], badge: card && card.querySelector('.pgbadge') ? card.querySelector('.pgbadge').className : '' };
    }, pageId);
    console.log('   közzététel után:', JSON.stringify(pub).slice(0, 320));
    if (!/treeai-app\.web\.app\/pages\//.test(pub.text)) throw new Error('A közzétett oldal URL-je nem látszik a kártyán: ' + pub.text.slice(0, 200));
    if (!/pub|közzétett/i.test(pub.badge)) throw new Error('A közzétéve jelvény hiányzik: ' + pub.badge);
    // A Firestore-utánzatban megjelent a dokumentum és a darab.
    const doc = firestoreMock.docs().find((d) => d.key === `treeaiPages/${pageId}`);
    if (!doc) throw new Error('A treeaiPages/' + pageId + ' dokumentum nem került a Firestore-utánzatba.');
    const f = doc.fields || {};
    if (f.published.booleanValue !== true) throw new Error('A dokumentumban published != true.');
    if (f.title.stringValue !== 'Kerti napló') throw new Error('A dokumentum címe nem egyezik: ' + JSON.stringify(f.title));
    if (f.version.integerValue !== '1' && f.version.integerValue !== 1) throw new Error('A verzió nem 1: ' + JSON.stringify(f.version));
    if (!f.uid || !f.uid.stringValue) throw new Error('A tulajdonos uid nincs a dokumentumban.');
    if (!f.url || f.url.stringValue !== `https://treeai-app.web.app/pages/${pageId}`) throw new Error('A dokumentum url mezője nem a nyilvános cím: ' + JSON.stringify(f.url));
    const chunk = firestoreMock.docs().find((d) => d.key === `treeaiPages/${pageId}/chunks/0`);
    if (!chunk) throw new Error('A darab (chunks/0) nem került fel.');
    const chunkHtml = chunk.fields.data.stringValue;
    if (!/<h1>Kerti napló<\/h1>/.test(chunkHtml)) throw new Error('A feltöltött csomag nem a megírt HTML-t tartalmazza.');
    if (!chunkHtml.includes(`ta:${pageId}:`)) throw new Error('A csomagban nincs benne a localStorage névtér shim (ta:<pageId>:).');
    if (!/data-treeai-storage="1"/.test(chunkHtml)) throw new Error('A localStorage shim jelölője hiányzik a csomagból.');
    console.log('   Firestore doc:', JSON.stringify({ published: f.published, version: f.version, chunks: f.chunks, size: f.size, uid: String(f.uid.stringValue).slice(0, 6) + '…', owner: f.owner ? String(f.owner.stringValue).slice(0, 6) + '…' : '' }));
    await shot('151-pages-published');
    // QR: a megosztó panel a linkkel és a QR-kóddal.
    await win.locator(`[data-pg-act="qr"][data-id="${pageId}"]`).click();
    await win.waitForFunction(() => { const q = document.querySelector('.pgcard-qr'); return !!q && !!q.querySelector('.pgcard-qr-code svg') && /treeai-app\.web\.app\/pages\//.test(q.innerText || ''); }, null, { timeout: 6000 });
    const qr = await win.evaluate(() => { const q = document.querySelector('.pgcard-qr'); const svg = q.querySelector('.pgcard-qr-code svg'); const path = svg.querySelector('path'); const d = path ? (path.getAttribute('d') || '') : ''; return { text: q.innerText.replace(/\s+/g, ' ').trim(), modules: (d.match(/M/g) || []).length, vb: svg.getAttribute('viewBox') || '' }; });
    console.log('   QR:', JSON.stringify(qr).slice(0, 200));
    if (qr.modules < 100) throw new Error('A QR-kód nem valódi QR (túl kevés sötét modul): ' + qr.modules);
    if (!/^0 0 (29|33|37|41|45) \1$/.test(qr.vb)) throw new Error('A QR-kód rácsa nem szabványos méretű: ' + qr.vb);
    await shot('152-pages-qr');
    await win.locator(`[data-pg-act="qr"][data-id="${pageId}"]`).click();
  });

  await step('0.4.1 WebPages: oldal-kártya a chatben és a gombja (Oldalak panel)', async () => {
    await ensurePanel('notes');
    const pgInject = (id) => win.evaluate((id) => {
      const html = window.TreeCards.pageCard({ type: 'page', id, title: 'Kerti napló', description: 'Bemutató oldal a kertészetnek', url: 'https://treeai-app.web.app/pages/' + id, published: true, version: 1, updatedAt: Date.now() });
      const old = document.getElementById('pgCardTestHost'); if (old) old.remove();
      const host = document.createElement('div'); host.id = 'pgCardTestHost'; host.innerHTML = html;
      host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:400;width:420px;max-width:90vw;background:var(--surface,#fff);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.28);padding:12px';
      // A kártya a valódi chatben a #chatScroll delegált kattintás-kezelőjére hallgat, ezért oda tesszük.
      (document.querySelector('#chatScroll') || document.body).appendChild(host);
      const c = host.querySelector('.pgc');
      return { html: c ? c.outerHTML : '', text: (c ? c.innerText : '').replace(/\s+/g, ' ').trim(), buttons: c ? [...c.querySelectorAll('button')].map((b) => ({ act: Object.keys(b.dataset).filter((k) => k.startsWith('page')).map((k) => k + '=' + b.dataset[k]).join(','), label: (b.innerText || '').trim() })) : [] };
    }, id);
    let card = await pgInject(pageId);
    console.log('   chat-kártya gombjai:', JSON.stringify(card.buttons));
    if (!card.text.includes('Kerti napló') || !card.text.includes('treeai-app.web.app/pages/' + pageId)) throw new Error('A chat-kártya nem a címet és az URL-t mutatja: ' + card.text.slice(0, 160));
    const acts = card.buttons.map((b) => b.act).join(' ');
    for (const need of ['pageOpen', 'pageRepublish', 'pageCopy', 'pagePanel']) if (!acts.includes(need)) throw new Error('A chat-kártyáról hiányzik a gomb: ' + need + ' (' + acts + ')');
    await win.waitForTimeout(500);
    // Ha a chat közben újrarajzolódott (és a próba-kártya eltűnt), újra beszúrjuk.
    if (!(await win.evaluate(() => !!document.querySelector('#pgCardTestHost [data-page-panel]')))) card = await pgInject(pageId);
    await shot('153-pages-chat-card');
    // A kártya „Oldalak panel” gombja a delegáláson át megnyitja az Oldalak panelt.
    if (!(await win.evaluate(() => !!document.querySelector('#pgCardTestHost [data-page-panel]')))) card = await pgInject(pageId);
    await win.locator('#pgCardTestHost [data-page-panel]').click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'pages' && !!document.querySelector('.pages-shell'), null, { timeout: 6000 });
    await win.evaluate(() => { const h = document.querySelector('#pgCardTestHost'); if (h) h.remove(); });
    await win.waitForFunction((id) => !!document.querySelector(`[data-pg-act="unpublish"][data-id="${id}"]`), pageId, { timeout: 8000 }).catch(() => {});
    await win.evaluate((id) => { if (window.__pagesChanged) window.__pagesChanged({ action: 'test' }); }, pageId);
    await win.waitForFunction((id) => !!document.querySelector(`[data-pg-act="unpublish"][data-id="${id}"]`), pageId, { timeout: 8000 });
  });

  await step('0.4.1 WebPages: visszavonás, újraközzététel, törlés megerősítéssel', async () => {
    await ensurePanel('pages');
    // Visszavonás: az oldal eltűnik a nyilvános címről, a munkamappa megmarad.
    await win.locator(`[data-pg-act="unpublish"][data-id="${pageId}"]`).click();
    await win.waitForFunction((id) => { const b = document.querySelector(`[data-pg-act="publish"][data-id="${id}"]`); return !!b && /Közzététel/.test(b.textContent) && !/Újra/.test(b.textContent); }, pageId, { timeout: 15000 });
    const off = firestoreMock.docs().find((d) => d.key === `treeaiPages/${pageId}`);
    if (!off || off.fields.published.booleanValue !== false) throw new Error('A visszavonás után a dokumentum published mezője nem false.');
    if (firestoreMock.docs().some((d) => d.key === `treeaiPages/${pageId}/chunks/0`)) throw new Error('A visszavonás után a darabok nem törlődtek.');
    // Újraközzététel: a verzió nő.
    await win.locator(`[data-pg-act="publish"][data-id="${pageId}"]`).click();
    await win.waitForFunction((id) => { const b = document.querySelector(`[data-pg-act="publish"][data-id="${id}"]`); return !!b && /Újraközzététel/.test(b.textContent); }, pageId, { timeout: 15000 });
    const again = firestoreMock.docs().find((d) => d.key === `treeaiPages/${pageId}`);
    if (!again || again.fields.published.booleanValue !== true) throw new Error('Az újraközzététel nem állította vissza a published=true-t.');
    const ver = Number(again.fields.version.integerValue || again.fields.version.doubleValue || 0);
    if (ver !== 2) throw new Error('Az újraközzététel után a verzió nem 2: ' + ver);
    // Törlés: megerősítő ablak, utána az oldal és a munkamappa is eltűnik.
    await win.locator(`[data-pg-act="delete"][data-id="${pageId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#modalRoot [data-confirm]'), null, { timeout: 5000 });
    const msg = await win.evaluate(() => (document.querySelector('#modalRoot') || {}).innerText || '');
    if (!/törl/i.test(msg) || !/Kerti napló/.test(msg)) throw new Error('A törlés megerősítő ablak szövege nem megfelelő: ' + msg.slice(0, 160));
    await shot('154-pages-delete-confirm');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => !document.querySelector(`.pgcard [data-id="${id}"]`), pageId, { timeout: 15000 });
    const gone = await win.evaluate(() => window.treeai.invoke('pages:state'));
    if ((gone.pages || []).some((p) => p.id === pageId)) throw new Error('A törölt oldal még szerepel a listában.');
    const dir = require('path').join(dataDir, 'pages', pageId);
    if (fs.existsSync(dir)) throw new Error('A törölt oldal munkamappája megmaradt: ' + dir);
    const remote = firestoreMock.docs().find((d) => d.key === `treeaiPages/${pageId}`);
    if (remote && remote.fields.published && remote.fields.published.booleanValue !== false) throw new Error('A törlés után a felhőbeli dokumentum még közzétett.');
    if (firestoreMock.docs().some((d) => d.key.startsWith(`treeaiPages/${pageId}/chunks/`))) throw new Error('A törlés után a darabok megmaradtak a felhőben.');
  });
  await step('0.4.1 MCP-szerver: egykattintásos csatlakozás – valódi írás ideiglenes beállításfájlba (Claude Desktop, Cursor, Claude Code)', async () => {
    await dismissModals(); await backToChat();
    const cl = await win.evaluate(() => window.treeai.invoke('mcpsrv:clients'));
    if (!cl || !cl.ok || !Array.isArray(cl.clients) || cl.clients.length !== 3) throw new Error('Nem három ismert MCP-kliens jött: ' + JSON.stringify(cl).slice(0, 200));
    const ids = cl.clients.map((c) => c.id).sort().join(',');
    if (ids !== 'claude-code,claude-desktop,cursor') throw new Error('A kliensek listája hibás: ' + ids);
    const tmpDir = path.join(dataDir, 'mcp-clients-test');
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    // 0) Ha a kliens mappája sincs meg: nem ír, jelzi és a másolható bejegyzést adja
    const r0 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'claude-desktop', configPath: p }), path.join(tmpDir, 'nincs-ilyen-kliens', 'claude_desktop_config.json'));
    if (r0.ok || !r0.notInstalled || !/mcpServers/.test(r0.config || '')) throw new Error('Hiányzó kliensnél nem a másolható bejegyzést adja: ' + JSON.stringify(r0).slice(0, 220));
    if (fs.existsSync(path.join(tmpDir, 'nincs-ilyen-kliens'))) throw new Error('Hiányzó kliensnél mégis létrehozott mappát.');
    // 1) Claude Desktop: a kliens mappája megvan, a beállításfájl még nem -> létrehozza, stdio híd bejegyzéssel
    const cdPath = path.join(tmpDir, 'claude-desktop', 'claude_desktop_config.json');
    fs.mkdirSync(path.dirname(cdPath), { recursive: true });
    const r1 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'claude-desktop', configPath: p }), cdPath);
    console.log('   mcp connect (new claude-desktop):', JSON.stringify({ ok: r1.ok, action: r1.action, path: r1.path, backup: !!r1.backup }).slice(0, 240));
    if (!r1.ok || r1.action !== 'added' || r1.path !== cdPath) throw new Error('Az új Claude Desktop beállítás nem jött létre: ' + JSON.stringify(r1).slice(0, 240));
    if (!fs.existsSync(cdPath)) throw new Error('Nem jött létre a beállításfájl: ' + cdPath);
    const cd1 = JSON.parse(fs.readFileSync(cdPath, 'utf8'));
    const e1 = cd1.mcpServers && cd1.mcpServers.treeai;
    if (!e1 || !e1.command || !Array.isArray(e1.args) || !e1.args.some((a) => /treeai-mcp-stdio\.js$/.test(a))) throw new Error('A Claude Desktop bejegyzés nem megfelelő: ' + JSON.stringify(cd1).slice(0, 240));
    if (!e1.env || e1.env.ELECTRON_RUN_AS_NODE !== '1' || !e1.env.TREEAI_DATA_DIR) throw new Error('A Claude Desktop bejegyzés környezete hiányos: ' + JSON.stringify(e1.env || {}).slice(0, 200));
    const bridge = e1.args.find((a) => /treeai-mcp-stdio\.js$/.test(a));
    if (!fs.existsSync(bridge)) throw new Error('A stdio híd nem készült el: ' + bridge);
    // 2) Meglévő beállítás megőrzése + biztonsági mentés
    const other = { theme: 'dark', mcpServers: { masik: { command: 'node', args: ['masik.js'] } } };
    fs.writeFileSync(cdPath, JSON.stringify(other, null, 2));
    const r2 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'claude-desktop', configPath: p }), cdPath);
    if (!r2.ok || r2.action !== 'added') throw new Error('A meglévő beállításba írás nem sikerült: ' + JSON.stringify(r2).slice(0, 240));
    const cd2 = JSON.parse(fs.readFileSync(cdPath, 'utf8'));
    if (cd2.theme !== 'dark' || !cd2.mcpServers.masik || !cd2.mcpServers.treeai) throw new Error('A meglévő beállítás nem maradt meg: ' + JSON.stringify(cd2).slice(0, 240));
    if (!r2.backup || !fs.existsSync(r2.backup) || !/treeai-bak-/.test(path.basename(r2.backup))) throw new Error('Nem készült biztonsági mentés: ' + r2.backup);
    const bak = JSON.parse(fs.readFileSync(r2.backup, 'utf8'));
    if (bak.mcpServers && bak.mcpServers.treeai) throw new Error('A biztonsági mentésben már benne van a treeai bejegyzés.');
    // újracsatlakozás: nem duplázódik, a másik szerver megmarad
    const r2b = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'claude-desktop', configPath: p }), cdPath);
    const cd2b = JSON.parse(fs.readFileSync(cdPath, 'utf8'));
    if (!r2b.ok || r2b.action !== 'updated' || Object.keys(cd2b.mcpServers).sort().join(',') !== 'masik,treeai') throw new Error('Az újracsatlakozás elrontotta a szervereket: ' + JSON.stringify({ a: r2b.action, k: Object.keys(cd2b.mcpServers) }));
    // 3) Cursor: HTTP bejegyzés a helyi szerver URL-jével és a Bearer tokennel
    const curPath = path.join(tmpDir, 'cursor', 'mcp.json');
    fs.mkdirSync(path.dirname(curPath), { recursive: true });
    const r3 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'cursor', configPath: p }), curPath);
    if (!r3.ok) throw new Error('A Cursor beállítás nem készült el: ' + JSON.stringify(r3).slice(0, 240));
    const cu = JSON.parse(fs.readFileSync(curPath, 'utf8'));
    const ce = cu.mcpServers && cu.mcpServers.treeai;
    if (!ce || ce.type !== 'http' || !/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(ce.url || '') || !/^Bearer .{20,}$/.test(((ce.headers || {}).Authorization) || '')) throw new Error('A Cursor bejegyzés nem HTTP + Bearer: ' + JSON.stringify(cu).slice(0, 240));
    // 4) Claude Code: ugyanígy, a saját útvonalával (itt ideiglenes fájllal)
    const ccPath = path.join(tmpDir, 'claude-code.json');
    const r4 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'claude-code', configPath: p }), ccPath);
    if (!r4.ok) throw new Error('A Claude Code beállítás nem készült el: ' + JSON.stringify(r4).slice(0, 240));
    const ccj = JSON.parse(fs.readFileSync(ccPath, 'utf8'));
    if (!ccj.mcpServers || !ccj.mcpServers.treeai) throw new Error('A Claude Code fájlba nem került be a treeai: ' + JSON.stringify(ccj).slice(0, 200));
    // 5) Hibás JSON: nem ír felül, hibaüzenet
    const badPath = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badPath, '{ ez nem json');
    const r5 = await win.evaluate((p) => window.treeai.invoke('mcpsrv:connect', { client: 'cursor', configPath: p }), badPath);
    if (r5.ok) throw new Error('A hibás JSON-t sikeresként jelezte.');
    if (fs.readFileSync(badPath, 'utf8') !== '{ ez nem json') throw new Error('A hibás JSON-t felülírta.');
    if (!r5.error) throw new Error('A hibás JSON-nál nincs hibaüzenet.');
    console.log('   mcp connect: claude-desktop + cursor + claude-code OK | bad json ->', String(r5.error).slice(0, 110));
    // 6) A felület: Beállítások › Csatlakozók › MCP › MCP szerver – az „Egykattintásos csatlakozás” kártya
    await dismissModals(); await backToChat();
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const mcpTab2 = win.locator('[data-settings-tab="mcp"]');
    await mcpTab2.scrollIntoViewIfNeeded().catch(() => {});
    await mcpTab2.click();
    await win.waitForSelector('[data-mcp-view="server"]', { timeout: 10000 });
    await win.locator('[data-mcp-view="server"]').click();
    await win.waitForSelector('#srvConnectCard', { timeout: 10000 });
    await win.waitForTimeout(400);
    const card = await win.evaluate(() => ({
      rows: [...document.querySelectorAll('#srvConnectCard .srv-connect-row')].map((r) => ({ id: r.dataset.client, state: ((r.querySelector('.srv-connect-state') || {}).textContent || '').trim(), btn: !!r.querySelector('[data-srv-connect]') })),
      title: ((document.querySelector('#srvConnectCard .srv-sub') || {}).textContent || '').trim()
    }));
    console.log('   mcp connect card:', JSON.stringify(card).slice(0, 300));
    if (card.rows.length !== 3 || card.rows.some((r) => !r.btn)) throw new Error('A csatlakozás kártyán nem 3 kliens van gombbal: ' + JSON.stringify(card).slice(0, 240));
    if (!/Egykattintásos csatlakozás/.test(card.title)) throw new Error('A kártya címe nem megfelelő: ' + card.title);
    // A Claude Desktop gombra kattintva: vagy beírja (ha megvan a gép), vagy jelzi, hogy nincs meg, és a másolható bejegyzést mutatja
    await win.locator('#srvConnectCard [data-srv-connect="claude-desktop"]').click();
    await win.waitForFunction(() => {
      const b = document.querySelector('#srvConnectResult');
      const t = [...document.querySelectorAll('.toast')].map((x) => x.textContent || '').join(' | ');
      return (b && b.textContent.trim().length > 0) || /csatlakoztatva|Csatlakoztatva|újraindít/i.test(t);
    }, null, { timeout: 20000 });
    const res = await win.evaluate(() => ({ text: ((document.querySelector('#srvConnectResult') || {}).textContent || '').trim(), cfg: ((document.querySelector('#srvConnectCfg') || {}).textContent || '').trim(), toast: [...document.querySelectorAll('.toast')].map((x) => x.textContent || '').join(' | ') }));
    console.log('   mcp connect click:', JSON.stringify({ text: res.text.slice(0, 110), cfg: res.cfg.slice(0, 80), toast: res.toast.slice(0, 80) }).slice(0, 300));
    if (res.text && !res.cfg) throw new Error('Hibaüzenet van, de a beilleszthető bejegyzés nem látszik.');
    if (res.cfg && !/treeai/.test(res.cfg)) throw new Error('A beilleszthető bejegyzés nem a treeai szerverről szól: ' + res.cfg.slice(0, 120));
    await win.evaluate(() => document.querySelector('#srvConnectCard').scrollIntoView({ block: 'center' }));
    await win.waitForTimeout(400);
    await shot('155-mcp-connect');
    await dismissModals();
  });
  await step('0.4.1 bővítmény áruházi kész: zip letöltése, kiterjesztés mappa, Edge Add-ons anyagok', async () => {
    await dismissModals(); await backToChat();
    const prep = await win.evaluate(() => window.treeai.invoke('extsrv:prepare'));
    if (!prep || !prep.ok) throw new Error('A bővítmény előkészítése nem sikerült: ' + JSON.stringify(prep).slice(0, 240));
    if (!fs.existsSync(path.join(prep.dir, 'manifest.json'))) throw new Error('A kiterjesztés mappájában nincs manifest.json: ' + prep.dir);
    if (!prep.zip || !fs.existsSync(prep.zip)) throw new Error('Nem készült el a bővítmény zip: ' + prep.zip);
    const AdmZip = require('adm-zip');
    const zipNames = new AdmZip(prep.zip).getEntries().map((e) => e.entryName.replace(/\\/g, '/'));
    if (!zipNames.includes('manifest.json')) throw new Error('A zip gyökerében nincs manifest.json: ' + zipNames.slice(0, 8).join(', '));
    const junk = zipNames.filter((n) => n.startsWith('store/') || n === 'README.md' || n.endsWith('.DS_Store'));
    if (junk.length) throw new Error('A zipbe bekerült áruházi anyag vagy README: ' + junk.join(', '));
    for (const need of ['background.js', 'popup.html', 'popup.js', 'popup.css', 'icons/icon128.png']) if (!zipNames.includes(need)) throw new Error('Hiányzik a zipből: ' + need);
    const man = JSON.parse(new AdmZip(prep.zip).readAsText('manifest.json'));
    if (man.manifest_version !== 3) throw new Error('A manifest nem Manifest V3.');
    const extVersion = String(man.version || '');
    if (!prep.zip.endsWith(`treeai-browser-${extVersion}.zip`)) throw new Error('A zip neve nem a manifest verziójával egyezik: ' + prep.zip + ' / ' + extVersion);
    console.log('   extension zip:', prep.zip, '|', zipNames.length, 'fájl |', prep.zipSize, 'bájt | verzió', extVersion);
    // Az áruházi anyagok a repóban (a kiterjesztés store/ mappája): Edge Add-ons leírás, képek, ikon
    const storeDir = path.join(__dirname, '..', 'extensions', 'treeai-browser', 'store');
    if (!fs.existsSync(path.join(storeDir, 'EDGE-ADDONS.md'))) throw new Error('Hiányzik az áruházi leírás: ' + path.join(storeDir, 'EDGE-ADDONS.md'));
    const md = fs.readFileSync(path.join(storeDir, 'EDGE-ADDONS.md'), 'utf8');
    for (const needle of ['Microsoft Edge Add-ons', 'Permissions justification', 'Adatvédelmi nyilatkozat', 'English']) if (!md.includes(needle)) throw new Error('Az áruházi leírásból hiányzik: ' + needle);
    const pngSize = (f) => { const b = fs.readFileSync(f); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
    const want = { 'screenshots/1280x800-1.png': [1280, 800], 'screenshots/1280x800-2.png': [1280, 800], 'screenshots/440x280.png': [440, 280], 'screenshots/1400x560.png': [1400, 560], 'logo-300.png': [300, 300] };
    for (const [rel, [w, h]] of Object.entries(want)) {
      const f = path.join(storeDir, rel);
      if (!fs.existsSync(f)) throw new Error('Hiányzik az áruházi kép: ' + rel);
      const s = pngSize(f);
      if (s.w !== w || s.h !== h) throw new Error(`A(z) ${rel} mérete ${s.w}×${s.h}, nem ${w}×${h}.`);
    }
    console.log('   store assets:', Object.keys(want).length, 'kép rendben |', md.length, 'karakter leírás');
    // A felület: Beállítások › Bővítmény – letöltés gomb, mappa gomb, Edge Add-ons útmutató
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    const extTab2 = win.locator('[data-settings-tab="extension"]');
    await extTab2.scrollIntoViewIfNeeded().catch(() => {});
    await extTab2.click();
    await win.waitForSelector('#extPane #extDownloadZip', { timeout: 10000 });
    await win.waitForTimeout(400);
    const ex = await win.evaluate(() => ({
      zip: ((document.querySelector('#extDownloadZip') || {}).textContent || '').trim(),
      folder: ((document.querySelector('#extOpenFolder') || {}).textContent || '').trim(),
      steps: [...document.querySelectorAll('#extPane .srv-steps li')].map((li) => (li.textContent || '').trim()),
      text: (document.querySelector('#extPane') || {}).innerText || ''
    }));
    if (!/\.zip/.test(ex.zip)) throw new Error('A letöltés gomb szövege nem megfelelő: ' + ex.zip);
    if (!/mappájának megnyitása/i.test(ex.folder)) throw new Error('A mappa gomb szövege nem megfelelő: ' + ex.folder);
    if (ex.steps.length < 5) throw new Error('A betöltési útmutató nem 5 lépéses: ' + ex.steps.length);
    if (!/Edge Add-ons/.test(ex.text)) throw new Error('Az útmutató nem említi az Edge Add-ons áruházat.');
    if (!/Csomagolatlan kiterjesztés betöltése/.test(ex.text)) throw new Error('Az útmutató nem említi a csomagolatlan betöltést.');
    if (/Chrome Web Store/.test(ex.text)) throw new Error('A felületen még szerepel a Chrome Web Store.');
    console.log('   extension pane (0.4.1):', JSON.stringify({ zip: ex.zip.slice(0, 40), folder: ex.folder.slice(0, 40), steps: ex.steps.length }).slice(0, 260));
    await win.evaluate(() => { const b = document.querySelector('#extDownloadZip'); if (b) b.scrollIntoView({ block: 'center' }); });
    await win.waitForTimeout(400);
    await shot('156-extension-pack');
    await dismissModals();
  });
  /* ------------------------------ 0.4.2 TreeDocs + TreeSlides ------------------------------ */
  const stPublishedHtml = (pageId) => { const d = firestoreMock.state.docs.get('treeaiPages/' + pageId); const n = d ? Number((d.fields.chunks || {}).integerValue || 0) : 0; let h = ''; for (let i = 0; i < n; i++) { const c = firestoreMock.state.docs.get('treeaiPages/' + pageId + '/chunks/' + i); if (!c) throw new Error('Hiányzó darab: chunks/' + i); h += c.fields.data.stringValue; } return h; };
  const stExportFiles = (re) => (fs.existsSync(exportDir) ? fs.readdirSync(exportDir).filter((f) => re.test(f)) : []);
  const stWaitNewExport = async (re, before, label, ms = 40000) => {
    const t0 = Date.now();
    for (;;) {
      const fresh = stExportFiles(re).filter((f) => !before.includes(f));
      if (fresh.length) return exportDir + '/' + fresh[0];
      if (Date.now() - t0 > ms) throw new Error('Időtúllépés az exportra: ' + label);
      await win.waitForTimeout(250);
    }
  };
  /* Az exportfájl a megjelenése pillanatában még íródhat: addig várunk, amíg a tartalma érvényes lesz. */
  const stWaitValid = async (file, ok, label, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      let buf = null;
      try { buf = fs.readFileSync(file); } catch (_) { /* még nincs kész */ }
      if (buf && buf.length && ok(buf)) return buf;
      if (Date.now() - t0 > ms) {
        const head = buf ? JSON.stringify(buf.subarray(0, 12).toString('latin1')) : 'nincs fájl';
        throw new Error('Az exportfájl tartalma nem lett érvényes: ' + label + ' (' + file + ', ' + (buf ? buf.length : 0) + ' bájt, eleje: ' + head + ')');
      }
      await win.waitForTimeout(150);
    }
  };
  const stSaved = () => win.evaluate(() => { const el = document.querySelector('#stDocStatus') || document.querySelector('#stSlideStatus'); return el ? (el.textContent || '').trim() : ''; });
  let docStudioId = '';
  let slidesStudioId = '';

  await step('0.4.2 TreeDocs: a Dokumentumok panel – inspiráció, Új létrehozás (a prompt a chatbe kerül)', async () => {
    await dismissModals();
    await ensurePanel('docs');
    await win.waitForFunction(() => !!document.querySelector('[data-panel-view="docs"] .trs-shell[data-st-shell="docs"]') && document.querySelectorAll('[data-panel-view="docs"] .trs-idea-card').length >= 6, null, { timeout: 15000 });
    const head = await win.evaluate(() => ({
      title: (document.querySelector('[data-panel-view="docs"] .trs-title') || {}).innerText || '',
      ideas: document.querySelectorAll('[data-panel-view="docs"] .trs-idea-card').length,
      create: !!document.querySelector('#stDocCreateBtn') && !!document.querySelector('#stDocCreateSend'),
      panel: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
    }));
    console.log('   TreeDocs panel:', JSON.stringify(head));
    if (!/TreeDocs/.test(head.title) || !/\.treedocs/.test(head.title)) throw new Error('A TreeDocs panel címe nem megfelelő: ' + head.title);
    if (!/TreeDocs/.test(head.panel)) throw new Error('A panel fejléce nem a TreeDocs: ' + head.panel);
    if (!head.create) throw new Error('Hiányzik az Új létrehozás (Beírás a chatbe / Küldés most).');
    if (head.ideas < 6) throw new Error('Kevesebb mint 6 inspirációs ötlet: ' + head.ideas);
    await win.locator('[data-panel-view="docs"] .trs-idea-card[data-st-idea="0"]').click();
    await win.waitForTimeout(250);
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#stDocIdea').value, title: document.querySelector('#stDocTitle').value, active: document.querySelectorAll('[data-panel-view="docs"] .trs-idea-card.active').length }));
    if (!filled.idea || filled.idea.length < 30 || !filled.title) throw new Error('Az ötlet kártya nem töltötte ki a mezőket: ' + JSON.stringify(filled).slice(0, 160));
    if (filled.active !== 1) throw new Error('Az ötlet kártya nincs kijelölve: ' + filled.active);
    await win.locator('#stDocCreateBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('TreeDocs stúdió'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/Készíts egy dokumentumot a TreeDocs stúdióval\./.test(comp) || !comp.includes(filled.title)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 160));
    if (!/tree_docs_create/.test(comp) || !/tree_docs_publish/.test(comp)) throw new Error('A prompt nem mondja meg az AI-nak a TreeDocs eszközöket.');
    if (await win.evaluate(() => !!document.querySelector('#sendBtn.stop'))) throw new Error('A „Beírás a chatbe” azonnal elküldte a promptot.');
    await shot('157-docs-panel');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
  });

  await step('0.4.2 TreeDocs: új dokumentum, WYSIWYG szerkesztés (cím, félkövér, címsor, táblázat, oldaltörés, tartalomjegyzék), mentés', async () => {
    await ensurePanel('docs');
    await win.locator('[data-panel-view="docs"] [data-st-act="new"]').click();
    await win.waitForFunction(() => { const sh = document.querySelector('[data-panel-view="docs"] .trs-shell'); return !!sh && sh.dataset.mode === 'edit' && !!document.querySelector('#stDocTitleEdit'); }, null, { timeout: 10000 });
    await win.waitForTimeout(500);
    await win.locator('#stDocTitleEdit').fill('Tavaszi kert napló');
    docStudioId = await win.evaluate(() => STUDIOS_UI.d.id);
    if (!docStudioId) throw new Error('Nem jött létre a dokumentum azonosítója.');
    // gépelés a WYSIWYG lapra igazi billentyűzettel
    await win.locator('#stDocPage').click();
    await win.evaluate(() => { const ed = document.querySelector('#stDocPage'); ed.focus(); const sel = window.getSelection(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); });
    await win.keyboard.type('Kerti napló', { delay: 12 });
    await win.waitForTimeout(250);
    // „Kerti” kijelölése és félkövérré tétele az eszköztárral
    const selOk = await win.evaluate(() => {
      const ed = document.querySelector('#stDocPage');
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { const i = String(n.nodeValue || '').indexOf('Kerti'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 5); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return true; } }
      return false;
    });
    if (!selOk) throw new Error('Nem sikerült kijelölni a szót a dokumentumban.');
    await win.waitForTimeout(200);
    await win.locator('[data-panel-view="docs"] [data-st-cmd="bold"]').click();
    await win.waitForTimeout(300);
    const afterBold = await win.evaluate(() => document.querySelector('#stDocPage').innerHTML);
    if (!/<(b|strong)[^>]*>\s*Kerti\s*<\/(b|strong)>/i.test(afterBold)) throw new Error('A félkövér nem érvényesült: ' + afterBold.slice(0, 200));
    // új sor, címsor 2
    await win.evaluate(() => { const ed = document.querySelector('#stDocPage'); ed.focus(); const sel = window.getSelection(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); });
    await win.keyboard.press('Enter');
    await win.keyboard.type('Első bejegyzés', { delay: 12 });
    await win.waitForTimeout(200);
    await win.locator('[data-panel-view="docs"] [data-st-cmd="h2"]').click();
    await win.waitForTimeout(250);
    let html = await win.evaluate(() => document.querySelector('#stDocPage').innerHTML);
    if (!/<h2[^>]*>/i.test(html) || !/Első bejegyzés/.test(html)) throw new Error('A címsor nem jött létre: ' + html.slice(0, 300));
    // táblázat, oldaltörés, tartalomjegyzék a lap végére
    await win.evaluate(() => { const ed = document.querySelector('#stDocPage'); ed.focus(); const sel = window.getSelection(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); });
    await win.waitForTimeout(200);
    await win.locator('[data-panel-view="docs"] [data-st-cmd="table"]').click();
    await win.waitForTimeout(350);
    await win.locator('[data-panel-view="docs"] [data-st-cmd="pagebreak"]').click();
    await win.waitForTimeout(350);
    await win.locator('[data-panel-view="docs"] [data-st-cmd="toc"]').click();
    await win.waitForTimeout(350);
    html = await win.evaluate(() => document.querySelector('#stDocPage').innerHTML);
    if (!/<table/i.test(html)) throw new Error('A táblázat nem került a dokumentumba: ' + html.slice(-260));
    if (!/page-break/.test(html)) throw new Error('Az oldaltörés nem került a dokumentumba.');
    const tocText = await win.evaluate(() => { const t = document.querySelector('#stDocPage .toc'); return t ? String(t.innerText || '').replace(/\s+/g, ' ').trim() : ''; });
    if (!/Első bejegyzés/.test(tocText)) throw new Error('A tartalomjegyzék nem tartalmazza a címsort: ' + tocText.slice(0, 160));
    // fejléc és lábléc
    await win.locator('#stDocHeader').fill('Tavaszi kert napló – 2026');
    await win.locator('#stDocFooter').fill('Készült a TreeAI TreeDocs stúdiójában');
    await win.waitForFunction(() => { const el = document.querySelector('#stDocStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const saved = await win.evaluate((id) => window.treeai.invoke('studios:get', { kind: 'docs', id }), docStudioId);
    if (!saved || !saved.ok) throw new Error('A dokumentum nem olvasható vissza: ' + JSON.stringify(saved).slice(0, 200));
    const doc = saved.doc;
    if (doc.title !== 'Tavaszi kert napló') throw new Error('A mentett cím nem egyezik: ' + doc.title);
    if (doc.header !== 'Tavaszi kert napló – 2026') throw new Error('A fejléc nem mentődött: ' + JSON.stringify(doc.header));
    if (!/<table/i.test(doc.html) || !/page-break/.test(doc.html) || !/<(b|strong)/i.test(doc.html) || !/class="toc"/.test(doc.html)) throw new Error('A mentett HTML hiányos.');
    console.log('   TreeDocs mentve:', docStudioId, '| html:', doc.html.length, 'karakter | fejléc:', doc.header);
    await shot('158-docs-editor');
  });

  await step('0.4.2 TreeDocs: AI-segéd (írás) és kép generálása a dokumentumba', async () => {
    await ensurePanel('docs');
    const before = await win.evaluate(() => document.querySelector('#stDocPage').innerText.length);
    await win.locator('#stDocAiTask').selectOption('write');
    await win.locator('#stDocAiInstr').fill('Írj egy rövid bekezdést a tavaszi kertészeti teendőkről.');
    await win.locator('[data-panel-view="docs"] [data-st-act="ai-doc"]').click();
    await win.waitForFunction((n) => document.querySelector('#stDocPage').innerText.length > n + 40, before, { timeout: 30000 });
    await win.waitForFunction(() => { const el = document.querySelector('#stDocStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const ai = await win.evaluate(() => ({ len: document.querySelector('#stDocPage').innerText.length, h2: document.querySelectorAll('#stDocPage h2').length }));
    console.log('   AI-írás után:', JSON.stringify(ai));
    if (ai.h2 < 2) throw new Error('Az AI bekezdése nem került a dokumentumba (nincs új címsor): ' + JSON.stringify(ai));
    // Kép generálása: a leírás a párbeszédablakba kerül
    await win.locator('[data-panel-view="docs"] [data-st-act="doc-image-gen"]').click();
    await win.waitForSelector('#promptInput', { timeout: 5000 });
    await win.locator('#promptInput').fill('Naplemente a Balaton felett, akvarell stílusban');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => document.querySelectorAll('#stDocPage img').length >= 1, null, { timeout: 45000 });
    await win.waitForFunction(() => { const el = document.querySelector('#stDocStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const img = await win.evaluate(() => { const i = document.querySelector('#stDocPage img'); return { n: document.querySelectorAll('#stDocPage img').length, src: i ? String(i.getAttribute('src') || '').slice(0, 30) : '', w: i ? i.naturalWidth : 0 }; });
    console.log('   kép a dokumentumban:', JSON.stringify(img));
    if (!/^data:image\//.test(img.src)) throw new Error('A kép nem beágyazott adat URL: ' + img.src);
    await shot('159-docs-ai');
  });

  await step('0.4.2 TreeDocs: export PDF, Word és .treedocs (valódi fájlok), közzététel a Firestore-utánzatba, titkosított szinkron', async () => {
    await ensurePanel('docs');
    const p0 = stExportFiles(/\.pdf$/i);
    await win.locator('[data-panel-view="docs"] [data-st-act="export"][data-format="pdf"]').click();
    const pdfFile = await stWaitNewExport(/\.pdf$/i, p0, 'TreeDocs PDF export');
    const pdfBuf = await stWaitValid(pdfFile, (b) => b.subarray(0, 5).toString('latin1') === '%PDF-', 'TreeDocs PDF');
    if (pdfBuf.length < 8000) throw new Error('A TreeDocs PDF túl kicsi: ' + pdfBuf.length);
    const d0 = stExportFiles(/\.docx$/i);
    await win.locator('[data-panel-view="docs"] [data-st-act="export"][data-format="docx"]').click();
    const docxFile = await stWaitNewExport(/\.docx$/i, d0, 'TreeDocs Word export');
    const docxBuf = fs.readFileSync(docxFile);
    if (docxBuf.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('A Word fájl nem ZIP: ' + docxFile);
    if (!docxBuf.includes('word/document.xml')) throw new Error('A .docx nem tartalmazza a word/document.xml-t.');
    const n0 = stExportFiles(/\.treedocs$/i);
    await win.locator('[data-panel-view="docs"] [data-st-act="export-native"]').click();
    const nativeFile = await stWaitNewExport(/\.treedocs$/i, n0, 'TreeDocs saját formátum');
    const nativeBuf = fs.readFileSync(nativeFile);
    if (nativeBuf.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('A .treedocs nem ZIP csomag: ' + nativeFile);
    { const AdmZip = require('adm-zip'); const z = new AdmZip(nativeBuf); const je = z.getEntry('document.json'); if (!je) throw new Error('A .treedocs nem ZIP+JSON csomag (nincs document.json): ' + nativeFile); const jo = JSON.parse(z.readAsText('document.json')); if (jo.format !== 'treedocs' || !jo.html) throw new Error('A document.json hiányos: ' + nativeFile); }
    console.log('   TreeDocs exportok:', JSON.stringify({ pdf: pdfBuf.length, docx: docxBuf.length, treedocs: nativeBuf.length }));
    await shot('160-docs-export');
    // közzététel
    await win.locator('#stDocPublishBtn').click();
    await win.waitForFunction(() => { const u = document.querySelector('#stDocPubUrl'); return !!u && !u.hidden && /treeai-app\.web\.app\/pages\//.test(u.textContent || ''); }, null, { timeout: 30000 });
    const pubUrl = await win.evaluate(() => document.querySelector('#stDocPubUrl').textContent.trim());
    const pageId = pubUrl.split('/pages/')[1];
    const pdoc = firestoreMock.state.docs.get('treeaiPages/' + pageId);
    if (!pdoc) throw new Error('A közzétett dokumentum nem került a Firestore-utánzatba: ' + pubUrl);
    const pchunk = firestoreMock.state.docs.get('treeaiPages/' + pageId + '/chunks/0');
    if (!pchunk) throw new Error('A közzétett dokumentum HTML-darabja nem került fel.');
    const pubHtml = stPublishedHtml(pageId);
    if (!/Tavaszi kert napló/.test(pubHtml) || !/<table/i.test(pubHtml)) throw new Error('A közzétett HTML nem a dokumentum tartalma: ' + pubHtml.slice(0, 200));
    console.log('   TreeDocs közzétéve:', pubUrl, '| html:', pubHtml.length);
    await shot('161-docs-published');
    // titkosított szinkron: a dokumentum a treeaiNotes/<syncId>/docs gyűjteménybe kerül
    const sres = await win.evaluate(() => window.treeai.invoke('docsSync:now'));
    console.log('   docsSync:now:', JSON.stringify({ ok: sres && sres.ok, pushed: sres && sres.pushed, pulled: sres && sres.pulled, error: sres && sres.error }).slice(0, 220));
    await nsWait(async () => !!firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/docs/${docStudioId}`), 'a dokumentum a Firestore-utánzatban');
    const rdoc = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/docs/${docStudioId}`);
    const payload = nsDecode(nsDocCt(nsRoom, docStudioId));
    if (payload.kind !== 'docs' || !payload.title || !payload.zip) throw new Error('A titkosított dokumentum tartalma hiányos: ' + JSON.stringify({ kind: payload.kind, title: payload.title }).slice(0, 160));
    if (!/Tavaszi kert napló/.test(payload.title)) throw new Error('A titkosított dokumentum címe nem egyezik: ' + payload.title);
    console.log('   titkosított dokumentum a felhőben:', JSON.stringify({ kind: payload.kind, title: payload.title, zip: String(payload.zip).length }));
  });

  await step('0.4.2 TreeSlides: a Diasorok panel – inspiráció, sablonok, Új létrehozás (a prompt a chatbe kerül)', async () => {
    await dismissModals();
    await ensurePanel('slides');
    await win.waitForFunction(() => !!document.querySelector('[data-panel-view="slides"] .trs-shell[data-st-shell="slides"]') && document.querySelectorAll('[data-panel-view="slides"] .trs-idea-card').length >= 6, null, { timeout: 15000 });
    const head = await win.evaluate(() => ({
      title: (document.querySelector('[data-panel-view="slides"] .trs-title') || {}).innerText || '',
      ideas: document.querySelectorAll('[data-panel-view="slides"] .trs-idea-card').length,
      panel: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
    }));
    console.log('   TreeSlides panel:', JSON.stringify(head));
    if (!/TreeSlides/.test(head.title) || !/\.treeslides/.test(head.title)) throw new Error('A TreeSlides panel címe nem megfelelő: ' + head.title);
    if (!/TreeSlides/.test(head.panel)) throw new Error('A panel fejléc nem a TreeSlides: ' + head.panel);
    if (head.ideas < 6) throw new Error('Kevesebb mint 6 inspirációs ötlet: ' + head.ideas);
    await win.locator('[data-panel-view="slides"] .trs-idea-card[data-st-idea="0"]').click();
    await win.waitForTimeout(250);
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#stSlideIdea').value, title: document.querySelector('#stSlideTitle').value }));
    if (!filled.idea || filled.idea.length < 30 || !filled.title) throw new Error('Az ötlet nem töltötte ki a mezőket: ' + JSON.stringify(filled).slice(0, 160));
    await win.locator('#stSlideCreateBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('TreeSlides stúdió'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/Készíts egy diasort a TreeSlides stúdióval\./.test(comp) || !comp.includes(filled.title)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 160));
    if (!/tree_slides_create/.test(comp) || !/tree_slides_publish/.test(comp)) throw new Error('A prompt nem mondja meg az AI-nak a TreeSlides eszközöket.');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
    // sablonok: beépített és saját
    await win.locator('[data-panel-view="slides"] [data-st-act="tpl-toggle"]').click();
    await win.waitForFunction(() => { const b = document.querySelector('#stSlideTplBox'); return !!b && !b.hidden && b.querySelectorAll('.trs-tpl-btn').length >= 5; }, null, { timeout: 6000 });
    const tpl = await win.evaluate(() => ({ n: document.querySelectorAll('#stSlideTplBox .trs-tpl-btn').length, text: String((document.querySelector('#stSlideTplBox') || {}).innerText || '').replace(/\s+/g, ' ').slice(0, 160) }));
    console.log('   TreeSlides sablonok:', JSON.stringify(tpl).slice(0, 240));
    await shot('162-slides-panel');
  });

  await step('0.4.2 TreeSlides: szerkesztő – sablonból új diasor, dia hozzáadás/duplikálás/átrendezés/törlés, mezők, diagram, téma', async () => {
    await ensurePanel('slides');
    const tplId = await win.evaluate(() => { const b = document.querySelector('#stSlideTplBox .trs-tpl-btn'); return b ? String(b.dataset.id || '') : ''; });
    if (!tplId) throw new Error('Nincs használható sablon a listában.');
    await win.locator(`#stSlideTplBox .trs-tpl-btn[data-id="${tplId}"]`).click();
    await win.waitForFunction(() => { const sh = document.querySelector('[data-panel-view="slides"] .trs-shell'); return !!sh && sh.dataset.mode === 'edit' && document.querySelectorAll('#stSlideThumbs .trs-thumb').length >= 2; }, null, { timeout: 10000 });
    slidesStudioId = await win.evaluate(() => STUDIOS_UI.s.id);
    const base = await win.evaluate(() => ({ id: STUDIOS_UI.s.id, n: document.querySelectorAll('#stSlideThumbs .trs-thumb').length, canvas: !!document.querySelector('#stSlidePreview .trs-canvas'), title: document.querySelector('#stSlideTitleEdit').value }));
    console.log('   sablonból készült diasor:', JSON.stringify(base).slice(0, 220));
    if (!slidesStudioId) throw new Error('Nem jött létre a diasor azonosítója.');
    if (!base.canvas) throw new Error('A szerkesztő előnézete nem rajzolja ki a diát.');
    const n0 = base.n;
    // új dia
    await win.locator('[data-panel-view="slides"] [data-st-act="slide-add"]').click();
    await win.waitForFunction((n) => document.querySelectorAll('#stSlideThumbs .trs-thumb').length === n + 1, n0, { timeout: 8000 });
    await win.locator('#stSlTitle').fill('Új ötlet a kertben');
    await win.locator('#stSlBullets').fill('Paradicsom\nBazsalikom\nPetrezselyem');
    await win.waitForTimeout(400);
    const preview = await win.evaluate(() => { const c = document.querySelector('#stSlidePreview .trs-canvas'); return { text: c ? String(c.innerText || '').replace(/\s+/g, ' ').trim() : '', li: document.querySelectorAll('#stSlidePreview .stc-ul li').length }; });
    if (!/Új ötlet a kertben/.test(preview.text) || preview.li !== 3) throw new Error('A dia előnézete nem követi a mezőket: ' + JSON.stringify(preview).slice(0, 200));
    // duplikálás, fel, le, törlés
    const cur0 = await win.evaluate(() => STUDIOS_UI.s.cur);
    await win.locator('[data-panel-view="slides"] [data-st-act="slide-dup"]').click();
    await win.waitForFunction((n) => document.querySelectorAll('#stSlideThumbs .trs-thumb').length === n + 2, n0, { timeout: 8000 });
    await win.waitForTimeout(300);
    const afterDup = await win.evaluate(() => ({ cur: STUDIOS_UI.s.cur, n: document.querySelectorAll('#stSlideThumbs .trs-thumb').length }));
    if (afterDup.cur !== cur0 + 1) throw new Error('A duplikált dia nem lett kijelölve: ' + JSON.stringify(afterDup));
    await win.locator('[data-panel-view="slides"] [data-st-act="slide-up"]').click();
    await win.waitForTimeout(500);
    const afterUp = await win.evaluate(() => STUDIOS_UI.s.cur);
    if (afterUp !== cur0) throw new Error('A dia felmozgatása nem sikerült: ' + afterUp + ' (várt ' + cur0 + ')');
    await win.locator('[data-panel-view="slides"] [data-st-act="slide-down"]').click();
    await win.waitForTimeout(500);
    const afterDown = await win.evaluate(() => STUDIOS_UI.s.cur);
    if (afterDown !== cur0 + 1) throw new Error('A dia lemozgatása nem sikerült: ' + afterDown);
    await win.locator('[data-panel-view="slides"] [data-st-act="slide-del"]').click();
    await win.waitForFunction((n) => document.querySelectorAll('#stSlideThumbs .trs-thumb').length === n + 1, n0, { timeout: 8000 });
    // diagram a mostani dián
    await win.locator('#stSlLayout').selectOption('chart');
    await win.waitForTimeout(300);
    await win.locator('#stSlChartTitle').fill('Betakarítás (kg)');
    await win.locator('#stSlChartLabels').fill('Június, Július, Augusztus');
    await win.locator('#stSlChartValues').fill('12, 28, 45');
    await win.waitForTimeout(500);
    const chart = await win.evaluate(() => ({ svg: !!document.querySelector('#stSlidePreview .stc-chart svg'), bars: document.querySelectorAll('#stSlidePreview .stc-chart svg rect').length, title: String((document.querySelector('#stSlidePreview .stc-chart-title') || {}).textContent || '') }));
    console.log('   diagram a dián:', JSON.stringify(chart));
    if (!chart.svg || chart.bars < 3) throw new Error('A diagram nem rajzolódott ki a dián: ' + JSON.stringify(chart));
    if (!/Betakarítás/.test(chart.title)) throw new Error('A diagram címe nem jelenik meg: ' + chart.title);
    // téma váltás
    const bg0 = await win.evaluate(() => getComputedStyle(document.querySelector('#stSlidePreview .trs-canvas')).backgroundColor);
    await win.locator('#stSlideTheme').selectOption('ocean');
    await win.waitForTimeout(700);
    const bg1 = await win.evaluate(() => getComputedStyle(document.querySelector('#stSlidePreview .trs-canvas')).backgroundColor);
    console.log('   téma háttér:', bg0, '->', bg1);
    if (bg0 === bg1) throw new Error('A téma váltása nem változtatta meg a dia hátterét.');
    await win.waitForFunction(() => { const el = document.querySelector('#stSlideStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const saved = await win.evaluate((id) => window.treeai.invoke('studios:get', { kind: 'slides', id }), slidesStudioId);
    if (!saved || !saved.ok) throw new Error('A diasor nem olvasható vissza.');
    const doc = saved.doc;
    if ((doc.slides || []).length !== n0 + 1) throw new Error('A mentett diák száma nem egyezik: ' + (doc.slides || []).length);
    if ((doc.theme && doc.theme.id) !== 'ocean') throw new Error('A téma nem mentődött: ' + JSON.stringify(doc.theme));
    if (!(doc.slides || []).some((s) => s.layout === 'chart' && (s.chart && (s.chart.values || []).length === 3))) throw new Error('A diagram adatai nem mentődtek.');
    console.log('   TreeSlides mentve:', slidesStudioId, '| diák:', doc.slides.length, '| téma:', doc.theme && doc.theme.id);
    await shot('163-slides-editor');
  });

  await step('0.4.2 TreeSlides: AI – teljes diasor a leírásból, jegyzet és dia átírása', async () => {
    await ensurePanel('slides');
    await win.locator('#stDeckPrompt').fill('Éves beszámoló a kertészeti vállalkozásról');
    await win.locator('#stDeckCount').selectOption('6');
    await win.locator('[data-panel-view="slides"] [data-st-act="ai-deck"]').click();
    await win.waitForFunction(() => { const n = document.querySelectorAll('#stSlideThumbs .trs-thumb').length; return n >= 5 && n <= 10; }, null, { timeout: 30000 });
    await win.waitForFunction(() => { const el = document.querySelector('#stSlideStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const deck = await win.evaluate(() => ({ n: document.querySelectorAll('#stSlideThumbs .trs-thumb').length, title: document.querySelector('#stSlideTitleEdit').value, layouts: (STUDIOS_UI.s.rec.doc.slides || []).map((s) => s.layout) }));
    console.log('   AI diasor:', JSON.stringify(deck).slice(0, 260));
    if (!deck.title) throw new Error('Az AI diasor nem kapott címet.');
    if (!deck.layouts.includes('title') || !deck.layouts.includes('bullets')) throw new Error('Az AI diasor nem változatos elrendezésű: ' + deck.layouts.join(','));
    // jegyzet AI-val az első diához
    await win.locator('#stSlideThumbs .trs-thumb[data-st-thumb="0"]').click();
    await win.waitForTimeout(250);
    await win.locator('[data-panel-view="slides"] [data-st-act="ai-notes"]').click();
    await win.waitForFunction(() => { const el = document.querySelector('#stSlNotes'); return !!el && String(el.value || '').trim().length > 20; }, null, { timeout: 30000 });
    const notes = await win.evaluate(() => String(document.querySelector('#stSlNotes').value || '').trim().slice(0, 90));
    // egy dia átírása utasítással
    await win.locator('#stSlInstr').fill('Legyen rövidebb és meggyőzőbb a cím');
    await win.locator('[data-panel-view="slides"] [data-st-act="ai-slide"]').click();
    await win.waitForFunction(() => { const el = document.querySelector('#stSlideStatus'); return !!el && /^Mentve/.test((el.textContent || '').trim()); }, null, { timeout: 20000 });
    const after = await win.evaluate(() => ({ title: document.querySelector('#stSlTitle').value, notes: document.querySelector('#stSlNotes').value.length }));
    console.log('   AI jegyzet:', JSON.stringify(notes).slice(0, 130), '| dia átírva:', JSON.stringify(after).slice(0, 140));
    if (after.notes < 20) throw new Error('Az előadói jegyzet nem maradt meg.');
    await shot('164-slides-ai');
  });

  await step('0.4.2 TreeSlides: lejátszás – teljes képernyős nézet, lapozás, jegyzetek, Esc', async () => {
    await ensurePanel('slides');
    await win.locator('#stSlidePlayBtn').click();
    await win.waitForFunction(() => { const p = document.querySelector('#stPlayer'); return !!p && !p.hidden && /^1 \/ \d+/.test((document.querySelector('#stPlayerCount') || {}).textContent || ''); }, null, { timeout: 8000 });
    const p1 = await win.evaluate(() => ({ count: document.querySelector('#stPlayerCount').textContent, canvas: !!document.querySelector('#stPlayer .trs-canvas'), playing: document.body.classList.contains('trs-playing'), w: Math.round(document.querySelector('#stPlayer .trs-player-stage').getBoundingClientRect().width) }));
    console.log('   lejátszó:', JSON.stringify(p1));
    if (!p1.canvas || !p1.playing || p1.w < 200) throw new Error('A lejátszó nem a diát mutatja: ' + JSON.stringify(p1));
    await win.keyboard.press('ArrowRight');
    await win.waitForFunction(() => /^2 \//.test((document.querySelector('#stPlayerCount') || {}).textContent || ''), null, { timeout: 3000 });
    await win.keyboard.press('n');
    await win.waitForFunction(() => { const p = document.querySelector('#stPlayer'); return !!p && p.classList.contains('with-notes'); }, null, { timeout: 3000 });
    const p2 = await win.evaluate(() => ({ count: document.querySelector('#stPlayerCount').textContent, notes: String((document.querySelector('.trs-player-notes-text') || {}).innerText || '').slice(0, 80), next: String((document.querySelector('.trs-player-next') || {}).innerText || '') }));
    console.log('   lejátszó lapozás után:', JSON.stringify(p2).slice(0, 220));
    if (!/Következő/.test(p2.next)) throw new Error('A lejátszó nem mutatja a következő diát: ' + p2.next);
    await shot('165-slides-player');
    await win.keyboard.press('Escape');
    await win.waitForFunction(() => { const p = document.querySelector('#stPlayer'); return !!p && p.hidden; }, null, { timeout: 3000 });
    if (await win.evaluate(() => document.body.classList.contains('trs-playing'))) throw new Error('Esc után a lejátszó mód nem állt le.');
  });

  await step('0.4.2 TreeSlides: export PDF, PowerPoint és .treeslides, közzététel a Firestore-utánzatba', async () => {
    await ensurePanel('slides');
    const p0 = stExportFiles(/\.pdf$/i);
    await win.locator('[data-panel-view="slides"] [data-st-act="export"][data-format="pdf"]').click();
    const pdfFile = await stWaitNewExport(/\.pdf$/i, p0, 'TreeSlides PDF export');
    const pdfBuf = await stWaitValid(pdfFile, (b) => b.subarray(0, 5).toString('latin1') === '%PDF-', 'TreeSlides PDF');
    if (pdfBuf.length < 8000) throw new Error('A TreeSlides PDF túl kicsi: ' + pdfBuf.length);
    const q0 = stExportFiles(/\.pptx$/i);
    await win.locator('[data-panel-view="slides"] [data-st-act="export"][data-format="pptx"]').click();
    const pptxFile = await stWaitNewExport(/\.pptx$/i, q0, 'TreeSlides PowerPoint export');
    const pptxBuf = fs.readFileSync(pptxFile);
    if (pptxBuf.subarray(0, 2).toString('latin1') !== 'PK' || !pptxBuf.includes('ppt/presentation.xml')) throw new Error('A .pptx nem valódi PowerPoint csomag: ' + pptxFile);
    const t0 = stExportFiles(/\.treeslides$/i);
    await win.locator('[data-panel-view="slides"] [data-st-act="export-native"]').click();
    const natFile = await stWaitNewExport(/\.treeslides$/i, t0, 'TreeSlides saját formátum');
    const natBuf = fs.readFileSync(natFile);
    if (natBuf.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('A .treeslides nem ZIP csomag: ' + natFile);
    { const AdmZip = require('adm-zip'); const z = new AdmZip(natBuf); const je = z.getEntry('presentation.json'); if (!je) throw new Error('A .treeslides nem ZIP+JSON csomag (nincs presentation.json): ' + natFile); const jo = JSON.parse(z.readAsText('presentation.json')); if (jo.format !== 'treeslides' || !Array.isArray(jo.slides) || !jo.slides.length) throw new Error('A presentation.json hiányos: ' + natFile); }
    console.log('   TreeSlides exportok:', JSON.stringify({ pdf: pdfBuf.length, pptx: pptxBuf.length, treeslides: natBuf.length }));
    await win.locator('#stSlidePublishBtn').click();
    await win.waitForFunction(() => { const u = document.querySelector('#stSlidePubUrl'); return !!u && !u.hidden && /treeai-app\.web\.app\/pages\//.test(u.textContent || ''); }, null, { timeout: 30000 });
    const pubUrl = await win.evaluate(() => document.querySelector('#stSlidePubUrl').textContent.trim());
    const pageId = pubUrl.split('/pages/')[1];
    const pchunk = firestoreMock.state.docs.get('treeaiPages/' + pageId + '/chunks/0');
    if (!pchunk) throw new Error('A közzétett diasor nem került a Firestore-utánzatba: ' + pubUrl);
    const html = stPublishedHtml(pageId);
    if (!/<title>/.test(html) || html.length < 3000 || !/(class="s-title"|class="slide|class="deck)/i.test(html)) throw new Error('A közzétett diasor HTML-je gyanúsan üres: ' + html.slice(0, 200));
    console.log('   TreeSlides közzétéve:', pubUrl, '| html:', html.length);
    await shot('166-slides-published');
  });

  await step('0.4.2 TreeDocs/TreeSlides: a lista állapota és a chat-kártyák (dokumentum és diasor)', async () => {
    await ensurePanel('docs');
    await win.locator('[data-panel-view="docs"] [data-st-act="back"]').click();
    await win.waitForFunction(() => { const sh = document.querySelector('[data-panel-view="docs"] .trs-shell'); return !!sh && sh.dataset.mode === 'list'; }, null, { timeout: 8000 });
    await win.waitForFunction((id) => !!document.querySelector(`[data-panel-view="docs"] .trs-card[data-id="${id}"]`), docStudioId, { timeout: 8000 });
    const card = await win.evaluate((id) => { const c = document.querySelector(`[data-panel-view="docs"] .trs-card[data-id="${id}"]`); return { text: String((c || {}).innerText || '').replace(/\s+/g, ' ').trim(), badge: c && c.querySelector('.trs-badge') ? c.querySelector('.trs-badge').className : '', url: c && c.querySelector('.trs-card-url a') ? c.querySelector('.trs-card-url a').textContent : '' }; }, docStudioId);
    console.log('   TreeDocs lista-kártya:', JSON.stringify(card).slice(0, 260));
    if (!/Tavaszi kert napló/.test(card.text)) throw new Error('A lista-kártya nem a dokumentumot mutatja: ' + card.text.slice(0, 120));
    if (!/pub|Közzétéve/i.test(card.badge + ' ' + card.text)) throw new Error('A közzétéve jelvény hiányzik a listában.');
    if (!/treeai-app\.web\.app\/pages\//.test(card.url)) throw new Error('A közzétett link nem látszik a lista-kártyán: ' + card.url);
    await shot('167-docs-list-published');
    // a chat-kártyák (docCard, slidesCard) a chat területére téve
    const cards = await win.evaluate((ids) => {
      const host = document.createElement('div');
      host.id = 'stCardTestHost';
      host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:400;width:430px;max-width:92vw;background:var(--surface,#fff);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.28);padding:12px;display:flex;flex-direction:column;gap:10px';
      host.innerHTML = window.TreeCards.docCard({ type: 'doc', id: ids.docId, title: 'Tavaszi kert napló', excerpt: 'Kerti napló…', published: true, url: 'https://treeai-app.web.app/pages/p1', version: 2, words: 240, justPublished: true })
        + window.TreeCards.slidesCard({ type: 'slides', id: ids.slidesId, title: 'Éves beszámoló', firstTitle: 'Éves beszámoló', published: true, url: 'https://treeai-app.web.app/pages/p2', version: 1, slideCount: 6, theme: 'Óceán' });
      (document.querySelector('#chatScroll') || document.body).appendChild(host);
      const d = host.querySelector('.docc'); const s = host.querySelector('.slc');
      const info = (el) => el ? { text: String(el.innerText || '').replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('button')].map((b) => Object.keys(b.dataset).join(',') + ':' + String(b.innerText || '').trim()) } : null;
      return { doc: info(d), slides: info(s), one: typeof window.TreeCards.one === 'function' };
    }, { docId: docStudioId, slidesId: slidesStudioId });
    console.log('   chat-kártyák:', JSON.stringify({ doc: cards.doc && cards.doc.buttons, slides: cards.slides && cards.slides.buttons }).slice(0, 400));
    if (!cards.doc || !cards.slides) throw new Error('A chat-kártyák nem készültek el.');
    if (!/Tavaszi kert napló/.test(cards.doc.text) || !/treeai-app\.web\.app\/pages\/p1/.test(cards.doc.text)) throw new Error('A dokumentum-kártya szövege hiányos: ' + cards.doc.text.slice(0, 160));
    const dActs = cards.doc.buttons.join(' ');
    for (const need of ['docOpen', 'docPublish', 'docCopy', 'docPanel']) if (!dActs.includes(need)) throw new Error('A dokumentum-kártyáról hiányzik a gomb: ' + need + ' (' + dActs + ')');
    if (!/Éves beszámoló/.test(cards.slides.text) || !/6 dia/.test(cards.slides.text)) throw new Error('A diasor-kártya szövege hiányos: ' + cards.slides.text.slice(0, 160));
    const sActs = cards.slides.buttons.join(' ');
    for (const need of ['slidesOpen', 'slidesPlay', 'slidesPublish', 'slidesCopy', 'slidesPanel']) if (!sActs.includes(need)) throw new Error('A diasor-kártyáról hiányzik a gomb: ' + need + ' (' + sActs + ')');
    await shot('168-studio-cards');
    await win.evaluate(() => { const h = document.getElementById('stCardTestHost'); if (h) h.remove(); });
  });
  /* ------------------------------ 0.4.3 Játékok (játékstúdió) ------------------------------ */
  let gameKigyoId = '';
  let game3dId = '';
  let gamePageId = '';
  await step('0.4.3 Játékok: a Játékok panel – inspiráció, Új létrehozás (a prompt a chatbe kerül), hat kész sablon', async () => {
    await dismissModals();
    await ensurePanel('games');
    await win.waitForFunction(() => document.querySelectorAll('[data-panel-view="games"] .games-idea-card').length >= 8 && !!document.querySelector('#gmIdea') && !!document.querySelector('#gmList') && document.querySelectorAll('#gmTemplates .games-tpl-card').length >= 6, null, { timeout: 20000 });
    const head = await win.evaluate(() => ({
      title: (document.querySelector('[data-panel-view="games"] .games-title') || {}).innerText || '',
      panel: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
      ideas: document.querySelectorAll('[data-panel-view="games"] .games-idea-card').length,
      tpls: [...document.querySelectorAll('#gmTemplates .games-tpl-card')].map((b) => ({ id: b.dataset.gmTpl, mode: ((b.querySelector('.gtag') || {}).textContent || '').trim(), name: ((b.querySelector('.games-tpl-name') || {}).textContent || '').trim() })),
      create: !!document.querySelector('#gmCreateBtn') && !!document.querySelector('#gmCreateSend'),
      empty: ((document.querySelector('#gmList .games-empty') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    }));
    console.log('   Játékok panel:', JSON.stringify(head).slice(0, 460));
    if (!/Játékok/.test(head.title) || !/Játékok/.test(head.panel)) throw new Error('A Játékok panel címe nem megfelelő: ' + JSON.stringify({ t: head.title, p: head.panel }));
    if (!head.create) throw new Error('Hiányzik az Új létrehozás (Beírás a chatbe / Küldés most).');
    if (head.ideas < 8) throw new Error('Kevesebb mint 8 inspirációs ötlet: ' + head.ideas);
    if (head.tpls.length !== 6) throw new Error('Nem hat kész sablon van: ' + head.tpls.length);
    for (const t of ['urlovok', 'platformer', 'kigyo', 'futkos', '3d-gyujto', '3d-akadaly']) if (!head.tpls.some((x) => x.id === t)) throw new Error('Hiányzó játéksablon: ' + t);
    const n3d = head.tpls.filter((t) => /3D/.test(t.mode)).length;
    if (n3d !== 2) throw new Error('Nem két 3D (Three.js) sablon van: ' + n3d);
    if (!/Még nincs játékod/.test(head.empty)) throw new Error('Az üres lista szövege nem megfelelő: ' + head.empty.slice(0, 120));
    await win.locator('.games-idea-card[data-gm-idea="0"]').click();
    await win.waitForTimeout(250);
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#gmIdea').value, title: document.querySelector('#gmTitle').value, active: document.querySelectorAll('.games-idea-card.active').length }));
    if (!filled.idea || filled.idea.length < 30 || !filled.title) throw new Error('Az ötlet kártya nem töltötte ki a mezőket: ' + JSON.stringify(filled).slice(0, 160));
    if (filled.active !== 1) throw new Error('Az ötlet kártya nincs kijelölve: ' + filled.active);
    await win.locator('#gmCreateBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('Játékok stúdióval'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/Készíts egy böngészős játékot a Játékok stúdióval\./.test(comp) || !comp.includes(filled.title)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 180));
    if (!/create_game/.test(comp) || !/preview_game/.test(comp) || !/publish_game/.test(comp)) throw new Error('A prompt nem mondja meg az AI-nak a Játékok eszközöket.');
    if (await win.evaluate(() => !!document.querySelector('#sendBtn.stop'))) throw new Error('A „Beírás a chatbe” azonnal elküldte a promptot.');
    await shot('169-games-panel');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
  });
  await step('0.4.3 Játékok: sablonból azonnali játék (2D és 3D), borító, munkamappa, élő előnézet valódi HTTP-n', async () => {
    await ensurePanel('games');
    await win.locator('#gmTitle').fill('');
    await win.locator('#gmTemplates .games-tpl-card[data-gm-tpl="kigyo"]').click();
    await win.waitForFunction(() => { const c = document.querySelector('#gmList .gcard'); return !!c && /Neon kígyó/.test(c.innerText) && !!c.querySelector('.gcard-cover-img') && c.querySelector('.gcard-cover-img').naturalWidth > 0; }, null, { timeout: 25000 });
    const c2 = await win.evaluate(() => {
      const c = document.querySelector('#gmList .gcard');
      const img = c.querySelector('.gcard-cover-img');
      return { id: c.dataset.id, name: (c.querySelector('.gcard-name') || {}).textContent, mode: (c.querySelector('.gcard-mode') || {}).textContent, state: (c.querySelector('.gcard-state') || {}).textContent, cover: img ? String(img.getAttribute('src') || '').slice(0, 30) : '', actions: [...c.querySelectorAll('[data-gm-act]')].map((b) => b.dataset.gmAct).sort().join(',') };
    });
    console.log('   2D játék:', JSON.stringify(c2));
    if (!/^data:image\/svg\+xml/.test(c2.cover)) throw new Error('A borító nem beágyazott SVG: ' + c2.cover);
    if (!/2D/.test(c2.mode)) throw new Error('A 2D jelvény hiányzik: ' + c2.mode);
    if (!/Piszkozat/.test(c2.state)) throw new Error('A piszkozat jelvény hiányzik: ' + c2.state);
    for (const need of ['ai', 'delete', 'folder', 'play', 'publish', 'rebuild']) if (!c2.actions.split(',').includes(need)) throw new Error('Hiányzó művelet a kártyán: ' + need + ' (' + c2.actions + ')');
    gameKigyoId = c2.id;
    const gdir = path.join(dataDir, 'games', gameKigyoId);
    if (!fs.existsSync(path.join(gdir, 'index.html'))) throw new Error('Nincs meg a játék munkamappája (index.html): ' + gdir);
    if (!fs.existsSync(path.join(gdir, 'cover.svg'))) throw new Error('Nincs meg a borító (cover.svg).');
    if (fs.existsSync(path.join(gdir, 'three.min.js'))) throw new Error('A 2D játék mappájába feleslegesen bekerült a three.min.js.');
    const h2 = fs.readFileSync(path.join(gdir, 'index.html'), 'utf8');
    if (!/window\.__game/.test(h2) || !/<canvas/i.test(h2)) throw new Error('A sablon HTML-je nem teljes játék (nincs canvas vagy __game hook).');
    // 3D sablon
    await win.locator('#gmTemplates .games-tpl-card[data-gm-tpl="3d-gyujto"]').click();
    await win.waitForFunction(() => document.querySelectorAll('#gmList .gcard').length >= 2 && document.querySelectorAll('#gmList .gcard .gcard-mode.m3d').length >= 1, null, { timeout: 25000 });
    const c3 = await win.evaluate(() => {
      const m = document.querySelector('#gmList .gcard .gcard-mode.m3d');
      const c = m ? m.closest('.gcard') : null;
      const img = c ? c.querySelector('.gcard-cover-img') : null;
      return c ? { id: c.dataset.id, name: (c.querySelector('.gcard-name') || {}).textContent, mode: (c.querySelector('.gcard-mode') || {}).textContent, cover: img ? String(img.getAttribute('src') || '').slice(0, 30) : '' } : null;
    });
    console.log('   3D játék:', JSON.stringify(c3));
    if (!c3 || !/3D/.test(c3.mode) || !/Three\.js/.test(c3.mode)) throw new Error('A 3D jelvény hiányzik: ' + JSON.stringify(c3));
    if (!/^data:image\/svg\+xml/.test(c3.cover)) throw new Error('A 3D játék borítója nem SVG: ' + c3.cover);
    game3dId = c3.id;
    const gdir3 = path.join(dataDir, 'games', game3dId);
    if (!fs.existsSync(path.join(gdir3, 'three.min.js'))) throw new Error('A 3D játék mappájában nincs meg a three.min.js.');
    if (fs.statSync(path.join(gdir3, 'three.min.js')).size < 500000) throw new Error('A three.min.js gyanúsan kicsi.');
    if (!/three\.min\.js/.test(fs.readFileSync(path.join(gdir3, 'index.html'), 'utf8'))) throw new Error('A 3D játék HTML-je nem hivatkozik a three.min.js-re.');
    await shot('170-games-library');
    // Élő előnézet: a 2D játék a helyi kiszolgálóról
    await win.locator(`[data-gm-act="play"][data-id="${gameKigyoId}"]`).click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'browser' && !!document.querySelector('#browserAddress') && /^http:\/\/127\.0\.0\.1:\d+\//.test(document.querySelector('#browserAddress').value || ''), null, { timeout: 15000 });
    const u2 = await win.evaluate(() => document.querySelector('#browserAddress').value);
    const r2 = await fetch(u2);
    const h2srv = await r2.text();
    console.log('   2D előnézet:', u2, 'HTTP', r2.status, h2srv.length, 'bájt');
    if (r2.status !== 200 || !/Neon kígyó/.test(h2srv) || !/window\.__game/.test(h2srv)) throw new Error('A 2D játék előnézete nem a játékot szolgálja ki.');
    // Élő előnézet: a 3D játék és a háttérkönyvtár (three.min.js)
    await ensurePanel('games');
    await win.locator(`[data-gm-act="play"][data-id="${game3dId}"]`).click();
    await win.waitForFunction((prev) => state.panel.open && state.panel.tab === 'browser' && !!document.querySelector('#browserAddress') && /^http:\/\/127\.0\.0\.1:\d+\//.test(document.querySelector('#browserAddress').value || '') && document.querySelector('#browserAddress').value !== prev, u2, { timeout: 15000 });
    const u3 = await win.evaluate(() => document.querySelector('#browserAddress').value);
    const r3 = await fetch(u3); const h3 = await r3.text();
    const r3j = await fetch(u3.replace(/index\.html.*$/, 'three.min.js'));
    const j3 = await r3j.text();
    console.log('   3D előnézet:', u3, 'HTTP', r3.status, '| three.min.js HTTP', r3j.status, j3.length, 'bájt');
    if (r3.status !== 200 || !/three\.min\.js/.test(h3)) throw new Error('A 3D játék előnézete nem a three.min.js-t hivatkozó HTML.');
    if (r3j.status !== 200 || j3.length < 500000) throw new Error('A three.min.js nem tölthető be az előnézetből: HTTP ' + r3j.status + ', ' + j3.length + ' bájt');
    // az indítások száma nő
    const st = await win.evaluate(() => window.treeai.invoke('games:state'));
    const gg = (st.games || []).find((g) => g.id === gameKigyoId);
    if (!gg || !(gg.plays >= 1)) throw new Error('A játék indítása nem növelte a számlálót: ' + JSON.stringify(gg && { plays: gg.plays }));
  });
  await step('0.4.3 Játékok: közzététel a WebPages alá (kind:game a Firestore-utánzatban), QR, visszavonás, újraközzététel', async () => {
    await ensurePanel('games');
    await win.waitForFunction((id) => !!document.querySelector(`[data-gm-act="publish"][data-id="${id}"]`), game3dId, { timeout: 8000 });
    await win.locator(`[data-gm-act="publish"][data-id="${game3dId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); const b = c && c.querySelector('[data-gm-act="publish"]'); return !!c && c.classList.contains('published') && !!b && /Újraközzététel/.test(b.textContent || '') && !b.disabled; }, game3dId, { timeout: 30000 });
    const card = await win.evaluate((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); return { text: String(c.innerText || '').replace(/\s+/g, ' ').trim(), state: (c.querySelector('.gcard-state') || {}).textContent, link: c.querySelector('.gcard-url a') ? c.querySelector('.gcard-url a').href : '', actions: [...c.querySelectorAll('[data-gm-act]')].map((b) => b.dataset.gmAct).sort().join(',') }; }, game3dId);
    console.log('   közzététel után:', JSON.stringify(card).slice(0, 380));
    const m = card.link.match(/^https:\/\/treeai-app\.web\.app\/pages\/([a-z0-9-]+)$/i);
    if (!m) throw new Error('A közzétett játék linkje nem a treeai-app.web.app/pages/ cím: ' + card.link);
    gamePageId = m[1];
    if (!/Közzétéve/.test(card.state)) throw new Error('A közzétéve jelvény hiányzik: ' + card.state);
    for (const need of ['copy', 'open', 'qr', 'unpublish']) if (!card.actions.split(',').includes(need)) throw new Error('Hiányzó művelet közzététel után: ' + need + ' (' + card.actions + ')');
    const doc = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + gamePageId);
    if (!doc) throw new Error('A treeaiPages/' + gamePageId + ' dokumentum nem került a Firestore-utánzatba.');
    const f = doc.fields || {};
    const sv = (k) => (f[k] && f[k].stringValue) || '';
    if (sv('kind') !== 'game') throw new Error('A dokumentum kind mezője nem game: ' + JSON.stringify(f.kind));
    if (sv('gameId') !== game3dId) throw new Error('A dokumentum gameId mezője nem a játéké: ' + sv('gameId'));
    if (sv('mode') !== '3d') throw new Error('A dokumentum mode mezője nem 3d: ' + sv('mode'));
    if (!sv('emoji') || !/^#[0-9a-f]{6}$/i.test(sv('accent')) || !/^#[0-9a-f]{6}$/i.test(sv('accent2'))) throw new Error('A dokumentum szín/emoji jelölései hiányosak: ' + JSON.stringify({ emoji: sv('emoji'), a: sv('accent'), a2: sv('accent2') }));
    if (!sv('genre')) throw new Error('A dokumentum műfaja hiányzik.');
    if (!f.published || f.published.booleanValue !== true) throw new Error('A dokumentum published mezője nem igaz.');
    if (!/Kristályvadász 3D/.test(sv('title'))) throw new Error('A dokumentum címe nem a játék címe: ' + sv('title'));
    const nChunks = Number((f.chunks || {}).integerValue || 0);
    if (!(nChunks >= 1)) throw new Error('A dokumentumban nincs darabszám (chunks).');
    let bundle = '';
    for (let i = 0; i < nChunks; i++) { const c = firestoreMock.docs().find((d) => d.key === `treeaiPages/${gamePageId}/chunks/${i}`); if (!c) throw new Error('Hiányzó csomagdarab: chunks/' + i); bundle += c.fields.data.stringValue; }
    if (!/<canvas/i.test(bundle) || !bundle.includes('data-from="three.min.js"')) throw new Error('A feltöltött csomag nem a 3D játékot tartalmazza beágyazott three.min.js-szel.');
    if (!bundle.includes('data-treeai-storage')) throw new Error('A csomagban nincs benne a localStorage névtér védelem.');
    console.log('   Firestore doc:', JSON.stringify({ kind: sv('kind'), gameId: sv('gameId'), mode: sv('mode'), emoji: sv('emoji'), genre: sv('genre'), chunks: nChunks, size: (f.size || {}).integerValue, version: (f.version || {}).integerValue }));
    await shot('171-games-published');
    // QR
    await win.locator(`[data-gm-act="qr"][data-id="${game3dId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); return !!c && !!c.querySelector('.gcard-qr svg path'); }, game3dId, { timeout: 6000 });
    const qr = await win.evaluate((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); const s = c.querySelector('.gcard-qr svg'); const p = s.querySelector('path'); return { w: s.getAttribute('width'), path: p ? String(p.getAttribute('d') || '').length : 0, url: (c.querySelector('.gcard-qr-text code') || {}).textContent || '' }; }, game3dId);
    console.log('   QR:', JSON.stringify(qr).slice(0, 200));
    if (!(qr.path > 200) || qr.url !== card.link) throw new Error('A QR-kód nem készült el vagy nem a nyilvános linkre mutat: ' + JSON.stringify(qr).slice(0, 160));
    await shot('172-games-qr');
    await win.locator(`[data-gm-act="qr"][data-id="${game3dId}"]`).click();
    // visszavonás
    await win.locator(`[data-gm-act="unpublish"][data-id="${game3dId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); return !!c && !c.classList.contains('published') && !!c.querySelector('.gcard-state.draft'); }, game3dId, { timeout: 20000 });
    const docU = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + gamePageId);
    if (!docU || docU.fields.published.booleanValue !== false) throw new Error('Visszavonás után a dokumentum published mezője nem false.');
    if ((docU.fields.kind || {}).stringValue !== 'game') throw new Error('Visszavonás után a kind:game jelölés elveszett.');
    if (firestoreMock.docs().some((d) => d.key.startsWith(`treeaiPages/${gamePageId}/chunks/`))) throw new Error('Visszavonás után a csomagdarabok megmaradtak.');
    if (!fs.existsSync(path.join(dataDir, 'games', game3dId, 'index.html'))) throw new Error('Visszavonás után a játék munkamappája elveszett.');
    // újraközzététel: a verzió nő
    await win.locator(`[data-gm-act="publish"][data-id="${game3dId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); return !!c && c.classList.contains('published') && /v2\b/.test(c.innerText || ''); }, game3dId, { timeout: 30000 });
    const doc2 = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + gamePageId);
    if (Number((doc2.fields.version || {}).integerValue || 0) !== 2) throw new Error('Az újraközzététel nem növelte a verziót 2-re: ' + JSON.stringify(doc2.fields.version));
  });
  await step('0.4.3 Játékok: újraépítés (automatikus újraközzététellel), AI módosítás párbeszéd (demó mód jelzése), törlés megerősítéssel, chat-kártya', async () => {
    await ensurePanel('games');
    // Újraépítés: a közzétett játék a sablonból újra készül és automatikusan újraközzük (v3)
    await win.locator(`[data-gm-act="rebuild"][data-id="${game3dId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#modalRoot [data-confirm]'), null, { timeout: 5000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#gmList .gcard[data-id="${id}"]`); const b = c && c.querySelector('[data-gm-act="rebuild"]'); return !!c && !c.classList.contains('busy') && !!b && !b.disabled && /v3\b/.test(c.innerText || ''); }, game3dId, { timeout: 30000 });
    const doc3 = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + gamePageId);
    if (Number((doc3.fields.version || {}).integerValue || 0) !== 3) throw new Error('Az újraépítés nem közzé automatikusan (v3): ' + JSON.stringify(doc3.fields.version));
    // AI módosítás: a párbeszéd megnyílik; demó módban (nincs valódi modell) őszinte jelzés, a játék nem változik
    const before = fs.readFileSync(path.join(dataDir, 'games', game3dId, 'index.html'), 'utf8');
    await win.locator(`[data-gm-act="ai"][data-id="${game3dId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#promptInput'), null, { timeout: 5000 });
    await win.locator('#promptInput').fill('Legyen több kristály és gyorsabb a játék.');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => { const t = [...document.querySelectorAll('#toastRoot .toast')].map((x) => x.textContent || '').join(' | '); return /AI|modell|módosít/i.test(t); }, null, { timeout: 30000 });
    const toastTxt = await win.evaluate(() => [...document.querySelectorAll('#toastRoot .toast')].map((x) => (x.textContent || '').trim()).join(' | '));
    console.log('   AI módosítás (demó):', toastTxt.slice(0, 220));
    if (!/modell|API kulcs|AI/i.test(toastTxt)) throw new Error('Az AI módosítás nem adott érthető visszajelzést: ' + toastTxt.slice(0, 160));
    const after = fs.readFileSync(path.join(dataDir, 'games', game3dId, 'index.html'), 'utf8');
    if (after !== before) throw new Error('Demó módban az AI módosítás mégis átírta a játékot.');
    // Törlés megerősítéssel (a 2D játék)
    await win.locator(`[data-gm-act="delete"][data-id="${gameKigyoId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#modalRoot [data-confirm]'), null, { timeout: 5000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => !document.querySelector(`#gmList .gcard[data-id="${id}"]`) && document.querySelectorAll('#gmList .gcard').length === 1, gameKigyoId, { timeout: 20000 });
    if (fs.existsSync(path.join(dataDir, 'games', gameKigyoId))) throw new Error('A törölt játék munkamappája megmaradt.');
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'games', 'index.json'), 'utf8'));
    if ((idx.games || []).some((g) => g.id === gameKigyoId)) throw new Error('A törölt játék benne maradt az index.json-ban.');
    if (!(idx.games || []).some((g) => g.id === game3dId)) throw new Error('A megmaradt játék kiesett az index.json-ból.');
    // Chat-kártya (cards.js gameCard) a chat területére téve
    // A kártya a chat területére kerül; ha a panelváltás (notes) újrarajzolja a chatet, újra beszúrjuk,
    // hogy a gombra kattintás mindig egy létező elemre történjen.
    const mountGameCard = () => win.evaluate((ids) => {
      let host = document.getElementById('gmCardTestHost');
      if (!host) {
        host = document.createElement('div');
        host.id = 'gmCardTestHost';
        host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:400;width:460px;max-width:92vw;background:var(--surface,#fff);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.28);padding:12px';
        host.innerHTML = window.TreeCards.gameCard({ type: 'game', id: ids.id, title: 'Kristályvadász 3D', emoji: '💎', genre: '3D gyűjtögető · Three.js', mode: '3d', description: 'Kristályok gyűjtése neon arénában.', accent: '#1a1040', accent2: '#8b5cf6', published: true, url: 'https://treeai-app.web.app/pages/' + ids.pageId, version: 3, plays: 2, justPublished: true });
        (document.querySelector('#chatScroll') || document.body).appendChild(host);
      }
      const el = host.querySelector('.gmc');
      return el ? { text: String(el.innerText || '').replace(/\s+/g, ' ').trim(), cover: (el.querySelector('.gmc-cover') || {}).textContent || '', badge: (el.querySelector('.gmc-badge') || {}).className || '', buttons: [...el.querySelectorAll('button')].map((b) => Object.keys(b.dataset).join(',') + ':' + String(b.innerText || '').trim()) } : null;
    }, { id: game3dId, pageId: gamePageId });
    const cards = await mountGameCard();
    console.log('   chat-kártya:', JSON.stringify(cards).slice(0, 400));
    if (!cards) throw new Error('A játék chat-kártya nem készült el.');
    if (!/Kristályvadász 3D/.test(cards.text) || !/treeai-app\.web\.app\/pages\//.test(cards.text) || !/3D · Three\.js/.test(cards.text) || !/v3/.test(cards.text)) throw new Error('A játék-kártya szövege hiányos: ' + cards.text.slice(0, 200));
    if (!/pub/.test(cards.badge)) throw new Error('A játék-kártyán nincs közzétéve jelvény: ' + cards.badge);
    const acts = cards.buttons.join(' ');
    for (const need of ['gamePlay', 'gamePublish', 'gameCopy', 'gamePanel']) if (!acts.includes(need)) throw new Error('A játék-kártyáról hiányzik a gomb: ' + need + ' (' + acts + ')');
    await shot('173-game-card');
    // a kártya „Játékok” gombja a Játékok panelt nyitja
    await win.evaluate(() => { if (state.panel.tab !== 'notes') openPanel('notes'); });
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'notes', null, { timeout: 5000 });
    const cards2 = await mountGameCard();
    if (!cards2) throw new Error('A játék chat-kártya a panelváltás után nem jelent meg újra.');
    const clicked = await win.evaluate(() => { const b = document.querySelector('#gmCardTestHost [data-game-panel]'); if (!b) return false; b.click(); return true; });
    if (!clicked) throw new Error('A játék-kártyán nincs meg a „Játékok” gomb a panelváltás után.');
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'games', null, { timeout: 10000 });
    await win.evaluate(() => { const h = document.getElementById('gmCardTestHost'); if (h) h.remove(); });
    const hdr = await win.evaluate(() => ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim());
    console.log('   Játékok panel fejléc (1 játék):', hdr);
    if (!/1 játék/.test(hdr)) throw new Error('A panel fejléce nem a megmaradt játékot mutatja: ' + hdr);
  });
  /* ===== 0.4.4 TreeD (3D stúdió) ===== */
  let treedVazaId = '';
  let treedPrintId = '';
  let treedPageId = '';
  const waitFile = async (p, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fs.existsSync(p) && fs.statSync(p).size > 0) return true; } catch (_) { /* még nincs */ } await new Promise((r) => setTimeout(r, 200)); } return false; };
  await step('0.4.4 TreeD: a TreeD panel – három típus, hat kategória, 16 sablon, 12 ötlet, Új létrehozás (a prompt a chatbe kerül), Remix', async () => {
    await dismissModals();
    await ensurePanel('treed');
    await win.waitForFunction(() => document.querySelectorAll('[data-panel-view="treed"] .games-idea-card').length >= 12 && !!document.querySelector('#tdIdea') && !!document.querySelector('#tdList') && document.querySelectorAll('#tdTemplates .games-tpl-card').length >= 16 && document.querySelectorAll('#tdCats .trd-cat').length >= 6 && /nincs 3D projekt/.test((document.querySelector('#panelHeader .panel-context') || {}).textContent || ''), null, { timeout: 20000 });
    const head = await win.evaluate(() => ({
      title: (document.querySelector('[data-panel-view="treed"] .games-title') || {}).innerText || '',
      panel: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
      ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim(),
      types: [...document.querySelectorAll('#tdTypes .trd-type')].map((b) => ((b.querySelector('.trd-type-label') || {}).textContent || '').trim()),
      cats: [...document.querySelectorAll('#tdCats .trd-cat')].map((b) => b.dataset.tdCat),
      tpls: [...document.querySelectorAll('#tdTemplates .games-tpl-card')].map((b) => b.dataset.tdTpl),
      ideas: document.querySelectorAll('[data-panel-view="treed"] .games-idea-card').length,
      create: !!document.querySelector('#tdCreateBtn') && !!document.querySelector('#tdChatBtn') && !!document.querySelector('#tdChatSend'),
      empty: ((document.querySelector('#tdList .games-empty') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
    }));
    console.log('   TreeD panel:', JSON.stringify({ ...head, tpls: head.tpls.length }).slice(0, 480));
    if (!/TreeD/.test(head.title) || !/TreeD – 3D stúdió/.test(head.panel)) throw new Error('A TreeD panel címe nem megfelelő: ' + JSON.stringify({ t: head.title, p: head.panel }));
    if (!/nincs 3D projekt/.test(head.ctx)) throw new Error('A panel fejlécének állapota nem megfelelő: ' + head.ctx);
    if (!head.create) throw new Error('Hiányzik az Új létrehozás (Készítés most / Beírás a chatbe / Küldés most).');
    if (head.types.join('|') !== 'Automatikus|3D Web|3D Modell|3D Nyomtatás') throw new Error('A három típus nem megfelelő: ' + head.types.join('|'));
    if (head.cats.join(',') !== 'all,ipari,mindennapi,epiteszet,tudomany,jatekok') throw new Error('A kategóriák nem megfelelőek: ' + head.cats.join(','));
    if (head.tpls.length !== 16) throw new Error('Nem 16 kész sablon van: ' + head.tpls.length);
    for (const t of ['vaza', 'szobor', 'auto', 'bogre', 'lampa', 'kulcstarto', 'haz', 'hid', 'torony', 'atom', 'dns', 'naprendszer', 'fogaskerek', 'kockajatek', 'csillag', 'varazsgomb']) if (!head.tpls.includes(t)) throw new Error('Hiányzó 3D sablon: ' + t);
    if (head.ideas < 12) throw new Error('Kevesebb mint 12 inspirációs ötlet: ' + head.ideas);
    if (!/Még nincs 3D projekted/.test(head.empty)) throw new Error('Az üres lista szövege nem megfelelő: ' + head.empty.slice(0, 120));
    // típusváltás
    await win.locator('#tdTypes .trd-type[data-td-type="print"]').click();
    await win.waitForTimeout(200);
    const ty = await win.evaluate(() => { const a = document.querySelector('#tdTypes .trd-type.active'); return { active: a ? a.dataset.tdType : '', hint: (document.querySelector('#tdTypeHint') || {}).textContent || '' }; });
    if (ty.active !== 'print' || !/Nyomtat/.test(ty.hint)) throw new Error('A típusváltás nem működik: ' + JSON.stringify(ty));
    // kategóriaszűrés
    await win.locator('#tdCats .trd-cat[data-td-cat="tudomany"]').click();
    await win.waitForTimeout(200);
    const cat = await win.evaluate(() => ({ n: document.querySelectorAll('#tdTemplates .games-tpl-card').length, ids: [...document.querySelectorAll('#tdTemplates .games-tpl-card')].map((b) => b.dataset.tdTpl) }));
    console.log('   tudomány kategória:', JSON.stringify(cat));
    if (cat.n !== 4 || !['atom', 'dns', 'naprendszer', 'fogaskerek'].every((x) => cat.ids.includes(x))) throw new Error('A kategóriaszűrés nem megfelelő: ' + JSON.stringify(cat));
    await win.locator('#tdCats .trd-cat[data-td-cat="all"]').click();
    await win.waitForFunction(() => document.querySelectorAll('#tdTemplates .games-tpl-card').length === 16, null, { timeout: 5000 });
    // ötlet kattintás
    await win.locator('[data-panel-view="treed"] .games-idea-card[data-td-idea="0"]').click();
    await win.waitForTimeout(250);
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#tdIdea').value, title: document.querySelector('#tdTitle').value, active: document.querySelectorAll('[data-panel-view="treed"] .games-idea-card.active').length }));
    if (!filled.idea || filled.idea.length < 30 || !filled.title) throw new Error('Az ötlet kártya nem töltötte ki a mezőket: ' + JSON.stringify(filled).slice(0, 160));
    if (filled.active !== 1) throw new Error('Az ötlet kártya nincs kijelölve: ' + filled.active);
    // Beírás a chatbe
    await win.locator('#tdChatBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('TreeD stúdióval'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/Készíts egy 3D modellt a TreeD stúdióval\./.test(comp) || !comp.includes(filled.title)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 180));
    for (const tool of ['create_3d', 'preview_3d', 'publish_3d']) if (!comp.includes(tool)) throw new Error('A prompt nem mondja meg az AI-nak a TreeD eszközt: ' + tool);
    if (await win.evaluate(() => !!document.querySelector('#sendBtn.stop'))) throw new Error('A „Beírás a chatbe” azonnal elküldte a promptot.');
    await shot('174-treed-panel');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
    // Remix: a sablon teljes promptja a chatbe
    await win.locator('.trd-remix-btn[data-td-remix="vaza"]').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('Kerámia váza'); }, null, { timeout: 5000 });
    const remix = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/TreeD stúdióval/.test(remix) || !/create_3d/.test(remix)) throw new Error('A Remix prompt nem megfelelő: ' + remix.slice(0, 160));
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
  });
  await step('0.4.4 TreeD: sablonból azonnali 3D modell (3D modell és 3D nyomtatás), borító, munkamappa, élő néző valódi HTTP-n', async () => {
    await ensurePanel('treed');
    await win.locator('#tdTitle').fill('');
    await win.locator('#tdTemplates .games-tpl-card[data-td-tpl="vaza"]').click();
    await win.waitForFunction(() => { const c = document.querySelector('#tdList .gcard.trd-card'); return !!c && /Kerámia váza/.test(c.innerText) && !!c.querySelector('.gcard-cover-img') && c.querySelector('.gcard-cover-img').naturalWidth > 0; }, null, { timeout: 30000 });
    const c2 = await win.evaluate(() => {
      const c = document.querySelector('#tdList .gcard.trd-card');
      const img = c.querySelector('.gcard-cover-img');
      return { id: c.dataset.id, name: (c.querySelector('.gcard-name') || {}).textContent, mode: (c.querySelector('.gcard-mode') || {}).textContent, state: (c.querySelector('.gcard-state') || {}).textContent, cover: img ? String(img.getAttribute('src') || '').slice(0, 30) : '', meta: (c.querySelector('.gcard-meta') || {}).textContent || '', actions: [...c.querySelectorAll('[data-td-act]')].map((b) => b.dataset.tdAct).sort().join(','), formats: [...c.querySelectorAll('[data-td-act="export"]')].map((b) => b.dataset.fmt).sort().join(',') };
    });
    console.log('   3D modell (váza):', JSON.stringify(c2).slice(0, 420));
    if (!/^data:image\/svg\+xml/.test(c2.cover)) throw new Error('A borító nem beágyazott SVG: ' + c2.cover);
    if (!/3D modell/.test(c2.mode)) throw new Error('A 3D modell jelvény hiányzik: ' + c2.mode);
    if (!/Piszkozat/.test(c2.state)) throw new Error('A piszkozat jelvény hiányzik: ' + c2.state);
    for (const need of ['ai', 'check', 'delete', 'export', 'folder', 'play', 'publish', 'rebuild']) if (!c2.actions.split(',').includes(need)) throw new Error('Hiányzó művelet a kártyán: ' + need + ' (' + c2.actions + ')');
    if (c2.formats !== '3mf,glb,obj,stl,treed') throw new Error('Az exportformátumok nem megfelelőek: ' + c2.formats);
    if (!/sablon: vaza/.test(c2.meta) || !/háromszög/.test(c2.meta)) throw new Error('A kártya adatai hiányosak: ' + c2.meta.slice(0, 160));
    treedVazaId = c2.id;
    const tdir = path.join(dataDir, 'treed', treedVazaId);
    for (const f of ['index.html', 'scene.js', 'three.min.js', 'treed-runtime.js', 'cover.svg']) if (!fs.existsSync(path.join(tdir, f))) throw new Error('Nincs meg a modell munkamappájának fájlja: ' + f + ' (' + tdir + ')');
    if (fs.statSync(path.join(tdir, 'three.min.js')).size < 500000) throw new Error('A three.min.js gyanúsan kicsi.');
    const h2 = fs.readFileSync(path.join(tdir, 'index.html'), 'utf8');
    if (!/three\.min\.js/.test(h2) || !/treed-runtime\.js/.test(h2) || !/scene\.js/.test(h2)) throw new Error('A néző HTML-je nem hivatkozik mindhárom scriptre (three.min.js, treed-runtime.js, scene.js).');
    if (!/Kerámia váza – TreeD/.test(h2)) throw new Error('A néző HTML-jének címe nem a modell címe.');
    if (!/TreeD\.scene\(/.test(fs.readFileSync(path.join(tdir, 'scene.js'), 'utf8'))) throw new Error('A scene.js nem TreeD.scene építőt tartalmaz.');
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'treed', 'index.json'), 'utf8'));
    if (!(idx.projects || []).some((g) => g.id === treedVazaId)) throw new Error('A modell nem került be a treed/index.json-ba.');
    // 3D nyomtatás sablon
    await win.locator('#tdTemplates .games-tpl-card[data-td-tpl="kulcstarto"]').click();
    await win.waitForFunction(() => { const cs = [...document.querySelectorAll('#tdList .gcard.trd-card')]; return cs.length >= 2 && cs.some((c) => /3D nyomtatás/.test((c.querySelector('.gcard-mode') || {}).textContent || '')); }, null, { timeout: 30000 });
    const c3 = await win.evaluate(() => { const c = [...document.querySelectorAll('#tdList .gcard.trd-card')].find((x) => /3D nyomtatás/.test((x.querySelector('.gcard-mode') || {}).textContent || '')); return c ? { id: c.dataset.id, name: (c.querySelector('.gcard-name') || {}).textContent, mode: (c.querySelector('.gcard-mode') || {}).textContent, state: (c.querySelector('.gcard-state') || {}).textContent } : null; });
    console.log('   3D nyomtatás (kulcstartó):', JSON.stringify(c3));
    if (!c3 || !/Kulcstartó névvel/.test(c3.name) || !/3D nyomtatás/.test(c3.mode) || !/Piszkozat/.test(c3.state)) throw new Error('A 3D nyomtatás modell kártyája nem megfelelő: ' + JSON.stringify(c3));
    treedPrintId = c3.id;
    await shot('175-treed-library');
    // Élő néző: a helyi kiszolgálóról, valódi HTTP-n
    await win.locator(`[data-td-act="play"][data-id="${treedVazaId}"]`).click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'browser' && !!document.querySelector('#browserAddress') && /^http:\/\/127\.0\.0\.1:\d+\//.test(document.querySelector('#browserAddress').value || ''), null, { timeout: 15000 });
    const u2 = await win.evaluate(() => document.querySelector('#browserAddress').value);
    const r2 = await fetch(u2);
    const h2srv = await r2.text();
    const base = u2.replace(/index\.html.*$/, '');
    const rThree = await fetch(base + 'three.min.js');
    const jThree = await rThree.text();
    const rRt = await fetch(base + 'treed-runtime.js');
    const jRt = await rRt.text();
    const rSc = await fetch(base + 'scene.js');
    const jSc = await rSc.text();
    console.log('   néző előnézet:', u2, 'HTTP', r2.status, h2srv.length, 'bájt | three', rThree.status, jThree.length, '| runtime', rRt.status, jRt.length, '| scene', rSc.status, jSc.length);
    if (r2.status !== 200 || !/Kerámia váza/.test(h2srv) || !/treed-runtime\.js/.test(h2srv)) throw new Error('A néző előnézete nem a modell HTML-jét szolgálja ki.');
    if (rThree.status !== 200 || jThree.length < 500000) throw new Error('A three.min.js nem tölthető be az előnézetből: HTTP ' + rThree.status + ', ' + jThree.length + ' bájt');
    if (rRt.status !== 200 || !/TreeDRuntime/.test(jRt)) throw new Error('A treed-runtime.js nem tölthető be az előnézetből: HTTP ' + rRt.status);
    if (rSc.status !== 200 || !/TreeD\.scene\(/.test(jSc)) throw new Error('A scene.js nem tölthető be az előnézetből: HTTP ' + rSc.status);
    /* A néző a beépített böngésző webview-jában valóban felépítse a modellt (Three.js + runtime).
       A scene.js a TreeD globálra hivatkozik, ezért a nézőnek a scene.js ELŐTT létre kell hoznia
       (ezt a 0.4.4-es javítás ellenőrzi: korábban „TreeD is not defined” hibával elhasalt).
       Ha a tesztgépen nincs WebGL (Xvfb, GPU nélkül), a néző a WebGL hibáját jelzi ilyenkor a
       modell felépítését közvetlenül a runtime-mal (TD.build) ellenőrizzük, ami nem kér WebGL-t. */
    const trdView = await win.evaluate(async () => {
      const wv = document.querySelector('#browserViews webview.active') || document.querySelector('webview');
      if (!wv) return { ready: false, error: 'nincs webview' };
      for (let i = 0; i < 60; i++) {
        try {
          const r = await wv.executeJavaScript(`(() => {
            const out = { hasGlobal: typeof window.TreeD === 'object' && !!window.TreeD,
              hasBuilder: !!(window.TreeD && window.TreeD.state && typeof window.TreeD.state.builder === 'function'),
              ready: !!(window.__treed && window.__treed.ready), error: (window.__treed && window.__treed.error) || '',
              triangles: (window.__treed && window.__treed.triangles) || 0, parts: ((window.__treed && window.__treed.parts) || []).length,
              builtTriangles: 0, builtMeshes: 0, buildError: '' };
            if (out.hasBuilder && !out.ready) {
              try { window.TreeD.build(); const st = window.TreeD.state.stats || {}; out.builtTriangles = st.triangles || 0; out.builtMeshes = st.meshes || 0; } catch (e) { out.buildError = String((e && e.message) || e); }
            }
            return out;
          })()`, true);
          if (r && (r.ready || r.error)) return r;
        } catch (_) { /* még töltődik */ }
        await new Promise((res) => setTimeout(res, 300));
      }
      return { ready: false, error: 'a néző nem lett kész 18 mp alatt' };
    });
    console.log('   néző megjelenítés:', JSON.stringify(trdView));
    if (!trdView.hasGlobal || !trdView.hasBuilder) throw new Error('A nézőben nincs TreeD globál vagy nincs bejegyzett scene építő (a scene.js nem tudta regisztrálni a modellt): ' + JSON.stringify(trdView));
    const noWebgl = /WebGL/i.test(trdView.error || '');
    if (trdView.error && !noWebgl) throw new Error('A 3D néző hibát jelzett: ' + trdView.error);
    if (trdView.ready) {
      if (!(trdView.triangles > 0)) throw new Error('A 3D néző nem jelenítette meg a modellt: ' + JSON.stringify(trdView));
      console.log('   néző: WebGL-lel megjelenítve,', trdView.triangles, 'háromszög,', trdView.parts, 'rész');
    } else {
      if (trdView.buildError) throw new Error('A modell felépítése hibára futott a nézőben: ' + trdView.buildError);
      if (!(trdView.builtTriangles > 0)) throw new Error('A néző nem építette fel a modellt (TD.build): ' + JSON.stringify(trdView));
      console.log('   néző: ezen a tesztgépen nincs WebGL (' + trdView.error + '), a modell felépítése TD.build()-dal rendben:', trdView.builtTriangles, 'háromszög,', trdView.builtMeshes, 'mesh');
    }
  });
  await step('0.4.4 TreeD: exportok (GLB, STL, 3MF, OBJ + MTL, .treed) valódi fájlokba és nyomtatás-ellenőrzés', async () => {
    await ensurePanel('treed');
    const st = await win.evaluate(() => window.treeai.invoke('treed:state'));
    const rec = (st.projects || []).find((g) => g.id === treedPrintId);
    if (!rec) throw new Error('Nincs meg a nyomtatásra szánt modell a treed:state-ben.');
    const safe = String(rec.title || 'modell').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'modell';
    const dest = (fmt) => path.join(exportDir, `${safe}.${fmt}`);
    for (const fmt of ['glb', 'stl', '3mf', 'obj', 'treed']) {
      await win.locator(`[data-td-act="export"][data-fmt="${fmt}"][data-id="${treedPrintId}"]`).click();
      if (!(await waitFile(dest(fmt)))) throw new Error('Nem készült el az exportfájl: ' + dest(fmt));
      const buf = fs.readFileSync(dest(fmt));
      if (fmt === 'glb') {
        if (buf.slice(0, 4).toString('latin1') !== 'glTF' || buf.length < 5000) throw new Error('A GLB fájl nem valódi glTF: ' + buf.slice(0, 4).toString('latin1') + ', ' + buf.length + ' bájt');
        console.log('   GLB:', buf.length, 'bájt, verzió', buf.readUInt32LE(4));
      } else if (fmt === 'stl') {
        const n = buf.readUInt32LE(80);
        if (buf.length !== 84 + 50 * n || n < 50) throw new Error('Az STL fájl szerkezete nem megfelelő: ' + buf.length + ' bájt, ' + n + ' háromszög');
        console.log('   STL:', buf.length, 'bájt,', n, 'háromszög');
      } else if (fmt === '3mf') {
        if (buf.slice(0, 2).toString('latin1') !== 'PK') throw new Error('A 3MF nem zip (nem PK-val kezdődik).');
        const xml = require('child_process').execFileSync('unzip', ['-p', dest(fmt), '3D/3dmodel.model'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        if (!/<object id="1" type="model"/.test(xml) || !/<mesh>/.test(xml) || !/<build>/.test(xml)) throw new Error('A 3MF belseje nem valódi 3D modell (object/mesh/build hiányzik).');
        console.log('   3MF:', buf.length, 'bájt, modell XML', xml.length, 'bájt');
      } else if (fmt === 'obj') {
        const txt = buf.toString('utf8');
        if (!/^mtllib /m.test(txt) || !/^v /m.test(txt) || !/^f /m.test(txt)) throw new Error('Az OBJ fájl nem tartalmaz mtllib/v/f sorokat.');
        const mtl = dest('mtl');
        if (!fs.existsSync(mtl) || !/newmtl /.test(fs.readFileSync(mtl, 'utf8'))) throw new Error('Az OBJ mellé nem került anyagfájl (.mtl).');
        const ref = (txt.match(/^mtllib\s+(.+)$/m) || [])[1] || '';
        if (ref.trim() !== path.basename(mtl)) throw new Error('Az OBJ mtllib sora nem a mellette lévő anyagfájlra mutat: „' + ref.trim() + '” ≠ „' + path.basename(mtl) + '”');
        console.log('   OBJ:', buf.length, 'bájt + MTL', fs.statSync(mtl).size, 'bájt');
      } else {
        if (buf.slice(0, 2).toString('latin1') !== 'PK') throw new Error('A .treed nem zip.');
        const list = require('child_process').execFileSync('unzip', ['-Z1', dest(fmt)], { encoding: 'utf8' });
        for (const f of ['project.json', 'scene.js', 'cover.svg']) if (!list.includes(f)) throw new Error('A .treed projektből hiányzik: ' + f + ' (' + list.replace(/\n/g, ', ') + ')');
        const pj = JSON.parse(require('child_process').execFileSync('unzip', ['-p', dest(fmt), 'project.json'], { encoding: 'utf8' }));
        if (pj.format !== 'treed' || !pj.project || pj.project.title !== rec.title) throw new Error('A .treed project.json nem megfelelő: ' + JSON.stringify(pj).slice(0, 160));
        console.log('   .treed:', buf.length, 'bájt,', list.trim().split('\n').length, 'fájl');
      }
    }
    const toastTxt = await win.evaluate(() => [...document.querySelectorAll('#toastRoot .toast')].map((x) => (x.textContent || '').trim()).join(' | '));
    if (!/Mentve:/.test(toastTxt)) throw new Error('Az export nem adott „Mentve:” visszajelzést: ' + toastTxt.slice(0, 200));
    // Nyomtatás-ellenőrzés
    await win.locator(`[data-td-act="check"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); return !!c && !!c.querySelector('.trd-check') && !c.classList.contains('busy'); }, treedPrintId, { timeout: 30000 });
    const chk = await win.evaluate((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); const k = c.querySelector('.trd-check'); return { cls: k.className, title: (k.querySelector('.trd-check-title') || {}).textContent || '', line: (k.querySelector('.trd-check-line') || {}).textContent || '', warns: [...k.querySelectorAll('.trd-check-warns li')].map((li) => li.textContent) }; }, treedPrintId);
    console.log('   nyomtatás-ellenőrzés:', JSON.stringify(chk).slice(0, 320));
    if (!/Nyomtatási ellenőrzés/.test(chk.title) || !/mm/.test(chk.line) || !/háromszög/.test(chk.line)) throw new Error('A nyomtatás-ellenőrzés kártyája hiányos: ' + JSON.stringify(chk).slice(0, 200));
    if (!/Vízzáró|Nem vízzáró/.test(chk.line)) throw new Error('A nyomtatás-ellenőrzés nem mondja meg a vízzáróságot: ' + chk.line);
    await shot('176-treed-export');
  });
  await step('0.4.4 TreeD: közzététel a WebPages alá (kind:treed, tdType, treedId a Firestore-utánzatban), QR, visszavonás, újraközzététel', async () => {
    await ensurePanel('treed');
    await win.waitForFunction((id) => !!document.querySelector(`[data-td-act="publish"][data-id="${id}"]`), treedPrintId, { timeout: 8000 });
    await win.locator(`[data-td-act="publish"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); const b = c && c.querySelector('[data-td-act="publish"]'); return !!c && c.classList.contains('published') && !!b && /Újraközzététel/.test(b.textContent || '') && !b.disabled; }, treedPrintId, { timeout: 30000 });
    const card = await win.evaluate((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); return { text: String(c.innerText || '').replace(/\s+/g, ' ').trim(), state: (c.querySelector('.gcard-state') || {}).textContent, link: c.querySelector('.gcard-url a') ? c.querySelector('.gcard-url a').href : '', actions: [...c.querySelectorAll('[data-td-act]')].map((b) => b.dataset.tdAct).sort().join(',') }; }, treedPrintId);
    console.log('   közzététel után:', JSON.stringify(card).slice(0, 380));
    const m = card.link.match(/^https:\/\/treeai-app\.web\.app\/pages\/([a-z0-9-]+)$/i);
    if (!m) throw new Error('A közzétett modell linkje nem a treeai-app.web.app/pages/ cím: ' + card.link);
    treedPageId = m[1];
    if (!/Közzétéve/.test(card.state)) throw new Error('A közzétéve jelvény hiányzik: ' + card.state);
    for (const need of ['copy', 'open', 'qr', 'unpublish']) if (!card.actions.split(',').includes(need)) throw new Error('Hiányzó művelet közzététel után: ' + need + ' (' + card.actions + ')');
    const doc = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + treedPageId);
    if (!doc) throw new Error('A treeaiPages/' + treedPageId + ' dokumentum nem került a Firestore-utánzatba.');
    const f = doc.fields || {};
    const sv = (k) => (f[k] && f[k].stringValue) || '';
    if (sv('kind') !== 'treed') throw new Error('A dokumentum kind mezője nem treed: ' + JSON.stringify(f.kind));
    if (sv('treedId') !== treedPrintId) throw new Error('A dokumentum treedId mezője nem a modellé: ' + sv('treedId'));
    if (sv('tdType') !== 'print') throw new Error('A dokumentum tdType mezője nem print: ' + sv('tdType'));
    if (!sv('emoji') || !/^#[0-9a-f]{6}$/i.test(sv('accent')) || !/^#[0-9a-f]{6}$/i.test(sv('accent2'))) throw new Error('A dokumentum szín/emoji jelölései hiányosak: ' + JSON.stringify({ emoji: sv('emoji'), a: sv('accent'), a2: sv('accent2') }));
    if (!f.published || f.published.booleanValue !== true) throw new Error('A dokumentum published mezője nem igaz.');
    if (!/Kulcstartó névvel/.test(sv('title'))) throw new Error('A dokumentum címe nem a modell címe: ' + sv('title'));
    const nChunks = Number((f.chunks || {}).integerValue || 0);
    if (!(nChunks >= 1)) throw new Error('A dokumentumban nincs darabszám (chunks).');
    let bundle = '';
    for (let i = 0; i < nChunks; i++) { const c = firestoreMock.docs().find((d) => d.key === `treeaiPages/${treedPageId}/chunks/${i}`); if (!c) throw new Error('Hiányzó csomagdarab: chunks/' + i); bundle += c.fields.data.stringValue; }
    if (!/TreeDRuntime/.test(bundle) || !bundle.includes('data-from="three.min.js"') || !bundle.includes('TreeD.scene(')) throw new Error('A feltöltött csomag nem a 3D nézőt tartalmazza beágyazott runtime-tal, three.min.js-szel és scene.js-szel.');
    console.log('   Firestore doc:', JSON.stringify({ kind: sv('kind'), treedId: sv('treedId'), tdType: sv('tdType'), emoji: sv('emoji'), chunks: nChunks, size: (f.size || {}).integerValue, version: (f.version || {}).integerValue, triangles: (f.triangles || {}).integerValue }));
    await shot('177-treed-published');
    // QR
    await win.locator(`[data-td-act="qr"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); return !!c && !!c.querySelector('.gcard-qr svg path'); }, treedPrintId, { timeout: 6000 });
    const qr = await win.evaluate((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); const s = c.querySelector('.gcard-qr svg'); const p = s.querySelector('path'); return { w: s.getAttribute('width'), path: p ? String(p.getAttribute('d') || '').length : 0, url: (c.querySelector('.gcard-qr-text code') || {}).textContent || '' }; }, treedPrintId);
    console.log('   QR:', JSON.stringify(qr).slice(0, 200));
    if (!(qr.path > 200) || qr.url !== card.link) throw new Error('A QR-kód nem készült el vagy nem a nyilvános linkre mutat: ' + JSON.stringify(qr).slice(0, 160));
    await win.locator(`[data-td-act="qr"][data-id="${treedPrintId}"]`).click();
    // visszavonás
    await win.locator(`[data-td-act="unpublish"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); return !!c && !c.classList.contains('published') && !!c.querySelector('.gcard-state.draft'); }, treedPrintId, { timeout: 20000 });
    const docU = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + treedPageId);
    if (!docU || docU.fields.published.booleanValue !== false) throw new Error('Visszavonás után a dokumentum published mezője nem false.');
    if ((docU.fields.kind || {}).stringValue !== 'treed') throw new Error('Visszavonás után a kind:treed jelölés elveszett.');
    if (firestoreMock.docs().some((d) => d.key.startsWith(`treeaiPages/${treedPageId}/chunks/`))) throw new Error('Visszavonás után a csomagdarabok megmaradtak.');
    if (!fs.existsSync(path.join(dataDir, 'treed', treedPrintId, 'index.html'))) throw new Error('Visszavonás után a modell munkamappája elveszett.');
    // újraközzététel: a verzió nő
    await win.locator(`[data-td-act="publish"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); return !!c && c.classList.contains('published') && /v2\b/.test(c.innerText || ''); }, treedPrintId, { timeout: 30000 });
    const doc2 = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + treedPageId);
    if (Number((doc2.fields.version || {}).integerValue || 0) !== 2) throw new Error('Az újraközzététel nem növelte a verziót 2-re: ' + JSON.stringify(doc2.fields.version));
  });
  await step('0.4.4 TreeD: újraépítés (automatikus újraközzététellel), AI módosítás párbeszéd (demó mód jelzése), törlés megerősítéssel, chat-kártya', async () => {
    await ensurePanel('treed');
    // Újraépítés: a közzétett modell a sablonból újra készül és automatikusan újraközzük (v3)
    await win.locator(`[data-td-act="rebuild"][data-id="${treedPrintId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#modalRoot [data-confirm]'), null, { timeout: 5000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#tdList .gcard[data-id="${id}"]`); const b = c && c.querySelector('[data-td-act="rebuild"]'); return !!c && !c.classList.contains('busy') && !!b && !b.disabled && /v3\b/.test(c.innerText || ''); }, treedPrintId, { timeout: 30000 });
    const doc3 = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + treedPageId);
    if (Number((doc3.fields.version || {}).integerValue || 0) !== 3) throw new Error('Az újraépítés nem közzé automatikusan (v3): ' + JSON.stringify(doc3.fields.version));
    // AI módosítás: a párbeszéd megnyílik; demó módban (nincs valódi modell) őszinte jelzés, a modell kódja nem változik
    const before = fs.readFileSync(path.join(dataDir, 'treed', treedVazaId, 'scene.js'), 'utf8');
    await win.locator(`[data-td-act="ai"][data-id="${treedVazaId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#promptInput'), null, { timeout: 5000 });
    await win.locator('#promptInput').fill('Legyen magasabb a váza, és a fül helyett két fogó legyen.');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => { const t = [...document.querySelectorAll('#toastRoot .toast')].map((x) => x.textContent || '').join(' | '); return /valódi modell|API kulcs|AI-s módosítás/.test(t); }, null, { timeout: 30000 });
    const toastTxt = await win.evaluate(() => [...document.querySelectorAll('#toastRoot .toast')].map((x) => (x.textContent || '').trim()).join(' | '));
    console.log('   AI módosítás (demó):', toastTxt.slice(0, 220));
    const after = fs.readFileSync(path.join(dataDir, 'treed', treedVazaId, 'scene.js'), 'utf8');
    if (after !== before) throw new Error('Demó módban az AI módosítás mégis átírta a modell kódját.');
    // Törlés megerősítéssel (a váza)
    await win.locator(`[data-td-act="delete"][data-id="${treedVazaId}"]`).click();
    await win.waitForFunction(() => !!document.querySelector('#modalRoot [data-confirm]'), null, { timeout: 5000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => !document.querySelector(`#tdList .gcard[data-id="${id}"]`) && document.querySelectorAll('#tdList .gcard.trd-card').length === 1, treedVazaId, { timeout: 20000 });
    if (fs.existsSync(path.join(dataDir, 'treed', treedVazaId))) throw new Error('A törölt modell munkamappája megmaradt.');
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'treed', 'index.json'), 'utf8'));
    if ((idx.projects || []).some((g) => g.id === treedVazaId)) throw new Error('A törölt modell benne maradt az index.json-ban.');
    if (!(idx.projects || []).some((g) => g.id === treedPrintId)) throw new Error('A megmaradt modell kiesett az index.json-ból.');
    // Chat-kártya (cards.js treedCard) a chat területére téve
    const mountTreedCard = () => win.evaluate((ids) => {
      let host = document.getElementById('tdCardTestHost');
      if (!host) {
        host = document.createElement('div');
        host.id = 'tdCardTestHost';
        host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:400;width:460px;max-width:92vw;background:var(--surface,#fff);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.28);padding:12px';
        host.innerHTML = window.TreeCards.treedCard({ type: 'treed', id: ids.id, title: 'Kulcstartó névvel', emoji: '🔑', tdType: 'print', typeLabel: '3D Nyomtatás – STL / 3MF', description: 'Névre szabható kulcstartó csillag alakban.', accent: '#3b2a12', accent2: '#f0b429', published: true, url: 'https://treeai-app.web.app/pages/' + ids.pageId, version: 3, triangles: 1234, justPublished: true });
        (document.querySelector('#chatScroll') || document.body).appendChild(host);
      }
      const el = host.querySelector('.gmc');
      return el ? { text: String(el.innerText || '').replace(/\s+/g, ' ').trim(), badge: (el.querySelector('.gmc-badge') || {}).className || '', buttons: [...el.querySelectorAll('button')].map((b) => Object.keys(b.dataset).join(',') + ':' + String(b.innerText || '').trim()) } : null;
    }, { id: treedPrintId, pageId: treedPageId });
    const cards = await mountTreedCard();
    console.log('   chat-kártya:', JSON.stringify(cards).slice(0, 400));
    if (!cards) throw new Error('A 3D chat-kártya nem készült el.');
    if (!/Kulcstartó névvel/.test(cards.text) || !/treeai-app\.web\.app\/pages\//.test(cards.text) || !/3D Nyomtatás – STL \/ 3MF/.test(cards.text) || !/v3/.test(cards.text)) throw new Error('A 3D-kártya szövege hiányos: ' + cards.text.slice(0, 220));
    if (!/pub/.test(cards.badge)) throw new Error('A 3D-kártyán nincs közzétéve jelvény: ' + cards.badge);
    const acts = cards.buttons.join(' ');
    for (const need of ['treedOpen', 'treedPublish', 'treedCopy', 'treedPanel']) if (!acts.includes(need)) throw new Error('A 3D-kártyáról hiányzik a gomb: ' + need + ' (' + acts + ')');
    await shot('178-treed-card');
    // a kártya „TreeD” gombja a TreeD panelt nyitja
    await win.evaluate(() => { if (state.panel.tab !== 'notes') openPanel('notes'); });
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'notes', null, { timeout: 5000 });
    const cards2 = await mountTreedCard();
    if (!cards2) throw new Error('A 3D chat-kártya a panelváltás után nem jelent meg újra.');
    const clicked = await win.evaluate(() => { const b = document.querySelector('#tdCardTestHost [data-treed-panel]'); if (!b) return false; b.click(); return true; });
    if (!clicked) throw new Error('A 3D-kártyán nincs meg a „TreeD” gomb a panelváltás után.');
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'treed', null, { timeout: 10000 });
    await win.evaluate(() => { const h = document.getElementById('tdCardTestHost'); if (h) h.remove(); });
    const hdr = await win.evaluate(() => ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim());
    console.log('   TreeD panel fejléc (1 projekt):', hdr);
    if (!/1 projekt/.test(hdr)) throw new Error('A panel fejlécce nem a megmaradt modellt mutatja: ' + hdr);
  });
  /* ===== 0.4.6 TreeApps (app-stúdió) ===== */
  let appTestId = '';
  await step('0.4.6 TreeApps: a TreeApps panel – 6 sablon, 10 ötlet, Új létrehozás, üres lista, Beírás a chatbe', async () => {
    await dismissModals();
    await ensurePanel('apps');
    await win.waitForFunction(() => !!document.querySelector('#apIdea') && !!document.querySelector('#apList') && document.querySelectorAll('#apTemplates .games-tpl-card').length >= 6 && document.querySelectorAll('#apIdeas .games-idea-card').length >= 10, null, { timeout: 15000 });
    const head = await win.evaluate(() => ({
      title: ((document.querySelector('[data-panel-view="apps"] .games-title') || {}).innerText || '').trim(),
      panel: ((document.querySelector('#panelHeader .panel-title') || {}).innerText || '').trim(),
      ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim(),
      tpls: [...document.querySelectorAll('#apTemplates .games-tpl-card')].map((b) => b.dataset.apTpl),
      ideas: document.querySelectorAll('#apIdeas .games-idea-card').length,
      create: !!document.querySelector('#apTitle') && !!document.querySelector('#apCreateBtn') && !!document.querySelector('#apChatBtn') && !!document.querySelector('#apChatSend'),
      empty: ((document.querySelector('#apList .games-empty') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
      count: ((document.querySelector('#apCount') || {}).textContent || '').trim()
    }));
    console.log('   TreeApps panel:', JSON.stringify({ ...head, tpls: head.tpls.join(',') }).slice(0, 460));
    if (!/TreeApps – app-stúdió/.test(head.title)) throw new Error('A TreeApps panel címe nem megfelelő: ' + head.title);
    if (!/TreeApps – app-stúdió/.test(head.panel)) throw new Error('A panel fejlécének címe nem megfelelő: ' + head.panel);
    if (!/nincs app/.test(head.ctx)) throw new Error('A panel fejlécének állapota nem megfelelő: ' + head.ctx);
    if (head.tpls.join(',') !== 'szokas,bevasarlolista,jegyzet,edzes,tanulokartya,pomodoro') throw new Error('A hat sablon nem megfelelő: ' + head.tpls.join(','));
    if (head.ideas < 10) throw new Error('Kevesebb mint 10 inspirációs ötlet: ' + head.ideas);
    if (!head.create) throw new Error('Hiányzik az Új létrehozás (leírás, név, Készítés most / Beírás a chatbe / Küldés most).');
    if (!/Még nincs TreeAppod/.test(head.empty)) throw new Error('Az üres lista szövege nem megfelelő: ' + head.empty.slice(0, 120));
    // ötletre kattintva a mezőkbe kerül
    await win.locator('#apIdeas .games-idea-card').first().click();
    const filled = await win.evaluate(() => ({ idea: document.querySelector('#apIdea').value, title: document.querySelector('#apTitle').value, active: document.querySelectorAll('#apIdeas .games-idea-card.active').length }));
    if (!filled.idea || filled.idea.length < 20 || !filled.title || filled.active !== 1) throw new Error('Az ötlet kártya nem töltötte ki a mezőket: ' + JSON.stringify(filled).slice(0, 180));
    // Beírás a chatbe
    await win.locator('#apChatBtn').click();
    await win.waitForFunction(() => { const c = document.querySelector('#composerInput'); return !!c && c.value.includes('TreeApps stúdióval'); }, null, { timeout: 5000 });
    const comp = await win.evaluate(() => document.querySelector('#composerInput').value);
    if (!/Készíts egy új appot a TreeApps stúdióval\./.test(comp)) throw new Error('A prompt tartalma nem megfelelő: ' + comp.slice(0, 180));
    for (const tool of ['create_app', 'build_app', 'install_app']) if (!comp.includes(tool)) throw new Error('A prompt nem mondja meg az AI-nak a TreeApps eszközt: ' + tool);
    if (await win.evaluate(() => !!document.querySelector('#sendBtn.stop'))) throw new Error('A „Beírás a chatbe” azonnal elküldte a promptot.');
    await shot('179-apps-panel');
    await win.locator('#composerInput').fill('');
    await win.evaluate(() => { if (typeof renderComposer === 'function') renderComposer(); });
    await win.locator('#apIdea').fill('');
    await win.locator('#apTitle').fill('');
  });
  await step('0.4.6 TreeApps: sablonból azonnali app (Szokáskövető) – kártya, három platform, munkamappa, források', async () => {
    await win.locator('#apTemplates [data-ap-tpl="szokas"]').click();
    await win.waitForFunction(() => { const c = document.querySelector('#apList .gcard.apps-card'); const b = c && c.querySelector('[data-ap-act="preview"]'); return !!c && !!b && !b.disabled; }, null, { timeout: 40000 });
    const card = await win.evaluate(() => {
      const c = document.querySelector('#apList .gcard.apps-card');
      const q = (s) => c.querySelector(s);
      return {
        id: c.dataset.id, name: ((q('.gcard-name') || {}).textContent || '').trim(), mode: ((q('.gcard-mode') || {}).textContent || '').trim(),
        state: ((q('.gcard-state') || {}).textContent || '').trim(),
        tags: [...c.querySelectorAll('.apps-screens .gtag')].map((x) => x.textContent.trim()),
        acts: [...c.querySelectorAll('.gcard-actions [data-ap-act]')].map((b) => b.dataset.apAct),
        plats: [...c.querySelectorAll('.apps-plats .apps-plat')].map((p) => ({ cls: p.className.replace(/\s+/g, ' ').trim(), name: ((p.querySelector('.apps-plat-name') || {}).textContent || '').trim(), state: ((p.querySelector('.apps-plat-state') || {}).textContent || '').trim(), build: !!p.querySelector('[data-ap-act="build"]:not([disabled])'), install: !!p.querySelector('[data-ap-act="install"]:not([disabled])'), exp: !!p.querySelector('[data-ap-act="export"]:not([disabled])') })),
        count: ((document.querySelector('#apCount') || {}).textContent || '').trim(),
        ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim()
      };
    });
    console.log('   app kártya:', JSON.stringify(card).slice(0, 560));
    if (!card.id) throw new Error('Az app kártyájának nincs azonosítója.');
    appTestId = card.id;
    if (card.name !== 'Szokáskövető') throw new Error('A sablonból készült app neve nem „Szokáskövető”: ' + card.name);
    if (card.mode !== 'TreeApp') throw new Error('A kártyán nincs TreeApp jelvény: ' + card.mode);
    if (card.state !== 'Piszkozat') throw new Error('Az új app állapota nem Piszkozat: ' + card.state);
    if (card.tags.length !== 3) throw new Error('Nem három képernyő-címke van a kártyán: ' + JSON.stringify(card.tags));
    for (const need of ['preview', 'ai', 'publish', 'folder', 'log', 'delete']) if (!card.acts.includes(need)) throw new Error('Hiányzó művelet a kártyán: ' + need + ' (' + card.acts.join(',') + ')');
    if (card.plats.length !== 3) throw new Error('Nem három platform-sor van: ' + card.plats.length);
    for (const p of ['android', 'windows', 'ios']) {
      const row = card.plats.find((x) => new RegExp('apps-plat-' + p).test(x.cls));
      if (!row) throw new Error('Hiányzik a platform-sor: ' + p);
      if (!row.build) throw new Error('A(z) ' + p + ' Fordítás gombja nem kattintható.');
      if (row.install) throw new Error('A(z) ' + p + ' Telepítés gombja még kész fájl nélkül is engedélyezett.');
      if (!row.exp) throw new Error('A(z) ' + p + ' Export gombja nem kattintható.');
    }
    if (!/1 app/.test(card.ctx)) throw new Error('A panel fejlécének állapota nem megfelelő: ' + card.ctx);
    // a munkamappa és a források
    const dir = path.join(dataDir, 'apps', appTestId);
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'apps', 'index.json'), 'utf8'));
    if (!(idx.projects || []).some((p) => p.id === appTestId)) throw new Error('Az index.json nem tartalmazza az új appot.');
    for (const rel of ['preview.html', 'android/app/build.gradle.kts', 'android/app/src/main/AndroidManifest.xml', 'android/gradlew', 'windows/package.json', 'windows/main.js', 'windows/index.html', 'ios/App.tsx', 'ios/eas.json']) {
      if (!fs.existsSync(path.join(dir, rel))) throw new Error('Hiányzó forrásfájl a munkamappában: ' + rel);
    }
    const javaRoot = path.join(dir, 'android', 'app', 'src', 'main', 'java', 'hu', 'treeai', 'app');
    const pkgs = fs.readdirSync(javaRoot).filter((n) => fs.existsSync(path.join(javaRoot, n, 'MainActivity.kt')));
    if (pkgs.length !== 1) throw new Error('Nem egy hu.treeai.app.<csomag>/MainActivity.kt van: ' + JSON.stringify(pkgs));
    if (!/^[a-z][a-z0-9]*$/.test(pkgs[0])) throw new Error('A csomagnév nem érvényes Kotlin-csomagnév: ' + pkgs[0]);
    const swDir = path.join(dir, 'ios', 'swiftui');
    const sw = fs.readdirSync(swDir);
    const findSwiftApp = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const fp = path.join(d, e.name);
        if (e.isDirectory()) { const r = findSwiftApp(fp); if (r) return r; }
        else if (/App\.swift$/.test(e.name)) return e.name;
      }
      return null;
    };
    if (!findSwiftApp(swDir)) throw new Error('Hiányzik a SwiftUI forrás: ' + JSON.stringify(sw));
    if (!fs.existsSync(path.join(swDir, 'Package.swift')) || !fs.existsSync(path.join(swDir, 'xtool.yml'))) throw new Error('Hiányzik az xtool SwiftPM csomag (Package.swift / xtool.yml): ' + JSON.stringify(sw));
    const pv = fs.readFileSync(path.join(dir, 'preview.html'), 'utf8');
    if (!pv.includes('__APP_SPEC__') || !pv.includes('Szokáskövető')) throw new Error('Az előnézet HTML-jében nincs benne a spec vagy a név.');
    const gradle = fs.readFileSync(path.join(dir, 'android', 'app', 'build.gradle.kts'), 'utf8');
    if (!gradle.includes('com.android.application') || !gradle.includes('org.jetbrains.kotlin.android')) throw new Error('Az Android build.gradle.kts hiányos.');
    if (!/compose/.test(gradle)) throw new Error('Az Android build.gradle.kts nem Compose-os.');
    const wp = JSON.parse(fs.readFileSync(path.join(dir, 'windows', 'package.json'), 'utf8'));
    if (!/portable/.test(JSON.stringify(wp.build || {})) || !/electron/.test(JSON.stringify(wp.devDependencies || wp.dependencies || {}))) throw new Error('A Windows package.json nem Electron portable: ' + JSON.stringify(wp.build || {}).slice(0, 160));
    const ip = JSON.parse(fs.readFileSync(path.join(dir, 'ios', 'package.json'), 'utf8'));
    if (!/expo/.test(JSON.stringify(ip.dependencies || {}))) throw new Error('Az iOS package.json nem Expo-s.');
    console.log('   munkamappa:', dir, '· Kotlin csomag:', pkgs[0], '· fájlok:', fs.readdirSync(dir).join(','));
    await shot('180-apps-created');
  });
  await step('0.4.6 TreeApps: előnézet a beépített böngészőben valódi HTTP-n (telefonkeret, __APP_SPEC__)', async () => {
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="preview"]`).click();
    await win.waitForFunction(() => state.panel.open && state.panel.tab === 'browser' && !!document.querySelector('#browserAddress') && /^http:\/\/127\.0\.0\.1:\d+\//.test(document.querySelector('#browserAddress').value || ''), null, { timeout: 20000 });
    const u2 = await win.evaluate(() => document.querySelector('#browserAddress').value);
    const r2 = await fetch(u2); const t2 = await r2.text();
    if (r2.status !== 200) throw new Error('Az app előnézete nem 200-at ad: ' + r2.status);
    if (!t2.includes('__APP_SPEC__') || !t2.includes('Szokáskövető')) throw new Error('Az előnézet oldalán nincs benne a specifikáció vagy a név.');
    console.log('   előnézet:', u2);
    await ensurePanel('apps');
  });
  await step('0.4.6 TreeApps: közzététel a WebPages alá – állapot, link, QR, Firestore dokumentum, chat-kártya', async () => {
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="publish"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const s = c && c.querySelector('.gcard-state'); const a = c && c.querySelector('.gcard-url a'); return !!c && !!s && s.classList.contains('pub') && /Közzétéve/.test(s.textContent || '') && !!a && /pages\//.test(a.textContent || ''); }, appTestId, { timeout: 25000 });
    const info = await win.evaluate((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const q = (s) => c.querySelector(s); return { state: ((q('.gcard-state') || {}).textContent || '').trim(), link: ((q('.gcard-url a') || {}).textContent || '').trim(), acts: [...c.querySelectorAll('.gcard-actions [data-ap-act]')].map((b) => b.dataset.apAct), meta: ((q('.gcard-meta') || {}).textContent || '').trim() }; }, appTestId);
    console.log('   közzététel után:', JSON.stringify(info).slice(0, 320));
    const m = info.link.match(/^https:\/\/treeai-app\.web\.app\/pages\/([a-z0-9-]+)$/i);
    if (!m) throw new Error('A közzétett app linkje nem a treeai-app.web.app/pages/ cím: ' + info.link);
    const pageId = m[1];
    for (const need of ['open', 'unpublish', 'copy', 'qr']) if (!info.acts.includes(need)) throw new Error('Hiányzó művelet közzététel után: ' + need + ' (' + info.acts.join(',') + ')');
    if (!/v1/.test(info.meta)) throw new Error('A közzétett app verziója nem v1: ' + info.meta);
    const doc = firestoreMock.docs().find((d) => d.key === 'treeaiPages/' + pageId);
    if (!doc) throw new Error('A treeaiPages/' + pageId + ' dokumentum nem került a Firestore-utánzatba.');
    const f = doc.fields || {};
    const sv = (k) => (f[k] && f[k].stringValue) || '';
    if (sv('kind') !== 'app') throw new Error('A dokumentum kind mezője nem app: ' + JSON.stringify(f.kind));
    if (sv('appId') !== appTestId) throw new Error('A dokumentum appId mezője nem egyezik: ' + sv('appId'));
    if (!/Szokáskövető/.test(sv('appName'))) throw new Error('A dokumentum appName mezője nem megfelelő: ' + sv('appName'));
    if (!(Number((f.screens && (f.screens.integerValue || f.screens.doubleValue)) || 0) >= 3)) throw new Error('A dokumentum screens mezője nem megfelelő: ' + JSON.stringify(f.screens));
    const chunks = firestoreMock.docs().filter((d) => d.key.startsWith('treeaiPages/' + pageId + '/chunks/'));
    if (!chunks.length) throw new Error('A közzétett app tartalmi darabjai (chunks) nem kerültek a Firestore-utánzatba.');
    // QR
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="qr"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const q = c && c.querySelector('.gcard-qr'); return !!q && !!q.querySelector('svg'); }, appTestId, { timeout: 8000 });
    await shot('181-apps-published');
    // chat-kártya
    const cards = await win.evaluate((ids) => {
      let host = document.getElementById('apCardTestHost');
      if (!host) {
        host = document.createElement('div');
        host.id = 'apCardTestHost';
        host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:400;width:460px;max-width:92vw;background:var(--surface,#fff);border-radius:14px;box-shadow:0 12px 44px rgba(0,0,0,.28);padding:12px';
        (document.querySelector('#chatScroll') || document.body).appendChild(host);
      }
      host.innerHTML = window.TreeCards.appCard({ type: 'app', id: ids.id, title: 'Szokáskövető', emoji: '✅', description: 'Napi szokások pipálása', accent: '#2563eb', screens: 3, platforms: ['android', 'windows', 'ios'], url: ids.url, published: true, version: 1, updatedAt: Date.now() });
      const el = host.querySelector('.gmc');
      return el ? { text: String(el.innerText || '').replace(/\s+/g, ' ').trim(), buttons: [...el.querySelectorAll('button')].map((b) => Object.keys(b.dataset).join(',') + ':' + (b.textContent || '').trim()) } : null;
    }, { id: appTestId, url: info.link });
    console.log('   chat-kártya:', JSON.stringify(cards).slice(0, 420));
    if (!cards) throw new Error('A TreeApp chat-kártya nem készült el.');
    if (!/Szokáskövető/.test(cards.text) || !/treeai-app\.web\.app\/pages\//.test(cards.text)) throw new Error('A chat-kártya szövege hiányos: ' + cards.text.slice(0, 200));
    const cb = cards.buttons.join(' ');
    for (const need of ['appsOpen', 'appsPublish', 'appsCopy', 'appsPanel']) if (!cb.includes(need)) throw new Error('A chat-kártyáról hiányzik a gomb: ' + need + ' (' + cb + ')');
    await win.evaluate(() => { const h = document.getElementById('apCardTestHost'); if (h) h.remove(); });
  });
  await step('0.4.6 TreeApps: AI módosítás (demó) – új képernyő, szín, „változott” jelzés, napló', async () => {
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="ai"]`).click();
    await win.waitForSelector('#promptInput', { timeout: 8000 });
    await win.locator('#promptInput').fill('Legyen egy statisztika képernyő is, és legyen kék');
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); return !!c && c.querySelectorAll('.apps-screens .gtag').length === 4 && c.classList.contains('dirty'); }, appTestId, { timeout: 25000 });
    const after = await win.evaluate((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const q = (s) => c.querySelector(s); const cov = q('.apps-cover'); return { tags: [...c.querySelectorAll('.apps-screens .gtag')].map((x) => x.textContent.trim()), badge: ((q('.gbadge.dirty') || {}).textContent || '').trim(), cover: cov ? String(cov.getAttribute('style') || '') : '', notice: ((document.querySelector('#apNotice') || {}).textContent || '').trim(), state: ((q('.gcard-state') || {}).textContent || '').trim(), meta: ((q('.gcard-meta') || {}).textContent || '').trim() }; }, appTestId);
    console.log('   AI módosítás után:', JSON.stringify(after).slice(0, 460));
    if (after.tags.length !== 4 || !after.tags.some((t) => /statisztika/i.test(t))) throw new Error('Az AI módosítás nem adta hozzá a statisztika képernyőt: ' + JSON.stringify(after.tags));
    if (!/változott/.test(after.badge)) throw new Error('Hiányzik a „változott” jelzés közzétett app módosítása után: ' + after.badge);
    if (!/2563eb/i.test(after.cover)) throw new Error('A kék szín nem került a borítóra: ' + after.cover);
    if (!/Demó mód/.test(after.notice)) throw new Error('A demó módra figyelmeztető üzenet nem jelent meg: ' + after.notice);
    if (!/v1/.test(after.meta)) throw new Error('A közzétett app verziója nem maradt v1 a módosítás után: ' + after.meta);
    if (!/Közzétéve/.test(after.state)) throw new Error('A módosítás után eltűnt a Közzétéve állapot: ' + after.state);
    // a specifikáció a lemezen is módosult
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'apps', 'index.json'), 'utf8'));
    const rec = (idx.projects || []).find((p) => p.id === appTestId);
    if (!rec || !rec.spec || rec.spec.screens.length !== 4) throw new Error('Az index.json specifikációja nem négy képernyős lett.');
    if (String(rec.spec.accent).toLowerCase() !== '#2563eb') throw new Error('A specifikáció kiemelő színe nem kék: ' + rec.spec.accent);
    // napló
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="log"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const l = c && c.querySelector('.apps-log'); return !!l && l.querySelectorAll('.apps-log-line').length >= 3; }, appTestId, { timeout: 8000 });
    const logTxt = await win.evaluate((id) => [...document.querySelectorAll(`#apList .gcard[data-id="${id}"] .apps-log .apps-log-line`)].map((x) => x.textContent.replace(/\s+/g, ' ').trim()), appTestId);
    console.log('   napló:', JSON.stringify(logTxt).slice(0, 320));
    const logAll = logTxt.join(' | ');
    if (!/App létrehozva/.test(logAll)) throw new Error('A naplóból hiányzik a létrehozás: ' + logAll.slice(0, 200));
    if (!/AI módosítás/.test(logAll)) throw new Error('A naplóból hiányzik az AI módosítás: ' + logAll.slice(0, 200));
    if (!/Közzétéve/.test(logAll)) throw new Error('A naplóból hiányzik a közzététel: ' + logAll.slice(0, 200));
    await shot('182-apps-log');
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="log"]`).click();
  });
  await step('0.4.6 TreeApps: újraközzététel, visszavonás, törlés – a munkamappa és az index is tisztul', async () => {
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="publish"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); return !!c && !c.classList.contains('dirty') && /v2/.test((c.querySelector('.gcard-meta') || {}).textContent || ''); }, appTestId, { timeout: 25000 });
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="unpublish"]`).click();
    await win.waitForFunction((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); const s = c && c.querySelector('.gcard-state'); return !!c && !!s && s.classList.contains('draft') && /Piszkozat/.test(s.textContent || '') && !c.querySelector('.gcard-url'); }, appTestId, { timeout: 20000 });
    const un = await win.evaluate((id) => { const c = document.querySelector(`#apList .gcard[data-id="${id}"]`); return { acts: [...c.querySelectorAll('.gcard-actions [data-ap-act]')].map((b) => b.dataset.apAct), ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim() }; }, appTestId);
    console.log('   visszavonás után:', JSON.stringify(un).slice(0, 240));
    if (un.acts.includes('open') || un.acts.includes('unpublish')) throw new Error('Visszavonás után megmaradt a Megnyitás/Visszavonás gomb: ' + un.acts.join(','));
    if (!/1 app/.test(un.ctx)) throw new Error('A fejléc állapota visszavonás után nem megfelelő: ' + un.ctx);
    // törlés
    await win.locator(`#apList .gcard[data-id="${appTestId}"] [data-ap-act="delete"]`).click();
    await win.waitForSelector('#modalRoot [data-confirm]', { timeout: 8000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction((id) => !document.querySelector(`#apList .gcard[data-id="${id}"]`), appTestId, { timeout: 20000 });
    if (fs.existsSync(path.join(dataDir, 'apps', appTestId))) throw new Error('Az app munkamappája nem törlődött.');
    const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'apps', 'index.json'), 'utf8'));
    if ((idx.projects || []).some((p) => p.id === appTestId)) throw new Error('Az index.json még tartalmazza a törölt appot.');
    await win.waitForFunction(() => !!document.querySelector('#apList .games-empty'), null, { timeout: 8000 });
    const fin = await win.evaluate(() => ({ ctx: ((document.querySelector('#panelHeader .panel-context') || {}).textContent || '').trim(), empty: ((document.querySelector('#apList .games-empty') || {}).innerText || '').replace(/\s+/g, ' ').trim() }));
    console.log('   törlés után:', JSON.stringify(fin).slice(0, 240));
    if (!/nincs app/.test(fin.ctx)) throw new Error('Törlés után a fejléc nem „nincs app”: ' + fin.ctx);
    if (!/Még nincs TreeAppod/.test(fin.empty)) throw new Error('Törlés után az üres lista szövege nem megfelelő: ' + fin.empty.slice(0, 100));
  });
  /* ===================== 0.4.7 – Agent-kör felületi tesztje ===================== */
  await step('0.4.7 terv: becsült eszközök a kártyán, jóváhagyás után pipált lépések és folyamatjelző', async () => {
    await newBitChat();
    await send('Készíts egy tervet: nézz utána a weben, és készíts egy fájlt.');
    await win.waitForSelector('.plan-card.pending', { timeout: 15000 });
    await win.waitForTimeout(350);
    const chips = await win.evaluate(() => {
      const c = document.querySelector('.plan-card.pending');
      return {
        tools: [...c.querySelectorAll('.plan-tools .plan-tool')].map((x) => x.textContent.trim()),
        steps: c.querySelectorAll('.plan-steps li').length,
        prog: !!c.querySelector('.plan-progress')
      };
    });
    console.log('   0.4.7 terv eszközök:', JSON.stringify(chips).slice(0, 300));
    if (chips.tools.length < 2) throw new Error('A tervkártyán nincsenek becsült eszközök: ' + JSON.stringify(chips));
    if (chips.prog) throw new Error('Jóváhagyás előtt nem lehet folyamatjelző a kártyán.');
    await shot('183-plan-tools');
    await win.locator('.plan-card.pending [data-plan-approve]').click();
    await win.waitForFunction(() => { const c = document.querySelector('.plan-card'); return !!(c && c.classList.contains('approved')); }, null, { timeout: 10000 });
    await win.waitForFunction(() => document.querySelectorAll('.plan-steps.tracked li.done').length > 0 && !document.querySelector('#sendBtn.stop'), null, { timeout: 45000 });
    await win.waitForTimeout(800);
    const done = await win.evaluate(() => {
      const c = document.querySelector('.plan-card.approved');
      const lis = [...c.querySelectorAll('.plan-steps.tracked li')];
      const bar = c.querySelector('.plan-progress-bar');
      return { total: lis.length, done: lis.filter((l) => l.classList.contains('done')).length, marks: lis.map((l) => (l.querySelector('.plan-mark') || {}).textContent || ''), bar: bar ? bar.style.width : '' };
    });
    console.log('   0.4.7 pipált lépések:', JSON.stringify(done));
    if (!done.total) throw new Error('A jóváhagyott tervnél nincsenek követett (pipált) lépések.');
    if (done.done !== done.total) throw new Error(`Nem készült el minden lépés: ${done.done}/${done.total}`);
    if (!done.marks.every((m) => m === '✔')) throw new Error('A kész lépéseknél nincs pipa: ' + JSON.stringify(done.marks));
    if (!/100%/.test(done.bar)) throw new Error('A folyamatjelző nem 100%-on áll: ' + done.bar);
    await shot('184-plan-done');
  });
  await step('0.4.7 „Ne kérdezz, csak csináld” kapcsoló a beírómezőnél', async () => {
    await newBitChat();
    const init = await win.evaluate(() => { const b = document.querySelector('#justDoToggle'); return { has: !!b, active: b ? b.classList.contains('active') : null, title: b ? b.getAttribute('title') : '' }; });
    console.log('   justDo:', JSON.stringify(init).slice(0, 220));
    if (!init.has) throw new Error('Nincs „Ne kérdezz, csak csináld” kapcsoló a beírómezőnél.');
    if (init.active) throw new Error('Alapállapotban a „csak csináld” kapcsoló nem aktív.');
    await win.locator('#justDoToggle').click();
    await win.waitForFunction(() => state.conversation && state.conversation.justDo === true, null, { timeout: 8000 });
    await win.waitForTimeout(350);
    const on = await win.evaluate(() => ({ active: document.querySelector('#justDoToggle').classList.contains('active'), pressed: document.querySelector('#justDoToggle').getAttribute('aria-pressed') }));
    if (!on.active || on.pressed !== 'true') throw new Error('A „csak csináld” kapcsoló nem váltott aktívra: ' + JSON.stringify(on));
    await shot('185-justdo-on');
    await win.locator('#justDoToggle').click();
    await win.waitForFunction(() => state.conversation && state.conversation.justDo === false, null, { timeout: 8000 });
    await win.waitForTimeout(250);
  });
  await step('0.4.7 memória ablak: közös és saját memória, hozzáadás és törlés', async () => {
    await dismissModals(); await backToChat(); await setKind('bit');
    await win.locator('.agent-item[data-agent-id="bit"]').click();
    await win.waitForTimeout(350);
    await win.evaluate(() => { const o = currentOwner(); if (o && o.type === 'agent') openMemoryModal(o.agent); });
    await win.waitForSelector('#memoryGlobalNew', { timeout: 8000 });
    const secs = await win.evaluate(() => ({ secs: [...document.querySelectorAll('#memoryList .memory-section')].map((x) => x.querySelector('.memory-sec-head strong').textContent), auto: !!document.querySelector('#memoryAutoChk'), add: !!document.querySelector('#memoryNew') }));
    console.log('   memória szakaszok:', JSON.stringify(secs).slice(0, 240));
    if (!secs.secs.includes('Közös memória')) throw new Error('Hiányzik a „Közös memória” szakasz: ' + JSON.stringify(secs.secs));
    if (!secs.auto) throw new Error('Hiányzik az „Automatikus memória” kapcsoló.');
    const fact = 'A nevem Teszt Elek, a kedvenc színem a zöld.';
    await win.locator('#memoryGlobalNew').fill(fact);
    await win.locator('#memoryGlobalAddBtn').click();
    await win.waitForFunction((t) => [...document.querySelectorAll('#memoryList .memory-item textarea')].some((x) => x.value === t), fact, { timeout: 8000 });
    const saved = await win.evaluate(() => inv('memory:list'));
    if (!(saved.items || []).some((m) => /Teszt Elek/.test(m.text || '') && m.scope === 'global')) throw new Error('A közös memória nem mentődött el: ' + JSON.stringify(saved).slice(0, 240));
    await shot('186-memory-modal');
    // törlés: a saját sorának a törlő gombja
    await win.evaluate((t) => {
      const row = [...document.querySelectorAll('#memoryList .memory-item')].find((r) => { const ta = r.querySelector('textarea'); return ta && ta.value === t; });
      const del = row && row.querySelector('[data-mem-del]');
      if (del) del.click();
    }, fact);
    await win.waitForFunction((t) => ![...document.querySelectorAll('#memoryList .memory-item textarea')].some((x) => x.value === t), fact, { timeout: 8000 });
    const after = await win.evaluate(() => inv('memory:list'));
    if ((after.items || []).some((m) => /Teszt Elek/.test(m.text || ''))) throw new Error('A törölt memória még benne van: ' + JSON.stringify(after.items).slice(0, 240));
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForTimeout(300);
  });
  await step('0.4.7 csapat panel: feladat felvétele a Byte-csapat táblájára', async () => {
    await dismissModals();
    await ensurePanel('team');
    await win.waitForSelector('#teamNewBtn', { timeout: 8000 });
    const empty = await win.evaluate(() => ({ stats: !!document.querySelector('#teamStats'), runAll: !!document.querySelector('#teamRunAll') }));
    console.log('   csapat panel:', JSON.stringify(empty));
    await win.locator('#teamNewBtn').click();
    await win.waitForSelector('#teamTitle', { timeout: 8000 });
    await win.locator('#teamTitle').fill('Heti jegyzet összefoglaló');
    await win.locator('#teamBrief').fill('Készíts rövid összefoglalót a heti jegyzetekből, és írd le a főbb teendőket.');
    await win.locator('#teamSaveBtn').click();
    await win.waitForFunction(() => !!document.querySelector('.team-card'), null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const card = await win.evaluate(() => {
      const c = document.querySelector('.team-card');
      return { title: (c.querySelector('.team-card-title') || {}).textContent, badge: (c.querySelector('.team-badge') || {}).textContent, assign: !!c.querySelector('[data-team-assign]'), run: !!c.querySelector('[data-team-run]'), del: !!c.querySelector('[data-team-del]') };
    });
    console.log('   csapat kártya:', JSON.stringify(card));
    if (!/Heti jegyzet/.test(card.title || '')) throw new Error('A csapatfeladat címe nem megfelelő: ' + card.title);
    if (!/Nyitott/.test(card.badge || '')) throw new Error('Az új csapatfeladat állapota nem „Nyitott”: ' + card.badge);
    if (!card.assign || !card.run || !card.del) throw new Error('A csapatkártyáról hiányoznak a műveletek: ' + JSON.stringify(card));
    await shot('187-team-panel');
    await win.locator('.team-card [data-team-del]').click();
    await win.waitForSelector('#modalRoot [data-confirm]', { timeout: 8000 });
    await win.locator('#modalRoot [data-confirm]').click();
    await win.waitForFunction(() => !document.querySelector('.team-card'), null, { timeout: 10000 });
    await win.waitForTimeout(300);
  });
  await step('0.4.7 ütemezés: feltételes figyelő feladat az űrlapon', async () => {
    await dismissModals();
    await ensurePanel('schedule');
    await win.waitForSelector('#scheduleNewBtn', { timeout: 8000 });
    await win.locator('#scheduleNewBtn').click();
    await win.waitForSelector('#schedCondMode', { timeout: 8000 });
    const form = await win.evaluate(() => ({ opts: [...document.querySelectorAll('#schedCondMode option')].map((o) => o.value), textHidden: document.querySelector('#schedCondTextField').style.display === 'none' }));
    console.log('   ütemezés feltétel:', JSON.stringify(form));
    if (JSON.stringify(form.opts) !== JSON.stringify(['always', 'changed', 'contains', 'not_contains'])) throw new Error('A feltétel-választó opciói nem megfelelők: ' + JSON.stringify(form.opts));
    if (!form.textHidden) throw new Error('„Minden futáskor” mellett nem lehet látható a keresett szöveg mezője.');
    await win.locator('#schedTitle').fill('Reggeli időjárás figyelő');
    await win.locator('#schedPrompt').fill('Nézd meg a mai időjárást, és foglald össze röviden.');
    await win.locator('#schedCondMode').selectOption('contains');
    await win.waitForFunction(() => document.querySelector('#schedCondTextField').style.display !== 'none', null, { timeout: 5000 });
    await win.locator('#schedCondText').fill('eső');
    await shot('188-schedule-cond');
    await win.locator('#schedSaveBtn').click();
    await win.waitForFunction(() => !!document.querySelector('.schedule-card'), null, { timeout: 10000 });
    await win.waitForTimeout(400);
    const card = await win.evaluate(() => {
      const all = [...document.querySelectorAll('.schedule-card')];
      const c = all.find((x) => /Reggeli időjárás/.test(x.textContent || '')) || all[all.length - 1];
      return { title: (c.querySelector('.schedule-card-title') || {}).textContent, cond: [...c.querySelectorAll('.schedule-chip.cond')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()) };
    });
    console.log('   ütemezett feltételes feladat:', JSON.stringify(card).slice(0, 260));
    if (!/Reggeli időjárás/.test(card.title || '')) throw new Error('Az ütemezett feladat címe nem megfelelő: ' + card.title);
    if (!card.cond.length || !/eső/i.test(card.cond.join(' '))) throw new Error('A feltételes figyelő címkéje nem látszik a kártyán: ' + JSON.stringify(card.cond));
    await shot('189-schedule-cond-card');
  });
  /* ===== 0.4.8 iOS ingyenes utak ===== */
  await step('0.4.8 iOS ingyenes utak: a panel kinyílik, négy ingyenes út és linkek, fizetős csak jelzés, az iOS sor gombjai', async () => {
    await dismissModals();
    await ensurePanel('apps');
    await win.waitForFunction(() => !!document.querySelector('#apIos .ios-head'), null, { timeout: 15000 });
    const closed0 = await win.evaluate(() => {
      const h = document.querySelector('#apIos .ios-head');
      return { title: ((document.querySelector('#apIos .ios-head-title') || {}).textContent || '').trim(), expanded: h.getAttribute('aria-expanded'), body: !!document.querySelector('#apIos .ios-body'), state: ((document.querySelector('#apIos .ios-head-state') || {}).textContent || '').trim() };
    });
    console.log('   iOS fejléc (zárva):', JSON.stringify(closed0).slice(0, 260));
    if (!/iOS – ingyenes utak/.test(closed0.title)) throw new Error('Az iOS panel címe nem megfelelő: ' + closed0.title);
    if (closed0.expanded !== 'false' || closed0.body) throw new Error('Az iOS panel alapból nyitva lenne: ' + JSON.stringify(closed0));
    await win.locator('#apIos .ios-head').click();
    await win.waitForFunction(() => {
      const b = document.querySelector('#apIos .ios-body');
      if (!b) return false;
      const t = b.textContent || '';
      return document.querySelectorAll('#apIos .ios-card').length >= 4 && /Expo\/EAS felhőbeli build/.test(t) && /xtool/.test(t) && /Codemagic/.test(t) && /GitHub Actions/.test(t) && /Apple Developer Program/.test(t);
    }, null, { timeout: 15000 });
    const info = await win.evaluate(() => {
      const b = document.querySelector('#apIos .ios-body');
      const txt = (b.innerText || '');
      return {
        cards: [...b.querySelectorAll('.ios-card-title')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
        free: b.querySelectorAll('.ios-free').length,
        links: [...b.querySelectorAll('.apps-link-btn')].map((x) => x.dataset.url || ''),
        paid: ((b.querySelector('.ios-paid') || {}).innerText || '').replace(/\s+/g, ' ').trim(),
        login: !!b.querySelector('[data-ap-act="iosLogin"]'),
        token: !!b.querySelector('[data-ap-act="iosTokenToggle"]'),
        xtoolSetup: !!b.querySelector('[data-ap-act="iosXtoolSetup"]'),
        refreshState: !!b.querySelector('[data-ap-act="iosRefreshState"]'),
        cmToken: !!b.querySelector('#iosCmToken') && !!b.querySelector('[data-ap-act="iosCodemagic"]'),
        text: txt
      };
    });
    console.log('   iOS panel:', JSON.stringify({ cards: info.cards, free: info.free, links: info.links, login: info.login, token: info.token, xtoolSetup: info.xtoolSetup, refreshState: info.refreshState, cmToken: info.cmToken }).slice(0, 620));
    if (info.cards.length < 4) throw new Error('Nem négy ingyenes út kártya van: ' + JSON.stringify(info.cards));
    for (const need of ['Expo/EAS felhőbeli build', 'xtool', 'Codemagic', 'GitHub Actions']) if (!info.cards.some((c) => c.includes(need))) throw new Error('Hiányzó kártya: ' + need + ' (' + info.cards.join(' | ') + ')');
    for (const need of ['ingyenes', '15 iOS + 15 Android build ingyen', 'kártya és telefonszám nélkül', '7 napig', '250 ingyenes macOS', 'Build oldal']) {
      if (need === 'Build oldal') continue;
      if (!info.text.includes(need)) throw new Error('Hiányzó magyar magyarázat: ' + need);
    }
    for (const need of ['https://expo.dev/signup', 'https://xtool.sh/documentation/xtool/installation-linux/', 'https://codemagic.io/signup', 'https://docs.github.com/actions']) if (!info.links.includes(need)) throw new Error('Hiányzó link: ' + need + ' (' + info.links.join(', ') + ')');
    if (!/99 USD\/év/.test(info.paid) || !/csak jelzés/.test(info.paid) || !/soha nem kér kártyaadatot/.test(info.paid)) throw new Error('A fizetős rész jelzése nem megfelelő: ' + info.paid.slice(0, 200));
    if (info.free < 4) throw new Error('Kevesebb mint négy „ingyenes” jelvény: ' + info.free);
    if (!info.login || !info.token || !info.xtoolSetup || !info.refreshState || !info.cmToken) throw new Error('Hiányzó művelet az iOS panelen: ' + JSON.stringify(info).slice(0, 260));
    await shot('190-ios-free-paths');
    // Az app iOS sorában a szimulátor build, az xtool-os telepítés és a GitHub workflow gomb
    await win.locator('#apTemplates [data-ap-tpl="szokas"]').click();
    await win.waitForFunction(() => { const c = document.querySelector('#apList .gcard.apps-card'); const r = c && c.querySelector('.apps-plat-ios'); return !!r && !!r.querySelector('[data-ap-act="iosSimBuild"]'); }, null, { timeout: 40000 });
    const row = await win.evaluate(() => {
      const r = document.querySelector('#apList .gcard.apps-card .apps-plat-ios');
      return {
        name: ((r.querySelector('.apps-plat-name') || {}).textContent || '').trim(),
        state: ((r.querySelector('.apps-plat-state') || {}).textContent || '').trim(),
        acts: [...r.querySelectorAll('.apps-plat-actions [data-ap-act]')].map((b) => b.dataset.apAct),
        labels: [...r.querySelectorAll('.apps-plat-actions .btn')].map((b) => b.innerText.replace(/\s+/g, ' ').trim())
      };
    });
    console.log('   iOS sor:', JSON.stringify(row).slice(0, 420));
    for (const need of ['iosSimBuild', 'iosXtool', 'iosGithub', 'build', 'export']) if (!row.acts.includes(need)) throw new Error('Hiányzó iOS sor művelet: ' + need + ' (' + row.acts.join(',') + ')');
    for (const need of ['Szimulátor build (ingyenes)', 'Telepítés iPhone-ra (xtool)', 'GitHub workflow']) if (!row.labels.some((l) => l.includes(need))) throw new Error('Hiányzó iOS sor gomb: ' + need + ' (' + row.labels.join(' | ') + ')');
    if (!/iOS/.test(row.name)) throw new Error('Az iOS sor neve nem megfelelő: ' + row.name);
    await shot('191-ios-app-row');
  });
  /* ===== 0.4.9 Beépített böngésző + Quick Chat + agent-képességek ===== */
  await step('0.4.9 böngésző: ⋮ menü, treeai://history, kézi mentés, keresés, csoportok', async () => {
    await dismissModals(); await backToChat();
    await win.evaluate(() => window.openPanel('browser', { url: 'treeai://history' }));
    await win.waitForFunction(() => {
      const h = document.querySelector('#browserInternal:not(.hidden) .bi-heading h3');
      return !!(state.panel && state.panel.open && state.panel.tab === 'browser' && h && h.textContent.trim() === 'Előzmények');
    }, null, { timeout: 20000 });
    const hist = await win.evaluate(() => {
      const c = document.querySelector('#browserInternal');
      return {
        addr: (document.querySelector('#browserAddress') || {}).value || '',
        nav: [...c.querySelectorAll('.bi-nav-btn')].map((b) => b.dataset.page),
        exports: [...c.querySelectorAll('[data-bi="history-export"]')].map((b) => b.dataset.fmt),
        search: !!c.querySelector('#biHistorySearch'),
        clear: !!c.querySelector('[data-bi="history-clear"]'),
        webviews: document.querySelectorAll('#browserViews webview.active').length
      };
    });
    console.log('   0.4.9 history oldal:', JSON.stringify(hist).slice(0, 300));
    if (hist.addr !== 'treeai://history') throw new Error('A címsor nem a treeai://history oldalt mutatja: ' + hist.addr);
    for (const p of ['history', 'password', 'account', 'settings', 'downloads', 'bookmarks']) if (!hist.nav.includes(p)) throw new Error('Hiányzó belső oldal a navigációban: ' + p + ' (' + hist.nav.join(',') + ')');
    for (const f of ['json', 'html', 'csv']) if (!hist.exports.includes(f)) throw new Error('Hiányzó előzmény-export: ' + f);
    if (!hist.search || !hist.clear) throw new Error('Hiányzik az előzmény-kereső vagy a törlés gomb.');
    if (hist.webviews !== 0) throw new Error('A treeai:// oldal alatt látszik a webnézet (' + hist.webviews + ').');

    // Kézzel mentett előzmény (ugyanezt az utat használja a ⋮ menü „Oldal mentése” pontja és az AI is).
    const manualUrl = 'https://example.org/treeai-kezi-mentes';
    await win.evaluate((u) => window.treeai.invoke('bdata:history:add', { url: u, title: 'TreeAI kézi előzmény teszt', manual: true }), manualUrl);
    await win.waitForFunction((u) => [...document.querySelectorAll('#biHistoryList .bi-link')].some((b) => b.dataset.url === u), manualUrl, { timeout: 15000 });

    // Automatikus mentés: valódi oldal megnyitása a helyi próbaszerverről.
    await win.locator('#browserAddress').fill(shopUrlA + '/');
    await win.locator('#browserAddress').press('Enter');
    await win.waitForFunction(() => !!document.querySelector('#browserViews webview.active') && document.querySelector('#browserInternal').classList.contains('hidden'), null, { timeout: 20000 });
    let autoOk = false;
    for (let i = 0; i < 40 && !autoOk; i++) {
      const r = await win.evaluate((u) => window.treeai.invoke('bdata:history:list', { limit: 80, q: u }), shopUrlA + '/');
      autoOk = !!(r && r.ok && (r.items || []).some((h) => h.url === shopUrlA + '/'));
      if (!autoOk) await win.waitForTimeout(300);
    }
    if (!autoOk) throw new Error('A megnyitott oldal nem került be automatikusan az előzményekbe: ' + shopUrlA + '/');

    // A ⋮ menü a böngésző fejlécében nyílik, minden művelettel.
    await win.locator('#browserMenuBtn').click();
    await win.waitForFunction(() => { const m = document.querySelector('#browserMenu'); return !!m && !m.classList.contains('hidden'); }, null, { timeout: 5000 });
    const menu = await win.evaluate(() => {
      const m = document.querySelector('#browserMenu');
      return {
        items: [...m.querySelectorAll('[data-bmenu]')].map((b) => b.dataset.bmenu),
        label: ((document.querySelector('#bmenuBookmarkLabel') || {}).textContent || '').trim(),
        zoom: ((document.querySelector('#bmenuZoomVal') || {}).textContent || '').trim(),
        inChrome: !!m.closest('.browser-chrome')
      };
    });
    console.log('   0.4.9 ⋮ menü:', JSON.stringify({ n: menu.items.length, items: menu.items.join(','), label: menu.label, zoom: menu.zoom }).slice(0, 420));
    for (const need of ['history', 'password', 'account', 'settings', 'downloads', 'bookmarks', 'newtab', 'bookmark', 'savehistory', 'external', 'zoom-out', 'zoom-reset', 'zoom-in']) if (!menu.items.includes(need)) throw new Error('Hiányzó ⋮ menüpont: ' + need + ' (' + menu.items.join(',') + ')');
    if (!menu.inChrome) throw new Error('A ⋮ menü nem a böngésző fejlécében van.');
    if (menu.label !== 'Könyvjelző hozzáadása') throw new Error('A könyvjelző menüpont felirata rossz: ' + menu.label);
    if (menu.zoom !== '100%') throw new Error('A nagyítás kijelzése rossz: ' + menu.zoom);
    await shot('192-browser-menu');

    // Vissza a weboldalról a treeai://history oldalra a menüből: a lista frissül (ne a régi maradjon).
    await win.locator('#browserMenu [data-bmenu="history"]').click();
    await win.waitForFunction((u) => {
      const h = document.querySelector('#browserInternal:not(.hidden) .bi-heading h3');
      return !!(h && h.textContent.trim() === 'Előzmények' && [...document.querySelectorAll('#biHistoryList .bi-link')].some((b) => b.dataset.url === u));
    }, shopUrlA + '/', { timeout: 15000 });
    const histView = await win.evaluate(() => {
      const c = document.querySelector('#browserInternal');
      const items = [...c.querySelectorAll('#biHistoryList .bi-item')];
      const times = items.map((i) => ((i.querySelector('.bi-time') || {}).textContent || '').trim());
      return {
        groups: c.querySelectorAll('#biHistoryList .bi-group').length,
        firstGroup: ((c.querySelector('#biHistoryList .bi-group-title') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        items: items.length,
        timesOk: times.length > 0 && times.every((t) => /^\d{2}:\d{2}$/.test(t)),
        dels: c.querySelectorAll('#biHistoryList [data-bi="history-del"]').length,
        count: ((c.querySelector('.bi-count') || {}).textContent || '').trim()
      };
    });
    console.log('   0.4.9 előzmények:', JSON.stringify(histView));
    if (histView.items < 2) throw new Error('Legalább 2 előzmény kellene (kézi + automatikus), van: ' + histView.items);
    if (!/^Ma\b/.test(histView.firstGroup)) throw new Error('Az első dátumcsoport nem a mai nap: ' + histView.firstGroup);
    if (!histView.timesOk) throw new Error('Az előzményeknél nem minden időpont óra:perc alakú.');
    if (histView.dels !== histView.items) throw new Error('Nem minden előzménynél van törlés gomb.');
    await shot('193-browser-history');

    // Keresés az előzményekben.
    await win.locator('#biHistorySearch').fill('kézi előzmény');
    await win.waitForFunction(() => { const it = [...document.querySelectorAll('#biHistoryList .bi-item')]; return it.length === 1 && /TreeAI kézi előzmény teszt/.test(it[0].textContent); }, null, { timeout: 8000 });
    await win.locator('#biHistorySearch').fill('nincsilyenkereses-xyz');
    await win.waitForFunction(() => { const e = document.querySelector('#biHistoryList .bi-empty'); return !!e && /Nincs találat/.test(e.textContent); }, null, { timeout: 8000 });
    await win.locator('#biHistorySearch').fill('');
    await win.waitForFunction(() => document.querySelectorAll('#biHistoryList .bi-item').length >= 2, null, { timeout: 8000 });

    // Törlés: a bdata:changed miatt az oldal teljesen frissül (a szűrés is nullázódik), ezért azt nézzük, hogy a bejegyzés eltűnt.
    await win.locator('#biHistorySearch').fill('kézi előzmény');
    await win.waitForFunction(() => document.querySelectorAll('#biHistoryList .bi-item').length === 1, null, { timeout: 8000 });
    await win.locator('#biHistoryList [data-bi="history-del"]').first().click();
    await win.waitForFunction((u) => ![...document.querySelectorAll('#biHistoryList .bi-link')].some((b) => b.dataset.url === u), manualUrl, { timeout: 10000 });
    const afterDel = await win.evaluate((u) => window.treeai.invoke('bdata:history:list', { q: u }), 'treeai-kezi-mentes');
    if (afterDel && afterDel.ok && (afterDel.items || []).length) throw new Error('A törölt előzmény még a listában van.');
  });
  await step('0.4.9 treeai://settings, account, downloads, bookmarks', async () => {
    // A ⋮ menüből a Beállítások oldalra.
    await win.locator('#browserMenuBtn').click();
    await win.waitForFunction(() => { const m = document.querySelector('#browserMenu'); return !!m && !m.classList.contains('hidden'); }, null, { timeout: 5000 });
    await win.locator('#browserMenu [data-bmenu="settings"]').click();
    await win.waitForFunction(() => {
      const c = document.querySelector('#browserInternal:not(.hidden)');
      const h = c && c.querySelector('.bi-heading h3');
      return !!(h && h.textContent.trim() === 'Beállítások' && c.querySelector('select[data-bset="searchEngine"]'));
    }, null, { timeout: 15000 });
    const setInfo = await win.evaluate(() => {
      const c = document.querySelector('#browserInternal');
      return {
        addr: (document.querySelector('#browserAddress') || {}).value || '',
        selects: [...c.querySelectorAll('select[data-bset]')].map((s) => s.dataset.bset),
        checks: [...c.querySelectorAll('input[type="checkbox"][data-bset]')].map((s) => s.dataset.bset),
        engines: [...c.querySelectorAll('select[data-bset="searchEngine"] option')].map((o) => o.value),
        texts: [...c.querySelectorAll('input[data-bset]')].map((s) => s.dataset.bset),
        sync: !!c.querySelector('#biSyncEnabled'),
        syncNow: !!c.querySelector('[data-bi="sync-now"]')
      };
    });
    console.log('   0.4.9 beállítás oldal:', JSON.stringify(setInfo).slice(0, 420));
    if (setInfo.addr !== 'treeai://settings') throw new Error('A címsor nem a treeai://settings oldalt mutatja: ' + setInfo.addr);
    for (const s of ['homepage', 'downloadDir', 'zoom']) if (!setInfo.texts.includes(s)) throw new Error('Hiányzó beállítás-mező: ' + s);
    for (const s of ['searchEngine', 'theme', 'linkOpen', 'cookies']) if (!setInfo.selects.includes(s)) throw new Error('Hiányzó beállítás-választó: ' + s);
    for (const s of ['saveHistory', 'passwordManager', 'popups', 'javascript', 'askDownloadDir', 'restoreTabs']) if (!setInfo.checks.includes(s)) throw new Error('Hiányzó beállítás-kapcsoló: ' + s);
    for (const e of ['google', 'duckduckgo', 'bing']) if (!setInfo.engines.includes(e)) throw new Error('Hiányzó keresőmotor: ' + e);
    if (!setInfo.sync || !setInfo.syncNow) throw new Error('Hiányzik a böngésző-szinkron kapcsolója vagy a „Szinkron most” gomb.');

    // Keresőmotor váltás: mentődik, és a címsor a választott keresőt használja.
    await win.locator('#browserInternal select[data-bset="searchEngine"]').selectOption('duckduckgo');
    await win.waitForFunction(() => !!(state.bdata && state.bdata.settings && state.bdata.settings.searchEngine === 'duckduckgo'), null, { timeout: 8000 });
    const ddg = await win.evaluate(() => normalizeUrlInput('időjárás Budapest'));
    if (!/^https:\/\/duckduckgo\.com\/\?q=/.test(ddg)) throw new Error('A keresés nem a DuckDuckGót használja: ' + ddg);
    await win.locator('#browserInternal select[data-bset="searchEngine"]').selectOption('google');
    await win.waitForFunction(() => !!(state.bdata && state.bdata.settings && state.bdata.settings.searchEngine === 'google'), null, { timeout: 8000 });

    // Egy kapcsoló átállítása és visszaállítása.
    const beforePop = await win.evaluate(() => !!(state.bdata.settings.popups !== false));
    await win.locator('#browserInternal input[data-bset="popups"]').evaluate((el) => el.click());
    await win.waitForFunction((b) => !!(state.bdata && state.bdata.settings && (state.bdata.settings.popups !== false) === !b), beforePop, { timeout: 8000 });
    await win.locator('#browserInternal input[data-bset="popups"]').evaluate((el) => el.click());
    await win.waitForFunction((b) => !!(state.bdata && state.bdata.settings && (state.bdata.settings.popups !== false) === b), beforePop, { timeout: 8000 });

    // Böngészőadatok szinkronja be/ki a treeai://settings oldalról.
    const syncBefore = await win.evaluate(() => !!(state.bdata && state.bdata.sync && state.bdata.sync.enabled));
    await win.locator('#browserInternal #biSyncEnabled').evaluate((el) => el.click());
    await win.waitForFunction((b) => !!(state.bdata && state.bdata.sync && !!state.bdata.sync.enabled === !b), syncBefore, { timeout: 20000 });
    console.log('   0.4.9 böngésző-szinkron:', JSON.stringify(await win.evaluate(() => state.bdata.sync)).slice(0, 260));
    await win.locator('#browserInternal #biSyncEnabled').evaluate((el) => el.click());
    await win.waitForFunction((b) => !!(state.bdata && state.bdata.sync && !!state.bdata.sync.enabled === b), syncBefore, { timeout: 20000 });

    // treeai://account, treeai://downloads, treeai://bookmarks – kézzel beírt címmel is.
    for (const [page, title] of [['account', 'Fiók'], ['downloads', 'Letöltések'], ['bookmarks', 'Könyvjelzők']]) {
      await win.locator('#browserAddress').fill('treeai://' + page);
      await win.locator('#browserAddress').press('Enter');
      await win.waitForFunction((t) => {
        const c = document.querySelector('#browserInternal:not(.hidden)');
        const h = c && c.querySelector('.bi-heading h3');
        return !!(h && h.textContent.trim() === t && (c.querySelector('.bi-list') || c.querySelector('.bi-account')));
      }, title, { timeout: 15000 });
    }
    const acc = await win.evaluate(() => {
      const c = document.querySelector('#browserInternal');
      return { addr: (document.querySelector('#browserAddress') || {}).value || '', name: ((c.querySelector('.bi-account-name') || {}).textContent || '').trim(), badge: ((c.querySelector('.bi-badge') || {}).textContent || '').trim() };
    });
    console.log('   0.4.9 fiók oldal:', JSON.stringify(acc));
    if (acc.addr !== 'treeai://bookmarks') throw new Error('A címsor nem a treeai://bookmarks oldalt mutatja: ' + acc.addr);

    // Könyvjelző a ⋮ menüből, majd törlés a treeai://bookmarks oldalon.
    await win.locator('#browserAddress').fill(shopUrlA + '/');
    await win.locator('#browserAddress').press('Enter');
    await win.waitForFunction(() => !!document.querySelector('#browserViews webview.active') && document.querySelector('#browserInternal').classList.contains('hidden'), null, { timeout: 20000 });
    await win.locator('#browserMenuBtn').click();
    await win.waitForFunction(() => { const m = document.querySelector('#browserMenu'); return !!m && !m.classList.contains('hidden'); }, null, { timeout: 5000 });
    await win.locator('#browserMenu [data-bmenu="bookmark"]').click();
    let bmOk = false;
    for (let i = 0; i < 30 && !bmOk; i++) {
      const r = await win.evaluate(() => window.treeai.invoke('bdata:bookmarks:list'));
      bmOk = !!(r && r.ok && (r.items || []).some((b) => b.url === shopUrlA + '/'));
      if (!bmOk) await win.waitForTimeout(250);
    }
    if (!bmOk) throw new Error('A ⋮ menüből nem került be a könyvjelző: ' + shopUrlA + '/');
    await win.locator('#browserAddress').fill('treeai://bookmarks');
    await win.locator('#browserAddress').press('Enter');
    await win.waitForFunction((u) => [...document.querySelectorAll('#browserInternal:not(.hidden) .bi-link')].some((b) => b.dataset.url === u), shopUrlA + '/', { timeout: 15000 });
    await win.evaluate((u) => {
      const row = [...document.querySelectorAll('#browserInternal .bi-item')].find((r) => { const a = r.querySelector('.bi-link'); return a && a.dataset.url === u; });
      const del = row && row.querySelector('[data-bi="bm-del"]');
      if (del) del.click();
    }, shopUrlA + '/');
    await win.waitForFunction((u) => ![...document.querySelectorAll('#browserInternal .bi-link')].some((b) => b.dataset.url === u), shopUrlA + '/', { timeout: 10000 });
    const bmLeft = await win.evaluate(() => window.treeai.invoke('bdata:bookmarks:list'));
    if (bmLeft && bmLeft.ok && (bmLeft.items || []).some((b) => b.url === shopUrlA + '/')) throw new Error('A törölt könyvjelző még a listában van.');
  });
  await step('0.4.9 treeai://password: mentés, maszkolás, megmutatás, titkos tárolás, törlés', async () => {
    await win.locator('#browserAddress').fill('treeai://password');
    await win.locator('#browserAddress').press('Enter');
    await win.waitForFunction(() => {
      const c = document.querySelector('#browserInternal:not(.hidden)');
      const h = c && c.querySelector('.bi-heading h3');
      return !!(h && h.textContent.trim() === 'Jelszavak' && c.querySelector('[data-bi="pw-new"]'));
    }, null, { timeout: 15000 });
    const pwHead = await win.evaluate(() => {
      const c = document.querySelector('#browserInternal');
      return {
        addr: (document.querySelector('#browserAddress') || {}).value || '',
        note: ((c.querySelector('.bi-note') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        btns: [...c.querySelectorAll('[data-bi^="pw-"]')].map((b) => b.dataset.bi + (b.dataset.fmt ? ':' + b.dataset.fmt : ''))
      };
    });
    console.log('   0.4.9 jelszavak oldal:', JSON.stringify({ addr: pwHead.addr, btns: pwHead.btns, note: pwHead.note.slice(0, 110) }).slice(0, 360));
    if (pwHead.addr !== 'treeai://password') throw new Error('A címsor nem a treeai://password oldalt mutatja: ' + pwHead.addr);
    if (!/titkosítva/.test(pwHead.note) || !/AI soha nem tudja kiolvasni/.test(pwHead.note)) throw new Error('A jelszóoldal titkosítási figyelmeztetése hiányos: ' + pwHead.note);
    for (const b of ['pw-new', 'pw-import', 'pw-export:csv', 'pw-export:json']) if (!pwHead.btns.includes(b)) throw new Error('Hiányzó jelszó-művelet: ' + b + ' (' + pwHead.btns.join(',') + ')');

    const PW_SITE = 'TreeAI próbaoldal';
    const PW_SECRET = 'Titkos-Jelszo-049!';
    await win.locator('#browserInternal [data-bi="pw-new"]').click();
    await win.waitForSelector('#biPwSite', { timeout: 8000 });
    await win.locator('#biPwSite').fill(PW_SITE);
    await win.locator('#biPwUrl').fill('https://proba.example.org/login');
    await win.locator('#biPwUser').fill('noel.teszt@example.org');
    await win.locator('#biPwPass').fill(PW_SECRET);
    await win.locator('#biPwNote').fill('uitest');
    await win.locator('#browserInternal [data-bi="pw-save"]').click();
    await win.waitForFunction((t) => [...document.querySelectorAll('#browserInternal .bi-item.pw')].some((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t), PW_SITE, { timeout: 15000 });
    const masked = await win.evaluate((t) => {
      const row = [...document.querySelectorAll('#browserInternal .bi-item.pw')].find((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t);
      return {
        user: ((row.querySelector('.bi-pw-user') || {}).textContent || '').trim(),
        pass: ((row.querySelector('.bi-pw-pass') || {}).textContent || '').trim(),
        form: !!document.querySelector('#browserInternal .bi-form'),
        inDom: document.querySelector('#browserInternal').innerHTML.includes('Titkos-Jelszo-049!')
      };
    }, PW_SITE);
    console.log('   0.4.9 jelszó sor:', JSON.stringify(masked));
    if (!/^•+$/.test(masked.pass)) throw new Error('A mentett jelszó nincs maszkolva: ' + masked.pass);
    if (masked.form) throw new Error('A jelszó űrlap nem záródott be mentés után.');
    if (masked.inDom) throw new Error('A jelszó nyíltan szerepel az oldal DOM-jában maszkolt állapotban.');

    // Titkos tárolás: sem a böngészőadat-fájl, sem a titkos tároló nem tartalmazza nyíltan.
    let rawBdata = ''; let rawVault = '';
    try { rawBdata = fs.readFileSync(path.join(dataDir, 'browser-data.json'), 'utf8'); } catch (_) { /* ignore */ }
    try { rawVault = fs.readFileSync(path.join(dataDir, 'secrets.vault'), 'utf8'); } catch (_) { /* ignore */ }
    if (rawBdata.includes(PW_SECRET)) throw new Error('A jelszó nyílt szövegként szerepel a browser-data.json fájlban!');
    if (rawVault.includes(PW_SECRET)) throw new Error('A jelszó nyílt szövegként szerepel a titkos tárolóban (secrets.vault)!');
    let vaultObj = {};
    try { vaultObj = JSON.parse(rawVault || '{}'); } catch (_) { vaultObj = {}; }
    const blob = vaultObj && vaultObj.blobs ? vaultObj.blobs.browser_passwords : '';
    if (!blob) throw new Error('A jelszavak nem a titkos tároló browser_passwords blob-jában vannak.');
    if (!/^(safe|b64):/.test(String(blob))) throw new Error('A titkos tároló blob formátuma váratlan: ' + String(blob).slice(0, 12));
    console.log('   0.4.9 jelszó tároló:', JSON.stringify({ blobPrefix: String(blob).slice(0, 5), blobLen: String(blob).length, bdataLen: rawBdata.length }));

    // Megmutatás / elrejtés.
    const clickReveal = () => win.evaluate((t) => {
      const row = [...document.querySelectorAll('#browserInternal .bi-item.pw')].find((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t);
      const b = row && row.querySelector('[data-bi="pw-reveal"]');
      if (b) b.click();
    }, PW_SITE);
    await clickReveal();
    await win.waitForFunction((t) => [...document.querySelectorAll('#browserInternal .bi-item.pw')].some((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t && ((r.querySelector('.bi-pw-pass') || {}).textContent || '').trim() === 'Titkos-Jelszo-049!'), PW_SITE, { timeout: 8000 });
    await shot('194-password-reveal');
    await clickReveal();
    await win.waitForFunction((t) => [...document.querySelectorAll('#browserInternal .bi-item.pw')].some((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t && /^•+$/.test(((r.querySelector('.bi-pw-pass') || {}).textContent || '').trim())), PW_SITE, { timeout: 8000 });

    // Törlés (a megerősítő kérdésre igennel válaszolunk).
    await win.evaluate(() => { window.confirm = () => true; });
    await win.evaluate((t) => {
      const row = [...document.querySelectorAll('#browserInternal .bi-item.pw')].find((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t);
      const b = row && row.querySelector('[data-bi="pw-del"]');
      if (b) b.click();
    }, PW_SITE);
    await win.waitForFunction((t) => ![...document.querySelectorAll('#browserInternal .bi-item.pw')].some((r) => ((r.querySelector('.bi-pw-title') || {}).textContent || '').trim() === t), PW_SITE, { timeout: 10000 });
    const pwLeft = await win.evaluate(() => window.treeai.invoke('bdata:passwords:list'));
    if (pwLeft && pwLeft.ok && (pwLeft.items || []).some((p) => p.site === PW_SITE)) throw new Error('A törölt jelszó még a listában van.');
  });
  await step('0.4.9 keresőtalálat kártya és link-választó', async () => {
    await dismissModals();
    // Keresőtalálat kártya (Chrome-szerű találatok: cím, URL, kivonat, favicon) – ugyanaz a kártya, amit a web_search ad.
    const card = await win.evaluate(() => {
      const html = window.TreeCards.one({
        type: 'search', query: 'időjárás Budapest', provider: 'builtin', note: 'A találatok a beépített keresésből származnak.',
        results: [
          { title: 'Budapest időjárás – mai előrejelzés', url: 'https://idojaras.example.org/budapest', snippet: 'Ma Budapesten napos idő, 18 fok körül, gyenge szél.', host: 'idojaras.example.org' },
          { title: 'Időjárás Budapest – 7 napos', url: 'https://meteo.example.org/hu/budapest', snippet: 'Holnap felhős, 15 fok, kisebb eső lehetséges.', host: 'meteo.example.org' },
          { title: 'Budapest időjárás riasztások', url: 'https://riasztas.example.org/bp', snippet: 'Nincs érvényben riasztás.', host: 'riasztas.example.org' }
        ]
      });
      const old = document.getElementById('uitestSearchCard');
      if (old) old.remove();
      const box = document.createElement('div');
      box.id = 'uitestSearchCard';
      box.style.cssText = 'position:fixed;left:20px;top:70px;width:420px;max-height:70vh;overflow:auto;z-index:9999;background:var(--bg,#111);padding:10px;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.5)';
      box.innerHTML = html;
      document.body.appendChild(box);
      return {
        has: !!box.querySelector('.search-card'),
        rows: [...box.querySelectorAll('.sc-row')].map((a) => ({ href: a.getAttribute('href'), target: a.getAttribute('target'), fav: !!a.querySelector('.sc-fav'), title: ((a.querySelector('.sc-title') || {}).textContent || '').trim(), snippet: !!a.querySelector('.sc-snippet'), host: ((a.querySelector('.sc-host') || {}).textContent || '').trim() })),
        meta: ((box.querySelector('.sc-meta') || {}).textContent || '').trim(),
        note: ((box.querySelector('.sc-note') || {}).textContent || '').trim(),
        render: window.TreeCards.render([{ type: 'search', query: 'x', results: [{ title: 't', url: 'https://a.example.org/', snippet: 's' }] }]).includes('search-card')
      };
    });
    console.log('   0.4.9 keresőkártya:', JSON.stringify({ rows: card.rows.length, meta: card.meta, note: card.note.slice(0, 60), render: card.render }));
    if (!card.has) throw new Error('Nem készült keresőtalálat kártya.');
    if (card.rows.length !== 3) throw new Error('A kártyán nem 3 találat látszik: ' + card.rows.length);
    if (!card.rows.every((r) => r.fav && r.snippet && r.title && r.host && r.target === '_blank' && /^https:\/\//.test(r.href))) throw new Error('A találat sor nem teljes (cím, URL, kivonat, favicon): ' + JSON.stringify(card.rows[0]));
    if (!/3 találat/.test(card.meta)) throw new Error('A találatok száma nem jelenik meg: ' + card.meta);
    if (!card.note) throw new Error('A kártya megjegyzése hiányzik.');
    if (!card.render) throw new Error('A TreeCards.render nem ad vissza keresőkártyát.');
    await shot('195-search-card');
    await win.evaluate(() => { const b = document.getElementById('uitestSearchCard'); if (b) b.remove(); });

    // Link-választó: a chatben (és bárhol az appban) egy linkre kattintva megkérdezi, hol nyíljon meg.
    const probeUrl = shopUrlA + '/';
    await win.evaluate((u) => {
      const old = document.getElementById('uitestLinkProbe'); if (old) old.remove();
      const a = document.createElement('a');
      a.id = 'uitestLinkProbe'; a.href = u; a.textContent = 'link';
      a.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:9998';
      document.body.appendChild(a);
      a.click();
    }, probeUrl);
    await win.waitForFunction(() => !!document.querySelector('#modalRoot .link-choice[data-link-choice="internal"]'), null, { timeout: 10000 });
    const chooser = await win.evaluate(() => {
      const root = document.querySelector('#modalRoot');
      return {
        choices: [...root.querySelectorAll('.link-choice')].map((b) => b.dataset.linkChoice),
        url: ((root.querySelector('.link-chooser-url') || {}).textContent || '').trim(),
        remember: !!root.querySelector('#linkRemember'),
        head: ((root.querySelector('.modal-head, .modal-title, .modal-header') || {}).textContent || '').trim()
      };
    });
    console.log('   0.4.9 link-választó:', JSON.stringify(chooser).slice(0, 300));
    if (chooser.choices.join(',') !== 'internal,external') throw new Error('A link-választó nem a két lehetőséget mutatja: ' + chooser.choices.join(','));
    if (chooser.url !== probeUrl) throw new Error('A link-választó nem a kattintott címet mutatja: ' + chooser.url);
    if (!chooser.remember) throw new Error('Hiányzik a „Ne kérdezze többet” kapcsoló.');
    await shot('196-link-chooser');
    await win.locator('#modalRoot #linkRemember').check();
    await win.locator('#modalRoot .link-choice[data-link-choice="internal"]').click();
    await win.waitForFunction(() => !document.querySelector('#modalRoot .link-choice'), null, { timeout: 8000 });
    await win.waitForFunction((u) => !!(state.panel && state.panel.open && state.panel.tab === 'browser' && (document.querySelector('#browserAddress') || {}).value === u), probeUrl, { timeout: 15000 });
    const linkPref = await win.evaluate(() => ({ st: (state.bdata && state.bdata.settings || {}).linkOpen, sum: null }));
    if (linkPref.st !== 'internal') throw new Error('A link-választó emlékezete nem mentődött: ' + linkPref.st);
    const sumPref = await win.evaluate(() => window.treeai.invoke('bdata:summary'));
    if (!(sumPref && sumPref.ok && sumPref.settings && sumPref.settings.linkOpen === 'internal')) throw new Error('A link-megnyitási beállítás nem mentődött a főfolyamatban.');
    // Visszaállítás alapértékre, és a próba-link eltakarítása.
    await win.evaluate(async () => {
      await window.treeai.invoke('bdata:settings:set', { linkOpen: 'ask' });
      if (typeof biLoadSummary === 'function') await biLoadSummary();
      const a = document.getElementById('uitestLinkProbe'); if (a) a.remove();
    });
    await win.waitForFunction(() => !!(state.bdata && state.bdata.settings && state.bdata.settings.linkOpen === 'ask'), null, { timeout: 8000 });
  });
  await step('0.4.9 Quick Chat összecsukása lebegő körre és a kör beállításai', async () => {
    await dismissModals();
    await win.evaluate(() => window.treeai.invoke('quick:show'));
    await win.waitForTimeout(800);
    const petw = app.windows().find((w) => !w.isClosed() && w.url().includes('petchat'));
    if (!petw) throw new Error('A Quick Chat ablaka nincs nyitva.');
    await petw.waitForFunction(() => !document.querySelector('#qcSend.stop') && !document.querySelector('#qcMsgs .qc-stream') && !document.querySelector('#qcMsgs .qc-thinking'), null, { timeout: 20000, polling: 200 });
    const qst0 = await win.evaluate(() => window.treeai.invoke('quick:status'));
    if (!qst0 || !qst0.visible) throw new Error('A Quick Chat nem látszik megjelenítés után.');

    // „–” → a Quick Chat elrejtőzik, és egy kis kör alakú AI logó marad a képernyőn.
    await petw.locator('#qcCollapse').click();
    let hiddenOk = false;
    for (let i = 0; i < 40 && !hiddenOk; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('quick:status'));
      hiddenOk = !!(s && s.ok && s.visible === false);
      if (!hiddenOk) await win.waitForTimeout(200);
    }
    if (!hiddenOk) throw new Error('A „–” gomb után a Quick Chat nem csukódott össze.');
    let bubble = null;
    for (let i = 0; i < 40 && !bubble; i++) {
      bubble = app.windows().find((w) => !w.isClosed() && w.url().includes('quickbubble'));
      if (!bubble) await win.waitForTimeout(200);
    }
    if (!bubble) throw new Error('A lebegő kör ablaka nem jelent meg összecsukás után.');
    await bubble.waitForSelector('#bubble', { timeout: 8000 });
    await win.waitForTimeout(600);
    const bub0 = await bubble.evaluate(() => {
      const b = document.querySelector('#bubble');
      return { w: window.innerWidth, h: window.innerHeight, opacity: b ? getComputedStyle(b).opacity : '', title: b ? (b.getAttribute('title') || '') : '' };
    });
    console.log('   0.4.9 lebegő kör:', JSON.stringify(bub0).slice(0, 220));
    if (bub0.w !== 56 || bub0.h !== 56) throw new Error('A lebegő kör mérete nem 56×56: ' + bub0.w + '×' + bub0.h);
    if (Number(bub0.opacity) < 0.85 || Number(bub0.opacity) > 0.99) throw new Error('A lebegő kör átlátszósága nem a beállított: ' + bub0.opacity);
    if (!/Quick Chat/.test(bub0.title)) throw new Error('A kör súgószövege nem a Quick Chatre utal: ' + bub0.title);
    await bubble.screenshot({ path: 'artifacts/197-quick-bubble.png' });

    // A körre kattintva újra megnyílik a Quick Chat.
    await bubble.locator('#bubble').click();
    let visOk = false;
    for (let i = 0; i < 40 && !visOk; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('quick:status'));
      visOk = !!(s && s.ok && s.visible === true);
      if (!visOk) await win.waitForTimeout(200);
    }
    if (!visOk) throw new Error('A lebegő körre kattintva nem nyílt meg újra a Quick Chat.');
    await petw.waitForSelector('#qcInput', { timeout: 8000 });
    const bubHidden = await win.evaluate(() => window.treeai.invoke('quickbubble:status'));
    if (!bubHidden || bubHidden.visible !== false) throw new Error('A lebegő kör a megnyitás után is látszik.');

    // Beállítások → TreeAI Bot fül: a lebegő kör beállításai.
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel', { timeout: 10000 });
    await win.locator('[data-settings-tab="bot"]').click();
    await win.waitForSelector('#qbEnabled', { timeout: 10000 });
    const qbUi = await win.evaluate(() => ({
      ids: ['qbEnabled', 'qbTop', 'qbOpacity', 'qbOpacityVal', 'qbSize', 'qbSizeVal', 'qbResetPos'].map((id) => !!document.getElementById(id)),
      opacityVal: ((document.getElementById('qbOpacityVal') || {}).textContent || '').trim(),
      sizeVal: ((document.getElementById('qbSizeVal') || {}).textContent || '').trim(),
      enabled: !!(document.getElementById('qbEnabled') || {}).checked
    }));
    console.log('   0.4.9 Quick Chat kör beállítások:', JSON.stringify(qbUi));
    if (qbUi.ids.some((x) => !x)) throw new Error('Hiányzó lebegő kör beállítás a TreeAI Bot fülön: ' + JSON.stringify(qbUi.ids));
    if (!qbUi.enabled) throw new Error('A lebegő kör beállítás alapból ki van kapcsolva.');
    if (qbUi.sizeVal !== '56 px') throw new Error('A kör mérete nem 56 px alapból: ' + qbUi.sizeVal);

    const setRange = async (id, val) => win.locator('#' + id).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, String(val));
    await setRange('qbSize', 72);
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && state.settings.quickBubble.size === 72), null, { timeout: 10000 });
    await setRange('qbOpacity', 0.5);
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && Math.abs(Number(state.settings.quickBubble.opacity) - 0.5) < 0.001), null, { timeout: 10000 });
    const qbVals = await win.evaluate(() => ({ sizeVal: ((document.getElementById('qbSizeVal') || {}).textContent || '').trim(), opacityVal: ((document.getElementById('qbOpacityVal') || {}).textContent || '').trim() }));
    if (qbVals.sizeVal !== '72 px' || qbVals.opacityVal !== '50%') throw new Error('A beállítás felirata nem követi a csúszkát: ' + JSON.stringify(qbVals));
    await shot('198-quickbubble-settings');

    // A kör mérete és átlátszósága tényleg az új értéket kapja.
    await petw.locator('#qcCollapse').click();
    await win.waitForTimeout(1200);
    await bubble.waitForFunction(() => window.innerWidth === 72 && window.innerHeight === 72, null, { timeout: 8000 });
    const bub1 = await bubble.evaluate(() => { const b = document.querySelector('#bubble'); return { w: window.innerWidth, opacity: b ? getComputedStyle(b).opacity : '' }; });
    console.log('   0.4.9 lebegő kör beállítás után:', JSON.stringify(bub1));
    if (Math.abs(Number(bub1.opacity) - 0.5) > 0.03) throw new Error('A lebegő kör átlátszósága nem 50%: ' + bub1.opacity);
    // Vissza a Quick Chatre, majd az alapértékek visszaállítása.
    await bubble.locator('#bubble').click();
    let visOk2 = false;
    for (let i = 0; i < 40 && !visOk2; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('quick:status'));
      visOk2 = !!(s && s.ok && s.visible === true);
      if (!visOk2) await win.waitForTimeout(200);
    }
    if (!visOk2) throw new Error('A körre kattintva (72 px) nem nyílt meg újra a Quick Chat.');
    await setRange('qbSize', 56);
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && state.settings.quickBubble.size === 56), null, { timeout: 10000 });
    await setRange('qbOpacity', 0.92);
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && Math.abs(Number(state.settings.quickBubble.opacity) - 0.92) < 0.001), null, { timeout: 10000 });
    await win.locator('#qbResetPos').click();
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && state.settings.quickBubble.x === null && state.settings.quickBubble.y === null), null, { timeout: 10000 });
    // Ki/be kapcsolás: kikapcsolva nem jelenik meg a kör, visszakapcsolva igen.
    await win.locator('#qbEnabled').evaluate((el) => el.click());
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && state.settings.quickBubble.enabled === false), null, { timeout: 10000 });
    await win.locator('#qbEnabled').evaluate((el) => el.click());
    await win.waitForFunction(() => !!(state.settings && state.settings.quickBubble && state.settings.quickBubble.enabled === true), null, { timeout: 10000 });

    // Adatok fül: a böngészőadatok szinkronja a chat- és beállítás-szinkron mellett.
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#cloudSyncSection', { timeout: 10000 });
    const syncUi = await win.evaluate(() => ({
      has: ['csChats', 'csSettings', 'csMemory', 'csBrowser', 'csSave', 'csNow'].map((id) => !!document.getElementById(id)),
      browser: !!(document.getElementById('csBrowser') || {}).checked
    }));
    console.log('   0.4.9 adatok fül:', JSON.stringify(syncUi));
    if (syncUi.has.some((x) => !x)) throw new Error('Hiányzó szinkron-vezérlő az Adatok fülön: ' + JSON.stringify(syncUi.has));
    const brBefore = syncUi.browser;
    if (!brBefore) await win.locator('#csBrowser').evaluate((el) => el.click());
    await win.locator('#csSave').click();
    let brOn = false;
    for (let i = 0; i < 40 && !brOn; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('browsersync:status'));
      brOn = !!(s && s.ok && s.status && s.status.enabled === true);
      if (!brOn) await win.waitForTimeout(250);
    }
    if (!brOn) throw new Error('A böngésző-szinkron bekapcsolása nem mentődött a Beállítások Adatok füléről.');
    await win.waitForSelector('#csBrowser', { timeout: 8000 });
    if (!brBefore) {
      const nowChecked = await win.locator('#csBrowser').evaluate((el) => el.checked);
      if (!nowChecked) throw new Error('Az Adatok fülön a böngésző-szinkron jelölőnégyzete nem mutatja a bekapcsolt állapotot.');
      await win.locator('#csBrowser').evaluate((el) => el.click());
      await win.locator('#csSave').click();
      let brOff = false;
      for (let i = 0; i < 40 && !brOff; i++) {
        const s = await win.evaluate(() => window.treeai.invoke('browsersync:status'));
        brOff = !!(s && s.ok && s.status && s.status.enabled === false);
        if (!brOff) await win.waitForTimeout(250);
      }
      if (!brOff) throw new Error('A böngésző-szinkron kikapcsolása nem mentődött.');
    }
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForFunction(() => !document.querySelector('#settingsPanel'), null, { timeout: 8000 });
  });
  /* ===================== 0.5.0 – Több adat szinkronja (laptop + telefon) ===================== */
  await step('0.5.0 több adat szinkron: Adatok fül kapcsolók, Mindent szinkronizál, Szinkron most, felhő-oda-vissza a Firestore-utánzattal', async () => {
    if (!(await win.locator('#settingsPanel').count())) { await win.locator('#settingsBtn').click(); await win.waitForSelector('#settingsPanel'); }
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#cloudSyncSection');
    const nsSt = await win.evaluate(() => window.treeai.invoke('notesSync:status'));
    if (!(nsSt && nsSt.hasCode)) {
      await win.locator('#nsCode').fill(nsCode);
      await win.locator('#nsSave').click();
      await win.waitForTimeout(800);
      if (!(await win.locator('#cloudSyncSection').count())) { await win.locator('[data-settings-tab="data"]').click(); }
      await win.waitForSelector('#cloudSyncSection');
    }
    await win.waitForSelector('#csMoreItems [data-more-item]', { timeout: 8000 });
    const moreUi = await win.evaluate(() => ({
      hasMore: !!document.getElementById('csMore'), hasAll: !!document.getElementById('csMoreAll'), status: !!document.getElementById('csMoreStatus'),
      items: [...document.querySelectorAll('#csMoreItems [data-more-item]')].map((el) => ({ id: el.dataset.moreItem, checked: el.checked }))
    }));
    console.log('   0.5.0 több adat típusok:', moreUi.items.map((i) => i.id).join(', '));
    if (!moreUi.hasMore || !moreUi.hasAll || !moreUi.status) throw new Error('Hiányzó több-adat szinkron vezérlő az Adatok fülön.');
    for (const need of ['agents', 'team', 'schedules', 'watchers', 'macros', 'knowledge', 'tasks', 'prompts', 'channels', 'prefs']) {
      if (!moreUi.items.some((i) => i.id === need)) throw new Error('Hiányzó adattípus-kapcsoló: ' + need);
    }
    // Egy típus kikapcsolása, majd a „Mindent szinkronizál” gyorsgomb visszakapcsol mindent.
    const firstId = moreUi.items[0].id;
    await win.locator(`#csMoreItems [data-more-item="${firstId}"]`).evaluate((el) => el.click());
    await win.waitForFunction((id) => { const el = document.querySelector(`#csMoreItems [data-more-item="${id}"]`); return !!(el && el.checked === false); }, firstId, { timeout: 8000 });
    await win.locator('#csMoreAll').click();
    await win.waitForFunction((id) => { const el = document.querySelector(`#csMoreItems [data-more-item="${id}"]`); return !!(el && el.checked) && !!(document.getElementById('csMore') || {}).checked; }, firstId, { timeout: 8000 });
    let allOn = false;
    for (let i = 0; i < 40 && !allOn; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('moredatasync:status'));
      allOn = !!(s && s.ok && s.status && s.status.enabled === true && s.status.items.every((it) => it.enabled !== false));
      if (!allOn) await win.waitForTimeout(250);
    }
    if (!allOn) throw new Error('A „Mindent szinkronizál” után nem lett minden adattípus bekapcsolva.');
    await shot('199-more-data-settings');
    // Szinkron most: felmegy a felhőbe (titkosítva), és a státuszsor frissül.
    // A gomb a felületen maga is indít egy szinkront, ezért azt várjuk meg, hogy egy ÚJ szinkron lefusson
    // (különben a teszt saját „now” hívása versenyezne a felületével, és 0-t látna).
    const prevSyncAt = await win.evaluate(async () => { const s = await window.treeai.invoke('moredatasync:status'); return (s && s.status && s.status.lastSyncAt) || 0; });
    await win.locator('#csNow').click();
    let synced = null;
    for (let i = 0; i < 120 && !synced; i++) {
      const s = await win.evaluate(() => window.treeai.invoke('moredatasync:status'));
      if (s && s.ok && s.status && s.status.lastSyncAt > prevSyncAt && !s.status.syncing) synced = s.status;
      else await win.waitForTimeout(500);
    }
    if (synced) { await win.waitForTimeout(700); for (let i = 0; i < 20; i++) { const s = await win.evaluate(() => window.treeai.invoke('moredatasync:status')); if (!(s && s.status && s.status.syncing)) break; await win.waitForTimeout(300); } }
    if (!synced) throw new Error('A „Szinkron most” után nincs több-adat szinkron időpont.');
    if (synced.lastError) throw new Error('A több adat szinkron hibát írt: ' + synced.lastError);
    if (synced.lastPushed < 1) throw new Error('A több adat szinkron nem küldött fel semmit (pushed=' + synced.lastPushed + ').');
    const moreDocs = firestoreMock.docs().filter((d) => d.key.startsWith(`treeaiNotes/${nsRoom}/more/`));
    console.log('   0.5.0 felhőbe került több-adat dokumentumok:', moreDocs.length, '· felküldve', synced.lastPushed);
    if (!moreDocs.length) throw new Error('A több adat szinkron nem írt a felhőbe (treeaiNotes/<room>/more).');
    const prefsDoc = moreDocs.find((d) => d.key === `treeaiNotes/${nsRoom}/more/prefs`);
    if (!prefsDoc) throw new Error('A megjelenés (prefs) egyedi dokumentum nem került fel a felhőbe.');
    const agDoc = moreDocs.find((d) => /\/more\/agents__/.test(d.key));
    if (!agDoc) throw new Error('Egyetlen ügynök sem került fel a felhőbe.');
    if (String(agDoc.fields.encVersion.integerValue) !== '2' || !agDoc.fields.ct.stringValue) throw new Error('Az ügynök dokumentuma nem titkosított boríték (encVersion 2 + ct).');
    const agPayload = nsDecode(agDoc.fields.ct.stringValue);
    if (agPayload.v !== 2 || agPayload.item !== 'agents' || !agPayload.data || !agPayload.id) throw new Error('Az ügynök titkosított tartalma nem a közös payload formátumú: ' + JSON.stringify(agPayload).slice(0, 200));
    if (/TreeBit|TreeByte/.test(JSON.stringify(agDoc.fields))) throw new Error('Az ügynök neve nyílt szövegként látszik a felhőben.');
    // A másik eszköz (telefon) felküld egy promptot: a laptopnak le kell töltenie és meg kell jelennie a prompt-könyvtárban.
    const snipId = 'snip_test_050';
    const snipAt = Date.now();
    firestoreMock.state.docs.set(`treeaiNotes/${nsRoom}/more/prompts__${snipId}`, { fields: {
      id: { stringValue: `prompts__${snipId}` }, updatedAt: { integerValue: String(snipAt) }, rev: { integerValue: '1' }, deleted: { booleanValue: false }, device: { stringValue: 'android' }, encVersion: { integerValue: '2' },
      ct: { stringValue: nsEncode({ v: 2, item: 'prompts', id: snipId, updatedAt: snipAt, data: { id: snipId, title: 'Telefonos prompt', text: 'Helló a telefonról!', category: 'Teszt', favorite: false, createdAt: new Date(snipAt).toISOString(), updatedAt: new Date(snipAt).toISOString() } }) }
    } });
    let pullRes = null; let snips = null; let got = null;
    for (let i = 0; i < 5 && !got; i++) {
      pullRes = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
      if (!pullRes || !pullRes.ok) throw new Error('A lefelé szinkron nem sikerült: ' + JSON.stringify(pullRes && pullRes.error));
      snips = await win.evaluate(() => window.treeai.invoke('snippet:list'));
      got = (snips.snippets || []).find((x) => x.id === snipId);
      if (!got) await win.waitForTimeout(500);
    }
    if (!got) throw new Error('A telefonról felküldött prompt nem töltődött le (pulled=' + (pullRes && pullRes.pulled) + ').');
    if (!got || got.title !== 'Telefonos prompt' || got.text !== 'Helló a telefonról!') throw new Error('A telefonos prompt nem jelent meg a laptop prompt-könyvtárában.');
    // Törlés a laptopon → törlés-jelölő megy fel a felhőbe.
    await win.evaluate((id) => window.treeai.invoke('snippet:delete', id), snipId);
    const delRes = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
    if (!delRes || !delRes.ok) throw new Error('A törlés utáni szinkron nem sikerült.');
    const tomb = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/more/prompts__${snipId}`);
    if (!tomb || tomb.fields.deleted.booleanValue !== true) throw new Error('A törölt prompt helyén nem maradt törlés-jelölő a felhőben.');
    const tombPayload = nsDecode(tomb.fields.ct.stringValue);
    if (tombPayload.deleted !== true || tombPayload.data) throw new Error('A törlés-jelölő tartalma nem megfelelő.');
    await win.waitForFunction(() => /utolsó szinkron/.test((document.getElementById('csMoreStatus') || {}).innerText || ''), null, { timeout: 10000 });
    const stText = await win.evaluate(() => (document.getElementById('csMoreStatus') || {}).innerText || '');
    console.log('   0.5.0 státuszsor:', stText.replace(/\s+/g, ' ').slice(0, 140));
    await shot('200-more-data-synced');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForFunction(() => !document.querySelector('#settingsPanel'), null, { timeout: 8000 });
  });
  /* ===================== 0.5.1 – A szinkronkör maradéka + „Más eszközről” ===================== */
  await step('0.5.1 több adat szinkron: a 11 új típus (projektek, WebPages, Játékok, TreeD, TreeApps, MCP OAuth, megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló, statisztika, bevásárlási profil), titkosított felhő, telefonos projekt és statisztika a „Más eszközről” blokkban', async () => {
    if (!(await win.locator('#settingsPanel').count())) { await win.locator('#settingsBtn').click(); await win.waitForSelector('#settingsPanel'); }
    await win.locator('[data-settings-tab="data"]').click();
    await win.waitForSelector('#csMoreItems [data-more-item]', { timeout: 8000 });
    const items051 = await win.evaluate(() => [...document.querySelectorAll('#csMoreItems [data-more-item]')].map((el) => ({ id: el.dataset.moreItem, checked: el.checked })));
    console.log('   0.5.1 adattípusok (' + items051.length + '):', items051.map((i) => i.id).join(', '));
    if (items051.length !== 23) throw new Error('Nem 23 adattípus-kapcsoló van az Adatok fülön: ' + items051.length);
    const newTypes = ['mcpauth', 'projects', 'pages', 'games', 'treed', 'apps', 'editordocs', 'openfiles', 'undolog', 'stats', 'shop'];
    for (const need of newTypes) {
      const it = items051.find((i) => i.id === need);
      if (!it) throw new Error('Hiányzó új adattípus-kapcsoló: ' + need);
      if (!it.checked) throw new Error('Az új adattípus nincs bekapcsolva: ' + need);
    }
    if (!(await win.locator('#csForeign').count())) throw new Error('Hiányzik a „Más eszközről” blokk (#csForeign) az Adatok fülön.');
    // Szinkron most: a felhőbe felkerülnek az új típusok is, titkosított borítékkal.
    await syncIdle();
    const s1 = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
    if (!s1 || !s1.ok) throw new Error('A több adat szinkron nem sikerült: ' + JSON.stringify(s1 && s1.error));
    const docs051 = firestoreMock.docs().filter((d) => d.key.startsWith(`treeaiNotes/${nsRoom}/more/`));
    const byType = {};
    for (const d of docs051) { const t = d.key.slice(`treeaiNotes/${nsRoom}/more/`.length).split('__')[0]; byType[t] = (byType[t] || 0) + 1; }
    console.log('   0.5.1 felhő típusonként:', JSON.stringify(byType), '· felküldve', s1.pushed, '· letöltve', s1.pulled);
    const statsDoc = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/more/stats__desktop`);
    if (!statsDoc) throw new Error('A laptop statisztikája (stats__desktop) nem került fel a felhőbe.');
    if (String(statsDoc.fields.encVersion.integerValue) !== '2' || !statsDoc.fields.ct.stringValue) throw new Error('A statisztika dokumentuma nem titkosított boríték (encVersion 2 + ct).');
    const statsPayload = nsDecode(statsDoc.fields.ct.stringValue);
    if (statsPayload.v !== 2 || statsPayload.item !== 'stats' || !statsPayload.data || statsPayload.data.device !== 'desktop') throw new Error('A statisztika titkosított tartalma nem a közös payload formátumú: ' + JSON.stringify(statsPayload).slice(0, 200));
    const projDoc = docs051.find((d) => /\/more\/projects__/.test(d.key));
    if (!projDoc) throw new Error('Egyetlen projekt sem került fel a felhőbe (projects__).');
    if (/UI teszt projekt/.test(JSON.stringify(projDoc.fields))) throw new Error('A projekt neve nyílt szövegként látszik a felhőben.');
    if (!docs051.some((d) => /\/more\/pages__/.test(d.key))) throw new Error('Egyetlen WebPages oldal sem került fel a felhőbe (pages__).');
    for (const need of ['games', 'treed', 'apps']) {
      if (!byType[need]) console.log('   (figyelem: ebből a típusból nem volt helyi rekord: ' + need + ')');
    }
    // A telefon (másik eszköz) felküld egy projektet, a saját statisztikáját és egy megnyitott fájlt.
    const phoneAt = Date.now();
    const putPhone = (item, id, data) => {
      firestoreMock.state.docs.set(`treeaiNotes/${nsRoom}/more/${item}__${id}`, { fields: {
        id: { stringValue: `${item}__${id}` }, updatedAt: { integerValue: String(phoneAt) }, rev: { integerValue: '1' }, deleted: { booleanValue: false }, device: { stringValue: 'android' }, encVersion: { integerValue: '2' },
        ct: { stringValue: nsEncode({ v: 2, item, id, updatedAt: phoneAt, data }) }
      } });
    };
    putPhone('projects', 'phone_proj_051', { name: 'Telefonos projekt', path: '/storage/emulated/0/TreeAI/proj', addedAt: new Date(phoneAt).toISOString(), device: 'android', active: true });
    putPhone('stats', 'android', { device: 'android', agents: { total: 2, bit: 1, byte: 1 }, conversations: 3, messages: { total: 12, user: 7, assistant: 5, tool: 0 }, toolCalls: 2, tokens: { prompt: 200, completion: 100, total: 300 }, daily: [], cost: { month: '2027-01', spentUsd: 0.02, byMonth: [] }, at: new Date(phoneAt).toISOString() });
    putPhone('openfiles', 'phone_f1', { device: 'android', name: 'telefonos_kep.png', ext: '.png', kind: 'image', size: 2048 });
    await syncIdle();
    let s2 = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
    if (!s2 || !s2.ok) throw new Error('A lefelé szinkron nem sikerült: ' + JSON.stringify(s2 && s2.error));
    console.log('   0.5.1 telefon adatai letöltve: pulled', s2.pulled, '· changed', JSON.stringify(s2.changedItems || []));
    if (!s2.pulled || s2.pulled < 1) {
      // Előfordulhat, hogy egy közbeeső (felületi) szinkron már letöltötte – ilyenkor a helyi állapot számít.
      await syncIdle();
      const f0 = await win.evaluate(() => window.treeai.invoke('moredata:foreign'));
      const okPhone = !!((f0 && f0.items && (f0.items.projects || []).some((x) => x.id === 'phone_proj_051')));
      console.log('   0.5.1 telefon adatai közbeeső szinkronból:', okPhone);
      if (!okPhone) throw new Error('A telefonról felküldött adatok nem töltődtek le (pulled=' + s2.pulled + ').');
      s2 = { ...s2, pulled: Math.max(1, s2.pulled || 0) };
    }
    // A telefon projektje nem lesz helyi projekt, hanem a „más eszközről” tárolóba kerül.
    const projState = await win.evaluate(() => window.treeai.invoke('projects:list'));
    if (!projState || !projState.ok) throw new Error('A projects:list nem válaszolt rendesen.');
    if ((projState.projects || []).some((p) => p.name === 'Telefonos projekt')) throw new Error('A telefon projektje helyi projektként jelent meg a laptopon.');
    const foreign = await win.evaluate(() => window.treeai.invoke('moredata:foreign'));
    if (!foreign || !foreign.ok || foreign.device !== 'desktop') throw new Error('A moredata:foreign nem válaszolt rendesen: ' + JSON.stringify(foreign && foreign.error));
    const fItems = foreign.items || {};
    const fProj = (fItems.projects || []).find((x) => x.id === 'phone_proj_051');
    if (!fProj || (fProj.data || {}).name !== 'Telefonos projekt') throw new Error('A telefon projektje nem került a „más eszközről” tárolóba: ' + JSON.stringify(fItems.projects || []).slice(0, 200));
    if (!(fItems.stats || []).some((x) => x.id === 'android' && ((x.data || {}).messages || {}).total === 12)) throw new Error('A telefon statisztikája nem került a „más eszközről” tárolóba.');
    if (!(fItems.openfiles || []).some((x) => x.id === 'phone_f1' && (x.data || {}).name === 'telefonos_kep.png')) throw new Error('A telefon megnyitott fájlja nem került a „más eszközről” tárolóba.');
    // A statisztika lekérdezés a másik eszköz statisztikáját külön adja vissza (nem összeadva).
    const st051 = await win.evaluate(() => window.treeai.invoke('stats:get'));
    if (!st051 || !st051.ok) throw new Error('A stats:get nem válaszolt rendesen.');
    if (!Array.isArray(st051.others) || !st051.others.some((o) => o.device === 'android' && ((o.messages || {}).total === 12))) throw new Error('A stats:get nem adja vissza külön a telefon statisztikáját: ' + JSON.stringify(st051.others || []).slice(0, 200));
    if ((st051.stats.messages || {}).total === 12) throw new Error('A telefon statisztikája összeadódott a laptopéval.');
    // A felület „Más eszközről” blokkja megmutatja a telefon adatait.
    await win.evaluate(() => { if (window.__cloudSyncRefresh) window.__cloudSyncRefresh(); });
    await win.waitForFunction(() => /Telefonos projekt/.test((document.getElementById('csForeign') || {}).innerText || ''), null, { timeout: 8000 }).catch(() => { });
    const fText = await win.evaluate(() => (document.getElementById('csForeign') || {}).innerText || '');
    console.log('   0.5.1 „Más eszközről”:', fText.replace(/\s+/g, ' ').slice(0, 220));
    if (!/Telefonos projekt/.test(fText)) throw new Error('A „Más eszközről” blokk nem mutatja a telefon projektjét: ' + fText.slice(0, 200));
    if (!/Android telefon/.test(fText)) throw new Error('A „Más eszközről” blokk nem jelzi, hogy a projekt a telefonról jött.');
    if (!/Statisztika a másik eszközről/.test(fText)) throw new Error('A „Más eszközről” blokk nem mutatja a telefon statisztikáját.');
    if (!/telefonos_kep\.png/.test(fText)) throw new Error('A „Más eszközről” blokk nem mutatja a telefon megnyitott fájlját.');
    await shot('201-more-data-foreign');
    // Újabb szinkron: a telefon rekordjai nem mennek vissza feleslegesen (nincs ping-pong).
    const ctBefore = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/more/projects__phone_proj_051`).fields.ct.stringValue;
    await syncIdle();
    let s3 = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
    if (!s3 || !s3.ok) throw new Error('A harmadik szinkron nem sikerült: ' + JSON.stringify(s3 && s3.error));
    console.log('   0.5.1 ismételt szinkron: felküldve', s3.pushed, '· letöltve', s3.pulled, '· törölve', s3.removed, '· changed', JSON.stringify(s3.changedItems || []));
    if (s3.pushed !== 0 || s3.pulled !== 0) {
      // Egy közbeeső (felületi, késleltetett) szinkron még átvihetett egy változást; ha a következő, nyugalmi
      // szinkron már nem mozgat semmit, nincs ping-pong.
      await syncIdle();
      const s3b = await win.evaluate(() => window.treeai.invoke('moredatasync:now'));
      console.log('   0.5.1 ismételt szinkron (nyugalmi): felküldve', s3b.pushed, '· letöltve', s3b.pulled, '· törölve', s3b.removed, '· changed', JSON.stringify(s3b.changedItems || []));
      if (!s3b || !s3b.ok || s3b.pushed !== 0 || s3b.pulled !== 0) throw new Error('A változatlan adatok feleslegesen mozogtak a szinkronban (felküldve ' + s3.pushed + ', letöltve ' + s3.pulled + ').');
    }
    const ctAfter = firestoreMock.state.docs.get(`treeaiNotes/${nsRoom}/more/projects__phone_proj_051`).fields.ct.stringValue;
    if (ctAfter !== ctBefore) throw new Error('A telefon projektjének dokumentuma átíródott a laptop szinkronjában (ping-pong).');
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForFunction(() => !document.querySelector('#settingsPanel'), null, { timeout: 8000 });
  });
  await step('0.6.0 PDF Szerkesztő: panel, megnyitás, oldalbélyegképek, szöveg ráírása, keresés, űrlap, visszavonás, mentés, átalakítás', async () => {
    const { PDFDocument, StandardFonts } = require('pdf-lib');
    const pdfDir = '/tmp/treeai-uitest-pdf';
    fs.rmSync(pdfDir, { recursive: true, force: true }); fs.mkdirSync(pdfDir, { recursive: true });
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 3; i++) { const p = doc.addPage([595, 842]); p.drawText(`Teszt oldal ${i}`, { x: 60, y: 760, size: 22, font }); }
    const form = doc.getForm();
    const tf = form.createTextField('nev');
    tf.addToPage(doc.getPage(0), { x: 60, y: 600, width: 220, height: 24 });
    const pdfPath = path.join(pdfDir, 'teszt.pdf');
    fs.writeFileSync(pdfPath, await doc.save());
    await backToChat();
    await ensurePanel('pdf');
    const shell = await win.evaluate(() => {
      const sh = document.querySelector('[data-panel-view="pdf"] .pds-shell');
      return sh ? { tools: sh.querySelectorAll('.pds-tool').length, tabs: sh.querySelectorAll('.pds-tab').length, has: sh.dataset.has, editTool: !!sh.querySelector('.pds-tool[data-pds-tool="edittext"]'), shareTab: !!sh.querySelector('.pds-tab[data-tab="share"]'), title: document.querySelector('#panelHeader .panel-title span').textContent } : null;
    });
    console.log('   0.6.0 PDF panel:', JSON.stringify(shell));
    if (!shell) throw new Error('A PDF Szerkesztő panel nem jelent meg.');
    if (shell.tools !== 13) throw new Error('Nem 13 eszköz van a PDF sávban: ' + shell.tools);
    if (shell.tabs !== 9) throw new Error('Nem 9 alsó fül van: ' + shell.tabs);
    if (!shell.editTool) throw new Error('Hiányzik a „Szöveg átírása” eszköz a PDF sávból.');
    if (!shell.shareTab) throw new Error('Hiányzik a „Megosztás” fül a PDF Szerkesztőből.');
    if (!/PDF Szerkesztő/.test(shell.title)) throw new Error('A panel címe nem „PDF Szerkesztő”: ' + shell.title);
    await win.evaluate((p) => window.__pdfOpen(p), pdfPath);
    await win.waitForFunction(() => typeof PDS !== 'undefined' && !!PDS.sid && PDS.count === 3 && /^data:image\/png/.test((document.querySelector('#pdsImg') || {}).src || ''), null, { timeout: 30000 });
    await win.waitForFunction(() => document.querySelectorAll('.pds-thumb .pds-thumb-img img').length >= 3, null, { timeout: 30000 });
    const opened = await win.evaluate(() => ({ name: document.querySelector('#pdsName').textContent, count: document.querySelector('#pdsPageCount').textContent, thumbs: document.querySelectorAll('.pds-thumb').length, w: document.querySelector('#pdsPage').getBoundingClientRect().width, fields: (PDS.fields || []).length, has: document.querySelector('.pds-shell').dataset.has, imgOk: document.querySelector('#pdsImg').naturalWidth > 100 }));
    console.log('   0.6.0 megnyitva:', JSON.stringify(opened));
    if (opened.name !== 'teszt.pdf') throw new Error('A megnyitott fájl neve nem teszt.pdf: ' + opened.name);
    if (opened.count !== '3' || opened.thumbs !== 3) throw new Error('Nem 3 oldal / 3 bélyegkép: ' + JSON.stringify(opened));
    if (!(opened.w > 120) || !opened.imgOk) throw new Error('Az oldal képe nem jelent meg megfelelő méretben: ' + JSON.stringify(opened));
    if (opened.fields !== 1) throw new Error('A teszt PDF űrlapmezője nem olvasódott be: ' + opened.fields);
    // Szöveg ráírása: eszköz, beírás, kattintás az oldalra
    await win.locator('.pds-tool[data-pds-tool="text"]').click();
    await win.locator('#pdsText').fill('Árvíztűrő tükörfúrógép');
    const pg = await win.locator('#pdsPage').boundingBox();
    await win.mouse.click(pg.x + pg.width * 0.5, pg.y + pg.height * 0.35);
    await win.waitForFunction(() => PDS.ops >= 1 && PDS.canUndo === true, null, { timeout: 30000 });
    const afterText = await win.evaluate(() => ({ ops: PDS.ops, dirty: PDS.dirty, dirtyShown: !document.querySelector('#pdsDirty').hidden, canUndo: PDS.canUndo, opList: PDS.opList.map((o) => o.type) }));
    console.log('   0.6.0 szöveg ráírva:', JSON.stringify(afterText));
    if (!afterText.dirty || !afterText.dirtyShown) throw new Error('A mentetlen jelzés nem látszik a szöveg ráírása után.');
    if (!afterText.opList.includes('text')) throw new Error('Az előzmények között nincs ott a szöveg: ' + JSON.stringify(afterText.opList));
    // Keresés a szövegben
    await win.locator('.pds-tab[data-tab="search"]').click();
    await win.locator('#pdsQ').fill('Teszt');
    await win.locator('[data-pds="search"]').click();
    await win.waitForFunction(() => PDS.search.done && (PDS.search.hits || []).length >= 3, null, { timeout: 30000 });
    const hits = await win.evaluate(() => ({ n: PDS.search.hits.length, shown: document.querySelectorAll('#pdsHits .pds-hit').length, first: PDS.search.hits[0].page }));
    console.log('   0.6.0 keresés:', JSON.stringify(hits));
    if (hits.n < 3 || hits.shown < 3) throw new Error('A keresés nem találta meg mindhárom oldal szövegét: ' + JSON.stringify(hits));
    // Űrlap kitöltése ékezetes értékkel
    await win.locator('.pds-tab[data-tab="form"]').click();
    await win.waitForFunction(() => document.querySelectorAll('.pds-fieldrow').length === 1, null, { timeout: 8000 });
    await win.locator('[data-pds-field="nev"]').fill('Árvíztűrő tükörfúrógép');
    await win.locator('[data-pds="formFill"]').click();
    await win.waitForFunction(() => (PDS.fields[0] || {}).value === 'Árvíztűrő tükörfúrógép', null, { timeout: 30000 });
    console.log('   0.6.0 űrlapmező:', await win.evaluate(() => PDS.fields[0].value));
    // Visszavonás lépésenként, majd újra
    const opsNow = await win.evaluate(() => PDS.ops);
    for (let i = 0; i < opsNow; i++) {
      const before = await win.evaluate(() => PDS.ops);
      await win.locator('#pdsUndoBtn').click();
      await win.waitForFunction((n) => PDS.ops === n - 1, before, { timeout: 30000 });
    }
    const undone = await win.evaluate(() => ({ ops: PDS.ops, canUndo: PDS.canUndo, canRedo: PDS.canRedo, fields: (PDS.fields[0] || {}).value || '' }));
    console.log('   0.6.0 visszavonva:', JSON.stringify(undone));
    if (undone.ops !== 0 || undone.canUndo || !undone.canRedo) throw new Error('A visszavonás nem állította vissza az eredeti állapotot: ' + JSON.stringify(undone));
    if (undone.fields === 'Árvíztűrő tükörfúrógép') throw new Error('A visszavonás után az űrlapmező értéke megmaradt.');
    await win.locator('#pdsRedoBtn').click();
    await win.waitForFunction(() => PDS.ops === 1, null, { timeout: 30000 });
    // Mentés az eredeti fájlba
    const sizeBefore = fs.statSync(pdfPath).size;
    await win.locator('#pdsSaveBtn').click();
    await win.waitForFunction(() => PDS.dirty === false && document.querySelector('#pdsDirty').hidden, null, { timeout: 30000 });
    await win.waitForTimeout(400);
    const sizeAfter = fs.statSync(pdfPath).size;
    if (!(sizeAfter > 0)) throw new Error('A mentett PDF üres.');
    console.log('   0.6.0 mentve:', sizeBefore, '→', sizeAfter, 'B');
    // Átalakítás szöveggé (a jelenlegi, módosított állapotból, új néven, az eredeti megmarad)
    await win.locator('.pds-tab[data-tab="convert"]').click();
    await win.locator('[data-pds="conv"][data-target="txt"]').click();
    const txtPath = path.join(pdfDir, 'teszt.txt');
    for (let i = 0; i < 60 && !fs.existsSync(txtPath); i++) await win.waitForTimeout(500);
    if (!fs.existsSync(txtPath)) throw new Error('A PDF→TXT átalakítás nem készített fájlt.');
    const txt = fs.readFileSync(txtPath, 'utf8');
    if (!/Teszt oldal 1/.test(txt)) throw new Error('A konvertált szöveg nem tartalmazza az első oldal szövegét: ' + txt.slice(0, 120));
    const afterConv = await win.evaluate(() => ({ name: PDS.name, path: PDS.path, ops: PDS.ops }));
    console.log('   0.6.0 átalakítva:', JSON.stringify({ txtChars: txt.length, ...afterConv }));
    if (afterConv.name !== 'teszt.pdf' || afterConv.path !== pdfPath) throw new Error('Az átalakítás után a megnyitott PDF neve/útvonala megváltozott: ' + JSON.stringify(afterConv));
    if (!fs.existsSync(pdfPath)) throw new Error('Az eredeti PDF eltűnt az átalakítás után.');
    await win.evaluate(() => window.__pdfStudio && (PDS.tab = 'pages', pdsRenderPane(), pdsUpdateUi()));
    await win.waitForTimeout(300);
    await shot('202-pdf-studio');
    // Bezárás: a munkamenet bezárása és a panel elhagyása
    await win.evaluate(() => window.treeai.invoke('pdf:close', { id: PDS.sid }));
    await backToChat();
  });

  await step('0.7.0 TreeAI Live: hívásgomb a chat fejlécben, hívás logika, hívás beállításai (Beállítások → Viselkedés)', async () => {
    await dismissModals();
    await backToChat();
    await setKind('byte');
    await win.locator('.agent-item[data-agent-id="byte"]').click();
    await win.waitForTimeout(400);
    await tbClick('#newConvBtn');
    await win.waitForTimeout(700);
    const api = await win.evaluate(() => {
      const btn = document.querySelector('#chatCallBtn');
      const LL = window.TreeLiveLogic;
      return {
        callBtn: !!btn,
        callTitle: (btn && btn.title) || '',
        callPrio: (btn && btn.dataset && btn.dataset.tbPrio) || '',
        live: !!(window.TreeLive && typeof window.TreeLive.start === 'function' && typeof window.TreeLive.hangup === 'function' && typeof window.TreeLive.isOpen === 'function'),
        logic: !!(LL && typeof LL.detectLanguage === 'function' && typeof LL.isFarewell === 'function' && typeof LL.logText === 'function'),
        langHu: LL ? LL.detectLanguage('Szia, hogy vagy ma?') : '',
        langEn: LL ? LL.detectLanguage('Hello, how are you today?') : '',
        langDe: LL ? LL.detectLanguage('Guten Tag, wie geht es Ihnen?') : '',
        farewell: LL ? LL.isFarewell('viszlát') : null,
        farewell2: LL ? LL.isFarewell('köszönöm, ennyi') : null,
        notFarewell: LL ? LL.isFarewell('mesélj még a kertről') : null,
        isOpen: window.TreeLive ? window.TreeLive.isOpen() : null,
        overlayBefore: !!document.querySelector('#liveOverlay'),
        startLog: LL ? LL.logText('start', 0) : '',
        endLog: LL ? LL.logText('end', 75, 'silence') : ''
      };
    });
    console.log('   0.7.0 Live API:', JSON.stringify(api));
    if (!api.callBtn) throw new Error('Nincs hívás gomb (#chatCallBtn) a chat fejlécében.');
    if (!/TreeAI Live/.test(api.callTitle)) throw new Error('A hívás gomb tippje nem a TreeAI Live-ra utal: ' + api.callTitle);
    if (!api.live || !api.logic) throw new Error('A TreeAI Live API vagy a logika nem érhető el a felületről.');
    if (api.langHu !== 'hu-HU' || api.langEn !== 'en-US' || api.langDe !== 'de-DE') throw new Error('A nyelvfelismerés rossz: ' + api.langHu + ' / ' + api.langEn + ' / ' + api.langDe);
    if (api.farewell !== true || api.farewell2 !== true || api.notFarewell !== false) throw new Error('Az elköszönés-felismerés rossz.');
    if (!/TreeAI Live hívás indult/.test(api.startLog) || !/TreeAI Live hívás vége.*\(hosszú csend\)/.test(api.endLog)) throw new Error('A hívás naplószövegei rosszak: ' + api.startLog + ' | ' + api.endLog);
    if (api.isOpen !== false || api.overlayBefore) throw new Error('Hívás nélkül is nyitva a hívásnézet.');
    // Beállítások → Viselkedés → TreeAI Live hívás
    await win.locator('#settingsBtn').click();
    await win.waitForSelector('#settingsPanel');
    await win.locator('[data-settings-tab="behavior"]').click();
    await win.waitForSelector('#liveSection', { timeout: 10000 });
    const sec = await win.evaluate(() => {
      const s = document.querySelector('#liveSection');
      s.scrollIntoView({ block: 'center' });
      const opts = (id) => Array.from(document.querySelectorAll('#' + id + ' option')).map((o) => o.value);
      return {
        title: (s.querySelector('.beh-title') || {}).textContent || '',
        langs: opts('setLiveLang'), hang: opts('setLiveAutoHangup'),
        voice: !!document.querySelector('#setLiveVoice'), cam: !!document.querySelector('#setLiveCam'), speaker: !!document.querySelector('#setLiveSpeaker'),
        speakerOn: !!(document.querySelector('#setLiveSpeaker') || {}).checked, camOn: !!(document.querySelector('#setLiveCam') || {}).checked,
        save: !!document.querySelector('#setLiveSave'), cur: Object.assign({}, state.settings.live || {})
      };
    });
    console.log('   0.7.0 Live beállítások:', JSON.stringify(sec));
    if (!/TreeAI Live/.test(sec.title)) throw new Error('A beállítás szakasz címe nem TreeAI Live: ' + sec.title);
    if (sec.langs.length < 5 || sec.langs.indexOf('auto') < 0) throw new Error('Kevés nyelv a hívás nyelvéhez: ' + sec.langs.length);
    if (sec.hang.join(',') !== '60,75,90,120') throw new Error('A csend utáni lerakás választható értékei rosszak: ' + sec.hang.join(','));
    if (!sec.voice || !sec.cam || !sec.speaker || !sec.save) throw new Error('Hiányzó beállítás-mező a TreeAI Live szakaszban: ' + JSON.stringify(sec));
    if (!sec.speakerOn) throw new Error('A kihangosítás nincs alapból bekapcsolva.');
    if (sec.camOn) throw new Error('A kamera alapból be van kapcsolva, pedig alapértelmezésben ki kell lennie.');
    await win.waitForTimeout(300);
    await shot('203-live-settings');
    await win.locator('#setLiveLang').selectOption('en-US');
    await win.locator('#setLiveAutoHangup').selectOption('90');
    await win.locator('#setLiveSave').click();
    await win.waitForFunction(() => state.settings.live && state.settings.live.lang === 'en-US' && Number(state.settings.live.autoHangupSec) === 90, null, { timeout: 8000 });
    const savedMsg = await win.locator('#liveStatus').innerText();
    console.log('   0.7.0 Live mentve:', savedMsg.replace(/\s+/g, ' ').slice(0, 140));
    if (!/mentve/i.test(savedMsg)) throw new Error('A mentés visszajelzése nem sikerült: ' + savedMsg);
    // vissza az alapértelmezett értékekre
    await win.locator('#setLiveLang').selectOption('auto');
    await win.locator('#setLiveAutoHangup').selectOption('75');
    await win.locator('#setLiveSave').click();
    await win.waitForFunction(() => state.settings.live && state.settings.live.lang === 'auto' && Number(state.settings.live.autoHangupSec) === 75, null, { timeout: 8000 });
    await win.locator('#modalRoot [data-close-modal]').first().click();
    await win.waitForFunction(() => !document.querySelector('#settingsPanel'), null, { timeout: 8000 });
    await win.waitForTimeout(300);
  });
  await step('0.7.0 TreeAI Live hívás: teljes képernyős nézet, szöveges mód, üzenet a hívásból, napló a chatben, lerakás', async () => {
    await dismissModals();
    await backToChat();
    const before = await win.evaluate(() => ({ convId: state.convId, owner: state.selection && state.selection.type, msgs: ((state.conversation && state.conversation.messages) || []).length }));
    console.log('   0.7.0 Live előtte:', JSON.stringify(before));
    if (before.owner !== 'agent') throw new Error('A hívás előtt nincs TreeBit/TreeByte kiválasztva: ' + JSON.stringify(before));
    await tbClick('#chatCallBtn');
    await win.waitForFunction(() => { const ov = document.querySelector('#liveOverlay'); return !!ov && !ov.hidden && window.TreeLive && window.TreeLive.isOpen(); }, null, { timeout: 10000 });
    // A Sandboxon nincs mikrofon és a rendszer beszédfelismerése sem érhető el → a hívás szöveges módban indul.
    await win.waitForFunction(() => { const h = document.querySelector('#liveHint'); return !!h && /szöveges mód/.test(h.textContent || ''); }, null, { timeout: 25000 }).catch(async () => {
      const info = await win.evaluate(() => ({ hint: (document.querySelector('#liveHint') || {}).textContent || '', mode: window.TreeLive && window.TreeLive._live && window.TreeLive._live.sttMode, phase: window.TreeLive && window.TreeLive.phase }));
      throw new Error('A hívás nem váltott szöveges módba: ' + JSON.stringify(info));
    });
    const view = await win.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const vis = (el) => !!(el && el.offsetWidth && el.offsetHeight);
      const ov = q('#liveOverlay');
      const r = ov.getBoundingClientRect();
      return {
        brand: (q('.live-brand') || {}).textContent || '', state: (q('#liveState') || {}).textContent || '', timer: (q('#liveTimer') || {}).textContent || '',
        hint: (q('#liveHint') || {}).textContent || '', mode: window.TreeLive._live.sttMode, agent: (q('#liveAgentName') || {}).textContent || '', sub: (q('#liveAgentSub') || {}).textContent || '',
        ctrls: ['liveSpeakerBtn', 'liveMicBtn', 'liveCamBtn', 'liveAttachBtn', 'liveHangupBtn'].filter((id) => vis(q('#' + id))),
        input: vis(q('#liveTextInput')), pos: getComputedStyle(ov).position,
        full: { w: Math.round(r.width), h: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight },
        timerOk: /^\d\d:\d\d$/.test(((q('#liveTimer') || {}).textContent || '').trim())
      };
    });
    console.log('   0.7.0 Live nézet:', JSON.stringify(view));
    if (!/TreeAI Live/.test(view.brand)) throw new Error('A hívásnézet fejlécében nincs „TreeAI Live” felirat: ' + view.brand);
    if (view.ctrls.length !== 5) throw new Error('Nem mind az 5 vezérlő látszik: ' + view.ctrls.join(','));
    if (!view.input) throw new Error('A hívás szövegbeíró mezője nem látszik.');
    if (view.pos !== 'fixed') throw new Error('A hívásnézet nem teljes képernyős réteg: ' + view.pos);
    if (view.full.w < view.full.vw - 2 || view.full.h < view.full.vh - 2) throw new Error('A hívásnézet nem tölti ki a képernyőt: ' + JSON.stringify(view.full));
    if (!/Hallgat|Beszél|Gondolkodik/.test(view.state)) throw new Error('A hívás állapota nem látszik: ' + view.state);
    if (!view.timerOk) throw new Error('A hívás időtartama nem óra:perc formátumú: ' + view.timer);
    if (!view.agent) throw new Error('A hívásnézet nem mutatja az ügynök nevét.');
    await win.waitForFunction(() => Array.from(document.querySelectorAll('.msg.info .live-note')).some((e) => /TreeAI Live hívás indult/.test(e.textContent || '')), null, { timeout: 8000 });
    await shot('204-live-call');
    // írás a hívás közben
    await win.locator('#liveTextInput').fill('Szia, ez egy TreeAI Live hívás teszt.');
    await win.locator('#liveTextInput').press('Enter');
    await win.waitForFunction(() => !!document.querySelector('.msg.user .live-tag'), null, { timeout: 15000 });
    await win.waitForFunction(() => !!document.querySelector('.msg.assistant .live-tag') && !document.querySelector('#streamingMsg'), null, { timeout: 30000 });
    await win.waitForTimeout(600);
    const mid = await win.evaluate(() => ({
      userTags: document.querySelectorAll('.msg.user .live-tag').length, aiTags: document.querySelectorAll('.msg.assistant .live-tag').length,
      state: (document.querySelector('#liveState') || {}).textContent || '',
      via: ((state.conversation && state.conversation.messages) || []).filter((m) => m.via === 'live').map((m) => m.role),
      open: window.TreeLive.isOpen()
    }));
    console.log('   0.7.0 Live üzenetek:', JSON.stringify(mid));
    if (!mid.userTags || !mid.aiTags) throw new Error('A hívásból küldött üzenet vagy a válasz nem kapta meg a „TreeAI Live” címkét: ' + JSON.stringify(mid));
    if (mid.via.length < 2 || mid.via[0] !== 'user' || mid.via[1] !== 'assistant') throw new Error('A hívás üzenetei nem a chat beszélgetésébe kerültek via=live jelöléssel: ' + JSON.stringify(mid.via));
    if (!mid.open) throw new Error('A hívás a válasz után lezárult, pedig nem köszöntek el.');
    await shot('205-live-call-message');
    // lerakás a piros gombbal
    await win.locator('#liveHangupBtn').click();
    await win.waitForFunction(() => { const ov = document.querySelector('#liveOverlay'); return !!ov && ov.hidden && window.TreeLive && !window.TreeLive.isOpen(); }, null, { timeout: 10000 });
    await win.waitForFunction(() => Array.from(document.querySelectorAll('.msg.info .live-note')).some((e) => /TreeAI Live hívás vége/.test(e.textContent || '')), null, { timeout: 8000 });
    await win.waitForTimeout(400);
    const end = await win.evaluate(() => ({
      notes: Array.from(document.querySelectorAll('.msg.info .live-note')).map((e) => (e.textContent || '').trim()),
      lastRoles: ((state.conversation && state.conversation.messages) || []).slice(-3).map((m) => ({ role: m.role, via: m.via || '' }))
    }));
    console.log('   0.7.0 Live napló:', JSON.stringify(end.notes));
    if (!end.notes.some((t) => /TreeAI Live hívás indult/.test(t)) || !end.notes.some((t) => /TreeAI Live hívás vége.*\(lerakva\)/.test(t))) throw new Error('A hívás naplóbejegyzései hiányosak: ' + JSON.stringify(end.notes));
    await shot('206-live-ended');
    // a hívás bejegyzései a beszélgetésben maradnak (mentődnek)
    const saved = await win.evaluate(async () => {
      const c = state.conversation;
      const r = await window.treeai.invoke('conversation:get', c.id);
      const ms = (r && r.conversation && r.conversation.messages) || [];
      return { info: ms.filter((m) => m.role === 'info' && m.meta && m.meta.live).length, via: ms.filter((m) => m.via === 'live').length };
    });
    console.log('   0.7.0 Live mentve:', JSON.stringify(saved));
    if (saved.info < 2 || saved.via < 2) throw new Error('A hívás naplója/üzenetei nem mentődtek el a beszélgetésbe: ' + JSON.stringify(saved));
  });

  await firestoreMock.stop();
  await shopA.stop();
  await shopB.stop();
  console.log('--- LOGS ---');
  console.log(logs.join('\n') || '(no console errors)');
  console.log('--- OTHER WINDOW LOGS ---');
  console.log(winLogs.join('\n') || '(no console errors in other windows)');
  if (failures.length) {
    console.error('UITEST FAILURES:', failures.map((f) => f.name).join(' | '));
    process.exitCode = 1;
  }
  let closed = false;
  await Promise.race([
    app.close().then(() => { closed = true; }).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 5000))
  ]);
  if (!closed) {
    try { app.process().kill('SIGTERM'); } catch (_) { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try { app.process().kill('SIGKILL'); } catch (_) { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
