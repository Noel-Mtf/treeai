'use strict';
/**
 * TreeAI – áruház-semleges bevásárlókosár (0.2.9).
 *
 * Tiszta logika (hálózat nélkül tesztelhető): ismert áruház-adaptálók, termékadat-kinyerés
 * (JSON-LD Product, microdata, Open Graph, gyakori ár-selectorok), találatlista-olvasás,
 * kosár-modell és összesítés (áruház szerinti csoportok, kiszállítás, végösszeg), valamint
 * a checkout-űrlap óvatos kitöltő szkriptje (soha nem kattint a Megrendelés gombra).
 *
 * Az árak és a kiszállítási díjak az áruházak oldaláról, illetve becslésből származnak;
 * a végleges összeget mindig az áruház kosár-oldala mutatja.
 */
const web = require('./web');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 TreeAI/0.2.9';

/* ------------------------------- áruházak ------------------------------- */
/* A kereső- és kosár-címek az áruházak nyilvános oldalai; ha egy áruház felépítése változik,
   az általános út (webkeresés + termékoldal-elemzés) akkor is működik. A szállítási díjak becslések. */
const STORES = [
  { id: 'tesco', name: 'Tesco', domains: ['tesco.hu'], currency: 'HUF', search: 'https://bevasarlas.tesco.hu/groceries/hu-HU/search?query={q}', cart: 'https://bevasarlas.tesco.hu/groceries/hu-HU/cart', shipping: { flat: 1990, freeAbove: 15000 } },
  { id: 'auchan', name: 'Auchan', domains: ['auchan.hu'], currency: 'HUF', search: 'https://www.auchan.hu/kereses?q={q}', cart: 'https://www.auchan.hu/kosar', shipping: { flat: 1490, freeAbove: 20000 } },
  { id: 'interspar', name: 'Interspar', domains: ['interspar.hu'], currency: 'HUF', search: 'https://www.interspar.hu/kereses?q={q}', cart: 'https://www.interspar.hu/kosar', shipping: { flat: 1990, freeAbove: 20000 } },
  { id: 'spar', name: 'Spar', domains: ['spar.hu'], currency: 'HUF', search: 'https://www.spar.hu/kereses?q={q}', cart: 'https://www.spar.hu/kosar', shipping: { flat: 1990, freeAbove: 20000 } },
  { id: 'penny', name: 'Penny', domains: ['penny.hu'], currency: 'HUF', search: 'https://www.penny.hu/kereses?q={q}', cart: 'https://www.penny.hu/kosar', shipping: { flat: 1490, freeAbove: 15000 } },
  { id: 'lidl', name: 'Lidl', domains: ['lidl.hu'], currency: 'HUF', search: 'https://www.lidl.hu/q/search?q={q}', cart: 'https://www.lidl.hu/m/cart', shipping: { flat: 1990, freeAbove: 25000 } },
  { id: 'aldi', name: 'Aldi', domains: ['aldi.hu'], currency: 'HUF', search: 'https://www.aldi.hu/kereses?q={q}', cart: 'https://www.aldi.hu/kosar', shipping: { flat: 1990, freeAbove: 20000 } },
  { id: 'rossmann', name: 'Rossmann', domains: ['rossmann.hu'], currency: 'HUF', search: 'https://www.rossmann.hu/kereses?q={q}', cart: 'https://www.rossmann.hu/kosar', shipping: { flat: 1590, freeAbove: 15000 } },
  { id: 'dm', name: 'DM', domains: ['dm.hu'], currency: 'HUF', search: 'https://www.dm.hu/kereses?q={q}', cart: 'https://www.dm.hu/kosar', shipping: { flat: 1590, freeAbove: 15000 } },
  { id: 'mediamarkt', name: 'MediaMarkt', domains: ['mediamarkt.hu'], currency: 'HUF', search: 'https://www.mediamarkt.hu/hu/search.html?query={q}', cart: 'https://www.mediamarkt.hu/hu/cart', shipping: { flat: 2990, freeAbove: 25000 } },
  { id: 'alza', name: 'Alza', domains: ['alza.hu'], currency: 'HUF', search: 'https://www.alza.hu/search.htm?exps={q}', cart: 'https://www.alza.hu/order.htm', shipping: { flat: 1490, freeAbove: 20000 } },
  { id: 'emag', name: 'eMAG', domains: ['emag.hu'], currency: 'HUF', search: 'https://www.emag.hu/search/{q}', cart: 'https://www.emag.hu/cart', shipping: { flat: 1490, freeAbove: 20000 } },
  { id: 'ikea', name: 'IKEA', domains: ['ikea.hu'], currency: 'HUF', search: 'https://www.ikea.com/hu/hu/search/?q={q}', cart: 'https://www.ikea.com/hu/hu/shoppingcart/', shipping: { flat: 2990, freeAbove: 0 } }
];

function storeById(id) { return STORES.find((s) => s.id === id) || null; }
function storeByName(name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return null;
  return STORES.find((s) => s.id === q || s.name.toLowerCase() === q)
    || STORES.find((s) => q.includes(s.name.toLowerCase()) || s.domains.some((d) => q.includes(d)))
    || null;
}
function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase().replace(/^www\./, ''); } catch (_) { return ''; }
}
/** Az URL alapján az áruház (ismert adaptáló) vagy általános, domain szerinti csoport. */
function storeForUrl(url) {
  const host = hostOf(url);
  if (!host) return { id: 'web:unknown', name: 'Ismeretlen áruház', domain: '', known: false, currency: '', shipping: null };
  // A hosszabb domain előbb: interspar.hu nem eshet a spar.hu alá.
  const sorted = [...STORES].sort((a, b) => Math.max(...b.domains.map((d) => d.length)) - Math.max(...a.domains.map((d) => d.length)));
  const hit = sorted.find((s) => s.domains.some((d) => host === d || host.endsWith('.' + d)));
  if (hit) return { ...hit, domain: host, known: true };
  return { id: 'web:' + host, name: host, domain: host, known: false, currency: '', shipping: null };
}
/** A felhasználó/ügynök által megadott áruházkifejezés feloldása: áruház-lista vagy null (általános út). */
function resolveStores(arg) {
  const q = String(arg || '').trim();
  if (!q || /^(mind|mindegyik|all|auto|automatikus|barmelyik|bármelyik)$/i.test(q)) return STORES.slice();
  const parts = q.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) { const s = storeByName(p); if (s && !out.includes(s)) out.push(s); }
  return out;
}
function knownStoreList() { return STORES.map((s) => `${s.name} (${s.id})`).join(', '); }
function searchUrlFor(store, query) {
  if (!store || !store.search) return '';
  return store.search.replace('{q}', encodeURIComponent(String(query || '').trim()));
}

