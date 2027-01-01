'use strict';
/*
 * TreeAI – webes eszközök
 * -----------------------
 * - webFetch(url): nyilvános weboldal letöltése és olvasható szöveggé alakítása.
 * - webSearch(query): keresés a weben. Sorrend:
 *     1) beállított keresőszolgáltató API kulccsal (Tavily, Brave, Serper, SearXNG)
 *     2) kulcs nélküli alapmód: DuckDuckGo Instant Answer + Wikipédia (magyar és angol)
 *   A szolgáltató és a kulcs a Beállításokban adható meg.
 */
const store = require('./store');
const vault = require('./vault');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 TreeAI/0.1';

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch (_) { return ''; } })
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&mdash;/gi, '—').replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…').replace(/&laquo;/gi, '«').replace(/&raquo;/gi, '»').replace(/&ldquo;/gi, '„').replace(/&rdquo;/gi, '”');
}
function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function htmlToText(html) {
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|svg|canvas|template|iframe|head)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<(br|hr)\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|section|article|main|header|footer|li|ul|ol|h[1-6]|tr|table|blockquote|pre|figure|figcaption)>/gi, '\n');
  s = s.replace(/<(h[1-6])\b[^>]*>/gi, '\n\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n• ');
  s = s.replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\f\v\r]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}
function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
  if (m) return stripTags(m[1]).slice(0, 200);
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(String(html || ''));
  return og ? decodeEntities(og[1]).slice(0, 200) : '';
}
function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) {
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(u)) u = 'https://' + u; else return null;
  }
  try {
    const parsed = new URL(u);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.toString();
  } catch (_) { return null; }
}
async function fetchWithTimeout(url, opts = {}, ms = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: controller.signal, redirect: 'follow' });
  } finally { clearTimeout(timer); }
}

async function webFetch(rawUrl, { maxChars = 6000 } = {}) {
  const url = normalizeUrl(rawUrl);
  if (!url) return { ok: false, error: 'Érvénytelen webcím. Csak http:// vagy https:// hivatkozás olvasható.' };
  try {
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.8' } });
    if (!res.ok) return { ok: false, error: `Az oldal nem elérhető (HTTP ${res.status}).`, url, status: res.status };
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    const raw = await res.text();
    if (raw.length > 4_000_000) return { ok: false, error: 'Az oldal túl nagy (4 MB felett), nem olvasom be.', url };
    let title = '';
    let text = '';
    if (/html|xml/.test(type) || /^\s*<!doctype html/i.test(raw) || /<html[\s>]/i.test(raw.slice(0, 2000))) {
      title = extractTitle(raw);
      text = htmlToText(raw);
    } else if (/json/.test(type)) {
      try { text = JSON.stringify(JSON.parse(raw), null, 2); } catch (_) { text = raw; }
    } else {
      text = raw.replace(/\r\n/g, '\n').trim();
    }
    const limit = Math.min(30000, Math.max(500, Number(maxChars) || 6000));
    const truncated = text.length > limit;
    if (truncated) text = text.slice(0, limit).trimEnd() + '…';
    return { ok: true, url, finalUrl: res.url || url, title, text, truncated, chars: text.length };
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Az oldal letöltése időtúllépés miatt megszakadt.' : (err.message || String(err));
    return { ok: false, error: `Az oldal letöltése nem sikerült: ${msg}`, url };
  }
}

function searchConfig() {
  const s = store.getSettings();
  const w = (s && s.webSearch) || {};
  const provider = ['builtin', 'tavily', 'brave', 'serper', 'searxng'].includes(w.provider) ? w.provider : 'builtin';
  return { provider, baseUrl: String(w.baseUrl || '').trim(), apiKey: vault.getSearchKey ? vault.getSearchKey() : '' };
}

