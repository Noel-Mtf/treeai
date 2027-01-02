'use strict';
/* Agent-runner (chat) önteszt: narráció minden lépés előtt, több üzenet (send_message), lépéskártyák nézetei, fájlok kiadása a chatben. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-runner-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const ed = require('../src/main/editor');
const fk = require('../src/main/fileknowledge');
const { createRunner, toolView } = require('../src/main/agent-runner');
const { ALL_TOOLS, getToolsForAgent } = require('../src/main/tools');

const namesOf = (agent) => getToolsForAgent(agent).map((t) => t.function.name);

(async () => {
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const events = [];
  const approvals = [];
  const runner = createRunner({
    emit: (ch, p) => events.push({ ch, p }),
    rpc: async (m) => { throw new Error('nincs rpc a tesztben: ' + m); },
    requestApproval: async (req) => { approvals.push(req); return { approved: true }; },
    requestSecret: async () => ({ ok: false }),
    getActiveBrowserTarget: async () => null,
    fillSecretInPage: async () => ({})
  });

  async function turn(ownerId, text) {
    const conv = store.createConversation({ ownerType: 'agent', ownerId, title: 'Új beszélgetés' });
    conv.messages.push({ id: store.uid('msg'), role: 'user', content: text, createdAt: store.now() });
    store.saveConversation(conv);
    const from = events.length;
    const r = runner.startTurn(conv.id);
    assert.ok(r && r.ok, `startTurn elindult (${text}): ${JSON.stringify(r)}`);
    const deadline = Date.now() + 20000;
    let end = null;
    while (Date.now() < deadline) {
      end = events.slice(from).find((e) => e.ch === 'chat:end' && e.p.runId === r.runId);
      if (end) break;
      await new Promise((res) => setTimeout(res, 40));
    }
    assert.ok(end, `megérkezett a chat:end (${text})`);
    assert.strictEqual(end.p.status, 'done', `hibátlan kör (${text}): ${end.p.error}`);
    return { conv: store.getConversation(conv.id), evs: events.slice(from) };
  }
  const bubbles = (conv) => conv.messages.filter((m) => m.role === 'assistant' && String(m.content || '').trim());
  const activities = (conv) => conv.messages.filter((m) => m.role === 'activity');
  const firstIndex = (evs, pred) => evs.findIndex((e) => pred(e.ch, e.p));

  // 1) Eszközkészlet: 87 eszköz (a 0.3.6-ban jött a generate_image), a send_message és a hely/időjárás/útvonal/árfolyam/diagram eszközök mindenkinek elérhetők, a nézet-hozzárendelés helyes.
  assert.strictEqual(ALL_TOOLS.length, 175, '175 eszköz az eszközkészletben (0.6.1: +pdf_batch, pdf_sync, collab_share, doc_spell)');
  assert.strictEqual(new Set(ALL_TOOLS.map((t) => t.function.name)).size, 175, 'nincs kétszer szereplő eszköz');
  for (const n of ['browser_history', 'browser_bookmarks', 'browser_settings', 'browser_passwords']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.9 böngésző-eszköz az eszközkészletben: ${n}`);
  for (const n of ['ios_status', 'ios_download', 'ios_xtool', 'ios_github']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.8 iOS eszköz az eszközkészletben: ${n}`);
  for (const n of ['team_add_task', 'team_board', 'team_assign', 'team_run', 'team_remove_task']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.7 csapat-eszköz az eszközkészletben: ${n}`);
  for (const n of ['tree_docs_ai', 'tree_docs_create', 'tree_docs_edit', 'tree_docs_export', 'tree_docs_get', 'tree_docs_list', 'tree_docs_publish', 'tree_docs_template', 'tree_docs_unpublish', 'tree_slides_ai', 'tree_slides_create', 'tree_slides_edit', 'tree_slides_export', 'tree_slides_get', 'tree_slides_list', 'tree_slides_publish', 'tree_slides_template', 'tree_slides_unpublish']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.2 TreeDocs/TreeSlides eszköz az eszközkészletben: ${n}`);
  for (const n of ['remote_screen', 'remote_click', 'remote_swipe', 'remote_key', 'remote_type', 'remote_app', 'remote_push_file', 'remote_pull_file', 'remote_ctl_start', 'remote_ctl_stop']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.3.5 távvezérlő eszköz az eszközkészletben: ${n}`);
  for (const n of ['job_start', 'job_list', 'job_status', 'job_cancel', 'job_resume', 'macro_list', 'macro_run', 'macro_record_start', 'macro_record_stop', 'macro_delete', 'undo_last', 'undo_list', 'watch_add', 'watch_list', 'watch_remove', 'watch_toggle']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.3.0 eszköz az eszközkészletben: ${n}`);
  for (const n of ['create_page', 'publish_page', 'update_page', 'unpublish_page', 'list_pages', 'delete_page']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.1 WebPages eszköz az eszközkészletben: ${n}`);
  for (const n of ['create_game', 'update_game', 'rebuild_game', 'preview_game', 'publish_game', 'unpublish_game', 'list_games', 'delete_game']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.3 Játékok eszköz az eszközkészletben: ${n}`);
  for (const n of ['create_3d', 'update_3d', 'preview_3d', 'export_3d', 'publish_3d', 'unpublish_3d', 'list_3d', 'delete_3d']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.4 TreeD eszköz az eszközkészletben: ${n}`);
  for (const n of ['create_app', 'update_app', 'build_app', 'install_app', 'list_apps', 'publish_app', 'unpublish_app', 'delete_app']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `0.4.6 TreeApps eszköz az eszközkészletben: ${n}`);
  assert.ok(ALL_TOOLS.some((t) => t.function.name === 'send_message'), 'send_message az eszközkészletben');
  assert.ok(ALL_TOOLS.some((t) => t.function.name === 'generate_image'), 'generate_image az eszközkészletben');
  for (const n of ['get_location', 'weather_forecast', 'route_plan', 'fx_rates', 'make_chart']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `${n} az eszközkészletben`);
  for (const n of ['shop_search', 'shop_product', 'basket_add', 'basket_update', 'basket_remove', 'basket_show', 'basket_clear', 'shop_profile', 'shop_setup', 'shop_checkout']) assert.ok(ALL_TOOLS.some((t) => t.function.name === n), `${n} az eszközkészletben`);
  const bit = store.getAgent('bit');
  const byte = store.getAgent('byte');
  assert.ok(bit && byte, 'Bit és Byte létezik');
  assert.ok(namesOf(bit).includes('send_message'), 'Bit küldhet több üzenetet');
  assert.ok(namesOf(byte).includes('send_message'), 'Byte küldhet több üzenetet');
  assert.ok(namesOf(bit).includes('web_search'), 'Bit tud weben keresni');
  assert.ok(namesOf(byte).includes('web_search'), 'Byte tud weben keresni');
  for (const who of [bit, byte]) for (const n of ['get_location', 'weather_forecast', 'route_plan', 'fx_rates', 'make_chart', 'shop_search', 'shop_product', 'basket_add', 'basket_show', 'shop_setup', 'shop_checkout']) assert.ok(namesOf(who).includes(n), `${who.name} eléri a(z) ${n} eszközt`);
  assert.strictEqual(toolView('browser'), 'browser');
  assert.strictEqual(toolView('editor_edit'), 'editor');
  assert.strictEqual(toolView('fk_write'), 'fk');
  assert.strictEqual(toolView('write_file'), 'files');
  assert.strictEqual(toolView('screen_screenshot'), 'files');
  assert.strictEqual(toolView('note_create'), 'notes');
  assert.strictEqual(toolView('kb_search'), 'knowledge');
  assert.strictEqual(toolView('memory_add'), 'memory');
  assert.strictEqual(toolView('task_create'), 'tasks');
  assert.strictEqual(toolView('run_shell'), null, 'a parancsfuttatásnak nincs külön panelnézete (a kártya nyitva mutatja)');

  // 2) Byte: „Készíts egy fájlt!” → narráció a kártya előtt, write_file kártya, fájl a chatben.
  {
    const { conv, evs } = await turn('byte', 'Készíts egy fájlt!');
    const b = bubbles(conv);
    const act = activities(conv);
    assert.strictEqual(act.length, 1, 'egy lépéskártya');
    const t = act[0].tool;
    assert.strictEqual(t.name, 'write_file');
    assert.strictEqual(t.view, 'files');
    assert.strictEqual(t.path, 'demo/udvozlo.md');
    assert.strictEqual(t.status, 'done');
    assert.ok(t.result && !/^Hiba/.test(t.result), 'a write_file sikeres: ' + t.result);
    assert.ok(b[0].content.includes('Elkészítem a fájlt'), 'az AI kiírja előre, mit fog tenni: ' + b[0].content);
    assert.ok(!b[0].files || !b[0].files.length, 'a narráción még nincs fájl');
    const iNarr = firstIndex(evs, (ch, p) => ch === 'message:added' && p.message && p.message.role === 'assistant' && p.message.content.includes('Elkészítem'));
    const iAct = firstIndex(evs, (ch, p) => ch === 'message:added' && p.message && p.message.role === 'activity');
    assert.ok(iNarr >= 0 && iAct > iNarr, 'a narráció üzenet a lépéskártya előtt jelenik meg');
    const fin = b[b.length - 1];
    assert.ok(Array.isArray(fin.files) && fin.files.length === 1, 'a záró üzenetben ott a fájlkártya');
    const f = fin.files[0];
    assert.strictEqual(f.kind, 'workspace');
    assert.strictEqual(f.path, 'demo/udvozlo.md');
    assert.strictEqual(f.name, 'udvozlo.md');
    assert.ok(f.id && /^\d/.test(f.sizeText), 'a kártyának van azonosítója és mérete: ' + f.sizeText);
    assert.strictEqual(f.agentId, 'byte');
    const disk = path.join(store.workspaceDir('byte'), 'demo', 'udvozlo.md');
    assert.ok(fs.existsSync(disk), 'a fájl valóban létrejött a munkaterületen');
    assert.ok(fs.readFileSync(disk, 'utf8').includes('Üdvözöl'), 'a fájl tartalma a várt');
  }

  // 3) Több üzenet: Byte és Bit is több buborékot küld, külön lépéskártya nélkül.
  for (const who of ['byte', 'bit']) {
    const { conv, evs } = await turn(who, 'Írj több üzenetben!');
    const b = bubbles(conv);
    assert.ok(b.length >= 3, `${who}: legalább 3 üzenet egymás után (${b.length})`);
    assert.strictEqual(activities(conv).length, 0, `${who}: a send_message nem hoz létre lépéskártyát`);
    const added = evs.filter((e) => e.ch === 'message:added' && e.p.message && e.p.message.role === 'assistant').length;
    assert.ok(added >= 3, `${who}: mindhárom üzenet oda is ér a felületre (${added})`);
    assert.ok(b[b.length - 1].content.includes('demó mód'), `${who}: a záró üzenet a szokásos demó lábjegyzettel ér véget`);
    const uniq = new Set(b.map((m) => m.content));
    assert.strictEqual(uniq.size, b.length, `${who}: a buborékok szövege különböző`);
  }

  // 4) Fájltudás: fk_write kártya a Fájltudás nézetével, a fájl a chatben is megjelenik.
  {
    const { conv } = await turn('byte', 'Írj egy fájlt a fájltudásba: terv.md');
    const t = activities(conv)[0].tool;
    assert.strictEqual(t.name, 'fk_write');
    assert.strictEqual(t.view, 'fk');
    assert.strictEqual(t.path, 'terv.md');
    assert.strictEqual(t.status, 'done');
    const fin = bubbles(conv).pop();
    assert.ok(fin.files && fin.files.length === 1 && fin.files[0].kind === 'fk' && fin.files[0].path === 'terv.md', 'fk fájlkártya a chatben');
    assert.ok(fk.read('terv.md').text.length > 0, 'a fájl bekerült a Fájltudásba');
  }

  // 5) Szerkesztő: célzott csere, a kártya a dokumentumra mutat, a fájl a chatben.
  {
    const doc = ed.create({ name: 't.txt', content: 'régi szöveg a sorban\nmásodik sor' });
    const { conv } = await turn('byte', 'A szerkesztőben cseréld a „régi” szót „új” szóra');
    const t = activities(conv)[0].tool;
    assert.strictEqual(t.name, 'editor_edit');
    assert.strictEqual(t.view, 'editor');
    assert.strictEqual(t.docId, doc.id, 'a kártya a szerkesztett dokumentumra mutat');
    assert.strictEqual(t.status, 'done');
    const fin = bubbles(conv).pop();
    assert.ok(fin.files && fin.files.length === 1, 'a szerkesztett dokumentum a chatben is megjelenik');
    assert.strictEqual(fin.files[0].kind, 'editor');
    assert.strictEqual(fin.files[0].docId, doc.id);
    assert.strictEqual(fin.files[0].name, 't.txt');
    const after = ed.get(doc.id).content;
    assert.ok(after.startsWith('új szöveg a sorban') && after.includes('második sor'), 'csak a kért rész változott: ' + JSON.stringify(after));
  }

  // 6) Parancsfuttatás: engedélykérés, a parancs és a kimenet a kártyán és élőben is megjelenik.
  {
    const before = approvals.length;
    const { conv, evs } = await turn('byte', 'Futtass egy parancsot!');
    assert.strictEqual(approvals.length, before + 1, 'a parancs engedélyt kért');
    const req = approvals[approvals.length - 1];
    assert.strictEqual(req.kind, 'shell');
    assert.strictEqual(req.command, 'echo Hello from TreeAI');
    const t = activities(conv)[0].tool;
    assert.strictEqual(t.name, 'run_shell');
    assert.strictEqual(t.args.command, 'echo Hello from TreeAI', 'a kártyán ott a parancs');
    assert.ok(!t.view, 'a parancskártya nem panelnézetet nyit, hanem nyitva mutatja a parancsot és a kimenetet');
    assert.ok(/Kilépési kód: 0/.test(t.result) && t.result.includes('Hello from TreeAI'), 'a kártyán ott a kimenet: ' + t.result);
    const live = evs.filter((e) => e.ch === 'shell:output' && e.p.toolCallId === t.toolCallId);
    assert.ok(live.length >= 1 && live.map((e) => e.p.chunk).join('').includes('Hello from TreeAI'), 'élő kimenet is érkezett a kártyához');
  }

  // 7) Diagram-kártya: a make_chart eredménye a chatbeli válasz mellett kártyaként (msg.cards) jelenik meg, nem szövegként.
  {
    const { conv } = await turn('bit', 'Készíts diagramot: 10, 20, 35, 28');
    const t = activities(conv)[0].tool;
    assert.strictEqual(t.name, 'make_chart');
    assert.strictEqual(t.status, 'done');
    const fin = bubbles(conv).pop();
    assert.ok(!fin.content.includes('@@TREEAI_CARD@@'), 'a kártya jelölője nem marad a szövegben');
    assert.ok(Array.isArray(fin.cards) && fin.cards.length === 1, 'a válaszhoz diagram-kártya tartozik');
    const c = fin.cards[0];
    assert.strictEqual(c.type, 'chart');
    assert.ok(c.id && /^card_|^[a-z0-9]+_/.test(c.id) || typeof c.id === 'string', 'a kártyának van azonosítója');
    assert.strictEqual(c.spec.type, 'line');
    assert.deepStrictEqual(c.spec.labels, ['1', '2', '3', '4']);
    assert.deepStrictEqual(c.spec.series[0].values, [10, 20, 35, 28]);
    assert.strictEqual(c.spec.title, 'Diagram');
    const earlier = bubbles(conv).filter((m) => m !== fin);
    assert.ok(earlier.every((m) => !m.cards || !m.cards.length), 'a kártya csak a záró üzeneten van rajta');
  }

  // 6) 0.2.8: tokenhasználat a válaszokon és automatikus cím.
  {
    const { conv } = await turn('bit', 'Mennyi kétszer kettő? Ez egy hosszú kérdés, hogy a cím generálása is látszódjon.');
    const b = bubbles(conv);
    const withUsage = b.filter((m) => m.usage);
    assert.ok(withUsage.length >= 1, 'a válaszokon van tokenhasználat');
    const u = withUsage[0].usage;
    assert.ok(u.input > 0 && u.output > 0, `tokenhasználat: bemenet és kimenet (${JSON.stringify(u)})`);
    assert.strictEqual(u.estimated, true, 'demó módban becsült a tokenhasználat');
    assert.ok(u.model, 'a használathoz tartozik modellnév');
    assert.strictEqual(b.filter((m) => m.usage).length, 1, 'a kör tokenhasználata csak egyszer (egy üzeneten) jelenik meg');
    const fresh = store.getConversation(conv.id);
    assert.notStrictEqual(fresh.title, 'Új beszélgetés', 'a cím automatikusan beállt');
    assert.ok(fresh.title.startsWith('Mennyi kétszer kettő?'), 'a tartalék cím az első kérdésből jön: ' + fresh.title);
    assert.strictEqual(fresh.titleAuto, true, 'a cím automatikusnak van jelölve');
    // Kézzel átnevezett címhez az automatikus cím nem nyúl.
    const manual = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Saját cím' });
    manual.titleAuto = false;
    manual.messages.push({ id: store.uid('msg'), role: 'user', content: 'Ez nem írhatja felül a saját címet.', createdAt: store.now() });
    store.saveConversation(manual);
    const r2 = runner.startTurn(manual.id);
    assert.ok(r2 && r2.ok, 'startTurn a saját című beszélgetésben');
    const dl = Date.now() + 20000;
    while (Date.now() < dl && !events.some((e) => e.ch === 'chat:end' && e.p.runId === r2.runId)) await new Promise((res) => setTimeout(res, 40));
    assert.strictEqual(store.getConversation(manual.id).title, 'Saját cím', 'a kézi cím megmarad');
  }

  // 7) 0.2.9: bevásárlókosár több áruházból – termékoldal beolvasása, kosár-kártya, jóváhagyás.
  {
    const realFetch = global.fetch;
    const pages = {
      'https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l': `<!doctype html><html><head><title>Tesco Tej 1,5% 1 l</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Tesco Tej 1,5% 1 l","brand":{"@type":"Brand","name":"Tesco"},"offers":{"@type":"Offer","price":"429","priceCurrency":"HUF","availability":"https://schema.org/InStock"}}</script></head><body><h1>Tesco Tej 1,5% 1 l</h1></body></html>`,
      'https://www.auchan.hu/termek/kave-500g': `<html><body><div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Kávé pörkölt szem 500 g</span><span itemprop="brand">Omnia</span><div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="2990"><meta itemprop="priceCurrency" content="HUF"></div></div></body></html>`
    };
    global.fetch = async (u, opts) => {
      const key = String(u);
      if (pages[key]) return new Response(pages[key], { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      return realFetch(u, opts);
    };
    const say = async (convId, text) => {
      const c = store.getConversation(convId);
      c.messages.push({ id: store.uid('msg'), role: 'user', content: text, createdAt: store.now() });
      store.saveConversation(c);
      const from = events.length;
      const r = runner.startTurn(convId);
      assert.ok(r && r.ok, `startTurn elindult (${text}): ${JSON.stringify(r)}`);
      const dl = Date.now() + 20000;
      let end = null;
      while (Date.now() < dl) { end = events.slice(from).find((e) => e.ch === 'chat:end' && e.p.runId === r.runId); if (end) break; await new Promise((res) => setTimeout(res, 40)); }
      assert.ok(end, `megérkezett a chat:end (${text})`);
      assert.strictEqual(end.p.status, 'done', `hibátlan kör (${text}): ${end.p.error}`);
      return store.getConversation(convId);
    };
    const basketCardOf = (conv) => { let card = null; for (const m of bubbles(conv)) for (const c of (m.cards || [])) if (c.type === 'basket') card = c; return card; };
    try {
      let { conv } = await turn('bit', 'Tedd a kosárba: https://bevasarlas.tesco.hu/groceries/hu-HU/product/tej-1l (2 db)');
      let fresh = store.getConversation(conv.id);
      assert.ok(Array.isArray(fresh.basket) && fresh.basket.length === 1, 'a kosár a beszélgetésen él');
      assert.strictEqual(fresh.basket[0].qty, 2, '2 db került a kosárba');
      assert.strictEqual(fresh.basket[0].price, 429, 'az ár a termékoldalról (JSON-LD)');
      assert.strictEqual(fresh.basket[0].storeId, 'tesco', 'a tétel áruháza');
      assert.strictEqual(fresh.basket[0].brand, 'Tesco', 'a márka is kiolvasva');
      let card = basketCardOf(fresh);
      assert.ok(card, 'a válasz kosár-kártyát tartalmaz');
      assert.strictEqual(card.groups.length, 1, 'egy áruház-csoport');
      assert.strictEqual(card.groups[0].subtotal, 858, 'részösszeg: 2 × 429');
      assert.strictEqual(card.groups[0].shipping, 1990, 'kiszállítás a becslésből');
      assert.strictEqual(card.grandTotal, 2848, 'végösszeg: 858 + 1990');
      assert.ok(events.some((e) => e.ch === 'basket:changed' && e.p.conversationId === conv.id), 'basket:changed esemény');
      assert.ok(bubbles(fresh).some((m) => /Végösszeg: 2 848 Ft/.test(String(m.content || ''))), 'a szövegben is ott a végösszeg');
      // Második áruház ugyanabban a beszélgetésben (microdata-oldal).
      fresh = await say(conv.id, 'Tedd a kosárba: https://www.auchan.hu/termek/kave-500g (1 db)');
      assert.strictEqual(fresh.basket.length, 2, 'két tétel két áruházból');
      assert.strictEqual(fresh.basket[1].storeId, 'auchan', 'a második tétel áruháza az URL-ből');
      assert.strictEqual(fresh.basket[1].price, 2990, 'a második ár a microdatából');
      card = basketCardOf(fresh);
      assert.strictEqual(card.groups.length, 2, 'két áruház-csoport a kártyán');
      assert.strictEqual(card.storeCount, 2, 'storeCount 2');
      assert.strictEqual(card.itemCount, 3, '3 db összesen');
      assert.strictEqual(card.grandTotal, 858 + 1990 + 2990 + 1490, 'nagy végösszeg: mindkét áruház végösszege');
      // „Mutasd a kosarat” → kosár-kártya, a kosár nem változik.
      fresh = await say(conv.id, 'Mutasd a kosarat');
      assert.strictEqual(fresh.basket.length, 2, 'a kosár változatlan');
      card = basketCardOf(fresh);
      assert.ok(card && card.groups.length === 2, 'a kosár-kártya ismét megjelenik');
      // Fizetés: jóváhagyás-kérés a teljes kosárral; a Megrendelés gombot nem nyomja meg.
      const before = approvals.length;
      fresh = await say(conv.id, 'Fizesd ki a kosarat');
      assert.strictEqual(approvals.length, before + 1, 'fizetés előtt jóváhagyást kér');
      const ap = approvals[approvals.length - 1];
      assert.strictEqual(ap.kind, 'payment', 'jóváhagyás típusa: payment');
      assert.ok(ap.basket && ap.basket.type === 'basket' && ap.basket.groups.length === 2, 'a jóváhagyáshoz a teljes kosár-kártya tartozik');
      assert.strictEqual(ap.hasCard, false, 'még nincs mentett bankkártya (a tesztben a titkos ablak nem ment)');
      const reply = String(bubbles(fresh).slice(-1)[0].content || '');
      assert.ok(/NEM nyomtam meg/.test(reply), 'a válasz jelzi, hogy a Megrendelés gombot nem nyomta meg');
      // Kézi tétel is mehet a kosárba (ár nélküli tétel).
      fresh = await say(conv.id, 'Tedd a kosárba: 2 db almalé 450 Ft a Spar-ból');
      assert.strictEqual(fresh.basket.length, 3, 'kézi tétel is a kosárba kerül');
      assert.strictEqual(fresh.basket[2].storeId, 'spar', 'a kézi tétel áruháza név szerint');
      assert.strictEqual(fresh.basket[2].price, 450, 'a kézi tétel ára');
    } finally { global.fetch = realFetch; }
  }
  console.log('OK runner-önteszt: narráció, több üzenet (Bit és Byte), lépéskártya-nézetek, chatbeli fájlok (munkaterület, Fájltudás, szerkesztő), parancs + kimenet, diagram-kártya, tokenhasználat, automatikus cím, bevásárlókosár több áruházból (kosár-kártya, fizetés jóváhagyás).');
  process.exit(0);
})().catch((err) => {
  console.error('FAIL runner-önteszt:', err && err.stack ? err.stack : err);
  process.exit(1);
});