/* ------------------------------ hálózat -------------------------------- */
async function fetchHtml(url, { timeoutMs = 20000, maxBytes = 3_500_000 } = {}) {
  const clean = web.normalizeUrl(url);
  if (!clean) return { ok: false, error: 'Érvénytelen webcím (csak http/https).' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(clean, {
      signal: controller.signal, redirect: 'follow',
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'hu-HU,hu;q=0.9,en;q=0.7' }
    });
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) return { ok: false, error: `Az oldal nem érhető el (HTTP ${res.status}).`, status: res.status, url: clean };
    if (type && !/html|xml|text\/plain/.test(type)) return { ok: false, error: `Az oldal nem HTML (${type}).`, url: clean };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return { ok: false, error: 'Az oldal túl nagy, nem olvasom be.', url: clean };
    return { ok: true, url: clean, finalUrl: res.url || clean, html: buf.toString('utf8') };
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'időtúllépés' : (err.message || String(err));
    return { ok: false, error: `Az oldal letöltése nem sikerült: ${msg}`, url: clean };
  } finally { clearTimeout(timer); }
}

/* --------------------------- szöveg-segédek ----------------------------- */
const { decodeEntities } = web;
function stripTags(html) { return String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '); }
function cleanText(s) { return decodeEntities(stripTags(s)).replace(/\s+/g, ' ').trim(); }

function parseAttrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(String(tag || '')))) out[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5]);
  return out;
}

/* ------------------------------ ár-olvasás ------------------------------ */
const CURRENCY_WORDS = [
  ['HUF', /(?:^|[^a-z])(?:huf|ft)\b|forint/i],
  ['EUR', /€|\beur\b|euró/i],
  ['USD', /\$|\busd\b|dollár/i],
  ['GBP', /£|\bgbp\b/i],
  ['PLN', /zł|\bpln\b/i],
  ['CZK', /kč|\bczk\b/i],
  ['RON', /\bron\b|\blei\b/i]
];
function detectCurrency(text) {
  const t = String(text || '');
  for (const [code, re] of CURRENCY_WORDS) if (re.test(t)) return code;
  return '';
}
/** „1 299 Ft”, „1.299,00 Ft”, „12,99 €”, „€12.99”, „1,299.00” → szám. */
function normalizeNumber(raw) {
  let s = String(raw || '').replace(/[\s\u00a0'’]/g, '').replace(/,-$/, '');
  if (!s) return null;
  const hasDot = s.includes('.'); const hasComma = s.includes(',');
  if (hasDot && hasComma) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length > 2 || (parts[parts.length - 1].length === 3 && parts[0].length <= 3)) s = s.replace(/,/g, '');
    else s = s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts[parts.length - 1].length === 3 && parts[0].length <= 3)) s = s.replace(/\./g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/**
 * Ár kiolvasása szövegből. Először pénznemhez kötött számot keres („1 299 Ft”, „€ 12,99”),
 * aztán (ha loose) bármely számot, ami árra utal.
 */
function parsePrice(text, { loose = false } = {}) {
  const t = String(text || '').replace(/\u00a0/g, ' ');
  const num = "(\\d[\\d\\s.,'’]*\\d|\\d)";
  const cur = '(?:Ft\\b|HUF\\b|€|EUR\\b|\\$|USD\\b|£|GBP\\b|zł|PLN\\b|Kč|CZK\\b|lei\\b|RON\\b)';
  const patterns = [
    new RegExp(`${num}\\s*(?:,-)?\\s*${cur}`, 'i'),
    new RegExp(`${cur}\\s*${num}`, 'i')
  ];
  for (const re of patterns) {
    const m = re.exec(t);
    if (m) {
      const n = normalizeNumber(m[1]);
      if (n !== null) return { price: n, currency: detectCurrency(m[0]) };
    }
  }
  if (!loose) return null;
  const m = new RegExp(num).exec(t);
  if (!m) return null;
  const n = normalizeNumber(m[1]);
  return n === null ? null : { price: n, currency: detectCurrency(t) };
}
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function formatMoney(n, currency) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '–';
  const v = Number(n);
  const cur = String(currency || '').toUpperCase();
  const hasFrac = Math.abs(v - Math.round(v)) > 0.004;
  const decimals = hasFrac ? 2 : 0;
  if (cur === 'HUF') {
    // Determinisztikus ezres tagolás („1 299 Ft”), függetlenül az Intl csomagtól.
    const parts = v.toFixed(decimals).split('.');
    return `${parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${parts[1] ? ',' + parts[1] : ''} Ft`;
  }
  if (cur === 'EUR') return `${v.toFixed(2).replace('.', ',')} €`;
  if (cur === 'USD') return `$${v.toFixed(2)}`;
  if (cur === 'GBP') return `£${v.toFixed(2)}`;
  if (cur === 'PLN') return `${v.toFixed(2).replace('.', ',')} zł`;
  if (cur === 'CZK') return `${v.toFixed(2).replace('.', ',')} Kč`;
  if (cur === 'RON') return `${v.toFixed(2).replace('.', ',')} lei`;
  return `${v.toFixed(2)} ${cur}`.trim();
}

