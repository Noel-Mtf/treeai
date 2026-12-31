'use strict';
/**
 * Árfolyamok (frankfurter.dev – az Európai Központi Bank napi árfolyamai, API kulcs nélkül).
 * A chatben táblázatként és diagramként is megjeleníthető adatot ad vissza.
 */
const geo = require('./geo');

let fetchImpl = geo.fetchJson;
function _setFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : geo.fetchJson; }

const SYMBOLS = ['EUR', 'USD', 'HUF', 'GBP', 'CHF', 'PLN', 'CZK', 'RON', 'SEK', 'NOK', 'DKK', 'JPY', 'CNY', 'AUD', 'CAD', 'BRL', 'INR', 'KRW', 'MXN', 'TRY', 'ZAR', 'ILS', 'IDR', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'BGN', 'ISK'];
const CUR_NAME = {
  EUR: 'euró', USD: 'amerikai dollár', HUF: 'magyar forint', GBP: 'angol font', CHF: 'svájci frank', PLN: 'lengyel złoty', CZK: 'cseh korona',
  RON: 'román lej', SEK: 'svéd korona', NOK: 'norvég korona', DKK: 'dán korona', JPY: 'japán jen', CNY: 'kínai jüan', AUD: 'ausztrál dollár',
  CAD: 'kanadai dollár', BRL: 'brazil reál', INR: 'indiai rúpia', KRW: 'dél-koreai von', MXN: 'mexikói peso', TRY: 'török líra',
  ZAR: 'dél-afrikai rand', ILS: 'izraeli sékel', IDR: 'indonéz rúpia', MYR: 'maláj ringgit', NZD: 'új-zélandi dollár', PHP: 'fülöp-szigeteki peso',
  SGD: 'szingapúri dollár', THB: 'thai baht', BGN: 'bolgár leva', ISK: 'izlandi korona'
};
const FLAGS = { EUR: '🇪🇺', USD: '🇺🇸', HUF: '🇭🇺', GBP: '🇬🇧', CHF: '🇨🇭', PLN: '🇵🇱', CZK: '🇨🇿', RON: '🇷🇴', SEK: '🇸🇪', NOK: '🇳🇴', DKK: '🇩🇰', JPY: '🇯🇵', CNY: '🇨🇳', AUD: '🇦🇺', CAD: '🇨🇦', BRL: '🇧🇷', INR: '🇮🇳', KRW: '🇰🇷', MXN: '🇲🇽', TRY: '🇹🇷' };
const nameOf = (c) => CUR_NAME[c] || c;

function isoDay(d) { return d.toISOString().slice(0, 10); }
function shortDate(iso) { const p = String(iso).split('-'); return p.length === 3 ? `${Number(p[1])}.${Number(p[2])}.` : String(iso); }

/**
 * Árfolyamok és idősor. base: pl. "EUR", symbols: ["HUF","USD"], days: hány nap visszamenő idősor (1–365).
 * Visszaad: {ok, base, date, rates:{HUF: 365.6, ...}, series:{dates:[], values:{HUF:[...]}}, change:{HUF:{abs,pct}}}
 */
