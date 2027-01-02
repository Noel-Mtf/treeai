'use strict';
/* 0.7.0 – TreeAI Live önteszt (hanghívás a TreeAI-jal).
 * A hívás tiszta logikáját (állapotgép, végpontfelismerés, elköszönés, nyelvfelismerés, felolvasható
 * szöveg, napló, beállítások) ellenőrzi – a főfolyamat és a felület ugyanezt a modult használja. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../src/renderer/live-logic.js');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };
const eq = (a, b, msg) => { assert.strictEqual(a, b, msg); n++; };

/* 1. a főfolyamat ugyanazt a modult látja */
const mainLive = require('../src/main/live.js');
eq(mainLive, L, 'a főfolyamat (src/main/live.js) ugyanazt a tiszta logikát exportálja');
ok(fs.existsSync(path.join(__dirname, '..', 'src', 'renderer', 'live.js')), 'van felületi hívásnézet (src/renderer/live.js)');
const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'live.js'), 'utf8');
ok(/window\.TreeLive\s*=/.test(rendererSrc), 'a hívásnézet window.TreeLive-ként érhető el');
for (const fn of ['start', 'hangup', 'isOpen']) ok(new RegExp(fn + '\\b').test(rendererSrc), `a TreeLive.${fn} létezik`);
ok(/speech:transcribe/.test(rendererSrc), 'a hívás a beszédleírást a speech:transcribe úton kéri');
ok(/chat:send/.test(rendererSrc) && /via:\s*'live'/.test(rendererSrc), 'a hívás üzenetei a chat:send úton, via:"live" jelöléssel mennek a beszélgetésbe');
ok(/live:log/.test(rendererSrc), 'a hívás naplóját a live:log írja a chatbe');

/* 2. üdvözlés és búcsú */
ok(L.greeting('hu-HU').length > 0 && /[Hh]all/.test(L.greeting('hu-HU') + ' ' + L.greeting('hu-HU')), 'van magyar üdvözlés a hívás elején');
ok(L.greeting('en-US') !== L.greeting('hu-HU'), 'az üdvözlés nyelvenként más');
ok(L.goodbye('hu-HU').length > 0 && L.goodbye('en-US').length > 0, 'van elköszönés magyarul és angolul');
eq(L.goodbye('hu-HU'), L.goodbye('hu'), 'az elköszönés a nyelv rövid kódjából is működik');

/* 3. nyelvfelismerés */
eq(L.baseLang('hu-HU'), 'hu', 'baseLang levágja a régiót');
eq(L.detectLanguage('Szia, hogy vagy? Ma szép idő van.', 'en-US'), 'hu-HU', 'a magyar mondatot magyarnak ismeri');
eq(L.detectLanguage('Hello, could you check the weather for tomorrow please?', 'hu-HU'), 'en-US', 'az angol mondatot angolnak ismeri');
eq(L.detectLanguage('Guten Morgen, wie geht es Ihnen heute?', 'hu-HU'), 'de-DE', 'a német mondatot németnek ismeri');
eq(L.detectLanguage('Bonjour, comment allez-vous aujourd’hui ?', 'hu-HU'), 'fr-FR', 'a francia mondatot franciának ismeri');
eq(L.detectLanguage('', 'hu-HU'), 'hu-HU', 'üres szövegnél a tartalék nyelv marad');
eq(L.detectLanguage('123 456', 'en-US'), 'en-US', 'számoknál a tartalék nyelv marad');

/* 4. elköszönés-felismerés */
eq(L.isFarewell('Viszlát!'), true, 'a „Viszlát!” elköszönés');
eq(L.isFarewell('Szia'), true, 'a puszta „Szia” búcsúzáskor elköszönés');
eq(L.isFarewell('szia, hogy vagy?'), false, 'a kérdéses „szia, hogy vagy?” nem elköszönés');
eq(L.isFarewell('Köszönöm, ennyi.'), true, 'a „Köszönöm, ennyi.” elköszönés');
eq(L.isFarewell("Thanks, that's all"), true, 'az angol „Thanks, that\'s all” elköszönés');
eq(L.isFarewell('Goodbye!'), true, 'a „Goodbye!” elköszönés');
eq(L.isFarewell('Mutasd meg a legközelebbi boltot'), false, 'a normál kérés nem elköszönés');
eq(L.isGreetingOnly('Hello'), true, 'a puszta „Hello” üdvözlés');
eq(L.isGreetingOnly('szia, hogy vagy'), false, 'a „szia, hogy vagy” nem puszta üdvözlés');

