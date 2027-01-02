'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const ed = require('./editor');
const fo = require('./fileopen');
const { getToolsForAgent, createExecutor } = require('./tools');
const { streamChat } = require('./llm');
const pricing = require('./pricing');
const mcp = require('./mcp');
const vault = require('./vault');
const providers = require('./providers');
const { isInside, CARD_MARK, UNDO_MARK } = require('./tools');
const kb = require('./kb');
const fk = require('./fileknowledge');
const jobs = require('./jobs');
const verify = require('./verify');
const undo = require('./undo');
const macros = require('./macros');
const planner = require('./planner');
const remote = require('./remote');
const memory = require('./memory');
const team = require('./team');

const MAX_ROUNDS = 12;
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.py', '.csv', '.log', '.xml', '.yml', '.yaml', '.ini', '.cfg', '.toml', '.sh', '.bat', '.cmd', '.ps1', '.sql']);

// Minden eszközhöz, amelyhez van megfelelő nézet a felületen, megadjuk, melyik panelt nyissa meg a kártyára kattintva.
const TOOL_VIEWS = {
  browser: 'browser',
  editor_list: 'editor', editor_read: 'editor', editor_edit: 'editor', editor_write: 'editor', editor_save: 'editor',
  fk_list: 'fk', fk_read: 'fk', fk_write: 'fk',
  list_files: 'files', read_file: 'files', write_file: 'files', delete_file: 'files', search_files: 'files', import_file: 'files', ocr_file: 'files', media_transcribe: 'files', screen_screenshot: 'files',
  note_create: 'notes', note_search: 'notes', note_read: 'notes', note_update: 'notes',
  kb_search: 'knowledge',
  memory_add: 'memory', memory_update: 'memory', memory_remove: 'memory', memory_list: 'memory',
  task_create: 'tasks', task_update: 'tasks', task_list: 'tasks', handoff_task: 'tasks', message_agent: 'tasks', share_page: 'tasks', delegate_task: 'tasks'
};
function toolView(name) { return TOOL_VIEWS[name] || null; }

// Egy eszköz eredményéből leválasztja a válasz-kártyákat (a CARD_MARK jelölő utáni JSON). A modell csak a szöveget kapja.
function splitCards(result) {
  const raw = String(result === null || result === undefined ? '' : result);
  const i = raw.indexOf(CARD_MARK);
  if (i < 0) return { text: raw, cards: [] };
  const text = raw.slice(0, i);
  const cards = [];
  for (const part of raw.slice(i + CARD_MARK.length).split(CARD_MARK)) {
    try { const c = JSON.parse(part); if (c && typeof c === 'object' && c.type) cards.push(c); } catch (_) { /* hibás kártya kihagyva */ }
  }
  return { text, cards };
}

// 0.3.0: a visszavonási pillanatkép azonosítója a válasz végén @@TREEAI_UNDO@@<id> jelölőként utazik.
// A futtató leszedi, és felteszi a műveletkártyára és a fájlkártyákra („Visszavonás” gomb).
function splitUndo(result) {
  const raw = String(result === null || result === undefined ? '' : result);
  const i = raw.indexOf(UNDO_MARK);
  if (i < 0) return { text: raw, undoId: null };
  const undoId = raw.slice(i + UNDO_MARK.length).trim().split(/\s+/)[0] || null;
  return { text: raw.slice(0, i), undoId };
}

function fmtBytesShort(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}

