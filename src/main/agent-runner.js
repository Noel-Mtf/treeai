'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const ed = require('./editor');
const { getToolsForAgent, createExecutor } = require('./tools');
const { streamChat } = require('./llm');
const pricing = require('./pricing');
const mcp = require('./mcp');
const vault = require('./vault');
const { isInside, CARD_MARK } = require('./tools');
const kb = require('./kb');
const fk = require('./fileknowledge');

const MAX_ROUNDS = 12;
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.py', '.csv', '.log', '.xml', '.yml', '.yaml', '.ini', '.cfg', '.toml', '.sh', '.bat', '.cmd', '.ps1', '.sql']);

// Minden eszközhöz, amelyhez van megfelelő nézet a felületen, megadjuk, melyik panelt nyissa meg a kártyára kattintva.
const TOOL_VIEWS = {
  browser: 'browser',
  editor_list: 'editor', editor_read: 'editor', editor_edit: 'editor', editor_write: 'editor', editor_save: 'editor',
  fk_list: 'fk', fk_read: 'fk', fk_write: 'fk',
  list_files: 'files', read_file: 'files', write_file: 'files', delete_file: 'files', search_files: 'files', import_file: 'files', ocr_file: 'files', screen_screenshot: 'files',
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

    const memory = agent.memory || [];
    if (memory.length) {
      lines.push(`A tartós memóriád (a felhasználó szerkesztheti; az azonosítókkal hivatkozhatsz rájuk):\n${memory.slice(0, 80).map((m) => `- [${m.id}] ${m.text}`).join('\n')}`);
    } else {
      lines.push('A memóriád még üres. Ha a felhasználó kéri, vagy tartósan hasznos tényt tanulsz, a memory_add eszközzel jegyezheted meg.');
    }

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
      if (m.role === 'user') return buildUserMessage(agent, m, { includeImages: idx === lastUserIdx });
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
      make_chart: ['Diagram készítése', String(a.title || a.type || '').slice(0, 80)]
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
      const newest = docs.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
      let doc = null;
      if (name === 'editor_write' && !(args && args.id)) doc = newest;
      else {
        const ref = args && (args.id || args.name);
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
  async function runLLM({ agent, conversation, runId, system, history, tools, group = null, allowDelegate = false, depth = 0, stream = true, signal, sendMeta = {} }) {
    const settings = store.getSettings();
    const provider = { ...settings.provider };
    const apiKey = provider.type === 'demo' ? '' : vault.getProviderKey();
    if (provider.type !== 'demo' && !provider.model) throw new Error('Nincs beállítva modell. Nyisd meg a Beállításokat.');
    const modelOverride = agent.model && agent.model.trim();
    if (modelOverride) provider.model = modelOverride;
    const temperature = agent.temperature !== null && agent.temperature !== undefined ? agent.temperature : provider.temperature;

    const executor = createExecutor({
      agent, conversation, group, runId, emit, rpc, requestApproval, requestSecret,
      getActiveBrowserTarget, fillSecretInPage, runScriptInPage, signal,
      runSubAgent: async (sub) => {
        if (depth >= 2) throw new Error('Túl mély delegálás.');
        return runSubAgentInternal({ ...sub, runId, group, conversation, parentAgent: agent, depth: depth + 1, signal });
      }
    });

    const mcpTools = mcp.getOpenAITools();
    const allTools = mcpTools.length ? [...tools, ...mcpTools] : tools;
    const messages = [{ role: 'system', content: system }, ...history];
    // A körben létrehozott/módosított fájlok: a következő kimenő üzenethez csatoljuk őket fájlkártyaként.
    const pendingFiles = [];
    // A körben készült válasz-kártyák (időjárás, diagram, útvonal, hely): a következő kimenő üzenethez csatoljuk őket.
    const pendingCards = [];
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

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const response = await streamChat({
        provider, apiKey, messages, tools: allTools, temperature, signal,
        onDelta: stream ? (delta) => emit('chat:delta', { runId, conversationId: conversation.id, agentId: agent.id, delta }) : undefined
      });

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
        if (narration) pushAssistant({ content: narration, ...takeUsage() });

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

          let result;
          try {
            if (String(name).startsWith('mcp__')) {
              result = await executeMcpTool({ agent, name, args, stream });
            } else {
              result = await executor.execute(name, args, tc.id);
            }
          } catch (err) {
            result = `Hiba: ${err.message || err}`;
          }
          // A válasz-kártyák leválasztása: a művelet-kártyán és a modellnek csak a szöveg megy tovább.
          const split = splitCards(result);
          result = split.text;
          for (const c of split.cards) pendingCards.push(c);
          activity.tool.status = /^Hiba:/.test(result) ? 'error' : 'done';
          activity.tool.result = String(result).slice(0, 16000);
          activity.tool.finishedAt = store.now();

          // Fájlok, amelyeket ez az eszköz létrehozott vagy módosított: a következő kimenő üzenet kártyájaként jelennek meg a chatben.
          try {
            const made = filesFromTool(agent, name, args, result);
            for (const f of made) {
              if (!pendingFiles.some((p) => p.kind === f.kind && p.path === f.path && (p.docId || '') === (f.docId || ''))) pendingFiles.push(f);
              if (activity.tool.view === 'editor' && !activity.tool.docId && f.kind === 'editor') activity.tool.docId = f.docId;
              if (activity.tool.view === 'files' && f.kind !== 'editor' && f.kind !== 'fk') activity.tool.path = f.path;
              if (activity.tool.view === 'fk' && f.kind === 'fk') activity.tool.path = f.path;
            }
            if (name === 'note_create') { const p = JSON.parse(String(result || '')); if (p && p.id) activity.tool.noteId = p.id; }
          } catch (_) { /* ignore */ }

          store.saveConversation(conversation);
          emit('message:updated', { conversationId: conversation.id, message: activity, runId });

          messages.push({ role: 'tool', tool_call_id: tc.id, content: String(result).slice(0, 32000) });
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
        }
        continue;
      }

      const content = (response.content || '').trim() || '(Üres válasz érkezett a modelltől.)';
      const finalMsg = pushAssistant({ content, ...takeUsage() });
      return { text: content, message: finalMsg };
    }

    const limitMsg = pushAssistant({ content: `Elértem a maximális lépésszámot (${MAX_ROUNDS} kör), ezért megállok. A részeredmények az eszközhívásoknál látszanak.` });
    return { text: limitMsg.content, message: limitMsg };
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

  async function runAgentConversation(conversation, runId, signal) {
    const agent = store.getAgent(conversation.ownerId);
    if (!agent) throw new Error('Az ügynök nem található. Lehet, hogy törölted.');
    const compareIds = Array.isArray(conversation.compareAgents) ? conversation.compareAgents.filter((id) => id !== agent.id && store.getAgent(id)) : [];
    const agents = compareIds.length ? [agent, ...compareIds.map((id) => store.getAgent(id))] : [agent];
    let lastResult = null;
    for (const current of agents) {
      if (signal && signal.aborted) break;
      const unread = store.unreadMessageCount(current.id);
      const system = buildSystemPrompt(current);
      const history = buildHistory(conversation, current, { onlyAgentId: compareIds.length ? current.id : null });
      const tools = getToolsForAgent(current, { group: null, allowDelegate: false });
      lastResult = await runLLM({
        agent: current, conversation, runId, system, history, tools, stream: true, signal,
        sendMeta: compareIds.length ? { compare: true } : {}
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

  function startTurn(conversationId) {
    const conversation = store.getConversation(conversationId);
    if (!conversation) return { ok: false, error: 'A beszélgetés nem található.' };
    for (const [rid, info] of active.entries()) {
      if (info.conversationId === conversationId) return { ok: false, error: 'Ebben a beszélgetésben már fut egy válasz. Várd meg, vagy állítsd le.', runId: rid };
    }
    const runId = store.uid('run');
    const controller = new AbortController();
    active.set(runId, { controller, conversationId, startedAt: Date.now() });
    emit('chat:started', { runId, conversationId, ownerType: conversation.ownerType, ownerId: conversation.ownerId });

    (async () => {
      let status = 'done';
      let errorMessage = null;
      try {
        if (conversation.ownerType === 'group') await runGroupConversation(conversation, runId, controller.signal);
        else await runAgentConversation(conversation, runId, controller.signal);
      } catch (err) {
        if (err && (err.name === 'AbortError' || controller.signal.aborted)) {
          status = 'aborted';
          const note = {
            id: store.uid('msg'), role: 'assistant', content: '_(A válasz megszakítva.)_', createdAt: store.now(),
            meta: { aborted: true }
          };
          conversation.messages.push(note);
          store.saveConversation(conversation);
          emit('message:added', { conversationId, message: note, runId });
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
        try { autoTitle(conversation); } catch (_) { /* ignore */ }
        emit('chat:end', { runId, conversationId, status, error: errorMessage });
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

  function stopAll() {
    for (const info of active.values()) {
      try { info.controller.abort(); } catch (_) { /* ignore */ }
    }
  }

  return { startTurn, stopRun, stopAll, activeRuns: active, buildSystemPrompt };
}

module.exports = { createRunner, TOOL_VIEWS, toolView, splitCards };