/* --------------------------- termékadat-kinyerés ------------------------ */
function metaTags(html) {
  const out = {};
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const a = parseAttrs(m[0]);
    const key = String(a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content !== undefined && !(key in out)) out[key] = decodeEntities(a.content);
  }
  return out;
}
function titleTag(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
  return m ? cleanText(m[1]).slice(0, 200) : '';
}
function extractJsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let raw = m[1].trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
    if (!raw) continue;
    try { out.push(JSON.parse(raw)); } catch (_) {
      try { out.push(JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'))); } catch (_) { /* nem JSON-LD */ }
    }
  }
  return out;
}
function typesOf(node) {
  const t = node && node['@type'];
  return Array.isArray(t) ? t.map(String) : (t ? [String(t)] : []);
}
function walkLd(node, visit, depth = 0) {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) { for (const n of node) walkLd(n, visit, depth + 1); return; }
  if (typeof node !== 'object') return;
  visit(node);
  for (const k of Object.keys(node)) {
    if (k === '@context') continue;
    const v = node[k];
    if (v && typeof v === 'object') walkLd(v, visit, depth + 1);
  }
}
function brandName(v) {
  if (!v) return '';
  if (typeof v === 'string') return decodeEntities(v).trim();
  if (Array.isArray(v)) return brandName(v[0]);
  if (typeof v === 'object') return brandName(v.name || v['@value'] || '');
  return '';
}
function imageUrl(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return imageUrl(v[0]);
  if (typeof v === 'object') return imageUrl(v.url || v.contentUrl || v['@id'] || '');
  return '';
}
function stockFrom(v) {
  const s = String(v || '').toLowerCase();
  if (!s) return null;
  if (/instock|onlineonly|instoreonly|preorder|limited/.test(s)) return true;
  if (/outofstock|soldout|discontinued/.test(s)) return false;
  return null;
}
function productFromJsonLd(ld) {
  let best = null;
  for (const block of ld) {
    walkLd(block, (n) => {
      if (best) return;
      const types = typesOf(n).join(',');
      if (/product/i.test(types) && !/list|breadcrumb/i.test(types)) best = n;
    });
    if (best) break;
  }
  if (!best) return null;
  const out = { name: cleanText(String(best.name || '')).slice(0, 200), brand: brandName(best.brand), description: cleanText(String(best.description || '')).slice(0, 400), image: imageUrl(best.image), sku: String(best.sku || best.mpn || best.gtin13 || '').slice(0, 60), url: typeof best.url === 'string' ? best.url : '', price: null, currency: '', inStock: null, priceValidUntil: '' };
  const offers = Array.isArray(best.offers) ? best.offers : (best.offers ? [best.offers] : []);
  for (const o of offers) {
    if (!o || typeof o !== 'object') continue;
    const raw = o.price !== undefined ? o.price : (o.lowPrice !== undefined ? o.lowPrice : o.highPrice);
    const n = raw !== undefined && raw !== null && raw !== '' ? normalizeNumber(String(raw)) : null;
    if (n !== null && out.price === null) {
      out.price = n;
      out.currency = String(o.priceCurrency || '').toUpperCase();
      out.inStock = stockFrom(o.availability);
      out.priceValidUntil = String(o.priceValidUntil || '');
      if (!out.url && typeof o.url === 'string') out.url = o.url;
    } else if (out.inStock === null && o.availability) out.inStock = stockFrom(o.availability);
  }
  return out;
}
function microItem(block, prop) {
  const re = new RegExp(`<([a-z0-9]+)\\b[^>]*itemprop\\s*=\\s*["'][^"']*\\b${prop}\\b[^"']*["'][^>]*>`, 'i');
  const m = re.exec(block);
  if (!m) return '';
  const attrs = parseAttrs(m[0]);
  if (attrs.content) return decodeEntities(attrs.content).trim();
  if (attrs.href) return attrs.href;
  if (attrs.src) return attrs.src;
  const close = block.toLowerCase().indexOf(`</${m[1].toLowerCase()}>`, m.index + m[0].length);
  const inner = close >= 0 ? block.slice(m.index + m[0].length, Math.min(close, m.index + m[0].length + 600)) : '';
  return cleanText(inner);
}
function productFromMicrodata(html) {
  const s = String(html || '');
  const m = /itemtype\s*=\s*["']https?:\/\/schema\.org\/Product["']/i.exec(s);
  if (!m) return null;
  const start = Math.max(0, s.lastIndexOf('<', m.index));
  const block = s.slice(start, start + 20000);
  const priceText = microItem(block, 'price');
  const priceHit = priceText ? parsePrice(priceText, { loose: true }) : null;
  const cur = microItem(block, 'priceCurrency');
  return {
    name: microItem(block, 'name').slice(0, 200),
    brand: microItem(block, 'brand').slice(0, 80),
    description: microItem(block, 'description').slice(0, 400),
    image: microItem(block, 'image'),
    sku: microItem(block, 'sku').slice(0, 60),
    price: priceHit ? priceHit.price : null,
    currency: (cur || (priceHit && priceHit.currency) || '').toUpperCase(),
    inStock: stockFrom(microItem(block, 'availability'))
  };
}
function productFromOpenGraph(meta) {
  const amount = meta['product:price:amount'] || meta['og:price:amount'] || '';
  const curRaw = meta['product:price:currency'] || meta['og:price:currency'] || '';
  // Az Open Graph az árat és a pénznemet külön mezőben adja (pl. „12.99” + „EUR”), ezért itt a pénznem nélküli szám is ár.
  let priceHit = parsePrice(amount);
  if (!priceHit && amount) {
    const n = normalizeNumber(amount);
    if (n !== null) priceHit = { price: n, currency: detectCurrency(curRaw) || String(curRaw).toUpperCase() };
  }
  const out = {
    name: meta['og:title'] || meta['twitter:title'] || '',
    brand: meta['product:brand'] || '',
    description: meta['og:description'] || '',
    image: meta['og:image'] || '',
    price: priceHit ? priceHit.price : null,
    currency: String(meta['product:price:currency'] || meta['og:price:currency'] || (priceHit && priceHit.currency) || '').toUpperCase(),
    inStock: stockFrom(meta['product:availability'] || meta['og:availability'])
  };
  return (out.price !== null || out.name) ? out : null;
}

/** Kis CSS-részhalmaz: tag, .osztály, #id, [attr], [attr="x"], [attr*="x" i]. */
function findElements(html, sel) {
  const m = /^([a-z0-9]*)(?:\.([\w-]+))?(?:#([\w-]+))?(?:\[([\w-]+)(?:([*^$~|]?=)\s*["']?([^"'\]]*?)["']?\s*(i)?)?\])?$/i.exec(String(sel || '').trim());
  if (!m) return [];
  const tag = m[1] || ''; const cls = m[2] || ''; const id = m[3] || ''; const attr = m[4] ? m[4].toLowerCase() : ''; const op = m[5] || ''; const val = m[6] || ''; const ci = !!m[7];
  const out = [];
  const re = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  let t;
  const src = String(html || '');
  const lower = src.toLowerCase();
  while ((t = re.exec(src))) {
    if (tag && t[1].toLowerCase() !== tag.toLowerCase()) continue;
    const attrs = parseAttrs(t[0]);
    if (cls && !String(attrs.class || '').split(/\s+/).includes(cls)) continue;
    if (id && attrs.id !== id) continue;
    if (attr) {
      let a = attrs[attr]; if (a === undefined) continue;
      let cmp = String(val || '');
      if (ci) { a = a.toLowerCase(); cmp = cmp.toLowerCase(); }
      if (op === '*=' && !a.includes(cmp)) continue;
      if (op === '^=' && !a.startsWith(cmp)) continue;
      if (op === '$=' && !a.endsWith(cmp)) continue;
      if (op === '~=' && !a.split(/\s+/).includes(cmp)) continue;
      if ((op === '=' || !op) && a !== cmp) continue;
    }
    let text = attrs.content !== undefined ? decodeEntities(attrs.content) : '';
    if (!text && !/^(img|input|meta|link|br|hr)$/i.test(t[1])) {
      const close = lower.indexOf(`</${t[1].toLowerCase()}>`, re.lastIndex);
      const inner = src.slice(re.lastIndex, close >= 0 && close - re.lastIndex < 3000 ? close : re.lastIndex + 300);
      text = cleanText(inner);
    }
    out.push({ attrs, text: String(text || '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}
const PRICE_SELECTORS = ['[itemprop="price"]', '[data-testid*="price" i]', '[data-test*="price" i]', '[data-qa*="price" i]', '[class*="price" i]', '[id*="price" i]', '[class*="ar" i]'];
const NAME_SELECTORS = ['h1', '[itemprop="name"]', '[data-testid*="title" i]', '[class*="product-title" i]', '[class*="product-name" i]', '[class*="productName" i]'];
const BRAND_SELECTORS = ['[itemprop="brand"]', '[class*="brand" i]', '[data-testid*="brand" i]'];
function productFromSelectors(html) {
  let price = null; let currency = '';
  for (const sel of PRICE_SELECTORS) {
    for (const el of findElements(html, sel).slice(0, 12)) {
      const hit = parsePrice(el.text);
      if (hit && hit.price !== null && hit.price > 0) { price = hit.price; currency = hit.currency || ''; break; }
    }
    if (price !== null) break;
  }
  let name = '';
  for (const sel of NAME_SELECTORS) {
    const el = findElements(html, sel).find((e) => e.text && e.text.length >= 2);
    if (el) { name = el.text.slice(0, 200); break; }
  }
  let brand = '';
  for (const sel of BRAND_SELECTORS) {
    const el = findElements(html, sel).find((e) => e.text && e.text.length >= 2 && e.text.length <= 60);
    if (el) { brand = el.text; break; }
  }
  return { name, brand, price, currency };
}

/**
 * Termékadat kinyerése egy oldal HTML-jéből, áruház-semlegesen.
 * Sorrend: JSON-LD Product → microdata → Open Graph → gyakori selectorok → <h1>/<title>.
 */
function parseProduct(html, url = '') {
  const s = String(html || '');
  const store = storeForUrl(url);
  const ld = extractJsonLd(s);
  const jl = productFromJsonLd(ld) || {};
  const meta = metaTags(s);
  const md = productFromMicrodata(s) || {};
  const og = productFromOpenGraph(meta) || {};
  const sel = productFromSelectors(s);
  const h1 = (findElements(s, 'h1')[0] || {}).text || '';
  const title = titleTag(s);

  const name = (jl.name || md.name || h1 || og.name || sel.name || title || '').slice(0, 200);
  const brand = (jl.brand || md.brand || og.brand || sel.brand || meta['product:brand'] || '').slice(0, 80);
  let price = null; let source = '';
  if (jl.price !== null && jl.price !== undefined) { price = jl.price; source = 'JSON-LD'; }
  else if (md.price !== null && md.price !== undefined) { price = md.price; source = 'microdata'; }
  else if (og.price !== null && og.price !== undefined) { price = og.price; source = 'Open Graph'; }
  else if (sel.price !== null && sel.price !== undefined) { price = sel.price; source = 'ár-selector'; }
  const currency = String(jl.currency || md.currency || og.currency || sel.currency || '').toUpperCase() || (price !== null ? (store.currency || 'HUF') : (store.currency || ''));
  const inStock = jl.inStock !== undefined && jl.inStock !== null ? jl.inStock : (md.inStock !== undefined && md.inStock !== null ? md.inStock : (og.inStock !== undefined && og.inStock !== null ? og.inStock : null));
  const image = jl.image || md.image || og.image || meta['og:image'] || '';
  const description = jl.description || md.description || og.description || '';
  return {
    ok: !!name || price !== null,
    url: url || jl.url || meta['og:url'] || '',
    name: name || '(névtelen termék)',
    brand,
    price: price === null || price === undefined ? null : round2(price),
    currency,
    inStock,
    image: String(image || '').slice(0, 600),
    description: String(description || '').slice(0, 400),
    sku: jl.sku || md.sku || '',
    source: source || 'nincs ár az oldalon',
    storeId: store.id,
    storeName: store.name,
    storeDomain: store.domain,
    storeKnown: !!store.known,
    shipping: store.shipping ? { ...store.shipping } : null
  };
}

function urlKey(url) {
  try {
    const u = new URL(String(url));
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid|ref$|source$)/i.test(k)) u.searchParams.delete(k);
    let s = u.toString();
    s = s.replace(/\/$/, '');
    return s;
  } catch (_) { return String(url || ''); }
}
const NON_PRODUCT = /\/(kosar|cart|checkout|fizetes|payment|login|bejelentkez|signin|account|fiok|profil|search|kereses|category|kategoria|kategoriak|akcio|akciok|szallitas|help|segitseg|aszf|adatvedelem|blog|hirek|markak|brands?)(\/|$|\?)/i;
function looksLikeProductPath(url) {
  try {
    const u = new URL(url);
    const p = u.pathname || '';
    if (p === '/' || p.length < 3) return false;
    if (NON_PRODUCT.test(p)) return false;
    return true;
  } catch (_) { return false; }
}
/**
 * Találatlista kiolvasása egy áruház keresőoldaláról. Árral rendelkező találatokat vesz fel;
 * ha ilyen nincs, a termékre hasonlító hivatkozásokat adja vissza ár nélkül (ezeket a shop_product pontosítja).
 */
function parseSearchResults(html, store, baseUrl) {
  const s = String(html || '');
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const priced = []; const plain = []; const seen = new Set();
  let m;
  while ((m = re.exec(s))) {
    const attrs = parseAttrs(m[1]);
    const href = attrs.href || '';
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
    let abs; try { abs = new URL(decodeEntities(href), baseUrl || undefined).toString(); } catch (_) { continue; }
    if (!/^https?:/i.test(abs)) continue;
    const host = hostOf(abs);
    if (store && store.domains && !store.domains.some((d) => host === d || host.endsWith('.' + d))) continue;
    if (!looksLikeProductPath(abs)) continue;
    const title = cleanText(m[2]).slice(0, 160);
    if (title.length < 3 || /^(tovább|következő|előző|next|prev|kosár|cart|bejelentkezés|login)$/i.test(title)) continue;
    const key = urlKey(abs);
    if (seen.has(key)) continue;
    const after = cleanText(s.slice(re.lastIndex, re.lastIndex + 500));
    const hit = parsePrice(after);
    if (hit && hit.price !== null && hit.price > 0) {
      seen.add(key);
      priced.push({ url: abs, name: title, price: hit.price, currency: hit.currency || (store && store.currency) || '' });
    } else if (plain.length < 30) {
      plain.push({ url: abs, name: title, price: null, currency: '' });
    }
  }
  if (priced.length) return priced.slice(0, 20);
  const seen2 = new Set();
  return plain.filter((p) => { const k = urlKey(p.url); if (seen2.has(k)) return false; seen2.add(k); return true; }).slice(0, 12);
}

/* ------------------------------ kosár-modell ---------------------------- */
function newItemId() {
  return 'bi_' + Math.random().toString(36).slice(2, 10);
}
function productToItem(product, qty = 1, now = new Date().toISOString()) {
  const st = product.storeId ? { id: product.storeId, name: product.storeName, domain: product.storeDomain, known: product.storeKnown !== false, currency: product.currency, shipping: product.shipping || null } : null;
  return {
    id: newItemId(),
    url: product.url || '',
    name: String(product.name || 'Termék').slice(0, 200),
    brand: String(product.brand || '').slice(0, 80),
    price: product.price === null || product.price === undefined || !Number.isFinite(Number(product.price)) ? null : round2(Number(product.price)),
    currency: String(product.currency || (st && st.currency) || 'HUF').toUpperCase(),
    qty: Math.max(1, Math.min(99, Math.round(Number(qty) || 1))),
    image: String(product.image || '').slice(0, 600),
    storeId: st ? st.id : 'web:unknown',
    storeName: st ? st.name : 'Ismeretlen áruház',
    storeDomain: st ? (st.domain || '') : '',
    storeKnown: !!(st && st.known),
    inStock: product.inStock === undefined ? null : product.inStock,
    source: product.source || '',
    addedAt: now
  };
}
/** Termék a kosárba. Ugyanaz az URL (vagy név+áruház) mennyiséget növel. */
function addItem(basket, product, qty = 1) {
  const list = Array.isArray(basket) ? basket.map((x) => ({ ...x })) : [];
  const q = Math.max(1, Math.min(99, Math.round(Number(qty) || 1)));
  const key = product.url ? urlKey(product.url) : '';
  const nameKey = String(product.name || '').trim().toLowerCase();
  let hit = null;
  if (key) hit = list.find((x) => x.url && urlKey(x.url) === key);
  if (!hit && !key && nameKey) hit = list.find((x) => !x.url && String(x.name || '').trim().toLowerCase() === nameKey && x.storeId === (product.storeId || x.storeId));
  if (hit) {
    hit.qty = Math.min(99, (Number(hit.qty) || 1) + q);
    if (product.price !== null && product.price !== undefined && hit.price === null) { hit.price = round2(Number(product.price)); hit.currency = product.currency || hit.currency; }
    return { basket: list, item: hit, merged: true };
  }
  const item = productToItem(product, q);
  list.push(item);
  return { basket: list, item, merged: false };
}
function findItem(basket, ref) {
  const list = Array.isArray(basket) ? basket : [];
  const q = String(ref || '').trim();
  if (!q) return null;
  const ql = q.toLowerCase();
  const qk = urlKey(q);
  return list.find((x) => x.id === q)
    || list.find((x) => x.url && urlKey(x.url) === qk)
    || list.find((x) => x.url && ql.length >= 4 && /[\/.:]/.test(ql) && x.url.toLowerCase().includes(ql))
    || list.find((x) => String(x.name || '').toLowerCase().includes(ql))
    || null;
}
function updateQty(basket, ref, qty) {
  const list = Array.isArray(basket) ? basket.map((x) => ({ ...x })) : [];
  const it = findItem(list, ref);
  if (!it) return { basket: list, error: 'Nincs ilyen tétel a kosárban.' };
  const q = Math.round(Number(qty));
  if (!Number.isFinite(q) || q <= 0) return { basket: list.filter((x) => x.id !== it.id), item: it, removed: true };
  it.qty = Math.min(99, q);
  return { basket: list, item: it };
}
function removeItem(basket, ref) {
  const list = Array.isArray(basket) ? basket.map((x) => ({ ...x })) : [];
  const it = findItem(list, ref);
  if (!it) return { basket: list, error: 'Nincs ilyen tétel a kosárban.' };
  return { basket: list.filter((x) => x.id !== it.id), item: it };
}
function shippingFor(store, subtotal) {
  const sh = store && store.shipping;
  if (!sh) return { known: false, cost: null, free: false, text: 'az áruház kosár-oldalán látszik' };
  const cur = store.currency || 'HUF';
  if (sh.freeAbove > 0 && subtotal >= sh.freeAbove) return { known: true, cost: 0, free: true, text: `ingyenes (${formatMoney(sh.freeAbove, cur)} felett)` };
  if (!sh.flat) return { known: true, cost: 0, free: true, text: 'ingyenes' };
  return { known: true, cost: sh.flat, free: false, text: `${formatMoney(sh.flat, cur)} (becsült${sh.freeAbove > 0 ? `, ${formatMoney(sh.freeAbove, cur)} felett ingyenes` : ''})` };
}
/** Kosár összesítése áruházak szerint: tételek, részösszeg, kiszállítás, áruház-végösszeg, nagy végösszeg. */
function summarize(basket) {
  const list = Array.isArray(basket) ? basket : [];
  const map = new Map();
  for (const it of list) {
    const sid = it.storeId || 'web:unknown';
    if (!map.has(sid)) map.set(sid, { storeId: sid, storeName: it.storeName || 'Ismeretlen áruház', storeDomain: it.storeDomain || '', items: [], currencies: new Set() });
    const g = map.get(sid);
    const price = it.price === null || it.price === undefined || it.price === '' || !Number.isFinite(Number(it.price)) ? null : round2(Number(it.price));
    const qty = Math.max(1, Math.round(Number(it.qty) || 1));
    const currency = String(it.currency || (storeById(sid) && storeById(sid).currency) || 'HUF').toUpperCase();
    g.items.push({ id: it.id, name: it.name || 'Termék', brand: it.brand || '', url: it.url || '', image: it.image || '', qty, price, currency, lineTotal: price === null ? null : round2(price * qty) });
    g.currencies.add(currency);
  }
  const groups = [];
  for (const g of map.values()) {
    const currencies = [...g.currencies];
    const currency = currencies[0];
    const st = storeById(g.storeId);
    const subtotal = round2(g.items.reduce((s, x) => s + (x.lineTotal || 0), 0));
    const ship = shippingFor(st, subtotal);
    const total = round2(subtotal + (ship.cost || 0));
    groups.push({
      storeId: g.storeId, storeName: g.storeName, storeDomain: g.storeDomain, known: !!st,
      items: g.items, count: g.items.reduce((s, x) => s + x.qty, 0), currency, mixed: currencies.length > 1,
      subtotal, unknownPrice: g.items.some((x) => x.price === null),
      shipping: ship.cost, shippingFree: ship.free, shippingKnown: ship.known, shippingText: ship.text,
      total
    });
  }
  const totalsMap = new Map();
  for (const g of groups) totalsMap.set(g.currency, round2((totalsMap.get(g.currency) || 0) + g.total));
  const totals = [...totalsMap.entries()].map(([currency, total]) => ({ currency, total }));
  const itemCount = groups.reduce((s, g) => s + g.count, 0);
  return {
    groups, totals, itemCount, storeCount: groups.length,
    currency: totals.length === 1 ? totals[0].currency : '',
    grandTotal: totals.length === 1 ? totals[0].total : null,
    mixedCurrency: totals.length > 1,
    updatedAt: new Date().toISOString()
  };
}
/** A chatben megjelenő kosár-kártya adata (a renderer .bcard komponense rajzolja ki). */
function basketCard(summary) {
  return {
    type: 'basket',
    groups: (summary.groups || []).map((g) => ({
      storeId: g.storeId, storeName: g.storeName, storeDomain: g.storeDomain, known: g.known,
      items: g.items.map((x) => ({ name: x.name, brand: x.brand, qty: x.qty, price: x.price, currency: x.currency, lineTotal: x.lineTotal, url: x.url })),
      count: g.count, currency: g.currency, subtotal: g.subtotal, unknownPrice: g.unknownPrice,
      shipping: g.shipping, shippingFree: g.shippingFree, shippingKnown: g.shippingKnown, shippingText: g.shippingText, total: g.total
    })),
    totals: summary.totals, itemCount: summary.itemCount, storeCount: summary.storeCount,
    currency: summary.currency, grandTotal: summary.grandTotal, mixedCurrency: summary.mixedCurrency,
    updatedAt: summary.updatedAt
  };
}
function formatBasketText(summary, opts = {}) {
  const s = summary || summarize([]);
  if (!s.groups.length) return 'A bevásárlókosár üres.';
  const lines = [];
  const head = `Bevásárlókosár – ${s.storeCount} áruház, ${s.itemCount} tétel`;
  lines.push(head);
  for (const g of s.groups) {
    lines.push('');
    lines.push(`${g.storeName}${g.storeDomain ? ` (${g.storeDomain})` : ''}${g.known ? '' : ' – ismeretlen áruház, általános út'}`);
    for (const it of g.items) {
      const priceTxt = it.price === null ? 'ár nincs megadva' : `${it.qty} db × ${formatMoney(it.price, it.currency)} = ${formatMoney(it.lineTotal, it.currency)}`;
      lines.push(`- ${it.name}${it.brand ? ` – ${it.brand}` : ''} – ${priceTxt}`);
    }
    lines.push(`  Részösszeg: ${formatMoney(g.subtotal, g.currency)}`);
    lines.push(`  Kiszállítás: ${g.shippingKnown ? (g.shippingFree ? g.shippingText : formatMoney(g.shipping, g.currency)) : g.shippingText}`);
    lines.push(`  Áruház-végösszeg: ${formatMoney(g.total, g.currency)}`);
  }
  lines.push('');
  if (s.mixedCurrency) {
    for (const t of s.totals) lines.push(`Végösszeg (${t.currency}): ${formatMoney(t.total, t.currency)}`);
  } else {
    lines.push(`Végösszeg: ${formatMoney(s.grandTotal, s.currency)}`);
  }
  if (s.groups.some((g) => !g.shippingKnown)) lines.push('Megjegyzés: az ismeretlen áruházak kiszállítási díját az áruház kosár-oldala mutatja, a végösszegben nem szerepel.');
  if (opts.added) lines.push(`${opts.merged ? 'Növeltem a mennyiséget' : 'Betettem a kosárba'}: ${opts.added.name} (${opts.added.qty} db).`);
  return lines.join('\n');
}
function formatProduct(p) {
  const lines = [];
  lines.push(`Termék: ${p.name}`);
  if (p.brand) lines.push(`Márka: ${p.brand}`);
  lines.push(`Ár: ${p.price === null ? 'az oldalon nem található ár' : formatMoney(p.price, p.currency)}`);
  if (p.price !== null) lines.push(`Ár forrása: ${p.source}`);
  lines.push(`Készlet: ${p.inStock === true ? 'készleten' : p.inStock === false ? 'nincs készleten' : 'ismeretlen'}`);
  lines.push(`Áruház: ${p.storeName}${p.storeDomain ? ` (${p.storeDomain})` : ''}${p.storeKnown ? '' : ' – ismeretlen áruház, általános termékadat-kinyerés'}`);
  if (p.shipping) lines.push(`Kiszállítás (becsült): ${p.shipping.flat ? formatMoney(p.shipping.flat, p.currency) : 'ingyenes'}${p.shipping.freeAbove ? `, ${formatMoney(p.shipping.freeAbove, p.currency)} felett ingyenes` : ''}`);
  lines.push(`URL: ${p.url}`);
  if (p.description) lines.push(`Leírás: ${p.description}`);
  lines.push(`A kosárba a basket_add eszközzel teheted (url: ${p.url}).`);
  return lines.join('\n');
}

/* --------------------- checkout-űrlap kitöltő szkript -------------------- */
/* Óvatos, általános heurisztika: az űrlapmezőket autocomplete / name / id / placeholder alapján
   ismeri fel. Semmilyen gombot nem kattint meg, és nem küld be semmit. */
const CHECKOUT_RULES = [
  { key: 'cardNumber', src: 'card', ac: 'cc-number', re: /(cc-number|ccnumber|card.?number|cardnumber|kartya.?szam|kartyaszam)/ },
  { key: 'cardName', src: 'card', ac: 'cc-name', re: /(cc-name|ccname|cardholder|kartyabirtokos|card.?name|name.?on.?card)/ },
  { key: 'expiry', src: 'card', ac: 'cc-exp', re: /(cc-exp|ccmonth|ccyear|expir|lejarat|lejárat|mm.?yy|mm.?ee|mm.?yy)/ },
  { key: 'cvc', src: 'card', ac: 'cc-csc', re: /(cc-csc|cccsc|\bcvc\b|\bcvv\b|\bcsc\b|biztonsagi.?kod|biztonsági.?kód)/ },
  { key: 'fullName', src: 'address', ac: 'name', re: /(full.?name|^name$|^nev$|nev\b|név|recipient|keresztnev|vezeteknev|first.?name|last.?name|contact.?name|szallitasi.?nev)/ },
  { key: 'phone', src: 'address', ac: 'tel', re: /(phone|telefon|mobil|\btel\b|cell)/ },
  { key: 'email', src: 'address', ac: 'email', re: /(e-?mail)/ },
  { key: 'postalCode', src: 'address', ac: 'postal-code', re: /(postal|postcode|\bzip\b|iranyitoszam|irsz|ir\.?sz)/ },
  { key: 'city', src: 'address', ac: 'address-level2', re: /(city|town|varos|város|telepules)/ },
  { key: 'street', src: 'address', ac: 'street-address', re: /(street|address|utca|hazszam|házszám|kozter|address-line1)/ },
  { key: 'note', src: 'address', ac: '', re: /(note|comment|megjegyz|instructions|delivery.?info)/ }
];
function normalizeForMatch(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
/** A kitöltendő értékek előkészítése (kártyaszám csoportosítva, lejárat MM/YY). */
function prepareCheckoutValues({ address = {}, card = {} } = {}) {
  const values = {};
  const a = address || {}; const c = card || {};
  for (const k of ['fullName', 'phone', 'email', 'postalCode', 'city', 'street', 'note']) if (a[k]) values[k] = String(a[k]).trim();
  if (c.cardNumber) {
    const digits = String(c.cardNumber).replace(/\D/g, '').slice(0, 19);
    values.cardNumber = digits.length === 16 ? digits.replace(/(.{4})/g, '$1 ').trim() : digits;
  }
  if (c.cardName) values.cardName = String(c.cardName).trim();
  if (c.expiry) {
    // Elfogadott alakok: MM/YY, MM/YYYY, YYYY-MM, MM-YY, M/YY, 4 vagy 6 számjegy.
    const raw = String(c.expiry).trim();
    const d = raw.replace(/\D/g, '');
    let mm = ''; let yy = ''; let m;
    if ((m = /^(\d{1,2})\s*[\/\-.\s]\s*(\d{2}|\d{4})$/.exec(raw))) { mm = m[1].padStart(2, '0'); yy = m[2].slice(-2); }
    else if ((m = /^(\d{4})\s*[\/\-.\s]\s*(\d{1,2})$/.exec(raw))) { yy = m[1].slice(-2); mm = m[2].padStart(2, '0'); }
    else if (d.length === 4) { mm = d.slice(0, 2); yy = d.slice(2, 4); }
    else if (d.length === 6) {
      if (Number(d.slice(0, 2)) >= 1 && Number(d.slice(0, 2)) <= 12) { mm = d.slice(0, 2); yy = d.slice(4, 6); }
      else { yy = d.slice(2, 4); mm = d.slice(4, 6); }
    }
    values.expiry = (mm && yy) ? `${mm}/${yy}` : raw;
  }
  if (c.cvc) values.cvc = String(c.cvc).replace(/\D/g, '').slice(0, 4);
  return values;
}
/** A böngészőben futtatandó kitöltő szkript (önmagában álló, DOM-független tesztelésre is alkalmas). */
function checkoutFillScript(input) {
  const values = prepareCheckoutValues(input || {});
  const rules = CHECKOUT_RULES.map((r) => ({ key: r.key, src: r.src, ac: r.ac, re: r.re.source, flags: r.re.flags }));
  return `(function () {
  var values = ${JSON.stringify(values)};
  var rules = ${JSON.stringify(rules)};
  var report = [];
  function norm(s) { try { return String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, ''); } catch (e) { return String(s || '').toLowerCase(); } }
  function setValue(el, val) {
    try {
      if (typeof el.focus === 'function') el.focus();
      var proto = null;
      if (el.tagName === 'TEXTAREA') proto = (typeof HTMLTextAreaElement !== 'undefined') ? HTMLTextAreaElement.prototype : null;
      else proto = (typeof HTMLInputElement !== 'undefined') ? HTMLInputElement.prototype : null;
      var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
      if (desc && desc.set) desc.set.call(el, val); else el.value = val;
      if (typeof Event === 'function' && typeof el.dispatchEvent === 'function') {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
      }
      return true;
    } catch (e) { return false; }
  }
  var nodes = [];
  try {
    var all = document.querySelectorAll('input, textarea');
    for (var i = 0; i < all.length; i++) nodes.push(all[i]);
  } catch (e) { nodes = []; }
  var used = {};
  for (var n = 0; n < nodes.length; n++) {
    var el = nodes[n];
    try {
      if (el.disabled || el.readOnly) continue;
      if (el.offsetParent === null) continue;
      var type = String(el.type || '').toLowerCase();
      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox' || type === 'radio' || type === 'file' || type === 'search') continue;
    } catch (e) { continue; }
    var sig = norm([el.getAttribute('autocomplete'), el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.title].join(' '));
    var ac = norm(el.getAttribute('autocomplete'));
    if (!sig) continue;
    for (var r = 0; r < rules.length; r++) {
      var rule = rules[r];
      if (used[rule.key]) continue;
      if (!(rule.key in values) || !values[rule.key]) continue;
      var re = new RegExp(rule.re, rule.flags || '');
      var hit = (rule.ac && ac && ac.indexOf(rule.ac) >= 0) || re.test(sig);
      if (!hit) continue;
      if (rule.src === 'card' && type === 'email') continue;
      var ok = setValue(el, values[rule.key]);
      if (ok) { used[rule.key] = true; report.push(rule.key + ': ok'); break; }
    }
  }
  var required = ['fullName', 'postalCode', 'city', 'street', 'cardNumber'];
  for (var k = 0; k < required.length; k++) {
    var key = required[k];
    if ((key in values) && values[key] && !used[key]) report.push(key + ': missing');
  }
  return report;
})()`;
}
/** A kitöltő szkript jelentésének összegzése. */
function summarizeCheckoutReport(report) {
  const list = Array.isArray(report) ? report.map(String) : [];
  const filled = list.filter((r) => /: ok$/.test(r)).map((r) => r.replace(/: ok$/, ''));
  const missing = list.filter((r) => /: missing$/.test(r)).map((r) => r.replace(/: missing$/, ''));
  return { ok: filled.length > 0, filled, missing };
}

module.exports = {
  STORES, storeById, storeByName, storeForUrl, resolveStores, knownStoreList, searchUrlFor, hostOf,
  fetchHtml, parsePrice, normalizeNumber, detectCurrency, formatMoney, round2,
  extractJsonLd, parseProduct, parseSearchResults, urlKey, looksLikeProductPath,
  addItem, updateQty, removeItem, findItem, productToItem, summarize, basketCard, formatBasketText, formatProduct, shippingFor,
  CHECKOUT_RULES, prepareCheckoutValues, checkoutFillScript, summarizeCheckoutReport
};
