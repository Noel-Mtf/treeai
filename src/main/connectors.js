'use strict';

/**
 * TreeAI Connectors – távoli (HTTP) MCP-alkalmazások katalógusa.
 *
 * A katalógus a src/main/connectors.json fájlból jön, amelyet a
 * scripts/fetch-connectors.js épít a scripts/connectors-curated.js kézi listájából,
 * valódi HTTP-próbával (initialize + OAuth metadata). Minden bejegyzés olyan külső
 * alkalmazás, amelynek van nyilvános távoli MCP-végpontja: a felhasználónak csak
 * csatlakoznia kell, majd bejelentkezni a szolgáltató saját oldalán (OAuth 2.1),
 * vagy – ha a szerver API-kulcsot kér – megadni a kulcsot.
 *
 * Hitelesítési módok:
 *   'oauth'  – OAuth 2.1 bejelentkezés böngészőben; DCR (dinamikus kliensregisztráció)
 *              vagy saját kliens-azonosító (manualClient: true) szükséges
 *   'apikey' – a szerver API-kulcsot kér (a Beállításokban megadható)
 *   'none'   – hitelesítés nélkül használható (opcionális kulccsal bővíthető)
 *
 * Gyűjtemény (family): több bejegyzés közös név alá sorolása (pl. „Google Workspace”).
 * A kereső a family mezőre is keres, és a list() family szűrőt is elfogad.
 *
 * Beépített kliens (builtinClient): ha egy OAuth-os bejegyzés a Google hivatalos végpontja
 * (manualClient: true, *.googleapis.com), a TreeAI a saját, buildbe épített Google
 * OAuth kliensével tud bejelentkezni – ha az megvan (GOOGLE_MCP_CLIENT_ID/SECRET).
 */

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'connectors.json');
let cache = null;

/* Melyik beépített OAuth klienssel tud bejelentkezni a bejegyzés (jelenleg csak a Google). */
function builtinClientOf(raw) {
  if (!raw || raw.auth !== 'oauth' || !raw.manualClient) return '';
  let host = '';
  try { host = new URL(String(raw.url || '')).hostname.toLowerCase(); } catch (_) { return ''; }
  if (/(^|\.)googleapis\.com$/.test(host)) return 'google';
  return '';
}

function normalizeEntry(raw) {
  if (!raw || !raw.id || !raw.url) return null;
  const auth = ['oauth', 'apikey', 'none'].includes(raw.auth) ? raw.auth : 'none';
  const status = raw.status && typeof raw.status === 'object' ? raw.status : {};
  return {
    id: String(raw.id),
    name: String(raw.name || raw.title || raw.id),
    title: String(raw.title || raw.name || raw.id),
    description: String(raw.description || ''),
    category: String(raw.category || 'egyéb'),
    url: String(raw.url),
    transport: raw.transport || 'http',
    auth,
    manualClient: !!raw.manualClient,
    family: String(raw.family || ''),
    oauth: raw.oauth && raw.oauth.issuer ? {
      issuer: String(raw.oauth.issuer),
      scopes: Array.isArray(raw.oauth.scopes) ? raw.oauth.scopes : [],
      requestScopes: Array.isArray(raw.oauth.requestScopes) ? raw.oauth.requestScopes.slice() : []
    } : null,
    builtinClient: builtinClientOf(raw),
    website: String(raw.website || ''),
    featured: !!raw.featured,
    source: raw.source || 'curated',
    status: {
      http: Number(status.http) || 0,
      reachable: status.reachable !== false,
      oauth: auth === 'oauth',
      dcr: auth === 'oauth' ? !!status.dcr : false,
      checkedAt: status.checkedAt || '',
      oauthError: status.oauthError || ''
    }
  };
}

function load(force = false) {
  if (cache && !force) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    const list = (raw.connectors || []).map(normalizeEntry).filter(Boolean);
    cache = {
      generatedAt: raw.generatedAt || '',
      categories: Array.isArray(raw.categories) ? raw.categories.slice() : [],
      families: Array.isArray(raw.families) ? raw.families.slice() : Object.keys(raw.families || {}),
      connectors: list
    };
  } catch (err) {
    console.error('[connectors] a katalógus nem olvasható:', err.message);
    cache = { generatedAt: '', categories: [], families: [], connectors: [] };
  }
  return cache;
}

