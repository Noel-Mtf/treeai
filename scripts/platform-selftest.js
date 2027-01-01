'use strict';
/* Platformfüggő részek öntesztje: kisállat ablaka, tálcára igazítás, képernyővezérlés backendje. */
const assert = require('assert');
const platform = require('../src/main/platform');

// Kisállat ablaka: átlátszó, keret nélküli, mindig felül, a tálcán nem látszik – minden platformon.
for (const p of ['win32', 'linux', 'darwin']) {
  const pet = platform.petWindowOptions({ platform: p, size: 140, x: 10, y: 20 });
  assert.strictEqual(pet.transparent, true, `${p}: átlátszó`);
  assert.strictEqual(pet.frame, false, `${p}: keret nélkül`);
  assert.strictEqual(pet.alwaysOnTop, true, `${p}: mindig felül`);
  assert.strictEqual(pet.skipTaskbar, true, `${p}: nincs a tálcán`);
  assert.strictEqual(pet.width, 140); assert.strictEqual(pet.height, 140);
  assert.strictEqual(pet.backgroundColor, '#00000000', `${p}: teljesen átlátszó háttér`);
  assert.strictEqual(pet.hasShadow, false);
}
// Windows-specifikus: vastag keret nélkül (nincs Aero árnyék és átméretezés), a 'screen-saver' réteg a tálca fölött marad.
const winPet = platform.petWindowOptions({ platform: 'win32' });
assert.strictEqual(winPet.thickFrame, false);
assert.strictEqual(platform.alwaysOnTopLevel('win32'), 'screen-saver');
assert.strictEqual(platform.alwaysOnTopLevel('linux'), 'floating');
assert.strictEqual(platform.useAllWorkspaces('win32'), false);
assert.strictEqual(platform.useAllWorkspaces('linux'), true);

// Quick Chat ablak: keret nélküli, a tálcán nem látszik, amíg le nem húzzák.
const q = platform.quickWindowOptions({ platform: 'win32' });
assert.strictEqual(q.frame, false); assert.strictEqual(q.skipTaskbar, true); assert.strictEqual(q.resizable, true);
assert.strictEqual(q.minimizable, true); assert.strictEqual(q.width, 400);

// Kisállat lehelyezése: az alsó szélhez közel a tálcára ül, a bal szélhez tapad, a munkaterületen belül marad.
const wa = { x: 0, y: 0, width: 1920, height: 1040 };
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: 500, y: 915, width: 120, height: 120 }, workArea: wa }), { x: 500, y: 920 });
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: -30, y: 300, width: 120, height: 120 }, workArea: wa }), { x: 8, y: 300 });
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: 1850, y: 300, width: 120, height: 120 }, workArea: wa }), { x: 1792, y: 300 });
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: -50, y: -40, width: 120, height: 120 }, workArea: wa }), { x: 8, y: 0 });
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: 5000, y: 5000, width: 120, height: 120 }, workArea: wa }), { x: 1792, y: 920 });
// Másodlagos kijelző (eltolt munkaterület)
assert.deepStrictEqual(platform.settlePetBounds({ bounds: { x: 2000, y: 1100, width: 120, height: 120 }, workArea: { x: 1920, y: 0, width: 1280, height: 1024 } }), { x: 2000, y: 904 });

// Tálcára húzás: az alsó szél 8 px-en belül (Windows) összecsuklik; távolabb nem.
assert.strictEqual(platform.taskbarSnap({ bounds: { x: 0, y: 414, width: 400, height: 620 }, workArea: wa, platform: 'win32' }).snap, true);
assert.strictEqual(platform.taskbarSnap({ bounds: { x: 0, y: 380, width: 400, height: 620 }, workArea: wa, platform: 'win32' }).snap, false);
assert.strictEqual(platform.taskbarSnap({ bounds: { x: 0, y: 400, width: 400, height: 620 }, workArea: wa, platform: 'linux' }).snap, false);
assert.strictEqual(platform.taskbarSnap({ bounds: { x: 0, y: 418, width: 400, height: 620 }, workArea: wa, platform: 'linux' }).snap, true);
const plan = platform.quickMinimizePlan('win32');
assert.strictEqual(plan.showInTaskbar, true); assert.strictEqual(plan.minimize, true);

// Képernyővezérlés backendje
const win = platform.screenBackend({ platform: 'win32' });
assert.strictEqual(win.kind, 'powershell'); assert.strictEqual(win.available, true);
const linXd = platform.screenBackend({ platform: 'linux', hasXdotool: true });
assert.strictEqual(linXd.kind, 'xdotool'); assert.strictEqual(linXd.available, true);
const linNo = platform.screenBackend({ platform: 'linux', hasXdotool: false });
assert.strictEqual(linNo.available, false); assert.ok(/xdotool/.test(linNo.error));
const mac = platform.screenBackend({ platform: 'darwin' });
assert.strictEqual(mac.available, false); assert.ok(mac.error.length > 10);
assert.strictEqual(platform.screenshotBackend().available, true);
assert.strictEqual(platform.platformLabel('win32'), 'Windows');

console.log('Platform önteszt OK – kisállat ablaka (átlátszó, keret nélküli, Windows réteg), tálcára igazítás és kicsinyítés, képernyővezérlés backendje (Windows PowerShell, Linux xdotool).');