function createRunner(deps) {
  const { emit, rpc, requestApproval, requestSecret, getActiveBrowserTarget, fillSecretInPage, runScriptInPage } = deps;
  const active = new Map();

  function accessText(agent) {
    const access = agent.access || { mode: 'workspace', folders: [] };
    if (access.mode === 'computer') return 'Az egész gépet olvashatod (a felhasználó engedélyezte). Minden módosítás, törlés, parancs vagy app megnyitása előtt engedélyt kell kérned.';
    if (access.mode === 'folders') {
      const list = (access.folders || []).length ? access.folders.map((f) => `- ${f}`).join('\n') : '(még nincs megadott mappa)';
      return `A saját munkaterületed és a felhasználó által engedélyezett mappák olvashatók:\n${list}\nMinden más helyhez és minden módosításhoz engedélyt kell kérned.`;
    }
    return 'Csak a saját munkaterületed olvashatod és írhatod szabadon. Ha máshol szeretnél olvasni vagy módosítani, az eszköz a felhasználó engedélyét kéri.';
  }

  function buildSystemPrompt(agent, { group = null, isSubagent = false, parentAgent = null } = {}) {
    const settings = store.getSettings();
    const workspace = store.workspaceDir(agent.id);
    const nowText = new Intl.DateTimeFormat('hu-HU', { dateStyle: 'full', timeStyle: 'short' }).format(new Date());
    const lines = [];
    lines.push(`Te a TreeAI asztali alkalmazásban élsz. A neved: ${agent.name}. Típusod: ${agent.kind === 'byte' ? 'TreeByte – önálló ügynök' : 'TreeBit – mindenes asszisztens'}.`);
    if (agent.tagline) lines.push(`Rövid leírásod: ${agent.tagline}`);
    if (agent.description) lines.push(`Bemutatkozásod: ${agent.description}`);
    if (agent.systemPrompt) lines.push(`A személyiségedre és munkamódodra vonatkozó utasítások:\n${agent.systemPrompt}`);
    lines.push(`Jelenlegi idő: ${nowText}. A felhasználó nyelve magyar; válaszolj azon a nyelven, amelyen ír.`);
    lines.push(`A munkaterületed (itt szabadon írhatsz fájlokat): ${workspace}`);
    lines.push(accessText(agent));
    if (agent.kind === 'byte') {
      lines.push('Fájlok írása után a felhasználó a Fájlok panelen látja azokat. A böngésződ tartós: a bejelentkezéseid megmaradnak, és a felhasználó bármikor átveheti az irányítást.');
    }
    if (agent.capabilities?.shell) lines.push('Parancsot a run_shell eszközzel futtathatsz; a felhasználó minden beavatkozás előtt engedélyt kap. Ha elutasítja, ne próbáld meg kikerülni.');
    if (agent.capabilities?.secrets) lines.push('Bizalmas adatot (jelszó, bankkártya) SOHA ne kérj a beszélgetésben. Használd a request_secret eszközt: az külön, biztonságos ablakban kéri be, és te soha nem látod az értékét.');
    lines.push('Az eszközeidet valóban használd, ha a felhasználó kéréséhez szükségesek. Soha ne állítsd, hogy megtörtént valami, ha nem hívtad meg az eszközt. Légy őszinte, ha valamit nem tudsz.');
    lines.push('Munkamód: úgy dolgozol, mint egy igazi munkatárs. Minden eszközhívás előtt egy rövid, természetes mondatban írd le a chatbe, éppen mit fogsz tenni (pl. „Megnézem a weben…”, „Elkészítem a fájlt…”). Ez a mondat a felhasználónak üzenetként jelenik meg, és a művelet-kártya fölött látszik. A művelet-kártyákat a rendszer automatikusan megjeleníti minden eszközhívásról (böngészésnél élő képpel, parancsnál a paranccsal és a kimenetével), ezekre kattintva a felhasználó a megfelelő nézetet nyitja meg – ne írd le külön a kártyák tartalmát.');
    lines.push('Ha a mondanivalód több rövid üzenetből állna, ahogy egy ember írna a chatben (pl. rövid reagálás, majd részletek, majd a zárás), a send_message eszközzel köztes üzeneteket küldhetsz egymás után; a felhasználó ezeket külön buborékokként látja. A végleges válaszodat sima szövegként írd meg (az nem send_message). Csak indokolt esetben élj vele: 1–3 köztes üzenet elég, és a végén mindig legyen egy összefoglaló válasz.');
    lines.push('Amit fájlként létrehozol vagy szerkesztesz (write_file, fk_write, editor_edit, editor_write, editor_save), az a chatben fájlkártyaként is megjelenik a felhasználónak (Megnyitás, Mentés a gépre, Megjelenítés a mappában) – nem csak az oldalpanelen.');
    lines.push('Helyhez kötött kérdések: ha a felhasználó a saját helyzetére kérdez (időjárás „a pontos helyzetem alapján”, innen induló útvonal), a weather_forecast / route_plan eszközt place (illetve from) nélkül hívd – ilyenkor a rendszer a felhasználó helyzetét használja, és ha a helyadat-hozzáférés még nincs engedélyezve, a felhasználó engedélykérő kártyát kap. Ha várost említ (pl. „Bécsben”), add meg a place mezőben. A get_location a helyzetet magát adja vissza. Mindhárom eszköz válasz-kártyát (időjárás, útvonal, hely) jelenít meg a chatben, ezek tartalmát nem kell szövegesen megismételni.');
    lines.push('Adatok és diagramok: árfolyam-, valuta- és átváltási kérdéseknél az fx_rates eszközt használd (táblázatot és diagram-kártyát is ad a válaszhoz). Ha a felhasználó diagramot, grafikont kér, vagy számadatokat mutatnál be, a make_chart eszközzel készíts diagram-kártyát (line/bar/pie) – a kártya a válaszod alatt jelenik meg. A Markdown táblázatokat a chat szépen kirajzolja.');

    lines.push('Háttérfeladatok és TreeByte: ha a felhasználó háttérben futó feladatot kér, vagy egy munka hosszú és függetleníthető (pl. „dolgozz rajta a háttérben”, „bízd Byte-ra”), a job_start eszközzel indíthatsz háttérfeladatot egy TreeByte ügynöknek (a TreeBit is adhat munkát a TreeByte-nak). A feladat a saját beszélgetésében fut, a felhasználó közben más chatben dolgozhat, és amikor kész vagy elakad, az eredmény ide, ebbe a beszélgetésbe is megérkezik. A futó feladatokat a job_list, egy feladat állapotát a job_status, leállítását a job_cancel, folytatását a job_resume eszközzel kezelheted.');
    lines.push('Önellenőrzés: minden műveleted eredményét a rendszer automatikusan ellenőrzi (létrejött-e a fájl a megfelelő tartalommal, bekerült-e a Fájltudásba, módosult-e a szerkesztő dokumentuma, betöltött-e az oldal, lefutott-e a parancs). Ha az ellenőrzés hibát jelez, az eszköz eredménye végén [Automatikus önellenőrzés: …] áll – ilyenkor javítsd ki a hibát, mielőtt továbblépnél.');
    lines.push('Elakadás: ha egy weboldal CAPTCHA-t vagy bejelentkezést kér, a rendszer megállítja a futást, és megkéri a felhasználót, hogy oldja meg a Böngésző panelen. Ilyenkor ne próbáld kikerülni (pl. másik oldalról letölteni ugyanazt tiltott tartalommal), hanem várd meg a válaszát – a válasza után ugyanonnan folytatod.');
    lines.push('Visszavonás: a fájl-, Fájltudás-, szerkesztő- és jegyzetmódosításaidat a felhasználó egy kattintással visszavonhatja (a műveletkártyán és a fájlkártyán „Visszavonás” gomb van). Ha a felhasználó azt kéri, hogy „vond vissza” vagy „mégis vissza”, az undo_last eszközzel vond vissza a legutóbbi műveletet (az undo_list megmutatja, mi vonható vissza).');
    lines.push('Makrók (felvett műveletsorok): ha a felhasználó azt kéri, hogy vedd fel műveletsorba, amit csinálsz, vagy „makrót” készítesz, a macro_record_start eszközzel kezdd el a felvételt, csináld végig a folyamatot, majd a macro_record_stop eszközzel zárd le. A makrót a felhasználó legközelebb egy szóra újra lejátszhatja (macro_run, vagy a felület Makrók fülén a Futtatás gomb). A makró_list megmutatja a felvett makrókat.');
    lines.push('Mappa-figyelő: ha a felhasználó azt kéri, hogy figyeld egy mappa változásait (pl. „ha új számla jön a Letöltések mappába, dolgozd fel”), a watch_add eszközzel állíts be figyelőt: a megadott mappába érkező új fájlokról a rendszer automatikusan háttérfeladatot indít a megadott ügynökkel, a te utasításoddal. A figyelőket a watch_list, watch_toggle és watch_remove kezeli.');
    if (agent.capabilities?.files) lines.push('WebPages (saját weboldalak): ha a felhasználó weboldalt, landing page-et, portfóliót, névjegykártyát, meghívót, esemény- vagy termékoldalt kér, ami linken elérhető legyen, a create_page eszközzel hozz létre projektet (munkamappa a WebPages stúdióban, az Oldalak panelen), a write_file eszközzel írd meg az index.html-t és a hozzá tartozó fájlokat (style.css, app.js, képek a mappában, relatív hivatkozásokkal), a preview_file eszközzel ellenőrizd, hogy betölt-e, majd a publish_page eszközzel tedd közzé a https://treeai-app.web.app/pages/<id> címen. A módosítás update_page (vagy write_file + publish_page), a visszavonás unpublish_page, a lista list_pages. A közzétett oldal statikus csomag: minden helyi hivatkozás (css, script, kép, favicon, betűtípus) beágyazódik, a külső https hivatkozások érintetlenek maradnak. Ha a felhasználó egy meglévő oldalt módosítana, előbb a list_pages eszközzel keresd meg, melyik az.');
    if (agent.capabilities?.files) lines.push('Játékok (játékstúdió): ha a felhasználó játékot kér (böngészős, 2D vagy 3D játék, ügyességi, lövöldözős, platformer, kígyó, futós, gyűjtögetős, akadálypálya, memória- vagy logikai játék), a create_game eszközzel készítsd el: címmel (title) és vagy kész sablonnal (template: urlovok, platformer, kigyo, futkos, 3d-gyujto, 3d-akadaly), vagy teljes saját HTML-lel (html), vagy rövid ötlettel (prompt). Teljes saját játék HTML-jét te írd meg, hogy szép legyen: egyetlen önálló index.html (CSS és JS beágyazva), 60 fps-es requestAnimationFrame hurok, canvas 2D vagy Three.js r128 (3D-nél a három betűkészlet a játék mappájába kerül, a HTML-ben <script src="three.min.js"></script>), részecske-effektek, fény és árnyék, animációk, WebAudio hangok (felhasználói művelet után indulhatnak), pontszám és rekord (localStorage „ta-<jatek>-rekord” kulccsal), szintek vagy növekvő nehézség, szünet (P) és újraindítás (R), érintéses vezérlés (pointer események, nagy kattintható gombok) és billentyűzet is, reszponzív vászon. A játék állapotát tedd fel a window.__game objektumra (state: „menu”/„playing”/„paused”/„over”, score, level, health, best, restart()) – ezt a felület és az önellenőrzés használja. Ha a felhasználó egy meglévő játékot módosítana, előbb a list_games eszközzel keresd meg; a módosítás update_game (teljes html vagy rövid instruction, amiből az AI átírja), az újraépítés rebuild_game, az élő kipróbálás preview_game, a közzététel publish_game (a játék a WebPages alá kerül: https://treeai-app.web.app/pages/<id>, 3D-nél a Three.js is be van építve), a visszavonás unpublish_game, a törlés delete_game. A közzétett játék mobilon (érintéssel) és asztali gépen is játszható.');
    if (agent.capabilities?.files) lines.push('TreeD (3D stúdió): ha a felhasználó 3D-t kér – 3D modell, 3D nyomtatásra szánt tárgy (STL/3MF), vagy interaktív 3D weboldal (Three.js jelenet), akkor a create_3d eszközzel készítsd el (title, prompt, type: web | model | print, opcionálisan template: vaza, szobor, auto, bogre, lampa, kulcstarto, haz, hid, torony, atom, dns, naprendszer, fogaskerek, kockajatek, csillag, varazsgomb). A jelenet a saját Three.js runtime-unkkal (TD.* primitívek: box, cyl, cone, sphere, torus, plane, extrude, lathe, tube, text, mesh) épül, forgatható nézőben nyílik meg, exportálható GLB/STL/3MF/OBJ/.treed formátumba, és közzétehető a WebPages alá. Módosításra az update_3d (instruction vagy teljes code), megnyitásra a preview_3d, exportra az export_3d, közzétételre a publish_3d / unpublish_3d, listázásra a list_3d, törlésre a delete_3d eszköz való. Ha a felhasználó valódi, szkennelt/szoborrá alakítható emberi vagy állati alakot, fotó alapján készült mesh-t kér, jelezd, hogy ilyenhez külső mesh-generátor kell, és ajánlj helyette primitívekből épített modellt; a nyomtatás előtt a nyomtatási ellenőrzés (export_3d check) eredményét is mondd el.')

    // 0.4.7: hosszú távú memória – a minden TreeBit/TreeByte számára közös (globális) és az ügynök saját
    // memóriája, az automatikusan kinyert és a kézzel felvett tényekkel együtt (memory.js).
    try { lines.push(memory.promptText(agent)); } catch (_) { /* ignore */ }

    if (agent.capabilities?.knowledge) {
      try {
        const bases = kb.listBases();
        if (bases.length) {
          lines.push(`Elérhető tudásbázisok (a kb_search eszközzel kereshetsz bennük, és a válaszban hivatkozz a dokumentum címére):\n${bases.map((b) => `- ${b.name}${b.description ? ': ' + b.description : ''} (${b.docCount} dokumentum)`).join('\n')}`);
        }
      } catch (_) { /* ignore */ }
    }

    // A Fájltudás minden TreeBit és TreeByte számára közös fájltár (nem memória, nem munkaterület).
    try {
      lines.push(`A közös Fájltudás (File Knowledge) minden TreeBit és TreeByte chat számára elérhető fájltár. Az fk_list / fk_read / fk_write eszközökkel olvashatod és szerkesztheted; a felhasználó a jobb oldali Fájltudás panelen látja és szerkesztheti ugyanezeket a fájlokat. Ha a felhasználó fájlt kér a Fájltudásba, vagy egy ottani fájlt kell módosítani, az fk_write eszközt használd (nem a write_file-t).\nJelenlegi fájlok a Fájltudásban:\n${fk.contextSummary()}`);
    } catch (_) { /* ignore */ }

    // A „+ File” szövegszerkesztő: közös dokumentumok, amelyeket a felhasználó is szerkeszt a panelen.
    try {
      const docs = ed.list();
      if (docs.length) {
        lines.push(`A „+ File” szövegszerkesztőben nyitott dokumentumok (a felhasználó ugyanezeket látja a panelen; minden TreeBit és TreeByte chat eléri őket):\n${docs.slice(0, 20).map((d) => `- ${d.id} · „${d.name}” · ${d.lines} sor${d.path ? ' · ' + d.path : ''}${d.dirty ? ' · MENTETLEN' : ''}`).join('\n')}`);
      }
      lines.push('A „+ File” szerkesztő dokumentumait az editor_list / editor_read / editor_edit / editor_write / editor_save eszközökkel érheted el. FONTOS: az AI nem írja újra az egész fájlt – az editor_edit eszközzel csak a szükséges részt cseréld (find+replace, vagy sorok). Az editor_write (teljes újraírás) csak akkor való, ha a felhasználó kifejezetten az egész fájl újraírását kéri. Szerkesztés előtt olvasd el a dokumentumot (editor_read). A változás azonnal látszik a felhasználó panelén, visszavonható, és csak mentéskor (Ctrl+S vagy editor_save) kerül a lemezre.');
    } catch (_) { /* ignore */ }

    // A Fájlok panelen megnyitott fájlok (kép, PDF, dokumentum, táblázat, prezentáció, hang/videó, archívum): ugyanazokkal az editor_* eszközökkel érhetők el.
    try {
      const opened = fo.list();
      if (opened.length) {
        lines.push(`A Fájlok panelen megnyitott fájlok (a felhasználó ugyanezeket látja a megnyitott fájl nézetben; minden TreeBit és TreeByte chat eléri őket):\n${opened.slice(0, 20).map((d) => `- ${d.id} · „${d.name}” · ${d.kind}${d.editable ? ' (szerkeszthető)' : ' (csak megtekinthető)'}${d.dirty ? ' · MENTETLEN' : ''}`).join('\n')}`);
        lines.push('A megnyitott fájlokat is az editor_list / editor_read / editor_edit / editor_write / editor_save eszközökkel olvasd és szerkeszd (az of_ kezdetű azonosítóval). Ha a felhasználó azt kéri, hogy „ebben a fájlban” módosíts valamit, a megnyitott fájlra gondol: előbb editor_read, majd célzott editor_edit; a mentés editor_save. Táblázatnál az editor_edit find/replace a cellák szövegében keres, start_line + new_text egy sort cserél (tabulátorral elválasztott cellák); dokumentumnál és prezentációnál find/replace vagy sorcsere. PDF-nél és képnél az ocr_file, hang/videónál a media_transcribe eszköz olvassa ki a szöveget.');
      }
    } catch (_) { /* ignore */ }

    if (agent.capabilities?.collaboration) {
      const collab = store.getCollab();
      const openTasks = collab.tasks.filter((t) => t.status !== 'done').slice(0, 12);
      if (openTasks.length) {
        lines.push(`Nyitott feladatok a közös táblán:\n${openTasks.map((t) => `- [${t.status}] ${t.title}${t.assignedTo ? ' → ' + (store.getAgent(t.assignedTo)?.name || '?') : ''}`).join('\n')}`);
      }
      const incoming = collab.messages.filter((m) => m.to === agent.id && !m.read);
      if (incoming.length) {
        lines.push(`Új üzenetek más ügynököktől (vedd figyelembe a válaszodban):\n${incoming.slice(-10).map((m) => `- ${store.getAgent(m.from)?.name || m.from}: ${m.body}`).join('\n')}`);
      }
      const pages = collab.pages.slice(0, 6);
      if (pages.length) {
        lines.push(`Legutóbb megosztott oldalak:\n${pages.map((p) => `- ${p.title} – ${p.url}${p.note ? ' (' + p.note.slice(0, 120) + ')' : ''}`).join('\n')}`);
      }
    }

    // 0.4.7: Byte-csapat – a közös feladattábla állapota (ki min dolgozik, mi készült el). A TreeBit is
    // adhat munkát a TreeByte-nak a team_add_task / team_run eszközökkel; a csapatvezető osztja ki.
    try {
      const tb = team.boardText();
      if (tb) lines.push(tb);
    } catch (_) { /* ignore */ }

    if (group) {
      const members = (group.memberIds || []).map((id) => store.getAgent(id)).filter(Boolean);
      const lead = store.getAgent(group.leadId);
      lines.push(`Csoportos beszélgetésben veszel részt. Csoport: „${group.name}”. ${group.description ? 'Leírás: ' + group.description : ''}`);
      lines.push(`Tagok:\n${members.map((m) => `- ${m.name} (${m.kind === 'byte' ? 'TreeByte ügynök' : 'TreeBit asszisztens'})${lead && m.id === lead.id ? ' – csapatvezető' : ''}: ${m.tagline || ''}`).join('\n')}`);
      if (isSubagent) {
        lines.push(`Most ${parentAgent ? parentAgent.name : 'a csapatvezető'} által rád bízott részfeladaton dolgozol. A saját nevedben, közvetlenül az eredményre válaszolj. Ne delegálj tovább senkinek.`);
      } else if (agent.kind === 'byte') {
        lines.push('Te vagy a csapat egyik TreeByte tagja. Ha egy részfeladatot másvalaki jobban meg tud oldani (más a szakterülete, más munkaterülete vagy böngészője van), a delegate_task eszközzel átadhatod neki, és azonnal megkapod az eredményét. Csak TreeByte tagot érdemes megbízni feladattal; a TreeBit tagok csak beszélgetni tudnak. Ha te is meg tudod oldani, ne delegálj feleslegesen. A végén foglald össze a csapat eredményét a felhasználónak.');
      } else {
        lines.push('Te egy TreeBit asszisztens vagy a csoportban: segíts a gondolkodással, fogalmazással, de önálló részfeladatot nem tudsz átvenni.');
      }
    }

    if (settings.provider?.type === 'demo') {
      lines.push('FIGYELEM: a beépített demó mód aktív, nem valódi nagy nyelvi modell. Ezt a válaszban is jelezd röviden.');
    }
    return lines.join('\n\n');
  }

  function readAttachmentText(agent, att) {
    if (!att || !att.path) return '';
    const workspace = store.workspaceDir(agent.id);
    const abs = path.isAbsolute(att.path) ? path.normalize(att.path) : path.resolve(workspace, att.path);
    if (!isInside(abs, workspace) || !fs.existsSync(abs)) return '';
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 800000) return '';
      const buf = fs.readFileSync(abs);
      for (let i = 0; i < Math.min(buf.length, 2048); i++) if (buf[i] === 0) return '';
      const ext = path.extname(abs).toLowerCase();
      if (ext && !TEXT_EXT.has(ext) && stat.size > 200000) return '';
      return buf.toString('utf8').slice(0, 30000);
    } catch (_) { return ''; }
  }

  function buildUserMessage(agent, message, { includeImages = false } = {}) {
    const text = String(message.content || '');
    const attachments = Array.isArray(message.attachments) ? message.attachments : [];
    const settings = store.getSettings();
    let combined = text;
    const images = [];
    for (const att of attachments) {
      const name = att.name || 'csatolmány';
      const abs = att.path && !path.isAbsolute(att.path) ? path.resolve(store.workspaceDir(agent.id), att.path) : att.path;
      const ext = path.extname(abs || name).toLowerCase();
      if (includeImages && ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) && settings.provider?.type !== 'demo' && settings.provider?.vision !== false && abs && fs.existsSync(abs)) {
        try {
          const stat = fs.statSync(abs);
          if (stat.size <= 5 * 1024 * 1024) {
            const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
            images.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}` } });
            combined += `\n\n[Csatolt kép: ${name}]`;
            continue;
          }
        } catch (_) { /* ignore */ }
      }
      const content = includeImages ? readAttachmentText(agent, att) : '';
      if (content) combined += `\n\n[Csatolt fájl: ${name}]\n\`\`\`\n${content}\n\`\`\``;
      else combined += `\n\n[Csatolt fájl: ${name} (a munkaterületeden: ${att.path || name})]`;
    }
    if (images.length) return { role: 'user', content: [{ type: 'text', text: combined }, ...images] };
    return { role: 'user', content: combined };
  }

  function buildHistory(conversation, agent, { group = null, limit = 28, onlyAgentId = null } = {}) {
    const raw = conversation.messages.filter((m) => {
      if (m.role !== 'user' && m.role !== 'assistant') return false;
      // Összehasonlítás módban mindenki csak a saját válaszait és a közös kérdéseket látja.
      if (onlyAgentId && m.role === 'assistant' && m.senderId && m.senderId !== onlyAgentId) return false;
      return true;
    }).slice(-limit);
    let lastUserIdx = -1;
    for (let i = raw.length - 1; i >= 0; i--) if (raw[i].role === 'user') { lastUserIdx = i; break; }
    return raw.map((m, idx) => {
      if (m.role === 'user') {
        const built = buildUserMessage(agent, m, { includeImages: idx === lastUserIdx });
        // 0.3.5: több emberes csoportos chat – minden emberi üzenet előtt a küldő neve áll.
        if (conversation.kind === 'group' && conversation.groupChat && m.senderName && typeof built.content === 'string') {
          built.content = `[${m.senderName}]: ${built.content}`;
        }
        return built;
      }
      let content = String(m.content || '');
      if (content.length > 12000) content = content.slice(0, 12000) + '\n…';
      if (group || (m.senderId && m.senderId !== agent.id)) content = `[${m.senderName || 'Ügynök'}]: ${content}`;
      return { role: 'assistant', content };
    });
  }

  function summarizeTool(name, args = {}) {
    const a = args || {};
    if (String(name).startsWith('mcp__')) {
      const info = mcp.getServerByToolName(name);
      if (info) return { label: `MCP: ${info.server.name} › ${info.tool.name}`, detail: JSON.stringify(a).slice(0, 120), view: null };
      return { label: 'MCP eszköz', detail: String(name).slice(0, 80), view: null };
    }
    const map = {
      list_files: ['Fájlok listázása', a.path || 'munkaterület'],
      read_file: ['Fájl olvasása', a.path || ''],
      write_file: ['Fájl írása', a.path || ''],
      delete_file: ['Fájl törlése', a.path || ''],
      search_files: ['Keresés a gépen', `„${a.query || ''}”${a.root ? ' – ' + a.root : ''}`],
      import_file: ['Fájl importálása', a.path || ''],
      run_shell: ['Parancs futtatása', String(a.command || '').slice(0, 120)],
      open_app: ['Megnyitás', a.target || ''],
      browser: ['Böngésző', `${a.action || ''}${a.url ? ' – ' + String(a.url).slice(0, 80) : ''}${a.selector ? ' – ' + String(a.selector).slice(0, 50) : ''}`],
      web_search: ['Keresés a weben', `„${a.query || ''}”`],
      kb_search: ['Keresés a tudásbázisban', `„${a.query || ''}”`],
      fk_list: ['Fájltudás listázása', a.query ? `„${a.query}”` : ''],
      fk_read: ['Fájltudás olvasása', a.path || ''],
      fk_write: ['Fájltudás írása', a.path || ''],
      editor_list: ['Szerkesztő dokumentumai', ''],
      editor_read: ['Szerkesztő olvasása', a.id || ''],
      editor_edit: ['Szerkesztő célzott szerkesztése', a.find ? `„${String(a.find).slice(0, 50)}”` : `${a.start_line || ''}–${a.end_line || ''}. sor`],
      editor_write: ['Szerkesztő teljes újraírása', a.name || a.id || ''],
      editor_save: ['Szerkesztő mentése', a.path || a.id || ''],
      media_transcribe: ['Beszédleírás', a.id || a.path || ''],
      web_fetch: ['Weboldal olvasása', String(a.url || '').slice(0, 90)],
      request_secret: ['Biztonságos titokbekérés', a.label || ''],
      fill_secret: ['Titok kitöltése', a.secretId || ''],
      list_secrets: ['Titkok listázása', ''],
      note_create: ['Jegyzet létrehozása', a.title || ''],
      note_search: ['Jegyzet keresése', a.query || ''],
      note_read: ['Jegyzet olvasása', a.id || ''],
      note_update: ['Jegyzet szerkesztése', a.id || ''],
      memory_add: ['Memória mentése', String(a.fact || '').slice(0, 90)],
      memory_update: ['Memória módosítása', a.id || ''],
      memory_remove: ['Memória törlése', a.id || ''],
      memory_list: ['Memória listázása', ''],
      task_create: ['Feladat létrehozása', a.title || ''],
      task_update: ['Feladat módosítása', `${a.id || ''}${a.status ? ' → ' + a.status : ''}`],
      task_list: ['Feladatok listázása', a.status || ''],
      handoff_task: ['Feladat átadása', `${a.toAgent || ''} – ${a.title || ''}`],
      message_agent: ['Üzenet ügynöknek', a.toAgent || ''],
      share_page: ['Oldal megosztása', a.title || a.url || ''],
      delegate_task: ['Részfeladat delegálása', `${a.toAgent || ''} – ${a.title || ''}`],
      send_message: ['Üzenet a chatbe', String(a.text || '').replace(/\s+/g, ' ').slice(0, 90)],
      screen_screenshot: ['Képernyőkép készítése', a.display ? `${a.display}. képernyő` : 'teljes képernyő'],
      screen_click: ['Kattintás a képernyőn', `${a.x ?? '?'}, ${a.y ?? '?'}`],
      screen_type: ['Szöveg beírása a képernyőre', String(a.text || '').slice(0, 60)],
      screen_key: ['Billentyű lenyomása', String(a.key || '')],
      get_location: ['Helyzet lekérése', 'GPS / hálózati hely'],
      weather_forecast: ['Időjárás lekérése', String(a.place || (a.lat !== undefined && a.lat !== null ? `${a.lat}, ${a.lon}` : 'a pontos helyzeten')).slice(0, 80)],
      route_plan: ['Útvonaltervezés', `${a.from || 'innen'} → ${a.to || ''}`.slice(0, 90)],
      fx_rates: ['Árfolyamok lekérése', `${String(a.base || 'EUR').toUpperCase()} → ${(Array.isArray(a.symbols) ? a.symbols.join(', ') : String(a.symbols || 'HUF, USD')).slice(0, 60)}`],
      make_chart: ['Diagram készítése', String(a.title || a.type || '').slice(0, 80)],
      job_start: ['Háttérfeladat indítása', `${a.agent || a.toAgent || 'Byte'} – ${String(a.title || a.instruction || '').replace(/\s+/g, ' ').slice(0, 80)}`],
      job_list: ['Háttérfeladatok listázása', a.status || ''],
      job_status: ['Háttérfeladat állapota', a.id || ''],
      job_cancel: ['Háttérfeladat leállítása', a.id || ''],
      job_resume: ['Háttérfeladat folytatása', a.id || ''],
      macro_list: ['Makrók listázása', a.query || ''],
      macro_run: ['Makró futtatása', String(a.name || a.id || '').slice(0, 80)],
      macro_record_start: ['Makró felvétele', String(a.name || '').slice(0, 80)],
      macro_record_stop: ['Makró felvételének leállítása', String(a.name || '').slice(0, 80)],
      macro_delete: ['Makró törlése', String(a.name || a.id || '').slice(0, 80)],
      undo_last: ['Visszavonás', a.n ? `${a.n} művelet` : 'a legutóbbi művelet'],
      undo_list: ['Visszavonási előzmények', ''],
      watch_add: ['Mappa-figyelő létrehozása', String(a.folder || '').slice(0, 80)],
      watch_list: ['Mappa-figyelők listázása', ''],
      watch_remove: ['Mappa-figyelő törlése', String(a.id || a.folder || '').slice(0, 80)],
      watch_toggle: ['Mappa-figyelő be- vagy kikapcsolása', String(a.id || a.folder || '').slice(0, 80)],
      generate_image: ['Kép készítése', String(a.prompt || '').slice(0, 80)]
    };
    const [label, detail] = map[name] || [name, ''];
    return { label, detail, view: toolView(name) };
  }

  function makeSender(agent) {
    return {
      senderId: agent.id,
      senderName: agent.name,
      senderEmoji: agent.emoji || '🤖',
      senderAvatar: agent.avatar || null,
      senderKind: agent.kind
    };
  }

  function findEditorDoc(ref) {
    if (!ref) return null;
    try {
      const q = String(ref).trim();
      const docs = ed.list();
      return docs.find((d) => d.id === q) || docs.find((d) => d.name === q) || null;
    } catch (_) { return null; }
  }

  // Az eszköz eredményéből kiolvassa, milyen fájlt hozott létre vagy módosított (a chatbeli fájlkártyákhoz).
  function filesFromTool(agent, name, args, result) {
    const out = [];
    const text = String(result || '');
    if (!text || /^Hiba:/.test(text)) return out;
    const parse = () => { try { return JSON.parse(text); } catch (_) { return null; } };
    if (name === 'write_file' || name === 'import_file') {
      const p = parse();
      if (p && p.ok && p.path) out.push({ kind: 'workspace', name: path.basename(String(p.path)), path: String(p.path), sizeText: p.bytes ? fmtBytesShort(p.bytes) : '', agentId: agent.id });
    } else if (name === 'generate_image') {
      const p = parse();
      if (p && p.ok && p.path) out.push({ kind: 'image', name: path.basename(String(p.path)), path: String(p.path), sizeText: p.demo ? 'kép (demó)' : 'kép', agentId: agent.id });
    } else if (name === 'screen_screenshot' || (name === 'browser' && args && args.action === 'screenshot')) {
      const p = parse();
      if (p && p.ok && p.path) out.push({ kind: 'image', name: path.basename(String(p.path)), path: String(p.path), sizeText: 'kép', agentId: agent.id });
    } else if (name === 'fk_write') {
      const m = /^Elmentve a Fájltudásba: ([^\n(]+?)\s*\(([^)]*)\)/.exec(text);
      const rel = m ? m[1].trim() : String((args && args.path) || '').trim();
      if (rel) out.push({ kind: 'fk', name: path.basename(rel), path: rel, sizeText: m ? m[2] : '', agentId: agent.id });
    } else if (name === 'editor_edit' || name === 'editor_write' || name === 'editor_save') {
      let docs = [];
      try { docs = ed.list(); } catch (_) { docs = []; }
      const ref = args && (args.id || args.name);
      let openedDoc = null;
      try { if (ref && !docs.some((d) => d.id === ref)) openedDoc = fo.findDoc(ref); } catch (_) { openedDoc = null; }
      if (openedDoc) {
        out.push({ kind: 'opener', name: openedDoc.name, path: openedDoc.path || '', docId: openedDoc.id, sizeText: fo.humanSize(openedDoc.size), agentId: agent.id });
        return out;
      }
      const newest = docs.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
      let doc = null;
      if (name === 'editor_write' && !(args && args.id)) doc = newest;
      else {
        doc = ref ? (docs.find((d) => d.id === ref) || docs.find((d) => d.name === ref) || null) : null;
      }
      if (!doc) doc = newest; // az eszköz alapértelmezése: a legutóbb módosított dokumentum
      if (doc) out.push({ kind: 'editor', name: doc.name, path: doc.path || '', docId: doc.id, sizeText: `${doc.lines} sor`, agentId: agent.id });
    }
    return out;
  }

  async function executeMcpTool({ agent, name, args, stream = true }) {
    const info = mcp.getServerByToolName(name);
    if (!info) return `Hiba: az MCP eszköz nem érhető el (${name}). Ellenőrizd a Beállítások › MCP fület.`;
    const { server, tool } = info;
    if (stream) {
      const approval = await requestApproval({
        kind: 'mcp',
        title: 'MCP eszköz futtatása',
        agentId: agent.id,
        agentName: agent.name,
        agentEmoji: agent.emoji || '🤖',
        target: `${server.name} › ${tool.name}`,
        detail: `A(z) ${agent.name} a(z) ${server.name} MCP szerver „${tool.name}” eszközét hívja meg. Bemenet: ${JSON.stringify(args || {}).slice(0, 500)}`,
        toolName: name
      });
      if (!approval || !approval.approved) return 'A felhasználó nem engedélyezte az MCP eszköz futtatását.';
    }
    try {
      return await mcp.callTool(name, args || {});
    } catch (err) {
      return `Hiba: MCP hívás sikertelen (${server.name} › ${tool.name}): ${err.message || err}`;
    }
  }
  async function runLLM({ agent, conversation, runId, system, history, tools, group = null, allowDelegate = false, depth = 0, stream = true, signal, sendMeta = {}, jobId = null, checkpoint = null, checkpointEnabled = true, planTracker = null }) {
    const settings = store.getSettings();
    let provider = { ...settings.provider };
    let apiKey = provider.type === 'demo' ? '' : vault.getProviderKey();
    // 0.3.5: chatenkénti modell – a beszélgetés saját modellje (ha van) felülírja az ügynökét és a globálisat.
    // 0.3.6: a modell lehet „preset|modell” (pl. „nvidia|meta/llama-3.3-70b-instruct”): ilyenkor a
    // szolgáltató (végpont + protokoll + API kulcs) is a választott modellhez vált.
    const chatModel = conversation && conversation.model ? String(conversation.model).trim() : '';
    let modelOverride = chatModel || (agent.model && agent.model.trim());
    if (modelOverride) {
      const ref = providers.parseModelRef(modelOverride);
      if (ref.preset) {
        const preset = providers.get(ref.preset);
        provider = providers.applyPreset(provider, ref.preset, ref.model);
        modelOverride = ref.model;
        if (preset && preset.type !== 'demo') {
          apiKey = vault.getProviderKey(ref.preset) || '';
          if (!apiKey && providers.needsKey(ref.preset)) {
            throw new Error(`A(z) ${preset.name} szolgáltatóhoz még nincs API kulcs. Nyisd meg a Beállításokat, és add meg a kulcsot ehhez a szolgáltatóhoz.`);
          }
        } else apiKey = '';
      }
    }
    if (provider.type !== 'demo' && !provider.model) throw new Error('Nincs beállítva modell. Nyisd meg a Beállításokat.');
    if (modelOverride) provider.model = modelOverride;
    const temperature = agent.temperature !== null && agent.temperature !== undefined ? agent.temperature : provider.temperature;
    // 0.3.9: chatenkénti gondolkodási szint ('' = alap, 'off' | 'low' | 'medium' | 'high').
    const reasoning = conversation && conversation.reasoning ? String(conversation.reasoning).trim().toLowerCase() : '';

    const executor = createExecutor({
      agent, conversation, group, runId, emit, rpc, requestApproval, requestSecret, remote,
      getActiveBrowserTarget, fillSecretInPage, runScriptInPage, signal,
      runSubAgent: async (sub) => {
        if (depth >= 2) throw new Error('Túl mély delegálás.');
        return runSubAgentInternal({ ...sub, runId, group, conversation, parentAgent: agent, depth: depth + 1, signal });
      }
    });

    const mcpTools = mcp.getOpenAITools();
    const allTools = mcpTools.length ? [...tools, ...mcpTools] : tools;
    let messages = [{ role: 'system', content: system }, ...history];
    // A körben létrehozott/módosított fájlok: a következő kimenő üzenethez csatoljuk őket fájlkártyaként.
    const pendingFiles = [];
    // A körben készült válasz-kártyák (időjárás, diagram, útvonal, hely): a következő kimenő üzenethez csatoljuk őket.
    const pendingCards = [];
    let stepCount = 0;
    // 0.3.9 – közbeszólás (steering): a futás közben írt felhasználói üzenetek várólistája.
    // Csak a fő, streamelt futásnál (nem alügynöknél) használjuk: a startTurn által létrehozott
    // active bejegyzéshez tartozik.
    const runInfo = stream && depth === 0 ? (active.get(runId) || null) : null;
    function drainSteer() {
      if (!runInfo || !Array.isArray(runInfo.steerQueue) || !runInfo.steerQueue.length) return 0;
      const items = runInfo.steerQueue.splice(0);
      for (const m of items) {
        try { messages.push(buildUserMessage(agent, m, { includeImages: true })); }
        catch (_) { messages.push({ role: 'user', content: String((m && m.content) || '') }); }
      }
      runInfo.steerRequested = false;
      return items.length;
    }
    const roundBase = Number(checkpoint && checkpoint.round) || 0;
    if (checkpoint && Array.isArray(checkpoint.messages) && checkpoint.messages.length) {
      // 0.3.0: megszakadt vagy elakadt futás folytatása a checkpointból. A rendszerüzenetet újraépítjük
      // (az aktuális utasításokkal), utána jön a mentett beszélgetés (eszközhívásokkal és
      // eredményekkel), majd a megszakítás óta a beszélgetésbe írt új üzenetek.
      messages = [{ role: 'system', content: system }, ...checkpoint.messages];
      stepCount = Number(checkpoint.stepCount) || 0;
      for (const f of (checkpoint.pendingFiles || [])) pendingFiles.push(f);
      for (const c of (checkpoint.pendingCards || [])) pendingCards.push(c);
    }
    function attachFiles(msg) {
      if (pendingFiles.length) msg.files = pendingFiles.splice(0).map((f) => ({ id: store.uid('file'), ...f }));
      return msg;
    }
    function attachCards(msg) {
      if (pendingCards.length) msg.cards = pendingCards.splice(0).map((c) => ({ id: store.uid('card'), ...c }));
      return msg;
    }
    function pushAssistant(fields) {
      const m = attachCards(attachFiles({ id: store.uid('msg'), role: 'assistant', createdAt: store.now(), ...makeSender(agent), ...sendMeta, ...fields }));
      conversation.messages.push(m);
      store.saveConversation(conversation);
      emit('message:added', { conversationId: conversation.id, message: m, runId });
      return m;
    }

    // 0.3.0: checkpoint minden lezárt kör után. Ha az app bezárul vagy a futás megszakad, a
    // Folytatás innen veszi fel a munkát (a modellnek küldött üzenetekkel, az eszközhívások
    // eredményeivel és a még ki nem küldött fájl- és válaszkártyákkal együtt).
    function saveCheckpoint(round) {
      if (!stream || depth > 0 || !checkpointEnabled) return;
      try {
        const slim = messages.slice(1).map((m) => {
          if (m && Array.isArray(m.content)) {
            return { ...m, content: m.content.map((part) => (part && part.type === 'text') ? { type: 'text', text: String(part.text || '').slice(0, 4000) } : { type: 'text', text: '[kép melléklet – a checkpointban nem tároljuk]' }) };
          }
          return m;
        });
        jobs.saveCheckpoint(conversation.id, {
          agentId: agent.id, jobId: jobId || null, messages: slim,
          round: roundBase + round + 1, stepCount, pendingFiles, pendingCards,
          convMsgCount: conversation.messages.length, savedAt: store.now()
        });
        if (jobId) jobs.noteProgress(jobId, { steps: stepCount, rounds: roundBase + round + 1 });
      } catch (_) { /* a checkpoint mentése nem állíthatja meg a futást */ }
    }

    for (let round = 0; round < MAX_ROUNDS; round++) {
      // 0.3.9 – ha az előző eszköz(ök) futása közben érkezett közbeszólás, itt vesszük figyelembe:
      // a modell már az új információval együtt folytatja.
      if (runInfo && Array.isArray(runInfo.steerQueue) && runInfo.steerQueue.length) {
        drainSteer();
      }
      // A kör saját megszakítója: a futás leállítása és a közbeszólás is ezen keresztül éri el a
      // folyamatban lévő LLM-hívást (a különbséget a signal állapota és a steerRequested jelzi).
      let roundCtl = null;
      if (runInfo) {
        roundCtl = new AbortController();
        runInfo.roundCtl = roundCtl;
        if (signal) {
          if (signal.aborted) { try { roundCtl.abort(); } catch (_) { /* ignore */ } }
          else signal.addEventListener('abort', () => { try { roundCtl.abort(); } catch (_) { /* ignore */ } }, { once: true });
        }
      }
      let response;
      try {
        response = await streamChat({
          provider, apiKey, messages, tools: allTools, temperature, signal: roundCtl ? roundCtl.signal : signal, reasoning,
          onDelta: stream ? (delta) => emit('chat:delta', { runId, conversationId: conversation.id, agentId: agent.id, delta }) : undefined,
          onReasoning: stream ? (delta) => emit('chat:reasoning', { runId, conversationId: conversation.id, agentId: agent.id, delta }) : undefined
        });
      } catch (err) {
        const aborted = !!(err && err.name === 'AbortError') || !!(roundCtl && roundCtl.signal.aborted);
        if (aborted && !(signal && signal.aborted) && runInfo && runInfo.steerRequested) {
          // Közbeszólás a válasz írása közben: a félkész választ eldobjuk (nem küldjük el külön
          // válaszként a korábbi üzenetre), és az új üzenettel együtt folytatjuk.
          if (stream) emit('chat:round-end', { runId, conversationId: conversation.id });
          runInfo.roundCtl = null;
          drainSteer();
            round -= 1;
          continue;
        }
        throw err;
      }
      if (runInfo) runInfo.roundCtl = null;
      if (runInfo && runInfo.steerRequested && !(response.toolCalls && response.toolCalls.length)) {
        // A válasz épp elkészült, de a felhasználó közben írt: nem válaszolunk külön a régi üzenetre,
        // hanem az új üzenettel együtt írjuk meg a választ.
        if (stream) emit('chat:round-end', { runId, conversationId: conversation.id });
        drainSteer();
        round -= 1;
        continue;
      }

      // 0.2.8: tokenhasználat és hozzávetőleges költség a körhöz (a szolgáltató által küldött
      // usage alapján; ha nem küld, a demó/egyszerű becslés). A kör első üzenetére kerül.
      let roundUsage = null;
      try {
        const u = response.usage;
        if (u && (Number(u.input) > 0 || Number(u.output) > 0)) {
          const inp = Math.max(0, Number(u.input) || 0);
          const out = Math.max(0, Number(u.output) || 0);
          const cost = pricing.costOf(provider.model, { input: inp, output: out }, provider);
          roundUsage = { input: inp, output: out, estimated: !!u.estimated, model: provider.model || '', ...(cost ? { costUsd: cost.usd, costSource: cost.source } : {}) };
        }
      } catch (_) { roundUsage = null; }
      let usageTaken = false;
      const takeUsage = () => { if (!roundUsage || usageTaken) return {}; usageTaken = true; return { usage: roundUsage }; };

      if (response.toolCalls && response.toolCalls.length) {
        if (stream) emit('chat:round-end', { runId, conversationId: conversation.id });
        messages.push({ role: 'assistant', content: response.content || '', tool_calls: response.toolCalls });

        // A modell szövege az eszközhívás(ok) előtt: ez a felhasználónak szóló „éppen ezt teszem” üzenet.
        const narration = String(response.content || '').trim();
        const roundReasoning = response.reasoning ? String(response.reasoning).slice(0, 30000) : '';
        if (narration) pushAssistant({ content: narration, ...(roundReasoning ? { reasoning: roundReasoning } : {}), ...takeUsage() });

        for (const tc of response.toolCalls) {
          const name = tc.function.name;
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) { args = {}; }

          // A send_message köztes üzenet a chatbe: nincs hozzá művelet-kártya, maga az üzenet jelenik meg.
          if (name === 'send_message') {
            const text = String(args.text || '').trim();
            if (!text) {
              messages.push({ role: 'tool', tool_call_id: tc.id, name: 'send_message', content: 'Hiba: a send_message „text” mezője üres.' });
            } else {
              pushAssistant({ content: text, ...takeUsage() });
              messages.push({ role: 'tool', tool_call_id: tc.id, name: 'send_message', content: 'Az üzenet megjelent a felhasználó chatjében. Ha van még mondanivalód, küldhetsz újabb üzenetet, vagy írd meg a végleges válaszod sima szövegként.' });
            }
            continue;
          }

          const { label, detail, view } = summarizeTool(name, args);
          const tool = {
            name, label, detail, args,
            status: 'running',
            startedAt: store.now(),
            result: '',
            toolCallId: tc.id
          };
          if (view) {
            tool.view = view;
            if (view === 'editor') {
              // A kártya megnyitásához kell a dokumentum azonosítója. Ha az eszköz nem kapott id-t,
              // az eszköz alapértelmezése szerinti legutóbb módosított dokumentumot vesszük.
              let d = args.id ? findEditorDoc(args.id) : null;
              if (!d) { try { d = ed.list().slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null; } catch (_) { d = null; } }
              if (d) tool.docId = d.id;
              else {
                // Lehet, hogy a hívás egy megnyitott fájlra (of_…) vonatkozik: ilyenkor a Fájlok panel nyílik meg a fájl nézetével.
                let od = null;
                try { od = fo.findDoc(args.id || args.name); } catch (_) { od = null; }
                if (od) { tool.view = 'files'; tool.docId = od.id; }
              }
            }
            if (view === 'notes' && args.id) tool.noteId = String(args.id);
            if ((view === 'files' || view === 'fk') && args.path) tool.path = String(args.path);
          }
          const activity = {
            id: store.uid('msg'),
            role: 'activity',
            createdAt: store.now(),
            ...makeSender(agent),
            ...sendMeta,
            tool
          };
          conversation.messages.push(activity);
          store.saveConversation(conversation);
          emit('message:added', { conversationId: conversation.id, message: activity, runId });

          const isMcp = String(name).startsWith('mcp__');
          const runOnce = async () => {
            try {
              if (isMcp) return await executeMcpTool({ agent, name, args, stream });
              return await executor.execute(name, args, tc.id);
            } catch (err) { return `Hiba: ${err.message || err}`; }
          };
          let raw = await runOnce();
          let parsedResult = splitUndo(raw);
          let result = parsedResult.text;
          let undoId = parsedResult.undoId;
          // 0.3.0: önellenőrzés minden lépés után. Megnézzük, tényleg megtörtént-e, amit az eszköz
          // állít (létrejött-e a fájl, bekerült-e a Fájltudásba, betöltött-e az oldal); ha a hiba
          // átmenetinek tűnik, magától újrapróbáljuk (legfeljebb kétszer).
          let check = null;
          let attempts = 1;
          if (!isMcp) {
            const verifyCtx = () => ({ docId: activity.tool.docId || null, findDoc: (ref) => { const d = findEditorDoc(ref); return d ? d.id : null; } });
            check = verify.verifyTool({ name, args, result, agent, ctx: verifyCtx() });
            let retries = 0;
            while (check && !check.ok && check.retryable && retries < 2) {
              if (signal && signal.aborted) break;
              retries += 1;
              attempts += 1;
              await new Promise((r) => setTimeout(r, 350 * retries));
              if (signal && signal.aborted) break;
              raw = await runOnce();
              parsedResult = splitUndo(raw);
              if (parsedResult.undoId && undoId && parsedResult.undoId !== undoId) { try { undo.discard(parsedResult.undoId); } catch (_) { /* ignore */ } }
              if (parsedResult.undoId && !undoId) undoId = parsedResult.undoId;
              result = parsedResult.text;
              if (activity.tool.view === 'editor' && !activity.tool.docId) { const d = findEditorDoc(args.id || args.name); if (d) activity.tool.docId = d.id; }
              check = verify.verifyTool({ name, args, result, agent, ctx: verifyCtx() });
            }
          }
          if (signal && signal.aborted) throw Object.assign(new Error('A futás megszakítva.'), { name: 'AbortError' });

          // A válasz-kártyák leválasztása: a művelet-kártyán és a modellnek csak a szöveg megy tovább.
          const split = splitCards(result);
          result = split.text;
          for (const c of split.cards) pendingCards.push(c);
          activity.tool.status = /^Hiba:/.test(result) ? 'error' : 'done';
          if (check) {
            activity.tool.check = { ok: !!check.ok, attempts, reason: check.ok ? (check.detail || '') : (check.reason || '') };
            if (!check.ok) activity.tool.status = 'error';
          }
          if (undoId) activity.tool.undoId = undoId;
          activity.tool.result = String(result).slice(0, 16000);
          activity.tool.finishedAt = store.now();
          stepCount += 1;

          // Fájlok, amelyeket ez az eszköz létrehozott vagy módosított: a következő kimenő üzenet kártyájaként jelennek meg a chatben.
          try {
            const made = filesFromTool(agent, name, args, result);
            for (const f of made) {
              if (undoId) f.undoId = undoId;
              if (!pendingFiles.some((p) => p.kind === f.kind && p.path === f.path && (p.docId || '') === (f.docId || ''))) pendingFiles.push(f);
              if (activity.tool.view === 'editor' && !activity.tool.docId && f.kind === 'editor') activity.tool.docId = f.docId;
              if (activity.tool.view === 'files' && f.kind !== 'editor' && f.kind !== 'fk') activity.tool.path = f.path;
              if (activity.tool.view === 'fk' && f.kind === 'fk') activity.tool.path = f.path;
            }
            if (name === 'note_create') { const p = JSON.parse(String(result || '')); if (p && p.id) activity.tool.noteId = p.id; }
          } catch (_) { /* ignore */ }

          // 0.3.0: elakadás (CAPTCHA, bejelentkezés) észlelése a böngésző eredményéből.
          let blocked = null;
          if (!isMcp) { try { blocked = verify.detectBlocked({ name, args, result }); } catch (_) { blocked = null; } }
          if (blocked) {
            activity.tool.status = 'blocked';
            activity.tool.blocked = blocked;
          }

          // 0.3.0: makró felvétel – minden sikeres művelet bekerül a receptbe (a titokkezelést és az
          // üzenetküldést a macros kihagyja).
          try {
            if (!blocked && activity.tool.status === 'done' && !isMcp && macros.isRecording(conversation.id)) macros.recordStep(conversation.id, name, args);
          } catch (_) { /* ignore */ }

          store.saveConversation(conversation);
          emit('message:updated', { conversationId: conversation.id, message: activity, runId });

          // 0.4.7: a jóváhagyott terv lépéseinek pipálása, ahogy az eszközök végeznek.
          if (planTracker && planTracker.plan && activity.tool.status !== 'blocked') {
            try {
              const idx = planner.tickPlan(planTracker.plan, name);
              if (idx >= 0) syncPlanMessage(planTracker, runId);
            } catch (_) { /* a pipálás nem állíthatja meg a futást */ }
          }

          let toolContent = String(result).slice(0, 32000);
          if (check && !check.ok) toolContent += `\n\n[Automatikus önellenőrzés: a művelet nem sikerült teljesen (${attempts} próbálkozás után): ${check.reason}] Ha lehet, javítsd ki, mielőtt továbblépnél.`;
          else if (check && check.ok && attempts > 1) toolContent += `\n\n[Automatikus önellenőrzés: a(z) ${attempts}. próbálkozásra sikerült.]`;
          messages.push({ role: 'tool', tool_call_id: tc.id, content: toolContent });
          // Ha az eszköz képet készített (pl. screen_screenshot), a látó modellek megkapják magát a képet is.
          try {
            const text = String(result || '');
            if (text.startsWith('{') && text.includes('"image":true')) {
              const parsed = JSON.parse(text);
              const settings = store.getSettings();
              if (parsed && parsed.image && parsed.path && settings.provider?.type !== 'demo' && settings.provider?.vision !== false) {
                const ext = path.extname(parsed.path).toLowerCase();
                if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
                  const abs = path.resolve(store.workspaceDir(agent.id), parsed.path);
                  if (fs.existsSync(abs) && fs.statSync(abs).size <= 6 * 1024 * 1024) {
                    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
                    messages.push({ role: 'user', content: [
                      { type: 'text', text: `Az imént készült képernyőkép: ${parsed.path} (${parsed.width || '?'}×${parsed.height || '?'}).` },
                      { type: 'image_url', image_url: { url: `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}` } }
                    ] });
                  }
                }
              }
            }
          } catch (_) { /* a kép csatolása nem kötelező */ }

          if (blocked) {
            // Elakadás: a futás megáll, és a felhasználó válaszára vár. A checkpoint megőrzi az eddigi
            // beszélgetést (az eszközhívással és annak eredményével), így a válasz után onnan folytatjuk.
            const noteText = `⏸ Megálltam: a(z) „${label}” lépésnél a te segítségedre van szükség.\n\n${blocked.reason}\n\nHa kész (pl. megoldottad a CAPTCHA-t vagy bejelentkeztél), írd meg, hogy „kész, folytasd” – vagy add meg, mit tegyek. Ugyanonnan folytatom, ahol abbahagytam.`;
            const noteMsg = pushAssistant({ content: noteText });
            saveCheckpoint(round);
            return { text: noteText, message: noteMsg, blocked, jobId: jobId || null };
          }
        }
        saveCheckpoint(round);
        continue;
      }

      if (planTracker && planTracker.plan) {
        try { planner.completePlan(planTracker.plan); syncPlanMessage(planTracker, runId); } catch (_) { /* ignore */ }
      }
      const content = (response.content || '').trim() || '(Üres válasz érkezett a modelltől.)';
      const finalReasoning = response.reasoning ? String(response.reasoning).slice(0, 30000) : '';
      const finalMsg = pushAssistant({ content, ...(finalReasoning ? { reasoning: finalReasoning } : {}), ...takeUsage() });
      return { text: content, message: finalMsg, jobId: jobId || null };
    }

    if (planTracker && planTracker.plan) { try { syncPlanMessage(planTracker, runId); } catch (_) { /* ignore */ } }
        const limitMsg = pushAssistant({ content: `Elértem a maximális lépésszámot (${MAX_ROUNDS} kör), ezért megállok. A részeredmények az eszközhívásoknál látszanak.` });
    return { text: limitMsg.content, message: limitMsg, jobId: jobId || null, limitReached: true };
  }

  async function runSubAgentInternal({ agent, instruction, group, conversation, parentAgent, depth, signal, runId, taskId }) {
    const unread = store.unreadMessageCount(agent.id);
    const system = buildSystemPrompt(agent, { group, isSubagent: true, parentAgent });
    const recent = conversation.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-10)
      .map((m) => {
        if (m.role === 'user') return { role: 'user', content: `[Felhasználó]: ${String(m.content || '').slice(0, 3000)}` };
        return { role: 'assistant', content: `[${m.senderName || 'Ügynök'}]: ${String(m.content || '').slice(0, 3000)}` };
      });
    const history = [
      ...recent,
      { role: 'user', content: `[Csapaton belüli részfeladat – ${group?.name || 'csoport'}]\nA csapatvezető (${parentAgent.name}) rád bízta:\n\n${instruction}\n\nVálaszolj közvetlenül az eredményre a saját nevedben. Ha eszközt használsz, a munkaterületed a sajátod; a böngésződ is a sajátod.` }
    ];
    const tools = getToolsForAgent(agent, { group, allowDelegate: false });
    const result = await runLLM({
      agent, conversation, runId, system, history, tools, group,
      allowDelegate: false, depth, stream: false, signal,
      sendMeta: { delegatedBy: parentAgent.id, delegatedTaskId: taskId || null }
    });
    if (unread > 0) {
      store.markAgentMessagesRead(agent.id);
      emit('collab:changed');
    }
    return result;
  }

  // 0.2.8: a cím automatikus generálása. Előbb azonnal beállítunk egy tartalék címet az első
  // üzenetből (hogy a lista azonnal nevet kapjon), majd ha valódi modell érhető el, egy rövid
  // LLM-hívással 3–6 szavas, beszédesebb címre finomítjuk. A kézzel átnevezett címhez nem nyúlunk.
  function cleanTitle(raw) {
    let t = String(raw || '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) || '';
    t = t.replace(/^\s*(cím|title|javaslat|javasolt cím)\s*[:：-]\s*/i, '');
    t = t.replace(/^["'„”»«*_`#\s]+|["'„”»«*_`\s]+$/g, '');
    t = t.replace(/[.!?:;,]+$/g, '').replace(/\s+/g, ' ').trim();
    if (t.length > 60) t = t.slice(0, 59).trim() + '…';
    return t;
  }
  function autoTitle(conversation) {
    if (conversation.titleAuto === false) return;
    if (conversation.title && conversation.title !== 'Új beszélgetés') return;
    const firstUser = conversation.messages.find((m) => m.role === 'user');
    if (!firstUser) return;
    let fallback = String(firstUser.content || '').replace(/\s+/g, ' ').trim();
    if (!fallback && firstUser.attachments?.length) fallback = firstUser.attachments[0].name || 'Csatolmány';
    if (!fallback) return;
    fallback = fallback.length > 46 ? fallback.slice(0, 45).trim() + '…' : fallback;
    conversation.title = fallback;
    conversation.titleAuto = true;
    store.saveConversation(conversation);
    emit('conversations:changed', { conversationId: conversation.id });
    // AI-s cím: csak valódi (nem demó) szolgáltatónál, és csak ha van mit összefoglalni.
    try {
      const provider = { ...store.getSettings().provider };
      if (!provider || provider.type === 'demo' || !provider.model) return;
      const apiKey = vault.getProviderKey();
      if (!apiKey && !/localhost|127\.0\.0\.1/i.test(String(provider.baseUrl || ''))) return;
      const userText = String(firstUser.content || '').slice(0, 1500);
      const assistant = conversation.messages.find((m) => m.role === 'assistant' && m.content);
      const context = assistant ? `\nAz asszisztens válaszának eleje: ${String(assistant.content).slice(0, 400)}` : '';
      const convId = conversation.id;
      const prompt = `Adj egy rövid, 3–6 szavas magyar címet az alábbi beszélgetésnek. Csak a címet írd, semmi mást (ne legyen benne idézőjel, pont, „Cím:” előtag).\n\nFelhasználó: ${userText}${context}`;
      const run = async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const res = await streamChat({ provider, apiKey, messages: [{ role: 'user', content: prompt }], tools: [], temperature: 0.3, signal: controller.signal });
          const title = cleanTitle(res && res.content);
          if (!title) return;
          const fresh = store.getConversation(convId);
          if (!fresh || fresh.titleAuto === false) return;
          if (fresh.title !== fallback && fresh.title !== 'Új beszélgetés') return;
          fresh.title = title;
          fresh.titleAuto = true;
          store.saveConversation(fresh);
          emit('conversations:changed', { conversationId: convId });
        } finally { clearTimeout(timer); }
      };
      run().catch(() => { /* a tartalék cím marad */ });
    } catch (_) { /* a tartalék cím marad */ }
  }

  async function runAgentConversation(conversation, runId, signal, opts = {}) {
    const agent = store.getAgent(conversation.ownerId);
    if (!agent) throw new Error('Az ügynök nem található. Lehet, hogy törölted.');
    const compareIds = Array.isArray(conversation.compareAgents) ? conversation.compareAgents.filter((id) => id !== agent.id && store.getAgent(id)) : [];
    const agents = compareIds.length ? [agent, ...compareIds.map((id) => store.getAgent(id))] : [agent];
    let lastResult = null;
    // 0.3.0: melyik háttérfeladathoz tartozik ez a futás? (A job_start / jobs.launch adja meg;
    // ha a felhasználó közvetlenül a feladat beszélgetésében válaszol, a beszélgetésből keressük ki.)
    let jobId = opts.jobId || null;
    if (!jobId) {
      try {
        const j = jobs.findByConversation(conversation.id);
        if (j && (jobs.ACTIVE_STATES.has(j.status) || jobs.RESUMABLE.has(j.status))) jobId = j.id;
      } catch (_) { /* ignore */ }
    }
    if (jobId) { try { jobs.markRunning(jobId); } catch (_) { /* ignore */ } }
    // 0.3.1: jóváhagyott terv. A rendszerprompt végére kerül, hogy az ügynök eszerint dolgozzon,
    // majd töröljük (egyszeri): a következő, új kéréshez már nem kötődik.
    const approvedPlan = conversation.approvedPlan && Array.isArray(conversation.approvedPlan.steps) && conversation.approvedPlan.steps.length ? conversation.approvedPlan : null;
    if (approvedPlan) { try { delete conversation.approvedPlan; store.saveConversation(conversation); } catch (_) { /* ignore */ } }
    // 0.4.7: a jóváhagyott terv kártyájának követése – a lépések pipái ahogy az eszközök végeznek.
    let planTracker = null;
    if (approvedPlan && !compareIds.length) {
      try {
        const pm = [...conversation.messages].reverse().find((m) => m.role === 'plan' && m.plan && (m.plan.id === approvedPlan.id || (approvedPlan.messageId && m.id === approvedPlan.messageId) || m.plan.status === 'approved'));
        if (pm) {
          planner.initProgress(approvedPlan);
          approvedPlan.status = 'approved';
          pm.plan = { ...pm.plan, status: 'approved', steps: [...approvedPlan.steps], tools: (approvedPlan.tools || []).map((x) => Array.isArray(x) ? x.slice() : []), progress: [...approvedPlan.progress], current: approvedPlan.current == null ? 0 : approvedPlan.current, completedAt: null };
          planTracker = { plan: approvedPlan, message: pm, conversation };
          store.saveConversation(conversation);
          emit('message:updated', { conversationId: conversation.id, message: pm });
        }
      } catch (_) { planTracker = null; }
    }
    for (const current of agents) {
      if (signal && signal.aborted) break;
      const unread = store.unreadMessageCount(current.id);
      let system = buildSystemPrompt(current);
      // 0.3.5: több emberes csoportos chat (meghívókóddal) – a csoport neve, tagjai és a viselkedés.
      if (conversation.kind === 'group' && conversation.groupChat) {
        const gc = conversation.groupChat;
        const names = (gc.members || []).map((m) => `${m.name}${m.role === 'owner' ? ' (tulajdonos)' : ''}`).join(', ');
        system += `\n\nTöbb emberes csoportos chatben veszel részt, ahol a csoport tagjai és te (${current.name}) ugyanabban a beszélgetésben dolgoztok. A csoport neve: „${gc.name || conversation.title}”. Tagok: ${names || 'ismeretlen'}. Minden emberi üzenet előtt [Név]: áll – ez jelzi, ki írta. Minden tag látja a válaszodat, ezért úgy fogalmazz, hogy a csoport mindenkinek szóljon, és ha valaki név szerint kérdez, neki válaszolj. A válaszod a csoportba kerül, mindenki látja.`;
      }
      if (approvedPlan) system += `\n\n${planner.approvedPlanText(approvedPlan)}`;
      const history = buildHistory(conversation, current, { onlyAgentId: compareIds.length ? current.id : null });
      // 0.3.0: van-e folytatható checkpoint ehhez a beszélgetéshez? Ha igen, a mentett állapotból
      // folytatjuk, és hozzáfűzzük a megszakítás óta írt új üzeneteket (pl. a felhasználó válaszát).
      let resume = null;
      if (!compareIds.length) {
        try {
          const ck = jobs.loadCheckpoint(conversation.id);
          if (ck && Array.isArray(ck.messages) && ck.messages.length && String(ck.agentId || '') === current.id) {
            const from = Number(ck.convMsgCount) || 0;
            const extra = [];
            for (const m of conversation.messages.slice(from)) {
              if (m.meta && m.meta.aborted) continue;
              if (m.role === 'user') extra.push(buildUserMessage(current, m, { includeImages: false }));
              else if (m.role === 'assistant' && m.content) extra.push({ role: 'assistant', content: String(m.content).slice(0, 12000) });
            }
            if (extra.length) resume = { messages: [...ck.messages, ...extra], stepCount: ck.stepCount, round: ck.round, pendingFiles: ck.pendingFiles || [], pendingCards: ck.pendingCards || [] };
          }
        } catch (_) { resume = null; }
      }
      const tools = getToolsForAgent(current, { group: null, allowDelegate: false });
      lastResult = await runLLM({
        agent: current, conversation, runId, system, history, tools, stream: true, signal,
        sendMeta: { ...(compareIds.length ? { compare: true } : {}), ...(opts.via === 'live' ? { via: 'live' } : {}) },
        jobId: compareIds.length ? null : jobId,
        checkpoint: resume,
        planTracker: compareIds.length ? null : planTracker
      });
      if (unread > 0) {
        store.markAgentMessagesRead(current.id);
        emit('collab:changed');
      }
    }
    return lastResult;
  }

  async function runGroupConversation(conversation, runId, signal) {
    const group = store.getGroup(conversation.ownerId);
    if (!group) throw new Error('A csoport nem található. Lehet, hogy törölted.');
    const members = (group.memberIds || []).map((id) => store.getAgent(id)).filter(Boolean);
    if (!members.length) throw new Error('A csoportnak nincs érvényes tagja. Adj hozzá legalább egy ügynököt.');
    const lastUser = [...conversation.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) throw new Error('Nincs elküldött üzenet.');
    const mention = String(lastUser.content || '').match(/(?:^|\s)@([\p{L}\p{N}_-]+)/u);
    let target = null;
    if (mention) {
      const q = mention[1].toLowerCase();
      target = members.find((m) => m.name.toLowerCase() === q) || members.find((m) => m.name.toLowerCase().startsWith(q));
    }
    const lead = target || store.getAgent(group.leadId) || members.find((m) => m.kind === 'byte') || members[0];
    const unread = store.unreadMessageCount(lead.id);
    const canDelegate = lead.kind === 'byte' && members.some((m) => m.kind === 'byte' && m.id !== lead.id);
    const system = buildSystemPrompt(lead, { group });
    const history = buildHistory(conversation, lead, { group, limit: 28 });
    const tools = getToolsForAgent(lead, { group, allowDelegate: canDelegate });
    const result = await runLLM({
      agent: lead, conversation, runId, system, history, tools, group,
      allowDelegate: canDelegate, depth: 0, stream: true, signal,
      sendMeta: { groupId: group.id }
    });
    if (unread > 0) {
      store.markAgentMessagesRead(lead.id);
      emit('collab:changed');
    }
    return result;
  }

  // 0.4.7: a jóváhagyott terv kártyájának frissítése (pipák, aktuális lépés) és mentése.
  function syncPlanMessage(planTracker, runId) {
    if (!planTracker || !planTracker.plan || !planTracker.message) return;
    const p = planTracker.plan;
    const m = planTracker.message;
    m.plan = {
      ...(m.plan || {}),
      steps: [...(p.steps || [])],
      tools: (p.tools || []).map((x) => Array.isArray(x) ? x.slice() : []),
      progress: [...(p.progress || [])],
      current: p.current == null ? 0 : p.current,
      completedAt: p.completedAt || null
    };
    try { store.saveConversation(planTracker.conversation); } catch (_) { /* ignore */ }
    emit('message:updated', { conversationId: planTracker.conversation.id, message: m, runId });
  }

  // Segéd: terv üzenet a chatbe (role: 'plan'). A kártya a felületen a msg.plan mezőből rajzolódik.
  function pushPlanMessage(conversation, agent, plan, meta = {}) {
    // A korábbi, még jóváhagyásra váró tervek elavulttá válnak.
    const superseded = [];
    for (const m of conversation.messages) {
      if (m.role === 'plan' && m.plan && m.plan.status === 'pending') { m.plan.status = 'superseded'; m.plan.supersededAt = store.now(); superseded.push(m); }
    }
    const msg = {
      id: store.uid('msg'), role: 'plan', createdAt: store.now(), ...makeSender(agent),
      content: plan.title || 'Terv',
      plan: {
        id: plan.id || store.uid('plan'),
        title: plan.title || 'Terv',
        steps: Array.isArray(plan.steps) ? plan.steps : [],
        tools: Array.isArray(plan.tools) ? plan.tools.map((x) => Array.isArray(x) ? x.slice() : []) : (Array.isArray(plan.steps) ? plan.steps.map(() => []) : []),
        progress: (Array.isArray(plan.steps) ? plan.steps : []).map(() => false),
        current: 0,
        completedAt: null,
        status: 'pending',
        source: plan.source || 'demo',
        reason: meta.reason || plan.reason || '',
        userMessageId: meta.userMessageId || null,
        createdAt: store.now()
      }
    };
    // A tervkészítés modellhívása is fogyaszt tokent: a becsült költség a terv üzenetre kerül.
    if (plan.usage && (Number(plan.usage.input) > 0 || Number(plan.usage.output) > 0)) {
      const provider = { ...store.getSettings().provider };
      const planModel = (conversation && conversation.model && String(conversation.model).trim()) || (agent && agent.model && String(agent.model).trim());
      if (planModel) provider.model = planModel;
      const cost = pricing.costOf(provider.model, { input: Number(plan.usage.input) || 0, output: Number(plan.usage.output) || 0 }, provider);
      msg.usage = { input: Number(plan.usage.input) || 0, output: Number(plan.usage.output) || 0, estimated: !!plan.usage.estimated, model: provider.model || '', ...(cost ? { costUsd: cost.usd, costSource: cost.source } : {}) };
    }
    conversation.messages.push(msg);
    store.saveConversation(conversation);
    for (const old of superseded) emit('message:updated', { conversationId: conversation.id, message: old });
    emit('message:added', { conversationId: conversation.id, message: msg });
    return msg;
  }

  // Tervkészítés az utolsó felhasználói üzenethez (a startTurn és a plan:revise is ezt használja).
  async function createPlanForLastUser(conversation, { revision = '', signal = null, reason = '' } = {}) {
    const agent = store.getAgent(conversation.ownerId);
    if (!agent) throw new Error('Az ügynök nem található. Lehet, hogy törölted.');
    const lastUser = [...conversation.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) throw new Error('Nincs tervkészítéshez való felhasználói üzenet.');
    let history = [];
    try {
      history = buildHistory(conversation, agent, { limit: 8 });
      if (history.length && history[history.length - 1].role === 'user') history = history.slice(0, -1);
    } catch (_) { history = []; }
    const plan = await planner.makePlan({ agent, text: lastUser.content, history, revision, signal, model: (conversation && conversation.model) || '' });
    const msg = pushPlanMessage(conversation, agent, plan, { reason, userMessageId: lastUser.id });
    return { plan, message: msg };
  }

  // opts: { jobId } – háttérfeladat futása (0.3.0); { planApproved: true } – jóváhagyott terv alapján indul.
  // Visszatérés: { ok, runId } | { ok:false, error, runId? }.
  function startTurn(conversationId, opts = {}) {
    const conversation = store.getConversation(conversationId);
    if (!conversation) return { ok: false, error: 'A beszélgetés nem található.' };
    for (const [rid, info] of active.entries()) {
      if (info.conversationId === conversationId) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz. Várd meg, vagy állítsd le.', runId: rid };
    }
    const runId = store.uid('run');
    const controller = new AbortController();
    active.set(runId, { controller, conversationId, startedAt: Date.now(), jobId: opts.jobId || null, planning: false, steerQueue: [], steerRequested: false, roundCtl: null, via: opts.via || '' });
    emit('chat:started', { runId, conversationId, ownerType: conversation.ownerType, ownerId: conversation.ownerId });

    (async () => {
      let status = 'done';
      let errorMessage = null;
      let lastResult = null;
      try {
        // 0.3.1 – Terv mód: nagyobb (több lépésesnek ítélt) kérésnél, vagy ha a felhasználó kéri,
        // előbb tervet mutatunk, és csak jóváhagyás után kezdünk dolgozni. Nem tervezünk:
        // jóváhagyott terv indulásakor, háttérfeladatnál (ott nincs ki jóváhagyja), és ha van
        // folytatható checkpoint (a félbehagyott munkát folytatjuk, nem új tervet készítünk).
        let planned = false;
        if (!opts.planApproved && !opts.jobId && opts.plan !== false && conversation.ownerType !== 'group' && conversation.kind !== 'group') {
          const msgs = conversation.messages || [];
          const lastMsg = msgs[msgs.length - 1];
          const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
          if (lastUser && lastMsg && lastMsg.id === lastUser.id) {
            let hasResume = false;
            try { hasResume = !!jobs.loadCheckpoint(conversation.id); } catch (_) { hasResume = false; }
            const dec = hasResume ? { plan: false } : planner.shouldPlan(lastUser.content, { settings: store.getSettings(), conversation });
            if (dec.plan) {
              const info = active.get(runId); if (info) info.planning = true;
              emit('chat:planning', { runId, conversationId, reason: dec.reason || '' });
              await createPlanForLastUser(conversation, { signal: controller.signal, reason: dec.reason || '' });
              planned = true;
              status = 'planned';
              lastResult = { text: '', planned: true };
              // 0.3.9 – ha a tervezés közben a felhasználó új üzenetet írt, a terv elavult: eldobjuk,
              // és a két üzenettel együtt válaszolunk (a futó válasz nem külön a régire).
              const pinfo = active.get(runId);
              if (pinfo && Array.isArray(pinfo.steerQueue) && pinfo.steerQueue.length) {
                const pm = [...conversation.messages].reverse().find((m) => m.role === 'plan' && m.plan && m.plan.status === 'pending');
                if (pm) {
                  pm.plan.status = 'superseded';
                  pm.plan.supersededAt = store.now();
                  store.saveConversation(conversation);
                  emit('message:updated', { conversationId: conversation.id, message: pm });
                }
                planned = false;
                status = 'running';
                // A közbeszóló üzenet már a beszélgetésben van, így a most épülő előzmény tartalmazza:
                // a várólistát kiürítjük, hogy ne kerüljön be kétszer.
                pinfo.steerQueue.length = 0;
                pinfo.steerRequested = false;
              }
            }
          }
        }
        if (!planned) {
          if (conversation.ownerType === 'group') lastResult = await runGroupConversation(conversation, runId, controller.signal);
          else lastResult = await runAgentConversation(conversation, runId, controller.signal, { jobId: opts.jobId || null, planApproved: !!opts.planApproved, via: opts.via || '' });
          // 0.3.0: elakadás (CAPTCHA, bejelentkezés) – a futás válaszra vár, a checkpoint megvan.
          if (lastResult && lastResult.blocked) status = 'needs_user';
          // 0.4.7: hosszú távú memória – a felhasználó üzenetéből automatikusan kiemelt tények (ha a
          // Beállításokban az automatikus kiemelés be van kapcsolva). A közös memóriába kerülnek.
          if (status === 'done' && !opts.jobId) {
            try {
              const lastUser = [...(conversation.messages || [])].reverse().find((m) => m.role === 'user');
              if (lastUser && lastUser.content) {
                const added = memory.autoExtract({ agentId: conversation.ownerId, userTexts: [String(lastUser.content)], settings: store.getSettings() });
                if (added.length) {
                  emit('memory:changed', { action: 'auto', added });
                  try { require('./memory-sync').touch(); } catch (_) { /* ignore */ }
                  const infoMsg = { id: store.uid('msg'), role: 'info', createdAt: store.now(), content: `🧠 Megjegyeztem a memóriába: ${added.map((a) => `„${a.text}”`).join(', ')}`, meta: { memoryAuto: true, ids: added.map((a) => a.id) } };
                  conversation.messages.push(infoMsg);
                  store.saveConversation(conversation);
                  emit('message:added', { conversationId, message: infoMsg });
                }
              }
            } catch (_) { /* a memória-kinyerés nem állíthatja meg a futást */ }
          }
        }
      } catch (err) {
        if (err && (err.name === 'AbortError' || controller.signal.aborted)) {
          status = 'aborted';
          // Alkalmazás bezárásakor (shutdown) nem írunk „megszakítva” üzenetet: a feladat csendben
          // megszakadt állapotban marad, és legközelebb onnan folytatható.
          if (!shuttingDown) {
            const note = {
              id: store.uid('msg'), role: 'assistant', content: '_(A válasz megszakítva.)_', createdAt: store.now(),
              meta: { aborted: true }
            };
            conversation.messages.push(note);
            store.saveConversation(conversation);
            emit('message:added', { conversationId, message: note, runId });
          }
        } else {
          status = 'error';
          errorMessage = err?.message || String(err);
          const errMsg = {
            id: store.uid('msg'), role: 'error', content: errorMessage, createdAt: store.now()
          };
          conversation.messages.push(errMsg);
          store.saveConversation(conversation);
          emit('message:added', { conversationId, message: errMsg, runId });
        }
      } finally {
        // Kész vagy hibás futásnál a checkpoint már nem kell; megszakításnál / válaszra várásnál marad.
        if (status === 'done' || status === 'error') { try { jobs.clearCheckpoint(conversationId); } catch (_) { /* ignore */ } }
        try { autoTitle(conversation); } catch (_) { /* ignore */ }
        let jobInfo = null;
        if (status !== 'planned') {
          try {
            jobInfo = jobs.onRunEnd({
              runId, conversationId, status, error: errorMessage,
              blocked: (lastResult && lastResult.blocked) || null,
              text: (lastResult && lastResult.text) || '',
              jobId: opts.jobId || (lastResult && lastResult.jobId) || null,
              shuttingDown
            });
          } catch (_) { jobInfo = null; }
        }
        emit('chat:end', { runId, conversationId, status, error: errorMessage, job: jobInfo || null });
        emit('conversations:changed', { conversationId });
        active.delete(runId);
      }
    })();
    return { ok: true, runId };
  }

  function stopRun(runId) {
    const info = active.get(runId);
    if (!info) return false;
    try { info.controller.abort(); } catch (_) { /* ignore */ }
    return true;
  }

  // 0.3.9 – közbeszólás (steering). A futó válasz nem külön válaszol a korábbi üzenetre: a most
  // írt üzenet bekerül a beszélgetésbe, a folyamatban lévő LLM-hívás megszakad (a félkész szöveg
  // elvész), és a következő kör már az új üzenettel együtt indul. Ha épp eszköz fut, az befejeződik,
  // és utána áll át a válasz az új szempontra. Több üzenet sorrendben kerül be.
  function steer(conversationId, userMsg) {
    for (const [rid, info] of active.entries()) {
      if (info.conversationId !== conversationId) continue;
      if (!Array.isArray(info.steerQueue)) info.steerQueue = [];
      info.steerQueue.push(userMsg);
      info.steerRequested = true;
      if (info.roundCtl && !info.roundCtl.signal.aborted) { try { info.roundCtl.abort(); } catch (_) { /* ignore */ } }
      return { ok: true, runId: rid };
    }
    return { ok: false };
  }

  // Az app bezárásakor: a futó válaszok csendben leállnak (nem írunk „megszakítva” üzenetet),
  // a háttérfeladatok megszakadt állapotba kerülnek, a checkpointok megmaradnak.
  let shuttingDown = false;
  function stopAll() {
    shuttingDown = true;
    for (const info of active.values()) {
      try { info.controller.abort(); } catch (_) { /* ignore */ }
    }
  }

  return { startTurn, stopRun, stopAll, steer, activeRuns: active, buildSystemPrompt, createPlanForLastUser };
}

module.exports = { createRunner, TOOL_VIEWS, toolView, splitCards, splitUndo };