/* 5. végpontfelismerés (VAD) */
{
  const ep = new L.Endpointer({ silenceMs: 900, minSpeechMs: 250, threshold: 0.02 });
  let t = 0; let ev = null;
  for (let i = 0; i < 10; i++) { t += 60; ev = ep.feed(0.002, t); if (ev) break; }
  eq(ev, null, 'csendben nincs beszédkezdet');
  let start = null;
  for (let i = 0; i < 6; i++) { t += 60; ev = ep.feed(0.2, t); if (ev) { start = ev; break; } }
  ok(start && start.type === 'speech_start', 'hangos jelre speech_start érkezik');
  ok(start.at >= 250, 'a beszédkezdet a minimális beszédidő után jön (' + (start && start.at) + ')');
  let end = null;
  for (let i = 0; i < 40; i++) { t += 60; ev = ep.feed(0.001, t); if (ev && ev.type === 'speech_end') { end = ev; break; } }
  ok(end && end.type === 'speech_end', 'a csend végpontot jelez');
  ok(end.speechMs >= 250, 'a végpontnál megvan a beszéd hossza (' + (end && end.speechMs) + ')');
  let again = null;
  for (let i = 1; i <= 8; i++) { const e2 = ep.feed(0.2, t + i * 60); if (e2 && e2.type === 'speech_start') { again = e2; break; } }
  ok(again && again.type === 'speech_start', 'a végpont után újra kezdődhet beszéd');
  const ep2 = new L.Endpointer({ silenceMs: 900, minSpeechMs: 250 });
  let short = null; for (let i = 0; i < 3; i++) { short = ep2.feed(0.2, i * 60); }
  eq(short, null, 'a nagyon rövid kattanás nem indít beszédet');
  ep2.reset();
  eq(ep2.feed(0.001, 5000), null, 'reset után csendben nincs esemény');
  ok(L.levelPercent(0) === 0 && L.levelPercent(1) === 100 && L.levelPercent(0.05) > 0, 'a szintjelző százalékot ad');
}

/* 6. időtartam és formázás */
eq(L.formatDuration(0), '00:00', '0 mp: 00:00');
eq(L.formatDuration(65), '01:05', '65 mp: 01:05');
eq(L.formatDuration(3725), '1:02:05', 'egy órán túli hívás óra:perc:mp alakban');
eq(L.formatDuration(599), '09:59', '59:59 alatt mm:ss');
ok(/00:00/.test(L.logText('start', 0)), 'a hívás kezdetének naplója tartalmazza az időtartamot (00:00)');
ok(/TreeAI Live/.test(L.logText('start', 0)) && /indult/.test(L.logText('start', 0)), 'a napló jelzi a hívás indultát');
ok(/vége/.test(L.logText('end', 65, 'user')) && /lerakva/.test(L.logText('end', 65, 'user')) && /01:05/.test(L.logText('end', 65, 'user')), 'a lerakás naplója tartalmazza az időt és az okot');
ok(/elköszönés/.test(L.logText('end', 12, 'farewell')), 'az elköszönés oka a naplóban');
ok(/hosszú csend/.test(L.logText('end', 90, 'silence')), 'a csend miatti lerakás a naplóban');

/* 7. automatikus lerakás szabályai */
eq(L.clampAutoHangup(5), 60, 'a lerakási idő legalább 60 mp');
eq(L.clampAutoHangup(500), 120, 'a lerakási idő legfeljebb 120 mp');
eq(L.clampAutoHangup(undefined), 75, 'alapértelmezett lerakási idő: 75 mp');
eq(L.shouldHangUpAfterSilence(74, 75), false, '74 mp csend után még nem rak le');
eq(L.shouldHangUpAfterSilence(75, 75), true, '75 mp csend után lerak');
eq(L.shouldHangUpAfterFarewell('Viszlát, szép napot!', true), true, 'ha a felhasználó elköszönt és az AI is búcsúzik: lerak');
eq(L.shouldHangUpAfterFarewell('Még kérdezned kell valamit?', true), false, 'ha az AI kérdéssel folytatja, marad');
eq(L.shouldHangUpAfterFarewell('Viszlát!', false), false, 'ha a felhasználó nem köszönt el, nem rak le az AI búcsújára');