async function fx({ base = 'EUR', symbols = ['HUF', 'USD'], days = 14 } = {}) {
  const b = String(base || 'EUR').toUpperCase();
  if (!SYMBOLS.includes(b)) return { ok: false, error: `Nem támogatott alappénznem: ${b}. Támogatottak: ${SYMBOLS.join(', ')}.` };
  let syms = (Array.isArray(symbols) ? symbols : String(symbols || '').split(/[\s,;]+/)).map((s) => String(s || '').toUpperCase()).filter((s) => s && s !== b && SYMBOLS.includes(s));
  syms = [...new Set(syms)].slice(0, 6);
  if (!syms.length) return { ok: false, error: 'Adj meg legalább egy érvényes célpénznemet (pl. HUF, USD).' };
  const d = Math.max(1, Math.min(365, Number(days) || 14));
  let latest;
  try { latest = await fetchImpl(`https://api.frankfurter.dev/v1/latest?base=${b}&symbols=${syms.join(',')}`, { timeout: 12000 }); } catch (err) {
    return { ok: false, error: `Nem értem el az árfolyam-szolgáltatást (${(err && err.message) || err}). Ellenőrizd az internetkapcsolatot.` };
  }
  if (!latest || !latest.rates) return { ok: false, error: 'Az árfolyam-szolgáltatás üres választ adott.' };
  const out = { ok: true, source: 'ECB / frankfurter.dev', base: b, date: latest.date, rates: latest.rates, series: { dates: [], values: {} }, change: {} };
  try {
    const end = new Date(`${latest.date}T12:00:00Z`);
    const start = new Date(end.getTime() - d * 86400000);
    const ts = await fetchImpl(`https://api.frankfurter.dev/v1/${isoDay(start)}..${isoDay(end)}?base=${b}&symbols=${syms.join(',')}`, { timeout: 12000 });
    const dates = ts && ts.rates ? Object.keys(ts.rates).sort() : [];
    out.series.dates = dates;
    for (const s of syms) out.series.values[s] = dates.map((dt) => (ts.rates[dt] && ts.rates[dt][s] !== undefined ? ts.rates[dt][s] : null));
    for (const s of syms) {
      const vals = out.series.values[s].filter((v) => v !== null);
      if (vals.length >= 2) {
        const first = vals[0]; const last = vals[vals.length - 1];
        out.change[s] = { abs: Math.round((last - first) * 10000) / 10000, pct: Math.round(((last - first) / first) * 10000) / 100 };
      }
    }
  } catch (_) { /* az aznapi árfolyam akkor is megvan */ }
  return out;
}

function fmtRate(v, sym) {
  if (v === null || v === undefined) return '–';
  if (sym === 'HUF' || v >= 100) return Number(v).toFixed(2);
  if (v >= 1) return Number(v).toFixed(4);
  return Number(v).toFixed(5);
}

/** Diagram-specifikáció az árfolyam-idősorból (a chatben diagramként jelenik meg). */
function chartSpec(data, { title = '' } = {}) {
  const syms = Object.keys(data.series.values || {});
  return {
    type: 'line',
    title: title || `${data.base} árfolyam (${syms.map((s) => s).join(', ')})`,
    subtitle: `${shortDate(data.series.dates[0] || data.date)} – ${shortDate(data.series.dates[data.series.dates.length - 1] || data.date)} · Európai Központi Bank`,
    labels: (data.series.dates || []).map(shortDate),
    series: syms.map((s) => ({ name: `${s} (${nameOf(s)})`, values: data.series.values[s] })),
    yUnit: `1 ${data.base} =`, source: 'ECB · frankfurter.dev'
  };
}

/** Táblázat szövege (Markdown) az aznapi árfolyamokból. */
function markdownTable(data) {
  const syms = Object.keys(data.rates || {});
  const rows = syms.map((s) => `| 1 ${data.base} | ${FLAGS[s] || ''} ${s} | ${fmtRate(data.rates[s], s)} | ${data.change && data.change[s] ? `${data.change[s].pct > 0 ? '+' : ''}${data.change[s].pct}%` : '–'} |`);
  return ['| Átváltás | Célpénznem | Árfolyam | Változás az időszakban |', '|---|---|---|---|', ...rows].join('\n');
}

function summary(data) {
  const syms = Object.keys(data.rates || {});
  return [`Árfolyam (${data.date}, ${data.source}):`, ...syms.map((s) => `- 1 ${data.base} = ${fmtRate(data.rates[s], s)} ${s} (${nameOf(s)})${data.change && data.change[s] ? `, változás: ${data.change[s].pct > 0 ? '+' : ''}${data.change[s].pct}%` : ''}`)].join('\n');
}

module.exports = { fx, chartSpec, markdownTable, summary, nameOf, fmtRate, SYMBOLS, _setFetch };
