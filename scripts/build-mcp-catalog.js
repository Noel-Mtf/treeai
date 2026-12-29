'use strict';
/*
 * TreeAI – MCP katalógus építő
 * A hivatalos MCP Registry (registry.modelcontextprotocol.io) listájából válogat
 * valódi, létező szervereket, és előre kitöltött, egy kattintással hozzáadható
 * bejegyzéseket készít belőlük: src/main/mcp-catalog.json
 *
 * Futtatás: node scripts/build-mcp-catalog.js
 */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'src', 'main', 'mcp-catalog.json');
const BASE = process.env.MCP_REGISTRY || 'https://registry.modelcontextprotocol.io/v0/servers';

const KEYWORDS = [
  'playwright', 'browser', 'filesystem', 'memory', 'fetch', 'time', 'sqlite', 'postgres', 'mysql', 'mongodb', 'redis', 'supabase', 'neon',
  'github', 'gitlab', 'bitbucket', 'git', 'jira', 'atlassian', 'linear', 'notion', 'slack', 'discord', 'telegram', 'gmail', 'email', 'outlook',
  'google', 'drive', 'calendar', 'sheets', 'docs', 'excel', 'office', 'dropbox', 'box', 'sharepoint', 'teams', 'zoom', 'whatsapp',
  'cloudflare', 'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'vercel', 'netlify', 'heroku', 'railway', 'terraform', 'pulumi',
  'sentry', 'datadog', 'grafana', 'prometheus', 'elasticsearch', 'snowflake', 'bigquery', 'clickhouse', 'airtable', 'nocodb', 'baserow',
  'stripe', 'paypal', 'shopify', 'square', 'plaid', 'quickbooks', 'xero', 'invoice', 'finance', 'crypto', 'wallet',
  'figma', 'canva', 'image', 'video', 'youtube', 'spotify', 'transcribe', 'audio', 'unsplash', 'design',
  'search', 'wikipedia', 'arxiv', 'scholar', 'tavily', 'exa', 'perplexity', 'brave', 'serp', 'web', 'crawler', 'scraper',
  'openai', 'anthropic', 'gemini', 'huggingface', 'llm', 'embedding', 'vector', 'pinecone', 'qdrant', 'weaviate', 'chroma', 'rag',
  'trello', 'asana', 'monday', 'clickup', 'todoist', 'task', 'calendar', 'notes', 'obsidian', 'wiki', 'confluence', 'readwise',
  'zapier', 'make', 'n8n', 'twilio', 'sms', 'sendgrid', 'resend', 'hubspot', 'salesforce', 'intercom', 'zendesk', 'crm', 'marketing',
  'weather', 'map', 'maps', 'geo', 'travel', 'flight', 'news', 'rss', 'pdf', 'ocr', 'document', 'translate', 'language',
  'security', 'vulnerability', 'pentest', 'backup', 'storage', 's3', 'dns', 'domain', 'analytics', 'database', 'sql', 'data'
];

