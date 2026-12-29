'use strict';
/* 0.3.1 – Havi költségkeret önteszt: havi bontás, kihasználtság, 80% / 100% jelzés,
 * értesítés havonta csak egyszer, limit módosításra a jelzések nullázódnak. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-budget-test-'));
process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
const config = require('../src/main/config');
const store = require('../src/main/store');
const budget = require('../src/main/budget');

(async () => {
  try {
    config.initPaths(path.join(tmp, 'userData'));
    store.initStore();

    /* ---------- Segédfüggvények ---------- */
    assert.strictEqual(budget.monthKey(new Date(2026, 11, 29)), '2026-12');
    assert.strictEqual(budget.monthKey(new Date(2027, 0, 5)), '2027-01');
    assert.strictEqual(budget.monthKey('nem dátum'), '');
    assert.strictEqual(budget.monthLabel('2026-12'), '2026. december');
    assert.strictEqual(budget.monthLabel('2027-01'), '2027. január');
    assert.strictEqual(budget.monthLabel('hibás'), 'hibás');
    assert.strictEqual(budget.fmtUsd(1.5), '$1,50');
    assert.strictEqual(budget.fmtUsd(null), '$0,00');

    /* ---------- Summarize: havi bontás ---------- */
    const nov = new Date(2026, 10, 12, 10, 0).toISOString();
    const dec = new Date(2026, 11, 20, 10, 0).toISOString();
    const convs = [
      { id: 'c1', createdAt: nov, updatedAt: dec, messages: [
        { id: 'm1', role: 'user', content: 'Szia', createdAt: nov },
        { id: 'm2', role: 'assistant', content: 'Szia!', createdAt: nov, usage: { input: 1000, output: 500, costUsd: 0.25 } },
        { id: 'm3', role: 'assistant', content: 'Kész.', createdAt: dec, usage: { input: 2000, output: 1000, costUsd: 0.5 } }
      ] },
      { id: 'c2', createdAt: dec, updatedAt: dec, messages: [
        { id: 'm4', role: 'assistant', content: 'Ismeretlen árú modell válasza', createdAt: dec, usage: { input: 300, output: 100 } }
      ] }
    ];
    const s1 = budget.summarize(convs, new Date(2026, 11, 29), 0);
    assert.strictEqual(s1.month, '2026-12');
    assert.strictEqual(s1.monthLabel, '2026. december');
    assert.strictEqual(s1.byMonth.length, 2, 'két hónap bontása');
    assert.strictEqual(s1.byMonth[0].month, '2026-12', 'a legfrissebb hónap elöl');
    assert.strictEqual(s1.byMonth[0].usd, 0.5);
    assert.strictEqual(s1.byMonth[0].messages, 2);
    assert.strictEqual(s1.byMonth[0].unknownPrice, 1, 'az ár nélküli válasz külön számolva');
    assert.strictEqual(s1.byMonth[0].tokens, 3400);
    assert.strictEqual(s1.byMonth[1].month, '2026-11');
    assert.strictEqual(s1.byMonth[1].usd, 0.25);
    assert.strictEqual(s1.spentUsd, 0.5, 'a mostani hónap költése');
    assert.strictEqual(s1.limitUsd, 0);
    assert.strictEqual(s1.level, 'none', 'limit nélkül nincs szintjelzés');
    assert.strictEqual(s1.pct, 0);
    assert.strictEqual(s1.remainingUsd, null);

    /* ---------- Kihasználtság: 79% ok, 80% warn, 100% over ---------- */
    const withCost = (usd) => [{ id: 'cx', createdAt: dec, updatedAt: dec, messages: [{ id: 'mx', role: 'assistant', content: 'x', createdAt: dec, usage: { input: 10, output: 10, costUsd: usd } }] }];
    const now = new Date(2026, 11, 29);
    let s = budget.summarize(withCost(0.79), now, 1);
    assert.strictEqual(s.pct, 79);
    assert.strictEqual(s.level, 'ok');
    s = budget.summarize(withCost(0.8), now, 1);
    assert.strictEqual(s.pct, 80);
    assert.strictEqual(s.level, 'warn');
    assert.ok(Math.abs(s.remainingUsd - 0.2) < 1e-9);
    s = budget.summarize(withCost(1), now, 1);
    assert.strictEqual(s.level, 'over');
    assert.strictEqual(s.remainingUsd, 0, 'túllépésnél a maradék 0');
    s = budget.summarize(withCost(2.5), now, 2);
    assert.strictEqual(s.pct, 125);
    assert.strictEqual(s.level, 'over');

    /* ---------- check(): egyszeri értesítés 80%-nál és 100%-nál ---------- */
    const notes = [];
    const emits = [];
    budget.init({ emit: (ch, p) => emits.push({ ch, p }), notify: (n) => notes.push(n) });

    const conv = store.createConversation({ ownerType: 'agent', ownerId: 'bit', title: 'Költség teszt' });
    conv.messages.push({ id: store.uid('msg'), role: 'assistant', content: 'Válasz', createdAt: now.toISOString(), usage: { input: 100, output: 50, costUsd: 0.85 } });
    store.saveConversation(conv);
    store.updateSettings({ budget: { monthlyLimitUsd: 1 } });

    let r = budget.check(now);
    assert.strictEqual(r.warnings.length, 1, '80%-nál egy figyelmeztetés');
    assert.strictEqual(r.warnings[0].level, 'warn');
    assert.ok(r.warnings[0].title.includes('80%'), 'a figyelmeztetés címe: ' + r.warnings[0].title);
    assert.strictEqual(notes.length, 1, 'egy értesítés ment ki');
    assert.strictEqual(notes[0].kind, 'budget');
    assert.strictEqual(emits.length, 1, 'egy budget:changed esemény ment ki');
    assert.strictEqual(emits[0].ch, 'budget:changed');
    assert.strictEqual(emits[0].p.warning.level, 'warn');
    assert.ok(store.getSettings().budget.warned.w80 === true && store.getSettings().budget.warned.w100 === false, 'a warned állapot mentődött');

    r = budget.check(now);
    assert.strictEqual(r.warnings.length, 0, 'ugyanabban a hónapban nem szól újra 80%-nál');
    assert.strictEqual(notes.length, 1);
    assert.strictEqual(emits.length, 1);

    // Újabb költség: 100% fölé → over jelzés (a 80%-os már jelzett).
    conv.messages.push({ id: store.uid('msg'), role: 'assistant', content: 'Még egy válasz', createdAt: now.toISOString(), usage: { input: 100, output: 50, costUsd: 0.3 } });
    store.saveConversation(conv);
    r = budget.check(now);
    assert.strictEqual(r.warnings.length, 1, '100%-nál figyelmeztetés');
    assert.strictEqual(r.warnings[0].level, 'over');
    assert.ok(r.warnings[0].title.includes('100%'), 'a figyelmeztetés címe: ' + r.warnings[0].title);
    assert.strictEqual(notes.length, 2);
    assert.strictEqual(notes[1].kind, 'budget');
    assert.strictEqual(store.getSettings().budget.warned.w100, true);
    r = budget.check(now);
    assert.strictEqual(r.warnings.length, 0, 'a 100%-nál is csak egyszer szól');
    assert.strictEqual(notes.length, 2);

    // A limit módosítása nullázza a jelzéseket → új limitnél újra szól.
    store.updateSettings({ budget: { monthlyLimitUsd: 1.2 } });
    const w = store.getSettings().budget.warned;
    assert.ok(w.w80 === false && w.w100 === false, 'limit módosításra a jelzések nullázódtak: ' + JSON.stringify(w));
    r = budget.check(now);
    assert.strictEqual(r.status.level, 'warn', '1,15 / 1,2 = 96% → warn');
    assert.strictEqual(r.warnings.length, 1, 'az új limitnél újra jelez');

    // Limit nélkül (0) nincs figyelmeztetés.
    store.updateSettings({ budget: { monthlyLimitUsd: 0 } });
    r = budget.check(now);
    assert.strictEqual(r.warnings.length, 0);
    assert.strictEqual(r.status.level, 'none');

    // Rossz értékek szanálása.
    store.updateSettings({ budget: { monthlyLimitUsd: -5 } });
    assert.strictEqual(store.getSettings().budget.monthlyLimitUsd, 0);
    store.updateSettings({ budget: { monthlyLimitUsd: 12.345 } });
    assert.strictEqual(store.getSettings().budget.monthlyLimitUsd, 12.35, 'két tizedesre kerekítve');
    store.updateSettings({ budget: { monthlyLimitUsd: 'sok' } });
    assert.strictEqual(store.getSettings().budget.monthlyLimitUsd, 0);

    // Az alapértelmezések.
    const def = store.defaultSettings ? store.defaultSettings() : null;
    if (def) assert.ok(def.budget && def.budget.monthlyLimitUsd === 0 && def.budget.warned && def.notifications.enabled === true && def.notifications.sound === true, 'alapértelmezett beállítások');

    console.log('OK – Havi költségkeret önteszt: havi bontás, kihasználtság, 80%/100% jelzés, egyszeri értesítés.');
  } catch (err) {
    console.error('Havi költségkeret önteszt HIBA:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
