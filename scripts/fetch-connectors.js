'use strict';

/**
 * TreeAI Connectors katalógus frissítő és ellenőrző.
 *
 * A scripts/connectors-curated.js kézzel válogatott listájából építi a
 * src/main/connectors.json fájlt, és minden végpontot valódi HTTP-próbával ellenőriz:
 *
 *   1. POST initialize (MCP JSON-RPC 2.0, 2025-06-18 protokoll)
 *   2. 401 + WWW-Authenticate  -> OAuth-felfedezés (RFC 9728 / RFC 8414):
 *        van regisztrációs végpont (DCR) -> auth: 'oauth'            (automatikus bejelentkezés)
 *        nincs regisztráció               -> auth: 'oauth' + manualClient (saját kliens-azonosító kell)
 *   3. 200 -> tools/list próba hitelesítés nélkül:
 *        200 és van benne tools -> auth: 'none'
 *        401                    -> OAuth-felfedezés, ha van metadata, különben auth: 'apikey'
 *   4. Minden más (404, 400, hálózati hiba) -> a végpont nem él, kimarad a katalógusból.
 *
 * Használat:
 *   node scripts/fetch-connectors.js              # teljes újraépítés a kézi listából
 *   node scripts/fetch-connectors.js --verify     # csak a meglévő katalógus állapotának újraellenőrzése
 *   node scripts/fetch-connectors.js --only=gmail,google-docs
 *                                                 # csak a megadott curated bejegyzések újrapróbája,
 *                                                 # a többi bejegyzés változatlanul megmarad
 *   node scripts/fetch-connectors.js --registry   # a hivatalos MCP Registryből is keres új végpontokat
 *   node scripts/fetch-connectors.js --concurrency 8
 */

const fs = require('fs');
const path = require('path');
const { discover } = require('../src/main/mcp-oauth');
const curated = require('./connectors-curated');

const OUT_FILE = path.join(__dirname, '..', 'src', 'main', 'connectors.json');
const REGISTRY_BASE = 'https://registry.modelcontextprotocol.io/v0/servers';
const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'TreeAI', version: '1.0.0' };
const USER_AGENT = 'TreeAI-Connectors/1.0 (+https://treeai-app.web.app)';

