'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const vault = require('./vault');
const { expandPath, resolveUserPath, searchFiles } = require('./shell');
const web = require('./web');
const kb = require('./kb');
const ocr = require('./ocr');
const fk = require('./fileknowledge');
const ed = require('./editor');
const fo = require('./fileopen');
const speech = require('./speech');
const geo = require('./geo');
const weather = require('./weather');
const rates = require('./rates');
const place = require('./place');
const shop = require('./shop');
const jobs = require('./jobs');
const macros = require('./macros');
const undo = require('./undo');
const watchers = require('./watchers');
const imagegen = require('./imagegen');
const preview = require('./preview');
const projects = require('./projects');
const pages = require('./pages');
const studios = require('./studios');
const games = require('./games');
const treed = require('./treed');
const apps = require('./apps');
const ios = require('./ios');
const studioExport = require('./studio-export');
const studioAi = require('./studio-ai');
const memory = require('./memory');
const team = require('./team');
/* A válasz-kártyákat (időjárás, diagram, útvonal, hely) az eszköz eredményének végére fűzzük ezzel a jelölővel;
   a futtató (agent-runner) leválasztja, és a következő assistant üzenet `cards` mezőjébe teszi. A modell csak a szöveget kapja. */
const CARD_MARK = '\n@@TREEAI_CARD@@\n';
function withCard(text, card) { return `${text}${CARD_MARK}${JSON.stringify(card)}`; }
/* 0.4.1: a WebPages oldal kártyája (a chatben: cím, állapot, cím, Megnyitás / Újraközzététel / link). */
function pageCardOf(rec, extra = {}) {
  return {
    type: 'page',
    id: rec.id,
    title: rec.title || 'Névtelen oldal',
    description: rec.description || '',
    url: rec.published ? (rec.url || pages.publicUrl(rec.id)) : '',
    published: !!rec.published,
    version: Number(rec.version) || 0,
    updatedAt: Number(rec.updatedAt) || Date.now(),
    ...extra
  };
}
/* A visszavonás azonosítója a válasz végén: a futtató leszedi, és a műveletkártyára teszi („Visszavonás” gomb). */
const UNDO_MARK = '\n@@TREEAI_UNDO@@';
function withUndo(text, id) { return id ? `${text}${UNDO_MARK}${id}` : text; }
/* 0.4.2: a TreeDocs dokumentum és a TreeSlides diasor kártyája a chatben. */
/* 0.4.4: a TreeD 3D stúdió kártyája a chatben (borító, cím, típus, állapot, Néző / Export / Közzététel gombok). */
function treedCardOf(rec, extra = {}) {
  const labels = { web: '3D Web', model: '3D Modell', print: '3D Nyomtatás' };
  return {
    type: 'treed',
    id: rec.id,
    title: rec.title || 'Névtelen 3D modell',
    emoji: rec.emoji || '🧊',
    tdType: rec.type || 'model',
    typeLabel: labels[rec.type] || '3D modell',
    description: rec.description || '',
    accent: rec.accent || '#5b8cff',
    accent2: rec.accent2 || '#22d3ee',
    url: rec.published ? (rec.url || pages.publicUrl(rec.id)) : '',
    published: !!rec.published,
    version: Number(rec.version) || 0,
    triangles: Number(rec.triangles) || 0,
    meshes: Number(rec.meshes) || 0,
    sizeCm: Array.isArray(rec.sizeCm) ? rec.sizeCm : [],
    source: rec.source || '',
    updatedAt: Number(rec.updatedAt) || Date.now(),
    ...extra
  };
}
/* A nyomtatási ellenőrzés egy tömör sorban (a 3D Nyomtatás típusú modelleknél). */
function printCheckLine(chk) {
  if (!chk) return '';
  const bb = Array.isArray(chk.bboxMm) ? chk.bboxMm.map((n) => Math.round(Number(n) || 0)) : [0, 0, 0];
  const parts = [
    `Nyomtatási ellenőrzés: ${bb.join(' × ')} mm`,
    `${(Number(chk.volumeCm3) || 0).toFixed(1)} cm³`,
    `${(Number(chk.grams) || 0).toFixed(1)} g PLA`,
    `${(Number(chk.filamentM) || 0).toFixed(2)} m szál`,
    chk.watertight ? 'zárt (vízhatlan) felület' : 'nyitott felületű részek vannak'
  ];
  const warn = Array.isArray(chk.warnings) ? chk.warnings : [];
  return parts.join(' · ') + (warn.length ? '\nFigyelmeztetés: ' + warn.join('; ') : '');
}
/* 0.4.3: a Játékok stúdió kártyája a chatben (borító, cím, mód, állapot, Játék / Közzététel gombok). */
/* 0.4.6: a TreeApps app-stúdió kártyája a chatben (borító, cím, képernyők, állapot, Megnyitás / Közzététel gombok). */
function appsCardOf(rec, extra = {}) {
  const builds = rec.builds || {};
  const plats = [];
  if (builds.android && builds.android.ok) plats.push('Android');
  if (builds.windows && builds.windows.ok) plats.push('Windows');
  if (builds.ios && builds.ios.ok) plats.push('iOS');
  return {
    type: 'app',
    id: rec.id,
    title: rec.name || 'Névtelen app',
    emoji: rec.emoji || '📱',
    description: rec.tagline || '',
    accent: rec.accent || '#2563eb',
    screens: Array.isArray(rec.screens) ? rec.screens.length : (rec.spec && Array.isArray(rec.spec.screens) ? rec.spec.screens.length : 0),
    platforms: plats,
    url: rec.published ? (rec.url || '') : '',
    published: !!rec.published,
    version: Number(rec.version) || 0,
    updatedAt: Number(rec.updatedAt) || Date.now(),
    ...extra
  };
}
function gameCardOf(rec, extra = {}) {
  return {
    type: 'game',
    id: rec.id,
    title: rec.title || 'Névtelen játék',
    emoji: rec.emoji || '🎮',
    genre: rec.genre || '',
    mode: rec.mode || '2d',
    description: rec.description || '',
    accent: rec.accent || '#5b8cff',
    accent2: rec.accent2 || '#8b5cf6',
    url: rec.published ? (rec.url || pages.publicUrl(rec.id)) : '',
    published: !!rec.published,
    version: Number(rec.version) || 0,
    plays: Number(rec.plays) || 0,
    updatedAt: Number(rec.updatedAt) || Date.now(),
    ...extra
  };
}
function docCardOf(rec, extra = {}) {
  const doc = (rec && rec.doc) || {};
  const meta = (rec && rec.meta) || {};
  const text = studioAi.htmlToText(doc.html || '').replace(/\s+/g, ' ').trim();
  return {
    type: 'doc', kind: 'docs', id: rec.id, title: doc.title || 'Névtelen dokumentum',
    excerpt: text.slice(0, 180), words: text ? text.split(' ').length : 0,
    url: meta.published ? (meta.url || '') : '', published: !!meta.published,
    version: Number(meta.version) || 0, updatedAt: Number(doc.updatedAt) || Date.now(), ...extra
  };
}
function slidesCardOf(rec, extra = {}) {
  const deck = (rec && rec.doc) || {};
  const meta = (rec && rec.meta) || {};
  const slides = Array.isArray(deck.slides) ? deck.slides : [];
  return {
    type: 'slides', kind: 'slides', id: rec.id, title: deck.title || 'Névtelen diasor',
    slideCount: slides.length, theme: (deck.theme && (deck.theme.name || deck.theme.id)) || '',
    firstTitle: (slides[0] && slides[0].title) || '',
    url: meta.published ? (meta.url || '') : '', published: !!meta.published,
    version: Number(meta.version) || 0, updatedAt: Number(deck.updatedAt) || Date.now(), ...extra
  };
}
/* 0.4.2: a TreeDocs / TreeSlides eszközök dokumentum-azonosítója: azonosító vagy cím alapján. */
function findStudioRec(kind, key) {
  const k = kind === 'slides' ? 'slides' : 'docs';
  const q = String(key || '').trim();
  if (!q) return null;
  let rec = studios.get(k, q);
  if (rec) return rec;
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const list = studios.list(k);
  let hit = list.find((r) => norm(r.title) === norm(q)) || list.find((r) => norm(r.title).includes(norm(q)) || r.id === q.toLowerCase());
  if (!hit && list.length === 1) hit = list[0];
  return hit ? studios.get(k, hit.id) : null;
}
function studioPlain(text) { return studioAi.htmlToText(String(text || '')); }
function studioFindReplace(html, find, replace) {
  const f = String(find || '');
  if (!f) return { html, replaced: 0 };
  let out = String(html || '');
  let n = 0;
  if (out.includes(f)) { const parts = out.split(f); n = parts.length - 1; out = parts.join(String(replace || '')); return { html: out, replaced: n }; }
  const esc = f.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (esc !== f && out.includes(esc)) { const parts = out.split(esc); n = parts.length - 1; const rep = String(replace || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); out = parts.join(rep); return { html: out, replaced: n }; }
  return { html: out, replaced: 0 };
}
/* ------------------------------ eszközleírások -------------------------- */

const T = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
});

const str = (description) => ({ type: 'string', description });
const bool = (description) => ({ type: 'boolean', description });
const obj = (description) => ({ type: 'object', description, additionalProperties: { type: 'string' } });

const ALL_TOOLS = [
  T('list_files', 'Fájlok és mappák listázása a saját munkaterületen, vagy egy engedélyezett gépi mappában. Alapértelmezés: a munkaterület.', { path: str('Mappa útvonala (opcionális). Ha üres, a munkaterületet listázza.') }),
  T('read_file', 'Szövegfájl beolvasása a munkaterületről vagy egy engedélyezett gépi mappából. Engedélykörön kívüli fájlhoz a felhasználó engedélyét kéri.', { path: str('Fájl útvonala a munkaterülethez képest vagy abszolút útvonal.'), max_chars: { type: 'number', description: 'Legfeljebb hány karaktert adjon vissza (opcionális).' } }, ['path']),
  T('write_file', 'Szövegfájl létrehozása vagy felülírása. A munkaterületen belül szabadon működik; azon kívül a felhasználó engedélyét kéri. A fájl megjelenik a Fájlok panelen.', { path: str('Fájl útvonala a munkaterülethez képest, vagy abszolút útvonal.'), content: str('A fájl teljes tartalma.') }, ['path', 'content']),
  T('delete_file', 'Fájl törlése. A munkaterületen kívül a felhasználó engedélyét kéri.', { path: str('Törlendő fájl útvonala.') }, ['path']),
  T('search_files', 'Fájlok keresése a gépen név szerint, opcionálisan a tartalomban is. Csak a munkaterületen és az ügynöknek engedélyezett mappákban keres; ha nincs root megadva, ezeket járja be (teljes gép esetén a felhasználó otthoni mappáját).', { query: str('Keresett szó vagy fájlnév-rész.'), root: str('Melyik mappában keressen (opcionális, abszolút útvonal).'), content: bool('A fájlok tartalmában is keressen-e (opcionális).') }, ['query']),
  T('import_file', 'Egy létező fájl átmásolása a munkaterület uploads mappájába, hogy a Fájlok panelen elérhető legyen. Engedélykörön kívüli forráshoz engedélyt kér.', { path: str('A forrásfájl útvonala a gépen.') }, ['path']),
  T('ocr_file', 'Szöveg kiolvasása képből vagy (szkennelt) PDF-ből helyi OCR-rel, internet nélkül (tesseract.js). Használd, ha egy kép vagy szkennelt PDF tartalmát kell megértened. A fájl a munkaterületen vagy egy engedélyezett mappában legyen; különben a felhasználó engedélyét kéri.', { path: str('A kép vagy PDF útvonala a munkaterülethez képest vagy abszolút útvonal.'), lang: str('Nyelvek 3 betűs kóddal, pl. "eng+hun" (opcionális, alapból a beállításokban megadott).'), max_pages: { type: 'number', description: 'PDF esetén legfeljebb hány oldalt olvasson ki (opcionális).' } }, ['path']),
  T('media_transcribe', 'Megnyitott hang- vagy videófájl hangjának átírása szöveggé a beállított beszédleírás-szolgáltatással (OpenAI-kompatibilis /audio/transcriptions, pl. whisper-1). Használható fájlútvonallal vagy megnyitott fájl azonosítójával.', { id: str('Megnyitott hang/videó fájl azonosítója (opcionális).'), path: str('A hang/videó fájl útvonala (opcionális, ha nincs id).'), language: str('Nyelv kódja, pl. "hu" (opcionális).') }),
  T('image_edit', 'Kép szerkesztése (png, jpg/jpeg, webp, gif, bmp, ico, tif): átméretezés, kivágás, forgatás, tükrözés, szürkeárnyalat, invertálás, fényerő, kontraszt, valamint rajzolás a képre: téglalap (draw_rect), ellipszis (draw_ellipse), vonal (draw_line), szöveg (draw_text). A műveleteket sorban, egymás után alkalmazza. Alapból az eredeti fájlt írja felül (ha PNG/JPEG/WebP); más formátumnál (gif, heic, ico, svg, bmp, tif, RAW) PNG-ként menti és jelzi. Ha az out_path más kiterjesztésű, oda ment.', { path: str('A szerkesztendő kép útvonala (munkaterülethez képest vagy abszolút).'), ops: { type: 'array', description: 'A műveletek sorrendben.', items: { type: 'object', properties: { op: { type: 'string', enum: ['resize', 'crop', 'rotate', 'flip', 'grayscale', 'invert', 'brightness', 'contrast', 'draw_rect', 'draw_ellipse', 'draw_line', 'draw_text'] }, width: { type: 'number', description: 'resize/crop: szélesség px' }, height: { type: 'number', description: 'resize/crop: magasság px' }, scale: { type: 'number', description: 'resize: arányos nagyítás/kicsinyítés (pl. 0.5)' }, x: { type: 'number', description: 'crop: bal felső sarok X' }, y: { type: 'number', description: 'crop: bal felső sarok Y' }, degrees: { type: 'number', description: 'rotate: 90, 180 vagy 270' }, dir: { type: 'string', description: 'flip: h (vízszintes) vagy v (függőleges)' }, value: { type: 'number', description: 'brightness: -255..255 eltolás; contrast: szorzó pl. 1.2' }, color: { type: 'string', description: 'Rajzolás színe: #RRGGBB (alapból fekete).' }, x: { type: 'number', description: 'draw_*: bal felső sarok X' }, y: { type: 'number', description: 'draw_*: bal felső sarok Y (draw_text: a szöveg teteje)' }, width: { type: 'number', description: 'draw_rect/draw_ellipse: szélesség' }, height: { type: 'number', description: 'draw_rect/draw_ellipse: magasság' }, thickness: { type: 'number', description: 'draw_rect/draw_ellipse/draw_line: vonalvastagság px' }, fill: bool('draw_rect/draw_ellipse: kitöltve-e'), x1: { type: 'number', description: 'draw_line: kezdő X' }, y1: { type: 'number', description: 'draw_line: kezdő Y' }, x2: { type: 'number', description: 'draw_line: vég X' }, y2: { type: 'number', description: 'draw_line: vég Y' }, text: str('draw_text: a szöveg (ASCII nagybetűk/számok; az ékezetes betűk alapbetűre csonkolva).'), size: { type: 'number', description: 'draw_text: betűméret szorzó (1 = 5×7 pixel, pl. 2–4).' }, opacity: { type: 'number', description: 'Rajzolás átlátszósága 0.05–1.' } } } }, out_path: str('Opcionális kimeneti útvonal (ha máshova vagy más néven kell menteni).') }, ['path', 'ops']),
  T('pdf_edit', 'PDF szerkesztése (pdf-lib): oldalak forgatása (rotate, degrees 90/180/270, pages), oldalak törlése (delete_pages), átrendezés (reorder, order: teljes új sorrend), kép beszúrása új oldalként (insert_image, image: png/jpg útvonal), szöveg ráírása minden oldalra vízjelként vagy megjegyzésként (watermark, text, size, opacity, top), és szövegből új PDF (text_to_pdf). A módosított PDF alapból az eredeti fájlt írja felül; out_path-tal máshova menthető. Beszkennelt PDF (nincs szövegréteg) szövege nem szerkeszthető közvetlenül: ocr_file-lel olvasható ki, majd text_to_pdf-fel új PDF készíthető.', { path: str('A PDF útvonala.'), op: { type: 'string', enum: ['info', 'page_texts', 'set_page_text', 'rotate', 'delete_pages', 'reorder', 'insert_image', 'watermark', 'text_to_pdf'], description: 'A művelet. page_texts: oldalankénti szöveg kiolvasása; set_page_text: egy oldal szövegének cseréje (page + text).' }, page: { type: 'number', description: 'set_page_text: az oldal száma 1-től.' }, pages: { type: 'array', items: { type: 'number' }, description: 'Érintett oldalak 1-től (rotate/delete_pages).' }, order: { type: 'array', items: { type: 'number' }, description: 'reorder: a teljes új oldalsorrend.' }, degrees: { type: 'number', description: 'rotate: 90, 180 vagy 270.' }, image: str('insert_image: a beszúrandó kép (png/jpg) útvonala.'), text: str('watermark/text_to_pdf: a szöveg.'), size: { type: 'number', description: 'Betűméret.' }, opacity: { type: 'number', description: 'watermark: átlátszóság 0.05–1.' }, top: bool('watermark: a lap tetejére (fejléc) írja-e.'), out_path: str('Opcionális kimeneti útvonal.') }, ['path', 'op']),
  T('list_archive', 'ZIP archívum tartalmának listázása (mappák, fájlok, méret).', { path: str('A ZIP útvonala.') }, ['path']),
  T('extract_archive', 'ZIP archívum kibontása egy mappába (a mappaszerkezet megmarad). Opcionálisan csak bizonyos bejegyzések.', { path: str('A ZIP útvonala.'), dest: str('A célmappa.'), entries: { type: 'array', items: { type: 'string' }, description: 'Csak ezek a bejegyzések/mappák (opcionális).' } }, ['path', 'dest']),
  T('add_to_archive', 'Fájl hozzáadása vagy felülírása egy ZIP archívumban. A tartalom lehet szöveg (content) vagy egy létező fájl (source_path).', { path: str('A ZIP útvonala.'), entry: str('A bejegyzés neve az archívumban, pl. "mappa/kep.txt".'), content: str('A fájl tartalma szövegként (opcionális).'), source_path: str('Vagy egy létező fájl útvonala (opcionális).') }, ['path', 'entry']),
  T('delete_from_archive', 'Bejegyzés törlése egy ZIP archívumból.', { path: str('A ZIP útvonala.'), entry: str('A törlendő bejegyzés neve.') }, ['path', 'entry']),
  T('edit_in_archive', 'Egy fájl olvasása és szerkesztése közvetlenül a ZIP archívumban: a megnevezett bejegyzés tartalmát a megadott új szövegre cseréli (ha a content üres, csak visszaadja a jelenlegi tartalmat olvasásra).', { path: str('A ZIP útvonala.'), entry: str('A bejegyzés neve.'), content: str('Az új tartalom (opcionális; ha elmarad, csak olvasás).') }, ['path', 'entry']),
  T('run_shell', 'Parancs futtatása a felhasználó gépén (Windows parancssor, bash, node, python stb.). Minden parancs előtt a felhasználó engedélyét kéri. A kimenetet visszakapod.', { command: str('A futtatandó parancs.'), cwd: str('Munkakönyvtár (opcionális, alapértelmezés a munkaterület).'), timeout: { type: 'number', description: 'Időtúllépés másodpercben (max 300).' }, visible: bool('Windows-on külön látható parancsablakban fusson-e (opcionális).') }, ['command']),
  T('open_app', 'Alkalmazás, fájl, mappa vagy URL megnyitása a felhasználó gépén. A felhasználó engedélyét kéri.', { target: str('Alkalmazás neve, fájlútvonal, mappa vagy URL.') }, ['target']),
  T('browser', 'A saját, tartós böngésződ irányítása. A felhasználó látja és átveheti. A read művelet az oldal szövegét adja vissza; ha megadsz egy url-t, előbb oda navigál. A click/type selector vagy látható szöveg alapján működik.', {
    action: { type: 'string', enum: ['navigate', 'read', 'click', 'type', 'scroll', 'back', 'forward', 'reload', 'tabs', 'new_tab', 'close_tab', 'screenshot'], description: 'A művelet.' },
    url: str('URL vagy keresés (navigate/read/new_tab esetén).'),
    tabId: str('Lap azonosítója (opcionális, alapból az aktív lap).'),
    selector: str('CSS selector (click/type esetén).'),
    text: str('Kitöltendő szöveg (type), vagy kattintandó látható szöveg (click).'),
    direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'], description: 'Görgetés iránya.' },
    submit: bool('A type után küldje-e el az űrlapot / Enter (opcionális).')
  }, ['action']),
  /* 0.4.9: a beépített böngésző adatai – előzmények, könyvjelzők, beállítások, jelszó-metaadatok. */
  T('browser_history', 'A beépített böngésző közös előzményeinek kezelése. list: a legutóbbi oldalak listázása; search: keresés címben és URL-ben; open: egy előzmény megnyitása a böngészőben; delete: egy vagy több bejegyzés törlése; clear: az összes törlése (a felhasználó engedélyével).', {
    action: { type: 'string', enum: ['list', 'search', 'open', 'delete', 'clear'], description: 'A művelet.' },
    query: str('Keresőkifejezés (search).'),
    limit: { type: 'number', description: 'Hány bejegyzés (1–100, alapból 20).' },
    id: str('Egy előzmény azonosítója (delete/open).'),
    ids: { type: 'array', items: { type: 'string' }, description: 'Több előzmény azonosítója (delete).' },
    url: str('Megnyitandó URL (open).')
  }, ['action']),
  T('browser_bookmarks', 'A beépített böngésző könyvjelzői. list: listázás; add: új könyvjelző (url, title); remove: törlés id vagy url alapján.', {
    action: { type: 'string', enum: ['list', 'add', 'remove'], description: 'A művelet.' },
    url: str('A könyvjelző címe (add/remove).'),
    title: str('A könyvjelző neve (add).'),
    id: str('A könyvjelző azonosítója (remove).')
  }, ['action']),
  T('browser_settings', 'A beépített böngésző beállításai (kezdőlap, keresőmotor, letöltések helye, előzmények mentése, jelszókezelő, sütik, nagyítás, téma, felugró ablakok, JavaScript, linkek megnyitása). get: a jelenlegi értékek; set: egy vagy több beállítás módosítása (a felhasználó engedélyével).', {
    action: { type: 'string', enum: ['get', 'set'], description: 'A művelet.' },
    settings: obj('A módosítandó beállítások (set), pl. {"searchEngine":"duckduckgo","zoom":110}.'),
    key: str('Egy beállítás kulcsa (set, opcionális).'),
    value: { description: 'Egy beállítás új értéke (set, opcionális).' }
  }, ['action']),
  T('browser_passwords', 'A mentett jelszavak listája – CSAK metaadatok: az oldal neve, URL-je és a felhasználónév. A jelszavakat ez az eszköz soha nem adja vissza; azokat csak a felhasználó látja a treeai://password oldalon.', {}),
  T('request_secret', 'Biztonságos titokbekérő ablak nyitása a felhasználónak (jelszó, bankkártya, egyéb titok). Az értéket SOHA nem látod, csak azt, hogy sikerült-e elmenteni és kitölteni. A selectors megadásával közvetlenül az aktív böngészőoldal megfelelő mezőibe töltheted.', {
    label: str('Rövid cím, pl. „Gmail jelszó”.'),
    kind: { type: 'string', enum: ['password', 'card', 'text'], description: 'A titok típusa.' },
    reason: str('Miért van rá szükség? Ez látszik a felhasználónak.'),
    selectors: obj('Mezőazonosító → CSS selector. Például password, cardNumber, cardName, expiry, cvc, vagy a text típusnál bármilyen kulcs.')
  }, ['label', 'kind', 'reason']),
  T('fill_secret', 'Egy korábban elmentett titok kitöltése a saját böngésződ aktív oldalára, anélkül hogy az értéket látnád. Használhatod a mentett selectors-t vagy megadhatsz újakat.', { secretId: str('A titok azonosítója (sec_...).'), selectors: obj('Mezőazonosító → CSS selector (opcionális).') }, ['secretId']),
  T('list_secrets', 'A biztonságos tárolóban mentett titkok listája. Csak a címeket és azonosítókat látod, az értékeket nem.', {}),
  T('note_create', 'Új jegyzet létrehozása a jegyzetfüzetben (Markdown). A felhasználó a Jegyzetek fülön szerkesztheti.', { title: str('A jegyzet címe.'), body: str('A jegyzet tartalma Markdownban.'), folder: str('Mappa neve (opcionális). Ha nincs ilyen, létrejön.') }, ['title', 'body']),
  T('note_search', 'Jegyzetek keresése cím és tartalom szerint.', { query: str('Keresett szöveg. Ha üres, a legutóbbi jegyzeteket adja vissza.') }),
  T('note_read', 'Egy jegyzet teljes tartalmának beolvasása.', { id: str('A jegyzet azonosítója.') }, ['id']),
  T('note_update', 'Meglévő jegyzet módosítása: cím, teljes tartalom, vagy szöveg hozzáfűzése.', { id: str('A jegyzet azonosítója.'), title: str('Új cím (opcionális).'), body: str('Új teljes tartalom (opcionális).'), append: str('Szöveg hozzáfűzése a végéhez (opcionális).') }, ['id']),
  T('memory_add', 'Új tartós tény hozzáadása a memóriádhoz (alapból a sajátodhoz; scope=global esetén a minden TreeBit és TreeByte számára közös memóriába). A felhasználó a Memória panelen bármikor szerkesztheti.', { fact: str('A megjegyzendő tény, egy mondatban.'), scope: str('global vagy agent (opcionális; alap: agent – a saját memóriád).') }, ['fact']),
  T('memory_update', 'Egy memóriaelem módosítása.', { id: str('A memóriaelem azonosítója.'), fact: str('Az új szöveg.') }, ['id', 'fact']),
  T('memory_remove', 'Egy memóriaelem törlése.', { id: str('A memóriaelem azonosítója.') }, ['id']),
  T('memory_list', 'A saját memóriád elemeinek listázása azonosítóval.', {}),
  T('task_create', 'Feladat létrehozása a közös feladattáblán. Kioszthatod magadnak vagy egy másik Byte-nak.', { title: str('A feladat címe.'), description: str('Részletek, elvégzendő lépések.'), assignedTo: str('Melyik ügynöknek (név vagy azonosító, opcionális).') }, ['title']),
  T('task_update', 'Közös feladat módosítása (állapot, felelős, leírás, eredmény).', { id: str('A feladat azonosítója.'), status: { type: 'string', enum: ['todo', 'doing', 'done'] }, assignedTo: str('Új felelős neve vagy azonosítója.'), title: str('Új cím.'), description: str('Új leírás.'), result: str('Az elvégzés eredménye.') }, ['id']),
  T('task_list', 'A közös feladattábla listázása, opcionálisan állapot vagy felelős szerint.', { status: { type: 'string', enum: ['todo', 'doing', 'done'] }, assignedTo: str('Felelős neve vagy azonosítója (opcionális).') }),
  T('handoff_task', 'Feladat átadása egy másik Byte-nak. Létrejön egy közös feladat és egy üzenet az átvevőnek; a felhasználó a Feladatok panelen indíthatja az átvevőt.', { toAgent: str('Az átvevő Byte neve vagy azonosítója.'), title: str('A feladat rövid címe.'), instruction: str('Részletes utasítás az átvevőnek.') }, ['toAgent', 'title', 'instruction']),
  T('message_agent', 'Üzenet küldése egy másik Byte-nak. A következő munkája előtt megkapja.', { toAgent: str('A címzett neve vagy azonosítója.'), message: str('Az üzenet.'), taskId: str('Kapcsolódó feladat azonosítója (opcionális).') }, ['toAgent', 'message']),
  T('share_page', 'Egy böngészőoldal megosztása a közös oldalgyűjteményben (opcionálisan egy másik Byte-nak is elküldve).', { url: str('Az oldal URL-je.'), title: str('Az oldal címe (opcionális).'), note: str('Megjegyzés, miért fontos (opcionális).'), toAgent: str('Címzett Byte neve (opcionális).') }, ['url']),
  T('delegate_task', 'Csoportban egy csapattársnak adhatsz át egy részfeladatot, és azonnal megkapod az eredményét. Csak csoportos beszélgetésben használható.', { toAgent: str('A csapattárs neve vagy azonosítója.'), instruction: str('A részfeladat pontos leírása.'), title: str('Rövid feladatcím (opcionális).') }, ['toAgent', 'instruction']),
  T('web_search', 'Keresés a weben. Visszaadja a találatok címét, URL-jét és rövid összefoglalóját. A kiválasztott oldal tartalmát utána a web_fetch eszközzel olvasd el, és a válaszban idézd a források URL-jét.', { query: str('Keresőkérdés.'), max_results: { type: 'number', description: 'Találatok száma 1–8 között (alapértelmezés 5).' } }, ['query']),
  T('web_fetch', 'Egy nyilvános weboldal letöltése és olvasható szöveggé alakítása (cím, főszöveg, menük és scriptek nélkül). Használd keresés után az oldal elolvasására, vagy ha a felhasználó egy URL-t ad.', { url: str('Az oldal címe (http:// vagy https://).'), max_chars: { type: 'number', description: 'Legfeljebb hány karakter szöveget adjon vissza (alapértelmezés 6000).' } }, ['url']),
  T('kb_search', 'Keresés a felhasználó tudásbázisaiban (feltöltött dokumentumok). A kérdéshez kapcsolódó legjobb szövegrészeket adja vissza a bázis és a dokumentum nevével. Ha a felhasználó a saját anyagaira hivatkozik, előbb ezzel keress, és a válaszban hivatkozz a dokumentum címére.', { query: str('Keresőkérdés vagy kulcsszavak.'), limit: { type: 'number', description: 'Legfeljebb hány részletet adjon vissza (1–10, alapértelmezés 5).' } }, ['query'])
,
  T('fk_list', 'A közös Fájltudás (File Knowledge) listázása. Ez egy minden TreeBit és TreeByte chat számára elérhető fájltár: a felhasználó által feltöltött vagy általad írt fájlok, amelyeket te is szerkeszthetsz. Nem azonos a saját munkaterületeddel és a memóriáddal.', { query: str('Keresés név és tartalom szerint (opcionális). Ha üres, minden fájlt listáz.') }),
  T('fk_read', 'Egy fájl beolvasása a közös Fájltudásból. Szöveges fájlnál a teljes tartalmat adja vissza; képnél a képet is látod, ha a modell képes rá; PDF-nél jelzi, hogy az ocr_file eszközzel olvasható.', { path: str('A fájl útvonala a Fájltudásban (pl. "jegyzet.md").') }, ['path']),
  T('fk_write', 'Szövegfájl létrehozása vagy felülírása a közös Fájltudásban. A fájl azonnal megjelenik a felhasználó Fájltudás panelén, és minden TreeBit és TreeByte chat eléri. Használd, ha a felhasználó fájlt kér a Fájltudásba, vagy egy ottani fájlt kell módosítani.', { path: str('A fájl útvonala a Fájltudásban (pl. "jegyzet.md").'), content: str('A fájl teljes új tartalma.') }, ['path', 'content'])
  ,
  T('editor_list', 'A „+ File” szövegszerkesztőben nyitott dokumentumok listája (azonosító, név, útvonal, sorok, mentett-e). A szerkesztő közös: minden TreeBit és TreeByte chat ugyanazokat a dokumentumokat éri el, amiket a felhasználó a jobb oldali vagy a bal oldali „+ File” gombbal nyit meg.', {}),
  T('editor_read', 'Egy dokumentum beolvasása a „+ File” szerkesztőből, sorszámozva (opcionálisan csak egy sorintervallumot). Szerkesztés előtt olvasd el a dokumentumot vagy a megfelelő részét.', { id: str('A dokumentum azonosítója (doc_…), neve vagy útvonala.'), start_line: { type: 'number', description: 'Első sor (1-től számozva, opcionális).' }, end_line: { type: 'number', description: 'Utolsó sor (opcionális).' } }, ['id']),
  T('editor_edit', 'CÉLZOTT szerkesztés a „+ File” szerkesztő dokumentumában: csak a megadott részt cseréli ki, a többi sor érintetlen marad, és a változás visszavonható. Két mód: (1) find + replace – egy pontos szövegrész lecserélése (ha többször szerepel, adj hosszabb egyedi részletet, vagy all:true mindet, vagy occurrence sorszámot); (2) start_line + end_line + new_text – adott sorok lecserélése (beszúráshoz end_line = start_line − 1). Ezt használd alapból minden módosításra; ne írd újra az egész fájlt.', {
    id: str('A dokumentum azonosítója (doc_…), neve vagy útvonala.'),
    find: str('A lecserélendő szövegrész (pontosan, ahogy a fájlban áll).'),
    replace: str('A szövegrész helyére kerülő új szöveg (lehet üres is: törlés).'),
    all: bool('Minden előfordulást cserélje-e (opcionális, alapból csak egy egyedi előfordulás).'),
    occurrence: { type: 'number', description: 'Hányadik előfordulást cserélje (1-től, opcionális).' },
    start_line: { type: 'number', description: 'A cserélendő sorok első sorszáma (1-től).' },
    end_line: { type: 'number', description: 'Az utolsó cserélendő sor sorszáma (beszúrásnál start_line − 1).' },
    new_text: str('A start_line–end_line sorok helyére kerülő új szöveg.')
  }, ['id']),
  T('editor_write', 'A „+ File” szerkesztő dokumentumának TELJES újraírása. Csak akkor használd, ha a felhasználó kifejezetten az egész fájl újraírását kéri (pl. „írd újra az egészet”); egyébként az editor_edit eszközzel csak a szükséges részt módosítsd. Ha nincs id, új dokumentum jön létre a szerkesztőben (a name alapján).', { id: str('A dokumentum azonosítója, neve vagy útvonala (opcionális: ha elmarad, új dokumentum jön létre).'), name: str('Új dokumentum neve (opcionális, pl. "jegyzet.md").'), content: str('A dokumentum teljes új tartalma.') }, ['content']),
  T('editor_save', 'A „+ File” szerkesztő dokumentumának mentése a lemezre. Alapból a saját útvonalára menti; ha a felhasználó más helyet vagy fájlnevet kért, add meg a path mezőt. Csak akkor használd, ha a felhasználó kéri a mentést.', { id: str('A dokumentum azonosítója, neve vagy útvonala.'), path: str('Új útvonal vagy fájlnév (opcionális), pl. "jegyzet.md" vagy egy teljes gépútvonal.'), overwrite: bool('Meglévő fájl felülírása (opcionális).') }, ['id'])
,
  T('send_message', 'Köztes üzenet küldése a felhasználónak a chatbe, azonnal megjelenik külön buborékként (nem kell hozzá válasz). Többet is küldhetsz egymás után, úgy, ahogy egy emberi munkatárs írna: pl. rövid reagálás, majd részletek, majd a zárás. A végleges válaszodat ne ezzel, hanem sima szövegként írd meg. Csak indokolt esetben használd (1–3 üzenet).', { text: str('Az üzenet szövege, ahogy a felhasználó látni fogja.') }, ['text']),
  T('screen_screenshot', 'Képernyőkép készítése a felhasználó gépéről (a teljes képernyőről). A kép a munkaterület screenshots mappájába mentődik, és ha a modell lát képet, te is látod. A felhasználó engedélyét kéri.', { display: { type: 'number', description: 'Melyik képernyő (0 = elsődleges, opcionális).' } }),
  T('screen_click', 'Egérkattintás a felhasználó képernyőjének egy pontján (a képernyőkép koordinátáiban, képpontban). A felhasználó engedélyét kéri.', { x: { type: 'number', description: 'Vízszintes pozíció képpontban.' }, y: { type: 'number', description: 'Függőleges pozíció képpontban.' }, button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Melyik egérgomb (alapértelmezés: left).' }, double: bool('Dupla kattintás (opcionális).') }, ['x', 'y']),
  T('screen_type', 'Szöveg beírása a képernyőn aktív ablakba (a vágólapon keresztül). A felhasználó engedélyét kéri.', { text: str('A beírandó szöveg.') }, ['text']),
  T('screen_key', 'Billentyű lenyomása a gépen, pl. "enter", "tab", "esc", "ctrl+c", "ctrl+v", "alt+f4". A felhasználó engedélyét kéri.', { key: str('A billentyű vagy kombináció, pl. "enter" vagy "ctrl+s".') }, ['key']),
  T('get_location', 'A felhasználó aktuális helyzete (város, koordináták, forrás). Csak akkor használd, ha a kérdés a helyzethez kötött (időjárás a pontos helyzetem alapján, innen induló útvonal, közeli helyek). Ha a helyadat-hozzáférés nincs engedélyezve, a felhasználó engedélykérő kártyát kap; ha elutasítja, ne próbáld újra, kérdezd meg tőle a helyet.', {}),
  T('weather_forecast', 'Időjárás-előrejelzés (jelenlegi idő + következő órák + napi előrejelzés + levegőminőség/UV) egy helyre, az Open-Meteo adataiból. A válaszhoz időjárás-kártya is tartozik, ami a chatben szépen jelenik meg. Ha a felhasználó a saját helyzetére kérdez („itt”, „a pontos helyzetem alapján”), hagyd üresen a place mezőt (a rendszer a helyzetét használja, engedélykéréssel). Ha várost említ, add meg a place mezőben.', { place: str('Hely neve, pl. "Budapest" vagy "Bécs, Ausztria" (opcionális; ha üres, a felhasználó helyzetét használja).'), days: { type: 'number', description: 'Hány napos előrejelzés (1–7, alapértelmezés 5).' }, lat: { type: 'number', description: 'Szélesség (opcionális, ha a place helyett koordináta van megadva).' }, lon: { type: 'number', description: 'Hosszúság (opcionális).' } }),
  T('route_plan', 'Útvonaltervezés két hely között: távolság, becsült menetidő és egy kattintható Google Maps útvonal-link. A válaszhoz útvonal-kártya is tartozik. Ha a felhasználó a saját helyzetéről indul („innen”, „a helyemről”), hagyd üresen a from mezőt (a rendszer a helyzetét használja, engedélykéréssel).', { to: str('Célhely neve, pl. "Bécs" vagy "Budapest, Deák Ferenc tér".'), from: str('Kiindulóhely neve (opcionális; ha üres, a felhasználó helyzete).'), mode: { type: 'string', enum: ['driving', 'walking', 'cycling', 'transit'], description: 'Közlekedési mód: driving (autó, alapértelmezés), walking (gyalog), cycling (kerékpár), transit (tömegközlekedés).' } }, ['to']),
  T('fx_rates', 'Devizaárfolyamok (Európai Központi Bank napi árfolyamai) és az elmúlt napok idősora. A válaszhoz Markdown táblázat és diagram-kártya is tartozik. Használd árfolyam-, valuta-, átváltás- és befektetési kérdéseknél; bármilyen pénznemre (HUF, USD, EUR, GBP, CHF, JPY, …).', { base: str('Alappénznem 3 betűs kóddal, pl. "EUR", "HUF", "USD" (alapértelmezés EUR).'), symbols: { type: 'array', items: { type: 'string' }, description: 'Célpénznemek kódjai, pl. ["HUF","USD"] (legfeljebb 6).' }, days: { type: 'number', description: 'Hány nap visszamenő idősor kell a diagramhoz (1–365, alapértelmezés 14).' } }),
  T('make_chart', 'Diagram készítése a chatbe a megadott adatokból (vonal, oszlop, kör). A diagram-kártya a válasz alatt jelenik meg. Használd, ha a felhasználó diagramot, grafikont kér, vagy ha számadatokat érdemes vizuálisan bemutatni (nem kell hozzá internet).', { title: str('A diagram címe.'), type: { type: 'string', enum: ['line', 'bar', 'pie'], description: 'Diagram típusa: line (vonal), bar (oszlop), pie (kör). Alapértelmezés: line.' }, subtitle: str('Alcím (opcionális).'), labels: { type: 'array', items: { type: 'string' }, description: 'X-tengely feliratai (kategóriák vagy időpontok), pl. ["jan", "feb", "már"].' }, series: { type: 'array', description: 'Adatsorok: [{ name: "Bevétel", values: [10, 20, 35] }]. Egy vagy több sorozat; a values számok (vagy null).', items: { type: 'object', properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } }, required: ['name', 'values'] } }, unit: str('Mértékegység, pl. "millió Ft" vagy "%" (opcionális).') }, ['title', 'labels', 'series'])
,
  T('shop_search', 'Termékek keresése áruházakban vagy a weben. Ismert áruház-adaptálók: Tesco, Auchan, Interspar, Spar, Penny, Lidl, Aldi, Rossmann, DM, MediaMarkt, Alza, eMAG, IKEA – bármelyik más áruház is működik a webkeresés + shop_product úton. A találatok nevét, URL-jét és árát adja vissza.', { query: str('Keresőszó, pl. „tej 2,8% 1 l” vagy „kávé”.'), store: str('Áruház neve vagy azonosítója (opcionális). Ha üres, a weben keres; ha „mind”, az ismert áruházakban is. Több áruház is megadható vesszővel.'), max: { type: 'number', description: 'Hány találat kell (3–20, alapértelmezés 8).' } }, ['query']),
  T('shop_product', 'Egy termékoldal adatainak kiolvasása áruház-semlegesen: név, márka, ár, pénznem, készlet, kép. Sorrend: JSON-LD Product, microdata, Open Graph, gyakori ár-selectorok, <h1>/<title>. Az áruházat a webcím alapján ismeri fel (ismert adaptáló vagy általános út).', { url: str('A termékoldal címe (https://…).') }, ['url']),
  T('basket_add', 'Termék a bevásárlókosárba. Ha URL-t adsz, az oldalról olvassa ki a nevet, márkát és árat (ajánlott); ha nincs URL, a megadott név/ár/márka kerül be. Ugyanaz a termék mennyiséget növel. A kosár-kártya (áruházak szerinti csoportok, kiszállítás, végösszeg) a válasz alatt jelenik meg a chatben.', { url: str('A termékoldal címe (ajánlott).'), name: str('Termék neve (ha nincs URL).'), brand: str('Márka (opcionális).'), price: { type: 'number', description: 'Egységár (ha nincs URL).' }, currency: str('Pénznem, pl. HUF (alapértelmezés HUF).'), qty: { type: 'number', description: 'Mennyiség (1–99, alapértelmezés 1).' }, store: str('Áruház neve (ha nincs URL).') }, []),
  T('basket_update', 'Mennyiség módosítása a kosárban. qty = 0 törli a tételt.', { item: str('A tétel azonosítója, URL-je vagy a nevének egy része.'), qty: { type: 'number', description: 'Az új mennyiség (0 = törlés).' } }, ['item', 'qty']),
  T('basket_remove', 'Termék törlése a bevásárlókosárból.', { item: str('A tétel azonosítója, URL-je vagy a nevének egy része.') }, ['item']),
  T('basket_show', 'Az összesített bevásárlókosár megjelenítése: áruházak szerinti csoportok (terméknév, márka, ár, mennyiség), kiszállítás, áruház-végösszeg és nagy végösszeg – szövegben és kosár-kártyaként a chatben.', {}, []),
  T('basket_clear', 'A bevásárlókosár kiürítése.', {}, []),
  T('shop_profile', 'Megnézi, van-e mentett szállítási cím és bankkártya a titkos tárolóban. Csak azt adja vissza, hogy mi van elmentve – az értékeket soha nem látod.', {}, []),
  T('shop_setup', 'A szállítási cím és a bankkártya adatainak bekérése a titkos ablakban. A felhasználó csak egyszer adja meg őket, az AI nem látja az értékeket. Csak a hiányzó adatokat kéri be, a meglévőket nem kérdezi újra. Akkor használd, ha a felhasználó fizetni szeretne, és még nincs mentett címe vagy kártyája.', {}, []),
  T('shop_checkout', 'Fizetés előtti jóváhagyás és checkout-előkészítés. A teljes kosarat és a végösszeget jóváhagyásra a felhasználó elé tárja; csak a jóváhagyása után nyitja meg az áruház kosár/checkout oldalát a böngészőben, és tölti ki a címet és a kártyát a titkos tárolóból. A Megrendelés/Fizetés gombot SOHA nem nyomja meg: azt a felhasználó teszi meg.', { store: str('Csak ennek az áruháznak a checkoutját nyissa meg (opcionális; alapból mindegyiket, amelyik a kosárban van).'), note: str('Rövid megjegyzés a felhasználónak a jóváhagyáskártyára (opcionális).') }, [])
  ,
  /* ------------------------- 0.3.0: önálló ágens ------------------------- */
  T('job_start', 'Háttérfeladat indítása egy TreeByte ügynöknek (pl. Byte-nak). A feladat a saját beszélgetésében, a háttérben fut: közben nyugodtan dolgozhatunk máson, és amikor kész (vagy elakad), az eredményt ide, ebbe a beszélgetésbe is elküldöm. TreeBit is adhat így munkát TreeByte-nak.', { agent: str('Melyik TreeByte végezze (név vagy azonosító, pl. "Byte"). Ha üres, a beépített Byte kapja.'), title: str('Rövid cím a feladathoz.'), instruction: str('A feladat részletes leírása: mit kell elvégezni, mi az eredmény.'), background: bool('Háttérben fusson (alapértelmezés: igen).') }, ['instruction']),
  T('job_list', 'A háttérfeladatok listája állapotukkal (fut, válaszra vár, megszakadt, kész, hiba).', { status: { type: 'string', enum: ['running', 'needs_user', 'interrupted', 'done', 'error', 'cancelled'], description: 'Csak ilyen állapotú feladatok (opcionális).' } }),
  T('job_status', 'Egy háttérfeladat részletes állapota: lépések, elakadás oka, eredmény, események.', { id: str('A feladat azonosítója (job_…), a címe egy része vagy "legutóbbi".') }, ['id']),
  T('job_cancel', 'Futó háttérfeladat leállítása.', { id: str('A feladat azonosítója vagy a címe egy része.') }, ['id']),
  T('job_resume', 'Megszakadt vagy elakadt (válaszra váró) háttérfeladat folytatása onnan, ahol abbahagyta. Ha a felhasználó válaszolt (pl. CAPTCHA vagy bejelentkezés után), az answer mezőbe tedd a válaszát.', { id: str('A feladat azonosítója vagy a címe egy része.'), answer: str('A felhasználó válasza vagy utasítása a folytatáshoz (opcionális).') }, ['id']),
  T('macro_list', 'A felvett makrók (mentett műveletsorok, „receptek”) listája lépéseikkel.', {}),
  T('macro_run', 'Egy felvett makró újrajátszása: ugyanazokat az eszközöket futtatja sorban, ugyanazzal az ügynökkel. Ha a makró {{kulcs}} helyőrzőket tartalmaz, az args mezőben add meg az értékeket.', { name: str('A makró neve vagy azonosítója.'), args: { type: 'object', description: 'Helyőrző értékek, pl. {"fajl": "szamla.pdf"} (opcionális).' } }, ['name']),
  T('macro_record_start', 'Makró felvételének indítása: mostantól minden sikeres művelet feljegyzésre kerül, amíg le nem állítod. A felvétel alatt a felhasználó egy folyamatot csinál veled, amit később egy szóra újra lejátszhat.', { name: str('A makró neve, pl. "Havi számla feldolgozása".'), description: str('Rövid leírás (opcionális).') }, ['name']),
  T('macro_record_stop', 'A makró felvételének leállítása és mentése. Ha nem vettél fel egyetlen lépést sem, jelzi.', {}),
  T('macro_delete', 'Egy makró törlése.', { name: str('A makró neve vagy azonosítója.') }, ['name']),
  T('undo_last', 'Az utolsó fájl- vagy szerkesztési művelet visszavonása („mégis vissza”): a fájl, a Fájltudás, a szerkesztő dokumentuma vagy a jegyzet visszakapja a művelet előtti állapotát. Használd, ha a felhasználó visszavonást kér.', { n: { type: 'number', description: 'Hány utolsó műveletet vonjon vissza (1–10, alapértelmezés 1).' } }),
  T('undo_list', 'A visszavonható műveletek listája (mi, mikor, melyik fájlban, visszavonták-e már).', { limit: { type: 'number', description: 'Legfeljebb hány bejegyzés (alapértelmezés 10).' }, all: bool('Az összes beszélgetés műveletei (alapból csak ez a beszélgetés).') }),
  T('watch_add', 'Mappa-figyelő felvétele: ha a mappába új fájl kerül (számla, letöltött fájl), az ügynök magától elindít egy háttérfeladatot és feldolgozza. A felvételkor meglévő fájlok nem váltanak ki feladatot.', { folder: str('A figyelni kívánt mappa útvonala a gépen.'), instruction: str('Mit tegyen az ügynök az új fájllal? Használhatod a {{file}}, {{name}}, {{folder}}, {{size}} helyőrzőket.'), agent: str('Melyik TreeByte dolgozza fel (opcionális, alapból Byte).'), patterns: str('Fájlnév-minták vesszővel, pl. "*.pdf, *.docx" (opcionális, alapból minden fájl).'), recursive: bool('Almappákban is figyeljen-e (opcionális).') }, ['folder', 'instruction']),
  T('watch_list', 'A mappa-figyelők listája: mappa, ügynök, utasítás, aktív-e, hány fájlt dolgozott már fel.', {}),
  T('watch_remove', 'Mappa-figyelő törlése.', { id: str('A figyelő azonosítója vagy a mappa útvonalának egy része.') }, ['id']),
  T('watch_toggle', 'Mappa-figyelő be- vagy kikapcsolása.', { id: str('A figyelő azonosítója vagy a mappa útvonalának egy része.'), enabled: bool('Bekapcsolva legyen-e (ha elmarad, átváltja).') }, ['id']),
  // 0.3.5: kétirányú távoli vezérlés – a párosított telefon vezérlése a laptopról (a másik irány a telefonon, ugyanezekkel a nevekkel).
  T('remote_screen', 'A párosított telefon képernyőjének lekérése a vezérlésen át: a képernyőkép elmentése a munkaterületre, és a telefon képernyőmérete (a koppintás koordinátái ehhez igazodnak). Ha még nincs engedélyezett vezérlés, a telefonon jóváhagyó ablak jelenik meg, és csak a felhasználó engedélye után indul. Alvó (de bekapcsolt) telefonnal is működik.', { device: str('A párosított eszköz neve vagy azonosítója (üresen az egyetlen párosított telefon).') }),
  T('remote_click', 'Koppintás a telefon képernyőjén. Az x, y a telefon képernyőjének pixelkoordinátája (a remote_screen válaszában megadott szélesség × magasság szerint).', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), x: { type: 'number', description: 'Vízszintes pozíció pixelben a telefon képernyőjén.' }, y: { type: 'number', description: 'Függőleges pozíció pixelben a telefon képernyőjén.' }, long: bool('Hosszú nyomás (kb. 0,8 mp) a koppintás helyett (opcionális).') }, ['x', 'y']),
  T('remote_swipe', 'Húzás (swipe) a telefon képernyőjén két pont között, pixelkoordinátákkal.', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), x1: { type: 'number', description: 'Kezdő x.' }, y1: { type: 'number', description: 'Kezdő y.' }, x2: { type: 'number', description: 'Vég x.' }, y2: { type: 'number', description: 'Vég y.' }, dur: { type: 'number', description: 'Húzás hossza milliszekundumban (opcionális, alapból 400).' } }, ['x1', 'y1', 'x2', 'y2']),
  T('remote_key', 'Rendszergomb a telefonon: back (vissza), home (főképernyő), recents (legutóbbi appok), enter, del (törlés).', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), key: { type: 'string', enum: ['back', 'home', 'recents', 'enter', 'del'], description: 'A gomb.' } }, ['key']),
  T('remote_type', 'Szöveg beírása a telefonon az éppen fókuszált beviteli mezőbe.', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), text: str('A beírandó szöveg.') }, ['text']),
  T('remote_app', 'App megnyitása a telefonon név vagy csomagnév alapján (pl. „Chrome”, „Beállítások” vagy „com.spotify.music”). Ha a név nem egyezik pontosan, a telefon applistájában keresek.', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), name: str('Az app neve vagy csomagnéve.') }, ['name']),
  T('remote_push_file', 'Fájl küldése a laptopról a telefonra: a telefon Letöltések/TreeAI mappájába kerül (legfeljebb kb. 4,5 MB).', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), path: str('A küldendő fájl útvonala a gépen (a munkaterülethez képest vagy abszolút).') }, ['path']),
  T('remote_pull_file', 'Fájl lehúzása a telefonról a laptopra: a telefon Letöltések/TreeAI mappájából (legfeljebb kb. 9 MB), a fájl a munkaterületre kerül.', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).'), path: str('A fájl útvonala a telefonon (pl. a fájl neve a Letöltések/TreeAI mappából).') }, ['path']),
  T('remote_ctl_start', 'Vezérlési munkamenet indítása a párosított telefonnal: a telefonon jóváhagyó ablak (zárt képernyőnél értesítés) jelenik meg, a felhasználó „Engedélyezem” gombja után a képernyő és a vezérlés elérhető. Alvó (de bekapcsolt) telefonnal is működik; a jóváhagyásig legfeljebb 60 mp-et vár.', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).') }),
  T('remote_ctl_stop', 'A telefon vezérlésének leállítása (a munkamenet véget ér, a telefonon is leáll a képernyőmegosztás).', { device: str('A párosított eszköz neve vagy azonosítója (opcionális).') }),
  T('regenerate_image', 'Meglévő kép átgenerálása utasítással: a képet a beállított képmodellel újragenerálja (ha a szolgáltató támogatja, a meglévő képet referenciaként használva; különben a kép leírása és az utasítás alapján készül új kép). Az új kép a munkaterület kepek mappájába mentődik, az eredeti érintetlen marad. A kész kép a chatben kártyaként jelenik meg.', { path: str('A meglévő kép útvonala (a munkaterülethez képest vagy abszolút).'), instruction: str('Mit változtasson a képen (pl. „legyen naplemente, melegebb színek”, „rajzfilmes stílus”). Ha üres, finomabb változat készül.'), size: { type: 'string', enum: ['1024x1024', '1024x1536', '1536x1024', '512x512'], description: 'Az új kép mérete (opcionális, alapból 1024x1024).' } }, ['path']),
  T('generate_image', 'Kép készítése szöveges leírással (AI képgenerálás a beállított képmodellel, demó módban helyi minta). A kész kép a munkaterület kepek mappájába mentődik, a chatben kártyaként jelenik meg, és a „Megnyitás a festőben” gombbal a Festés panelen tovább szerkeszthető (ecset, alakzatok, mentés).', { prompt: str('A kép leírása: mi látszódjon, milyen stílusban, hangulatban.'), size: { type: 'string', enum: ['1024x1024', '1024x1536', '1536x1024', '512x512'], description: 'A kép mérete (opcionális, alapból 1024x1024).' } }, ['prompt']),
  /* 0.3.9 – projektek a Fájlok panelen, típus szerinti megnyitás, előnézet */
  T('list_projects', 'A Fájlok panelen hozzáadott projektek (a géped mappái) listája, megjelölve az aktív projektet. A projekteket a felhasználó adja hozzá a Fájlok panel „+ Projekt” gombjával; az aktív projektet az open_project választja ki.', {}),
  T('open_project', 'Projekt kiválasztása aktívnak: a Fájlok panel és a projekt-eszközök (list_project_files) ezt használják. Megadható az azonosító, a név vagy a mappa útvonala; ha a mappa még nincs a listában, hozzáadom.', { project: str('A projekt azonosítója, neve vagy mappaútvonala.') }, ['project']),
  T('list_project_files', 'Egy projekt (alapértelmezés: az aktív projekt) mappafája: mappák és fájlok mérettel és típussal, legfeljebb néhány száz sorban.', { project: str('Projekt azonosító, név vagy útvonal (opcionális, alapértelmezés az aktív projekt).'), path: str('Almappa a projekten belül (opcionális).'), depth: { type: 'number', description: 'Mélység (1–6, alapértelmezés 4).' } }),
  T('open_file', 'Fájl megnyitása a TreeAI-ban típus szerint, mindig a megfelelő nézetben: szöveg és kód → Szövegszerkesztő panel; kép → Kép megnyitó a Fájlok panelen; videó → Videó megnyitó; hang → Hanglejátszó; PDF → PDF nézet/szerkesztő; Word/dokumentum → Word szerkesztő; táblázat → Táblázat nézet; prezentáció → Diák nézet; archívum → Archívum-szerkesztő; .treedocs → TreeDocs szerkesztő; .treeslides → TreeSlides szerkesztő. A válasz megmondja, hol nyílt meg, és ott a felhasználó szerkesztheti is.', { path: str('A megnyitandó fájl útvonala (abszolút, a munkaterülethez képest, vagy az aktív projekten belüli relatív útvonal).') }, ['path']),
  T('preview_file', 'Fájl előnézete a beépített böngészőben: helyi statikus kiszolgálóról (127.0.0.1) nyílik meg HTML, Markdown, SVG, JSON, CSV, kép, PDF, JSX/TSX, szöveg, hang és videó fájlokhoz. A relatív hivatkozások (css, js, képek) a fájl mappájából töltődnek be. Az előnézeti cím visszatér a válaszban.', { path: str('A fájl útvonala (abszolút, a munkaterülethez képest, vagy az aktív projekten belüli relatív útvonal).') }, ['path']),
  T('preview_project', 'Projekt előnézete a beépített böngészőben: statikus projektnél az index.html-t szolgálja ki; ha a package.json React/Vite/Next függőséget és build scriptet tartalmaz, lefuttatja az npm run build-et (csak ha van node_modules; különben jelzi, hogy előbb npm install kell), és a dist/build kimenetet nyitja meg. A mappa megadható útvonallal vagy az aktív projektként.', { path: str('A projekt mappája vagy egy fájl a projektben (opcionális, alapértelmezés az aktív projekt).') })
  /* ---- 0.4.1 WebPages: AI által épített, közzétett weboldalak a https://treeai-app.web.app/pages/<id> címen ---- */,
  T('create_page', 'Új weboldal-projekt létrehozása a WebPages stúdióban (Oldalak panel). Létrehozza a munkamappát (index.html-lel) és visszaadja az oldal azonosítóját, a mappa útvonalát és a kész címet. Utána a write_file eszközzel írd meg a lapot (index.html, style.css, app.js, képek a mappában; a relatív hivatkozásokat a közzététel automatikusan beágyazza), majd a publish_page eszközzel tedd közzé. Egy kész HTML-t közvetlenül is átadhatsz a html mezőben.', { title: str('Az oldal címe (ez lesz az azonosító alapja is, pl. „Kerti napló” → kerti-naplo-a3f9).'), description: str('Rövid leírás (opcionális).'), html: str('A teljes index.html tartalma (opcionális; ha nincs, egy üres kezdőlap készül).') }, ['title']),
  T('publish_page', 'Weboldal közzététele vagy újraközzététele a https://treeai-app.web.app/pages/<id> címen. A munkamappa fájljaiból egyetlen önálló HTML-csomag készül (css, script, kép, betűtípus beágyazva), és felkerül a treeai-app Firebase-be. A válaszban az oldal kártyája jelenik meg (Megnyitás, Újraközzététel, link).', { page: str('Az oldal azonosítója, címe vagy a munkamappa útvonala.'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).') }, ['page']),
  T('update_page', 'A weboldal módosításainak közzététele: ha megadtad a html-t, felülírja vele az index.html-t, majd újraépíti és feltölti a csomagot (új verziószámmal). A kártyán az új cím és az Újraközzététel gomb jelenik meg.', { page: str('Az oldal azonosítója, címe vagy a munkamappa útvonala.'), html: str('Az index.html új tartalma (opcionális; ha nincs, a mappában lévő fájlok számítanak).'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).') }, ['page']),
  T('unpublish_page', 'A weboldal visszavonása: a /pages/<id> cím erre nem szolgál ki többé („az oldal nem elérhető”), a helyi munkamappa és a fájlok megmaradnak, később újra közzétehető.', { page: str('Az oldal azonosítója, címe vagy a munkamappa útvonala.') }, ['page']),
  T('list_pages', 'A WebPages oldalak listája: azonosító, cím, állapot (piszkozat vagy közzétéve), nyilvános cím, verzió, munkamappa.', {}, []),
  T('delete_page', 'Weboldal törlése: a közzétett változat (dokumentum és darabok) a Firebase-ből is törlődik, és a helyi munkamappa is. Ez nem visszavonható.', { page: str('Az oldal azonosítója, címe vagy a munkamappa útvonala.') }, ['page']),
  /* 0.4.3: Játékok (játékstúdió) – HTML5 játékok 2D-ben vagy 3D-ben (Three.js), közzététel a WebPages alá. */
  T('create_game', 'Új HTML5 játék készítése a Játékok stúdióban (Játékok panel). Külön munkamappát hoz létre (index.html, szükség esetén three.min.js), és visszaadja az azonosítót, a mappát és a kész játék kártyáját. Három út: (1) html – teljes, kész játék HTML, amit te írtál (window.__game hookkal, lásd a rendszerutasítást); (2) template – kész sablon (urlovok: űrhajós lövöldözés, platformer: ugrálós, kigyo: kígyó, futkos: végtelen futás, 3d-gyujto: 3D kristálygyűjtő, 3d-akadaly: 3D akadálypálya); (3) prompt – rövid ötlet, amiből az AI (vagy demó módban a legjobban illő sablon) elkészíti a játékot. Ha egyik sincs, a cím és a leírás alapján választ sablont. A kész játékot a preview_game eszközzel lehet megnézni, a publish_game eszközzel közzétenni.', { title: str('A játék címe (ez lesz az azonosító alapja is).'), prompt: str('Rövid ötlet vagy kérés a játékról (opcionális; ha nincs html és template, ebből készül a játék).'), template: str('Kész sablon azonosítója: urlovok, platformer, kigyo, futkos, 3d-gyujto, 3d-akadaly (opcionális).'), html: str('Teljes, kész játék HTML (opcionális; ha megadod, ezt használja a sablon helyett).'), description: str('Rövid leírás (opcionális).'), mode: str('„2d” vagy „3d” (opcionális).') }, ['title']),
  T('update_game', 'A játék módosítása. Háromféleképpen: (1) html – teljes új HTML a játékhoz (felülírja az index.html-t, újraépíti a csomagot, és ha közzé volt téve, automatikusan újraközli); (2) instruction – rövid utasítás, amiből az AI átírja a meglévő játékot (pl. „legyen benne dupla ugrás és pajzs”); (3) cím/leírás/műfaj/emoji módosítása. A válaszban a frissített játék kártyája jelenik meg.', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.'), html: str('Teljes új játék HTML (opcionális).'), instruction: str('Utasítás az AI-nak a játék átírásához (opcionális).'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).'), genre: str('Új műfaj (opcionális).'), emoji: str('Új emoji (opcionális).') }, ['game']),
  T('rebuild_game', 'A játék újraépítése: sablonos játéknál a sablon újra a címre szabva készül el, AI-val írt játéknál az ötletből (prompt) új változat készül; a csomag és a borító újraszámolódik, és ha a játék közzé volt téve, automatikusan újraközzük. Opcionálisan teljes új HTML is megadható (html).', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.'), html: str('Teljes új játék HTML (opcionális).') }, ['game']),
  T('preview_game', 'A játék élő előnézete a beépített böngészőben: helyi címet ad (http://127.0.0.1:…/index.html), amit a felület azonnal megnyit – így a játék azonnal játszható. A válaszban a helyi cím és a játék kártyája van.', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.') }, ['game']),
  T('publish_game', 'A játék közzététele a WebPages alá: a https://treeai-app.web.app/pages/<id> címen lesz elérhető és játszható (a 3D játékokhoz a Three.js is be van építve a csomagba). A válaszban a nyilvános cím és a játék kártyája jelenik meg. A játék a WebPages oldalak listájában is megjelenik.', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).') }, ['game']),
  T('unpublish_game', 'A játék közzétételének visszavonása: a /pages/<id> cím erre nem szolgál ki többé, a játék munkamappája és a játék megmarad, később újra közzétehető.', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.') }, ['game']),
  T('list_games', 'A játékkönyvtár listája: azonosító, cím, sablon vagy AI, mód (2D/3D), műfaj, állapot (piszkozat vagy közzétéve), nyilvános cím, hányszor játszották, munkamappa.', {}, []),
  T('delete_game', 'Játék törlése: a közzétett változat a Firebase-ből is törlődik, és a helyi játékmappa is. Ez nem visszavonható.', { game: str('A játék azonosítója, címe vagy a munkamappa útvonala.') }, ['game']),
  /* 0.4.4: TreeD (3D stúdió) – Three.js kóddal épülő 3D modellek, interaktív 3D weboldalak és nyomtatható modellek. */
  T('create_3d', 'Új 3D projekt készítése a TreeD stúdióban (TreeD panel). A modell a TreeD saját scene-leíró nyelvén épül (scene.js: TreeD.scene(function (TD, THREE) { ... return group; }); a TD primitívek: box, cyl, cone, sphere, torus, plane, extrude, lathe, tube, text, mesh; a rot fokban; anyagnevek vagy #hex szín), külön munkamappát kap (index.html forgatható néző, three.min.js, treed-runtime.js, scene.js, cover.svg), és visszaadja az azonosítót, a mappát és a kész modell kártyáját. Három út: (1) prompt – rövid ötlet vagy kérés, amiből az AI (vagy demó módban a témához illő sablon) megépíti a modellt; (2) template – kész sablon (vaza, szobor, auto, bogre, lampa, kulcstarto, haz, hid, torony, atom, dns, naprendszer, fogaskerek, kockajatek, csillag, varazsgomb); (3) code – teljes, kész scene.js, amit te írtál. A típus: web (3D Web – interaktív oldal / mini-játék), model (3D Modell – forgatható tárgy) vagy print (3D Nyomtatás – STL/3MF nyomtatható modell); ha nem adod meg, a leírásból következteti. Ember/állat/szobor kérésnél a modell stilizált kód-geometriából készül (a fotórealisztikus mesh-hez külső generátor kellene). A kész modellt a preview_3d eszközzel lehet megnézni, az export_3d eszközzel exportálni (GLB, STL, 3MF, OBJ, .treed), a publish_3d eszközzel közzétenni.', { title: str('A 3D modell címe (ez lesz az azonosító alapja is).'), prompt: str('Rövid ötlet vagy kérés a modellről (opcionális; ha nincs code és template, ebből készül a modell).'), type: str('web, model vagy print (opcionális; ha nincs megadva, a leírásból következteti).'), template: str('Kész sablon azonosítója: vaza, szobor, auto, bogre, lampa, kulcstarto, haz, hid, torony, atom, dns, naprendszer, fogaskerek, kockajatek, csillag, varazsgomb (opcionális).'), code: str('Teljes, kész scene.js kód (opcionális; ha megadod, ezt használja).'), description: str('Rövid leírás (opcionális).'), reference: str('Referenciakép útvonala a gépen (opcionális): a látóképes modell leírja, és a leírásból készül a 3D modell.'), emoji: str('Egy emoji a kártyához (opcionális).') }, ['title']),
  T('update_3d', 'Meglévő TreeD 3D projekt módosítása többkörös szerkesztéssel. Kétféleképpen: (1) instruction – rövid utasítás (pl. „legyen pirosabb”, „adj hozzá kerekeket”), amiből az AI módosítja a scene.js-t, csak a szükséges részeket változtatva, majd újraépíti a nézőt és a borítót, és ha a modell közzé volt téve, automatikusan újraközzük; (2) code – teljes új scene.js (felülírja a régit, újraépíti). Opcionálisan a cím, leírás, típus, emoji is módosítható. Válaszban a frissített modell kártyája jelenik meg.', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.'), instruction: str('Rövid utasítás a módosításhoz (opcionális, ha code-ot adsz).'), code: str('Teljes új scene.js kód (opcionális).'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).'), type: str('Új típus: web, model vagy print (opcionális).'), emoji: str('Új emoji (opcionális).') }, ['model']),
  T('preview_3d', 'A TreeD modell élő előnézete a beépített böngészőben: helyi címet ad (http://127.0.0.1:…/index.html), amit a felület azonnal megnyit – a forgatható 3D nézőben a modell egérrel/érintéssel 360 fokban forgatható, nagyítható, drótvázas nézet, PNG előnézet és videó készíthető róla. A válaszban a modell kártyája jelenik meg.', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.') }, ['model']),
  T('export_3d', 'A TreeD modell exportálása fájlba: glb (GLB 2.0 – 3D nézőkbe, Blenderbe), stl (3D nyomtatás), 3mf (modern 3D nyomtatás), obj (+ .mtl anyagfájl), treed (a TreeAI saját .treed projektfájlja, később megnyitható és szerkeszthető), vagy all (mind egyszerre). A fájlok a projekt exports/ mappájába kerülnek; a válaszban a teljes útvonalak és a méretek jelennek meg. 3D nyomtatás típusnál vagy check=true esetén nyomtatási ellenőrzést is ad (zárt felület, méret mm-ben, térfogat, anyagszükséglet, vékony falak, figyelmeztetések).', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.'), format: str('glb, stl, 3mf, obj, treed vagy all (alapértelmezés: glb).'), check: bool('Nyomtatási ellenőrzés hozzáfűzése (opcionális).') }, ['model']),
  T('publish_3d', 'A TreeD modell közzététele a WebPages alá: a https://treeai-app.web.app/pages/<id> címen lesz elérhető, és a forgatható 3D néző a látogató böngészőjében is fut (a háromszögek és a néző a csomag része). A válaszban a nyilvános cím és a modell kártyája jelenik meg. A modell a WebPages oldalak listájában is megjelenik.', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.'), title: str('Új cím (opcionális).'), description: str('Új leírás (opcionális).') }, ['model']),
  T('unpublish_3d', 'A TreeD modell közzétételének visszavonása: a /pages/<id> cím erre nem szolgál ki többé, a modell munkamappája és a modell megmarad, később újra közzétehető.', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.') }, ['model']),
  T('list_3d', 'A TreeD 3D projektek listája: azonosító, cím, típus (3D Web / 3D Modell / 3D Nyomtatás), állapot (piszkozat vagy közzétéve), nyilvános cím, háromszögek száma, méret, munkamappa.', {}, []),
  T('delete_3d', 'TreeD 3D projekt törlése: a közzétett változat a Firebase-ből is törlődik, és a helyi munkamappa is. Ez nem visszavonható.', { model: str('A TreeD projekt azonosítója, címe vagy a munkamappa útvonala.') }, ['model']),

  /* 0.4.6: TreeApps (app-stúdió) – valódi Android APK, Windows .exe és iOS app (Expo + SwiftUI) készítése. */
  T('create_app', 'Új app készítése a TreeApps stúdióban: az AI megtervezi a képernyőket, és valódi, fordítható forrást ír három platformra külön munkamappákba – Android (Kotlin + Jetpack Compose + Gradle), Windows (Electron + electron-builder .exe) és iOS (Expo React Native + EAS felhőbeli build + SwiftUI forrás). A kész app telefonkeretes előnézetben azonnal kipróbálható. A megadott leírásból (prompt) készül a specifikáció: név, emoji, szín, és 1–6 képernyő (kind: counter – számláló, checklist – pipálható lista, notes – jegyzet, timer – időzítő, info – információ/leírás). Használható kész sablonnal is (template): szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro. A válasz tartalmazza az app azonosítóját, a képernyőket és a mappákat.',
    { prompt: str('Mit tudjon az app? Természetes nyelvű leírás, pl. „Szokáskövető: napi szokások pipálása, sorozat számláló”.'),
      title: str('Az app neve (opcionális; ha nincs, a leírásból vagy a sablonból jön).'),
      template: str('Kész sablon azonosítója (opcionális): szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro.'),
      emoji: str('Az app emojija (opcionális, pl. 📱 vagy 🛒).') },
    []),
  T('update_app', 'Meglévő TreeApp módosítása. Kétféleképpen: (1) instruction – rövid utasítás, az AI ennek megfelelően módosítja a specifikációt (új képernyő, mező, szöveg, szín, emoji, név), majd újraírja mindhárom platform forrását és az előnézetet (többkörös szerkesztés); (2) közvetlen mezők: name, tagline, emoji, accent (#rrggbb) és spec (teljes JSON specifikáció felülírása).',
    { app: str('Az app azonosítója vagy neve.'),
      instruction: str('Mit változtasson az AI (természetes nyelvű utasítás).'),
      name: str('Új név (opcionális).'), tagline: str('Új rövid leírás (opcionális).'),
      emoji: str('Új emoji (opcionális).'), accent: str('Új fő szín #rrggbb formátumban (opcionális).') },
    ['app']),
  T('build_app', 'TreeApp lefordítása a kívánt platformra. android: a generált Kotlin/Compose projekt Gradle-lel fordul (a gépen Java 17 és Android SDK kell) → kész APK a <munkamappa>/android/app/build/outputs/apk/debug/ alatt. windows: Electron + electron-builder portable .exe (Node.js kell) → <munkamappa>/windows/dist/. ios: a felhőben Expo/EAS build az ingyenes Expo fiókkal (a TreeApps panelen bejelentkezve; ha nincs, a TreeAI megmondja, mi hiányzik). iOS-nél a profile: preview = eszközre szóló .ipa (az EAS-nál Apple Developer fiók kell), simulator = ingyenes szimulátor build Apple fiók nélkül. Hiba esetén a TreeAI automatikusan újraírja a forrásokat a specből és még egyszer próbálja (automatikus hibajavítás).',
    { app: str('Az app azonosítója vagy neve.'),
      platform: str('Célplatform: android, windows vagy ios (alapértelmezés: android).'),
      profile: str('Csak iOS-nél: preview (eszközre szóló .ipa, alapértelmezés) vagy simulator (ingyenes szimulátor build Apple fiók nélkül).') },
    ['app']),
  T('ios_status', 'Az iOS ingyenes útjainak állapota: be van-e jelentkezve az ingyenes Expo/EAS fiók (böngészős belépés), van-e xtool a gépen (ingyenes Apple ID-s telepítés a saját iPhone-ra, 7 naponta újraírva), Codemagic-kapcsolat, és ha meg van adva egy TreeApp, a felhőbeli iOS build állapotának frissítése (eas build:view) a build oldal linkjével.',
    { app: str('TreeApp azonosítója vagy neve (opcionális): ha meg van adva, ennek az appnak az iOS build állapotát is frissíti.') }, []),
  T('ios_download', 'A kész felhőbeli iOS build (.ipa vagy szimulátor build) letöltése a bejelentkezett ingyenes Expo fiókkal a projekt ios/build mappájába. Előtte az ios_status frissíti a build állapotát; ha még nem kész, a TreeAI megmondja, mi az állapota.',
    { app: str('TreeApp azonosítója vagy neve.') }, ['app']),
  T('ios_xtool', 'A TreeApp SwiftUI forrásának telepítése a csatlakoztatott iPhone-ra ingyenes Apple ID-val az xtool-lal (xtool dev a SwiftPM csomag mappájában). A telepítés 7 napig érvényes, utána újra kell telepíteni. Ha az xtool nincs beállítva vagy nincs iPhone csatlakoztatva, a TreeAI magyarul megmondja, mi a teendő.',
    { app: str('TreeApp azonosítója vagy neve.') }, ['app']),
  T('ios_github', 'GitHub Actions macOS workflow és útmutató készítése a TreeApp ios mappájába (ios/.github/workflows/ios-unsigned.yml, GITHUB-IOS.md): nyilvános repóban ingyenes, aláírás nélküli .ipa készül; az aláírás a saját gépen ingyenes Apple ID-val történik (Sideloadly / AltStore / xtool), 7 naponta újraírva.',
    { app: str('TreeApp azonosítója vagy neve.') }, ['app']),
  T('install_app', 'A kész TreeApp telepítése: az Android APK (vagy Windows .exe) a Távoli elérés outboxába kerül, így a párosított telefon letölti és telepíti; ha nincs párosított telefon, a fájl mappája nyílik meg. Előtte le kell fordítani (build_app).',
    { app: str('Az app azonosítója vagy neve.'),
      platform: str('Melyik platform kész fájlja kerüljön a telefonra: android (alapértelmezés) vagy windows.') },
    ['app']),
  T('list_apps', 'A TreeApps stúdió appjainak listája: azonosító, név, állapot (piszkozat vagy közzétéve), hány képernyős, milyen platformokra van kész fordítás, nyilvános cím, munkamappák. Kezdd ezzel, ha a felhasználó egy meglévő appját akarja módosítani, fordítani vagy telepíteni.',
    {}, []),
  T('publish_app', 'A TreeApp közzététele a WebPages alá: a https://treeai-app.web.app/pages/<id> címen elérhető lesz böngészőből (telefonon is), az app előnézete fut a látogató böngészőjében. Újraközzétételkor a legfrissebb változat kerül fel.',
    { app: str('Az app azonosítója vagy neve.') }, ['app']),
  T('unpublish_app', 'A TreeApp közzétételének visszavonása: a nyilvános cím többé nem szolgál ki, az app és a munkamappája megmarad, később újra közzétehető.',
    { app: str('Az app azonosítója vagy neve.') }, ['app']),
  T('delete_app', 'TreeApp törlése: a közzétett változat a Firebase-ből is törlődik, és a helyi munkamappa (Android/Windows/iOS források, kész APK/EXE) is. Ez nem visszavonható.',
    { app: str('Az app azonosítója vagy neve.') }, ['app']),
  /* 0.4.2 – TreeDocs (.treedocs) + TreeSlides (.treeslides): minden TreeBit és TreeByte eléri. */
  T('tree_docs_list', 'A TreeDocs dokumentumok listája: azonosító, cím, állapot (piszkozat vagy közzétéve), nyilvános cím, módosítás ideje. Kezdd ezzel, ha a felhasználó egy meglévő dokumentumot említ.', {}, []),
  T('tree_docs_get', 'Egy TreeDocs dokumentum tartalma: cím, a szöveg formázás nélkül és a nyers HTML (címsorok, félkövér, listák, táblázat, kép). Szerkesztés előtt olvasd el.', { id: str('A dokumentum azonosítója vagy címe.') }, ['id']),
  T('tree_docs_create', 'Új TreeDocs dokumentum létrehozása (a .treedocs az eredeti, szerkeszthető formátum: zip + JSON + beágyazott képek). Adhatsz kész HTML-t (html), Markdown-t (markdown) vagy egy sablon azonosítóját (template: blank, meeting, report, letter, article, todo vagy saját sablon). A dokumentum a TreeDocs stúdióban (Dokumentumok panel) jelenik meg, a válaszban kártya (Megnyitás) látszik.', { title: str('A dokumentum címe (ez lesz a fájl neve és az azonosító alapja is).'), html: str('A teljes dokumentum HTML-tartalma (opcionális).'), markdown: str('Markdown tartalom (opcionális; HTML-lé alakítjuk).'), template: str('Sablon azonosítója (opcionális).'), header: str('Fejléc szövege (opcionális).'), footer: str('Lábléc szövege (opcionális).') }, ['title']),
  T('tree_docs_edit', 'Meglévő TreeDocs dokumentum szerkesztése. Az egész tartalom cseréje: html vagy markdown megadása (mode=replace, alapértelmezés). Hozzáfűzés a végéhez: mode=append (html/markdown). Beszúrás az elejére: mode=prepend. Rész keresése és cseréje: find + replace (minden előfordulás; a find lehet sima szöveg vagy HTML). Cím, fejléc, lábléc, vízjel, oldalbeállítás (méret, tájolás, margó) és megjegyzések is módosíthatók.', { id: str('A dokumentum azonosítója vagy címe.'), html: str('Új HTML-tartalom vagy a hozzáfűzendő/beszúrandó rész.'), markdown: str('Új Markdown-tartalom vagy a hozzáfűzendő rész (opcionális; HTML-lé alakítjuk).'), mode: str('replace | append | prepend (opcionális).'), find: str('Keresett szöveg (opcionális).'), replace: str('A keresett szöveg helyére kerülő szöveg (opcionális).'), title: str('Új cím (opcionális).'), header: str('Új fejléc (opcionális).'), footer: str('Új lábléc (opcionális).'), watermark: str('Vízjel szövege (opcionális; üres szöveg törli).'), pageSetup: { type: 'object', description: 'Oldalbeállítás: size (A4|Letter|A5|A3), orientation (portrait|landscape), margin (mm, 5–45).' }, comments: { type: 'array', items: { type: 'object' }, description: 'Új megjegyzések: [{text, quote, author}].' } }, ['id']),
  T('tree_docs_ai', 'AI-val ír a dokumentumba: task = write (új rész egy utasításból), continue (folytatás), rewrite (átfogalmazás), shorten (rövidítés), translate (fordítás, targetLang), table (táblázat generálása), outline (vázlat). Az eredmény a dokumentum végéhez kerül (mode=append, alapértelmezés), az elejére (prepend), vagy a find szöveg helyére (replace), illetve az egész tartalmat lecseréli (mode=replace-all). A mentés automatikus.', { id: str('A dokumentum azonosítója vagy címe.'), task: str('write | continue | rewrite | shorten | translate | table | outline.'), instruction: str('Utasítás, téma vagy kérés (opcionális).'), targetLang: str('A fordítás nyelve (translate esetén, pl. angol).'), text: str('A feldolgozandó rész (opcionális; ha nincs, a dokumentum teljes szövegét használja).'), mode: str('append | prepend | replace | replace-all (opcionális).'), find: str('Ha mode=replace: a lecserélendő rész szövege (opcionális).') }, ['id', 'task']),
  T('tree_docs_export', 'TreeDocs dokumentum exportálása PDF vagy Word (.docx, a képekkel együtt) formátumba. A fájl a megadott útvonalra (path) vagy a munkaterület exports mappájába kerül; a válaszban a teljes útvonal és a méret.', { id: str('A dokumentum azonosítója vagy címe.'), format: str('pdf vagy docx.'), path: str('A célfájl útvonala (opcionális).') }, ['id']),
  T('tree_docs_publish', 'TreeDocs dokumentum közzététele a webre a WebPages mechanizmusával: a dokumentum olvasható, formázott változata a https://treeai-app.web.app/pages/<id> címen bárki számára megnyílik. A válaszban kártya (Megnyitás, Másolás) jelenik meg.', { id: str('A dokumentum azonosítója vagy címe.') }, ['id']),
  T('tree_docs_unpublish', 'A TreeDocs dokumentum webes közzétételének visszavonása: a /pages/<id> cím erre nem szolgál ki többé, a dokumentum megmarad.', { id: str('A dokumentum azonosítója vagy címe.') }, ['id']),
  T('tree_docs_template', 'TreeDocs sablon mentése. Meglévő dokumentumból (fromId) vagy közvetlenül HTML-ből (name + html). Az így mentett sablon a TreeDocs sablonlistájában jelenik meg, és a felhasználó új dokumentumot kezdhet vele.', { name: str('A sablon neve.'), fromId: str('Melyik dokumentumból (azonosító vagy cím; opcionális).'), html: str('A sablon HTML-tartalma (opcionális, ha nincs fromId).'), description: str('Rövid leírás (opcionális).') }, ['name']),
  T('tree_slides_list', 'A TreeSlides diasorok listája: azonosító, cím, diaszám, állapot (piszkozat vagy közzétéve), nyilvános cím, módosítás ideje.', {}, []),
  T('tree_slides_get', 'Egy TreeSlides diasor tartalma JSON-ban: cím, téma, diák (elrendezés: title, section, bullets, image, two-col, quote, code, table, chart, blank; cím, alcím, felsorolás, kép, kétoszlopos részek, idézet, kód, táblázat, diagram, előadói jegyzet).', { id: str('A diasor azonosítója vagy címe.') }, ['id']),
  T('tree_slides_create', 'Új TreeSlides diasor létrehozása (a .treeslides az eredeti, szerkeszthető formátum: zip + JSON + beágyazott képek). Ha megadod a prompt-ot, az AI készíti el a diákat (count darab, alap 6); vagy közvetlenül átadhatod a diákat (slides JSON-tömb); vagy egy sablont (template: blank, pitch, lesson, report, product). A válaszban kártya (Megnyitás, Lejátszás) jelenik meg.', { title: str('A diasor címe.'), prompt: str('Leírás a diasor témájáról – ebből az AI készíti a diákat (opcionális).'), count: str('A diák száma (3–12, opcionális).'), slides: { type: 'array', items: { type: 'object' }, description: 'Diák JSON-tömbje közvetlenül (opcionális).' }, template: str('Sablon azonosítója (opcionális).'), theme: str('Téma azonosítója: forest, paper, midnight, sunrise, ocean, mono (opcionális).') }, ['title']),
  T('tree_slides_edit', 'TreeSlides diasor szerkesztése. op = add_slide (új dia az index helyre; a slide a dia tartalma), update_slide (a slideIndex diát módosítja a slide mezőivel), delete_slide (slideIndex), move_slide (slideIndex → toIndex), duplicate_slide (slideIndex), set_notes (slideIndex, notes), set_theme (theme), set_title (title), set_slides (az összes dia cseréje), set_show_numbers (showNumbers), set_transition (slideIndex, transition: none|fade|slide|zoom|flip|push), set_animation (slideIndex, anim: none|fade|up|left|zoom). Az update_slide a dia bármely mezőjét módosíthatja (title, subtitle, bullets, image, left, right, quote, code, table, chart, transition, anim, bg, notes, layout).', { id: str('A diasor azonosítója vagy címe.'), op: str('add_slide | update_slide | delete_slide | move_slide | duplicate_slide | set_notes | set_theme | set_title | set_slides | set_show_numbers | set_transition | set_animation.'), slideIndex: str('A dia sorszáma 1-től (opcionális).'), toIndex: str('A mozgatás cél-sorszáma 1-től (opcionális).'), showNumbers: { type: 'boolean', description: 'set_show_numbers: diaszámozás be/ki.' }, transition: str('set_transition: none|fade|slide|zoom|flip|push.'), anim: str('set_animation: none|fade|up|left|zoom.'), slide: { type: 'object', description: 'A dia tartalma (opcionális).' }, slides: { type: 'array', items: { type: 'object' }, description: 'Az összes dia új tömbje (set_slides esetén).' }, notes: str('Előadói jegyzet (opcionális).'), theme: str('Téma azonosítója (opcionális).'), title: str('Új cím (opcionális).') }, ['id', 'op']),
  T('tree_slides_ai', 'AI a TreeSlides diasorhoz: op = deck (a teljes diasor újragenerálása egy leírásból, prompt, count), slide (egy dia átírása: slideIndex + instruction), notes (előadói jegyzet a diára: slideIndex), image (kép generálása a diára: slideIndex, opcionális imagePrompt; a kép bekerül a diára). A mentés automatikus.', { id: str('A diasor azonosítója vagy címe.'), op: str('deck | slide | notes | image.'), prompt: str('Leírás a teljes diasorhoz (deck) vagy kép leírás (image, opcionális).'), slideIndex: str('A dia sorszáma 1-től (opcionális).'), instruction: str('A dia átírásának kérése (slide, opcionális).'), count: str('A diák száma a deck op-hoz (opcionális).'), imagePrompt: str('Képleírás (opcionális; ha nincs, az AI írja le a dia alapján).') }, ['id', 'op']),
  T('tree_slides_export', 'TreeSlides diasor exportálása PDF vagy PowerPoint (.pptx: minden elrendezés, diagram, kép, táblázat, előadói jegyzet) formátumba. A fájl a megadott útvonalra (path) vagy a munkaterület exports mappájába kerül.', { id: str('A diasor azonosítója vagy címe.'), format: str('pdf vagy pptx.'), path: str('A célfájl útvonala (opcionális).') }, ['id']),
  T('tree_slides_publish', 'TreeSlides diasor közzététele a webre: a diák bemutatóként (nyilakkal lapozható) megnyílnak a https://treeai-app.web.app/pages/<id> címen, bárki megnyithatja. A válaszban kártya jelenik meg.', { id: str('A diasor azonosítója vagy címe.') }, ['id']),
  T('tree_slides_unpublish', 'A TreeSlides diasor webes közzétételének visszavonása; a diasor megmarad.', { id: str('A diasor azonosítója vagy címe.') }, ['id']),
  T('team_add_task', 'Feladat felvétele a Byte-csapat közös táblájára. A csapatvezető a legkevésbé terhelt TreeByte-nak osztja ki (vagy megadhatod te az assignee-ben). Több TreeByte párhuzamosan dolgozik rajta.', { title: str('A feladat rövid címe.'), brief: str('A feladat részletes leírása, amit a TreeByte megkap (opcionális; ha nincs, a cím).'), assignee: str('Melyik TreeByte kapja (opcionális; üresen a csapatvezető osztja ki).') }, ['title']),
  T('team_board', 'A Byte-csapat közös feladattáblájának megtekintése: ki min dolgozik, mi készült el, mi az eredmény.', {}, []),
  T('team_assign', 'Csapadfeladat kiosztása egy TreeByte-nak.', { id: str('A feladat azonosítója.'), agent: str('A TreeByte neve vagy azonosítója.') }, ['id', 'agent']),
  T('team_run', 'A csapattábla feladatainak futtatása: az összes nyitott feladatot kiosztja és párhuzamosan futtatja (legfeljebb 3 egyszerre), vagy csak a megadott azonosítójút. A válaszban megjelenő eredmények a táblára is felkerülnek.', { ids: str('Egy vagy több feladat azonosítója vesszővel elválasztva (opcionális; ha nincs, minden nyitott feladat).'), parallel: str('Hány TreeByte dolgozzon egyszerre (1–6, alap: 3).') }, []),
  T('team_remove_task', 'Csapadfeladat törlése a tábláról.', { id: str('A feladat azonosítója.') }, ['id']),
  T('tree_slides_template', 'TreeSlides sablon mentése: meglévő diasorból (fromId) vagy közvetlenül diákkal (name + slides) és témával. Az így mentett sablon a TreeSlides sablonlistájában jelenik meg.', { name: str('A sablon neve.'), fromId: str('Melyik diasorból (azonosító vagy cím; opcionális).'), slides: { type: 'array', items: { type: 'object' }, description: 'A sablon diái (opcionális, ha nincs fromId).' }, theme: str('Téma azonosítója (opcionális).'), description: str('Rövid leírás (opcionális).') }, ['name']),
  /* 0.5.0: felhőszinkron állapota és indítása – titkot (szinkronkódot, API-kulcsot) soha nem ad vissza. */
  /* 0.6.0: univerzális fájlkonvertáló és a PDF Szerkesztő motorjának AI-eszközei. */
  T('convert_file', 'Fájl átalakítása más formátumba az univerzális konvertálóval. Dokumentum (docx, doc, rtf, odt, treedocs, pdf) → PDF, DOCX, HTML, Markdown, TXT, RTF, ODT, EPUB, .treedocs; diasor (treeslides, pptx, ppt) → PDF, PPTX, képek (PNG), HTML; PDF → Word, Excel, PowerPoint, kép, szöveg, HTML, Markdown; táblázat (xlsx, xls, csv, ods) → xlsx, csv, json, html, pdf; kép (png, jpg, webp, svg, heic, ico, gif, bmp) → egymásba és PDF; szöveg/kód (md, html, json, xml, yaml, txt) → egymásba; archívum (zip, rar, 7z) → zip, 7z. A konvertált fájl új néven mentődik, az eredeti megmarad. Ha a target üres, felsorolja a lehetséges célformátumokat.', { path: str('A forrásfájl útvonala (a munkaterülethez képest vagy abszolút).'), target: str('A célformátum kiterjesztése pont nélkül, pl. "pdf", "docx", "md", "png". Ha üres, a lehetséges célokat adja vissza.'), out_path: str('A kimeneti fájl útvonala (opcionális; alapból a forrás mellett, új néven).') }, ['path']),
  T('pdf_open', 'PDF megnyitása a PDF Szerkesztő motorjával: oldalszám, oldalméretek, szövegréteg, űrlapmezők, metaadatok. A válaszban kapott session azonosítóval hívhatók a pdf_edit_file, pdf_search, pdf_ocr, pdf_save, pdf_convert eszközök.', { path: str('A PDF útvonala.') }, ['path']),
  T('pdf_edit_file', 'PDF szerkesztése a PDF Szerkesztő motorjával (pdf-lib), a műveleteket sorban alkalmazza, majd menti. Az ops tömb elemei (mindegyiknek type mezője): rotate {pages, degrees}; delete {pages}; reorder {order}; duplicate {pages}; insert_blank {at, width, height}; insert_image {image, at} vagy {image, page, x, y, width, height}; merge {file, at}; extract {pages, out}; text {page, x, y, text, size, font, color, opacity, rotate}; image {page, image, x, y, width, height, opacity}; rect {page, x, y, width, height, color, fill, strokeWidth, opacity}; ellipse {page, x, y, width, height, color, fill, strokeWidth}; line {page, x1, y1, x2, y2, color, width}; freehand {page, points:[[x,y],…], color, width}; highlight {page, x, y, width, height, color, opacity}; note {page, x, y, text, color}; stamp {page, x, y, text, color, size}; signature {page, x, y, image, width, height}; watermark {text, size, opacity, color, diagonal, pages}; pagenumbers {format, size, color, position, start, pages}; headerfooter {header, footer, size, color, pages}; redact {page, x, y, width, height}; form_fill {fields:{név: érték}}; form_flatten; form_add {page, x, y, width, height, name, kind: text|checkbox, value}; meta {title, author, subject, keywords, creator, producer}; edit_text {page, find: a régi szöveg, text: az új szöveg, size?, font?, color?, cover? (a takaró szín, alapból fehér), wrapWidth?} – a meglévő szöveget a helyén átírja ugyanakkora betűmérettel, a sor szélességére újratördelve (a régit letakarja); protect {userPassword, ownerPassword, permissions: {printing: false|true, copying, modifying, annotating, fillingForms, documentAssembly}, algorithm: AES-256|AES-128} – jelszavas védelem és jogosultsági zászlók (a mentéskor érvényesül); unprotect – a védelem kikapcsolása; compress. A koordináták pontban (1/72 hüvelyk) a látható oldal bal felső sarkából. Ha nincs session, a path-ból nyitja meg. Alapból az eredeti fájlba ment (biztonsági másolat készül); out_path-tal máshova.', { path: str('A PDF útvonala (ha nincs session).'), session: str('A pdf_open-tól kapott session azonosító (opcionális).'), ops: { type: 'array', items: { type: 'object' }, description: 'A műveletek sorban; mindegyik egy objektum type mezővel és a hozzá tartozó paraméterekkel.' }, out_path: str('A kimeneti PDF útvonala (opcionális; alapból az eredeti fájl).'), save: { type: 'boolean', description: 'Mentés a műveletek után (alapból true).' } }, ['ops']),
  T('pdf_search', 'Keresés egy megnyitott PDF szövegében (oldalanként, az előfordulás környezetével).', { path: str('A PDF útvonala (ha nincs session).'), session: str('A session azonosító (opcionális).'), query: str('A keresett szöveg.') }, ['query']),
  T('pdf_ocr', 'Szöveg kiolvasása (OCR) egy PDF-ből vagy annak egy oldaláról – szkennelt PDF-hez is. Magyar és angol nyelvet ismer.', { path: str('A PDF útvonala (ha nincs session).'), session: str('A session azonosító (opcionális).'), lang: str('Nyelvek, pl. "hun+eng" (alapból a beállított).'), page: { type: 'number', description: 'Csak ez az oldal (1-től, opcionális).' }, maxPages: { type: 'number', description: 'Legfeljebb hány oldal (opcionális).' } }, []),
  T('pdf_batch', 'Kötegelt PDF-feldolgozás egyszerre több fájlon: tömörítés (compress), vízjel (watermark), OCR (ocr), konvertálás (convert), jelszavas védelem (protect), metaadat-törlés (meta), forgatás (rotate), oldalszámozás (pagenumbers), fejléc/lábléc (headerfooter). A kész fájlok a megadott mappába (out_dir) vagy a forrás melletti „TreeAI-köteg” mappába kerülnek; egy hibás fájl nem állítja meg a többit.', { files: { type: 'array', items: { type: 'string' }, description: 'A PDF fájlok útvonalai.' }, action: str('A művelet: compress, watermark, ocr, convert, protect, meta, rotate, pagenumbers, headerfooter.'), options: { type: 'object', description: 'A művelet beállításai: watermark {text, size, opacity, color}; convert {target: docx|xlsx|pptx|txt|html|md|png}; protect {userPassword, ownerPassword, permissions}; ocr {lang}; rotate {degrees}; compress {rasterize: true/false, quality, scale}; meta {remove: true}.', additionalProperties: true }, out_dir: str('A kimeneti mappa (opcionális).') }, ['files', 'action']),
  T('pdf_sync', 'A PDF Szerkesztő fájljainak titkosított, darabonkénti felhőszinkronja: minden PDF külön, csak a változott részek mennek fel, megszakítás után folytatható, offline is működik, ütközésnél a legfrissebb nyer. action: status (állapot), list (szinkronizált fájlok), add (PDF felvétele: path), remove (törlés a felhőből: id), sync (azonnali szinkron).', { action: str('A művelet: status, list, add, remove vagy sync.'), path: str('A PDF útvonala (add).'), id: str('A szinkronizált PDF azonosítója (remove).') }, ['action']),
  T('collab_share', 'Megosztás és közös szerkesztés több TreeAI-felhasználóval titkosított szobákon át (TreeDocs, TreeSlides, PDF). action: list (szobák), create (új szoba: kind, id, title, payload – a payload a dokumentum JSON szövege), join (csatlakozás: code), push (feltöltés: code, kind, id, title, payload, force), pull (frissítés: code), items (a szoba tartalma: code), comments (megjegyzések: code, kind, id), comment (új megjegyzés: code, kind, id, text), presence (kik vannak a szobában: code).', { action: str('A művelet: list, create, join, push, pull, items, comments, comment vagy presence.'), code: str('A megosztási kód.'), kind: str('docs, slides vagy pdf.'), id: str('A dokumentum azonosítója.'), title: str('A dokumentum címe.'), payload: str('A dokumentum tartalma (JSON szöveg).'), force: { type: 'boolean', description: 'Ütközésnél a saját változat felülírása.' }, text: str('A megjegyzés szövege.'), author: str('A szerző neve.') }, ['action']),
  T('doc_spell', 'Helyesírás-ellenőrzés és elválasztás a beépített magyar és angol szótárral. text megadásával visszaadja a hibás szavakat és a javaslatokat; word megadásával elválasztja a szót (nyomtatásban/PDF-ben a sortöréshez).', { text: str('Az ellenőrizendő szöveg.'), lang: str('A nyelv: hu vagy en (alap: hu).'), word: str('Egy szó elválasztása.'), max: { type: 'integer', description: 'Legfeljebb hány hibát listázzon (alap 40).' } }, []),
  T('pdf_save', 'A PDF Szerkesztőben megnyitott (szerkesztett) PDF mentése. Alapból az eredeti fájlba (biztonsági másolattal), out_path-tal másik fájlba.', { session: str('A session azonosító.'), out_path: str('A kimeneti útvonal (opcionális).') }, ['session']),
  T('pdf_convert', 'PDF átalakítása más formátumba (Word .docx, Excel .xlsx, PowerPoint .pptx, kép .png, szöveg .txt, HTML, Markdown) az univerzális konvertálóval; a megnyitott, szerkesztett állapotból is.', { path: str('A PDF útvonala (ha nincs session).'), session: str('A session azonosító (opcionális).'), target: str('A célformátum: docx, xlsx, pptx, png, txt, html, md.'), out_path: str('A kimeneti fájl útvonala (opcionális).') }, ['target']),
  T('sync_status', 'A laptop és a telefon közötti felhőszinkron állapota: mi van bekapcsolva, mely adattípusok szinkronizálnak (beszélgetések, beállítások, memória, böngésző, és a többi adat: ügynökök, csapat, ütemezés, figyelők, makrók, tudásbázis, feladatok, promptok, csatornák, megjelenés), mikor volt az utolsó szinkron, mennyi ment fel/le, volt-e hiba. A szinkronkódot és más titkot nem adja vissza.', {}, []),
  T('sync_now', 'Felhőszinkron indítása most: a bekapcsolt adatok titkosítva felmennek a felhőbe és a másik eszköz (telefon vagy laptop) új adatai letöltődnek. Csak akkor fut, ha a felhasználó bekapcsolta a szinkront és megadta a szinkronkódot. A válasz az eredmény (felküldve, letöltve, törölve, kihagyva) és az új állapot.', {}, []),
];
const TOOL_NAMES = new Set(ALL_TOOLS.map((t) => t.function.name));

function getToolsForAgent(agent, { group = null, allowDelegate = false } = {}) {
  const caps = agent.capabilities || {};
  const names = new Set();
  if (caps.memory) names.add('memory_add').add('memory_update').add('memory_remove').add('memory_list');
  if (caps.notes) names.add('note_create').add('note_search').add('note_read').add('note_update');
  if (caps.files) names.add('list_files').add('read_file').add('write_file').add('delete_file').add('search_files').add('import_file').add('ocr_file');
  if (caps.shell) names.add('run_shell').add('open_app');
  if (caps.web) names.add('web_search').add('web_fetch');
  if (caps.knowledge) names.add('kb_search');
  // A Fájltudás minden TreeBit és TreeByte számára közös és elérhető.
  names.add('fk_list').add('fk_read').add('fk_write');
  // A „+ File” szerkesztő is közös: minden TreeBit és TreeByte chat eléri a nyitott dokumentumokat.
  names.add('editor_list').add('editor_read').add('editor_edit').add('editor_write').add('editor_save');
  // Megnyitott hang/videó átírása beszédleírás-szolgáltatással.
  names.add('media_transcribe');
  // Köztes chat-üzenet: minden TreeBit és TreeByte küldhet több üzenetet egymás után.
  names.add('send_message');
  // Helyzet, időjárás, útvonal, árfolyam és diagram-kártyák: minden TreeBit és TreeByte eléri.
  names.add('get_location').add('weather_forecast').add('route_plan').add('fx_rates').add('make_chart');
  // Kép készítése a chatben: a kép kártyaként jelenik meg, és a Festés panelen szerkeszthető.
  names.add('generate_image');
  // 0.3.9: meglévő kép átgenerálása utasítással (kép-a-képből, vagy a kép leírása + utasítás alapján).
  names.add('regenerate_image');
  // Bevásárlókosár több áruházból: minden TreeBit és TreeByte eléri. A cím és a kártya a titkos tárolóban van, az AI nem látja.
  names.add('shop_search').add('shop_product').add('basket_add').add('basket_update').add('basket_remove').add('basket_show').add('basket_clear').add('shop_profile').add('shop_setup').add('shop_checkout');
  // 0.3.0: háttérfeladatok, makrók, visszavonás és mappa-figyelők – minden TreeBit és TreeByte eléri.
  names.add('job_start').add('job_list').add('job_status').add('job_cancel').add('job_resume');
  names.add('macro_list').add('macro_run').add('macro_record_start').add('macro_record_stop').add('macro_delete');
  names.add('undo_last').add('undo_list');
  names.add('watch_add').add('watch_list').add('watch_remove').add('watch_toggle');
  // 0.3.5: távoli vezérlés – a párosított telefon (és a telefonról a laptop) vezérlése minden TreeBit és TreeByte számára.
  names.add('remote_screen').add('remote_click').add('remote_swipe').add('remote_key').add('remote_type').add('remote_app').add('remote_push_file').add('remote_pull_file').add('remote_ctl_start').add('remote_ctl_stop');
  // 0.4.1: WebPages – minden TreeBit és TreeByte készíthet és tehet közzé weboldalt.
  names.add('create_page').add('publish_page').add('update_page').add('unpublish_page').add('list_pages').add('delete_page');
  // 0.4.2: TreeDocs és TreeSlides – minden TreeBit és TreeByte készíthet, szerkeszthet, exportál és közzétehet dokumentumot és diasort.
  names.add('tree_docs_list').add('tree_docs_get').add('tree_docs_create').add('tree_docs_edit').add('tree_docs_ai').add('tree_docs_export').add('tree_docs_publish').add('tree_docs_unpublish').add('tree_docs_template');
  names.add('tree_slides_list').add('tree_slides_get').add('tree_slides_create').add('tree_slides_edit').add('tree_slides_ai').add('tree_slides_export').add('tree_slides_publish').add('tree_slides_unpublish').add('tree_slides_template');
  // 0.4.3: Játékok – minden TreeBit és TreeByte készíthet, módosíthat, előnézhet és közzétehet HTML5 játékot.
  names.add('create_game').add('update_game').add('rebuild_game').add('preview_game').add('publish_game').add('unpublish_game').add('list_games').add('delete_game');
  // 0.4.4: TreeD (3D stúdió) – minden TreeBit és TreeByte készíthet, módosíthat, előnézhet, exportálhat és közzétehet 3D modellt.
  names.add('create_3d').add('update_3d').add('preview_3d').add('export_3d').add('publish_3d').add('unpublish_3d').add('list_3d').add('delete_3d');
  // 0.6.0: univerzális fájlkonvertáló és a PDF Szerkesztő eszközei – minden TreeBit és TreeByte eléri.
  names.add('convert_file').add('pdf_open').add('pdf_edit_file').add('pdf_search').add('pdf_ocr').add('pdf_save').add('pdf_convert');
  // 0.4.6: TreeApps (app-stúdió) – minden TreeBit és TreeByte készíthet, módosíthat, fordíthat, telepíthet és közzétehet appot.
  names.add('create_app').add('update_app').add('build_app').add('install_app').add('list_apps').add('publish_app').add('unpublish_app').add('delete_app');
  names.add('ios_status').add('ios_download').add('ios_xtool').add('ios_github');
  if (caps.browser) names.add('browser');
  // 0.4.9: a beépített böngésző adatai (előzmények, könyvjelzők, beállítások, jelszó-metaadatok) minden TreeBit és TreeByte számára.
  names.add('browser_history').add('browser_bookmarks').add('browser_settings').add('browser_passwords');
  // 0.5.0: felhőszinkron állapotának lekérése és indítása (titkot nem olvas).
  names.add('sync_status').add('sync_now');
  if (caps.secrets) names.add('request_secret').add('fill_secret').add('list_secrets');
  if (caps.screen) names.add('screen_screenshot').add('screen_click').add('screen_type').add('screen_key');
  if (caps.collaboration) {
    names.add('task_create').add('task_update').add('task_list').add('handoff_task').add('message_agent').add('share_page');
    if (group && allowDelegate) names.add('delegate_task');
  }
  return ALL_TOOLS.filter((t) => names.has(t.function.name));
}

/* ------------------------------ segédfüggvények ------------------------- */

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function formatBytes(n) {
  if (n === null || n === undefined) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function safeName(name) {
  return String(name || 'file').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || 'file';
}

function binaryLooksBinary(buffer) {
  const len = Math.min(buffer.length, 4096);
  for (let i = 0; i < len; i++) if (buffer[i] === 0) return true;
  return false;
}


/* ---------------------- 0.3.5: távoli vezérlés segédek ---------------------- */
const PHONE_APPROVAL_MS = 60000;   // ennyit várunk a telefon jóváhagyására
const PHONE_PUSH_MAX = 4.5 * 1024 * 1024;
function remoteSleep(ms) { return new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); }); }
function resolveRemoteDevice(remote, ref) {
  const devs = (remote && typeof remote.devices === 'function' ? remote.devices() : []) || [];
  if (!devs.length) throw new Error('Nincs párosított telefon. A Távoli elérés panelen párosítsd a TreeAI Android appot (kód vagy QR).');
  const raw = String(ref == null ? '' : ref).trim();
  if (!raw) {
    if (devs.length === 1) return devs[0];
    throw new Error(`Több párosított eszköz van (${devs.map((d) => d.name || d.id).join(', ')}); add meg a nevét a device mezőben.`);
  }
  const q = raw.toLowerCase();
  const dev = devs.find((d) => d.id === raw) || devs.find((d) => String(d.name || '').toLowerCase() === q) || devs.find((d) => String(d.name || '').toLowerCase().includes(q) || q.includes(String(d.name || '').toLowerCase()));
  if (!dev) throw new Error(`Nincs ilyen párosított eszköz: ${raw}. Párosítottak: ${devs.map((d) => d.name || d.id).join(', ')}.`);
  return dev;
}
async function waitPhoneActive(pc, deviceId, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const a = pc.active(deviceId);
    if (a) return a;
    const st = pc.status(deviceId).find((x) => x.deviceId === deviceId && (x.state === 'pending' || x.state === 'granted'));
    if (!st) return null; // elutasítva vagy lejárt
    await remoteSleep(600);
  }
  return null;
}
function guessMime(name) {
  const ext = path.extname(String(name || '')).toLowerCase();
  const map = { '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.csv': 'text/csv', '.html': 'text/html', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  return map[ext] || 'application/octet-stream';
}

/* -------------------------------- végrehajtó ----------------------------- */

function createExecutor(context) {
  const {
    agent, conversation, group = null, runId, emit, rpc,
    requestApproval, requestSecret, getActiveBrowserTarget, runSubAgent, signal
  } = context;

  const workspace = store.workspaceDir(agent.id);
  let currentToolCallId = null;
  // A körben kiolvasott termékek (URL → termékadat), hogy a basket_add ne töltsön le újra mindent.
  const productCache = new Map();

  /* ---- bevásárlókosár: a kosár a beszélgetésen él, a cím és a kártya a titkos tárolóban ---- */
  function ensureBasket() {
    if (!conversation) return [];
    if (!Array.isArray(conversation.basket)) conversation.basket = [];
    return conversation.basket;
  }
  function saveBasket(next) {
    if (!conversation) return;
    conversation.basket = Array.isArray(next) ? next : [];
    try { store.saveConversation(conversation); } catch (_) { /* ignore */ }
    try { emit('basket:changed', { conversationId: conversation.id }); } catch (_) { /* ignore */ }
  }
  function loadShopProfile() {
    /* 0.5.1: a profil a shopstore-on át él, hogy a titkosított szinkron ugyanazt lássa. */
    try { return require('./shopstore').profile(); } catch (_) { return { addressId: null, cardId: null, updatedAt: '' }; }
  }
  function saveShopProfile(p) {
    try { require('./shopstore').save(p); } catch (_) { /* ignore */ }
  }

  function resolveAgentRef(ref) {
    if (!ref) return null;
    const q = String(ref).trim().toLowerCase();
    const list = store.listAgents();
    return list.find((a) => a.id.toLowerCase() === q || a.name.toLowerCase() === q)
      || list.find((a) => a.name.toLowerCase().includes(q) || q.includes(a.name.toLowerCase()))
      || null;
  }

  // A „+ File” szerkesztő dokumentumának azonosítása id, név vagy útvonal alapján.
  function resolveEditorDoc(ref) {
    const q = String(ref == null ? '' : ref).trim();
    const docs = ed.list();
    if (!q) {
      // nincs megadva: az utoljára módosított nyitott dokumentum
      if (!docs.length) return null;
      const latest = [...docs].sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)))[0];
      return ed.get(latest.id);
    }
    let hit = docs.find((d) => d.id === q);
    if (hit) return ed.get(hit.id);
    const lq = q.toLowerCase();
    hit = docs.find((d) => d.name.toLowerCase() === lq)
      || docs.find((d) => d.path && d.path.toLowerCase() === lq)
      || docs.find((d) => d.path && d.path.toLowerCase().endsWith(lq))
      || docs.find((d) => d.name.toLowerCase().includes(lq))
      || docs.find((d) => d.path && d.path.toLowerCase().includes(lq));
    return hit ? ed.get(hit.id) : null;
  }

  function agentLabel(a) {
    if (!a) return '?';
    return `${a.name} (${a.kind === 'byte' ? 'Byte' : 'Bit'})`;
  }

  function allowedRoots() {
    const roots = [workspace];
    const access = agent.access || { mode: 'workspace', folders: [] };
    if (access.mode === 'folders') roots.push(...(access.folders || []));
    return roots;
  }

  function canRead(abs) {
    if (isInside(abs, workspace)) return true;
    try { const pr = pages.pagesRoot(); if (pr && isInside(pr, abs)) return true; } catch (_) { /* WebPages még nem indult */ }
    const access = agent.access || { mode: 'workspace', folders: [] };
    if (access.mode === 'computer') return true;
    if (access.mode === 'folders') return (access.folders || []).some((f) => isInside(abs, path.resolve(f)));
    return false;
  }

  async function ensureReadAccess(abs, reason = 'Olvasási engedély') {
    if (canRead(abs)) return { ok: true };
    const folder = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
    const res = await requestApproval({
      kind: 'read',
      title: reason,
      agentId: agent.id,
      path: abs,
      detail: `A(z) ${agent.name} olvasni szeretne ezen a helyen: ${abs}. Jelenlegi hozzáférése: ${accessLabel()}.`,
      allowRememberFolder: true,
      folder
    });
    if (!res || !res.approved) return { ok: false, error: 'A felhasználó nem engedélyezte a hozzáférést ehhez a helyhez.' };
    if (res.rememberFolder) {
      const access = agent.access || { mode: 'workspace', folders: [] };
      const folders = [...(access.folders || [])];
      if (!folders.includes(folder)) folders.push(folder);
      const updated = store.updateAgent(agent.id, { access: { mode: 'folders', folders } });
      if (updated) { agent.access = updated.access; emit('agents:changed'); }
    }
    return { ok: true };
  }

  function accessLabel() {
    const access = agent.access || { mode: 'workspace', folders: [] };
    if (access.mode === 'computer') return 'teljes gép (olvasás)';
    if (access.mode === 'folders') return `kiválasztott mappák (${(access.folders || []).length} db)`;
    return 'csak a saját munkaterület';
  }

  function resolvePath(input, { allowOutside = true } = {}) {
    const raw = String(input || '').trim();
    if (!raw) return { abs: workspace, inside: true, rel: '' };
    const expanded = expandPath(raw);
    const abs = path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(workspace, expanded);
    const inside = isInside(abs, workspace);
    if (!inside && !allowOutside) return { error: 'A munkaterületen kívüli útvonal nem engedélyezett ehhez a művelethez.' };
    return { abs, inside, rel: path.relative(workspace, abs).split(path.sep).join('/') };
  }
  /* 0.3.9: a relatív útvonal előbb a munkaterületen, majd az aktív projekten belül értendő. */
  function resolveAny(input) {
    const raw = String(input || '').trim();
    if (!raw) return { abs: workspace, inside: true, rel: '' };
    const r = resolvePath(raw);
    if (path.isAbsolute(expandPath(raw)) || fs.existsSync(r.abs)) return r;
    try {
      const pr = projects.resolveInProject(null, raw);
      if (pr.ok && fs.existsSync(pr.abs)) return { abs: pr.abs, inside: isInside(pr.abs, workspace), rel: raw };
    } catch (_) { /* ignore */ }
    return r;
  }

  async function ensureWriteAccess(abs, action = 'Fájl módosítása') {
    if (isInside(abs, workspace)) return { ok: true };
    try { const pr = pages.pagesRoot(); if (pr && isInside(pr, abs)) return { ok: true }; } catch (_) { /* WebPages még nem indult */ }
    const res = await requestApproval({
      kind: 'write',
      title: action,
      agentId: agent.id,
      path: abs,
      detail: `A(z) ${agent.name} a munkaterületén kívül szeretné módosítani: ${abs}`,
    });
    return res && res.approved ? { ok: true } : { ok: false, error: 'A felhasználó nem engedélyezte a munkaterületen kívüli módosítást.' };
  }

  function listDirectory(root, recursive = true, max = 300) {
    const rows = [];
    const walk = (dir, depth) => {
      if (rows.length >= max) return;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (rows.length >= max) return;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        let stat = null;
        try { stat = fs.statSync(full); } catch (_) { /* ignore */ }
        if (entry.isDirectory()) {
          rows.push({ path: full, dir: true, size: null, modified: stat ? stat.mtime.toISOString() : null });
          if (recursive && depth < 5) walk(full, depth + 1);
        } else {
          rows.push({ path: full, dir: false, size: stat ? stat.size : null, modified: stat ? stat.mtime.toISOString() : null });
        }
      }
    };
    walk(root, 0);
    return rows;
  }

  function formatList(rows, base) {
    if (!rows.length) return 'A mappa üres.';
    return rows.slice(0, 300).map((r) => {
      const shown = isInside(r.path, workspace) ? path.relative(workspace, r.path).split(path.sep).join('/') : r.path;
      return `${r.dir ? '📁' : '📄'} ${shown}${r.dir ? '/' : ` (${formatBytes(r.size)}, ${r.modified ? r.modified.slice(0, 10) : '?'})`}`;
    }).join('\n') + (rows.length > 300 ? '\n… (további találatok elrejtve)' : '');
  }

  function emitPanel(tab, extra = {}) {
    emit('panel:open', { tab, agentId: agent.id, auto: true, ...extra });
  }

  /* ---- 0.3.5: távoli vezérlés – a telefon munkamenete és parancsküldés ---- */
  async function remotePhoneSession(args = {}) {
    const r = context.remote;
    if (!r || !r.phoneCtl) throw new Error('A távoli vezérlés most nem érhető el.');
    const dev = resolveRemoteDevice(r, args.device);
    const pc = r.phoneCtl;
    let sess = pc.active(dev.id);
    if (sess) return { r, dev, pc, sess };
    await pc.request(dev.id, { want: 'screen' });
    sess = await waitPhoneActive(pc, dev.id, PHONE_APPROVAL_MS);
    if (!sess) {
      const st = pc.status(dev.id).find((x) => x.deviceId === dev.id);
      throw new Error(`A(z) ${dev.name} telefon nem engedélyezte a vezérlést${st && st.state === 'denied' ? ' (elutasította vagy nem válaszolt)' : ''}. A felhasználónak a telefonon a TreeAI jóváhagyó ablakában (zárt képernyőnél értesítésben) az „Engedélyezem” gombot kell nyomnia. A telefon legyen bekapcsolva – alvó állapotban is működik, a kérés felébreszti.`);
    }
    return { r, dev, pc, sess };
  }
  async function remoteCmd(args, cmd) {
    const { r, dev, pc, sess } = await remotePhoneSession(args);
    const res = await pc.sendCmd(dev.id, sess.sid, cmd);
    return { r, dev, pc, sess, res };
  }

  const handlers = {
    /* ---- 0.3.9: projektek, típus szerinti megnyitás, előnézet ---- */
    async list_projects() {
      const st = projects.publicState();
      if (!st.projects.length) return 'Még nincs hozzáadott projekt. A felhasználó a Fájlok panel „+ Projekt” gombjával adhat hozzá mappát; addig a munkaterület (workspace) használható.';
      return st.projects.map((p) => `${p.id === st.activeId ? '★ aktív' : '  '} ${p.name} – ${p.path}${p.exists ? '' : ' (a mappa nem található)'} [${p.id}]`).join('\n');
    },
    async open_project(args) {
      const q = String(args.project || '').trim();
      if (!q) return 'Hiba: add meg a projekt nevét, azonosítóját vagy mappaútvonalát.';
      const st = projects.publicState();
      let p = st.projects.find((x) => x.id === q)
        || st.projects.find((x) => x.name.toLowerCase() === q.toLowerCase())
        || st.projects.find((x) => x.path === path.resolve(q))
        || st.projects.find((x) => x.path.toLowerCase() === q.toLowerCase());
      if (!p) {
        try {
          if (fs.existsSync(q) && fs.statSync(q).isDirectory()) {
            const added = projects.add(q);
            if (added.ok) p = added.project;
          }
        } catch (_) { /* ignore */ }
      }
      if (!p) return `Hiba: nincs „${q}” nevű projekt, és ilyen mappa sem található. Elérhető projektek:\n${(await handlers.list_projects())}`;
      projects.setActive(p.id);
      return `Az aktív projekt most: ${p.name} (${p.path}). A Fájlok panel és a projekt-eszközök innen ezt használják.`;
    },
    async list_project_files(args) {
      let p = projects.getActive();
      if (args.project) {
        const q = String(args.project).trim();
        const st = projects.publicState();
        const found = st.projects.find((x) => x.id === q || x.name.toLowerCase() === q.toLowerCase() || x.path === path.resolve(q));
        p = found ? projects.get(found.id) : null;
      }
      if (!p) return 'Hiba: nincs aktív projekt. Használd az open_project eszközt, vagy a felhasználó adjon hozzá projektet a Fájlok panelen.';
      const depth = Math.max(1, Math.min(6, Number(args.depth) || 4));
      const t = projects.tree(p.id, { rel: args.path || '', maxDepth: depth, maxEntries: 600 });
      if (!t.ok) return `Hiba: ${t.error}`;
      const lines = [`Projekt: ${p.name} (${p.path})${args.path ? ' / ' + args.path : ''}`];
      const walk = (nodes, indent) => {
        for (const n of nodes) {
          if (lines.length >= 500) return;
          if (n.dir) { lines.push(`${indent}${n.name}/`); walk(n.children || [], indent + '  '); }
          else lines.push(`${indent}${n.name} (${n.kind}, ${n.size} B)`);
        }
      };
      walk(t.children, '');
      if (t.truncated) lines.push('… (a lista csonkolva, túl sok bejegyzés)');
      return lines.join('\n');
    },
    async open_file(args) {
      const target = resolveAny(args.path);
      if (!target.abs) return 'Hiba: hiányzik a fájl útvonala.';
      if (!fs.existsSync(target.abs)) return `Hiba: a fájl nem található: ${target.abs}`;
      try { if (fs.statSync(target.abs).isDirectory()) return `Hiba: ez egy mappa (${target.abs}). Fájlt adj meg; mappához a preview_project való.`; } catch (_) { /* ignore */ }
      const access = await ensureReadAccess(target.abs, 'Fájl megnyitása');
      if (access && access.ok === false) return `Hiba: ${access.error || 'nincs olvasási engedély'}`;
      let res = null;
      try { res = await rpc('files:openInTreeAI', { path: target.abs }); } catch (err) { res = { ok: false, error: err.message || String(err) }; }
      if (res && res.ok) return `Megnyitva: ${target.abs}\nHol nyílt meg: ${res.where || 'a megfelelő nézetben'}. A felhasználó ott szerkesztheti, te pedig az editor_* / read_file / write_file eszközökkel dolgozhatsz rajta.`;
      return `A fájl a gépen elérhető: ${target.abs}, de a felületi megnyitás most nem sikerült${res && res.error ? ' (' + res.error + ')' : ''}. Használd a read_file / editor_* eszközöket.`;
    },
    async preview_file(args) {
      const target = resolveAny(args.path);
      if (!target.abs) return 'Hiba: hiányzik a fájl útvonala.';
      const access = await ensureReadAccess(target.abs, 'Fájl előnézete');
      if (access && access.ok === false) return `Hiba: ${access.error || 'nincs olvasási engedély'}`;
      const r = await preview.previewFile(target.abs);
      if (!r.ok) return `Hiba: ${r.error}`;
      let where = '';
      try { const o = await rpc('preview:open', { url: r.url }); if (o && o.where) where = ` Megnyitva ${o.where}.`; } catch (_) { /* ignore */ }
      return `Előnézet kész (${r.kind}): ${r.url} – ${r.title}.${where}`;
    },
    async preview_project(args) {
      let abs = '';
      if (args.path) { const target = resolveAny(args.path); abs = target.abs; }
      else { const p = projects.getActive(); abs = p ? p.path : workspace; }
      if (!abs) return 'Hiba: nincs aktív projekt és nincs megadva mappa.';
      if (!fs.existsSync(abs)) return `Hiba: a mappa nem található: ${abs}`;
      const access = await ensureReadAccess(abs, 'Projekt előnézete');
      if (access && access.ok === false) return `Hiba: ${access.error || 'nincs olvasási engedély'}`;
      const r = await preview.previewProject(abs);
      if (!r.ok) return `Hiba: ${r.error}`;
      let where = '';
      try { const o = await rpc('preview:open', { url: r.url }); if (o && o.where) where = ` Megnyitva ${o.where}.`; } catch (_) { /* ignore */ }
      return `Projekt előnézet kész (${r.kind}): ${r.url} – ${r.root}${r.built ? ' (frissen lefordítva: npm run build)' : ''}.${where}`;
    },
    async list_files(args) {
      const target = args.path ? resolvePath(args.path) : { abs: workspace, inside: true };
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen mappa: ${target.abs}`;
      const stat = fs.statSync(target.abs);
      if (!stat.isDirectory()) return `Hiba: ez nem mappa: ${target.abs}`;
      if (!target.inside) {
        const perm = await ensureReadAccess(target.abs);
        if (!perm.ok) return `Hiba: ${perm.error}`;
      }
      const rows = listDirectory(target.abs, target.inside, 300);
      return `Mappa: ${target.inside ? 'munkaterület' : target.abs}\n${formatList(rows, workspace)}`;
    },

    async read_file(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const stat = fs.statSync(target.abs);
      if (stat.isDirectory()) return 'Hiba: ez egy mappa, nem fájl. Használd a list_files eszközt.';
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const max = Math.min(Math.max(Number(args.max_chars) || 80000, 1000), 200000);
      const buf = fs.readFileSync(target.abs);
      if (binaryLooksBinary(buf)) {
        return `Ez bináris fájl (${formatBytes(stat.size)}), nem olvasható szövegként. Útvonal: ${target.abs}`;
      }
      let text = buf.toString('utf8');
      let cut = false;
      if (text.length > max) { text = text.slice(0, max); cut = true; }
      return `# ${target.inside ? target.rel : target.abs} (${formatBytes(stat.size)})\n${text}${cut ? '\n… (csonkolva)' : ''}`;
    },

    async generate_image(args) {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) return 'Hiba: add meg a képleírást (prompt).';
      const size = ['1024x1024', '1024x1536', '1536x1024', '512x512'].includes(args.size) ? args.size : '1024x1024';
      const res = await imagegen.generate({ prompt, size, agentId: agent.id, count: 1 });
      if (!res.ok) return `Hiba: ${res.error || 'Nem sikerült képet készíteni.'}`;
      const f = res.files[0];
      return JSON.stringify({ ok: true, path: f.path, abs: f.abs, bytes: f.size, demo: !!res.demo, model: f.model || '', note: res.demo ? 'Demó módban helyi minta készült (nem AI-modell).' : 'A kép a chatben kártyaként megjelenik, a Festés panelen szerkeszthető.' });
    },
    async regenerate_image(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      if (!/^image\//i.test(String(target.mime || '')) && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(target.abs)) return 'Hiba: az átgenerálás csak képfájlt tud kezelni (png, jpg, webp, gif, bmp).';
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const size = ['1024x1024', '1024x1536', '1536x1024', '512x512'].includes(args.size) ? args.size : '1024x1024';
      const res = await imagegen.regenerate({ path: target.abs, instruction: String(args.instruction || ''), size, agentId: agent.id });
      if (!res.ok) return `Hiba: ${res.error || 'Nem sikerült átgenerálni a képet.'}`;
      const f = res.files[0];
      return JSON.stringify({ ok: true, path: f.path, abs: f.abs, bytes: f.size, demo: !!res.demo, model: f.model || '', method: res.method || '', note: res.note || (res.demo ? 'Demó módban helyi minta készült (nem AI-modell).' : 'Az új kép a chatben kártyaként jelenik meg, a Festés panelen tovább szerkeszthető.') });
    },
    async ocr_file(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const stat = fs.statSync(target.abs);
      if (stat.isDirectory()) return 'Hiba: ez egy mappa, nem fájl.';
      if (!ocr.isImage(target.abs) && !ocr.isPdf(target.abs)) return 'Hiba: az OCR csak képet (png, jpg, jpeg, webp, bmp, tif, tiff) vagy PDF-et tud feldolgozni.';
      if (stat.size > 40 * 1024 * 1024) return 'Hiba: a fájl túl nagy az OCR-hez (max 40 MB).';
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const cfg = store.getSettings().ocr || {};
      try {
        const out = await ocr.recognizeFile(target.abs, { lang: args.lang || cfg.languages || 'eng+hun', maxPages: Math.min(Number(args.max_pages) || cfg.maxPages || 8, 50) });
        const body = String(out.text || '').slice(0, 60000);
        return `# ${target.inside ? target.rel : target.abs} – OCR (${out.lang}, ${out.pages} oldal, bizonyosság ${Math.round(out.confidence || 0)}%)\n${body}`;
      } catch (err) { return `Hiba: az OCR nem sikerült: ${err.message || err}`; }
    },

    async image_edit(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      if (fs.statSync(target.abs).isDirectory()) return 'Hiba: ez egy mappa, nem képfájl.';
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      let outAbs = null;
      if (args.out_path) {
        const ot = resolvePath(args.out_path);
        if (ot.error) return `Hiba: ${ot.error}`;
        const wperm = await ensureWriteAccess(ot.abs, 'Kép mentése');
        if (!wperm.ok) return `Hiba: ${wperm.error}`;
        outAbs = ot.abs;
      } else {
        const wperm = await ensureWriteAccess(target.abs, 'Kép módosítása');
        if (!wperm.ok) return `Hiba: ${wperm.error}`;
      }
      try {
        const imageedit = require('./imageedit');
        const res = imageedit.edit(target.abs, args.ops || [], outAbs);
        if (!res.ok) return `Hiba: ${res.error}`;
        const rel = path.relative(workspace, res.path);
        const shown = rel && !rel.startsWith('..') ? rel : res.path;
        return `Kész: a kép szerkesztve (${res.width}×${res.height}, ${Math.round(res.bytes / 1024)} kB). Mentve: ${shown}. Műveletek: ${res.log.join(', ') || 'nincs'}.${res.note ? ' ' + res.note : ''}`;
      } catch (err) { return `Hiba: a képszerkesztés nem sikerült: ${err.message || err}`; }
    },
    async pdf_edit(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      let outAbs = null;
      if (args.out_path) {
        const ot = resolvePath(args.out_path);
        if (ot.error) return `Hiba: ${ot.error}`;
        const wperm = await ensureWriteAccess(ot.abs, 'PDF mentése');
        if (!wperm.ok) return `Hiba: ${wperm.error}`;
        outAbs = ot.abs;
      } else {
        const wperm = await ensureWriteAccess(target.abs, 'PDF módosítása');
        if (!wperm.ok) return `Hiba: ${wperm.error}`;
      }
      try {
        const pdfedit = require('./pdfedit');
        const opName = String(args.op || '').toLowerCase();
        if (opName === 'info') {
          const inf = await pdfedit.info(target.abs);
          return `PDF: ${inf.pages} oldal, szövegréteg: ${inf.textChars} karakter${inf.scanned ? ' (beszkennelt vagy alig van szöveg – OCR-rel olvasható)' : ''}.`;
        }
        if (opName === 'page_texts') {
          const pt = await pdfedit.pageTexts(target.abs, 40);
          const shown = pt.texts.map((t, i) => `--- ${i + 1}. oldal ---\n${t || '(nincs szövegréteg)'}`).join('\n');
          return `PDF: ${pt.pages} oldal${pt.limited ? ` (az első ${pt.texts.length} oldal szövege látszik)` : ''}.\n${shown}\n---\nEgy oldal szövegének cseréje: pdf_edit op=set_page_text, page=<oldalszám>, text=<az oldal új teljes szövege> (az adott oldal újratördelődik, a többi oldal és a képek érintetlenek).`;
        }
        if (opName === 'set_page_text') {
          const r = await pdfedit.setPageText(target.abs, args.page, args.text, outAbs);
          const rel = path.relative(workspace, r.path);
          return `Kész: a PDF ${args.page}. oldalának szövege lecserélve (${r.pages} oldal, ${Math.round(r.bytes / 1024)} kB). Mentve: ${rel && !rel.startsWith('..') ? rel : r.path}.`;
        }
        const res = await pdfedit.edit(target.abs, args.op, args, outAbs);
        if (!res.ok) return `Hiba: ${res.error}`;
        const rel = path.relative(workspace, res.path);
        return `Kész: a PDF szerkesztve (${res.pages} oldal, ${Math.round(res.bytes / 1024)} kB). Mentve: ${rel && !rel.startsWith('..') ? rel : res.path}. Művelet: ${res.log.join(', ')}.`;
      } catch (err) { return `Hiba: a PDF szerkesztése nem sikerült: ${err.message || err}`; }
    },
    /* ------------------------- 0.6.0 univerzális konvertáló ------------------------- */
    async convert_file(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      try {
        const convert = require('./convert');
        const tf = convert.targetsFor(target.abs);
        if (!tf.kind) return `Hiba: a(z) .${tf.ext} fájl átalakítása nem támogatott.`;
        const to = String(args.target || '').toLowerCase().replace(/^\./, '');
        if (!to) return `A(z) .${tf.ext} (${tf.label}) fájl lehetséges célformátumai: ${tf.targets.join(', ')}. Add meg a target mezőt.`;
        if (!tf.targets.includes(to)) return `Hiba: a(z) .${tf.ext} nem alakítható .${to} formátumba. Lehetséges: ${tf.targets.join(', ')}.`;
        let outAbs;
        if (args.out_path) {
          const ot = resolvePath(args.out_path);
          if (ot.error) return `Hiba: ${ot.error}`;
          const wperm = await ensureWriteAccess(ot.abs, 'Átalakított fájl mentése');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
          outAbs = /\.[a-z0-9]{1,6}$/i.test(ot.abs) ? ot.abs : `${ot.abs}.${to}`;
        } else {
          outAbs = convert.uniqueOut(target.abs, to);
          const wperm = await ensureWriteAccess(outAbs, 'Átalakított fájl mentése');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
        }
        const res = await convert.convertFile(target.abs, to, outAbs);
        const rel = path.relative(workspace, res.path);
        const shown = rel && !rel.startsWith('..') ? rel : res.path;
        let extra = '';
        if (res.files && res.files.length) extra = ` Képek (${res.files.length}): ${res.files.map((f) => path.basename(f)).join(', ')}.`;
        else if (res.note) extra = ' ' + res.note;
        return `Kész: „${path.basename(target.abs)}” → „${path.basename(res.path)}” (${tf.label} → .${to}, ${formatBytes(res.bytes)}). Mentve: ${shown}.${extra} Az eredeti fájl megmaradt.`;
      } catch (err) { return `Hiba: az átalakítás nem sikerült: ${err.message || err}`; }
    },
    /* ------------------------- 0.6.0 PDF Szerkesztő eszközei ------------------------- */
    async pdf_open(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      try {
        const pdfstudio = require('./pdfstudio');
        const inf = await pdfstudio.open(target.abs);
        const pgs = (inf.pages || []).slice(0, 8).map((p) => `${p.n}. oldal: ${Math.round(p.w)}×${Math.round(p.h)} pt`).join('; ');
        const fields = (inf.fields || []).map((f) => `${f.name} (${f.type}${f.value !== undefined && f.value !== '' ? ': ' + String(f.value).slice(0, 40) : ''})`).join(', ');
        return `PDF megnyitva: „${inf.name}” – ${inf.count} oldal, ${inf.textChars} karakter szövegréteg${inf.scanned ? ' (beszkennelt vagy alig van szövegréteg – OCR-rel olvasható: pdf_ocr)' : ''}. Session: ${inf.sessionId}.\nOldalak: ${pgs}${inf.count > 8 ? ' …' : ''}.${fields ? '\nŰrlapmezők: ' + fields : ''}\nSzerkesztés: pdf_edit_file (session: ${inf.sessionId}), keresés: pdf_search, OCR: pdf_ocr, mentés: pdf_save, átalakítás: pdf_convert.`;
      } catch (err) { return `Hiba: a PDF nem nyitható meg: ${err.message || err}`; }
    },
    async pdf_edit_file(args) {
      try {
        const pdfstudio = require('./pdfstudio');
        let sid = String(args.session || '').trim();
        if (!sid) {
          const target = resolvePath(args.path);
          if (target.error) return `Hiba: ${target.error}`;
          if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
          const perm = await ensureReadAccess(target.abs);
          if (!perm.ok) return `Hiba: ${perm.error}`;
          const opened = await pdfstudio.open(target.abs);
          sid = opened.sessionId;
        }
        let ops = args.ops;
        if (typeof ops === 'string') { try { ops = JSON.parse(ops); } catch (_) { ops = []; } }
        if (ops && typeof ops === 'object' && !Array.isArray(ops)) ops = [ops];
        if (!Array.isArray(ops) || !ops.length) return 'Hiba: add meg az ops tömböt (legalább egy művelet, pl. [{"type":"rotate","pages":[1],"degrees":90}]).';
        const logs = [];
        for (const raw of ops) {
          if (!raw || typeof raw !== 'object') continue;
          const op = { ...raw };
          if (!op.type && op.op) { op.type = op.op; delete op.op; }
          if (!op.type) return `Hiba: az egyik műveletből hiányzik a type mező: ${JSON.stringify(raw).slice(0, 120)}`;
          try {
            const r = await pdfstudio.apply(sid, op);
            logs.push(`${String(op.type)}${r && r.log ? ' (' + r.log + ')' : ''}`);
          } catch (err) {
            return `Hiba: a(z) ${logs.length + 1}. művelet (${String(op.type)}) nem sikerült: ${err.message || err}${logs.length ? '\nElőtte alkalmazva: ' + logs.join(', ') : ''}`;
          }
        }
        let saved = null;
        if (args.save !== false) {
          let outAbs = null;
          if (args.out_path) {
            const ot = resolvePath(args.out_path);
            if (ot.error) return `Hiba: ${ot.error}`;
            const wperm = await ensureWriteAccess(ot.abs, 'PDF mentése');
            if (!wperm.ok) return `Hiba: ${wperm.error}`;
            outAbs = /\.pdf$/i.test(ot.abs) ? ot.abs : `${ot.abs}.pdf`;
          } else {
            const inf0 = await pdfstudio.describe(sid);
            const wperm = await ensureWriteAccess(inf0.path, 'PDF módosítása');
            if (!wperm.ok) return `Hiba: ${wperm.error}`;
          }
          saved = await pdfstudio.save(sid, outAbs || undefined);
          try { emit('pdf:changed', { path: saved && saved.path }); } catch (_) { /* ignore */ }
        }
        const inf = await pdfstudio.describe(sid);
        const rel = saved && saved.path ? path.relative(workspace, saved.path) : '';
        const savedTxt = saved ? `\nMentve: ${rel && !rel.startsWith('..') ? rel : saved.path} (${formatBytes(saved.bytes)}).` : '\nMentés nélkül (save: false) – pdf_save-dal menthető.';
        return `Kész: ${logs.length} művelet alkalmazva a PDF-en (${inf.count} oldal). Műveletek: ${logs.join(', ')}.${savedTxt}\nSession: ${sid}.`;
      } catch (err) { return `Hiba: a PDF szerkesztése nem sikerült: ${err.message || err}`; }
    },
    async pdf_batch(args) {
      try {
        const pdfbatch = require('./pdfbatch');
        let files = Array.isArray(args.files) ? args.files : (args.files ? [args.files] : []);
        if (!files.length) return 'Hiba: add meg a PDF-ek útvonalát (files).';
        const abs = [];
        for (const f of files) {
          const t = resolvePath(String(f || ''));
          if (t.error) return `Hiba: ${t.error}`;
          if (!fs.existsSync(t.abs)) return `Hiba: nincs ilyen fájl: ${f}`;
          const perm = await ensureReadAccess(t.abs);
          if (!perm.ok) return `Hiba: ${perm.error}`;
          abs.push(t.abs);
        }
        let outDir = null;
        if (args.out_dir) {
          const ot = resolvePath(String(args.out_dir));
          if (ot.error) return `Hiba: ${ot.error}`;
          const wperm = await ensureWriteAccess(ot.abs, 'kötegelt PDF-ek mentése');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
          outDir = ot.abs;
        } else {
          const wperm = await ensureWriteAccess(path.join(path.dirname(abs[0]), 'TreeAI-köteg'), 'kötegelt PDF-ek mentése');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
        }
        const r = await pdfbatch.run({ files: abs, action: args.action, options: args.options || {}, outDir: outDir || undefined });
        try { emit('pdf:changed', { path: r.outDir }); } catch (_) { /* ignore */ }
        const lines = r.results.map((x) => x.ok ? `- ${path.basename(x.file)} → ${x.out} (${formatBytes(x.bytes)})` : `- ${path.basename(x.file)}: HIBA – ${x.error}`);
        return `Kötegelt feldolgozás (${r.action}): ${r.done} sikerült, ${r.failed} nem. Kimeneti mappa: ${r.outDir}\n${lines.join('\n')}`;
      } catch (err) { return `Hiba: a kötegelt feldolgozás nem sikerült: ${err.message || err}`; }
    },
    async pdf_search(args) {
      try {
        const pdfstudio = require('./pdfstudio');
        const q = String(args.query || '').trim();
        if (!q) return 'Hiba: add meg a keresett szöveget (query).';
        let sid = String(args.session || '').trim();
        if (!sid) {
          const target = resolvePath(args.path);
          if (target.error) return `Hiba: ${target.error}`;
          if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
          const perm = await ensureReadAccess(target.abs);
          if (!perm.ok) return `Hiba: ${perm.error}`;
          sid = (await pdfstudio.open(target.abs)).sessionId;
        }
        const r = await pdfstudio.search(sid, q);
        const hits = r.hits || [];
        if (!hits.length) return `A(z) „${q}” szöveg nem szerepel a PDF-ben (${r.pages} oldal szövegében kerestem).`;
        return `Találatok („${q}”, ${hits.length}):\n` + hits.map((h) => `${h.page}. oldal: …${h.context}…`).join('\n');
      } catch (err) { return `Hiba: a keresés nem sikerült: ${err.message || err}`; }
    },
    async pdf_ocr(args) {
      try {
        const pdfstudio = require('./pdfstudio');
        let sid = String(args.session || '').trim();
        if (!sid) {
          const target = resolvePath(args.path);
          if (target.error) return `Hiba: ${target.error}`;
          if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
          const perm = await ensureReadAccess(target.abs);
          if (!perm.ok) return `Hiba: ${perm.error}`;
          sid = (await pdfstudio.open(target.abs)).sessionId;
        }
        const r = await pdfstudio.ocr(sid, { lang: args.lang || '', page: args.page ? Number(args.page) : 0, maxPages: args.maxPages ? Number(args.maxPages) : 12 });
        const txt = String(r.text || '').trim();
        if (!txt) return 'Az OCR nem talált szöveget a PDF-ben.';
        const head = r.page ? `OCR – ${r.page}. oldal` : `OCR – ${r.pages || 1} oldal`;
        return `${head} (${Math.round((Number(r.confidence) || 0) * 100)}%):\n${txt.slice(0, 12000)}`;
      } catch (err) { return `Hiba: az OCR nem sikerült: ${err.message || err}`; }
    },
    async pdf_sync(args) {
      try {
        const pdfSync = require('./pdf-sync');
        const act = String(args.action || 'status').toLowerCase();
        const when = (ms) => (Number(ms) ? new Date(Number(ms)).toLocaleString('hu-HU') : 'még nem volt');
        if (act === 'status') {
          const st = pdfSync.status();
          return 'PDF felhőszinkron: ' + (st.enabled ? 'bekapcsolva' : (st.hasCode ? 'kikapcsolva' : 'nincs beállítva szinkronkód (Beállítások → Szinkronkód)')) + '; utolsó szinkron: ' + when(st.lastSyncAt) + '; feltöltött fájl: ' + (st.lastUploaded || 0) + ', letöltött: ' + (st.lastPulled || 0) + ', törölt: ' + (st.lastRemoved || 0) + '.';
        }
        if (act === 'list') {
          const files = pdfSync.list() || [];
          if (!files.length) return 'Még nincs szinkronizált PDF. A pdf_sync action=add hívással vehetsz fel egyet.';
          return files.map((f) => '- ' + (f.name || f.id || 'PDF') + ' (' + Math.round((Number(f.size) || 0) / 1024) + ' KB, ' + when(f.updatedAt) + '), azonosító: ' + (f.id || '') + (f.remoteDeleted ? ' – a felhőből törölve' : '')).join('\n');
        }
        if (act === 'add') {
          if (!args.path) return 'Hiba: add meg a PDF útvonalát (path).';
          const t = resolvePath(String(args.path));
          if (t.error) return 'Hiba: ' + t.error;
          if (!fs.existsSync(t.abs)) return 'Hiba: nincs ilyen fájl: ' + args.path;
          const perm = await ensureReadAccess(t.abs);
          if (!perm.ok) return 'Hiba: ' + perm.error;
          const f = pdfSync.addFile(t.abs);
          return 'A PDF felkerült a felhőszinkronba: ' + ((f && (f.name || f.id)) || t.abs) + '.';
        }
        if (act === 'remove') {
          if (!args.id) return 'Hiba: add meg az azonosítót (id) – a pdf_sync action=list felsorolja.';
          pdfSync.deleteRemote(String(args.id));
          return 'A PDF kikerült a felhőszinkronból; a helyi fájl megmaradt.';
        }
        if (act === 'sync') {
          const r = await pdfSync.syncNow();
          if (r && r.ok) return 'A PDF szinkron kész: feltöltve ' + (r.uploaded || 0) + ', letöltve ' + (r.pulled || 0) + ', törölve ' + (r.removed || 0) + '.';
          return 'Hiba: ' + ((r && r.error) || 'a szinkron nem sikerült.');
        }
        return 'Hiba: ismeretlen action (status, list, add, remove, sync).';
      } catch (err) { return 'Hiba: ' + ((err && err.message) || err); }
    },
    async collab_share(args) {
      try {
        const collab = require('./collab-docs');
        const act = String(args.action || 'list').toLowerCase();
        const kind = ['docs', 'slides', 'pdf'].includes(String(args.kind || '')) ? String(args.kind) : 'docs';
        const author = String(args.author || 'TreeAI-felhasználó');
        if (act === 'list') { const sh = collab.shareList() || []; if (!sh.length) return 'Még nincs megosztási szoba. A collab_share action=create hívással hozhatsz létre újat.'; return sh.map((x) => '- kód: ' + x.code + ', ' + ((x.items || []).length) + ' dokumentum (' + (x.items || []).map((i) => i.kind + ':' + i.id).join(', ') + ')').join('\n'); }
        if (act === 'create') {
          if (!args.id || !args.payload) return 'Hiba: add meg az id és a payload mezőket.';
          const r = await collab.createShare({ kind, id: String(args.id), title: String(args.title || args.id), payload: String(args.payload), author });
          if (!r || !r.ok) return 'Hiba: ' + ((r && r.error) || 'a megosztás nem sikerült.');
          return 'Megosztási szoba létrehozva. A kód: ' + r.code + (r.pushed ? '' : ' (a feltöltés most nem sikerült: ' + (r.error || 'hálózati hiba') + ')');
        }
        if (!args.code) return 'Hiba: add meg a megosztási kódot (code).';
        const code = String(args.code);
        if (act === 'join') { const r = await collab.joinShare({ code, author }); return r && r.ok ? 'Csatlakoztál a ' + code + ' szobához (' + ((r.items || []).length) + ' dokumentum).' : 'Hiba: ' + ((r && r.error) || 'nem sikerült csatlakozni.'); }
        if (act === 'push') {
          if (!args.id || !args.payload) return 'Hiba: add meg az id és a payload mezőket.';
          let r = await collab.pushShare({ code, kind, id: String(args.id), title: String(args.title || args.id), payload: String(args.payload), author, force: !!args.force });
          if (r && !r.ok && r.conflict && !args.force) return 'Ütközés: a szobában újabb változat van (' + ((r.remote && r.remote.author) || 'valaki más') + ', ' + when(r.remote && r.remote.updatedAt) + '). Töltsd le (action=pull), vagy force=true-val írd felül.';
          return r && r.ok ? 'Feltöltve a ' + code + ' szobába (változat: ' + (r.rev || '') + ').' : 'Hiba: ' + ((r && r.error) || 'a feltöltés nem sikerült.');
        }
        if (act === 'pull') { const r = await collab.pullShare({ code }); return r && r.ok ? 'A szoba frissítve (' + ((r.items || []).length) + ' dokumentum).' : 'Hiba: ' + ((r && r.error) || 'a frissítés nem sikerült.'); }
        if (act === 'items') {
          const l = collab.localShare(code);
          if (!l || !l.ok) return 'Hiba: ' + ((l && l.error) || 'a szoba nincs csatlakoztatva.');
          return (l.items || []).map((i) => '- ' + i.kind + ':' + i.id + ' – ' + (i.title || '') + ', szerző: ' + (i.author || '?') + ', változat: ' + (i.rev || 0)).join('\n') || 'A szoba üres.';
        }
        const client = collab.clientFor();
        if (act === 'comments') { const r = await collab.listComments({ client, code, kind, id: String(args.id || '') }); const list = (r && (r.comments || r.items)) || []; return list.length ? list.map((c) => '- ' + (c.author || '?') + ': ' + (c.text || '')).join('\n') : 'Nincs megjegyzés.'; }
        if (act === 'comment') {
          if (!args.text) return 'Hiba: add meg a megjegyzés szövegét (text).';
          const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: String(args.text).slice(0, 4000), author, at: Date.now() };
          const r = await collab.addComment({ client, code, kind, id: String(args.id || ''), comment: c });
          return r && r.ok ? 'A megjegyzés felkerült a szobába.' : 'Hiba: ' + ((r && r.error) || 'a megjegyzés nem ment fel.');
        }
        if (act === 'presence') { const r = await collab.listPresence({ client, code }); const u = (r && r.users) || []; return u.length ? 'Jelen vannak: ' + u.map((x) => x.name + ' (' + (x.kind || '') + ')').join(', ') : 'Most senki sincs a szobában.'; }
        return 'Hiba: ismeretlen action (list, create, join, push, pull, items, comments, comment, presence).';
      } catch (err) { return 'Hiba: ' + ((err && err.message) || err); }
    },
    async doc_spell(args) {
      try {
        const spell = require('./spell');
        const lang = String(args.lang || 'hu').toLowerCase().startsWith('en') ? 'en' : 'hu';
        if (args.word) { const parts = spell.hyphenate(String(args.word), lang); return Array.isArray(parts) && parts.length > 1 ? parts.join('-') : 'A szó nem választható el: ' + args.word; }
        if (!args.text) return 'Hiba: add meg a text (ellenőrizendő szöveg) vagy a word (elválasztandó szó) mezőt.';
        const r = spell.spellCheckText(String(args.text), lang) || {};
        const errs = (r.errors || []).slice(0, Math.max(1, Number(args.max) || 40));
        if (!errs.length) return 'A szövegben nincs helyesírási hiba (' + lang + ' szótár).';
        return errs.length + ' hibalehetőség (' + lang + '):\n' + errs.map((e) => '- „' + e.word + '”' + ((e.suggestions && e.suggestions.length) ? ' → ' + e.suggestions.slice(0, 5).join(', ') : '')).join('\n');
      } catch (err) { return 'Hiba: ' + ((err && err.message) || err); }
    },
    async pdf_save(args) {
      try {
        const pdfstudio = require('./pdfstudio');
        const sid = String(args.session || '').trim();
        if (!sid) return 'Hiba: add meg a session azonosítót (a pdf_open-tól kaptad).';
        let outAbs = null;
        if (args.out_path) {
          const ot = resolvePath(args.out_path);
          if (ot.error) return `Hiba: ${ot.error}`;
          const wperm = await ensureWriteAccess(ot.abs, 'PDF mentése');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
          outAbs = /\.pdf$/i.test(ot.abs) ? ot.abs : `${ot.abs}.pdf`;
        } else {
          const inf0 = await pdfstudio.describe(sid);
          const wperm = await ensureWriteAccess(inf0.path, 'PDF módosítása');
          if (!wperm.ok) return `Hiba: ${wperm.error}`;
        }
        const r = await pdfstudio.save(sid, outAbs || undefined);
        try { emit('pdf:changed', { path: r && r.path }); } catch (_) { /* ignore */ }
        const rel = path.relative(workspace, r.path);
        return `Kész: a PDF mentve (${r.pages || '?'} oldal, ${formatBytes(r.bytes)}). Fájl: ${rel && !rel.startsWith('..') ? rel : r.path}.`;
      } catch (err) { return `Hiba: a mentés nem sikerült: ${err.message || err}`; }
    },
    async pdf_convert(args) {
      try {
        const convert = require('./convert');
        let srcAbs = '';
        let tmp = '';
        let baseName = '';
        const sid = String(args.session || '').trim();
        if (sid) {
          const pdfstudio = require('./pdfstudio');
          tmp = path.join(require('os').tmpdir(), `treeai-pdfconv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.pdf`);
          await pdfstudio.save(sid, tmp, { copy: true });
          srcAbs = tmp;
          baseName = (await pdfstudio.describe(sid)).path;
        } else {
          const target = resolvePath(args.path);
          if (target.error) return `Hiba: ${target.error}`;
          if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
          const perm = await ensureReadAccess(target.abs);
          if (!perm.ok) return `Hiba: ${perm.error}`;
          srcAbs = target.abs; baseName = target.abs;
        }
        try {
          const to = String(args.target || '').toLowerCase().replace(/^\./, '');
          const tf = convert.targetsFor(srcAbs);
          if (!to) return `A PDF lehetséges célformátumai: ${tf.targets.join(', ')}. Add meg a target mezőt.`;
          if (!tf.targets.includes(to)) return `Hiba: a PDF nem alakítható .${to} formátumba. Lehetséges: ${tf.targets.join(', ')}.`;
          let outAbs;
          if (args.out_path) {
            const ot = resolvePath(args.out_path);
            if (ot.error) return `Hiba: ${ot.error}`;
            const wperm = await ensureWriteAccess(ot.abs, 'Átalakított fájl mentése');
            if (!wperm.ok) return `Hiba: ${wperm.error}`;
            outAbs = /\.[a-z0-9]{1,6}$/i.test(ot.abs) ? ot.abs : `${ot.abs}.${to}`;
          } else {
            outAbs = convert.uniqueOut(baseName, to);
            const wperm = await ensureWriteAccess(outAbs, 'Átalakított fájl mentése');
            if (!wperm.ok) return `Hiba: ${wperm.error}`;
          }
          const res = await convert.convertFile(srcAbs, to, outAbs);
          const rel = path.relative(workspace, res.path);
          let extra = '';
          if (res.files && res.files.length) extra = ` Képek (${res.files.length}): ${res.files.map((f) => path.basename(f)).join(', ')}.`;
          return `Kész: a PDF átalakítva .${to} formátumba (${formatBytes(res.bytes)}). Mentve: ${rel && !rel.startsWith('..') ? rel : res.path}.${extra} Az eredeti PDF megmaradt.`;
        } finally { if (tmp) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } } }
      } catch (err) { return `Hiba: a PDF átalakítása nem sikerült: ${err.message || err}`; }
    },
    async list_archive(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      if (path.extname(target.abs).toLowerCase() !== '.zip') return 'Hiba: csak ZIP archívum listázható ezzel az eszközzel (RAR/7z: a fájlmegnyitó bontja ki).';
      try {
        const ar = require('./archive');
        const items = ar.list(target.abs);
        if (!items.length) return 'A ZIP üres.';
        return items.map((e) => `${e.dir ? '[mappa]' : '-'} ${e.name}${e.dir ? '' : ` (${e.size} B)`}`).join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async extract_archive(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      const dest = resolvePath(args.dest);
      if (dest.error) return `Hiba: ${dest.error}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const wperm = await ensureWriteAccess(dest.abs, 'Archívum kibontása');
      if (!wperm.ok) return `Hiba: ${wperm.error}`;
      if (path.extname(target.abs).toLowerCase() !== '.zip') return 'Hiba: csak ZIP archívum bontható ki ezzel az eszközzel.';
      try {
        const ar = require('./archive');
        const out = ar.extract(target.abs, dest.abs, args.entries || null);
        return `Kibontva ${out.length} fájl ide: ${dest.abs}.` + (out.length ? `\n${out.slice(0, 50).join('\n')}` : '');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async add_to_archive(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      const wperm = await ensureWriteAccess(target.abs, 'Archívum módosítása');
      if (!wperm.ok) return `Hiba: ${wperm.error}`;
      if (path.extname(target.abs).toLowerCase() !== '.zip') return 'Hiba: csak ZIP archívumba lehet írni. RAR/7z esetén bontsd ki, szerkeszd, majd hozz létre új ZIP-et.';
      try {
        const ar = require('./archive');
        if (args.source_path) {
          const src = resolvePath(args.source_path);
          if (src.error) return `Hiba: ${src.error}`;
          const rp = await ensureReadAccess(src.abs);
          if (!rp.ok) return `Hiba: ${rp.error}`;
          const r = ar.addFile(target.abs, args.entry, src.abs);
          return `Hozzáadva: ${r.name} (${r.bytes} B) a(z) ${path.basename(target.abs)} archívumhoz.`;
        }
        if (args.content === undefined) return 'Hiba: adj meg content-et vagy source_path-ot.';
        const r = ar.addFile(target.abs, args.entry, Buffer.from(String(args.content), 'utf8'));
        return `Hozzáadva: ${r.name} (${r.bytes} B) a(z) ${path.basename(target.abs)} archívumhoz.`;
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async delete_from_archive(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      const wperm = await ensureWriteAccess(target.abs, 'Archívum módosítása');
      if (!wperm.ok) return `Hiba: ${wperm.error}`;
      if (path.extname(target.abs).toLowerCase() !== '.zip') return 'Hiba: csak ZIP archívumból lehet törölni.';
      try {
        const ar = require('./archive');
        const r = ar.remove(target.abs, args.entry);
        return `Törölve: ${args.entry} (${r.removed} bejegyzés).`;
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async edit_in_archive(args) {
      const target = resolvePath(args.path);
      if (target.error) return `Hiba: ${target.error}`;
      const perm = await ensureReadAccess(target.abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      if (path.extname(target.abs).toLowerCase() !== '.zip') return 'Hiba: csak ZIP archívum bejegyzése szerkeszthető így.';
      try {
        const ar = require('./archive');
        if (args.content === undefined || args.content === null || args.content === '') {
          const buf = ar.readEntry(target.abs, args.entry);
          const txt = buf.toString('utf8');
          return txt.slice(0, 60000);
        }
        const wperm = await ensureWriteAccess(target.abs, 'Archívum módosítása');
        if (!wperm.ok) return `Hiba: ${wperm.error}`;
        const r = ar.editEntry(target.abs, args.entry, String(args.content));
        return `Kész: a(z) ${r.name} tartalma módosítva a(z) ${path.basename(target.abs)} archívumban (${r.bytes} B).`;
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async media_transcribe(args) {
      let abs = null;
      let label = '';
      if (args.id) {
        const od = fo.findDoc(args.id);
        if (!od) return `Hiba: nincs ilyen megnyitott fájl (${args.id}).`;
        if (od.kind !== 'audio' && od.kind !== 'video') return `Hiba: a(z) „${od.name}” nem hang- vagy videófájl.`;
        abs = od.path; label = od.name;
      } else if (args.path) {
        let expanded;
        try { expanded = resolveUserPath(String(args.path)); } catch (_) { expanded = expandPath(String(args.path)); }
        if (!fs.existsSync(expanded)) return `Hiba: nincs ilyen fájl: ${args.path}`;
        abs = expanded; label = path.basename(expanded);
      } else return 'Hiba: add meg a megnyitott fájl azonosítóját (id) vagy az útvonalat (path).';
      const perm = await ensureReadAccess(abs);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      let st;
      try { st = fs.statSync(abs); } catch (_) { return `Hiba: a fájl nem olvasható: ${abs}`; }
      if (st.size > 25 * 1024 * 1024) return `Hiba: a(z) „${label}” túl nagy a beszédleíráshoz (${formatBytes(st.size)}, a korlát 25 MB).`;
      const s = store.getSettings();
      // 0.7.1: ugyanaz a három útvonal, mint a felületnél – saját kulcs → beépített → szolgáltató.
      const ctx = { provider: s.provider, apiKey: s.provider && s.provider.type === 'demo' ? '' : vault.getProviderKey(), speech: s.speech, ownKey: vault.getSpeechKey ? vault.getSpeechKey() : '', ownBaseUrl: (s.speech && s.speech.sttBaseUrl) || '' };
      const stt = speech.status(ctx);
      if (!stt.ready) return `Hiba: a beszédleírás nincs beállítva (${stt.reason || 'hiányzó szolgáltató vagy kulcs'}). A felhasználó a Beállítások → Adatok → Beszédleírás és felolvasás részen adhat meg saját kulcsot.`;
      const ext = path.extname(abs).toLowerCase();
      const mime = fo.extOf ? ({ '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.flac': 'audio/flac' }[ext] || 'application/octet-stream') : 'application/octet-stream';
      try {
        const out = await speech.transcribe({ audio: fs.readFileSync(abs), mime, language: args.language || 'hu' }, ctx);
        const text = String(out.text || '').trim();
        if (!text) return `A(z) „${label}” hangjából nem sikerült szöveget kiolvasni.`;
        return `# ${label} – beszédleírás${out.routeLabel ? ` (${out.routeLabel})` : ''}\n${text.slice(0, 60000)}`;
      } catch (err) { return `Hiba: a beszédleírás nem sikerült: ${err.message || err}`; }
    },

    /* ---- 0.4.1 WebPages: oldalak készítése, közzététele, visszavonása ---- */
    async create_page(args) {
      const title = String(args.title || '').trim();
      if (!title) return 'Hiba: add meg az oldal címét (title).';
      try {
        const rec = pages.createPage({ title, description: args.description || '', html: typeof args.html === 'string' && args.html.trim() ? args.html : undefined });
        emit('pages:changed');
        const text = [
          `Létrehoztam a(z) „${rec.title}” oldal projektjét.`,
          `Azonosító: ${rec.id}`,
          `Munkamappa: ${rec.dir}`,
          `Fő lap: ${path.join(rec.dir, 'index.html')}`,
          '',
          'A mappába írhatsz további fájlokat (style.css, app.js, képek) – a közzétételkor minden helyi hivatkozás (css, script, kép, favicon, betűtípus) beágyazódik a csomagba, a helyi .html linkek pedig lapot váltanak. Ha kész, a publish_page eszközzel tedd közzé; a nyilvános cím ez lesz: ' + pages.publicUrl(rec.id)
        ].join('\n');
        return withCard(text, pageCardOf(rec));
      } catch (err) { return `Hiba: az oldal létrehozása nem sikerült: ${err.message || err}`; }
    },
    async publish_page(args) {
      let rec = pages.findPage(args.page);
      if (!rec) return `Hiba: nincs ilyen oldal: ${args.page}. A list_pages eszközzel megnézheted az oldalakat.`;
      if (args.title || args.description) rec = pages.updatePageMeta(rec.id, { title: args.title, description: args.description }) || rec;
      try {
        const pub = await pages.publishPage(rec.id);
        emit('pages:changed');
        const text = `Közzétéve: „${pub.title}”\nCím: ${pub.url}\nVerzió: ${pub.version} · ${(pub.size / 1024).toFixed(1)} kB · ${pub.bundlePages} lap · ${pub.bundleFiles} fájl\nAz oldal statikus csomag, bárki megnyithatja a linket.`;
        return withCard(text, pageCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: a közzététel nem sikerült: ${err.message || err}`; }
    },
    async update_page(args) {
      let rec = pages.findPage(args.page);
      if (!rec) return `Hiba: nincs ilyen oldal: ${args.page}. A list_pages eszközzel megnézheted az oldalakat.`;
      try {
        if (typeof args.html === 'string' && args.html.trim()) {
          const mainFile = path.join(rec.dir, 'index.html');
          undo.snapshotFile({ kind: 'file', agentId: agent.id, conversationId: conversation?.id || null, tool: 'update_page', abs: mainFile, rel: rec.id + '/index.html', label: `Oldal frissítése: ${rec.title}` });
          fs.mkdirSync(rec.dir, { recursive: true });
          fs.writeFileSync(mainFile, args.html, 'utf8');
        }
        if (args.title || args.description) rec = pages.updatePageMeta(rec.id, { title: args.title, description: args.description }) || rec;
        const pub = await pages.publishPage(rec.id);
        emit('pages:changed');
        emit('files:changed', { agentId: agent.id });
        const text = `Frissítve és újraközzétéve: „${pub.title}”\nCím: ${pub.url}\nVerzió: ${pub.version} · ${(pub.size / 1024).toFixed(1)} kB`;
        return withCard(text, pageCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: az oldal frissítése nem sikerült: ${err.message || err}`; }
    },
    async unpublish_page(args) {
      const rec = pages.findPage(args.page);
      if (!rec) return `Hiba: nincs ilyen oldal: ${args.page}.`;
      if (!rec.published) return withCard(`A(z) „${rec.title}” oldal jelenleg nincs közzétéve – nincs mit visszavonni.`, pageCardOf(rec));
      try {
        const unp = await pages.unpublishPage(rec.id);
        emit('pages:changed');
        return withCard(`Visszavontam a(z) „${unp.title}” oldal közzétételét. A ${pages.publicUrl(unp.id)} cím mostantól „az oldal nem elérhető” üzenetet ad. A munkamappa és a fájlok megmaradtak, a publish_page eszközzel újra közzéteheted.`, pageCardOf(unp));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async list_pages() {
      try {
        const list = pages.listPages();
        if (!list.length) return 'Még nincs WebPages oldal. A create_page eszközzel kezdhetsz újat (a munkamappa a WebPages stúdióban, az Oldalak panelen jelenik meg).';
        const lines = list.map((p, i) => `${i + 1}. „${p.title}” – ${p.id} – ${p.published ? 'közzétéve: ' + (p.url || pages.publicUrl(p.id)) + ' (v' + (p.version || 1) + ')' : 'piszkozat'} – mappa: ${p.dir}`);
        return `WebPages oldalak (${list.length}):\n` + lines.join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async delete_page(args) {
      const rec = pages.findPage(args.page);
      if (!rec) return `Hiba: nincs ilyen oldal: ${args.page}.`;
      try {
        const r = await pages.deletePage(rec.id);
        emit('pages:changed');
        let text = `Töröltem a(z) „${rec.title}” oldalt (${rec.id}): a helyi munkamappa és a közzétett változat is eltűnt.`;
        if (rec.published && !r.remoteOk && r.remoteError) text = `A helyi munkamappát töröltem, de a közzétett változat törlése nem sikerült: ${r.remoteError}`;
        return text;
      } catch (err) { return `Hiba: a törlés nem sikerült: ${err.message || err}`; }
    },
    /* ---- 0.4.3 Játékok (játékstúdió): HTML5 játékok készítése, módosítása, előnézete, közzététele ---- */
    async create_game(args) {
      const title = String(args.title || '').trim();
      if (!title) return 'Hiba: add meg a játék címét (title).';
      try {
        let html = typeof args.html === 'string' && args.html.trim() ? args.html : '';
        let source = html ? 'ai' : '';
        let template = args.template ? String(args.template).trim() : '';
        let notice = '';
        const tpl = template ? games.templateById(template) : null;
        if (template && !tpl) return `Hiba: nincs „${template}” nevű sablon. Elérhető sablonok: ${games.templates().map((t) => t.id).join(', ')}.`;
        if (!html && !tpl && String(args.prompt || '').trim()) {
          // Az ötletből az AI (vagy demó módban a legjobban illő sablon) készíti el a játékot.
          const ai = await studioAi.gameAssist({ prompt: String(args.prompt), title, mode: args.mode || '', model: args.model || '' });
          if (ai && ai.ok && ai.html) { html = ai.html; source = ai.source === 'llm' ? 'ai' : 'demo'; notice = ai.notice || ''; if (ai.template) template = ai.template; }
          else if (ai && ai.error) notice = ai.error;
        }
        const rec = games.createGame({
          title, description: args.description || '', prompt: args.prompt || '', template: template || undefined,
          html: html || undefined, mode: args.mode || undefined, genre: args.genre || undefined, source: source || undefined
        });
        emit('games:changed');
        const lines = [
          `Elkészült a(z) „${rec.title}” játék (${rec.id}).`,
          `Mód: ${rec.mode === '3d' ? '3D · Three.js' : '2D · HTML5'} · műfaj: ${rec.genre || 'játék'} · ${rec.template ? 'sablon: ' + rec.template : 'AI-val írt játék'}`,
          `Munkamappa: ${rec.dir}`,
          `Fő fájl: ${path.join(rec.dir, 'index.html')}`,
          '',
          'A preview_game eszközzel azonnal kipróbálható a beépített böngészőben, a publish_game eszközzel közzétehető a WebPages alá (' + pages.publicUrl(rec.id) + '). Ha módosítani kell, az update_game eszköznek adhatsz teljes új HTML-t vagy rövid utasítást.'
        ];
        if (notice) lines.push('', `Megjegyzés: ${notice}`);
        return withCard(lines.join('\n'), gameCardOf(rec));
      } catch (err) { return `Hiba: a játék létrehozása nem sikerült: ${err.message || err}`; }
    },
    async update_game(args) {
      let rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}. A list_games eszközzel megnézheted a játékokat.`;
      try {
        let html = typeof args.html === 'string' && args.html.trim() ? args.html : '';
        let notice = '';
        if (!html && String(args.instruction || '').trim()) {
          const currentHtml = fs.existsSync(path.join(rec.dir, 'index.html')) ? fs.readFileSync(path.join(rec.dir, 'index.html'), 'utf8') : '';
          const ai = await studioAi.gameAssist({ currentHtml, instruction: String(args.instruction), title: rec.title, mode: rec.mode, model: args.model || '' });
          if (ai && ai.ok && ai.html) html = ai.html;
          else return `Hiba: az AI nem tudta módosítani a játékot: ${(ai && ai.error) || 'ismeretlen hiba'}`;
        }
        if (!html && !args.title && !args.description && !args.genre && !args.emoji) return 'Hiba: add meg a html-t, egy utasítást (instruction) vagy a módosítandó mezőket.';
        let out;
        if (html) {
          const mainFile = path.join(rec.dir, 'index.html');
          if (fs.existsSync(mainFile)) undo.snapshotFile({ kind: 'file', agentId: agent.id, conversationId: conversation?.id || null, tool: 'update_game', abs: mainFile, rel: rec.id + '/index.html', label: `Játék frissítése: ${rec.title}` });
          out = await games.rebuildGame(rec.id, { html });
        } else {
          out = games.updateGame(rec.id, { title: args.title, description: args.description, genre: args.genre, emoji: args.emoji });
        }
        emit('games:changed');
        emit('files:changed', { agentId: agent.id });
        let text = html
          ? `Frissítettem a(z) „${out.title}” játékot${out.republished ? ' és újraközzétettem' : ''}.`
          : `Módosítottam a(z) „${out.title}” játék adatait.`;
        if (out.republished && out.url) text += `\nCím: ${out.url}`;
        if (out.republishError) text += `\nA közzététel nem sikerült: ${out.republishError}`;
        if (notice) text += `\n${notice}`;
        return withCard(text, gameCardOf(out, { justPublished: !!out.republished }));
      } catch (err) { return `Hiba: a játék módosítása nem sikerült: ${err.message || err}`; }
    },
    async rebuild_game(args) {
      const rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}. A list_games eszközzel megnézheted a játékokat.`;
      try {
        let html = typeof args.html === 'string' && args.html.trim() ? args.html : '';
        if (!html && (rec.source === 'ai' || rec.source === 'demo' || !rec.template)) {
          const ai = await studioAi.gameAssist({ prompt: rec.prompt || rec.title, title: rec.title, mode: rec.mode, model: args.model || '' });
          if (ai && ai.ok && ai.html) html = ai.html;
        }
        const out = await games.rebuildGame(rec.id, html ? { html } : {});
        emit('games:changed');
        emit('files:changed', { agentId: agent.id });
        let text = `Újraépítettem a(z) „${out.title}” játékot${html ? ' (új változat)' : ''}.`;
        if (out.republished && out.url) text += `\nÚjraközzétéve: ${out.url}`;
        if (out.republishError) text += `\nA közzététel nem sikerült: ${out.republishError}`;
        return withCard(text, gameCardOf(out, { justPublished: !!out.republished }));
      } catch (err) { return `Hiba: az újraépítés nem sikerült: ${err.message || err}`; }
    },
    async preview_game(args) {
      const rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}. A list_games eszközzel megnézheted a játékokat.`;
      try {
        const res = await games.previewGame(rec.id);
        if (!res || !res.ok) return `Hiba: az előnézet nem indult el: ${(res && res.error) || 'ismeretlen hiba'}`;
        try { games.playGame(rec.id); } catch (_) { /* ignore */ }
        emit('games:changed');
        const text = `Előnézet elindítva: „${res.title || rec.title}”\nHelyi cím: ${res.url}\nA játék a beépített böngészőben nyílik meg, ott azonnal játszható. Közzététel: publish_game.`;
        return withCard(text, gameCardOf(rec, { previewUrl: res.url }));
      } catch (err) { return `Hiba: az előnézet nem sikerült: ${err.message || err}`; }
    },
    async publish_game(args) {
      let rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}. A list_games eszközzel megnézheted a játékokat.`;
      if (args.title || args.description) rec = games.updateGame(rec.id, { title: args.title, description: args.description }) || rec;
      try {
        const pub = await games.publishGame(rec.id);
        emit('games:changed');
        const text = `Közzétéve a játék: „${pub.title}”\nCím: ${pub.url}\nVerzió: ${pub.version} · ${(pub.size / 1024).toFixed(1)} kB · ${pub.mode === '3d' ? '3D (Three.js beágyazva)' : '2D HTML5'}\nA játék bárki számára játszható a linken, mobilon és asztali gépen is (érintés és billentyűzet).`;
        return withCard(text, gameCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: a játék közzététele nem sikerült: ${err.message || err}`; }
    },
    async unpublish_game(args) {
      const rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}.`;
      if (!rec.published) return withCard(`A(z) „${rec.title}” játék jelenleg nincs közzétéve – nincs mit visszavonni.`, gameCardOf(rec));
      try {
        const unp = await games.unpublishGame(rec.id);
        emit('games:changed');
        return withCard(`Visszavontam a(z) „${unp.title}” játék közzétételét. A ${pages.publicUrl(unp.id)} cím mostantól nem érhető el. A játék munkamappája és a játék megmaradt, a publish_game eszközzel újra közzéteheted.`, gameCardOf(unp));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async list_games() {
      try {
        const list = games.listGames();
        if (!list.length) return 'Még nincs játék a játékkönyvtárban. A create_game eszközzel készíthetsz újat (a Játékok panelen jelenik meg borítóképpel).';
        const lines = list.map((g, i) => `${i + 1}. „${g.title}” – ${g.id} – ${g.mode === '3d' ? '3D' : '2D'} · ${g.genre || 'játék'} · ${g.template ? 'sablon: ' + g.template : 'AI'} · ${g.published ? 'közzétéve: ' + (g.url || pages.publicUrl(g.id)) + ' (v' + (g.version || 1) + ')' : 'piszkozat'}${g.plays ? ' · ' + g.plays + ' játék' : ''} – mappa: ${g.dir}`);
        return `Játékok (${list.length}):\n` + lines.join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async delete_game(args) {
      const rec = games.findGame(args.game);
      if (!rec) return `Hiba: nincs ilyen játék: ${args.game}.`;
      try {
        const r = await games.deleteGame(rec.id, { remote: true });
        emit('games:changed');
        let text = `Töröltem a(z) „${rec.title}” játékot (${rec.id}): a helyi játékmappa és a közzétett változat is eltűnt.`;
        if (rec.published && !r.remoteOk && r.remoteError) text = `A helyi játékmappát töröltem, de a közzétett változat törlése nem sikerült: ${r.remoteError}`;
        return text;
      } catch (err) { return `Hiba: a törlés nem sikerült: ${err.message || err}`; }
    },
    /* ------------------------- 0.4.4 TreeD (3D stúdió) ------------------------- */
    async create_3d(args) {
      const title = String(args.title || '').trim();
      if (!title) return 'Hiba: add meg a 3D modell címét (title).';
      try {
        const rawType = String(args.type || '').toLowerCase().trim();
        const type = ['web', 'model', 'print'].includes(rawType) ? rawType : '';
        const template = String(args.template || '').trim();
        const tplList = treed.templates || [];
        if (template && !tplList.some((t) => t.id === template)) return `Hiba: nincs „${template}” nevű sablon. Elérhető sablonok: ${tplList.map((t) => t.id).join(', ')}.`;
        let code = typeof args.code === 'string' && args.code.trim() ? args.code : '';
        let source = code ? 'ai' : '';
        let notice = ''; let refObj = null; let refDesc = '';
        /* referenciakép: a látóképes modell leírja, és a leírásból készül a 3D modell */
        const refPath = String(args.reference || '').trim();
        if (refPath) {
          const abs = expandPath(refPath);
          if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            const buf = fs.readFileSync(abs);
            const mime = /\.jpe?g$/i.test(abs) ? 'image/jpeg' : (/\.webp$/i.test(abs) ? 'image/webp' : 'image/png');
            refDesc = await studioAi.describeReference(store.getSettings(), buf, mime);
            refObj = { name: path.basename(abs), data: buf, mime, description: refDesc };
            if (!refDesc) notice = 'A referenciaképet elmentettem a projekthez, de látóképes modell nincs beállítva (Beállítások → AI), ezért a kép leírása nélkül, a szöveges kérésből készült a modell.';
          } else notice = `A referenciakép nem található: ${refPath}. A modell a szöveges kérésből készült.`;
        }
        const wantsAi = !code && !template && (String(args.prompt || '').trim() || refDesc);
        if (wantsAi) {
          const ai = await studioAi.treedAssist({ prompt: String(args.prompt || title), title, type: type || undefined, referenceDescription: refDesc });
          if (ai && ai.ok && ai.code) {
            code = ai.code; source = ai.source === 'llm' ? 'ai' : 'demo';
            if (ai.notice) notice = notice ? `${notice} ${ai.notice}` : ai.notice;
          } else if (ai && ai.error) notice = ai.error;
        }
        const rec = treed.createTreed({
          title, description: args.description || '', prompt: args.prompt || '', type: type || undefined,
          template: template || undefined, code: code || undefined, source: source || undefined,
          emoji: args.emoji || undefined, reference: refObj || undefined
        });
        emit('treed:changed');
        emit('files:changed', { agentId: agent.id });
        const labels = treed.types || {};
        const dims = (rec.sizeCm || []).map((n) => Math.round((Number(n) || 0) * 10) / 10).join(' × ');
        const lines = [
          `Elkészült a(z) „${rec.title}” 3D projekt (${rec.id}).`,
          `Típus: ${labels[rec.type] || rec.type} · ${rec.meshes || 0} mesh · ${Number(rec.triangles || 0).toLocaleString('hu-HU')} háromszög · méret: ${dims} cm`,
          `Munkamappa: ${rec.dir}`,
          `Néző: ${path.join(rec.dir, 'index.html')} · a modell kódja: ${path.join(rec.dir, 'scene.js')}`,
          '',
          'A preview_3d eszközzel azonnal megnézhető a forgatható nézőben, az export_3d eszközzel letölthető GLB / STL / 3MF / OBJ vagy .treed formátumban, a publish_3d eszközzel közzétehető (' + pages.publicUrl(rec.id) + '). Módosításhoz az update_3d eszköznek adj rövid utasítást (instruction) vagy teljes új scene.js-t (code).'
        ];
        if (rec.type === 'print') { try { lines.push('', printCheckLine(treed.checkTreed(rec.id))); } catch (_) { /* ignore */ } }
        if (notice) lines.push('', `Megjegyzés: ${notice}`);
        return withCard(lines.join('\n'), treedCardOf(rec));
      } catch (err) { return `Hiba: a 3D projekt létrehozása nem sikerült: ${err.message || err}`; }
    },
    async update_3d(args) {
      const rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}. A list_3d eszközzel megnézheted a projekteket.`;
      try {
        let code = typeof args.code === 'string' && args.code.trim() ? args.code : '';
        let notice = '';
        const instruction = String(args.instruction || '').trim();
        if (!code && instruction) {
          const sceneFile = path.join(rec.dir, 'scene.js');
          const currentScene = fs.existsSync(sceneFile) ? fs.readFileSync(sceneFile, 'utf8') : '';
          const ai = await studioAi.treedAssist({ currentScene, instruction, title: String(args.title || rec.title), type: rec.type });
          if (ai && ai.ok && ai.code) { code = ai.code; notice = ai.notice || ''; }
          else return `Hiba: az AI nem tudta módosítani a 3D modellt: ${(ai && ai.error) || 'ismeretlen hiba'}`;
        }
        if (!code && !args.title && !args.description && !args.type && !args.emoji) return 'Hiba: add meg az utasítást (instruction), az új scene.js-t (code) vagy a módosítandó mezőket.';
        let out;
        if (code) {
          const mainFile = path.join(rec.dir, 'scene.js');
          if (fs.existsSync(mainFile)) undo.snapshotFile({ kind: 'file', agentId: agent.id, conversationId: conversation?.id || null, tool: 'update_3d', abs: mainFile, rel: rec.id + '/scene.js', label: `3D modell frissítése: ${rec.title}` });
          out = await treed.rebuildTreed(rec.id, { code, instruction: instruction || 'AI módosítás' });
        } else {
          out = treed.updateTreed(rec.id, { title: args.title, description: args.description, type: args.type, emoji: args.emoji });
        }
        emit('treed:changed');
        emit('files:changed', { agentId: agent.id });
        let text = code
          ? `Frissítettem a(z) „${out.title}” 3D modellt${out.republished ? ' és újraközzétettem' : ''} (${out.meshes || 0} mesh, ${Number(out.triangles || 0).toLocaleString('hu-HU')} háromszög).`
          : `Módosítottam a(z) „${out.title}” 3D projekt adatait.`;
        if (out.republished && out.url) text += `\nCím: ${out.url}`;
        if (out.republishError) text += `\nA közzététel nem sikerült: ${out.republishError}`;
        if (out.type === 'print') { try { text += '\n' + printCheckLine(treed.checkTreed(out.id)); } catch (_) { /* ignore */ } }
        if (notice) text += `\n${notice}`;
        return withCard(text, treedCardOf(out, { justPublished: !!out.republished }));
      } catch (err) { return `Hiba: a 3D modell módosítása nem sikerült: ${err.message || err}`; }
    },
    async preview_3d(args) {
      const rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}. A list_3d eszközzel megnézheted a projekteket.`;
      try {
        const res = await treed.previewTreed(rec.id);
        if (!res || !res.ok) return `Hiba: az előnézet nem indult el: ${(res && res.error) || 'ismeretlen hiba'}`;
        emit('treed:changed');
        const text = `Előnézet elindítva: „${res.title || rec.title}”\nHelyi cím: ${res.url}\nA 3D néző a beépített böngészőben nyílik meg: húzással (egérrel vagy érintéssel) 360 fokban forgatható, görgővel vagy csippentéssel nagyítható. Közzététel: publish_3d, export: export_3d.`;
        return withCard(text, treedCardOf(rec, { previewUrl: res.url }));
      } catch (err) { return `Hiba: az előnézet nem sikerült: ${err.message || err}`; }
    },
    async export_3d(args) {
      const rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}. A list_3d eszközzel megnézheted a projekteket.`;
      try {
        const fmt = String(args.format || 'glb').toLowerCase().trim();
        if (!['glb', 'stl', '3mf', 'obj', 'treed', 'all'].includes(fmt)) return 'Hiba: ismeretlen formátum. Választható: glb, stl, 3mf, obj, treed, all.';
        const r = treed.exportTreed(rec.id, fmt);
        emit('treed:changed');
        emit('files:changed', { agentId: agent.id });
        const lines = [`Exportálva: „${rec.title}” – ${fmt === 'all' ? 'minden formátum' : fmt.toUpperCase()}`];
        for (const k of Object.keys(r.exports || {})) {
          const e = r.exports[k];
          lines.push(`- ${String(k).toUpperCase()}: ${e.file} (${(Number(e.bytes || 0) / 1024).toFixed(1)} kB)`);
        }
        lines.push('', 'A fájlok a projekt exports/ mappájában vannak. A .treed a TreeAI saját projektfájlja (később a TreeD panelen megnyitható és szerkeszthető); az STL/3MF 3D nyomtatásra, a GLB 3D nézőkbe és Blenderbe, az OBJ általános cserére való.');
        if (args.check || rec.type === 'print') { try { lines.push('', printCheckLine(treed.checkTreed(rec.id))); } catch (_) { /* ignore */ } }
        return withCard(lines.join('\n'), treedCardOf(r.rec || rec, { exports: r.exports }));
      } catch (err) { return `Hiba: az export nem sikerült: ${err.message || err}`; }
    },
    async publish_3d(args) {
      let rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}. A list_3d eszközzel megnézheted a projekteket.`;
      if (args.title || args.description) rec = treed.updateTreed(rec.id, { title: args.title, description: args.description }) || rec;
      try {
        const pub = await treed.publishTreed(rec.id);
        emit('treed:changed');
        const labels = treed.types || {};
        const text = `Közzétéve a 3D modell: „${pub.title}”\nCím: ${pub.url}\nVerzió: ${pub.version} · ${((Number(pub.size) || 0) / 1024).toFixed(1)} kB · ${labels[pub.type] || pub.type} · ${Number(pub.triangles || 0).toLocaleString('hu-HU')} háromszög\nA forgatható 3D néző bárki számára elérhető a linken, mobilon és asztali gépen is (érintéses forgatás, nagyítás).`;
        return withCard(text, treedCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: a 3D modell közzététele nem sikerült: ${err.message || err}`; }
    },
    async unpublish_3d(args) {
      const rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}.`;
      if (!rec.published) return withCard(`A(z) „${rec.title}” 3D modell jelenleg nincs közzétéve – nincs mit visszavonni.`, treedCardOf(rec));
      try {
        const unp = await treed.unpublishTreed(rec.id);
        emit('treed:changed');
        return withCard(`Visszavontam a(z) „${unp.title}” 3D modell közzétételét. A ${pages.publicUrl(unp.id)} cím mostantól nem érhető el. A modell munkamappája és a modell megmaradt, a publish_3d eszközzel újra közzéteheted.`, treedCardOf(unp));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async list_3d() {
      try {
        const list = treed.listTreed();
        if (!list.length) return 'Még nincs 3D projekt a TreeD stúdióban. A create_3d eszközzel készíthetsz újat (a TreeD panelen jelenik meg borítóval, kategóriákba rendezett sablonokkal).';
        const labels = treed.types || {};
        const lines = list.map((g, i) => `${i + 1}. „${g.title}” – ${g.id} – ${labels[g.type] || g.type} · ${g.meshes || 0} mesh · ${Number(g.triangles || 0).toLocaleString('hu-HU')} háromszög · ${g.template ? 'sablon: ' + g.template : (g.source === 'demo' ? 'demó sablon' : 'AI')} · ${g.published ? 'közzétéve: ' + (g.url || pages.publicUrl(g.id)) + ' (v' + (g.version || 1) + ')' : 'piszkozat'} – mappa: ${g.dir}`);
        return `TreeD 3D projektek (${list.length}):\n` + lines.join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async delete_3d(args) {
      const rec = treed.findTreed(args.model || args.id || args.treed);
      if (!rec) return `Hiba: nincs ilyen TreeD projekt: ${args.model}.`;
      try {
        const r = await treed.deleteTreed(rec.id, { remote: true });
        emit('treed:changed');
        let text = `Töröltem a(z) „${rec.title}” 3D projektet (${rec.id}): a helyi munkamappa és a közzétett változat is eltűnt.`;
        if (rec.published && !r.remoteOk && r.remoteError) text = `A helyi munkamappát töröltem, de a közzétett változat törlése nem sikerült: ${r.remoteError}`;
        return text;
      } catch (err) { return `Hiba: a törlés nem sikerült: ${err.message || err}`; }
    },
    /* ------------------------- 0.4.2 TreeDocs (dokumentumok) ------------------------- */
    async tree_docs_list() {
      try {
        const list = studios.list('docs');
        if (!list.length) return 'Még nincs TreeDocs dokumentum. A tree_docs_create eszközzel készíthetsz újat (a TreeDocs stúdióban, a Dokumentumok panelen jelenik meg).';
        const lines = list.map((d, i) => `${i + 1}. „${d.title}” – ${d.id} – ${d.published ? 'közzétéve: ' + (d.url || '') : 'piszkozat'} – ${d.words || 0} szó – módosítva: ${new Date(d.updatedAt || Date.now()).toLocaleString('hu-HU')}`);
        return `TreeDocs dokumentumok (${list.length}):\n` + lines.join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_docs_get(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}. A tree_docs_list eszközzel megnézheted a listát.`;
        const d = rec.doc;
        const plain = studioPlain(d.html).replace(/\n{3,}/g, '\n\n').trim();
        return JSON.stringify({
          id: rec.id, title: d.title, words: plain ? plain.split(/\s+/).length : 0,
          published: !!rec.meta.published, url: rec.meta.published ? rec.meta.url : '',
          header: d.header || '', footer: d.footer || '',
          text: plain.slice(0, 12000), html: String(d.html || '').slice(0, 30000)
        }, null, 1);
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_docs_create(args) {
      try {
        const title = String(args.title || '').trim() || 'Névtelen dokumentum';
        let rec;
        if (args.template) {
          rec = studios.createFromTemplate('docs', String(args.template), { title });
          if (args.html || args.markdown) { rec = studios.save('docs', rec.id, { ...rec.doc, html: args.html || studioAi.mdToHtml(args.markdown) }); }
        } else {
          const html = typeof args.html === 'string' && args.html.trim() ? args.html : (args.markdown ? studioAi.mdToHtml(args.markdown) : undefined);
          rec = studios.create('docs', { title, ...(html ? { html } : {}), header: args.header || '', footer: args.footer || '' });
        }
        emit('studios:changed', { kind: 'docs', id: rec.id });
        const plain = studioPlain(rec.doc.html).replace(/\s+/g, ' ').trim();
        const text = `Létrehoztam a „${rec.doc.title}” TreeDocs dokumentumot (${rec.id}).\nFájl: ${rec.id}.treedocs · ${plain ? plain.split(' ').length : 0} szó\nA Dokumentumok panelen megnyitható és szerkeszthető.${plain ? '\nTartalom: ' + plain.slice(0, 240) : ''}`;
        return withCard(text, docCardOf(rec));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_docs_edit(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}.`;
        const doc = { ...rec.doc };
        const incoming = typeof args.html === 'string' && args.html.trim() ? args.html : (args.markdown ? studioAi.mdToHtml(args.markdown) : '');
        const mode = String(args.mode || (incoming ? 'replace' : 'append')).toLowerCase();
        let html = String(doc.html || '');
        let note = '';
        if (args.find) {
          const r = studioFindReplace(html, args.find, args.replace || '');
          html = r.html;
          note = r.replaced ? `${r.replaced} előfordulást cseréltem` : 'A keresett szöveg nem szerepelt a dokumentumban, így nem változott semmi (a find a HTML-ben keres, pl. „<p>szöveg</p>” vagy sima szöveg)';
        } else if (incoming) {
          if (mode === 'append') { html = `${html}\n${incoming}`; note = 'a végéhez fűztem'; }
          else if (mode === 'prepend') { html = `${incoming}\n${html}`; note = 'az elejére szúrtam'; }
          else { html = incoming; note = 'lecseréltem a teljes tartalmat'; }
        } else if (args.title || args.header !== undefined || args.footer !== undefined || args.watermark !== undefined || args.pageSetup || Array.isArray(args.comments)) note = 'a dokumentum adatait módosítottam';
        else return 'Hiba: add meg a html, markdown, find/replace, title/header/footer, watermark, pageSetup vagy comments mezők valamelyikét.';
        if (args.title) doc.title = String(args.title).slice(0, 200);
        if (args.header !== undefined) doc.header = String(args.header || '');
        if (args.footer !== undefined) doc.footer = String(args.footer || '');
        doc.html = html;
        const extra = [];
        if (args.watermark !== undefined) { doc.watermark = String(args.watermark || '').slice(0, 80); extra.push(doc.watermark ? `vízjel: „${doc.watermark}”` : 'a vízjel törölve'); }
        if (args.pageSetup && typeof args.pageSetup === 'object') {
          const ps = args.pageSetup;
          doc.pageSetup = { ...(doc.pageSetup || {}), ...(ps.size ? { size: String(ps.size) } : {}), ...(ps.orientation ? { orientation: String(ps.orientation) } : {}), ...(ps.margin !== undefined ? { margin: Number(ps.margin) } : {}) };
          extra.push(`oldalbeállítás: ${doc.pageSetup.size || 'A4'} ${doc.pageSetup.orientation === 'landscape' ? 'fekvő' : 'álló'}, margó ${doc.pageSetup.margin} mm`);
        }
        if (Array.isArray(args.comments)) {
          const list = Array.isArray(doc.comments) ? doc.comments.slice() : [];
          for (const c of args.comments) {
            const text = String((c && c.text) || (typeof c === 'string' ? c : '') || '').trim();
            if (!text) continue;
            list.push({ id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quote: String((c && c.quote) || '').slice(0, 300), text: text.slice(0, 2000), author: String((c && c.author) || agent.name || 'TreeBit'), at: Date.now(), resolved: false });
          }
          doc.comments = list.slice(0, 200);
          extra.push(`${doc.comments.length} megjegyzés`);
        }
        if (Array.isArray(args.footnotes)) {
          const list = [];
          for (const fn of args.footnotes) {
            const text = String((fn && fn.text) || (typeof fn === 'string' ? fn : '') || '').trim();
            if (!text) continue;
            list.push({ id: String((fn && fn.id) || ('fn' + (list.length + 1) + Date.now().toString(36))), text: text.slice(0, 2000) });
          }
          doc.footnotes = list.slice(0, 100);
          extra.push(doc.footnotes.length + ' lábjegyzet (a szövegben <sup class="fn-ref" data-fn="azonosító">1</sup> hivatkozik rá)');
        }
        if (Array.isArray(args.trackChanges)) {
          doc.trackChanges = args.trackChanges.slice(0, 200).map((t, i) => ({ id: String((t && t.id) || ('t' + i + Date.now().toString(36))), type: (t && t.type === 'del') ? 'del' : 'ins', text: String((t && t.text) || '').slice(0, 2000), author: String((t && t.author) || 'TreeAI'), at: Number((t && t.at) || Date.now()), status: ['accepted', 'rejected'].includes(t && t.status) ? t.status : 'pending' }));
          extra.push(doc.trackChanges.length + ' követett változás');
        }
        if (extra.length) note = (note ? note + '; ' : '') + extra.join(', ');
        const saved = studios.save('docs', rec.id, doc);
        emit('studios:changed', { kind: 'docs', id: rec.id });
        return withCard(`Frissítve: „${saved.doc.title}” (${saved.id}) – ${note}.`, docCardOf(saved));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_docs_ai(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}.`;
        const task = String(args.task || 'write');
        const fullText = studioPlain(rec.doc.html);
        const source = typeof args.text === 'string' && args.text.trim() ? args.text : fullText;
        const res = await studioAi.docAssist({ task, instruction: args.instruction || '', text: source, context: fullText.slice(-6000), title: rec.doc.title, targetLang: args.targetLang || '' });
        if (!res.ok) return `Hiba: ${res.error || 'Az AI nem tudta elkészíteni a részt.'}`;
        const mode = String(args.mode || 'append').toLowerCase();
        let html = String(rec.doc.html || '');
        if (mode === 'replace' && args.find) html = studioFindReplace(html, args.find, res.html).html;
        else if (mode === 'replace-all' || mode === 'replaceall' || mode === 'replace') html = res.html;
        else if (mode === 'prepend') html = `${res.html}\n${html}`;
        else html = `${html}\n${res.html}`;
        const saved = studios.save('docs', rec.id, { ...rec.doc, html });
        emit('studios:changed', { kind: 'docs', id: rec.id });
        const src = res.source === 'llm' ? 'AI-modell' : 'demó mód (helyi tartalom)';
        return withCard(`Az AI elkészítette a részt (${src}) és beillesztette a „${saved.doc.title}” dokumentumba.\n${studioPlain(res.html).replace(/\s+/g, ' ').trim().slice(0, 500)}`, docCardOf(saved));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_docs_export(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}.`;
        const fmt = String(args.format || 'pdf').toLowerCase();
        const convTargets = ['html', 'md', 'markdown', 'txt', 'rtf', 'odt', 'epub', 'treedocs'];
        const to = fmt === 'markdown' ? 'md' : (fmt === 'word' ? 'docx' : fmt);
        const isConv = convTargets.includes(fmt);
        const ext = to;
        const safe = String(rec.doc.title || 'dokumentum').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'dokumentum';
        let abs; let inside = true;
        if (args.path) { const t = resolvePath(args.path, { allowOutside: true }); abs = /\.(pdf|docx|html|htm|md|markdown|txt|rtf|odt|epub|treedocs)$/i.test(t.abs) ? t.abs : `${t.abs}.${ext}`; inside = t.inside; }
        else abs = path.join(workspace, 'exports', `${safe}.${ext}`);
        if (!inside) { const perm = await ensureWriteAccess(abs, 'Exportálás'); if (!perm.ok) return `Hiba: ${perm.error}`; }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        if (isConv) {
          const convert = require('./convert');
          const res = await convert.convertFile(studios.fileFor('docs', rec.id), to, abs);
          return `Exportálva: „${rec.doc.title}” → ${res.path} (${to.toUpperCase()}, ${formatBytes(res.bytes)}).`;
        }
        let buf;
        if (to === 'docx') buf = studioExport.docxFromHtml(rec.doc.html);
        else if (to === 'pdf') buf = await studioExport.docPdf(studios.renderDocHtml, rec.doc);
        else return `Hiba: a TreeDocs nem exportálható .${fmt} formátumba. Használható: pdf, docx, ${convTargets.join(', ')}.`;
        fs.writeFileSync(abs, buf);
        return `Exportálva: „${rec.doc.title}” → ${abs} (${ext.toUpperCase()}, ${formatBytes(buf.length)}).`;
      } catch (err) { return `Hiba: az export nem sikerült: ${err.message || err}`; }
    },
    async tree_docs_publish(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}.`;
        const pub = await studios.publish('docs', rec.id);
        emit('pages:changed');
        return withCard(`Közzétéve: „${pub.doc.title}”\nCím: ${pub.url}\nA dokumentum olvasható, formázott változata bárki számára megnyílik a linken.`, docCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: a közzététel nem sikerült: ${err.message || err}`; }
    },
    async tree_docs_unpublish(args) {
      try {
        const rec = findStudioRec('docs', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeDocs dokumentum: ${args.id}.`;
        if (!rec.meta.published) return withCard(`A(z) „${rec.doc.title}” dokumentum jelenleg nincs közzétéve – nincs mit visszavonni.`, docCardOf(rec));
        const unp = await studios.unpublish('docs', rec.id);
        emit('pages:changed');
        return withCard(`Visszavontam a(z) „${unp.doc.title}” dokumentum közzétételét. A dokumentum és a fájl megmaradt, később újra közzétehető.`, docCardOf(unp));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async tree_docs_template(args) {
      try {
        const name = String(args.name || '').trim();
        if (!name) return 'Hiba: add meg a sablon nevét.';
        let fromId = '';
        if (args.fromId) { const rec = findStudioRec('docs', args.fromId); if (!rec) return `Hiba: nincs ilyen dokumentum a sablonhoz: ${args.fromId}.`; fromId = rec.id; }
        if (!fromId && !(typeof args.html === 'string' && args.html.trim())) return 'Hiba: add meg a fromId (melyik dokumentumból) vagy a html mezőt.';
        const tpl = studios.saveTemplate('docs', { name, description: args.description || '', ...(fromId ? { fromId } : { html: args.html }) });
        emit('studios:changed', { kind: 'docs' });
        return `Mentettem a „${tpl.name}” TreeDocs sablont (${tpl.id}). A TreeDocs panel Sablonok listájából a felhasználó új dokumentumot kezdhet vele.`;
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    /* ------------------------- 0.4.2 TreeSlides (diasorok) ------------------------- */
    async tree_slides_list() {
      try {
        const list = studios.list('slides');
        if (!list.length) return 'Még nincs TreeSlides diasor. A tree_slides_create eszközzel készíthetsz újat (akár egy leírásból, AI-val).';
        const lines = list.map((d, i) => `${i + 1}. „${d.title}” – ${d.id} – ${d.slideCount || 0} dia – ${d.published ? 'közzétéve: ' + (d.url || '') : 'piszkozat'} – módosítva: ${new Date(d.updatedAt || Date.now()).toLocaleString('hu-HU')}`);
        return `TreeSlides diasorok (${list.length}):\n` + lines.join('\n');
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_slides_get(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}. A tree_slides_list eszközzel megnézheted a listát.`;
        const d = rec.doc;
        const slides = (d.slides || []).map((s, i) => ({ index: i + 1, ...s, ...(s.image && s.image.src && /^data:/i.test(s.image.src) ? { image: { ...s.image, src: '(beágyazott kép)' } } : {}) }));
        return JSON.stringify({ id: rec.id, title: d.title, theme: (d.theme && d.theme.id) || 'forest', slideCount: slides.length, published: !!rec.meta.published, url: rec.meta.published ? rec.meta.url : '', slides }, null, 1).slice(0, 40000);
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_slides_create(args) {
      try {
        const title = String(args.title || '').trim() || 'Névtelen diasor';
        let rec; let note = ''; let source = '';
        if (args.template) {
          rec = studios.createFromTemplate('slides', String(args.template), { title });
        } else if (Array.isArray(args.slides) && args.slides.length) {
          rec = studios.create('slides', { title, slides: args.slides, theme: args.theme || undefined });
        } else if (args.prompt) {
          const ai = await studioAi.deckAssist({ prompt: String(args.prompt), count: Number(args.count) || 6 });
          rec = studios.create('slides', { title, slides: ai.slides, theme: args.theme || undefined });
          source = ai.source === 'llm' ? 'AI-modell' : 'demó mód (helyi tartalom)';
          note = `\nA diákat a leírásból készítettem (${source}).`;
        } else {
          rec = studios.create('slides', { title, theme: args.theme || undefined });
        }
        emit('studios:changed', { kind: 'slides', id: rec.id });
        const names = (rec.doc.slides || []).slice(0, 12).map((s, i) => `${i + 1}. ${s.title || '(cím nélkül)'} [${s.layout}]`).join(' · ');
        const text = `Létrehoztam a „${rec.doc.title}” TreeSlides diasort (${rec.id}.treeslides, ${rec.doc.slides.length} dia).${note}\nDiák: ${names}`;
        return withCard(text, slidesCardOf(rec));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_slides_edit(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}.`;
        const deck = { ...rec.doc, slides: (rec.doc.slides || []).map((s) => JSON.parse(JSON.stringify(s))) };
        const op = String(args.op || '').toLowerCase();
        const idx = Number(args.slideIndex || 0);
        const parseSlide = (v) => {
          if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return {}; } }
          return v && typeof v === 'object' ? v : {};
        };
        const bad = () => `Hiba: a dia sorszáma 1 és ${deck.slides.length} között legyen (a diasor ${deck.slides.length} diából áll).`;
        let note = '';
        if (op === 'add_slide') {
          const s = parseSlide(args.slide);
          if (!s.layout) s.layout = 'bullets';
          if (idx >= 1 && idx <= deck.slides.length + 1) deck.slides.splice(idx - 1, 0, s); else deck.slides.push(s);
          note = `Új dia beszúrva (összesen ${deck.slides.length} dia)`;
        } else if (op === 'update_slide') {
          if (!idx || idx > deck.slides.length) return bad();
          const patch = parseSlide(args.slide);
          deck.slides[idx - 1] = { ...deck.slides[idx - 1], ...patch };
          note = `A(z) ${idx}. dia módosítva`;
        } else if (op === 'delete_slide') {
          if (!idx || idx > deck.slides.length) return bad();
          if (deck.slides.length <= 1) return 'Hiba: az utolsó dia nem törölhető – legalább egy dia kell a diasorba.';
          deck.slides.splice(idx - 1, 1);
          note = `A(z) ${idx}. dia törölve (maradt ${deck.slides.length} dia)`;
        } else if (op === 'duplicate_slide') {
          if (!idx || idx > deck.slides.length) return bad();
          deck.slides.splice(idx, 0, JSON.parse(JSON.stringify(deck.slides[idx - 1])));
          note = `A(z) ${idx}. dia duplikálva (az új dia a(z) ${idx + 1}. helyen)`;
        } else if (op === 'move_slide') {
          const to = Number(args.toIndex || 0);
          if (!idx || idx > deck.slides.length) return bad();
          if (!to || to > deck.slides.length) return `Hiba: a toIndex 1 és ${deck.slides.length} között legyen.`;
          const [s] = deck.slides.splice(idx - 1, 1);
          deck.slides.splice(to - 1, 0, s);
          note = `A(z) ${idx}. dia a(z) ${to}. helyre került`;
        } else if (op === 'set_notes') {
          if (!idx || idx > deck.slides.length) return bad();
          deck.slides[idx - 1].notes = String(args.notes || '').slice(0, 4000);
          note = `A(z) ${idx}. dia előadói jegyzete mentve`;
        } else if (op === 'set_theme') {
          deck.theme = { ...(deck.theme || {}), id: String(args.theme || 'forest') };
          note = `A téma most: ${deck.theme.id}`;
        } else if (op === 'set_show_numbers') {
          deck.showNumbers = !(args.showNumbers === false || args.showNumbers === 'false' || args.showNumbers === 0 || args.showNumbers === '0');
          note = deck.showNumbers ? 'A diaszámozás bekapcsolva' : 'A diaszámozás kikapcsolva';
        } else if (op === 'set_transition') {
          if (!idx || idx > deck.slides.length) return bad();
          deck.slides[idx - 1].transition = String(args.transition || 'none');
          note = `A(z) ${idx}. dia áttűnése: ${deck.slides[idx - 1].transition}`;
        } else if (op === 'set_animation') {
          if (!idx || idx > deck.slides.length) return bad();
          deck.slides[idx - 1].anim = String(args.anim || 'none');
          note = `A(z) ${idx}. dia animációja: ${deck.slides[idx - 1].anim}`;
        } else if (op === 'set_title') {
          deck.title = String(args.title || deck.title).slice(0, 200);
          note = 'A cím mentve';
        } else if (op === 'set_slides') {
          if (!Array.isArray(args.slides) || !args.slides.length) return 'Hiba: a slides egy nem üres JSON-tömb legyen.';
          deck.slides = args.slides;
          note = `${args.slides.length} dia beállítva`;
        } else return 'Hiba: ismeretlen op. Használható: add_slide, update_slide, delete_slide, move_slide, duplicate_slide, set_notes, set_theme, set_title, set_slides, set_show_numbers, set_transition, set_animation.';
        const saved = studios.save('slides', rec.id, deck);
        emit('studios:changed', { kind: 'slides', id: rec.id });
        return withCard(`${note}: „${saved.doc.title}” (${saved.doc.slides.length} dia).`, slidesCardOf(saved));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_slides_ai(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}.`;
        const deck = { ...rec.doc, slides: (rec.doc.slides || []).map((s) => JSON.parse(JSON.stringify(s))) };
        const op = String(args.op || '').toLowerCase();
        const idx = Number(args.slideIndex || 0);
        const needSlide = () => !idx || idx > deck.slides.length;
        const bad = () => `Hiba: a dia sorszáma 1 és ${deck.slides.length} között legyen (a diasor ${deck.slides.length} diából áll).`;
        let note = ''; let source = '';
        if (op === 'deck') {
          const ai = await studioAi.deckAssist({ prompt: String(args.prompt || ''), count: Number(args.count) || 6 });
          deck.slides = ai.slides;
          source = ai.source === 'llm' ? 'AI-modell' : 'demó mód (helyi tartalom)';
          note = `A teljes diasort újrakészítettem (${deck.slides.length} dia, ${source})`;
        } else if (op === 'slide') {
          if (needSlide()) return bad();
          const ai = await studioAi.slideAssist({ slide: deck.slides[idx - 1], instruction: String(args.instruction || '') });
          deck.slides[idx - 1] = { ...ai.slide, layout: deck.slides[idx - 1].layout };
          source = ai.source === 'llm' ? 'AI-modell' : 'demó mód (helyi tartalom)';
          note = `A(z) ${idx}. diát átírtam (${source})`;
        } else if (op === 'notes') {
          if (needSlide()) return bad();
          const ai = await studioAi.notesAssist({ slide: deck.slides[idx - 1] });
          deck.slides[idx - 1].notes = String(ai.notes || '').slice(0, 4000);
          source = ai.source === 'llm' ? 'AI-modell' : 'demó mód (helyi tartalom)';
          note = `A(z) ${idx}. dia előadói jegyzetét megírtam (${source})`;
        } else if (op === 'image') {
          if (needSlide()) return bad();
          const slide = deck.slides[idx - 1];
          let prompt = String(args.imagePrompt || args.prompt || '').trim();
          if (!prompt) { const ai = await studioAi.imagePromptAssist({ slide }); prompt = ai.prompt; }
          const gen = await imagegen.generate({ prompt, size: '1536x1024', agentId: agent.id, count: 1 });
          if (!gen.ok || !gen.files || !gen.files[0]) return `Hiba: nem sikerült képet generálni: ${gen.error || 'ismeretlen hiba'}`;
          const f = gen.files[0];
          slide.image = { ...(slide.image || {}), src: f.dataUrl, caption: (slide.image && slide.image.caption) || '' };
          if (slide.layout !== 'image') slide.layout = 'image';
          source = gen.demo ? 'demó mód (helyi minta)' : (f.model || 'AI képmodel');
          note = `Képet generáltam a(z) ${idx}. diára (${source}); a dia elrendezése „image” lett, a képleírás: ${prompt}`;
        } else return 'Hiba: ismeretlen op. Használható: deck, slide, notes, image.';
        const saved = studios.save('slides', rec.id, deck);
        emit('studios:changed', { kind: 'slides', id: rec.id });
        return withCard(`${note}.`, slidesCardOf(saved));
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async tree_slides_export(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}.`;
        const fmt = String(args.format || 'pdf').toLowerCase();
        const convTargets = ['html', 'png'];
        const to = fmt === 'powerpoint' ? 'pptx' : fmt;
        const isConv = convTargets.includes(fmt);
        const ext = to;
        const safe = String(rec.doc.title || 'diasor').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'diasor';
        let abs; let inside = true;
        if (args.path) { const t = resolvePath(args.path, { allowOutside: true }); abs = /\.(pdf|pptx|html|png)$/i.test(t.abs) ? t.abs : `${t.abs}.${ext}`; inside = t.inside; }
        else abs = path.join(workspace, 'exports', `${safe}.${ext}`);
        if (!inside) { const perm = await ensureWriteAccess(abs, 'Exportálás'); if (!perm.ok) return `Hiba: ${perm.error}`; }
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        if (isConv) {
          const convert = require('./convert');
          const res = await convert.convertFile(studios.fileFor('slides', rec.id), to, abs);
          let extra = '';
          if (res.files && res.files.length) extra = ` Képek (${res.files.length}): ${res.files.map((f) => path.basename(f)).join(', ')}.`;
          return `Exportálva: „${rec.doc.title}” → ${res.path} (${to.toUpperCase()}, ${formatBytes(res.bytes)}, ${rec.doc.slides.length} dia).${extra}`;
        }
        let buf;
        if (to === 'pptx') buf = await studioExport.pptxFromDeck(rec.doc);
        else if (to === 'pdf') buf = await studioExport.deckPdf(studios.renderDeckHtml, rec.doc);
        else return `Hiba: a TreeSlides nem exportálható .${fmt} formátumba. Használható: pdf, pptx, ${convTargets.join(', ')}.`;
        fs.writeFileSync(abs, buf);
        return `Exportálva: „${rec.doc.title}” → ${abs} (${ext.toUpperCase()}, ${formatBytes(buf.length)}, ${rec.doc.slides.length} dia).`;
      } catch (err) { return `Hiba: az export nem sikerült: ${err.message || err}`; }
    },
    async tree_slides_publish(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}.`;
        const pub = await studios.publish('slides', rec.id);
        emit('pages:changed');
        return withCard(`Közzétéve: „${pub.doc.title}”\nCím: ${pub.url}\nA diasor bemutatóként (nyilakkal lapozható) bárki számára megnyílik a linken.`, slidesCardOf(pub, { justPublished: true }));
      } catch (err) { return `Hiba: a közzététel nem sikerült: ${err.message || err}`; }
    },
    async tree_slides_unpublish(args) {
      try {
        const rec = findStudioRec('slides', args.id);
        if (!rec) return `Hiba: nincs ilyen TreeSlides diasor: ${args.id}.`;
        if (!rec.meta.published) return withCard(`A(z) „${rec.doc.title}” diasor jelenleg nincs közzétéve – nincs mit visszavonni.`, slidesCardOf(rec));
        const unp = await studios.unpublish('slides', rec.id);
        emit('pages:changed');
        return withCard(`Visszavontam a(z) „${unp.doc.title}” diasor közzétételét. A diasor és a fájl megmaradt, később újra közzétehető.`, slidesCardOf(unp));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async tree_slides_template(args) {
      try {
        const name = String(args.name || '').trim();
        if (!name) return 'Hiba: add meg a sablon nevét.';
        let fromId = '';
        if (args.fromId) { const rec = findStudioRec('slides', args.fromId); if (!rec) return `Hiba: nincs ilyen diasor a sablonhoz: ${args.fromId}.`; fromId = rec.id; }
        if (!fromId && !(Array.isArray(args.slides) && args.slides.length)) return 'Hiba: add meg a fromId (melyik diasorból) vagy a slides tömböt.';
        const tpl = studios.saveTemplate('slides', { name, description: args.description || '', ...(fromId ? { fromId } : { slides: args.slides, theme: args.theme || { id: 'forest' } }) });
        emit('studios:changed', { kind: 'slides' });
        return `Mentettem a „${tpl.name}” TreeSlides sablont (${tpl.id}). A TreeSlides panel Sablonok listájából a felhasználó új diasort kezdhet vele.`;
      } catch (err) { return `Hiba: ${err.message || err}`; }
    },
    async write_file(args) {
      const target = resolvePath(args.path, { allowOutside: true });
      if (target.error) return `Hiba: ${target.error}`;
      if (target.abs === workspace) return 'Hiba: a munkaterület gyökere nem írható felül.';
      const perm = await ensureWriteAccess(target.abs, 'Fájl írása');
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const content = String(args.content ?? '');
      if (content.length > 3_000_000) return 'Hiba: a tartalom túl nagy (max 3 millió karakter).';
      const shownPath = target.inside ? target.rel : target.abs;
      const undoId = undo.snapshotFile({ kind: 'file', agentId: agent.id, conversationId: conversation?.id || null, tool: 'write_file', abs: target.abs, rel: shownPath, label: `Fájl írása: ${shownPath}` });
      try {
        fs.mkdirSync(path.dirname(target.abs), { recursive: true });
        fs.writeFileSync(target.abs, content, 'utf8');
      } catch (err) {
        return `Hiba: nem sikerült írni: ${err.message}`;
      }
      emit('files:changed', { agentId: agent.id });
      if (target.inside) emitPanel('files', { path: target.rel, reason: 'file-written' });
      return withUndo(JSON.stringify({ ok: true, path: shownPath, bytes: Buffer.byteLength(content), insideWorkspace: target.inside }), undoId);
    },

    async delete_file(args) {
      const target = resolvePath(args.path, { allowOutside: true });
      if (target.error) return `Hiba: ${target.error}`;
      if (target.abs === workspace || isInside(workspace, target.abs)) return 'Hiba: a munkaterület nem törölhető.';
      if (!fs.existsSync(target.abs)) return `Hiba: nincs ilyen fájl: ${args.path}`;
      const stat = fs.statSync(target.abs);
      if (stat.isDirectory()) return 'Hiba: mappát nem törölhetsz ezzel az eszközzel.';
      const perm = await ensureWriteAccess(target.abs, 'Fájl törlése');
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const delShown = target.inside ? target.rel : target.abs;
      const undoId = undo.snapshotFile({ kind: 'file', agentId: agent.id, conversationId: conversation?.id || null, tool: 'delete_file', abs: target.abs, rel: delShown, label: `Fájl törlése: ${delShown}` });
      try { fs.unlinkSync(target.abs); } catch (err) { return `Hiba: ${err.message}`; }
      emit('files:changed', { agentId: agent.id });
      return withUndo(`Törölve: ${delShown}`, undoId);
    },

    async search_files(args) {
      const query = String(args.query || '').trim();
      if (!query) return 'Hiba: adj meg keresett szót.';
      let roots;
      if (args.root) {
        const rootPath = resolveUserPath(args.root, workspace);
        if (!fs.existsSync(rootPath)) return `Hiba: nincs ilyen mappa: ${rootPath}`;
        const perm = await ensureReadAccess(rootPath, 'Keresési engedély');
        if (!perm.ok) return `Hiba: ${perm.error}`;
        roots = [rootPath];
      } else {
        const access = agent.access || { mode: 'workspace', folders: [] };
        if (access.mode === 'computer') roots = [require('os').homedir()];
        else roots = allowedRoots();
      }
      const { results, scanned, timedOut } = searchFiles({ roots, query, content: !!args.content, maxResults: 60, timeLimitMs: 9000 });
      if (!results.length) return `Nem találtam „${query}” nevű fájlt. Átnézett fájlok: ${scanned}. Keresési gyökerek: ${roots.join(', ')}`;
      const lines = results.map((r) => `${r.match === 'content' ? '[tartalom] ' : ''}${r.path} (${formatBytes(r.size)})`);
      return `Találatok (${results.length}${timedOut ? ', az időkeret lejárt' : ''}):\n${lines.join('\n')}\n\nKeresési gyökerek: ${roots.join(', ')}`;
    },

    async import_file(args) {
      const src = resolveUserPath(args.path, workspace);
      if (!fs.existsSync(src)) return `Hiba: nincs ilyen fájl: ${src}`;
      const stat = fs.statSync(src);
      if (!stat.isFile()) return 'Hiba: csak fájl importálható.';
      const perm = await ensureReadAccess(src);
      if (!perm.ok) return `Hiba: ${perm.error}`;
      const uploads = path.join(workspace, 'uploads');
      fs.mkdirSync(uploads, { recursive: true });
      const base = safeName(path.basename(src));
      let destName = base;
      let i = 1;
      while (fs.existsSync(path.join(uploads, destName))) {
        const ext = path.extname(base);
        destName = `${path.basename(base, ext)}-${i++}${ext}`;
      }
      fs.copyFileSync(src, path.join(uploads, destName));
      emit('files:changed', { agentId: agent.id });
      const rel = `uploads/${destName}`;
      emitPanel('files', { path: rel, reason: 'file-imported' });
      return JSON.stringify({ ok: true, path: rel, source: src, bytes: stat.size });
    },

    async run_shell(args) {
      const command = String(args.command || '').trim();
      if (!command) return 'Hiba: üres parancs.';
      const cwd = args.cwd ? resolveUserPath(args.cwd, workspace) : workspace;
      if (!fs.existsSync(cwd)) return `Hiba: nincs ilyen munkakönyvtár: ${cwd}`;
      const timeoutMs = Math.min(Math.max(Number(args.timeout || 60) * 1000, 1000), 300000);
      const remembered = store.isCommandRemembered(agent.id, command, cwd);
      if (!remembered) {
        const approval = await requestApproval({
          kind: 'shell',
          title: 'Parancs futtatása',
          agentId: agent.id,
          command,
          cwd,
          visible: !!args.visible,
          detail: `A(z) ${agent.name} parancsot futtatna a gépeden.`,
          allowRememberCommand: true
        });
        if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a parancs futtatását.';
        if (approval.remember) store.rememberCommand(agent.id, command, cwd);
      }
      const { runShellCommand } = require('./shell');
      const result = await runShellCommand({
        command, cwd, timeout: timeoutMs, visible: !!args.visible, signal,
        onOutput: (chunk) => emit('shell:output', { runId, toolCallId: currentToolCallId, chunk: chunk.slice(0, 4000) })
      });
      const parts = [`Kilépési kód: ${result.code}`];
      if (result.visible) parts.push(result.output);
      else if (result.error) parts.push(`Hiba: ${result.error}`);
      else {
        parts.push(result.output ? `Kimenet:\n${result.output}` : '(nincs kimenet)');
        if (result.timedOut) parts.push(result.note || 'Időtúllépés.');
        if (result.truncated) parts.push('(A kimenet csonkolva.)');
      }
      return parts.join('\n');
    },

    async open_app(args) {
      const target = String(args.target || '').trim();
      if (!target) return 'Hiba: üres cél.';
      const approval = await requestApproval({
        kind: 'open',
        title: 'Alkalmazás vagy fájl megnyitása',
        agentId: agent.id,
        target,
        detail: `A(z) ${agent.name} megnyitná a gépeden: ${target}`
      });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a megnyitást.';
      const { openTarget } = require('./shell');
      const res = await openTarget(target);
      return res.ok ? `Elindítva: ${target}` : `Hiba: ${res.error}`;
    },

    async web_search(args) {
      const res = await web.webSearch(args.query, { maxResults: args.max_results });
      currentToolCallId = null;
      const text = web.formatSearchResult(res);
      if (!res || !res.ok || !Array.isArray(res.results) || !res.results.length) return text;
      /* 0.4.9: a találatok Chrome-szerű kártyán is megjelennek a chatben (cím, URL, összefoglaló, favicon). */
      try {
        const bd = require('./browserdata');
        const card = {
          type: 'search',
          query: res.query || String(args.query || ''),
          provider: res.provider || '',
          note: res.note || '',
          results: res.results.slice(0, 8).map((r) => ({
            title: r.title || r.url || '',
            url: r.url || '',
            snippet: String(r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 280),
            host: bd.hostOf(r.url || ''),
            source: r.source || ''
          }))
        };
        return withCard(text, card);
      } catch (_) { return text; }
    },
    async web_fetch(args) {
      const res = await web.webFetch(args.url, { maxChars: args.max_chars });
      currentToolCallId = null;
      return web.formatFetchResult(res);
    },
    async browser(args) {
      if (!agent.capabilities?.browser) return 'Hiba: ennek az ügynöknek nincs böngészője.';
      const action = args.action;
      let url = args.url ? String(args.url).trim() : '';
      if (url && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && !url.startsWith('localhost')) {
        url = /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(url) ? `https://${url}` : `https://www.google.com/search?q=${encodeURIComponent(url)}`;
      }
      const payload = { agentId: agent.id, action, url, tabId: args.tabId || null, selector: args.selector || null, text: args.text ?? null, direction: args.direction || 'down', submit: !!args.submit };
      let result;
      try {
        result = await rpc('browser:action', payload);
      } catch (err) {
        return `Hiba: a böngészőművelet nem sikerült: ${err.message}`;
      }
      if (!result || result.error) return `Hiba: ${result?.error || 'ismeretlen böngészőhiba'}`;
      if (action === 'screenshot' && result.dataUrl) {
        const b64 = result.dataUrl.replace(/^data:image\/\w+;base64,/, '');
        const dir = path.join(workspace, 'screenshots');
        fs.mkdirSync(dir, { recursive: true });
        const name = `browser-${Date.now()}.png`;
        fs.writeFileSync(path.join(dir, name), Buffer.from(b64, 'base64'));
        emit('files:changed', { agentId: agent.id });
        emitPanel('files', { path: `screenshots/${name}`, reason: 'browser-screenshot' });
        return JSON.stringify({ ok: true, path: `screenshots/${name}`, url: result.url || '' });
      }
      if (action === 'read' || action === 'navigate') {
        emit('browser:changed', { agentId: agent.id });
      }
      return JSON.stringify(result);
    },

    /* -------- 0.4.9: beépített böngésző adatai (a jelszavak tartalma soha nem kerül ide) -------- */
    async browser_history(args) {
      const bd = require('./browserdata');
      const action = String(args.action || 'list').toLowerCase();
      if (action === 'list' || action === 'search') {
        const limit = Math.max(1, Math.min(Number(args.limit) || 20, 100));
        const items = bd.listHistory({ q: args.query || '', limit });
        if (!items.length) return args.query ? `Nincs találat az előzményekben: „${args.query}”.` : 'Még nincs előzmény a beépített böngészőben.';
        return JSON.stringify({ ok: true, count: items.length, items: items.map((h) => ({ id: h.id, title: h.title, url: h.url, host: h.host, at: h.at, time: new Date(Number(h.at) || 0).toISOString() })) });
      }
      if (action === 'open') {
        let url = String(args.url || '').trim();
        if (!url && args.id) { const hit = bd.listHistory({ limit: 4000 }).find((h) => h.id === args.id); url = hit ? hit.url : ''; }
        if (!url) return 'Hiba: add meg az url-t vagy egy létező előzmény id-jét.';
        if (!agent.capabilities?.browser) return 'Hiba: ennek az ügynöknek nincs saját böngészője, ezért nem tudom megnyitni az oldalt.';
        let r = null;
        try { r = await rpc('browser:action', { agentId: agent.id, action: 'navigate', url }); } catch (err) { return `Hiba: ${err.message}`; }
        emit('browser:changed', { agentId: agent.id });
        return r && r.error ? `Hiba: ${r.error}` : `Megnyitva a beépített böngészőben: ${url}`;
      }
      if (action === 'delete') {
        const ids = [...(Array.isArray(args.ids) ? args.ids : []), ...(args.id ? [args.id] : [])].filter(Boolean).map(String);
        if (!ids.length) return 'Hiba: add meg az id vagy az ids mezőt.';
        const n = bd.removeHistory(ids);
        return `${n} előzmény törölve.`;
      }
      if (action === 'clear') {
        const total = bd.listHistory({ limit: 4000 }).length;
        if (!total) return 'Az előzmények már üresek.';
        const approval = await requestApproval({ kind: 'browser', title: 'Előzmények törlése', agentId: agent.id, command: 'browser_history clear', target: `${total} bejegyzés`, detail: `A(z) ${agent.name} törölné a beépített böngésző összes előzményét (${total} bejegyzés).` });
        if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte az előzmények törlését.';
        const n = bd.clearHistory();
        return `${n} előzmény törölve.`;
      }
      return 'Hiba: ismeretlen művelet (list, search, open, delete, clear).';
    },
    async browser_bookmarks(args) {
      const bd = require('./browserdata');
      const action = String(args.action || 'list').toLowerCase();
      if (action === 'list') {
        const items = bd.listBookmarks().map((b) => ({ id: b.id, title: b.title, url: b.url, at: b.at }));
        return items.length ? JSON.stringify({ ok: true, count: items.length, items }) : 'Még nincs könyvjelző a beépített böngészőben.';
      }
      if (action === 'add') {
        if (!args.url) return 'Hiba: add meg az url-t.';
        const r = bd.addBookmark({ url: String(args.url), title: args.title || '' });
        return r.ok ? `${r.existed ? 'A könyvjelző már létezett, a címe frissítve.' : 'Könyvjelző elmentve.'} (${r.bookmark.url})` : `Hiba: ${r.error}`;
      }
      if (action === 'remove') {
        const key = String(args.id || args.url || '').trim();
        if (!key) return 'Hiba: add meg az id vagy az url mezőt.';
        const n = bd.removeBookmark(key);
        return n ? 'Könyvjelző törölve.' : 'Nem találtam ilyen könyvjelzőt.';
      }
      return 'Hiba: ismeretlen művelet (list, add, remove).';
    },
    async browser_settings(args) {
      const bd = require('./browserdata');
      const action = String(args.action || 'get').toLowerCase();
      if (action === 'get') return JSON.stringify({ ok: true, settings: bd.getSettings() });
      if (action !== 'set') return 'Hiba: ismeretlen művelet (get, set).';
      const patch = {};
      if (args.settings && typeof args.settings === 'object') Object.assign(patch, args.settings);
      if (args.key) patch[String(args.key)] = args.value;
      const allowed = ['homepage', 'searchEngine', 'downloadDir', 'saveHistory', 'passwordManager', 'cookies', 'zoom', 'theme', 'popups', 'javascript', 'askDownloadDir', 'restoreTabs', 'linkOpen'];
      const keys = Object.keys(patch).filter((k) => allowed.includes(k));
      if (!keys.length) return `Hiba: nincs módosítható beállítás. Engedélyezett kulcsok: ${allowed.join(', ')}`;
      const clean = {}; for (const k of keys) clean[k] = patch[k];
      const approval = await requestApproval({ kind: 'browser', title: 'Böngésző beállításának módosítása', agentId: agent.id, command: 'browser_settings', target: keys.join(', '), detail: `A(z) ${agent.name} módosítaná a beépített böngésző beállításait: ${JSON.stringify(clean).slice(0, 300)}` });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a beállítás módosítását.';
      const next = bd.setSettings(clean);
      return JSON.stringify({ ok: true, settings: next });
    },
    /* 0.5.0: felhőszinkron – állapot és indítás. A szinkronkódot, a tokent és az API-kulcsokat ez az eszköz soha nem adja vissza. */
    async sync_status() {
      const md = require('./moredata');
      const chatSync = require('./chat-sync');
      const settingsSync = require('./settings-sync');
      const memorySync = require('./memory-sync');
      const browserSync = require('./browser-sync');
      const notesSync = require('./notes-sync');
      const brief = (s) => ({ enabled: !!s.enabled, lastSyncAt: Number(s.lastSyncAt) || 0, lastPushed: Number(s.lastPushed) || 0, lastPulled: Number(s.lastPulled) || 0, lastRemoved: Number(s.lastRemoved) || 0, lastError: String(s.lastError || '') });
      const more = md.status();
      return JSON.stringify({
        ok: true,
        hasCode: !!notesSync.getCode(),
        notes: brief({ enabled: true, ...notesSync.status() }),
        chats: brief(chatSync.status()),
        settings: brief(settingsSync.status()),
        memory: brief(memorySync.status()),
        browser: brief(browserSync.status()),
        moreData: {
          enabled: more.enabled, lastSyncAt: more.lastSyncAt, lastPushed: more.lastPushed, lastPulled: more.lastPulled, lastRemoved: more.lastRemoved, lastSkipped: more.lastSkipped, lastError: more.lastError, syncing: more.syncing,
          items: (more.items || []).map((it) => ({ id: it.id, title: it.title, enabled: it.enabled !== false }))
        },
        note: 'A szinkronkódot és a titkokat ez az eszköz nem adja vissza. A szinkron be- és kikapcsolása, valamint a típusonkénti kapcsolók a Beállítások → Adatok fülön vannak.'
      });
    },
    async sync_now() {
      const md = require('./moredata');
      const chatSync = require('./chat-sync');
      const settingsSync = require('./settings-sync');
      const memorySync = require('./memory-sync');
      const browserSync = require('./browser-sync');
      const notesSync = require('./notes-sync');
      if (!notesSync.getCode()) return 'Hiba: nincs megadva szinkronkód, ezért a szinkron nem indítható. A felhasználó a Beállítások → Adatok fülön adhatja meg.';
      const out = {};
      const run = async (key, fn) => { try { const r = await fn(); out[key] = r && typeof r === 'object' ? { ok: r.ok !== false, pushed: r.pushed || 0, pulled: r.pulled || 0, removed: r.removed || 0, skipped: r.skipped || 0, error: r.error || '' } : { ok: false, error: 'ismeretlen válasz' }; } catch (err) { out[key] = { ok: false, error: String(err.message || err) }; } };
      await run('notes', () => notesSync.syncNow());
      await run('chats', () => chatSync.syncNow());
      await run('settings', () => settingsSync.syncNow());
      await run('memory', () => memorySync.syncNow ? memorySync.syncNow() : memorySync.sync());
      await run('browser', () => browserSync.syncNow());
      await run('moreData', () => md.syncNow());
      const anyErr = Object.entries(out).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error}`);
      const tot = Object.values(out).reduce((a, v) => ({ pushed: a.pushed + (v.pushed || 0), pulled: a.pulled + (v.pulled || 0), removed: a.removed + (v.removed || 0) }), { pushed: 0, pulled: 0, removed: 0 });
      try { emit('moredata:changed', { items: [], action: 'sync' }); } catch (_) { /* ignore */ }
      return JSON.stringify({ ok: anyErr.length === 0, total: tot, results: out, errors: anyErr, message: anyErr.length ? `A szinkron részben sikerült: ${anyErr.join('; ')}` : `A szinkron kész: felküldve ${tot.pushed}, letöltve ${tot.pulled}, törölve ${tot.removed}.` });
    },
    async browser_passwords() {
      const bd = require('./browserdata');
      const items = bd.passwordMeta();
      if (!items.length) return 'Nincs mentett jelszó. A felhasználó a treeai://password oldalon vehet fel vagy importálhat jelszavakat.';
      return JSON.stringify({ ok: true, count: items.length, items: items.map((p) => ({ id: p.id, site: p.site || '', url: p.url || '', username: p.username || '', updatedAt: p.updatedAt || 0 })), note: 'Csak metaadatok (oldal, URL, felhasználónév). A jelszavakat ez az eszköz soha nem adja vissza.' });
    },
    async screen_screenshot(args) {
      if (!agent.capabilities?.screen) return 'Hiba: ennek az ügynöknek nincs képernyő-hozzáférése.';
      const approval = await requestApproval({ kind: 'screen', title: 'Képernyőkép készítése', agentId: agent.id, command: 'screen_screenshot', detail: `A(z) ${agent.name} képernyőképet készítene a gépedről.` });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a képernyőkép készítését.';
      const screentools = require('./screentools');
      const shot = await screentools.screenshot({ displayIndex: Number(args.display) || 0 });
      const dir = path.join(workspace, 'screenshots');
      fs.mkdirSync(dir, { recursive: true });
      const name = `screen-${Date.now()}.png`;
      fs.writeFileSync(path.join(dir, name), shot.png);
      emit('files:changed', { agentId: agent.id });
      emitPanel('files', { path: `screenshots/${name}`, reason: 'screen-screenshot' });
      return JSON.stringify({
        ok: true, path: `screenshots/${name}`, width: shot.width, height: shot.height,
        screenWidth: shot.screenWidth, screenHeight: shot.screenHeight,
        note: 'A kattintás (x, y) koordinátái a képernyő képpontjaiban (screenWidth × screenHeight) értendők.', image: true
      });
    },

    async screen_click(args) {
      if (!agent.capabilities?.screen) return 'Hiba: ennek az ügynöknek nincs képernyő-hozzáférése.';
      const x = Number(args.x); const y = Number(args.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Hiba: hiányzó vagy hibás koordináta.';
      const approval = await requestApproval({ kind: 'screen', title: 'Kattintás a képernyőn', agentId: agent.id, command: `screen_click ${Math.round(x)},${Math.round(y)}`, detail: `A(z) ${agent.name} kattintana a képernyőn: (${Math.round(x)}, ${Math.round(y)}) ${args.button || 'left'}${args.double ? ' (dupla)' : ''}.` });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a kattintást.';
      const screentools = require('./screentools');
      const res = await screentools.click({ x, y, button: args.button || 'left', double: !!args.double });
      return res.ok ? JSON.stringify({ ok: true, clicked: [Math.round(x), Math.round(y)] }) : `Hiba: ${res.error}`;
    },

    async screen_type(args) {
      if (!agent.capabilities?.screen) return 'Hiba: ennek az ügynöknek nincs képernyő-hozzáférése.';
      const text = String(args.text || '');
      if (!text) return 'Hiba: üres szöveg.';
      const approval = await requestApproval({ kind: 'screen', title: 'Szöveg beírása', agentId: agent.id, command: 'screen_type', detail: `A(z) ${agent.name} beírná ezt a szöveget az aktív ablakba: „${text.slice(0, 160)}${text.length > 160 ? '…' : ''}”` });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a gépelést.';
      const screentools = require('./screentools');
      const res = await screentools.typeText(text);
      return res.ok ? JSON.stringify({ ok: true, typed: text.length }) : `Hiba: ${res.error}`;
    },

    async screen_key(args) {
      if (!agent.capabilities?.screen) return 'Hiba: ennek az ügynöknek nincs képernyő-hozzáférése.';
      const key = String(args.key || '').trim();
      if (!key) return 'Hiba: üres billentyű.';
      const approval = await requestApproval({ kind: 'screen', title: 'Billentyű lenyomása', agentId: agent.id, command: `screen_key ${key}`, detail: `A(z) ${agent.name} lenyomná ezt a billentyűt: ${key}` });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte a billentyű lenyomását.';
      const screentools = require('./screentools');
      const res = await screentools.pressKey(key);
      return res.ok ? JSON.stringify({ ok: true, key }) : `Hiba: ${res.error}`;
    },

    async request_secret(args) {
      if (!agent.capabilities?.secrets) return 'Hiba: ennek az ügynöknek nincs titokkezelése.';
      const kind = ['password', 'card', 'text'].includes(args.kind) ? args.kind : 'text';
      let targetWcId = null;
      try { targetWcId = await getActiveBrowserTarget(agent.id); } catch (_) { targetWcId = null; }
      const res = await requestSecret({
        agentId: agent.id,
        label: String(args.label || 'Titok'),
        kind,
        reason: String(args.reason || ''),
        selectors: args.selectors && typeof args.selectors === 'object' ? args.selectors : null,
        targetWcId
      });
      if (!res || res.status === 'cancelled') return 'A felhasználó megszakította a titok megadását. Ne kérdezz tovább utána; ajánld fel, hogy később újra megpróbáljuk.';
      if (res.status === 'filled') return `A felhasználó biztonságosan megadta a titkot, elmentettem (azonosító: ${res.id}), és ki is töltöttem az oldalra. Az értékét nem látom és nem is látod.`;
      if (res.status === 'fill-failed') return `A titkot elmentettem (azonosító: ${res.id}), de a kitöltés nem sikerült (${res.error || 'nem találtam a mezőt'}). A felhasználó kézzel beírhatja, vagy megpróbálhatod a fill_secret eszközzel más selectorokkal.`;
      return `A titkot a felhasználó biztonságosan elmentette (azonosító: ${res.id}). Az értékét nem látod.`;
    },

    async fill_secret(args) {
      if (!agent.capabilities?.secrets) return 'Hiba: ennek az ügynöknek nincs titokkezelése.';
      const found = vault.getSecretFields(args.secretId);
      if (!found) return 'Hiba: nincs ilyen titok azonosító. Használd a list_secrets eszközt.';
      let targetWcId = null;
      try { targetWcId = await getActiveBrowserTarget(agent.id); } catch (_) { targetWcId = null; }
      if (!targetWcId) return 'Hiba: nincs nyitott böngészőlap, ahova kitölthetném. Előbb nyiss meg egy oldalt.';
      const selectors = args.selectors || found.entry.selectors || null;
      const res = await context.fillSecretInPage({ targetWcId, fields: found.fields, selectors, kind: found.entry.kind });
      return res.ok ? 'A titok ki lett töltve az aktív oldalra. Az értékét nem látod.' : `Hiba: a kitöltés nem sikerült: ${res.error}`;
    },

    async list_secrets() {
      const list = vault.listSecrets();
      if (!list.length) return 'A biztonságos tároló üres.';
      return list.map((s) => `- ${s.id} · ${s.label} (${s.kind})`).join('\n');
    },

    async note_create(args) {
      if (!agent.capabilities?.notes) return 'Hiba: nincs jegyzetfüzet-hozzáférés.';
      let folderId = null;
      const notesState = store.getNotesState();
      if (args.folder) {
        let folder = notesState.folders.find((f) => f.name.toLowerCase() === String(args.folder).toLowerCase());
        if (!folder) folder = store.createNoteFolder(String(args.folder));
        folderId = folder.id;
      }
      const note = store.createNote({ title: args.title, body: args.body, folderId, agentId: agent.id });
      emit('notes:changed', { action: 'created', noteId: note.id });
      emitPanel('notes', { noteId: note.id, reason: 'note-created' });
      return JSON.stringify({ ok: true, id: note.id, title: note.title });
    },

    async kb_search(args) {
      const res = kb.search({ query: args.query, limit: args.limit || 5 });
      return kb.formatSearchResult(res);
    },

    async fk_list(args) {
      const q = String(args.query || '').trim();
      const files = q ? fk.search(q, 30) : fk.list();
      if (!files.length) return q ? `A Fájltudásban nincs találat erre: „${q}”.` : 'A közös Fájltudás jelenleg üres.';
      return files.map((f) => `- ${f.path} (${fk.humanSize(f.size)}${f.kind === 'text' ? ', szöveg' : f.kind === 'image' ? ', kép' : f.kind === 'pdf' ? ', PDF' : ''})${f.snippet && f.where === 'content' ? `\n  …${f.snippet}…` : ''}`).join('\n');
    },

    async fk_read(args) {
      const file = fk.readForTool(args.path);
      if (file.kind === 'text') {
        return `Fájl: ${file.path} (${fk.humanSize(file.size)})\n---\n${file.text || '(üres fájl)'}`;
      }
      if (file.kind === 'image' && file.dataUrl) {
        return `Fájl: ${file.path} – kép (${fk.humanSize(file.size)}). A kép a felhasználó Fájltudás panelén megnyitható; a tartalmát szövegként nem tudod beolvasni, de az ocr_file eszközzel kiolvashatod a szövegét, ha a fájl a munkaterületen van.`;
      }
      if (file.kind === 'pdf') return `Fájl: ${file.path} – PDF (${fk.humanSize(file.size)}). A szövegét az ocr_file eszközzel olvashatod ki.`;
      return `Fájl: ${file.path} – ${file.note || 'bináris fájl, szövegként nem olvasható.'}`;
    },

    async fk_write(args) {
      let undoId = null;
      try { undoId = undo.snapshotFile({ kind: 'fk', agentId: agent.id, conversationId: conversation?.id || null, tool: 'fk_write', abs: fk.resolve(args.path).abs, rel: String(args.path || ''), label: `Fájltudás írása: ${args.path}` }); } catch (_) { undoId = null; }
      const file = fk.write(args.path, args.content === undefined ? '' : args.content);
      emit('fk:changed', { action: 'ai-write', path: file.path, agentId: agent.id });
      return withUndo(`Elmentve a Fájltudásba: ${file.path} (${fk.humanSize(file.size)}). A fájl minden TreeBit és TreeByte chat számára elérhető, és a felhasználó a Fájltudás panelen látja.`, undoId);
    },

    async editor_list() {
      const docs = ed.list();
      const opened = fo.list();
      if (!docs.length && !opened.length) return 'A „+ File” szerkesztőben és a fájlmegnyitóban jelenleg nincs nyitott dokumentum. A felhasználó a Fájlok panelen nyithat meg fájlt, vagy a „+ File” gombbal újat; te az editor_write eszközzel (name megadásával) hozhatsz létre újat.';
      const lines = [];
      for (const d of docs) lines.push(`- ${d.id} · „${d.name}” · ${d.lines} sor · ${d.path ? d.path : 'még nincs mentve'}${d.dirty ? ' · MENTETLEN változás' : ' · mentve'}`);
      for (const d of opened) lines.push(`- ${d.id} · „${d.name}” · ${d.kind}${d.editable ? ' (szerkeszthető)' : ' (csak megtekinthető)'} · ${d.path || 'nincs útvonal'}${d.dirty ? ' · MENTETLEN változás' : ''}${d.fromArchive ? ' · archívumból kibontva' : ''}`);
      return lines.join('\n');
    },

    async editor_read(args) {
      const doc = resolveEditorDoc(args.id);
      if (!doc) {
        const od = fo.findDoc(args.id);
        if (od) return fo.aiRead(od, args);
        return `Hiba: nincs ilyen dokumentum a szerkesztőben vagy a megnyitott fájlok között (${args.id || 'nincs azonosító'}). Nyitott dokumentumok: ${[...ed.list().map((d) => `${d.id} (${d.name})`), ...fo.list().map((d) => `${d.id} (${d.name})`)].join(', ') || 'nincs'}.`;
      }
      const lines = doc.content.split('\n');
      const total = lines.length;
      let s = Math.max(1, Number(args.start_line) || 1);
      let e = Math.min(total, Number(args.end_line) || total);
      if (e < s) return `Hiba: az end_line (${args.end_line}) kisebb, mint a start_line (${args.start_line}). A dokumentum ${total} soros.`;
      const width = String(e).length;
      const body = lines.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(width, ' ')}| ${l}`).join('\n');
      const head = `Dokumentum: „${doc.name}” (id: ${doc.id}) · ${total} sor · ${doc.path ? 'út: ' + doc.path : 'még nincs mentve'}${doc.dirty ? ' · mentetlen változás' : ''}`;
      const tail = (s > 1 || e < total) ? `\n--- (${s}–${e}. sor a ${total}-ból; a többiért add meg a start_line / end_line mezőt)` : '';
      return `${head}\n---\n${body || '(üres)'}${tail}`;
    },

    async editor_edit(args) {
      const doc = resolveEditorDoc(args.id);
      if (!doc) {
        const od = fo.findDoc(args.id);
        if (od) {
          const out = await fo.aiEdit(od, args);
          if (out.startsWith('Hiba:')) return out;
          emit('opener:changed', { reason: 'ai', docId: od.id });
          return out;
        }
        return `Hiba: nincs ilyen dokumentum a szerkesztőben vagy a megnyitott fájlok között (${args.id || 'nincs azonosító'}). Nyitott dokumentumok: ${[...ed.list().map((d) => `${d.id} (${d.name})`), ...fo.list().map((d) => `${d.id} (${d.name})`)].join(', ') || 'nincs'}.`;
      }
      let res;
      const undoId = undo.snapshotEditor({ agentId: agent.id, conversationId: conversation?.id || null, tool: 'editor_edit', docId: doc.id, docName: doc.name, content: doc.content, label: `Szerkesztő módosítás: ${doc.name}` });
      if (args.find !== undefined && args.find !== null && args.find !== '') res = ed.editFind(doc.id, { find: args.find, replace: args.replace, all: !!args.all, occurrence: args.occurrence });
      else if (args.start_line !== undefined && args.start_line !== null && args.start_line !== '') res = ed.editLines(doc.id, { start_line: args.start_line, end_line: args.end_line, new_text: args.new_text });
      else return 'Hiba: adj meg vagy „find” + „replace” mezőt, vagy „start_line” (+ „end_line”) + „new_text” mezőt.';
      if (!res.ok) return `Hiba: ${res.error}`;
      emit('editor:changed', { reason: 'ai', docId: doc.id, doc: res.doc });
      const st = ed.changeSummary(doc.id);
      const what = res.mode === 'find' ? `${res.replacements} szövegrész lecserélve` : `${res.start}–${res.end}. sor lecserélve (${res.removed} sor helyett ${res.added} sor)`;
      return withUndo(`Kész: a(z) „${doc.name}” dokumentum célzottan módosítva – ${what}. A mentett állapothoz képest: +${st.added} / −${st.removed} sor. A többi sor érintetlen. ${st.dirty ? 'A változás még nincs lemezre mentve (a felhasználó látja a Változások nézetben, és Ctrl+S-sel menthet).' : 'A dokumentum mentett állapotban van.'} A változás visszavonható (Ctrl+Z vagy „Visszavonás” a kártyán).`, undoId);
    },

    async editor_write(args) {
      const content = args.content === undefined || args.content === null ? '' : String(args.content);
      if (args.id) {
        const doc = resolveEditorDoc(args.id);
        if (!doc) {
          const od = fo.findDoc(args.id);
          if (od) {
            const out = await fo.aiWrite(od, args);
            if (out.startsWith('Hiba:')) return out;
            emit('opener:changed', { reason: 'ai', docId: od.id });
            return out;
          }
          return `Hiba: nincs ilyen dokumentum a szerkesztőben vagy a megnyitott fájlok között (${args.id}). Nyitott dokumentumok: ${[...ed.list().map((d) => `${d.id} (${d.name})`), ...fo.list().map((d) => `${d.id} (${d.name})`)].join(', ') || 'nincs'}.`;
        }
        const undoId = undo.snapshotEditor({ agentId: agent.id, conversationId: conversation?.id || null, tool: 'editor_write', docId: doc.id, docName: doc.name, content: doc.content, label: `Szerkesztő átírás: ${doc.name}` });
        const res = ed.writeAll(doc.id, content);
        emit('editor:changed', { reason: 'ai', docId: doc.id, doc: res.doc });
        return withUndo(`Kész: a(z) „${doc.name}” dokumentum teljes tartalma lecserélve (${ed.countLines(res.doc.content)} sor). A változás visszavonható (Ctrl+Z). ${doc.path ? 'A fájl nincs automatikusan lemezre mentve – a felhasználó Ctrl+S-sel vagy kérésre az editor_save eszközzel mentheti.' : 'A dokumentumnak még nincs útvonala: a felhasználó „Mentés másként” ablakban adhatja meg, hová kerüljön.'}`, undoId);
      }
      const created = ed.create({ name: args.name || 'uj-dokumentum.txt', content });
      emit('editor:changed', { reason: 'ai', docId: created.id, doc: created });
      return `Új dokumentum létrehozva a „+ File” szerkesztőben: „${created.name}” (id: ${created.id}), ${ed.countLines(created.content)} sor. A felhasználó látja a szerkesztő panelen, és „Mentés másként” ablakban mentheti a gépre.`;
    },

    async editor_save(args) {
      const doc = resolveEditorDoc(args.id);
      if (!doc) {
        const od = fo.findDoc(args.id);
        if (!od) return `Hiba: nincs ilyen dokumentum a szerkesztőben vagy a megnyitott fájlok között (${args.id || 'nincs azonosító'}). Nyitott dokumentumok: ${[...ed.list().map((d) => `${d.id} (${d.name})`), ...fo.list().map((d) => `${d.id} (${d.name})`)].join(', ') || 'nincs'}.`;
        const res = fo.save(od.id, { force: !!args.overwrite });
        if (!res.ok) return `Hiba: ${res.error}`;
        emit('opener:changed', { reason: 'save', docId: od.id });
        return `Elmentve a lemezre: ${res.doc.path} (${res.doc.name}, ${fo.humanSize(res.doc.size)}).`;
      }
      const target = args.path ? String(args.path).trim() : '';
      let saveAbs = doc.path;
      try { if (target) saveAbs = ed.expand(target); } catch (_) { /* marad a dokumentum útvonala */ }
      const undoId = saveAbs ? undo.snapshotEditorDisk({ agentId: agent.id, conversationId: conversation?.id || null, tool: 'editor_save', docId: doc.id, docName: doc.name, abs: saveAbs, label: `Szerkesztő mentése: ${doc.name}` }) : null;
      const res = target ? ed.saveAs(doc.id, target, { force: !!args.overwrite }) : ed.save(doc.id, { force: !!args.overwrite });
      if (!res.ok) return `Hiba: ${res.error}`;
      emit('editor:changed', { reason: 'save', docId: doc.id, doc: res.doc });
      return withUndo(`Elmentve a lemezre: ${res.doc.path} (${ed.countLines(res.doc.content)} sor, ${res.doc.content.length} karakter).`, undoId);
    },
    async send_message(args) {
      // A köztes üzenetet a futtató (agent-runner) közvetlenül a chatbe teszi; ide csak külön hívásnál kerül.
      const text = String(args.text || '').trim();
      return text ? 'Az üzenet megjelent a felhasználó chatjében.' : 'Hiba: a send_message „text” mezője üres.';
    },
    async note_search(args) {
      const q = String(args.query || '').toLowerCase().trim();
      const notes = store.getNotesState().notes
        .filter((n) => !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 20);
      if (!notes.length) return 'Nincs találat a jegyzetek között.';
      return notes.map((n) => `- ${n.id} · ${n.title} (${n.updatedAt.slice(0, 16).replace('T', ' ')})`).join('\n');
    },

    async note_read(args) {
      const note = store.getNotesState().notes.find((n) => n.id === args.id);
      if (!note) return 'Hiba: nincs ilyen jegyzet.';
      return `# ${note.title}\n\n${note.body}`;
    },

    async note_update(args) {
      const note = store.getNotesState().notes.find((n) => n.id === args.id);
      if (!note) return 'Hiba: nincs ilyen jegyzet. Használd a note_search eszközt.';
      const patch = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.body !== undefined) patch.body = args.body;
      if (args.append !== undefined) patch.body = `${note.body}${note.body.endsWith('\n') || !note.body ? '' : '\n'}${args.append}`;
      const undoId = undo.snapshotNote({ agentId: agent.id, conversationId: conversation?.id || null, tool: 'note_update', noteId: note.id, title: note.title, body: note.body, label: `Jegyzet módosítása: ${note.title}` });
      const updated = store.updateNote(note.id, patch);
      emit('notes:changed', { action: 'updated', noteId: note.id });
      emitPanel('notes', { noteId: note.id, reason: 'note-updated' });
      return withUndo(JSON.stringify({ ok: true, id: updated.id, title: updated.title }), undoId);
    },

    async memory_add(args) {
      if (!agent.capabilities?.memory) return 'Hiba: nincs memóriahozzáférés.';
      const fact = String(args.fact || '').trim();
      if (!fact) return 'Hiba: üres memóriaelem.';
      const scope = String(args.scope || '').toLowerCase() === 'global' ? 'global' : `agent:${agent.id}`;
      const item = memory.add({ scope, text: fact.slice(0, 300), source: 'tool' });
      if (!item) return 'Hiba: a memóriaelem nem menthető (túl rövid vagy megtelt a memória).';
      emit('agents:changed'); emit('memory:changed', { action: 'added', id: item.id });
      try { require('./memory-sync').touch(); } catch (_) { /* ignore */ }
      return item.duplicate ? 'Ez a tény már szerepel a memóriában.' : `Elmentve a ${scope === 'global' ? 'közös (globális) ' : ''}memóriába (${item.id}).`;
    },
    async memory_update(args) {
      const sc = args.scope ? (args.scope === 'global' ? 'global' : `agent:${args.scope}`) : '';
      const item = memory.update(String(args.id || ''), String(args.fact || ''), sc);
      if (!item) return 'Hiba: nincs ilyen memóriaelem.';
      emit('agents:changed'); emit('memory:changed', { action: 'updated', id: item.id });
      try { require('./memory-sync').touch(); } catch (_) { /* ignore */ }
      return 'A memóriaelem módosítva.';
    },
    async memory_remove(args) {
      const sc = args.scope ? (args.scope === 'global' ? 'global' : `agent:${args.scope}`) : '';
      const ok = memory.remove(String(args.id || ''), sc);
      if (!ok) return 'Hiba: nincs ilyen memóriaelem.';
      emit('agents:changed'); emit('memory:changed', { action: 'removed', id: args.id });
      try { require('./memory-sync').touch(); } catch (_) { /* ignore */ }
      return 'A memóriaelem törölve.';
    },
    async memory_list() {
      const all = memory.listAll().filter((m) => m.scope === 'global' || m.agentId === agent.id);
      if (!all.length) return 'A memóriád még üres.';
      return all.map((m) => `- ${m.id}${m.scope === 'global' ? ' (közös)' : ''}: ${m.text}`).join('\n');
    },
    async team_add_task(args) {
      const title = String(args.title || '').trim();
      if (!title) return 'Hiba: a feladat címe üres.';
      let assignee = '';
      if (args.assignee) { const a = store.getAgent(String(args.assignee)) || store.listAgents().find((x) => x.kind === 'byte' && x.name.toLowerCase() === String(args.assignee).toLowerCase()); if (a && a.kind === 'byte') assignee = a.id; }
      const t = team.addTask({ title, brief: String(args.brief || title), assignee, createdBy: `${agent.kind === 'bit' ? 'bit' : 'byte'}:${agent.id}` });
      return `Felvételre került a csapattáblára: „${t.title}” (${t.id})${t.assignee ? ` → ${t.assigneeName || t.assignee}` : ' – a csapatvezető osztja ki'}.`;
    },
    async team_board() {
      const b = team.board();
      if (!b.tasks.length) return 'A csapattábla üres. A team_add_task eszközzel vehetsz fel feladatot.';
      return b.tasks.map((t) => `- [${t.id}] ${t.title} · ${t.status === 'todo' ? 'nyitott' : t.status === 'doing' ? 'folyamatban' : t.status === 'done' ? 'kész' : 'hiba'}${t.assigneeName ? ' · ' + t.assigneeName : ''}${t.result ? ` · ${t.result.replace(/\s+/g, ' ').slice(0, 200)}` : ''}${t.error ? ` · hiba: ${t.error.slice(0, 200)}` : ''}`).join('\n');
    },
    async team_assign(args) {
      const t = team.getTask(String(args.id || '')) || team.list().find((x) => x.title.toLowerCase() === String(args.id || '').toLowerCase());
      if (!t) return 'Hiba: nincs ilyen feladat.';
      const q = String(args.agent || '').toLowerCase();
      const a = store.listAgents().find((x) => x.kind === 'byte' && (x.id === args.agent || x.name.toLowerCase() === q || x.name.toLowerCase().startsWith(q)));
      if (!a) return 'Hiba: nincs ilyen TreeByte.';
      const up = team.assignTask(t.id, a.id);
      return `A(z) „${up.title}” feladat ${a.name} TreeByte-hoz került.`;
    },
    async team_run(args) {
      const ids = args.ids ? String(args.ids).split(/[,\s]+/).map((x) => x.trim()).filter(Boolean) : null;
      const r = await team.runBoard({ parallel: Number(args.parallel) || 3, ids, wait: true, manual: true });
      if (!r.results || !r.results.length) return r.message || 'Nem futott le feladat.';
      return r.results.map((x) => `- ${x.ok ? 'Kész' : 'Hiba'}: ${x.title || (team.getTask(x.id) || {}).title || x.id}${x.ok ? ` – ${String(x.result || '').replace(/\s+/g, ' ').slice(0, 400)}` : ` – ${x.error || ''}`}`).join('\n');
    },
    async team_remove_task(args) {
      const t = team.getTask(String(args.id || '')) || team.list().find((x) => x.title.toLowerCase() === String(args.id || '').toLowerCase());
      if (!t) return 'Hiba: nincs ilyen feladat.';
      team.removeTask(t.id);
      return `A(z) „${t.title}” feladat törölve a tábláról.`;
    },

    async task_create(args) {
      if (!agent.capabilities?.collaboration) return 'Hiba: nincs feladattábla-hozzáférés.';
      let assignedTo = null;
      if (args.assignedTo) {
        const target = resolveAgentRef(args.assignedTo);
        if (!target) return `Hiba: nem találom az ügynököt: ${args.assignedTo}. Elérhető: ${store.listAgents().filter((a) => a.kind === 'byte').map((a) => a.name).join(', ')}`;
        assignedTo = target.id;
      }
      const task = store.createTask({ title: args.title, description: args.description || '', assignedTo, createdBy: agent.id, groupId: group?.id || null, conversationId: conversation?.id || null });
      emit('collab:changed');
      return JSON.stringify({ ok: true, id: task.id, title: task.title, assignedTo: task.assignedTo, status: task.status });
    },

    async task_update(args) {
      const task = store.getCollab().tasks.find((t) => t.id === args.id);
      if (!task) return 'Hiba: nincs ilyen feladat.';
      const patch = {};
      for (const key of ['status', 'title', 'description', 'result']) if (args[key] !== undefined) patch[key] = args[key];
      if (args.assignedTo !== undefined) {
        const target = resolveAgentRef(args.assignedTo);
        if (!target) return `Hiba: nem találom az ügynököt: ${args.assignedTo}`;
        patch.assignedTo = target.id;
      }
      const updated = store.updateTask(task.id, patch);
      emit('collab:changed');
      return JSON.stringify({ ok: true, id: updated.id, status: updated.status, assignedTo: updated.assignedTo });
    },

    async task_list(args) {
      let tasks = [...store.getCollab().tasks];
      if (args.status) tasks = tasks.filter((t) => t.status === args.status);
      if (args.assignedTo) {
        const target = resolveAgentRef(args.assignedTo);
        if (!target) return 'Hiba: ismeretlen ügynök.';
        tasks = tasks.filter((t) => t.assignedTo === target.id);
      }
      if (!tasks.length) return 'A feladattábla üres (a szűréssel).';
      return tasks.slice(0, 40).map((t) => {
        const who = store.getAgent(t.assignedTo);
        return `- ${t.id} [${t.status}] ${t.title}${who ? ' → ' + who.name : ''}${t.description ? '\n  ' + t.description.slice(0, 300) : ''}${t.result ? '\n  Eredmény: ' + t.result.slice(0, 300) : ''}`;
      }).join('\n');
    },

    async handoff_task(args) {
      if (!agent.capabilities?.collaboration) return 'Hiba: nincs együttműködési hozzáférés.';
      const target = resolveAgentRef(args.toAgent);
      if (!target) return `Hiba: nem találom az ügynököt: ${args.toAgent}. Elérhető Byte-ok: ${store.listAgents().filter((a) => a.kind === 'byte').map((a) => a.name).join(', ')}`;
      if (target.id === agent.id) return 'Hiba: saját magadnak nem tudsz feladatot átadni. Használd a task_create eszközt.';
      if (target.kind !== 'byte') return `Hiba: ${target.name} egy TreeBit, nem tud önálló feladatot átvenni. Válassz TreeByte ügynököt.`;
      const task = store.createTask({ title: args.title, description: args.instruction, assignedTo: target.id, createdBy: agent.id, groupId: group?.id || null, conversationId: conversation?.id || null });
      store.addAgentMessage({ from: agent.id, to: target.id, body: `Átadott feladat: ${args.title}\n\n${args.instruction}`, taskId: task.id });
      emit('collab:changed');
      return `A feladatot átadtam ${target.name} részére (${task.id}). A közös táblán „Teendő” állapotban van; a felhasználó a Feladatok panelen a „Futtatás” gombbal indíthatja.`;
    },

    async message_agent(args) {
      if (!agent.capabilities?.collaboration) return 'Hiba: nincs üzenetküldési hozzáférés.';
      const target = resolveAgentRef(args.toAgent);
      if (!target) return `Hiba: nem találom az ügynököt: ${args.toAgent}`;
      if (target.id === agent.id) return 'Hiba: magadnak nem küldhetsz üzenetet.';
      const msg = store.addAgentMessage({ from: agent.id, to: target.id, body: args.message, taskId: args.taskId || null });
      emit('collab:changed');
      return `Az üzenetet eljuttattam ${target.name} részére (${msg.id}).`;
    },

    async share_page(args) {
      if (!agent.capabilities?.collaboration) return 'Hiba: nincs megosztási hozzáférés.';
      let target = null;
      if (args.toAgent) {
        target = resolveAgentRef(args.toAgent);
        if (!target) return `Hiba: nem találom az ügynököt: ${args.toAgent}`;
      }
      const page = store.addSharedPage({ url: args.url, title: args.title || args.url, note: args.note || '', sharedBy: agent.id, toAgent: target?.id || null });
      if (target) store.addAgentMessage({ from: agent.id, to: target.id, body: `Megosztott oldal: ${args.title || args.url}\n${args.url}${args.note ? '\n\n' + args.note : ''}` });
      emit('collab:changed');
      return `Az oldal bekerült a közös oldalgyűjteménybe (${page.id})${target ? `, és elküldtem ${target.name} részére` : ''}.`;
    },

    async delegate_task(args) {
      if (!group) return 'Hiba: a delegate_task csak csoportos beszélgetésben használható.';
      if (typeof runSubAgent !== 'function') return 'Hiba: most nem indítható csapattárs.';
      const target = resolveAgentRef(args.toAgent);
      if (!target) return `Hiba: nem találom a csapattársat: ${args.toAgent}. Csoporttagok: ${(group.memberIds || []).map((id) => store.getAgent(id)?.name).filter(Boolean).join(', ')}`;
      if (!group.memberIds.includes(target.id)) return `Hiba: ${target.name} nem tagja a(z) ${group.name} csoportnak.`;
      if (target.id === agent.id) return 'Hiba: saját magadnak nem delegálhatsz.';
      if (target.kind !== 'byte') return `Hiba: ${target.name} egy TreeBit, csak beszélgetni tud, önálló részfeladatot nem tud végrehajtani.`;
      const task = store.createTask({ title: args.title || `Részfeladat: ${target.name}`, description: args.instruction, assignedTo: target.id, createdBy: agent.id, groupId: group.id, conversationId: conversation?.id || null, status: 'doing' });
      emit('collab:changed');
      emit('group:delegate', { groupId: group.id, conversationId: conversation?.id, from: agent.id, to: target.id, instruction: args.instruction, taskId: task.id });
      try {
        const result = await runSubAgent({ agent: target, instruction: args.instruction, group, conversation, parentAgent: agent, taskId: task.id });
        const text = String(result?.text || '(nincs válasz)');
        store.updateTask(task.id, { status: 'done', result: text.slice(0, 6000) });
        emit('collab:changed');
        return `${target.name} elvégezte a részfeladatot. A válasza:\n\n${text}`;
      } catch (err) {
        store.updateTask(task.id, { status: 'todo', result: `Hiba: ${err.message}` });
        emit('collab:changed');
        return `Hiba: ${target.name} részfeladata nem sikerült: ${err.message}`;
      }
    }
,

    /* ------------------- helyzet, időjárás, útvonal, árfolyam, diagram ------------------- */

    async get_location() {
      const r = await place.resolveForAgent({ agentId: agent.id, agentName: agent.name, reason: 'helyzethez kötött válaszhoz (időjárás, útvonaltervezés)' });
      if (!r.ok) return r.error;
      const p = r.place;
      const text = `A felhasználó helyzete: ${p.label} (szélesség ${p.lat}, hosszúság ${p.lon}) – forrás: ${p.sourceLabel || p.source}.`;
      return withCard(text, { type: 'place', place: { label: p.label, lat: p.lat, lon: p.lon, source: p.source, sourceLabel: p.sourceLabel || '' }, updatedAt: new Date().toISOString() });
    },

    async weather_forecast(args) {
      const days = Math.max(1, Math.min(7, Number(args.days) || 5));
      let target = null;
      let sourceLabel = '';
      const placeName = String(args.place || '').trim();
      const hasCoords = args.lat !== undefined && args.lat !== null && args.lon !== undefined && args.lon !== null && Number.isFinite(Number(args.lat)) && Number.isFinite(Number(args.lon));
      if (placeName) {
        const results = await geo.geocode(placeName, { count: 1 });
        if (!results.length) return `Hiba: nem találom ezt a helyet: „${placeName}”. Próbáld a város nevét (pl. Budapest, Bécs).`;
        const g = results[0];
        target = { label: [g.name, g.country].filter(Boolean).join(', '), lat: g.lat, lon: g.lon, source: 'manual' };
        sourceLabel = 'megadott hely';
      } else if (hasCoords) {
        target = { label: `${Number(args.lat)}, ${Number(args.lon)}`, lat: Number(args.lat), lon: Number(args.lon), source: 'manual' };
        sourceLabel = 'megadott koordináta';
      } else {
        const r = await place.resolveForAgent({ agentId: agent.id, agentName: agent.name, reason: 'időjárás-előrejelzéshez a pontos helyzeted alapján' });
        if (!r.ok) return r.error;
        target = r.place;
        sourceLabel = r.place.sourceLabel || '';
      }
      let fc = await weather.forecast({ lat: target.lat, lon: target.lon, days, place: target });
      if (!fc.ok) {
        // nincs internet: egyértelműen minta adatként jelölt kártya, hogy a felület így is kipróbálható legyen
        fc = weather.sample({ place: { label: target.label, lat: target.lat, lon: target.lon, source: target.source } });
        sourceLabel = 'minta hely';
      }
      fc.place = { label: target.label || (fc.place && fc.place.label) || '', lat: target.lat, lon: target.lon, source: target.source, sourceLabel };
      return withCard(weather.summary(fc), weather.cardFromForecast(fc, { sourceLabel }));
    },

    async route_plan(args) {
      const toName = String(args.to || '').trim();
      if (toName.length < 2) return 'Hiba: add meg a célhelyet (to), pl. "Bécs".';
      const mode = geo.MODE_LABEL[args.mode] ? args.mode : 'driving';
      const toRes = await geo.geocode(toName, { count: 1 });
      if (!toRes.length) return `Hiba: nem találom a célt: „${toName}”. Próbáld a város nevét (pl. Bécs, Budapest).`;
      const to = { label: [toRes[0].name, toRes[0].country].filter(Boolean).join(', '), lat: toRes[0].lat, lon: toRes[0].lon, sourceLabel: 'megadott hely' };
      let from;
      const fromName = String(args.from || '').trim();
      if (fromName) {
        const fr = await geo.geocode(fromName, { count: 1 });
        if (!fr.length) return `Hiba: nem találom a kiindulóhelyet: „${fromName}”.`;
        from = { label: [fr[0].name, fr[0].country].filter(Boolean).join(', '), lat: fr[0].lat, lon: fr[0].lon, sourceLabel: 'megadott hely' };
      } else {
        const r = await place.resolveForAgent({ agentId: agent.id, agentName: agent.name, reason: 'innen induló útvonaltervezéshez' });
        if (!r.ok) return r.error;
        from = { label: r.place.label, lat: r.place.lat, lon: r.place.lon, sourceLabel: r.place.sourceLabel || '' };
      }
      const rt = await geo.route({ from, to, mode });
      const url = geo.mapsUrl({ from, to, mode });
      const modeLabel = geo.MODE_LABEL[mode];
      const dur = rt.durationMin >= 60 ? `${Math.floor(rt.durationMin / 60)} óra ${rt.durationMin % 60} perc` : `${rt.durationMin} perc`;
      const lines = [
        `Útvonal: ${from.label} → ${to.label}`,
        `Közlekedés: ${modeLabel}`,
        `Távolság: ${rt.distanceKm} km`,
        `Becsült menetidő: ${dur}${mode === 'transit' ? ' (tömegközlekedéssel; az autós útvonal alapján becsülve)' : ''}`,
        rt.approx ? 'A távolság és az idő légvonalból becsült (az útvonalszolgáltatás most nem érhető el).' : 'Az útvonal adatai: OSRM.',
        `Google Maps útvonal: ${url}`
      ];
      return withCard(lines.join('\n'), { type: 'route', from, to, mode, modeLabel, distanceKm: rt.distanceKm, durationMin: rt.durationMin, durationText: dur, approx: !!rt.approx, googleUrl: url, source: rt.approx ? 'becslés' : 'OSRM' });
    },

    async fx_rates(args) {
      const base = String(args.base || 'EUR').trim().toUpperCase() || 'EUR';
      let symbols = args.symbols;
      if (typeof symbols === 'string') symbols = symbols.split(/[\s,;]+/);
      if (!Array.isArray(symbols) || !symbols.length) symbols = ['HUF', 'USD'];
      const days = Math.max(1, Math.min(365, Number(args.days) || 14));
      const data = await rates.fx({ base, symbols, days });
      if (!data.ok) return `Hiba: ${data.error}`;
      if (!data.series.dates || !data.series.dates.length) {
        // ha az idősor nem érhető el, az aznapi árfolyamból egy pontból álló diagram készül
        const syms = Object.keys(data.rates || {});
        data.series = { dates: [data.date], values: Object.fromEntries(syms.map((s) => [s, [data.rates[s]]])) };
      }
      const text = `${rates.summary(data)}\n\n${rates.markdownTable(data)}`;
      return withCard(text, { type: 'chart', spec: rates.chartSpec(data) });
    },

    async make_chart(args) {
      const rawLabels = Array.isArray(args.labels) ? args.labels : String(args.labels || '').split(/[;,]/);
      const labels = rawLabels.map((x) => String(x === null || x === undefined ? '' : x).trim()).filter((x) => x !== '').slice(0, 60);
      if (!labels.length) return 'Hiba: a diagramhoz legalább egy címke (labels) kell, pl. ["jan","feb","már"].';
      let seriesIn = args.series;
      if (typeof seriesIn === 'string') { try { seriesIn = JSON.parse(seriesIn); } catch (_) { seriesIn = null; } }
      if (Array.isArray(args.values) && !Array.isArray(seriesIn)) seriesIn = [{ name: args.seriesName || 'Érték', values: args.values }];
      if (!Array.isArray(seriesIn)) return 'Hiba: a diagramhoz adatsor kell: series: [{ name, values: [...] }].';
      const series = [];
      for (const s of seriesIn.slice(0, 6)) {
        if (!s || typeof s !== 'object' || !Array.isArray(s.values)) continue;
        const vals = s.values.slice(0, labels.length).map((v) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) ? n : null; });
        if (vals.every((v) => v === null)) continue;
        series.push({ name: String(s.name || `Sorozat ${series.length + 1}`).slice(0, 60), values: vals });
      }
      if (!series.length) return 'Hiba: a diagram adatsorai nem tartalmaznak számot. A values mezőben számok legyenek, pl. [10, 20, 35].';
      const type = ['line', 'bar', 'pie'].includes(args.type) ? args.type : 'line';
      const spec = { type, title: String(args.title || 'Diagram').slice(0, 120), subtitle: String(args.subtitle || '').slice(0, 160), labels, series, unit: String(args.unit || '').slice(0, 30), source: 'TreeAI' };
      return withCard('Elkészült a diagram – a válasz alatt látható.', { type: 'chart', spec });
    },

    /* ------------------------- bevásárlókosár (0.2.9) --------------------- */

    async shop_search(args) {
      const query = String(args.query || '').trim();
      if (!query) return 'Hiba: add meg a keresőszót.';
      const max = Math.min(20, Math.max(3, Number(args.max) || 8));
      const storeArg = String(args.store || '').trim();
      const stores = storeArg ? shop.resolveStores(storeArg) : [];
      const lines = [];
      const oneStore = storeArg && !/^(mind|all|auto|mindegyik|barmelyik|bármelyik)$/i.test(storeArg);
      if (stores.length && oneStore) {
        for (const st of stores.slice(0, 4)) {
          const url = shop.searchUrlFor(st, query);
          const res = await shop.fetchHtml(url, { timeoutMs: 15000 });
          if (!res.ok) { lines.push(`${st.name}: a keresőoldal nem érhető el (${res.error}). Kereső-URL: ${url}`); continue; }
          const hits = shop.parseSearchResults(res.html, st, res.finalUrl || url);
          if (!hits.length) { lines.push(`${st.name}: a keresőoldalon nem találtam kiolvasható találatot. Nyisd meg kézzel: ${url}`); continue; }
          lines.push(`${st.name} találatok (${hits.length}):`);
          for (const h of hits.slice(0, max)) lines.push(`- ${h.name}${h.price !== null ? ` – ${shop.formatMoney(h.price, h.currency || st.currency)}` : ''} – ${h.url}`);
        }
        if (lines.some((l) => / találatok \(\d+\):$/.test(l))) {
          return `${lines.join('\n')}\n\nA termékoldal pontos adataiért (márka, készlet) hívd a shop_product eszközt, utána a basket_add-dal tedd a kosárba.`;
        }
      }
      // Általános út: webkeresés (bármely áruházra működik).
      const q = storeArg && oneStore ? `${query} ${storeArg}` : `${query} ár vásárlás`;
      let webRes = null;
      try { webRes = await web.webSearch(q, { maxResults: max }); } catch (_) { webRes = null; }
      const extra = lines.length ? `${lines.join('\n')}\n\n` : '';
      if (webRes && Array.isArray(webRes.results) && webRes.results.length) {
        const rows = webRes.results.slice(0, max).map((r) => `- ${r.title} – ${r.url}${r.snippet ? `\n  ${String(r.snippet).replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
        return `${extra}Webes találatok („${q}”):\n${rows.join('\n')}\n\nA termékoldal adatait a shop_product eszközzel olvasd ki, utána a basket_add-dal tedd a kosárba. Ismert áruházak: ${shop.knownStoreList()}.`;
      }
      return `${extra}Nem találtam találatot. Ismert áruházak: ${shop.knownStoreList()}. Próbáld a termék pontos nevével, vagy adj meg egy termékoldal-URL-t a shop_product-hoz.`;
    },

    async shop_product(args) {
      const url = web.normalizeUrl(args.url);
      if (!url) return 'Hiba: érvénytelen webcím (csak http/https).';
      const res = await shop.fetchHtml(url);
      if (!res.ok) return `Hiba: ${res.error}`;
      const p = shop.parseProduct(res.html, res.finalUrl || url);
      if (!p.ok) return 'Hiba: az oldalon nem találtam termékadatot (sem név, sem ár). Lehet, hogy az oldal JavaScripttel töltődik be: nyisd meg a böngészővel, vagy add meg kézzel a nevet és az árat a basket_add-ban (name, price, brand, store).';
      productCache.set(shop.urlKey(url), p);
      return shop.formatProduct(p);
    },

    async basket_add(args) {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      const qty = Math.max(1, Math.min(99, Math.round(Number(args.qty) || 1)));
      let product = null;
      if (args.url) {
        const url = web.normalizeUrl(args.url);
        if (!url) return 'Hiba: érvénytelen termék-URL.';
        const key = shop.urlKey(url);
        product = productCache.get(key) || null;
        if (!product) {
          const res = await shop.fetchHtml(url);
          if (!res.ok) return `Hiba: a termékoldal nem érhető el (${res.error}). Ha ismered az adatokat, tedd be névvel és árral: name, price, brand, store.`;
          product = shop.parseProduct(res.html, res.finalUrl || url);
          if (product.ok) productCache.set(key, product);
        }
        if (!product || !product.ok) return 'Hiba: a termékoldalról nem sikerült adatot kiolvasni. Add meg kézzel: name, price, brand, store.';
      } else if (args.name) {
        const st = args.store ? shop.storeByName(args.store) : null;
        const pn = args.price === undefined || args.price === null || args.price === '' ? null : Number(args.price);
        const storeLabel = String(args.store || '').trim();
        product = {
          ok: true, url: '', name: String(args.name).slice(0, 200), brand: String(args.brand || '').slice(0, 80),
          price: Number.isFinite(pn) ? pn : null, currency: String(args.currency || (st && st.currency) || 'HUF').toUpperCase(),
          image: '', source: 'kézzel megadva',
          storeId: st ? st.id : ('manual:' + (storeLabel.toLowerCase() || 'unknown')),
          storeName: st ? st.name : (storeLabel || 'Ismeretlen áruház'),
          storeDomain: st ? st.domain : '', storeKnown: !!st, inStock: null
        };
      } else {
        return 'Hiba: adj meg termék-URL-t (url) vagy terméknevet (name).';
      }
      const res = shop.addItem(ensureBasket(), product, qty);
      saveBasket(res.basket);
      const sum = shop.summarize(res.basket);
      return withCard(shop.formatBasketText(sum, { added: res.item, merged: res.merged }), shop.basketCard(sum));
    },

    async basket_update(args) {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      const r = shop.updateQty(ensureBasket(), args.item, args.qty);
      if (r.error) return `Hiba: ${r.error}`;
      saveBasket(r.basket);
      const sum = shop.summarize(r.basket);
      const msg = r.removed ? `Töröltem a kosárból: ${r.item.name}.` : `Módosítottam a mennyiséget: ${r.item.name} → ${r.item.qty} db.`;
      return withCard(`${msg}\n\n${shop.formatBasketText(sum)}`, shop.basketCard(sum));
    },

    async basket_remove(args) {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      const r = shop.removeItem(ensureBasket(), args.item);
      if (r.error) return `Hiba: ${r.error}`;
      saveBasket(r.basket);
      const sum = shop.summarize(r.basket);
      return withCard(`Töröltem a kosárból: ${r.item.name}.\n\n${shop.formatBasketText(sum)}`, shop.basketCard(sum));
    },

    async basket_show() {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      const sum = shop.summarize(ensureBasket());
      return withCard(shop.formatBasketText(sum), shop.basketCard(sum));
    },

    async basket_clear() {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      saveBasket([]);
      return 'Kiürítettem a bevásárlókosarat.';
    },

    async shop_profile() {
      const prof = loadShopProfile();
      const a = prof.addressId ? vault.getSecretFields(prof.addressId) : null;
      const c = prof.cardId ? vault.getSecretFields(prof.cardId) : null;
      const lines = [];
      lines.push(`Mentett szállítási cím: ${a ? 'igen (elmentve a titkos tárolóba; az értékét nem látom)' : 'nincs'}.`);
      lines.push(`Mentett bankkártya: ${c ? 'igen (elmentve a titkos tárolóba; az értékét nem látom)' : 'nincs'}.`);
      if (!a || !c) lines.push('A hiányzó adatokat a shop_setup eszközzel kérheted be a titkos ablakban – a felhasználó csak egyszer adja meg őket, te soha nem látod.');
      if (prof.updatedAt) lines.push(`Utolsó mentés: ${String(prof.updatedAt).slice(0, 10)}.`);
      return lines.join('\n');
    },

    async shop_setup() {
      const prof = loadShopProfile();
      const done = [];
      const hasAddress = !!(prof.addressId && vault.getSecretFields(prof.addressId));
      const hasCard = !!(prof.cardId && vault.getSecretFields(prof.cardId));
      if (!hasAddress) {
        const res = await requestSecret({
          agentId: agent.id, label: 'Szállítási cím', kind: 'address',
          reason: 'A kiszállítási címet egyszer adod meg itt, a titkos ablakban. Az AI csak a mentés tényét látja, az értékeket soha.',
          selectors: null, targetWcId: null
        });
        if (!res || res.status === 'cancelled') return 'A felhasználó megszakította a szállítási cím megadását. Ne kérdezz tovább utána; kérdezd meg, hogy később újra megpróbáljuk-e.';
        if (res.id) { prof.addressId = res.id; prof.updatedAt = new Date().toISOString(); saveShopProfile(prof); done.push('szállítási cím elmentve'); }
      } else done.push('szállítási cím már mentve volt');
      if (!hasCard) {
        const res = await requestSecret({
          agentId: agent.id, label: 'Bankkártya', kind: 'card',
          reason: 'A bankkártya adatait egyszer adod meg itt, a titkos ablakban. Az AI nem látja őket, csak a mentés tényét.',
          selectors: null, targetWcId: null
        });
        if (!res || res.status === 'cancelled') return `A bankkártya megadását megszakította. ${done.length ? 'Ami elkészült: ' + done.join(', ') + '. ' : ''}A kártya nélkül a checkout nem tudja kitölteni a fizetési adatokat.`;
        if (res.id) { prof.cardId = res.id; prof.updatedAt = new Date().toISOString(); saveShopProfile(prof); done.push('bankkártya elmentve'); }
      } else done.push('bankkártya már mentve volt');
      return `A titkos ablak bezárult. Eredmény: ${done.join(', ')}. Az értékeket nem látom és nem is látod; a tároló a védett adatmappában, titkosítva van. A kosár jóváhagyás utáni checkoutjánál innen töltöm ki őket.`;
    },

    async shop_checkout(args) {
      if (!conversation) return 'Hiba: ehhez a beszélgetéshez nem tartozik kosár.';
      const basket = ensureBasket();
      if (!basket.length) return 'Hiba: a bevásárlókosár üres. Előbb tedd be a termékeket a basket_add eszközzel.';
      const prof = loadShopProfile();
      const addressOk = !!(prof.addressId && vault.getSecretFields(prof.addressId));
      const cardOk = !!(prof.cardId && vault.getSecretFields(prof.cardId));
      const full = shop.summarize(basket);
      const filter = String(args.store || '').trim().toLowerCase();
      const groups = filter ? full.groups.filter((g) => g.storeId.toLowerCase() === filter || g.storeName.toLowerCase().includes(filter)) : full.groups;
      if (!groups.length) return `Hiba: nincs „${args.store}” nevű áruház a kosárban.`;
      const totalsMap = new Map();
      for (const g of groups) totalsMap.set(g.currency, shop.round2((totalsMap.get(g.currency) || 0) + g.total));
      const totals = [...totalsMap.entries()].map(([currency, total]) => ({ currency, total }));
      const summary = {
        ...full, groups, totals,
        itemCount: groups.reduce((s, g) => s + g.count, 0), storeCount: groups.length,
        currency: totals.length === 1 ? totals[0].currency : '',
        grandTotal: totals.length === 1 ? totals[0].total : null,
        mixedCurrency: totals.length > 1
      };
      const approval = await requestApproval({
        kind: 'payment',
        title: 'Fizetés jóváhagyása',
        agentId: agent.id,
        detail: String(args.note || ''),
        basket: shop.basketCard(summary),
        hasAddress: addressOk,
        hasCard: cardOk
      });
      if (!approval || !approval.approved) return 'A felhasználó nem hagyta jóvá a fizetést. A kosár változatlan. Ne kérdezz újra, amíg a felhasználó nem szól.';
      const reports = [];
      for (const g of groups) {
        const st = shop.storeById(g.storeId);
        if (!st || !st.cart) { reports.push(`${g.storeName}: ehhez az áruházhoz nincs ismert kosár-oldal – a böngészőben kézzel nyisd meg az áruházat.`); continue; }
        try {
          await rpc('browser:action', { agentId: agent.id, action: 'navigate', url: st.cart });
          emit('browser:changed', { agentId: agent.id });
        } catch (err) { reports.push(`${g.storeName}: a böngészőt nem sikerült megnyitni (${err.message}). Nyisd meg: ${st.cart}`); continue; }
        await new Promise((r) => setTimeout(r, 1500));
        let targetWcId = null;
        try { targetWcId = await getActiveBrowserTarget(agent.id); } catch (_) { targetWcId = null; }
        if (!targetWcId) { reports.push(`${g.storeName}: nincs nyitott böngészőlap a kitöltéshez – nyisd meg: ${st.cart}`); continue; }
        if (typeof context.runScriptInPage !== 'function') { reports.push(`${g.storeName}: a böngésző kitöltése ebben a környezetben nem érhető el – nyisd meg: ${st.cart}`); continue; }
        const addressFields = addressOk ? ((vault.getSecretFields(prof.addressId) || {}).fields || {}) : {};
        const cardFields = cardOk ? ((vault.getSecretFields(prof.cardId) || {}).fields || {}) : {};
        try {
          const rr = await context.runScriptInPage(targetWcId, shop.checkoutFillScript({ address: addressFields, card: cardFields }));
          if (!rr || rr.ok === false) throw new Error((rr && rr.error) || 'a szkript nem futott le');
          const report = rr.result;
          const s = shop.summarizeCheckoutReport(report);
          if (s.ok) reports.push(`${g.storeName}: az űrlap kitöltve (${s.filled.join(', ')})${s.missing.length ? `; nem talált mező: ${s.missing.join(', ')}` : ''}. Oldal: ${st.cart}`);
          else reports.push(`${g.storeName}: nem találtam kitölthető mezőt az oldalon (${st.cart}) – lehet, hogy be kell jelentkezni, vagy előbb a kosárba kell tenni a tételeket.`);
        } catch (err) { reports.push(`${g.storeName}: a kitöltés nem sikerült (${err.message || err}). Oldal: ${st.cart}`); }
      }
      return `A felhasználó jóváhagyta a fizetést.\n\n${reports.join('\n')}\n\nFontos: a Megrendelés/Fizetés gombot NEM nyomtam meg. A kosár tartalmát és a végösszeget az áruház oldala mutatja; a megrendelést a felhasználó indítja el. A kártyaadatokat és a címet a titkos tárolóból töltöttem ki, az értékeket nem látom.`;
    }
  };

  /* --------------- 0.3.0: háttérfeladatok, makrók, visszavonás, mappa-figyelők --------------- */

  function findJob(ref) {
    const q = String(ref || '').trim();
    const list = jobs.list();
    if (!list.length) return null;
    if (!q || /^(legutóbbi|legutobbi|utolsó|utolso|latest)$/i.test(q)) return list[0];
    const lq = q.toLowerCase();
    return list.find((j) => j.id === q) || list.find((j) => j.title.toLowerCase() === lq) || list.find((j) => j.title.toLowerCase().includes(lq)) || null;
  }

  function findWatcher(ref) {
    const q = String(ref || '').trim();
    if (!q) return null;
    const lq = q.toLowerCase();
    const list = watchers.list();
    return list.find((w) => w.id === q) || list.find((w) => w.folder.toLowerCase() === lq) || list.find((w) => w.folder.toLowerCase().includes(lq)) || null;
  }

  function defaultByteAgent() {
    const bytes = store.listAgents().filter((a) => a.kind === 'byte');
    return bytes.find((a) => a.id !== agent.id) || bytes[0] || null;
  }

  Object.assign(handlers, {
    async job_start(args) {
      const wanted = String(args.agent || args.toAgent || args.to || '').trim();
      let target = null;
      if (wanted) {
        target = resolveAgentRef(wanted);
        if (!target) return `Hiba: nem találom az ügynököt: ${wanted}. Elérhető ügynökök: ${store.listAgents().map((a) => `${a.name} (${a.kind === 'bit' ? 'TreeBit' : 'TreeByte'})`).join(', ')}`;
        if (target.kind !== 'byte') return `Hiba: ${target.name} egy TreeBit, ő nem tud önálló háttérfeladatot futtatni. Válassz TreeByte ügynököt (pl. Byte).`;
      } else {
        target = defaultByteAgent();
        if (!target) return 'Hiba: nincs TreeByte ügynök, akinek a feladatot adhatnám.';
      }
      const instruction = String(args.instruction || '').trim();
      if (!instruction) return 'Hiba: add meg a feladat leírását (instruction).';
      const res = jobs.startJob({
        agentId: target.id,
        title: args.title || instruction.replace(/\s+/g, ' ').slice(0, 60),
        instruction,
        origin: conversation ? { conversationId: conversation.id, agentId: agent.id } : null,
        source: agent.id === target.id ? 'tool-self' : 'tool',
        notify: true
      });
      if (!res.ok) return `Hiba: ${res.error}`;
      const who = agent.id === target.id ? 'saját magadnak' : `${target.name} részére`;
      return `A háttérfeladat elindult (${res.id}): „${res.job.title}” – ${who}, a saját beszélgetésében fut, a háttérben. Közben nyugodtan folytathatjuk a munkát; amikor kész vagy elakad, az eredményt ide is elküldöm. Az Automatizálás panelen látod a listáját.`;
    },

    async job_list(args) {
      const statusLabels = { queued: 'sorban', running: 'fut', needs_user: 'válaszra vár', interrupted: 'megszakadt', paused: 'szünetel', done: 'kész', error: 'hiba', cancelled: 'leállítva' };
      let list = jobs.list();
      if (args.status) list = list.filter((j) => j.status === args.status);
      if (!list.length) return args.status ? `Nincs „${statusLabels[args.status] || args.status}” állapotú háttérfeladat.` : 'Most nincs háttérfeladat. A job_start eszközzel indíthatsz egyet.';
      return `Háttérfeladatok (${list.length}):\n` + list.slice(0, 25).map((j) => {
        const a = store.getAgent(j.agentId);
        const extra = j.waiting ? ` – elakadt: ${j.waiting.reason || j.waiting.kind}` : (j.error ? ` – hiba: ${String(j.error).slice(0, 120)}` : (j.result && j.status === 'done' ? ` – ${String(j.result).replace(/\s+/g, ' ').slice(0, 160)}` : ''));
        return `- ${j.id} [${statusLabels[j.status] || j.status}] „${j.title}” – ${a ? a.name : j.agentId}${j.steps ? `, ${j.steps} lépés` : ''}${extra}`;
      }).join('\n');
    },

    async job_status(args) {
      const job = findJob(args.id);
      if (!job) return `Hiba: nem találom a háttérfeladatot: ${args.id}. Használd a job_list eszközt.`;
      return jobs.describe(job);
    },

    async job_cancel(args) {
      const job = findJob(args.id);
      if (!job) return `Hiba: nem találom a háttérfeladatot: ${args.id}.`;
      if (!['queued', 'running', 'needs_user', 'interrupted', 'paused'].includes(job.status)) return `A(z) „${job.title}” feladat már nem fut (állapot: ${job.status}).`;
      const res = jobs.cancel(job.id);
      if (!res.ok) return `Hiba: ${res.error}`;
      return `A(z) „${job.title}” háttérfeladatot leállítottam.`;
    },

    async job_resume(args) {
      const job = findJob(args.id);
      if (!job) return `Hiba: nem találom a háttérfeladatot: ${args.id}.`;
      if (job.status === 'running' || job.status === 'queued') return `A(z) „${job.title}” feladat épp fut.`;
      if (!jobs.RESUMABLE.has(job.status)) return `A(z) „${job.title}” feladat most nem folytatható (állapot: ${job.status}).`;
      const res = jobs.resume(job.id, { answer: args.answer || '' });
      if (!res.ok) return `Hiba: ${res.error}`;
      return `A(z) „${job.title}” háttérfeladat folytatódik onnan, ahol abbahagyta${args.answer ? ` – a válaszoddal: „${String(args.answer).slice(0, 200)}”` : ''}. Az eredményt ide is elküldöm, amikor kész.`;
    },

    async macro_list() {
      const list = macros.list();
      if (!list.length) return 'Még nincs felvett makró. A macro_record_start eszközzel kezdhetsz felvételt: amit utána csinálunk, elmentem receptként.';
      return `Makrók (${list.length}):\n` + list.map((m) => `- „${m.name}” (${m.id}) – ${m.steps.length} lépés${m.description ? ` – ${m.description}` : ''}${m.runCount ? ` – futtatva ${m.runCount}×` : ''}`).join('\n');
    },

    async macro_run(args) {
      const macro = macros.find(args.name || args.id);
      if (!macro) return `Hiba: nincs ilyen makró: ${args.name || args.id}. Elérhető: ${macros.list().map((m) => m.name).join(', ') || 'nincs'}.`;
      let params = args.args || args.params || {};
      if (typeof params === 'string') { try { params = JSON.parse(params); } catch (_) { params = { input: params }; } }
      const steps = macros.resolveSteps(macro, params && typeof params === 'object' ? params : {});
      const lines = [`A(z) „${macro.name}” makró lejátszása (${steps.length} lépés):`];
      let okCount = 0;
      let failCount = 0;
      let lastUndo = null;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        let out = '';
        try { out = String(await execute(s.tool, s.args, currentToolCallId)); } catch (err) { out = `Hiba: ${err.message || err}`; }
        out = out.split(CARD_MARK)[0];
        const um = out.match(/\n@@TREEAI_UNDO@@([A-Za-z0-9_]+)/);
        if (um) { lastUndo = um[1]; out = out.replace(/\n@@TREEAI_UNDO@@[A-Za-z0-9_]+/g, ''); }
        const failed = /^Hiba:/i.test(out);
        if (failed) failCount += 1; else okCount += 1;
        const brief = out.replace(/\s+/g, ' ').slice(0, 220);
        lines.push(`${i + 1}. ${s.tool} – ${failed ? '✗' : '✓'} ${brief}`);
        if (failed) { lines.push(`A makró a(z) ${i + 1}. lépésnél megállt.`); break; }
      }
      macros.markRun(macro.id, conversation?.id || null);
      const head = `${lines[0]}\n${lines.slice(1).join('\n')}\n\nÖsszegzés: ${okCount} lépés sikeres${failCount ? `, ${failCount} hibás` : ''}.`;
      return withUndo(head, lastUndo);
    },

    async macro_record_start(args) {
      const name = String(args.name || '').trim();
      if (!name) return 'Hiba: add meg a makró nevét.';
      if (!conversation) return 'Hiba: a makró felvételéhez beszélgetés kell.';
      const res = macros.startRecording(conversation.id, { name, description: args.description || '', agentId: agent.id });
      if (!res.ok) return `Hiba: ${res.error}`;
      return `Elkezdtem a(z) „${res.recording.name}” makró felvételét. Mostantól minden sikeres műveletet feljegyzek (a titokkezelést és az üzenetküldést nem). Csináld végig a folyamatot, és amikor kész, szólj: „állítsd le a felvételt”.`;
    },

    async macro_record_stop() {
      if (!conversation) return 'Hiba: nincs folyamatban makró felvétel.';
      const res = macros.stopRecording(conversation.id);
      if (!res.ok) return `Hiba: ${res.error}`;
      return `A(z) „${res.macro.name}” makró elmentve (${res.steps} lépés${res.updated ? ', a korábbi verzió frissítve' : ''}).\n${macros.describe(res.macro)}\n\nLegközelebb így hívhatod: „Futtasd a(z) ${res.macro.name} makrót” – vagy a macro_run eszközzel.`;
    },

    async macro_delete(args) {
      const res = macros.remove(args.name || args.id);
      if (!res.ok) return `Hiba: ${res.error}`;
      return `Töröltem a(z) „${res.name}” makrót.`;
    },

    async undo_last(args) {
      const n = Math.min(10, Math.max(1, Math.round(Number(args.n) || 1)));
      const res = undo.revertLast({ conversationId: conversation?.id || null, n });
      if (!res.ok) return `Hiba: ${res.error}`;
      return `Visszavontam (${res.reverted.length} művelet):\n${res.reverted.map((r) => `- ${r.label}`).join('\n')}\n\nA fájlok, a Fájltudás, a szerkesztő dokumentuma és a jegyzet visszakapta a művelet előtti állapotát.`;
    },

    async undo_list(args) {
      const list = undo.list({ conversationId: args.all ? null : (conversation?.id || null), limit: args.limit || 10 });
      if (!list.length) return 'Ebben a beszélgetésben nincs visszavonható művelet.';
      return `Visszavonható műveletek (legutóbb elöl):\n` + list.map((e) => `- ${e.id} · ${e.label} · ${String(e.at).slice(0, 16).replace('T', ' ')}${e.reverted ? ' · MÁR VISSZAVONVA' : ''}`).join('\n');
    },

    async watch_add(args) {
      const raw = String(args.folder || '').trim();
      if (!raw) return 'Hiba: add meg a figyelni kívánt mappa útvonalát.';
      const folder = resolveUserPath(raw, workspace);
      let target = null;
      if (args.agent) {
        target = resolveAgentRef(args.agent);
        if (!target) return `Hiba: nem találom az ügynököt: ${args.agent}.`;
        if (target.kind !== 'byte') return `Hiba: ${target.name} egy TreeBit, ő nem tud háttérfeladatot futtatni. Válassz TreeByte ügynököt.`;
      } else {
        target = defaultByteAgent();
      }
      if (!target) return 'Hiba: nincs TreeByte ügynök a feldolgozáshoz.';
      const res = watchers.add({ folder, instruction: args.instruction || '', patterns: args.patterns || [], agentId: target.id, recursive: !!args.recursive });
      if (!res.ok) return `Hiba: ${res.error}`;
      return `Figyelni kezdem a(z) ${res.watcher.folder} mappát (${res.watcher.id}) – az új fájlokat a(z) ${target.name} dolgozza fel magától, háttérfeladatként.${res.watcher.patterns.length ? ` Minták: ${res.watcher.patterns.join(', ')}.` : ''} A most meglévő fájlokra nem indul feladat.`;
    },

    async watch_list() {
      const list = watchers.list();
      if (!list.length) return 'Most nincs mappa-figyelő. A watch_add eszközzel vehetsz fel egyet.';
      return `Mappa-figyelők (${list.length}):\n` + list.map((w) => {
        const a = store.getAgent(w.agentId);
        return `- ${w.id} · ${w.folder} · ${a ? a.name : w.agentId} · ${w.enabled ? 'aktív' : 'kikapcsolva'}${w.patterns.length ? ` · minták: ${w.patterns.join(', ')}` : ''}${w.recursive ? ' · almappákkal' : ''}${w.lastTriggerAt ? ` · utolsó fájl: ${String(w.lastTriggerAt).slice(0, 16).replace('T', ' ')}` : ''}${w.lastError ? ` · hiba: ${w.lastError}` : ''}\n  Utasítás: ${String(w.instruction || '(alapértelmezett feldolgozás)').slice(0, 160)}`;
      }).join('\n');
    },

    async watch_remove(args) {
      const w = findWatcher(args.id);
      if (!w) return `Hiba: nem találom a mappa-figyelőt: ${args.id}.`;
      const res = watchers.remove(w.id);
      if (!res.ok) return `Hiba: ${res.error}`;
      return `Töröltem a(z) ${res.folder} mappa figyelését.`;
    },

    async watch_toggle(args) {
      const w = findWatcher(args.id);
      if (!w) return `Hiba: nem találom a mappa-figyelőt: ${args.id}.`;
      const res = watchers.toggle(w.id, args.enabled);
      if (!res.ok) return `Hiba: ${res.error}`;
      return `A(z) ${res.watcher.folder} mappa figyelése most: ${res.watcher.enabled ? 'bekapcsolva' : 'kikapcsolva'}.`;
    },

    /* ---- 0.3.5: kétirányú távoli vezérlés – a párosított telefon vezérlése a laptopról ---- */
    async remote_screen(args) {
      const { dev, pc, sess } = await remotePhoneSession(args);
      await pc.sendCmd(dev.id, sess.sid, { t: 'frame' }).catch((err) => { throw new Error((err && err.message) || String(err)); });
      let fr = pc.frame(dev.id);
      for (let i = 0; i < 12 && !(fr && fr.ok && fr.jpeg); i++) { await remoteSleep(250); fr = pc.frame(dev.id); }
      if (!fr || !fr.ok || !fr.jpeg) return `A(z) ${dev.name} telefon vezérlése aktív, de még nincs képernyőkép. A telefon előbb felébreszti a képernyőt és elindítja a képernyőmegosztást – próbáld újra néhány másodperc múlva.`;
      try { fs.mkdirSync(workspace, { recursive: true }); } catch (_) { /* ignore */ }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = path.join(workspace, `telefon-kepernyo-${stamp}.jpg`);
      fs.writeFileSync(file, Buffer.from(fr.jpeg, 'base64'));
      const sw = fr.sw || fr.w, sh = fr.sh || fr.h;
      return `A(z) ${dev.name} telefon képernyője elmentve: ${file}\nA telefon képernyőmérete: ${sw} × ${sh} pixel (a kép ${fr.w} × ${fr.h} pixel). A remote_click és a remote_swipe koordinátái a telefon képernyőjének pixeljei (x: 0–${sw}, y: 0–${sh}). A képet a felhasználó a Távoli elérés panelen élőben is látja.`;
    },

    async remote_click(args) {
      const x = Math.round(Number(args.x)), y = Math.round(Number(args.y));
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return 'Hiba: add meg a koppintás x és y koordinátáját (a telefon képernyőjének pixeljei, nem negatív).';
      const cmd = args.long ? { t: 'long', x, y, ms: 800 } : { t: 'tap', x, y };
      const { dev, res } = await remoteCmd(args, cmd);
      if (!res || res.ok === false) return `Hiba: a(z) ${dev.name} telefon nem hajtotta végre a koppintást: ${(res && res.error) || 'ismeretlen hiba'}. Ellenőrizd, hogy a TreeAI kisegítő szolgáltatás be van kapcsolva a telefonon.`;
      return args.long ? `Hosszú nyomás elküldve a(z) ${dev.name} telefonra (${x}, ${y}).` : `Koppintás elküldve a(z) ${dev.name} telefonra (${x}, ${y}).`;
    },

    async remote_swipe(args) {
      const x1 = Math.round(Number(args.x1)), y1 = Math.round(Number(args.y1)), x2 = Math.round(Number(args.x2)), y2 = Math.round(Number(args.y2));
      if (![x1, y1, x2, y2].every((v) => Number.isFinite(v) && v >= 0)) return 'Hiba: add meg a húzás kezdő (x1, y1) és vég (x2, y2) koordinátáját pixelben.';
      const dur = Math.min(5000, Math.max(80, Math.round(Number(args.dur) || 400)));
      const { dev, res } = await remoteCmd(args, { t: 'swipe', x1, y1, x2, y2, dur });
      if (!res || res.ok === false) return `Hiba: a(z) ${dev.name} telefon nem hajtotta végre a húzást: ${(res && res.error) || 'ismeretlen hiba'}.`;
      return `Húzás elküldve a(z) ${dev.name} telefonra (${x1}, ${y1}) → (${x2}, ${y2}), ${dur} ms.`;
    },

    async remote_key(args) {
      const key = String(args.key || '').trim().toLowerCase();
      const map = { back: 'back', vissza: 'back', home: 'home', fo: 'home', főképernyő: 'home', recents: 'recents', appok: 'recents', enter: 'enter', del: 'del', delete: 'del', backspace: 'del', törlés: 'del' };
      const k = map[key];
      if (!k) return 'Hiba: a key csak back, home, recents, enter vagy del lehet.';
      const { dev, res } = await remoteCmd(args, { t: 'key', key: k });
      if (!res || res.ok === false) return `Hiba: a(z) ${dev.name} telefon nem hajtotta végre a gombot (${k}): ${(res && res.error) || 'ismeretlen hiba'}.`;
      return `A(z) ${dev.name} telefonon elküldve a(z) ${k} gomb.`;
    },

    async remote_type(args) {
      const text = String(args.text == null ? '' : args.text).slice(0, 4000);
      if (!text) return 'Hiba: add meg a beírandó szöveget.';
      const { dev, res } = await remoteCmd(args, { t: 'text', text });
      if (!res || res.ok === false) return `Hiba: a(z) ${dev.name} telefon nem írta be a szöveget: ${(res && res.error) || 'valószínűleg nincs fókuszált beviteli mező'}. Koppints előbb a mezőre.`;
      return `Szöveg beírva a(z) ${dev.name} telefonon (${text.length} karakter).`;
    },

    async remote_app(args) {
      const raw = String(args.name || '').trim();
      if (!raw) return 'Hiba: add meg az app nevét vagy csomagnévét.';
      // Csomagnév (pontot tartalmaz, nincs benne szóköz) esetén egyenesen azt indítjuk.
      if (/^[A-Za-z][\w]*(\.[\w]+)+$/.test(raw)) {
        const { dev, res } = await remoteCmd(args, { t: 'app', pkg: raw });
        if (!res || res.ok === false) return `Hiba: a(z) ${dev.name} telefon nem indította a(z) ${raw} csomagot: ${(res && res.error) || 'ismeretlen hiba'}.`;
        return String((res && res.result) || `A(z) ${raw} elindult a telefonon.`);
      }
      const list = await remoteCmd(args, { t: 'apps' });
      const apps = Array.isArray(list.res && list.res.result) ? list.res.result : [];
      const q = raw.toLowerCase();
      const hit = apps.find((a) => String(a.name || '').toLowerCase() === q) || apps.find((a) => String(a.pkg || '').toLowerCase() === q) || apps.find((a) => String(a.name || '').toLowerCase().includes(q));
      if (!hit) return `Nem találtam „${raw}” nevű appot a(z) ${list.dev.name} telefonon. Elérhető appok (első 40): ${apps.slice(0, 40).map((a) => a.name).join(', ')}.`;
      const { dev, res } = await remoteCmd(args, { t: 'app', pkg: hit.pkg });
      if (!res || res.ok === false) return `Hiba: a(z) ${hit.name} (${hit.pkg}) nem indult el: ${(res && res.error) || 'ismeretlen hiba'}.`;
      return String((res && res.result) || `A(z) ${hit.name} elindult a(z) ${dev.name} telefonon.`);
    },

    async remote_push_file(args) {
      const raw = String(args.path || '').trim();
      if (!raw) return 'Hiba: add meg a küldendő fájl útvonalát.';
      const file = resolveUserPath(raw, workspace);
      let st = null;
      try { st = fs.statSync(file); } catch (_) { return `Hiba: a fájl nem található: ${file}`; }
      if (!st.isFile()) return `Hiba: ez nem fájl: ${file}`;
      if (st.size > PHONE_PUSH_MAX) return `Hiba: a fájl túl nagy (${formatBytes(st.size)}); a vezérlésen át legfeljebb kb. 4,5 MB küldhető.`;
      const data = fs.readFileSync(file).toString('base64');
      const name = path.basename(file);
      const { dev, res } = await remoteCmd(args, { t: 'push', name, mime: guessMime(name), data });
      if (!res || res.ok === false) return `Hiba: a fájl nem ment át a(z) ${dev.name} telefonra: ${(res && res.error) || 'ismeretlen hiba'}.`;
      return `A(z) ${name} (${formatBytes(st.size)}) átküldve a(z) ${dev.name} telefonra – a telefon Letöltések/TreeAI mappájában van.`;
    },

    async remote_pull_file(args) {
      const raw = String(args.path || '').trim();
      if (!raw) return 'Hiba: add meg a telefonon lévő fájl útvonalát vagy nevét.';
      const { dev, res } = await remoteCmd(args, { t: 'pull', path: raw });
      if (!res || res.ok === false) return `Hiba: a fájl nem húzható le a(z) ${dev.name} telefonról: ${(res && res.error) || 'ismeretlen hiba'}. Csak a telefon Letöltések/TreeAI mappájából olvasható fájl.`;
      const out = res.result || {};
      const b64 = typeof out === 'string' ? out : String(out.data || '');
      if (!b64) return `Hiba: a(z) ${dev.name} telefon üres választ adott a fájlra.`;
      const buf = Buffer.from(b64, 'base64');
      try { fs.mkdirSync(workspace, { recursive: true }); } catch (_) { /* ignore */ }
      let target = path.join(workspace, safeName(out.name || path.basename(raw)));
      if (fs.existsSync(target)) { const ext = path.extname(target); const base = target.slice(0, target.length - ext.length); let n = 2; while (fs.existsSync(`${base} (${n})${ext}`)) n++; target = `${base} (${n})${ext}`; }
      fs.writeFileSync(target, buf);
      return `A(z) ${out.name || path.basename(raw)} (${formatBytes(buf.length)}) lehúzva a(z) ${dev.name} telefonról: ${target}`;
    },

    async remote_ctl_start(args) {
      const r = context.remote;
      if (!r || !r.phoneCtl) return 'Hiba: a távoli vezérlés most nem érhető el.';
      const dev = resolveRemoteDevice(r, args.device);
      const pc = r.phoneCtl;
      const cur = pc.active(dev.id);
      if (cur) return `A(z) ${dev.name} telefon vezérlése már aktív (${cur.sid}). Használhatod a remote_screen, remote_click, remote_key eszközöket.`;
      const req = await pc.request(dev.id, { want: 'screen' });
      const sess = await waitPhoneActive(pc, dev.id, PHONE_APPROVAL_MS);
      if (!sess) {
        const st = pc.status(dev.id).find((x) => x.deviceId === dev.id);
        return `A(z) ${dev.name} telefon nem engedélyezte a vezérlést 60 mp-en belül${st && st.state === 'denied' ? ' (elutasította vagy nem válaszolt)' : ''}. A felhasználónak a telefonon a TreeAI jóváhagyó ablakában (zárt képernyőnél értesítésben) az „Engedélyezem” gombot kell nyomnia. A telefon legyen bekapcsolva – alvó állapotban is működik, a kérés felébreszti.`;
      }
      return `A(z) ${dev.name} telefon vezérlése engedélyezve (${sess.sid}). Most kérhetsz képernyőképet (remote_screen), koppinthatsz (remote_click), húzhatsz (remote_swipe), nyomhatsz gombot (remote_key), írhatsz szöveget (remote_type), nyithatsz appot (remote_app), küldhetsz és lehúzhatsz fájlt (remote_push_file, remote_pull_file).`;
    },

    async remote_ctl_stop(args) {
      const r = context.remote;
      if (!r || !r.phoneCtl) return 'Hiba: a távoli vezérlés most nem érhető el.';
      const dev = resolveRemoteDevice(r, args.device);
      const n = await r.phoneCtl.stop(dev.id);
      return n ? `A(z) ${dev.name} telefon vezérlése leállítva (${n} munkamenet).` : `A(z) ${dev.name} telefonnál nem volt aktív vezérlés.`;
    },
    /* ------------------------- 0.4.6 TreeApps (app-stúdió) ------------------------- */
    async create_app(args) {
      const prompt = String(args.prompt || '').trim();
      const title = String(args.title || '').trim();
      const template = String(args.template || '').trim();
      if (!prompt && !title && !template) return 'Hiba: add meg a prompt-ot (mit tudjon az app), vagy egy kész sablont (template).';
      if (template) {
        const tpls = (apps.getState().templates || []);
        if (!tpls.some((t) => t.id === template)) return `Hiba: nincs „${template}” nevű sablon. Elérhető sablonok: ${tpls.map((t) => t.id).join(', ')}.`;
      }
      try {
        const res = await apps.createAppAI({ prompt, title, template, emoji: args.emoji || undefined, useAI: true });
        const rec = apps.getApp(res.app.id);
        emit('apps:changed');
        const scr = (rec.spec.screens || []).map((sc) => `${sc.icon || '•'} ${sc.title} (${sc.kind})`).join(', ');
        const lines = [`Elkészült a(z) „${rec.name}” app (${rec.id}) – ${(rec.spec.screens || []).length} képernyő: ${scr}.`];
        lines.push(`Források külön munkamappákban: ${rec.dir}/android (Kotlin + Jetpack Compose + Gradle), ${rec.dir}/windows (Electron + electron-builder), ${rec.dir}/ios (Expo React Native + EAS + SwiftUI); előnézet: ${rec.dir}/preview.html.`);
        if (res.notice) lines.push(res.notice);
        lines.push('Következő lépés: build_app (platform: android → kész APK, windows → .exe, ios → Expo felhő), majd install_app (telefonra a Távoli elérésen át), és ha kell, publish_app (közzététel a WebPages alá).');
        return withCard(lines.join('\n'), appsCardOf(rec));
      } catch (err) { return `Hiba: az app készítése nem sikerült: ${err.message || err}`; }
    },
    async update_app(args) {
      const rec0 = apps.findApp(args.app || args.id || args.appId);
      if (!rec0) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}. A list_apps eszközzel megnézheted az appokat.`;
      try {
        const instruction = String(args.instruction || '').trim();
        let rec; let notice = '';
        if (instruction) {
          const r = await apps.aiEditApp(rec0.id, instruction);
          rec = r.app; notice = r.notice || '';
        } else {
          const patch = {};
          if (args.name != null) patch.name = String(args.name);
          if (args.tagline != null) patch.tagline = String(args.tagline);
          if (args.emoji != null) patch.emoji = String(args.emoji);
          if (args.accent != null) patch.accent = String(args.accent);
          if (args.spec && typeof args.spec === 'object') patch.spec = args.spec;
          if (!Object.keys(patch).length) return 'Hiba: add meg az instruction-t (mit módosítson az AI), vagy a módosítandó mezőket (name, tagline, emoji, accent, spec).';
          patch.note = 'Kézi módosítás';
          rec = apps.updateApp(rec0.id, patch);
        }
        emit('apps:changed');
        const after = apps.getApp(rec.id);
        const lines = [`Módosítva: „${after.name}” (${after.id}) – ${(after.spec.screens || []).length} képernyő: ${(after.spec.screens || []).map((sc) => `${sc.icon || '•'} ${sc.title} (${sc.kind})`).join(', ')}.`];
        lines.push('A források (Android, Windows, iOS) és az előnézet újraíródtak.' + (after.published ? ' A közzétett változat még a régi – a publish_app eszközzel újraközölhető.' : ''));
        if (notice) lines.push(notice);
        return withCard(lines.join('\n'), appsCardOf(after));
      } catch (err) { return `Hiba: a módosítás nem sikerült: ${err.message || err}`; }
    },
    async build_app(args) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}. A list_apps eszközzel megnézheted az appokat.`;
      const raw = String(args.platform || args.plat || 'android').toLowerCase().trim();
      const plat = ['android', 'windows', 'ios'].includes(raw) ? raw : 'android';
      const label = apps.PLATFORM_LABELS[plat] || plat;
      try {
        const profile = String(args.profile || '').toLowerCase() === 'simulator' ? 'simulator' : 'preview';
        const r = await apps.buildApp(rec.id, plat, { autoFix: args.autoFix !== false, profile });
        emit('apps:changed');
        const after = apps.getApp(rec.id);
        if (r.ok) {
          const size = r.size ? ` (${(r.size / 1048576).toFixed(1)} MB)` : '';
          const lines = [];
          if (plat === 'ios') {
            lines.push(`Az iOS felhőbeli build elindult${r.profile === 'simulator' ? ' (szimulátor – ingyenes, Apple fiók nélkül)' : ' (eszközre szóló .ipa)'} – állapot: ${r.status || 'várakozik'}${r.buildId ? `, azonosító: ${r.buildId}` : ''}.`);
            if (r.pageUrl) lines.push(`Build oldal: ${r.pageUrl}`);
            lines.push('Az iOS build állapotát az ios_status eszközzel lehet frissíteni, a kész fájlt az ios_download eszközzel letölteni a projekt ios/build mappájába. Az ingyenes út: szimulátor build, vagy a SwiftUI forrás telepítése xtool-lal ingyenes Apple ID-val (7 naponta újraírva). Végleges iPhone-telepítéshez / App Store-hoz Apple Developer Program kell (99 USD/év, kártya) – ezt a TreeAI nem tudja kiváltani.');
            return withCard(lines.join('\n'), appsCardOf(after));
          }
          lines.push(`Elkészült a(z) ${label}${r.autoFixed ? ' – automatikus hibajavítás után' : ''}: ${r.artifact || 'kész'}${size}${r.seconds ? `, ${Math.round(r.seconds)} mp` : ''}.`);
          if (r.artifactPath) lines.push(`Fájl: ${r.artifactPath}`);
          if (r.message && r.message !== r.artifact) lines.push(r.message);
          lines.push('Az install_app eszközzel a párosított telefonra küldhető (a Távoli elérés outboxába kerül, a telefon letölti és telepíti).');
          return withCard(lines.join('\n'), appsCardOf(after));
        }
        const lines = [`A(z) ${label} fordítás nem sikerült: ${r.message || 'ismeretlen hiba'}`];
        if (r.needs) lines.push('Ez a fordítás egy hiányzó ingyenes eszköz miatt állt meg – a fenti üzenet megmondja, mit kell telepíteni. A projekt forrása kész és megnyitható a munkamappában.');
        else if (r.log) lines.push(`A fordítási napló utolsó sorai:\n${String(r.log).slice(-900)}`);
        return withCard(lines.join('\n'), appsCardOf(after));
      } catch (err) { return `Hiba: a fordítás nem sikerült: ${err.message || err}`; }
    },
    async install_app(args) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      const raw = String(args.platform || args.plat || 'android').toLowerCase().trim();
      const plat = ['android', 'windows'].includes(raw) ? raw : 'android';
      try {
        const r = apps.installApp(rec.id, plat);
        emit('apps:changed');
        if (!r.ok) return `Hiba: ${r.error || 'a telepítés nem sikerült.'}`;
        const after = apps.getApp(rec.id);
        const size = r.size ? ` (${(r.size / 1048576).toFixed(1)} MB)` : '';
        const text = r.method === 'remote'
          ? `${r.artifact}${size} elküldve a párosított telefonra a Távoli elérés outboxán át – a telefonon letölthető és telepíthető (Android: engedélyezd az ismeretlen forrásból telepítést, ha kéri).`
          : `${r.artifact}${size} kész – nincs párosított telefon, ezért a fájl mappája nyílt meg: ${r.path}`;
        return withCard(text, appsCardOf(after));
      } catch (err) { return `Hiba: a telepítés nem sikerült: ${err.message || err}`; }
    },
    async ios_status(args = {}) {
      try {
        const st = ios.status();
        if (st.codemagic && st.codemagic.hasToken) { try { st.codemagic = await ios.codemagicStatus(); } catch (_) { /* ignore */ } }
        const lines = [];
        lines.push(st.expo.loggedIn
          ? `Expo/EAS: bejelentkezve${st.expo.username ? ` (${st.expo.username})` : ''}${st.expo.source === 'token' ? ' – megadott tokennel' : ''}.`
          : 'Expo/EAS: nincs bejelentkezve – a TreeApps panelen az „Expo bejelentkezés” gombbal (böngészős, ingyenes fiók e-maillel vagy GitHubbal) vagy tokennel lehet. Havi 15 iOS build ingyenes, kártya és telefonszám nélkül.');
        lines.push(st.xtool.installed ? `xtool: telepítve (${st.xtool.path})${st.xtool.ok ? '' : ' – a futtatás nem sikerült, ellenőrizd a telepítést'}.` : 'xtool: nincs a gépen (ingyenes Apple ID-s telepítés: github.com/xtool-org/xtool/releases, Linux/WSL).');
        lines.push(st.codemagic.connected ? `Codemagic: csatlakozva (${st.codemagic.count} app, havi 250 ingyenes macOS perc).` : (st.codemagic.hasToken ? `Codemagic: a token mentve${st.codemagic.error ? `, de: ${st.codemagic.error}` : ''}.` : 'Codemagic: nincs csatlakozva (GitHub fiókkal, kártya nélkül, havi 250 ingyenes macOS perc).'));
        const ref = String(args.app || args.id || args.appId || '').trim();
        if (ref) {
          const rec = apps.findApp(ref);
          if (!rec) lines.push(`A(z) ${ref} nevű TreeApp nincs meg.`);
          else {
            const b = rec.builds && rec.builds.ios;
            if (!b || !b.buildId) lines.push(`${rec.name}: még nem indult felhőbeli iOS build (build_app, platform: ios).`);
            else {
              const r = await apps.iosRefresh(rec.id);
              emit('apps:changed');
              const nb = (apps.getApp(rec.id).builds || {}).ios || {};
              lines.push(`${rec.name} iOS build: ${ios.statusLabel(nb.status)}${nb.buildId ? ` (azonosító: ${nb.buildId})` : ''}${nb.pageUrl ? ` – build oldal: ${nb.pageUrl}` : ''}.`);
              if (r.message) lines.push(r.message);
            }
          }
        }
        lines.push('Ingyenes utak: (1) Expo/EAS felhőbeli build – szimulátor profil Apple fiók nélkül, eszközre szóló .ipa csak Apple Developer fiókkal; (2) xtool ingyenes Apple ID-val a saját iPhone-ra, 7 naponta újraírva; (3) Codemagic; (4) GitHub Actions macOS runner. Fizetős (csak jelzés): Apple Developer Program 99 USD/év, TestFlight, App Store.');
        return lines.join('\n');
      } catch (err) { return `Hiba: az iOS állapot lekérdezése nem sikerült: ${err.message || err}`; }
    },
    async ios_download(args = {}) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const r = await apps.iosDownload(rec.id);
        emit('apps:changed');
        if (!r.ok) return `Az iOS fájl még nem tölthető le: ${r.message || 'ismeretlen ok.'}`;
        return withCard(`${r.message || 'Letöltve.'}\nFájl: ${r.path}`, appsCardOf(apps.getApp(rec.id)));
      } catch (err) { return `Hiba: az iOS letöltés nem sikerült: ${err.message || err}`; }
    },
    async ios_xtool(args = {}) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const r = await apps.iosXtool(rec.id);
        emit('apps:changed');
        return `${r.message || (r.ok ? 'Telepítve.' : 'Nem sikerült.')}`;
      } catch (err) { return `Hiba: az xtool telepítés nem sikerült: ${err.message || err}`; }
    },
    async ios_github(args = {}) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const r = apps.iosGithub(rec.id);
        emit('apps:changed');
        return `${r.message}\nWorkflow: ${r.path}\nÚtmutató: ${r.readme}`;
      } catch (err) { return `Hiba: a GitHub workflow nem készült el: ${err.message || err}`; }
    },
    async list_apps() {
      const list = apps.listApps();
      if (!list.length) return 'Még nincs TreeApp a stúdióban. A create_app eszközzel készíthetsz egyet (prompt vagy sablon: szokas, bevasarlolista, jegyzet, edzes, tanulokartya, pomodoro).';
      return list.map((g) => {
        const b = g.builds || {};
        const built = ['android', 'windows', 'ios'].filter((p) => b[p] && b[p].ok).map((p) => p === 'android' ? 'APK' : p === 'windows' ? 'EXE' : 'iOS');
        const scr = (g.spec.screens || []).map((sc) => `${sc.icon || '•'} ${sc.title}`).join(', ');
        return `• ${g.id} – „${g.name}” (${g.published ? `közzétéve: ${g.url || 'igen'}` : 'piszkozat'}) · ${(g.spec.screens || []).length} képernyő: ${scr}${built.length ? ` · kész fordítás: ${built.join(', ')}` : ' · még nincs kész fordítás'} · mappa: ${g.dir}`;
      }).join('\n');
    },
    async publish_app(args) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const out = await apps.publishApp(rec.id);
        emit('apps:changed');
        return withCard(`Közzétéve: ${out.url} (v${out.version || 1}). Az app böngészőből elérhető telefonon és laptopon is; a nyilvános cím a WebPages oldalak között is megjelenik.`, appsCardOf(out, { justPublished: true }));
      } catch (err) { return `Hiba: a közzététel nem sikerült: ${err.message || err}`; }
    },
    async unpublish_app(args) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const out = await apps.unpublishApp(rec.id);
        emit('apps:changed');
        return withCard(`A(z) „${rec.name}” app közzététele visszavonva – a munkamappa megmaradt, később újra közzétehető.`, appsCardOf(out));
      } catch (err) { return `Hiba: a visszavonás nem sikerült: ${err.message || err}`; }
    },
    async delete_app(args) {
      const rec = apps.findApp(args.app || args.id || args.appId);
      if (!rec) return `Hiba: nincs ilyen TreeApp: ${args.app || args.id || ''}.`;
      try {
        const r = await apps.deleteApp(rec.id, { remote: true });
        emit('apps:changed');
        let text = `Töröltem a(z) „${rec.name}” appot (${rec.id}): a munkamappa (Android/Windows/iOS források, kész APK/EXE) és a közzétett változat is eltűnt.`;
        if (rec.published && !r.remoteOk && r.remoteError) text = `A helyi appmappát töröltem, de a közzétett változat törlése nem sikerült: ${r.remoteError}`;
        return text;
      } catch (err) { return `Hiba: a törlés nem sikerült: ${err.message || err}`; }
    },
  });

  async function execute(name, rawArgs, toolCallId = null) {
    if (!TOOL_NAMES.has(name)) return `Hiba: ismeretlen eszköz: ${name}`;
    if (!handlers[name]) return `Hiba: ez az eszköz (${name}) most nem használható.`;
    currentToolCallId = toolCallId;
    let args = rawArgs;
    if (typeof args === 'string') {
      try { args = JSON.parse(args || '{}'); } catch (_) { return 'Hiba: érvénytelen eszközargumentumok (nem JSON).'; }
    }
    if (!args || typeof args !== 'object') args = {};
    try {
      return await handlers[name](args);
    } catch (err) {
      return `Hiba: ${err.message || err}`;
    }
  }

  return { execute, agentLabel };
}

module.exports = { ALL_TOOLS, TOOL_NAMES, getToolsForAgent, createExecutor, isInside, CARD_MARK, withCard, UNDO_MARK, withUndo };
