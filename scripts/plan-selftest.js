'use strict';
/* 0.3.1 – Terv mód önteszt: döntés (shouldPlan), tervkészítés (demoPlan/parsePlan/makePlan),
 * és az agent-runner integráció (terv üzenet, 'planned' státusz, jóváhagyás utáni futás). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-plan-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const planner = require('../src/main/planner');
const { createRunner } = require('../src/main/agent-runner');

(async () => {
  try {
    config.initPaths(path.join(tmp, 'userData'));
    store.initStore();
    const S = store.getSettings();

    /* ---------- 1. Döntés: shouldPlan / planModeFor ---------- */
    assert.strictEqual(planner.planModeFor(null, { planMode: 'auto' }), 'auto');
    assert.strictEqual(planner.planModeFor(null, { planMode: 'bogus' }), 'auto');
    assert.strictEqual(planner.planModeFor({ planMode: true }, { planMode: 'off' }), 'always');
    assert.strictEqual(planner.planModeFor({ planMode: false }, { planMode: 'always' }), 'off');

    const short = planner.shouldPlan('Mennyi az idő?', { settings: { planMode: 'auto' } });
    assert.strictEqual(short.plan, false, 'rövid kérdés nem kér tervet');
    assert.strictEqual(short.explicit, false);

    const explicit = planner.shouldPlan('Készíts egy tervet a munkáról', { settings: { planMode: 'auto' } });
    assert.strictEqual(explicit.plan, true, 'kifejezett tervkérés');
    assert.strictEqual(explicit.explicit, true);
    assert.strictEqual(planner.shouldPlan('Legyen terv mód, mielőtt bármit csinálsz', { settings: { planMode: 'off' } }).plan, true, 'kifejezett kérés kikapcsolt módban is tervez');

    const multi = 'Keress rá a legfrissebb árfolyamokra, utána készíts egy táblázatot, majd ellenőrizd az adatokat, és végül írj egy összefoglaló jegyzetet.';
    const m = planner.shouldPlan(multi, { settings: { planMode: 'auto' } });
    assert.strictEqual(m.plan, true, 'több lépéses kérés tervet kér: ' + JSON.stringify(m));
    assert.strictEqual(m.explicit, false);
    assert.ok(m.reason && m.reason.includes('több lépéses'), 'az indoklás tartalmazza, miért: ' + m.reason);

    const one = planner.shouldPlan('Fordítsd le magyarra ezt a mondatot: good morning', { settings: { planMode: 'auto' } });
    assert.strictEqual(one.plan, false, 'egylépéses kérés nem kér tervet: ' + JSON.stringify(one));

    assert.strictEqual(planner.shouldPlan('Mennyi az idő?', { settings: { planMode: 'always' } }).plan, true, 'always módban minden tervez');
    assert.strictEqual(planner.shouldPlan(multi, { settings: { planMode: 'off' } }).plan, false, 'off módban csak a kifejezett kérés tervez');
    assert.strictEqual(planner.shouldPlan(multi, { settings: { planMode: 'off' }, conversation: { planMode: true } }).plan, true, 'a beszélgetés kapcsolója felülír (be)');
    assert.strictEqual(planner.shouldPlan('Készíts egy tervet', { settings: { planMode: 'always' }, conversation: { planMode: false } }).plan, true, 'kifejezett kérés a kikapcsolt beszélgetésben is tervez');
    assert.strictEqual(planner.shouldPlan('', { settings: { planMode: 'always' } }).plan, false, 'üres üzenetre nincs terv');

    /* ---------- 2. Tervkészítés ---------- */
    const dp = planner.demoPlan(null, 'Keress rá a hírre, utána írj egy jegyzetet, majd ellenőrizd az eredményt', '');
    assert.ok(dp.steps.length >= 3 && dp.steps.length <= 7, 'a demó terv 3–7 lépés: ' + dp.steps.length);
    assert.ok(dp.title.length > 0, 'van címe');
    const dpRev = planner.demoPlan(null, 'Írj egy jegyzetet', 'legyen rövidebb');
    assert.ok(dpRev.steps.some((s) => s.includes('legyen rövidebb')), 'a módosítási kérés megjelenik a tervben');

    const pj = planner.parsePlan('```json\n{"title":"Árfolyam-terv","steps":["Adatok begyűjtése","Táblázat készítése","Összefoglaló írása"]}\n```');
    assert.ok(pj && pj.title === 'Árfolyam-terv' && pj.steps.length === 3, 'JSON terv kiolvasása');
    const pn = planner.parsePlan('1. Első lépés\n2. Második lépés\n3. Harmadik lépés');
    assert.ok(pn && pn.steps.length === 3 && pn.steps[1] === 'Második lépés', 'számozott lista kiolvasása');
    assert.strictEqual(planner.parsePlan('semmi itt nincs'), null, 'értelmezhetetlen válaszra null');

    const txt = planner.approvedPlanText({ title: 'T', steps: ['Alfa', 'Béta'] });
    assert.ok(txt.includes('[Jóváhagyott terv]') && txt.includes('1. Alfa') && txt.includes('2. Béta'), 'a jóváhagyott terv szövege');
    assert.strictEqual(planner.approvedPlanText({ steps: [] }), '', 'üres tervre üres szöveg');

    const mk = await planner.makePlan({ agent: store.getAgent('bit'), text: 'Készíts egy tervet a munkáról' });
    assert.ok(mk && mk.id && mk.id.startsWith('plan'), 'makePlan azonosító');
    assert.strictEqual(mk.source, 'demo', 'demó módban a terv forrása demo: ' + mk.source);
    assert.ok(mk.steps.length >= 2, 'van lépés');

    /* ---------- 2/b. 0.4.7: „ne kérdezz, csak csináld” mód, becsült eszközök, lépés-pipálás ---------- */
    assert.strictEqual(planner.justDoFor({ justDo: true }, { justDo: false }), true, 'a beszélgetés beállítása felülír (be)');
    assert.strictEqual(planner.justDoFor({ justDo: false }, { justDo: true }), false, 'a beszélgetés beállítása felülír (ki)');
    assert.strictEqual(planner.justDoFor({}, { justDo: true }), true, 'beszélgetés nélkül a globális beállítás számít');
    assert.strictEqual(planner.justDoFor(null, {}), false, 'alapértelmezés: nincs justDo');
    const jd = planner.shouldPlan(multi, { settings: { planMode: 'always', justDo: true } });
    assert.strictEqual(jd.plan, false, 'justDo módban nem kér tervet');
    assert.strictEqual(jd.justDo, true);
    assert.ok(jd.reason && jd.reason.includes('csak csináld'), 'az indoklás megnevezi a justDo módot: ' + jd.reason);
    const jdConv = planner.shouldPlan(multi, { settings: { planMode: 'always' }, conversation: { justDo: true } });
    assert.strictEqual(jdConv.plan, false, 'a beszélgetés justDo kapcsolója is hat');
    const jdExplicit = planner.shouldPlan('Készíts egy tervet a munkáról', { settings: { planMode: 'auto', justDo: true } });
    assert.strictEqual(jdExplicit.plan, true, 'kifejezett tervkérés justDo mellett is tervez');
    assert.strictEqual(jdExplicit.explicit, true);
    assert.ok(planner.PLAN_TOOL_NAMES instanceof Set && planner.PLAN_TOOL_NAMES.has('write_file') && planner.PLAN_TOOL_NAMES.has('web_search'), 'az ismert eszközök halmaza');
    assert.deepStrictEqual(planner.cleanTools(['write_file', 'nem_letezik', 'web_search', 42, null]), ['write_file', 'web_search'], 'ismeretlen eszközök kiszűrve');
    assert.deepStrictEqual(planner.cleanTools(Array(20).fill('read_file')), Array(6).fill('read_file'), 'legfeljebb 6 becsült eszköz');
    assert.deepStrictEqual(planner.cleanTools('write_file'), [], 'nem tömb → üres lista');
    const dpt = planner.demoPlan(null, 'Keress rá a hírre az interneten, majd írj egy fájlt, végül ellenőrizd az eredményt', '');
    assert.strictEqual(dpt.tools.length, dpt.steps.length, 'minden lépéshez van (esetleg üres) eszközlista');
    assert.ok(dpt.tools.some((t) => t.includes('web_search')), 'a webes lépésnél web_search a becsült eszköz');
    assert.ok(dpt.tools.some((t) => t.includes('write_file')), 'a fájlos lépésnél write_file a becsült eszköz');
    assert.ok(dpt.tools.every((t) => Array.isArray(t) && t.every((x) => planner.PLAN_TOOL_NAMES.has(x))), 'csak ismert eszközök');
    const parsedTools = planner.parsePlan('{"title":"T","steps":[{"title":"Első","detail":"d","tools":["write_file","hamis"]},{"title":"Második","tools":["web_search"]}]}');
    assert.ok(parsedTools && parsedTools.steps.length === 2, 'JSON lépések objektumként is');
    assert.deepStrictEqual(parsedTools.tools[0], ['write_file'], 'a terv eszközei megtisztítva');
    assert.deepStrictEqual(parsedTools.tools[1], ['web_search']);
    assert.strictEqual(parsedTools.steps[0], 'Első', 'a lépés címe megvan: ' + JSON.stringify(parsedTools.steps));
    assert.strictEqual(parsedTools.steps[1], 'Második');
    assert.strictEqual(planner.parsePlan('{"title":"T","steps":[{"detail":"Csak részlet"},{"title":"Cím"}]}').steps[0], 'Csak részlet', 'a detail mező is elfogadott lépésszöveg');
    const tp = { title: 'T', steps: ['Első', 'Második', 'Harmadik'], tools: [['read_file', 'list_files'], ['write_file'], []] };
    planner.initProgress(tp);
    assert.deepStrictEqual(tp.progress, [false, false, false], 'kezdetben minden lépés nyitott');
    assert.strictEqual(tp.current, 0);
    assert.strictEqual(planner.tickPlan(tp, 'read_file'), 0, 'az első lépés eszköze pipálja az elsőt');
    assert.deepStrictEqual(tp.progress, [true, false, false]);
    assert.strictEqual(tp.current, 1);
    assert.strictEqual(planner.tickPlan(tp, 'run_shell'), -1, 'ismeretlen/oda nem tartozó eszköz nem pipál félre');
    assert.deepStrictEqual(tp.progress, [true, false, false], 'nem változott a pipa');
    assert.strictEqual(planner.tickPlan(tp, 'write_file'), 1, 'a write_file a második lépést pipálja');
    assert.strictEqual(tp.current, 2);
    assert.ok(!tp.completedAt, 'még nincs kész');
    assert.strictEqual(planner.tickPlan(tp, 'barmi'), 2, 'a becsült eszköz nélküli lépést a következő eszközhívás zárja');
    assert.strictEqual(tp.current, -1);
    assert.ok(tp.completedAt, 'minden lépés kész → completedAt');
    const txtT = planner.approvedPlanText(tp);
    assert.ok(txtT.includes('[becsült eszközök: read_file, list_files]'), 'a jóváhagyott terv szövege kiírja a becsült eszközöket: ' + txtT);
    assert.ok(txtT.includes('1. Első [becsült eszközök: read_file, list_files] ✔'), 'a kész lépés pipát kap: ' + txtT);
    assert.ok(txtT.includes('3. Harmadik ✔'));
    const cp = { title: 'T2', steps: ['A', 'B'], tools: [[], []], progress: [true, false], current: 1 };
    assert.strictEqual(planner.completePlan(cp), true, 'a befejezés megváltoztatta a nyitott lépést');
    assert.deepStrictEqual(cp.progress, [true, true]);
    assert.strictEqual(cp.current, -1);
    assert.ok(cp.completedAt);
    assert.strictEqual(planner.completePlan(cp), false, 'másodszor már nincs mit pipálni');

    /* ---------- 3. Agent-runner integráció ---------- */
    const events = [];
    const runner = createRunner({
      emit: (ch, p) => events.push({ ch, p }),
      rpc: async (m) => { throw new Error('nincs rpc a tesztben: ' + m); },
      requestApproval: async () => ({ approved: true }),
      requestSecret: async () => ({ ok: false }),
      getActiveBrowserTarget: async () => null,
      fillSecretInPage: async () => ({})
    });
    function waitEnd(from, timeout = 20000) {
      return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          const e = events.slice(from).find((x) => x.ch === 'chat:end');
          if (e) { clearInterval(iv); resolve(e.p); }
          else if (Date.now() - t0 > timeout) { clearInterval(iv); reject(new Error('nincs chat:end 20 mp után')); }
        }, 40);
      });
    }

    const conv = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Új beszélgetés' });
    conv.messages.push({ id: store.uid('msg'), role: 'user', content: 'Készíts egy tervet a munkáról, aztán kezdj neki.', createdAt: store.now() });
    store.saveConversation(conv);

    let from = events.length;
    let r = runner.startTurn(conv.id);
    assert.ok(r && r.ok, 'startTurn elindult: ' + JSON.stringify(r));
    let end = await waitEnd(from);
    assert.strictEqual(end.status, 'planned', 'terv módban a futás „planned” státusszal ér véget: ' + end.status);
    assert.ok(events.slice(from).some((e) => e.ch === 'chat:planning'), 'jelzi, hogy tervet készít (chat:planning)');
    assert.ok(events.slice(from).some((e) => e.ch === 'message:added' && e.p && e.p.message && e.p.message.role === 'plan'), 'terv üzenet került a chatbe (message:added, role plan)');
    const saved = store.getConversation(conv.id);
    const planMsg = saved.messages.find((x) => x.role === 'plan');
    assert.ok(planMsg, 'a terv üzenet mentődött');
    assert.strictEqual(planMsg.plan.status, 'pending', 'a terv jóváhagyásra vár');
    assert.ok(Array.isArray(planMsg.plan.steps) && planMsg.plan.steps.length >= 2, 'a terv tartalmazza a lépéseket');
    assert.strictEqual(saved.messages.filter((x) => x.role === 'assistant').length, 0, 'jóváhagyás előtt nem dolgozik: nincs assistant válasz');
    assert.strictEqual(runner.activeRuns.size, 0, 'a futás lezárult');

    // Új terv kérése (a plan:revise útvonala): a régi elavul, új pending terv születik.
    planMsg.plan.status = 'superseded';
    store.saveConversation(saved);
    const rev = await runner.createPlanForLastUser(store.getConversation(conv.id), { revision: 'kevesebb lépés', reason: 'a felhasználó módosította a tervet' });
    assert.ok(rev && rev.plan && rev.message && rev.message.role === 'plan', 'a módosított terv új üzenet');
    assert.ok(rev.plan.steps.some((s) => s.includes('kevesebb lépés')), 'a módosítás bekerült az új tervbe');
    let c2 = store.getConversation(conv.id);
    const plans2 = c2.messages.filter((x) => x.role === 'plan');
    assert.strictEqual(plans2.length, 2, 'két terv üzenet van (régi + új)');
    assert.strictEqual(plans2[0].plan.status, 'superseded', 'a régi terv elavult');
    assert.strictEqual(plans2[1].plan.status, 'pending', 'az új terv jóváhagyásra vár');
    const newest = plans2[1];

    // Jóváhagyás: a plan:approve útvonala – a terv approved lesz, a conv.approvedPlan beáll, a runner planApproved:true-val indul.
    newest.plan.status = 'approved';
    newest.plan.approvedAt = store.now();
    c2.approvedPlan = { id: newest.plan.id, messageId: newest.id, title: newest.plan.title, steps: newest.plan.steps.slice(), approvedAt: newest.plan.approvedAt };
    store.saveConversation(c2);

    from = events.length;
    r = runner.startTurn(conv.id, { planApproved: true });
    assert.ok(r && r.ok, 'jóváhagyás után startTurn elindult: ' + JSON.stringify(r));
    end = await waitEnd(from);
    assert.notStrictEqual(end.status, 'planned', 'jóváhagyás után már dolgozik, nem tervez újra');
    assert.ok(['done', 'needs_user', 'error'].includes(end.status), 'a futás lefutott: ' + end.status);
    assert.ok(!events.slice(from).some((e) => e.ch === 'chat:planning'), 'nem készül új terv');
    const c3 = store.getConversation(conv.id);
    assert.ok(c3.messages.some((x) => x.role === 'assistant' && String(x.content || '').trim().length > 0), 'megjött az assistant válasz');
    assert.strictEqual(c3.messages.filter((x) => x.role === 'plan')[1].plan.status, 'approved', 'a jóváhagyott terv állapota megmarad');
    assert.ok(!c3.approvedPlan, 'a jóváhagyott terv feldolgozás után törlődik');

    // A terv üzenet utáni automatikus cím: nem üres.
    assert.ok(c3.title && c3.title.length > 0, 'a beszélgetésnek címe van');

    console.log('OK – Terv mód önteszt: döntés, tervkészítés, jóváhagyás, módosítás, ' + planMsg.plan.steps.length + ' lépéses demó terv.');
  } catch (err) {
    console.error('Terv mód önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