// Ezekkel a kifejezésekkel keres a --registry mód a hivatalos MCP Registryben.
const REGISTRY_TERMS = [
  'gmail', 'google workspace', 'calendar', 'slack', 'notion', 'github', 'jira', 'figma', 'stripe', 'shopify',
  'hubspot', 'salesforce', 'linear', 'asana', 'dropbox', 'zoom', 'discord', 'twilio', 'sendgrid', 'airtable',
  'supabase', 'postgres', 'mongodb', 'redis', 'sentry', 'datadog', 'cloudflare', 'vercel', 'netlify', 'aws',
  'azure', 'kubernetes', 'docker', 'analytics', 'search', 'scraping', 'browser', 'translation', 'maps',
  'weather', 'finance', 'invoice', 'crm', 'ticketing', 'documentation', 'database', 'email', 'marketing',
  'project management', 'expense', 'hr', 'legal', 'design', 'video', 'audio', 'social media', 'ecommerce',
  'payments', 'storage', 'monitoring', 'security', 'ai', 'llm', 'research', 'news', 'travel', 'health',
  'education', 'real estate', 'government', 'open data', 'productivity', 'notes', 'tasks', 'spreadsheet',
  'docs', 'pdf', 'images', 'chat', 'sms', 'phone', 'forms', 'surveys', 'recruiting', 'accounting', 'tax',
  'banking', 'crypto', 'transit', 'food', 'shopping', 'reviews', 'ads', 'seo', 'blog', 'cms', 'wiki', 'git',
  'deploy', 'logs', 'metrics', 'errors', 'feature flags', 'identity', 'auth', 'secrets', 'billing',
  'subscriptions', 'support', 'contacts', 'meetings', 'transcription', 'scheduling', 'time tracking',
  'automation', 'workflow', 'sql', 'nosql', 'vector', 'knowledge base', 'memory', 'testing', 'localization',
  'iot', 'smart home', 'fitness', 'music', 'podcast', 'games', 'sports', 'energy', 'logistics',
  'supply chain', 'insurance', 'investing', 'trading', 'portfolio', 'forex', 'stocks', 'weather api',
  'maps api', 'news api', 'web search', 'code search', 'file', 'cloud storage', 'compliance', 'accessibility'
];
/* Magyar kategória becslése a leírás és a név alapján (a Registry-bejegyzéseknél nincs kategória). */
const CATEGORY_RULES = [
  ['kommunikáció', /\b(gmail|mail|emails?|inbox|smtp|imap|slack|chats?|messaging|messages?|sms|whatsapp|telegram|discord|teams|zoom|meetings?|calendar|scheduling|phone|voice|helpdesk|tickets?|transcri\w*|newsletters?|conversations?|video calls?|contacts?)\b/i],
  ['értékesítés és CRM', /\b(crm|sales|leads?|deals?|pipeline|prospects?|outreach|hubspot|salesforce|pipedrive|zoho|opportunit\w*|recruit\w*|candidates?|hiring|jobs?|applicants?|ats)\b/i],
  ['pénzügy', /\b(bank\w*|payments?|invoices?|billing|accounting|expenses?|financ\w*|stripe|paypal|tax|taxes|budget\w*|bookkeeping|payroll|wallets?|crypto\w*|stocks?|trading|invest\w*|portfolio|forex|currenc\w*|refunds?|subscriptions?|revenue|ledger|quickbooks|xero|payouts?|remittance)\b/i],
  ['marketing', /\b(marketing|seo|campaigns?|advertis\w*|ads|social media|instagram|facebook|linkedin|twitter|tiktok|youtube|copywrit\w*|brand\w*|influencers?|mailchimp|klaviyo|growth)\b/i],
  ['média és kreatív', /\b(images?|photos?|videos?|audio|music|design\w*|figma|canva|draw\w*|paint\w*|render\w*|3d|animations?|gifs?|logos?|icons?|fonts?|podcasts?|streaming|media|creative|screenshots?|illustrat\w*|diagrams?|memes?|stickers?)\b/i],
  ['adatbázis és adat', /\b(databases?|sql|postgres\w*|mysql|mongo\w*|redis|sqlite|supabase|firebase|bigquery|snowflake|databricks|data warehouse|datasets?|vectors?|elasticsearch|clickhouse|airtable|spreadsheets?|excel|csv|tables?|nosql)\b/i],
  ['felhő és üzemeltetés', /\b(aws|amazon web services|azure|google cloud|gcp|cloud\w*|servers?|infrastructure|monitoring|observability|incidents?|pagerduty|hosting|storage|buckets?|backups?|dns|domains?|kubernetes|k8s|docker|deploy\w*|vercel|netlify|cloudflare|devops|sre|logs?|metrics?|uptime)\b/i],
  ['fejlesztés', /\b(github|gitlab|git|code|coding|repositor\w*|repos?|pull requests?|issues?|ci\/cd|developers?|sdks?|debug\w*|sentry|bugs?|packages?|npm|terminal|shell|playwright|browser automation|feature flags?|refactor\w*|typescript|python|javascript)\b/i],
  ['AI és kutatás', /\b(ai|llm|llms|prompts?|embeddings?|research\w*|papers?|arxiv|academic|scholar\w*|science|scientific|pubmed|clinical|studies|inference|hugging face|machine learning|rag|generative)\b/i],
  ['analitika', /\b(analytics?|dashboards?|reports?|reporting|insights?|tracking|statistics|stats|charts?|attribution|funnels?|segments?|bi)\b/i],
  ['tudás és dokumentum', /\b(pdfs?|documents?|docx|wiki\w*|knowledge base|confluence|library|libraries|archives?|pars\w*|summar\w*|translat\w*|manuals?|handbooks?|docs|notes?|markdown|ocr|knowledge|glossar\w*|dictionar\w*)\b/i],
  ['vállalat és csapat', /\b(hr|human resources|employees?|team|onboarding|talent|people|org charts?|legal|contracts?|compliance|tasks?|todos?|to-do|project management|planner|reminders?|habits?|time tracking|productivity|workflows?|automation|automat\w*|forms?|surveys?|okrs?|kanban|sprints?)\b/i],
  ['web és kereskedelem', /\b(shops?|shopping|ecommerce|e-commerce|orders?|carts?|checkout|inventory|shipping|delivery|marketplace|amazon|etsy|woocommerce|shopify|retail|food|restaurants?|recipes?|travel|bookings?|hotels?|flights?|events?|real estate|listings?)\b/i]
];
/* Magyar kategória becslése pontozással: minden kategóriában a különböző találatok száma dönt. */
function guessCategory(text) {
  const t = String(text || '');
  let best = 'egyéb';
  let bestScore = 0;
  for (const [cat, re] of CATEGORY_RULES) {
    const m = t.match(new RegExp(re.source, 'gi'));
    const score = m ? new Set(m.map((x) => x.toLowerCase())).size : 0;
    if (score > bestScore) { best = cat; bestScore = score; }
  }
  return best;
}