/* 8. felolvasható szöveg (markdown nélkül) */
{
  const md = '## Időjárás\n\nMa **napos** idő lesz, `22 °C`. [Részletek](https://example.com) itt.\n\n- Reggel hűvös\n- Délután meleg\n\n```js\nconst a = 1;\n```';
  const t = L.plainForSpeech(md, 500);
  ok(!/[#*`]/.test(t), 'a felolvasandó szövegben nincsenek markdown-jelek: ' + t);
  ok(/napos/.test(t) && /22/.test(t) && /Reggel hűvös/.test(t), 'a felolvasandó szöveg megtartja a tartalmat');
  ok(!/https:\/\//.test(t), 'a link URL-je nem hangzik el');
  ok(L.plainForSpeech('a'.repeat(5000), 100).length <= 140, 'a nagyon hosszú szöveget rövidíti');
}

/* 9. beállítások */
{
  const d = L.normalizeSettings(undefined);
  eq(d.lang, 'auto', 'alapértelmezett nyelv: automatikus');
  eq(d.autoHangupSec, 75, 'alapértelmezett csend-idő: 75 mp');
  eq(d.cameraDefault, false, 'a kamera alapból ki van');
  eq(d.speakerDefault, true, 'a kihangosítás alapból be van');
  eq(d.voice, '', 'alapértelmezett hang: rendszer szerinti');
  const c = L.normalizeSettings({ lang: 'xx-YY', autoHangupSec: 5, cameraDefault: 1, speakerDefault: 0, voice: '  Microsoft Gábor  ' });
  eq(c.lang, 'auto', 'ismeretlen nyelv: automatikus');
  eq(c.autoHangupSec, 60, 'a lerakási idő 60 mp-re korlátozva');
  eq(c.cameraDefault, true, 'a kamera alapállapot igaz értéke átmegy');
  eq(c.speakerDefault, false, 'a kihangosítás alapállapot kikapcsolható');
  eq(c.voice, 'Microsoft Gábor', 'a hang nevének szóközei le vannak vágva');
  eq(L.normalizeSettings({ lang: 'en-US' }).lang, 'en-US', 'beállított nyelv megmarad');
  ok(L.LANGUAGES.length >= 12 && L.LANGUAGES.some(([c2]) => c2 === 'auto'), 'van nyelvválasztó lista (automatikussal)');
  ok(L.LANG_LABELS && L.LANG_LABELS['hu-HU'], 'a nyelveknek van felirata');
}

/* 10. a hívás állapotgépe */
{
  const s = new L.LiveSession({ autoHangupSec: 75, now: 1000 });
  eq(s.state, 'listening', 'a hívás hallgatással indul');
  eq(s.durationSec(1000), 0, 'a hívás elején 0 mp');
  eq(s.durationSec(66000), 65, 'a hívás időtartama számol');
  ok(typeof s.label() === 'string' && s.label().length > 0, 'az állapotnak van felirata');
  eq(L.STATE_LABELS.listening, 'Hallgat…', 'a hallgatás felirata');
  eq(L.STATE_LABELS.speaking, 'Beszél…', 'a beszéd felirata');
  // puszta köszönés az első körben: NEM elköszönés
  let r = s.onUserText('Szia', 2000);
  eq(r.type, 'send', 'a beszédből üzenet lesz');
  eq(r.farewell, false, 'a hívás elején a puszta „Szia” nem elköszönés');
  eq(s.state, 'thinking', 'az üzenet után gondolkodik');
  let a = s.onAssistantReply('Szia! Miben segíthetek?', 3000);
  eq(a.type, 'speak', 'a választ felolvassa');
  eq(a.hangupAfter, false, 'üdvözlés után nem rak le');
  let sp = s.onSpoken(4000);
  eq(sp.type, 'listen', 'felolvasás után újra hallgat');
  eq(s.state, 'listening', 'az állapot hallgatás');
  // hosszú csend → lerakás
  eq(s.onSilenceTick(4000 + 74999).type, 'none', 'csendben még nem rak le');
  const sil = s.onSilenceTick(4000 + 75000);
  ok(sil && sil.type === 'hangup' && sil.reason === 'silence', '75 mp csend után lerakja a telefont');
  eq(s.state, 'ended', 'lerakás után a hívás véget ért');
  eq(s.onUserText('halló?', 90000).type, 'none', 'lerakás után nincs több üzenet');
}
{
  // elköszönés: a felhasználó elköszön, az AI búcsúzik → lerakás
  const s = new L.LiveSession({ autoHangupSec: 75, now: 0 });
  s.onUserText('Kérlek, nézd meg az időjárást.', 1000);
  s.onAssistantReply('Ma napos idő lesz, 22 fok.', 2000);
  s.onSpoken(3000);
  const r = s.onUserText('Köszönöm, ennyi, viszlát!', 4000);
  eq(r.farewell, true, 'a „viszlát” elköszönésnek számít');
  const a = s.onAssistantReply('Viszlát, szép napot kívánok!', 5000);
  eq(a.hangupAfter, true, 'az AI búcsújára lerakja a telefont');
  const sp = s.onSpoken(6000);
  ok(sp.type === 'hangup' && sp.reason === 'farewell', 'felolvasás után elköszönéssel zár');
  eq(s.state, 'ended', 'a hívás elköszönéssel véget ért');
}
{
  // ha az AI kérdéssel folytatja, marad a vonal; a közbeszólás újra gondolkodtat
  const s = new L.LiveSession({ autoHangupSec: 90, now: 0 });
  s.onUserText('Viszlát', 1000);
  const a = s.onAssistantReply('Biztosan el akarsz menni? Van még valami?', 2000);
  eq(a.hangupAfter, false, 'az AI kérdésére nem rak le');
  s.onSpoken(3000);
  eq(s.state, 'listening', 'a vonal nyitva marad');
  s.onSpeechStart(4000);
  eq(s.state, 'hearing', 'a beszéd kezdetére hallgatás-állapotba vált');
  const r = s.onUserText('Mégis maradok, kérdezek mást.', 5000);
  eq(r.type, 'send', 'a beszéd után ismét üzenet megy');
  eq(r.farewell, false, 'a régi elköszönés-szándék elévült');
  s.onHangUp('user', 6000);
  eq(s.state, 'ended', 'a felhasználó lerakhatja a telefont');
  ok(/lerakva/.test(L.logText('end', s.durationSec(6000), 'user')), 'a napló a lerakást rögzíti');
}

/* 11. kamera-pillanatkép (data URL → bájtok) */
{
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const s = L.snapshotFromDataUrl(png, 1024 * 1024);
  eq(s.ok, true, 'a pillanatkép data URL-je feldolgozható');
  eq(s.mime, 'image/png', 'a kép típusa megmarad');
  eq(s.ext, 'png', 'a kiterjesztés a típusból jön');
  ok(s.buffer && s.buffer.length > 20 && s.bytes === s.buffer.length, 'a kép bájtjai megvannak');
  eq(L.snapshotFromDataUrl('data:image/jpeg;base64,' + s.buffer.toString('base64'), 1024).ext, 'jpg', 'a jpeg kiterjesztése jpg');
  eq(L.snapshotFromDataUrl(png, 5).ok, false, 'a túl nagy kép elutasítva');
  eq(L.snapshotFromDataUrl('nem adat', 1024).ok, false, 'a hibás adat elutasítva');
}

/* 12. a beállítások tárolása (store) a live kulcsot is kezeli */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'treeai-live-test-'));
  process.env.TREEAI_DATA_DIR = path.join(tmp, 'data');
  const config = require('../src/main/config');
  const store = require('../src/main/store');
  config.initPaths(path.join(tmp, 'userData'));
  store.initStore();
  const s0 = store.getSettings().live || {};
  eq(s0.autoHangupSec, 75, 'az alapbeállításokban van a live (75 mp)');
  store.updateSettings({ live: { lang: 'en-US', autoHangupSec: 500, cameraDefault: true, voice: 'Teszt Hang' } });
  const s1 = store.getSettings().live;
  eq(s1.lang, 'en-US', 'a hívás nyelve mentődik');
  eq(s1.autoHangupSec, 120, 'a csend-idő 120 mp-re korlátozva mentődik');
  eq(s1.cameraDefault, true, 'a kamera alapállapot mentődik');
  eq(s1.voice, 'Teszt Hang', 'a hang neve mentődik');
  store.updateSettings({ live: { speakerDefault: false } });
  eq(store.getSettings().live.speakerDefault, false, 'a kihangosítás alapállapot mentődik');
  eq(store.getSettings().live.lang, 'en-US', 'a részleges mentés nem törli a többi live beállítást');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

/* 13. a főfolyamat settings:update útja elfogadja a live kulcsot (a felület innen menti a hívás beállításait) */
{
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  ok(/payload\.patch\.live/.test(mainSrc), 'a settings:update whitelistje elfogadja a live beállításokat');
  ok(/patch\.live\s*=\s*live/.test(mainSrc), 'a live beállítások bekerülnek a mentett patchbe');
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'store.js'), 'utf8');
  ok(/key === 'live'/.test(storeSrc), 'a store a live kulcsot a normalizeSettings-szel menti');
  const modalsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'modals.js'), 'utf8');
  ok(/const renderLiveSection/.test(modalsSrc) && /wrap\.id = 'liveSection'/.test(modalsSrc), 'a Beállításokban van TreeAI Live szakasz');
  ok(/inv\('settings:update', \{ patch \}\)/.test(modalsSrc.slice(modalsSrc.indexOf('const renderLiveSection'), modalsSrc.indexOf('const renderWebdavSection'))), 'a hívás beállításai a settings:update úton mentődnek');
}
console.log(`OK TreeAI Live önteszt – ${n} ellenőrzés: állapotgép, végpontfelismerés, elköszönés, nyelvfelismerés, felolvasható szöveg, napló, beállítások, kamera-pillanatkép`);
process.exit(0);
