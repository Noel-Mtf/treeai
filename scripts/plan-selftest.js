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