function parseArgs(argv) {
  const args = { verify: false, registry: false, recategorize: false, concurrency: 8, only: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--verify') args.verify = true;
    else if (a === '--registry') args.registry = true;
    else if (a === '--recategorize') args.recategorize = true;
    else if (a === '--only' || a.startsWith('--only=')) {
      const raw = a.startsWith('--only=') ? a.slice('--only='.length) : argv[++i] || '';
      args.only = raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
    else if (a === '--concurrency') args.concurrency = Math.max(1, Math.min(32, parseInt(argv[++i], 10) || 8));
  }
  return args;
}

function log(...parts) { console.log(...parts); }

async function postJson(url, body, extraHeaders = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'user-agent': USER_AGENT,
        ...extraHeaders
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    let text = '';
    try { text = (await res.text()).slice(0, 60000); } catch (_) { /* üres törzs */ }
    return { status: res.status, headers: res.headers, text };
  } catch (err) {
    return { status: 0, headers: new Headers(), text: '', error: (err && (err.name || err.message)) || 'ERR' };
  } finally {
    clearTimeout(timer);
  }
}

function hasJsonRpcResult(text) {
  if (!text) return false;
  if (/<!doctype html|<html/i.test(text)) return false;
  return /"result"\s*:/.test(text) || /"jsonrpc"\s*:\s*"2\.0"/.test(text);
}

const AUTH_TEXT_RE = /authentication credential|not authenticated|unauthori[sz]ed|invalid[_ ]token|missing (api key|access token|authorization)|api key (is )?required|requires an api key|no api key/i;

function firstToolName(text) {
  const raw = String(text || '');
  const tryParse = (str) => { try { const j = JSON.parse(str); const t = j && j.result && Array.isArray(j.result.tools) ? j.result.tools : null; return t && t[0] ? String(t[0].name || '') : ''; } catch (_) { return ''; } };
  let name = tryParse(raw.trim());
  if (!name) {
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^data:\s*(\{.*\})\s*$/);
      if (m) { name = tryParse(m[1]); if (name) break; }
    }
  }
  if (!name) {
    const m = raw.match(/"tools"\s*:\s*\[\s*\{.{0,40000}?"name"\s*:\s*"([^"]+)"/s);
    if (m) name = m[1];
  }
  return name;
}

