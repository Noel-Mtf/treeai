'use strict';
/* Automatikus frissítés önteszt: fejlesztői mód üzenete és a teljes ellenőrzés–letöltés–telepítés folyamat utánzat backenddel. */
const { EventEmitter } = require('events');
const assert = require('assert');
const updater = require('../src/main/updater');

class FakeUpdater extends EventEmitter {
  constructor() { super(); this.calls = []; this.failCheck = false; this.feed = null; }
  setFeedURL(o) { this.calls.push('feed'); this.feed = o; }
  async checkForUpdates() {
    this.calls.push('check');
    this.emit('checking-for-update');
    if (this.failCheck) { const e = new Error('hálózati hiba a tesztben'); this.emit('error', e); throw e; }
    this.emit('update-available', { version: '0.2.0' });
  }
  async downloadUpdate() {
    this.calls.push('download');
    this.emit('download-progress', { percent: 42.4 });
    this.emit('download-progress', { percent: 100 });
    this.emit('update-downloaded', { version: '0.2.0' });
  }
  quitAndInstall() { this.calls.push('install'); }
}

(async () => {
  const events = [];
  const emit = (channel, payload) => events.push({ channel, payload });
  let settings = { update: { auto: true, feedUrl: '' } };

  // 1) Fejlesztői (csomagolatlan) mód: érthető magyar üzenet, nem próbálkozik
  updater._reset();
  updater.init({ app: { isPackaged: false, getVersion: () => '0.1.0' }, emit, getSettings: () => settings });
  const dev = await updater.check({ manual: true });
  assert.strictEqual(dev.ok, false);
  assert.strictEqual(dev.state, 'dev');
  assert.ok(/Fejlesztői \(csomagolatlan\) módban/.test(dev.message), 'fejlesztői üzenet');
  assert.strictEqual(dev.packaged, false);
  assert.strictEqual(dev.currentVersion, '0.1.0');
  assert.strictEqual(updater.publicStatus().state, 'dev');
  const devDl = await updater.download();
  assert.strictEqual(devDl.ok, false); assert.strictEqual(devDl.state, 'dev');
  const devInst = updater.install();
  assert.strictEqual(devInst.ok, false);
  const skipped = await updater.autoCheck();
  assert.strictEqual(skipped.skipped, true, 'csomagolatlan appban nincs automatikus ellenőrzés');

  // 2) Csomagolt app, utánzat backenddel: ellenőrzés → elérhető → letöltés → telepítés
  updater._reset();
  const fake = new FakeUpdater();
  settings = { update: { auto: true, autoDownload: false, feedUrl: 'https://pelda.hu/treeai/updates' } };
  updater.init({ app: { isPackaged: true, getVersion: () => '0.1.0' }, emit, getSettings: () => settings, autoUpdater: fake });
  const st0 = updater.publicStatus();
  assert.strictEqual(st0.enabled, true); assert.strictEqual(st0.feedUrl, 'https://pelda.hu/treeai/updates'); assert.strictEqual(st0.auto, true);
  assert.strictEqual(st0.autoDownload, false); assert.strictEqual(st0.feedConfigured, true);
  assert.strictEqual(updater.feedUrlFor(), 'https://pelda.hu/treeai/updates');
  // Az egyéni URL generic (általános HTTP) kiszolgálóként megy át az electron-updaternek
  assert.strictEqual(st0.feedProvider, 'generic');
  assert.strictEqual(st0.customFeedUrl, 'https://pelda.hu/treeai/updates');
  assert.deepStrictEqual(updater.feedOptionsFor(), { provider: 'generic', url: 'https://pelda.hu/treeai/updates' });

  const chk = await updater.check({ manual: true });
  assert.deepStrictEqual(fake.feed, { provider: 'generic', url: 'https://pelda.hu/treeai/updates' }, 'az egyéni URL generic providerként kerül a frissítőnek');
  assert.strictEqual(chk.ok, true);
  assert.strictEqual(chk.state, 'available');
  assert.strictEqual(chk.version, '0.2.0');
  assert.ok(/Új verzió érhető el: 0\.2\.0/.test(chk.message));
  assert.ok(events.some((e) => e.channel === 'update:status' && e.payload.state === 'available'), 'esemény: elérhető');
  assert.ok(events.some((e) => e.channel === 'update:status' && e.payload.state === 'checking'), 'esemény: keresés');

  // Letöltés előtt a telepítés még nem megy
  const early = updater.install();
  assert.strictEqual(early.ok, false);
  assert.ok(/nincs letöltött frissítés/.test(early.message));

  const dl = await updater.download();
  assert.strictEqual(dl.ok, true);
  assert.strictEqual(dl.state, 'downloaded');
  assert.strictEqual(dl.percent, 100);
  assert.ok(events.some((e) => e.channel === 'update:status' && e.payload.state === 'downloading' && e.payload.percent === 42), 'esemény: letöltés 42%');

  const inst = updater.install();
  assert.strictEqual(inst.ok, true);
  assert.deepStrictEqual(fake.calls.filter((c) => c !== 'feed'), ['check', 'download', 'install']);
  assert.ok(fake.calls.includes('feed'), 'a frissítő megkapta a frissítési címet');

  // 3) Hibás ellenőrzés: hibaállapot, magyar üzenet a részlettel
  updater._reset();
  const bad = new FakeUpdater(); bad.failCheck = true;
  updater.init({ app: { isPackaged: true, getVersion: () => '0.1.0' }, emit, getSettings: () => settings, autoUpdater: bad });
  const failed = await updater.check({ manual: true });
  assert.strictEqual(failed.ok, false);
  assert.strictEqual(failed.state, 'error');
  assert.ok(/hálózati hiba a tesztben/.test(failed.message), 'a hiba részlete látszik');

  // 4) Automatikus ellenőrzés kikapcsolva
  updater._reset();
  const fake2 = new FakeUpdater();
  settings = { update: { auto: false, feedUrl: '' } };
  updater.init({ app: { isPackaged: true, getVersion: () => '0.1.0' }, emit, getSettings: () => settings, autoUpdater: fake2 });
  const auto = await updater.autoCheck();
  assert.strictEqual(auto.skipped, true, 'kikapcsolt automatikus ellenőrzésnél nem indul');
  assert.strictEqual(fake2.calls.length, 0);

  // 5) Alapértelmezett csatorna: GitHub Releases (Noel-Mtf/treeai) és automatikus letöltés feltöltés után
  updater._reset();
  const fake3 = new FakeUpdater();
  settings = { update: { auto: true } };
  updater.init({ app: { isPackaged: true, getVersion: () => '0.2.0' }, emit, getSettings: () => settings, autoUpdater: fake3 });
  const savedEnvUrl = process.env.TREEAI_UPDATE_URL;
  delete process.env.TREEAI_UPDATE_URL;
  const GH_FEED = { provider: 'github', owner: 'Noel-Mtf', repo: 'treeai', releaseType: 'release', channel: 'latest' };
  assert.strictEqual(updater.DEFAULT_FEED, 'https://github.com/Noel-Mtf/treeai/releases/latest');
  assert.strictEqual(updater.feedUrlFor(), 'https://github.com/Noel-Mtf/treeai/releases/latest', 'beállítás nélkül a GitHub Releases a frissítési csatorna');
  assert.strictEqual(updater.feedProvider(), 'github');
  assert.strictEqual(updater.customFeedFor(), '');
  assert.deepStrictEqual(updater.feedOptionsFor(), GH_FEED, 'beépített csatorna: github provider a Noel-Mtf/treeai repóból');
  assert.strictEqual(updater.publicStatus().feedUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest');
  assert.strictEqual(updater.publicStatus().feedProvider, 'github');
  assert.strictEqual(updater.publicStatus().feedConfigured, false);
  assert.strictEqual(updater.publicStatus().customFeedUrl, '');
  assert.strictEqual(updater.publicStatus().autoDownload, true, 'az automatikus letöltés alapból be van kapcsolva');
  const autoDl = await updater.check({ manual: false });
  assert.strictEqual(autoDl.state, 'available');
  assert.deepStrictEqual(fake3.feed, GH_FEED, 'a GitHub-os beállítás megy át az electron-updaternek');
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(fake3.calls.includes('download'), 'új verzió észlelésekor automatikusan letölti a frissítést');
  assert.strictEqual(updater.publicStatus().state, 'downloaded', 'letöltés után a következő újraindításkor települ');
  assert.ok(events.some((e) => e.channel === 'update:status' && e.payload.state === 'downloaded'));
  const inst3 = updater.install();
  assert.strictEqual(inst3.ok, true);
  assert.ok(fake3.calls.includes('install'));

  // 6) Régi (0.2.2-ig beégetett) treeai-updates cím a beállításokban: nem egyéni kiszolgáló, a GitHub Releases marad
  updater._reset();
  const fake4 = new FakeUpdater();
  settings = { update: { auto: true, feedUrl: 'https://treeai-app.web.app/treeai-updates/' } };
  updater.init({ app: { isPackaged: true, getVersion: () => '0.2.0' }, emit, getSettings: () => settings, autoUpdater: fake4 });
  assert.strictEqual(updater.feedProvider(), 'github', 'a régi treeai-updates cím a GitHub Releases-re vált');
  assert.strictEqual(updater.customFeedFor(), '');
  assert.strictEqual(updater.publicStatus().feedUrl, 'https://github.com/Noel-Mtf/treeai/releases/latest');
  assert.strictEqual(updater.publicStatus().feedConfigured, false);
  await updater.check({ manual: true });
  assert.deepStrictEqual(fake4.feed, GH_FEED);

  // 7) Futásidejű TREEAI_UPDATE_URL: egyéni generic kiszolgáló (a beállításban nincs cím)
  updater._reset();
  const fake5 = new FakeUpdater();
  settings = { update: { auto: true, feedUrl: '' } };
  process.env.TREEAI_UPDATE_URL = 'https://sajat-szerver.hu/treeai/updates/';
  try {
    updater.init({ app: { isPackaged: true, getVersion: () => '0.2.0' }, emit, getSettings: () => settings, autoUpdater: fake5 });
    assert.strictEqual(updater.feedProvider(), 'generic');
    assert.strictEqual(updater.customFeedFor(), 'https://sajat-szerver.hu/treeai/updates', 'a záró perjel levágva');
    assert.deepStrictEqual(updater.feedOptionsFor(), { provider: 'generic', url: 'https://sajat-szerver.hu/treeai/updates' });
    await updater.check({ manual: true });
    assert.deepStrictEqual(fake5.feed, { provider: 'generic', url: 'https://sajat-szerver.hu/treeai/updates' });
  } finally {
    if (savedEnvUrl !== undefined) process.env.TREEAI_UPDATE_URL = savedEnvUrl; else delete process.env.TREEAI_UPDATE_URL;
  }

  console.log('OK frissítés önteszt – fejlesztői mód üzenete, ellenőrzés → letöltés → telepítés folyamat, hibaállapot, automatikus ellenőrzés kapcsolója, alapértelmezett GitHub Releases csatorna (Noel-Mtf/treeai), a régi treeai-updates cím figyelmen kívül hagyása, egyéni generic URL és automatikus letöltés rendben.');
})().catch((e) => { console.error('HIBA frissítés önteszt:', e); process.exit(1); });
