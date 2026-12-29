'use strict';
/*
 * TreeAI Bot önteszt – a kisállat viselkedésének állapotgépe (petbrain.js) és a
 * platformréteg tiszta függvényei (petplatform.js), Electron nélkül.
 */
const assert = require('assert');
const { PetBrain, DEFAULTS } = require('../src/main/petbrain');
const pp = require('../src/main/petplatform');

const WA = { x: 0, y: 0, width: 1920, height: 1040 };
const DISP = { x: 0, y: 0, width: 1920, height: 1080 };
const LEDGE = 1040 - 120; // 920
const mk = (cfg) => new PetBrain({ config: { ...(cfg || {}) }, size: 120, workArea: WA, display: DISP, x: 1800, y: LEDGE, random: () => 0.5 });
const has = (out, type, pred) => out.some((c) => c.type === type && (!pred || pred(c)));
const target = (over) => Object.assign({ id: 't1', kind: 'text', label: 'Hello world', x: 400, y: 300, w: 200, h: 20 }, over || {});

/* 1. Unatkozó ugrás: felrepül, odébb száll, vissza a helyére. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const out = b.tick(25000, { pos: { x: 1800, y: LEDGE }, cursor: { x: 5, y: 5 }, idleSec: 0 });
  assert.ok(has(out, 'pose', (c) => c.pose === 'fly'), 'ugrás: repülő póz');
  const hop = out.find((c) => c.type === 'flyTo');
  assert.ok(hop && hop.kind === 'hop', 'ugrás: hop repülés');
  assert.strictEqual(hop.x, 1800 - DEFAULTS.hopDistPx, 'az ugrás oldalra megy (jobbra áll, balra ugrik)');
  assert.strictEqual(hop.y, LEDGE);
  assert.strictEqual(b.state, 'hop');
  const a1 = b.arrived(25100);
  assert.ok(has(a1, 'pose', (c) => c.pose === 'happy'), 'az első ugrás után boldog póz');
  assert.strictEqual(b.state, 'hop');
  assert.deepStrictEqual(b.tick(25100 + DEFAULTS.hopPauseMs - 1, { pos: { x: hop.x, y: LEDGE } }), [], 'a két ugrás között szünet');
  const out2 = b.tick(25100 + DEFAULTS.hopPauseMs, { pos: { x: hop.x, y: LEDGE } });
  const hop2 = out2.find((c) => c.type === 'flyTo');
  assert.ok(hop2 && hop2.kind === 'hop' && hop2.x === 1800 && hop2.y === LEDGE, 'vissza az eredeti helyére');
  const a2 = b.arrived(25300);
  assert.strictEqual(b.state, 'taskbar', 'a második ugrás után a tálcán áll');
  assert.ok(has(a2, 'pose', (c) => c.pose === 'happy'));
  const out3 = b.tick(25300 + 950, { pos: { x: 1800, y: LEDGE }, cursor: { x: 5, y: 5 } });
  assert.ok(has(out3, 'pose', (c) => c.pose === 'stand'), 'kis idő után visszatér a semleges állásba');
  assert.ok(b.boredUntil >= 25300 + DEFAULTS.boredMinMs, 'az unalom-időzítő újraindul');
}

/* 2. A tálcán állva 30 mp tétlenség után leszáll egy szövegre. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const t = target();
  const out = b.tick(6000, { pos: { x: 1800, y: LEDGE }, cursor: { x: 5, y: 5 }, idleSec: 30, targets: [t] });
  const fly = out.find((c) => c.type === 'flyTo');
  assert.ok(fly && fly.kind === 'target' && fly.targetId === 't1', 'célpontra repül');
  assert.strictEqual(b.state, 'fly');
  const want = b.landingPos(t, b.fx);
  assert.strictEqual(fly.x, want.x); assert.strictEqual(fly.y, want.y);
  const arr = b.arrived(6800);
  assert.ok(has(arr, 'landed', (c) => c.on === 'target'), 'leszállt a célpontra');
  assert.strictEqual(b.state, 'roam');
  assert.strictEqual(b.pose, 'stand');
  // kevés tétlenség: nem repül el
  const b2 = mk();
  b2.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const o2 = b2.tick(6000, { pos: { x: 1800, y: LEDGE }, cursor: { x: 5, y: 5 }, idleSec: 29, targets: [t] });
  assert.ok(!o2.some((c) => c.type === 'flyTo'), '29 mp tétlenségnél még nem indul');
  assert.strictEqual(b2.state, 'taskbar');
}

/* 3. Sokáig egy helyen: másik célpontra vált, ha nincs más, visszamegy a tálcára. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const t1 = target(); const t2 = target({ id: 't2', label: 'Másik sor', x: 800, y: 500, w: 180, h: 22 });
  b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [t1, t2] });
  b.arrived(6800);
  assert.strictEqual(b.state, 'roam');
  const firstId = b.target.id;
  assert.ok(firstId === 't1' || firstId === 't2', 'leszállt az egyik célpontra');
  const out = b.tick(6800 + DEFAULTS.dwellMs, { pos: b.pos, targets: [t1, t2] });
  const fly = out.find((c) => c.type === 'flyTo');
  assert.ok(fly && fly.kind === 'target' && fly.targetId !== firstId, '30 mp után másik célpontra száll');
  // ha nincs másik: tálcára
  const b3 = mk();
  b3.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b3.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [t1] });
  b3.arrived(6800);
  const o3 = b3.tick(6800 + DEFAULTS.dwellMs, { pos: b3.pos, targets: [t1] });
  const f3 = o3.find((c) => c.type === 'flyTo');
  assert.ok(f3 && f3.kind === 'taskbar', 'egyetlen célpontnál visszarepül a tálcára');
}

/* 4. A célpont eltűnik: 0,5 mp állás, felnéz és megijed, zuhan, majd repül a tálcára. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [target()] });
  b.arrived(6800);
  const o1 = b.tick(7000, { pos: b.pos, targets: [] });
  assert.deepStrictEqual(o1, []);
  assert.strictEqual(b.state, 'missing');
  const o2 = b.tick(7000 + DEFAULTS.missingDelayMs - 1, { pos: b.pos, targets: [] });
  assert.deepStrictEqual(o2, [], '0,5 mp-ig még ugyanúgy áll');
  const o3 = b.tick(7000 + DEFAULTS.missingDelayMs, { pos: b.pos, targets: [] });
  assert.ok(has(o3, 'scared'), 'felnéz és megijed');
  assert.ok(has(o3, 'pose', (c) => c.pose === 'scared'));
  assert.strictEqual(b.state, 'scared');
  const o4 = b.tick(7000 + DEFAULTS.missingDelayMs + DEFAULTS.scaredMs, { pos: b.pos, targets: [] });
  const fall = o4.find((c) => c.type === 'fallTo');
  assert.ok(fall && has(o4, 'pose', (c) => c.pose === 'fall'), 'zuhan');
  assert.strictEqual(fall.toTaskbar, false, 'messze a tálcától: csak egy kicsit zuhan');
  assert.strictEqual(fall.y, b.pos.y + DEFAULTS.fallMaxPx);
  assert.strictEqual(b.state, 'fall');
  const l1 = b.landed(9000, { onTaskbar: false });
  const f1 = l1.find((c) => c.type === 'flyTo');
  assert.ok(f1 && f1.kind === 'taskbar', 'zuhanás közben felrepül és a tálcára áll');
  assert.strictEqual(b.state, 'fly');
  // rövid zuhanás: eléri a tálcát -> meglepődik, majd odébb száll
  const b2 = mk();
  b2.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b2.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [target({ y: 990 })] });
  b2.arrived(6800);
  assert.ok(b2.pos.y > LEDGE - DEFAULTS.fallMaxPx, 'közel van a tálcához');
  b2.tick(7000, { pos: b2.pos, targets: [] });
  const o5 = b2.tick(7000 + DEFAULTS.missingDelayMs, { pos: b2.pos, targets: [] });
  assert.ok(has(o5, 'scared'));
  const o6 = b2.tick(7000 + DEFAULTS.missingDelayMs + DEFAULTS.scaredMs, { pos: b2.pos, targets: [] });
  const fall2 = o6.find((c) => c.type === 'fallTo');
  assert.ok(fall2 && fall2.toTaskbar === true, 'rövid zuhanásnál eléri a tálcát');
  const l2 = b2.landed(8000, { onTaskbar: true });
  assert.ok(has(l2, 'pose', (c) => c.pose === 'surprised'), 'meglepődve körülnéz');
  assert.ok(has(l2, 'landed', (c) => c.on === 'taskbar-short'));
  assert.strictEqual(b2.state, 'surprised');
  const o7 = b2.tick(8000 + DEFAULTS.surpriseMs, { pos: b2.pos });
  const hop = o7.find((c) => c.type === 'flyTo');
  assert.ok(hop && hop.kind === 'hop', 'majd kicsit odébb száll a tálcán');
}

/* 5. A célpont elmozdul (görgetés): vele megy, 2 mp után a tálcára repül. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [target()] });
  b.arrived(6800);
  const p0 = { x: b.pos.x, y: b.pos.y };
  const moved = target({ y: 260 });
  const o1 = b.tick(7000, { pos: b.pos, targets: [moved] });
  const f = o1.find((c) => c.type === 'followTo');
  assert.ok(f && f.x === p0.x && f.y === p0.y - 40, 'a célponttal együtt mozog');
  assert.strictEqual(b.pos.y, p0.y - 40);
  assert.strictEqual(b.followUntil, 9000);
  const o2 = b.tick(8000, { pos: b.pos, targets: [moved] });
  assert.deepStrictEqual(o2, [], 'mozgás nélkül még rajta marad');
  const o3 = b.tick(9000, { pos: b.pos, targets: [moved] });
  const f3 = o3.find((c) => c.type === 'flyTo');
  assert.ok(f3 && f3.kind === 'taskbar', '2 mp után repül a tálcára');
  assert.strictEqual(b.state, 'fly');
}

/* 6. Lefelé görgetés: a madár feje eléri a képernyő tetejét -> fejbe verés, csillagok, majd tálca. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const t = target({ y: 20, h: 20 }); // landingPos y = 20+20+2-114 = -72 -> a tetejére
  b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [t] });
  b.arrived(6800);
  const top = b.pos.y;
  assert.ok(top >= 0 && top < 20, 'a képernyő teteje közelében áll');
  // lefelé görgetnek: a célpont felfelé mozdul, a madár feljebb kerülne, mint a képernyő teteje
  const o = b.tick(7000, { pos: b.pos, targets: [target({ y: -10, h: 20 })] });
  assert.ok(has(o, 'bump'), 'fejbe verés');
  assert.ok(has(o, 'pose', (c) => c.pose === 'bump'));
  assert.strictEqual(b.state, 'bump');
  assert.strictEqual(b.pos.y, 2, 'a képernyő tetején marad');
  const o2 = b.tick(7000 + DEFAULTS.bumpMs - 1, { pos: b.pos });
  assert.ok(!o2.some((c) => c.type === 'flyTo'), 'a csillagok 1,5 mp-ig köröznek');
  const o3 = b.tick(7000 + DEFAULTS.bumpMs, { pos: b.pos });
  const f = o3.find((c) => c.type === 'flyTo');
  assert.ok(f && f.kind === 'taskbar', 'majd le repül a tálcára');
}

/* 7. Felfelé görgetés: a tálcában megakad -> körülnéz, odébb száll. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 30, targets: [target({ y: 860 })] });
  b.arrived(6800);
  const o = b.tick(7000, { pos: b.pos, targets: [target({ y: 860 + 300 })] });
  assert.ok(has(o, 'followTo'), 'a tálca pereméig megy vele');
  assert.strictEqual(b.state, 'stuck');
  assert.ok(has(o, 'pose', (c) => c.pose === 'look'), 'körülnéz');
  assert.strictEqual(b.pos.y, LEDGE);
  const o2 = b.tick(7000 + DEFAULTS.stuckMs, { pos: b.pos });
  const hop = o2.find((c) => c.type === 'flyTo');
  assert.ok(hop && hop.kind === 'hop', 'majd kicsit odébb száll a tálcán');
  assert.strictEqual(b.state, 'hop');
}

/* 8. Húzás: húzás közben nincs mozgás; a tálcán elengedve ott áll, levegőben 450 ms után visszarepül. */
{
  const b = mk();
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b.dragStart(2000);
  assert.strictEqual(b.state, 'drag');
  assert.deepStrictEqual(b.tick(2100, { pos: { x: 300, y: 300 } }), [], 'húzás közben nem mozog magától');
  const e1 = b.dragEnd(2500, { pos: { x: 300, y: 300 }, onTaskbar: false });
  assert.ok(has(e1, 'pose', (c) => c.pose === 'stand'));
  assert.strictEqual(b.state, 'hoverback');
  assert.deepStrictEqual(b.tick(2500 + DEFAULTS.hoverBackMs - 1, { pos: { x: 300, y: 300 } }), []);
  const o = b.tick(2500 + DEFAULTS.hoverBackMs, { pos: { x: 300, y: 300 } });
  const f = o.find((c) => c.type === 'flyTo');
  assert.ok(f && f.kind === 'taskbar' && f.x === 300 && f.y === LEDGE, 'levegőben elengedve a tálcára repül');
  // a tálcára letéve ott marad
  const b2 = mk();
  b2.enterTaskbar(1000, { x: 1800, y: LEDGE });
  b2.dragStart(2000);
  b2.dragEnd(2500, { pos: { x: 600, y: LEDGE + 30 }, onTaskbar: true });
  assert.strictEqual(b2.state, 'taskbar');
  assert.strictEqual(b2.pos.y, LEDGE, 'a tálca peremére igazítva');
  assert.strictEqual(b2.pos.x, 600);
  assert.ok(b2.boredUntil >= 2500 + DEFAULTS.boredMinMs);
}