async function searchTavily(query, max, key) {
  const res = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key, query, max_results: max, search_depth: 'basic' })
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.detail && (json.detail.error || json.detail)) || `HTTP ${res.status}`);
  return (json.results || []).map((r) => ({ title: r.title || r.url, url: r.url, snippet: r.content || '' }));
}
async function searchBrave(query, max, key) {
  const res = await fetchWithTimeout(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${max}`, {
    headers: { 'Accept': 'application/json', 'X-Subscription-Token': key }
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.error && json.error.detail) || `HTTP ${res.status}`);
  return ((json.web && json.web.results) || []).map((r) => ({ title: r.title || r.url, url: r.url, snippet: stripTags(r.description || '') }));
}
async function searchSerper(query, max, key) {
  const res = await fetchWithTimeout('https://google.serper.dev/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-KEY': key },
    body: JSON.stringify({ q: query, num: max })
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.message) || `HTTP ${res.status}`);
  return (json.organic || []).map((r) => ({ title: r.title || r.link, url: r.link, snippet: r.snippet || '' }));
}
async function searchSearxng(query, max, baseUrl) {
  if (!baseUrl) throw new Error('Adj meg egy SearXNG címet a Beállításokban.');
  const base = baseUrl.replace(/\/+$/, '');
  const res = await fetchWithTimeout(`${base}/search?q=${encodeURIComponent(query)}&format=json`, { headers: { 'Accept': 'application/json' } });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(`A SearXNG nem válaszolt (HTTP ${res.status}). Engedélyezd a JSON kimenetet a szerveren.`);
  return (json.results || []).slice(0, max).map((r) => ({ title: r.title || r.url, url: r.url, snippet: r.content || '' }));
}
async function searchBuiltin(query, max) {
  const results = [];
  const seen = new Set();
  const add = (r) => {
    if (!r || !r.url || seen.has(r.url) || results.length >= max) return;
    seen.add(r.url); results.push(r);
  };
  // 1) DuckDuckGo Instant Answer (kulcs nélkül)
  try {
    const res = await fetchWithTimeout(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1&kl=hu-hu`, { headers: { 'User-Agent': UA } }, 12000);
    if (res.ok) {
      const j = await res.json();
      if (j.AbstractText && j.AbstractURL) add({ title: j.Heading || 'DuckDuckGo összefoglaló', url: j.AbstractURL, snippet: j.AbstractText, source: 'DuckDuckGo' });
      if (j.Answer && j.AbstractURL) add({ title: 'DuckDuckGo válasz', url: j.AbstractURL, snippet: String(j.Answer), source: 'DuckDuckGo' });
      for (const t of (j.Results || [])) add({ title: t.Text || t.FirstURL, url: t.FirstURL, snippet: t.Text || '', source: 'DuckDuckGo' });
      for (const topic of (j.RelatedTopics || [])) {
        if (topic.FirstURL) add({ title: topic.Text || topic.FirstURL, url: topic.FirstURL, snippet: topic.Text || '', source: 'DuckDuckGo' });
        for (const sub of (topic.Topics || [])) add({ title: sub.Text || sub.FirstURL, url: sub.FirstURL, snippet: sub.Text || '', source: 'DuckDuckGo' });
      }
    }
  } catch (_) { /* folytatjuk a Wikipédiával */ }
  // 2) Wikipédia (magyar, majd angol)
  for (const lang of ['hu', 'en']) {
    if (results.length >= max) break;
    try {
      const api = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json&origin=*`;
      const res = await fetchWithTimeout(api, { headers: { 'User-Agent': 'TreeAI/0.1 (desktop assistant)', 'Accept': 'application/json' } }, 12000);
      if (!res.ok) continue;
      const j = await res.json();
      for (const item of ((j.query && j.query.search) || [])) {
        add({ title: item.title, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(item.title).replace(/ /g, '_'))}`, snippet: stripTags(item.snippet || ''), source: lang === 'hu' ? 'Wikipédia (hu)' : 'Wikipedia (en)' });
      }
    } catch (_) { /* következő */ }
  }
  return results;
}

async function webSearch(query, { maxResults = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'Üres keresőkérdés.' };
  const max = Math.min(8, Math.max(1, Number(maxResults) || 5));
  const cfg = searchConfig();
  const errors = [];
  if (cfg.provider !== 'builtin') {
    if (cfg.provider !== 'searxng' && !cfg.apiKey) {
      errors.push(`A(z) ${cfg.provider} keresőhöz nincs API kulcs beállítva, ezért a beépített keresést használom.`);
    } else {
      try {
        let results = [];
        if (cfg.provider === 'tavily') results = await searchTavily(q, max, cfg.apiKey);
        else if (cfg.provider === 'brave') results = await searchBrave(q, max, cfg.apiKey);
        else if (cfg.provider === 'serper') results = await searchSerper(q, max, cfg.apiKey);
        else if (cfg.provider === 'searxng') results = await searchSearxng(q, max, cfg.baseUrl);
        if (results.length) return { ok: true, provider: cfg.provider, query: q, results: results.slice(0, max), note: errors[0] || '' };
        errors.push(`A(z) ${cfg.provider} nem adott találatot, ezért a beépített keresést használom.`);
      } catch (err) {
        errors.push(`A(z) ${cfg.provider} keresés hibát adott (${err.message || err}), ezért a beépített keresést használom.`);
      }
    }
  }
  try {
    let results = await searchBuiltin(q, max);
    /* 0.5.0: átmeneti hálózati hiba (időtúllépés, blokkolás) esetén a beépített keresés még egyszer próbálkozik. */
    if (!results.length) { await new Promise((r) => setTimeout(r, 800)); results = await searchBuiltin(q, max); }
    if (!results.length) return { ok: false, error: 'Nem találtam találatot. Próbáld pontosabb, rövidebb keresőkérdéssel' + (cfg.provider === 'builtin' ? ', vagy állíts be kereső API kulcsot a Beállításokban.' : '.'), note: errors.join(' ') };
    return { ok: true, provider: 'builtin', query: q, results, note: errors.join(' ') };
  } catch (err) {
    return { ok: false, error: `A keresés nem sikerült: ${err.message || err}`, note: errors.join(' ') };
  }
}

function formatSearchResult(res) {
  if (!res.ok) return `Hiba: ${res.error}`;
  const lines = [`Keresés: „${res.query}” (${res.provider === 'builtin' ? 'beépített keresés' : res.provider})`];
  if (res.note) lines.push(`Megjegyzés: ${res.note}`);
  res.results.forEach((r, i) => {
    lines.push(`${i + 1}. ${r.title}\n   ${r.url}${r.source ? `  [${r.source}]` : ''}\n   ${String(r.snippet || '').replace(/\s+/g, ' ').slice(0, 300)}`);
  });
  lines.push('Az oldalak tartalmát a web_fetch eszközzel olvashatod el.');
  return lines.join('\n');
}
function formatFetchResult(res) {
  if (!res.ok) return `Hiba: ${res.error}`;
  return `Oldal: ${res.title || '(cím nélkül)'}\nURL: ${res.finalUrl || res.url}\n\n${res.text}${res.truncated ? '\n\n[Rövidítve]' : ''}`;
}

module.exports = { webFetch, webSearch, formatSearchResult, formatFetchResult, htmlToText, extractTitle, normalizeUrl, decodeEntities };