async function probeEndpoint(url) {
  const init = await postJson(url, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO }
  });
  const wwwAuth = init.headers.get('www-authenticate') || '';
  const out = { http: init.status, wwwAuth, reachable: false, auth: 'none', manualClient: false, issuer: '', dcr: false, error: '', scopes: [] };
  if (init.status === 401) {
    out.reachable = true;
    out.auth = 'oauth';
    if (!(await fillOAuth(out, url, wwwAuth))) { out.auth = 'apikey'; out.manualClient = false; out.oauthError = ''; out.oauthNote = 'API-kulcs szükséges (a szerver nem hirdet OAuth-bejelentkezést)'; }
    return out;
  }
  if (init.status === 200 && hasJsonRpcResult(init.text)) {
    out.reachable = true;
    // tools/list próba hitelesítés nélkül: kiderül, kell-e kulcs vagy bejelentkezés.
    const sid = init.headers.get('mcp-session-id');
    const extra = { 'mcp-protocol-version': PROTOCOL_VERSION };
    if (sid) extra['mcp-session-id'] = sid;
    const tl = await postJson(url, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, extra);
    if (tl.status === 200 && /"tools"\s*:/.test(tl.text)) {
      // Valódi eszközhívás egy nem létező névvel nem árul el semmit, ezért az első valódi eszközt hívjuk üres argumentumokkal:
      // ha a szerver hitelesítést kér (HTTP 401 vagy "authentication credential" szöveg), akkor OAuth vagy API-kulcs kell.
      const first = firstToolName(tl.text);
      if (!first) {
        // Üres eszközlista (pl. a Google Meet és Keep végpontja): hitelesítés nélkül semmit nem ad ki,
        // de a védett erőforrás metadata-ja (RFC 9728) elérhető és megmondja az OAuth-scope-okat.
        if (await fillOAuth(out, url, tl.headers.get('www-authenticate') || '')) { out.auth = 'oauth'; return out; }
        out.auth = 'none';
        out.oauthError = '';
        out.oauthNote = '';
        out.issuer = '';
        out.scopes = [];
        out.dcr = false;
        out.manualClient = false;
        return out;
      }
      {
        const call = await postJson(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: first, arguments: {} } }, extra);
        if (call.status === 401 || AUTH_TEXT_RE.test(call.text)) {
          if (await fillOAuth(out, url, call.headers.get('www-authenticate') || '')) { out.auth = 'oauth'; return out; }
          out.auth = 'apikey';
          out.oauthError = '';
          out.oauthNote = 'API-kulcs szükséges (a szerver nem hirdet OAuth-bejelentkezést)';
          return out;
        }
      }
      out.auth = 'none';
      return out;
    }
    if (tl.status === 401) {
      const www2 = tl.headers.get('www-authenticate') || '';
      if (await fillOAuth(out, url, www2)) { out.auth = 'oauth'; return out; }
      out.auth = 'apikey';
      out.oauthError = '';
      out.oauthNote = 'API-kulcs szükséges (a szerver nem hirdet OAuth-bejelentkezést)';
      return out;
    }
    // 200, de nincs tools (pl. hiba a válaszban) vagy más státusz: kulcsos szolgáltatás.
    out.auth = 'apikey';
    return out;
  }
  out.http = init.status || 0;
  out.error = init.error || `HTTP ${init.status}`;
  return out;
}