/* 9. Csak húzásra mód (live:false): semmilyen parancs nem jön. */
{
  const b = mk({ live: false });
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const o = b.tick(999999, { pos: { x: 1800, y: LEDGE }, idleSec: 999, targets: [target()] });
  assert.deepStrictEqual(o, [], 'csak húzásra módban nincs önálló mozgás');
  assert.strictEqual(b.state, 'taskbar');
}

/* 10. roam:false: nem száll át szövegekre, de az unatkozó ugrás megvan. */
{
  const b = mk({ roam: false });
  b.enterTaskbar(1000, { x: 1800, y: LEDGE });
  const o = b.tick(6000, { pos: { x: 1800, y: LEDGE }, idleSec: 120, targets: [target()] });
  assert.ok(!o.some((c) => c.type === 'flyTo'), 'roam kikapcsolva nincs célpontra repülés');
  const o2 = b.tick(25000, { pos: { x: 1800, y: LEDGE }, cursor: { x: 5, y: 5 } });
  assert.ok(o2.some((c) => c.type === 'flyTo' && c.kind === 'hop'), 'az unatkozó ugrás ilyenkor is van');
}

/* 11. Célpont szűrése és a leszállási pont. */
{
  const b = mk();
  b.pos = { x: 1800, y: LEDGE };
  assert.strictEqual(b.isValidTarget(target()), true);
  assert.strictEqual(b.isValidTarget(target({ w: 5 })), false, 'túl kicsi');
  assert.strictEqual(b.isValidTarget(target({ h: 400 })), false, 'túl magas');
  assert.strictEqual(b.isValidTarget(target({ y: 1030, h: 20 })), false, 'a tálca sávjában van');
  assert.strictEqual(b.isValidTarget(target({ x: 1850, y: 960, w: 40, h: 20 })), false, 'a kisállat saját helye');
  assert.strictEqual(b.isValidTarget(target({ kind: 'text', label: 'x' })), false, 'egy betűs szöveg');
  assert.strictEqual(b.isValidTarget(null), false);
  b.targets = [target(), target({ id: 't2', x: 900, y: 600 }), target({ id: 't3', w: 2 })];
  assert.strictEqual(b.pickTarget(null).id !== 't3', true);
  assert.strictEqual(b.pickTarget('t1').id, 't2', 'a kizárt célpont nem választható');
  const lp = b.landingPos(target({ x: 1900, w: 100, h: 20 }), 0.5);
  assert.ok(lp.x <= b.maxX() && lp.x >= b.minX(), 'a leszállási pont a munkaterületen belül');
  const lp2 = b.landingPos(target({ x: 0, y: 1000, w: 100, h: 20 }), 0.1);
  assert.ok(lp2.y <= LEDGE && lp2.y >= DISP.y);
  assert.strictEqual(b.ledgeY(), LEDGE);
  b.configure({ size: 200 });
  assert.strictEqual(b.ledgeY(), 1040 - 200, 'nagyobb méret -> feljebb van a tálca pereme');
}