const CURATED = [
  { label: 'Playwright (Microsoft)', names: ['io.github.microsoft/playwright-mcp'], verified: true, note: 'Böngészőautomatizálás: navigálás, kattintás, gépelés, képernyőkép. Alapértelmezett MCP.' },
  { label: 'Cloudflare', names: ['com.cloudflare.mcp/mcp'] },
  { label: 'Supabase', names: ['com.supabase/mcp'] },
  { label: 'Notion', names: ['com.notion/mcp'] },
  { label: 'Atlassian (Jira, Confluence)', names: ['com.atlassian/atlassian-mcp-server'] },
  { label: 'GitHub', names: ['io.github.github/github-mcp-server'] },
  { label: 'Figma', names: ['com.figma.mcp/mcp'] },
  { label: 'Linear', names: ['app.linear/linear'] },
  { label: 'Stripe', names: ['com.stripe/mcp'] },
  { label: 'Neon (Postgres)', names: ['com.neon/mcp'] }
];
// Népszerű referencia-szerverek, amelyek npm csomagként érhetők el (a Registry nem mindegyiket listázza).
const MANUAL = [
  { id: 'manual/filesystem', name: 'modelcontextprotocol/filesystem', title: 'Fájlrendszer', description: 'Fájlok és mappák olvasása, írása, keresése a megadott mappákban.', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@latest', '{{MAPPÁK}}'], env: [], category: 'helyi eszközök', curated: true, source: 'manual', placeholders: [{ name: 'MAPPÁK', label: 'Engedélyezett mappák', required: true, hint: 'Soronként egy mappa útvonala, pl. C:\\TreeAI-Data' }], verified: true, note: 'Add meg, mely mappákhoz férhet hozzá a szerver (soronként egy útvonal, pl. C:\\TreeAI-Data). Kipróbálva ebben az appban (18 eszköz).' },
  { id: 'manual/github', name: 'github/github-mcp-server', title: 'GitHub', description: 'A GitHub hivatalos MCP szervere: repók, issue-k, pull requestek, kód keresése (Docker szükséges).', transport: 'stdio', command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server'], env: [{ name: 'GITHUB_PERSONAL_ACCESS_TOKEN', description: 'GitHub személyes hozzáférési token (repo, read:org jogokkal)', required: true, secret: true }], category: 'fejlesztés', curated: true, source: 'manual', note: 'Docker szükséges. Token helyett a GitHub beépített „remote” végpontja is használható kézi MCP-ként: https://api.githubcopilot.com/mcp/ (Authorization: Bearer <token>).' },
  { id: 'manual/memory', name: 'modelcontextprotocol/memory', title: 'Memória (tudásgráf)', description: 'Tartós tudásgráf-memória az ügynök számára.', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory@latest'], env: [], category: 'keresés és tudás', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (9 eszköz).' },
  { id: 'manual/sequential-thinking', name: 'modelcontextprotocol/sequential-thinking', title: 'Lépésenkénti gondolkodás', description: 'Strukturált, lépésenkénti problémamegoldó napló.', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking@latest'], env: [], category: 'AI és adat', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (1 eszköz).' },
  { id: 'manual/everything', name: 'modelcontextprotocol/everything', title: 'Everything (MCP teszt)', description: 'A hivatalos MCP teszt-szerver: eszközök, erőforrások, promptok kipróbálásához.', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything@latest'], env: [], category: 'fejlesztés', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (16 eszköz).' },
  { id: 'manual/context7', name: 'upstash/context7', title: 'Context7 (dokumentáció kereső)', description: 'Naprakész könyvtár- és keretrendszer-dokumentáció keresése és olvasása (Upstash Context7). API-kulcs nélkül is működik, kulccsal nagyobb lekérdezési keret.', transport: 'stdio', command: 'npx', args: ['-y', '@upstash/context7-mcp@latest'], env: [{ name: 'CONTEXT7_API_KEY', description: 'Context7 API kulcs (opcionális, nagyobb lekérdezési keret)', required: false, secret: true }], category: 'keresés és tudás', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (2 eszköz: könyvtár-azonosítás és dokumentáció lekérdezés). API-kulcs nélkül is működik.' },
  { id: 'manual/chrome-devtools', name: 'ChromeDevTools/chrome-devtools-mcp', title: 'Chrome DevTools', description: 'Chrome böngésző vezérlése és hibakeresése: navigálás, kattintás, hálózat, konzol, teljesítmény, képernyőkép. Chrome szükséges a gépen.', transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'], env: [], category: 'AI és adat', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (38 eszköz). A böngésző vezérléséhez a gépen telepített Chrome kell; eszközlistája Chrome nélkül is betölt.' },
  { id: 'manual/wikipedia', name: 'wikipedia-mcp', title: 'Wikipédia', description: 'Wikipédia-keresés és szócikkek olvasása több nyelven, API-kulcs nélkül.', transport: 'stdio', command: 'npx', args: ['-y', 'wikipedia-mcp@latest'], env: [], category: 'keresés és tudás', curated: true, source: 'manual', verified: true, note: 'Kipróbálva ebben az appban (2 eszköz: keresés és szócikk-olvasás). API-kulcs nem kell.' }
];

const CATEGORY_RULES = [
  ['fejlesztés', /git|code|dev|build|deploy|vercel|netlify|docker|kubernetes|npm|sdk|ide|debug|test|ci\b|terraform|pulumi|package|repo|pull request|issue|github|gitlab|bitbucket/i],
  ['kommunikáció', /slack|discord|telegram|whatsapp|mail|gmail|outlook|message|chat|sms|teams|zoom|meeting|calendar|invite|newsletter|intercom|twilio|sendgrid|resend|email/i],
  ['adatbázis', /sql|postgres|mysql|mongo|redis|supabase|database|sqlite|clickhouse|snowflake|bigquery|elastic|neo4j|prisma|drizzle|airtable|nocodb|baserow|data warehouse/i],
  ['felhő és infrastruktúra', /aws|azure|gcp|google cloud|cloudflare|docker|kubernetes|server|hosting|dns|storage|s3|bucket|deploy|monitoring|sentry|datadog|grafana|prometheus|railway|heroku/i],
  ['keresés és tudás', /search|wiki|notion|confluence|obsidian|knowledge|docs|documentation|rag|vector|embedding|memory|research|scholar|arxiv|wikipedia|readwise/i],
  ['pénzügy', /stripe|paypal|payment|invoice|billing|bank|finance|accounting|quickbooks|xero|shopify|commerce|revenue|tax|plaid|square|crypto|wallet/i],
  ['produktivitás', /task|todo|project|trello|asana|monday|clickup|linear|jira|calendar|note|planner|habit|time|focus|workspace|todoist/i],
  ['média és tartalom', /image|video|audio|music|photo|design|figma|canva|youtube|podcast|transcrib|speech|tts|stock|unsplash|spotify/i],
  ['AI és adat', /ai\b|llm|openai|anthropic|gemini|model|prompt|agent|dataset|crawler|scrap|browser|playwright|puppeteer|automation|huggingface|pinecone|qdrant|weaviate|chroma|perplexity|tavily|exa/i],
  ['helyi eszközök', /file|system|shell|terminal|clipboard|screen|desktop|local|os\b|process|time|date|weather|map|geo|pdf|ocr/i]
];

function categoryFor(text) {
  for (const [name, re] of CATEGORY_RULES) if (re.test(text)) return name;
  return 'egyéb';
}

async function search(q) {
  const url = `${BASE}?limit=100&search=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) return [];
  const j = await res.json();
  return j.servers || [];
}

function envFrom(pkg) {
  const out = [];
  for (const e of pkg.environmentVariables || []) {
    if (!e || !e.name) continue;
    out.push({ name: e.name, description: String(e.description || '').slice(0, 160), required: !!e.isRequired, secret: e.isSecret !== false });
  }
  return out;
}

function toEntry(server, meta) {
  const name = String(server.name || '');
  const title = String(server.title || name.split('/').pop() || name).slice(0, 70);
  const description = String(server.description || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  const pkgs = Array.isArray(server.packages) ? server.packages : [];
  const npm = pkgs.find((p) => p && p.registryType === 'npm' && p.identifier);
  const oci = pkgs.find((p) => p && p.registryType === 'oci' && p.identifier);
  const remote = (Array.isArray(server.remotes) ? server.remotes : []).find((r) => r && r.url);
  const entry = { id: name, name, title, description, version: String(server.version || '') };
  if (npm) {
    entry.transport = 'stdio';
    entry.command = 'npx';
    const ident = String(npm.identifier);
    entry.args = ['-y', /@/.test(ident.slice(1)) ? ident : `${ident}@latest`, ...((npm.packageArguments || []).filter((a) => a && a.value).map((a) => String(a.value)))];
    entry.env = envFrom(npm);
  } else if (oci) {
    entry.transport = 'stdio';
    entry.command = 'docker';
    const envNames = envFrom(oci).map((e) => e.name);
    entry.args = ['run', '-i', '--rm', ...envNames.flatMap((n) => ['-e', n]), String(oci.identifier)];
    entry.env = envFrom(oci);
    entry.note = 'Docker szükséges.';
  } else if (remote) {
    entry.transport = 'http';
    entry.url = String(remote.url);
    entry.headers = (remote.headers || []).filter((h) => h && h.name).map((h) => ({ name: h.name, description: String(h.description || '').slice(0, 140), secret: true }));
  } else {
    return null;
  }
  entry.website = String(server.websiteUrl || '');
  entry.source = 'registry';
  entry.category = categoryFor(`${name} ${title} ${description}`);
  entry.updatedAt = meta && meta.updatedAt ? String(meta.updatedAt).slice(0, 10) : '';
  return entry;
}

(async () => {
  const byId = new Map();
  let qi = 0;
  const workers = Array.from({ length: 6 }, async () => {
    while (qi < KEYWORDS.length) {
      const q = KEYWORDS[qi++];
      try {
        const list = await search(q);
        for (const item of list) {
          if (!item || !item.server) continue;
          const official = item._meta && item._meta['io.modelcontextprotocol.registry/official'];
          if (official && official.isLatest === false) continue;
          const e = toEntry(item.server, official);
          if (e && e.description && !byId.has(e.id)) byId.set(e.id, e);
        }
      } catch (err) { process.stderr.write(`hiba (${q}): ${err.message}\n`); }
    }
  });
  await Promise.all(workers);
  const all = [...byId.values()];
  process.stderr.write(`Összegyűjtve: ${all.length} szerver\n`);

  const used = new Set();
  const curated = [];
  for (const c of CURATED) {
    let hit = null;
    if (c.names) hit = all.find((e) => c.names.includes(e.id));
    if (!hit && c.re) hit = all.find((e) => c.re.test(e.id));
    if (!hit) { process.stderr.write(`hiányzik: ${c.label}\n`); continue; }
    used.add(hit.id);
    curated.push({ ...hit, title: c.label, curated: true, verified: !!c.verified, note: c.note || hit.note || '' });
  }
  const rest = all.filter((e) => !used.has(e.id))
    .map((e) => ({ e, score: (e.transport === 'stdio' ? 3 : 2) + (e.title && e.title !== e.id ? 1 : 0) + Math.min(3, Math.floor(e.description.length / 60)) + ((e.env || []).length <= 4 ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id))
    .map((x) => x.e);
  const perCat = new Map();
  const chosen = [];
  for (const e of rest) {
    const n = perCat.get(e.category) || 0;
    if (n >= 30) continue;
    perCat.set(e.category, n + 1);
    chosen.push(e);
    if (curated.length + MANUAL.length + chosen.length >= 300) break;
  }
  const catalog = {
    generatedAt: new Date().toISOString(),
    source: 'registry.modelcontextprotocol.io',
    note: 'A bejegyzések a hivatalos MCP Registryből és kézi válogatásból származnak. A „Kész” állapotúakat ez az app ténylegesen elindította és csatlakozott hozzájuk (lásd mcp-catalog-verified.json); a többit a katalógus valós állapota szerint jelöljük (kulcs kell, Docker kell, távoli – OAuth/kulcs, nem ellenőrzött).',
    entries: [...curated, ...MANUAL, ...chosen]
  };
  fs.writeFileSync(OUT, JSON.stringify(catalog, null, 1), 'utf8');
  process.stderr.write(`Kész: ${catalog.entries.length} bejegyzés (${curated.length} kiemelt) → ${OUT}\n`);
})().catch((err) => { console.error(err); process.exit(1); });