function norm(s) {
  return String(s || '').toLocaleLowerCase('hu-HU').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function scoreOf(c, q) {
  if (!q) return 0;
  const name = norm(c.name);
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  if (name.includes(q)) return 60;
  if (norm(c.id).includes(q)) return 40;
  if (c.family && norm(c.family).includes(q)) return 50;
  if (norm(c.category).includes(q)) return 30;
  if (norm(c.description).includes(q)) return 20;
  if (norm(c.url).includes(q)) return 10;
  return 0;
}

function list({ query = '', category = '', family = '', featuredOnly = false, auth = '', limit = 0 } = {}) {
  const data = load();
  const q = norm(String(query || '').trim());
  let items = data.connectors.filter((c) => c.status.reachable !== false);
  if (category) items = items.filter((c) => c.category === category);
  if (family) items = items.filter((c) => norm(c.family) === norm(family));
  if (featuredOnly) items = items.filter((c) => c.featured);
  if (auth) items = items.filter((c) => c.auth === auth);
  if (q) {
    const scored = [];
    for (const c of items) {
      const s = scoreOf(c, q);
      if (s > 0) scored.push({ c, s });
    }
    scored.sort((a, b) => (b.s - a.s) || (Number(b.c.featured) - Number(a.c.featured)) || a.c.name.localeCompare(b.c.name, 'hu'));
    items = scored.map((x) => x.c);
  } else {
    items.sort((a, b) => (Number(b.featured) - Number(a.featured)) || a.name.localeCompare(b.name, 'hu'));
  }
  const total = items.length;
  if (limit && limit > 0) items = items.slice(0, limit);
  return { items, total, limit: limit || 0 };
}

function get(id) {
  return load().connectors.find((c) => c.id === id) || null;
}

function categories() {
  const data = load();
  const counts = new Map();
  for (const c of data.connectors) {
    if (c.status.reachable === false) continue;
    counts.set(c.category, (counts.get(c.category) || 0) + 1);
  }
  const order = data.categories.length ? data.categories : [...counts.keys()];
  const out = order.filter((name) => counts.has(name)).map((name) => ({ name, count: counts.get(name) }));
  for (const [name, count] of counts) if (!out.some((x) => x.name === name)) out.push({ name, count });
  return out;
}

/* Gyűjtemények (family) darabszámmal, a katalógus sorrendjében. */
function families() {
  const data = load();
  const counts = new Map();
  for (const c of data.connectors) {
    if (c.status.reachable === false || !c.family) continue;
    counts.set(c.family, (counts.get(c.family) || 0) + 1);
  }
  const out = [];
  for (const name of data.families) if (counts.has(name) && !out.some((x) => x.name === name)) out.push({ name, count: counts.get(name) });
  for (const [name, count] of counts) if (!out.some((x) => x.name === name)) out.push({ name, count });
  return out;
}

function stats() {
  const data = load();
  const s = { total: 0, oauth: 0, dcr: 0, manualClient: 0, apikey: 0, none: 0, featured: 0, builtinGoogle: 0, generatedAt: data.generatedAt, categories: categories(), families: families() };
  for (const c of data.connectors) {
    if (c.status.reachable === false) continue;
    s.total++;
    if (c.auth === 'oauth') { s.oauth++; if (c.status.dcr) s.dcr++; if (c.manualClient) s.manualClient++; }
    else if (c.auth === 'apikey') s.apikey++;
    else s.none++;
    if (c.featured) s.featured++;
    if (c.builtinClient === 'google') s.builtinGoogle++;
  }
  return s;
}

/** A katalógusbejegyzésből MCP szerver bemenet (mcp.addServer / updateServer). */
function toServerInput(id) {
  const c = get(id);
  if (!c) throw new Error('Nincs ilyen connector a katalógusban.');
  const input = {
    name: c.title,
    transport: 'http',
    url: c.url,
    enabled: true,
    authType: c.auth,
    connectorId: c.id,
    website: c.website
  };
  if (c.auth === 'oauth') {
    // A kért scope-ok a katalógusbejegyzésből jönnek: előbb a kézzel válogatott, szűk készlet
    // (requestScopes), ha nincs, a szerver által hirdetett teljes lista (scopes).
    const req = (c.oauth && Array.isArray(c.oauth.requestScopes) && c.oauth.requestScopes.length)
      ? c.oauth.requestScopes
      : ((c.oauth && c.oauth.scopes) || []);
    input.oauth = {
      issuer: (c.oauth && c.oauth.issuer) || '',
      useDcr: !c.manualClient,
      scope: req.join(' ')
    };
    input.builtinClient = c.builtinClient || '';
  }
  if (c.auth === 'apikey') {
    input.apiKeyHeader = 'Authorization';
    input.apiKeyPrefix = 'Bearer ';
  }
  return input;
}

module.exports = { load, list, get, categories, families, stats, toServerInput, DATA_FILE };