/* 12. A platformréteg tiszta függvényei. */
{
  assert.deepStrictEqual(pp.taskbarLedge({ workArea: WA, size: 120 }), { y: 920, edge: 'bottom' });
  const w = pp.screenReaderBackend({ platform: 'win32' });
  assert.strictEqual(w.kind, 'uia'); assert.strictEqual(w.available, true); assert.ok(/UI Automation/.test(w.label));
  const l = pp.screenReaderBackend({ platform: 'linux', ocrAvailable: true });
  assert.strictEqual(l.kind, 'ocr'); assert.strictEqual(l.available, true);
  const n = pp.screenReaderBackend({ platform: 'linux', ocrAvailable: false });
  assert.strictEqual(n.kind, 'none'); assert.strictEqual(n.available, false);

  const uia = pp.parseUiaJson(JSON.stringify([
    { k: 'text', n: '  Helló   világ ', x: 10, y: 20, w: 100, h: 20 },
    { k: 'button', n: 'Mentés', x: 200, y: 300, w: 80, h: 30 },
    { k: 'text', n: 'Helló világ', x: 10, y: 60, w: 100, h: 20 },
    { k: 'text', n: '', x: 0, y: 0, w: 10, h: 10 },
    { k: 'text', n: 'Rossz', x: 'a', y: 0, w: 10, h: 10 }
  ]));
  assert.strictEqual(uia.length, 3, 'az üres és hibás elemek kimaradnak');
  assert.strictEqual(uia[0].id, 'uia:text:Helló világ#1');
  assert.strictEqual(uia[1].id, 'uia:button:Mentés#1');
  assert.strictEqual(uia[2].id, 'uia:text:Helló világ#2', 'az ismétlődő felirat sorszámot kap');
  assert.strictEqual(uia[1].kind, 'button');
  assert.deepStrictEqual(pp.parseUiaJson('nem json'), []);
  assert.deepStrictEqual(pp.parseUiaJson(''), []);

  const ocr = pp.parseOcrBlocks({ blocks: [{ paragraphs: [{ lines: [
    { text: '  Első   sor ', bbox: { x0: 100, y0: 50, x1: 300, y1: 70 }, confidence: 88 },
    { text: 'Gyenge', bbox: { x0: 100, y0: 90, x1: 200, y1: 110 }, confidence: 30 },
    { text: 'x', bbox: { x0: 10, y0: 10, x1: 20, y1: 20 }, confidence: 99 },
    { text: 'Első sor', bbox: { x0: 100, y0: 150, x1: 300, y1: 170 }, confidence: 90 }
  ] }] }] }, { offsetX: 0, offsetY: 40, scaleX: 0.5, scaleY: 0.5 });
  assert.strictEqual(ocr.length, 2, 'a gyenge és az egy betűs sor kimarad');
  assert.strictEqual(ocr[0].label, 'Első sor');
  assert.deepStrictEqual({ x: ocr[0].x, y: ocr[0].y, w: ocr[0].w, h: ocr[0].h }, { x: 50, y: 65, w: 100, h: 10 });
  assert.strictEqual(ocr[0].kind, 'text');
  assert.strictEqual(ocr[1].id, 'ocr:Első sor#2');
  assert.deepStrictEqual(pp.parseOcrBlocks(null), []);

  assert.deepStrictEqual(pp.toDipRect({ x: 150, y: 300, w: 150, h: 60 }, { scaleFactor: 1.5 }), { x: 100, y: 200, w: 100, h: 40 });
  const dip = pp.toDipRect({ x: 100, y: 100, w: 50, h: 20 }, { scaleFactor: 2, screenToDip: (p) => ({ x: p.x - 20, y: p.y - 10 }) });
  assert.deepStrictEqual(dip, { x: 80, y: 90, w: 50, h: 20 }, 'a Windows screenToDipPoint út');
  const script = pp.UIA_SCRIPT;
  for (const key of ['UIAutomationClient', 'OrCondition', 'FindAll', 'BoundingRectangle', 'ConvertTo-Json', 'IsOffscreen']) {
    assert.ok(script.includes(key), `a UIA szkript tartalmazza: ${key}`);
  }
  const st = pp.status({ platform: 'win32' });
  assert.strictEqual(st.ok, true); assert.strictEqual(st.backend.kind, 'uia'); assert.strictEqual(st.platformLabel, 'Windows');
}

console.log('TreeAI Bot önteszt OK – állapotgép (tálca, unatkozó ugrás, célpontra szállás, görgetés, fejbe verés, megakadás, ijedés/zuhanás, húzás, módok) és platformréteg (tálca pereme, UI Automation, OCR, DIP).');