async function fillOAuth(out, url, wwwAuth = '') {
  try {
    const d = await discover(url);
    const meta = d.metadata || {};
    out.issuer = d.issuer || '';
    out.dcr = !!meta.registration_endpoint;
    out.manualClient = !out.dcr;
    out.scopes = (d.scopesSupported || []).slice(0, 12);
    return true;
  } catch (err) {
    // A Google Cloud végpontok (gmailmcp, drivemcp, *.googleapis.com) standard Google OAuthot használnak,
    // saját (ingyenes) Google Cloud OAuth kliens-azonosítóval; ezt nem hirdetik metadata végponttal.
    try {
      const host = new URL(url).hostname;
      if (/(^|\.)googleapis\.com$/.test(host)) {
        out.issuer = 'https://accounts.google.com';
        out.dcr = false;
        out.manualClient = true;
        out.scopes = [];
        out.oauthNote = 'Google OAuth kliens-azonosító szükséges (Google Cloud Console, ingyenes)';
        return true;
      }
    } catch (_) { /* nem URL */ }
    out.dcr = false;
    out.manualClient = false;
    out.oauthError = err && err.message ? err.message : String(err);
    return false;
  }
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function buildEntry(item, probe) {
  const entry = {
    id: item.key,
    name: item.title,
    title: item.title,
    description: item.description,
    category: item.category,
    url: item.url,
    transport: 'http',
    auth: probe.auth,
    manualClient: probe.auth === 'oauth' ? !!probe.manualClient : false,
    website: item.website || '',
    featured: !!item.featured,
    source: item.source || 'curated',
    status: {
      http: probe.http,
      reachable: !!probe.reachable,
      oauth: probe.auth === 'oauth',
      dcr: probe.auth === 'oauth' ? !!probe.dcr : false,
      checkedAt: new Date().toISOString()
    }
  };
  if (item.family) entry.family = String(item.family);
  if (probe.auth === 'oauth' && probe.issuer) {
    entry.oauth = { issuer: probe.issuer, scopes: probe.scopes || [] };
    if (Array.isArray(item.scopes) && item.scopes.length) entry.oauth.requestScopes = item.scopes.slice();
  }
  if (probe.oauthError) entry.status.oauthError = String(probe.oauthError).slice(0, 200);
  if (probe.oauthNote) entry.status.oauthNote = String(probe.oauthNote).slice(0, 200);
  return entry;
}

/* A kézi listából származó gyűjtemény (family), kért scope-ok és kiemelés rávitele egy meglévő bejegyzésre. */
function applyCuratedMeta(entry, item) {
  if (!entry || !item) return entry;
  if (item.family) entry.family = String(item.family);
  entry.featured = !!item.featured;
  if (Array.isArray(item.scopes) && item.scopes.length && entry.oauth) entry.oauth.requestScopes = item.scopes.slice();
  return entry;
}

function summarize(connectors) {
  const stats = {
    total: connectors.length,
    oauth: 0, dcr: 0, manualClient: 0, apikey: 0, none: 0, featured: 0, categories: {}, families: {}
  };
  for (const c of connectors) {
    if (c.auth === 'oauth') { stats.oauth++; if (c.status && c.status.dcr) stats.dcr++; if (c.manualClient) stats.manualClient++; }
    else if (c.auth === 'apikey') stats.apikey++;
    else stats.none++;
    if (c.featured) stats.featured++;
    stats.categories[c.category] = (stats.categories[c.category] || 0) + 1;
    if (c.family) stats.families[c.family] = (stats.families[c.family] || 0) + 1;
  }
  return stats;
}

function writeCatalog(connectors) {
  const stats = summarize(connectors);
  const doc = {
    version: 2,
    generatedAt: new Date().toISOString(),
    source: 'TreeAI Connectors – kézi válogatás + HTTP-ellenőrzés (MCP initialize / OAuth metadata)',
    count: connectors.length,
    stats,
    categories: curated.CATEGORIES.filter((c) => stats.categories[c]),
    families: stats.families,
    connectors
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(doc, null, 1) + '\n', 'utf8');
  return doc;
}

/* A meglévő katalógus kategóriáinak újraszámolása hálózati próba nélkül (a Registry-bejegyzéseknél
   a kategória becsült érték, ezért a szabályok javításakor elég ezt lefuttatni: --recategorize). */
function recategorizeCatalog() {
  const doc = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
  let changed = 0;
  for (const c of doc.connectors) {
    if (c.source !== 'registry') continue;
    const cat = guessCategory(`${c.name || ''} ${c.title || ''} ${c.description || ''}`);
    if (cat !== c.category) { c.category = cat; changed++; }
  }
  doc.connectors.sort((a, b) => (Number(b.featured) - Number(a.featured)) || a.name.localeCompare(b.name, 'hu'));
  const fresh = writeCatalog(doc.connectors);
  log(`Kategóriák újraszámolva: ${changed} bejegyzés változott.`);
  log(`  Kategóriák: ${Object.entries(fresh.stats.categories).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return fresh;
}

async function registryCandidates(existingUrls, existingNames) {
  const found = new Map();
  for (const term of REGISTRY_TERMS) {
    try {
      const url = `${REGISTRY_BASE}?limit=100&version=latest&search=${encodeURIComponent(term)}`;
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) continue;
      const json = await res.json();
      for (const it of (json.servers || [])) {
        const s = it.server || {};
        const meta = (it._meta && it._meta['io.modelcontextprotocol.registry/official']) || {};
        if (meta.status && meta.status !== 'active') continue;
        const remote = (s.remotes || []).find((r) => r.type === 'streamable-http' && r.url);
        if (!remote) continue;
        const u = remote.url;
        const nm = String(s.name || '').toLowerCase();
        if (existingUrls.has(u) || existingNames.has(nm)) continue;
        if (/^(io\.github\.|app\.vercel\.|com\.github\.)/.test(nm)) continue;
        if (!s.title || !s.websiteUrl) continue;
        if (found.has(u)) continue;
        found.set(u, {
          key: nm.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60),
          title: String(s.title).slice(0, 60),
          category: guessCategory(`${s.title} ${s.description || ''} ${s.name || ''}`),
          url: u,
          website: s.websiteUrl,
          description: `Hivatalos MCP Registry-bejegyzés (angol leírás): ${String(s.description || '').replace(/\s+/g, ' ').trim().slice(0, 220)}`,
          featured: false,
          source: 'registry'
        });
      }
    } catch (_) { /* egy keresés hibája nem állítja meg az építést */ }
  }
  return [...found.values()];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.recategorize) {
    recategorizeCatalog();
    return;
  }
  let base = [];
  let existing = null;
  const curatedMap = new Map(curated.ITEMS.map((it) => [it.key, it]));
  if (args.only.length) {
    if (!fs.existsSync(OUT_FILE)) throw new Error(`A --only módhoz kell a meglévő katalógus: ${OUT_FILE}`);
    const unknown = args.only.filter((k) => !curatedMap.has(k));
    if (unknown.length) throw new Error(`Ismeretlen curated kulcs a --only listában: ${unknown.join(', ')}`);
    existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
    base = args.only.map((k) => ({ ...curatedMap.get(k), source: 'curated' }));
  } else if (args.verify && fs.existsSync(OUT_FILE)) {
    existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
    base = existing.connectors.map((c) => {
      const cur = curatedMap.get(c.id);
      return {
        key: c.id, title: c.name, category: c.category, url: c.url, website: c.website,
        description: c.description, featured: c.featured, source: c.source,
        family: (cur && cur.family) || c.family || '',
        scopes: (cur && cur.scopes) || (c.oauth && c.oauth.requestScopes) || []
      };
    });
  } else {
    base = curated.ITEMS;
  }

  log(`Connectors katalógus építése – ${base.length} jelölt, párhuzamosan ${args.concurrency} próba...`);
  const probes = await mapPool(base, args.concurrency, async (item) => {
    let p = await probeEndpoint(item.url);
    if (!p.reachable && p.http === 0) p = await probeEndpoint(item.url); // egyszeri újrapróba hálózati hibánál
    return { item, probe: p };
  });

  let entries = [];
  const dead = [];
  for (const { item, probe } of probes) {
    if (!probe.reachable) { dead.push({ id: item.key, url: item.url, http: probe.http, error: probe.error }); continue; }
    entries.push(buildEntry(item, probe));
  }

  if (args.registry) {
    const haveUrls = new Set(entries.map((e) => e.url));
    const haveNames = new Set(entries.map((e) => String(e.id).toLowerCase()));
    log('MCP Registry keresés (élő végpontok keresése újabb katalógusbejegyzésekhez)...');
    const cands = await registryCandidates(haveUrls, haveNames);
    log(`  ${cands.length} új jelölt a registryből, próba...`);
    const extra = await mapPool(cands, args.concurrency, async (item) => ({ item, probe: await probeEndpoint(item.url) }));
    let added = 0;
    for (const { item, probe } of extra) {
      if (!probe.reachable) continue;
      if (entries.some((e) => e.url === item.url)) continue;
      entries.push(buildEntry(item, probe));
      added++;
    }
    log(`  ${added} élő registry-bejegyzés került be.`);
  }

  if (args.only.length) {
    // A célzott frissítés csak a megadott bejegyzéseket cseréli; a többi (registry-s és kézi) bejegyzés
    // változatlanul megmarad, de a kézi lista gyűjtemény/scope/kiemelés mezőit minden curated bejegyzésre ráírjuk.
    const wanted = new Set(args.only);
    const merged = [];
    for (const c of existing.connectors) {
      if (wanted.has(c.id)) continue;
      const cur = curatedMap.get(c.id);
      merged.push(cur ? applyCuratedMeta(c, cur) : c);
    }
    for (const e of entries) {
      const cur = curatedMap.get(e.id);
      merged.push(cur ? applyCuratedMeta(e, cur) : e);
    }
    for (const d of dead) {
      const old = existing.connectors.find((c) => c.id === d.id);
      if (old) merged.push(old);
    }
    entries = merged;
  }

  entries.sort((a, b) => (Number(b.featured) - Number(a.featured)) || a.name.localeCompare(b.name, 'hu'));
  const doc = writeCatalog(entries);

  log('');
  log(`Kész: ${OUT_FILE}`);
  log(`  Összes connector: ${doc.stats.total}`);
  log(`  OAuth: ${doc.stats.oauth} (ebből automatikus DCR: ${doc.stats.dcr}, saját kliens-azonosító kell: ${doc.stats.manualClient})`);
  log(`  API-kulcs: ${doc.stats.apikey}`);
  log(`  Hitelesítés nélkül használható: ${doc.stats.none}`);
  log(`  Kiemelt: ${doc.stats.featured}`);
  log(`  Kategóriák: ${Object.entries(doc.stats.categories).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (Object.keys(doc.stats.families || {}).length) {
    log(`  Gyűjtemények: ${Object.entries(doc.stats.families).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }
  if (dead.length) {
    log(`  Kihagyott (nem elérhető) végpont: ${dead.length}`);
    for (const d of dead) log(`    - ${d.id} (${d.url}) -> ${d.error}`);
  }
}

if (require.main === module) {
  main().catch((err) => { console.error('Hiba a katalógus építése közben:', err); process.exit(1); });
}

module.exports = { probeEndpoint, buildEntry, summarize, guessCategory };
