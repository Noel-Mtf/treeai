'use strict';
/* 0.3.1 – Havi költségkeret.
 * A becsült költséget (az üzenetek usage.costUsd mezője, amelyet a pricing.js számol)
 * havi bontásban összesíti, kihasználtságot számol, és 80% / 100% elérésénél jelez
 * (rendszerértesítés + felületi jelzés a 'budget:changed' eseménnyel). */

const store = require('./store');

let emitFn = null;
let notifyFn = null;
let warnFn = null;

function init({ emit = null, notify = null, onWarning = null } = {}) { emitFn = emit; notifyFn = notify; warnFn = onWarning; }

function round6(n) { return Math.round((Number(n) || 0) * 1e6) / 1e6; }

function monthKey(d = new Date()) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

const MONTH_NAMES = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
function monthLabel(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return String(key || '');
  const name = MONTH_NAMES[Number(m[2]) - 1] || m[2];
  return `${m[1]}. ${name}`;
}

/* Összesítés a beszélgetések üzeneteiből (az assistant üzenetek usage mezőjéből). */
function summarize(conversations, now = new Date(), limitUsd = 0) {
  const month = monthKey(now);
  const limit = Math.max(0, Number(limitUsd) || 0);
  const map = new Map();
  for (const conv of conversations || []) {
    for (const m of (conv.messages || [])) {
      if (!m || m.role !== 'assistant' || !m.usage) continue;
      const u = m.usage;
      const mk = monthKey(m.createdAt || conv.updatedAt || conv.createdAt) || month;
      if (!map.has(mk)) map.set(mk, { month: mk, usd: 0, input: 0, output: 0, tokens: 0, messages: 0, unknownPrice: 0 });
      const row = map.get(mk);
      const cost = Number(u.costUsd);
      row.messages += 1;
      row.input += Number(u.input) || 0;
      row.output += Number(u.output) || 0;
      row.tokens = row.input + row.output;
      if (Number.isFinite(cost) && cost > 0) row.usd += cost; else row.unknownPrice += 1;
    }
  }
  const byMonth = [...map.values()]
    .map((r) => ({ ...r, usd: round6(r.usd), label: monthLabel(r.month) }))
    .sort((a, b) => b.month.localeCompare(a.month));
  const cur = byMonth.find((r) => r.month === month) || { month, usd: 0, input: 0, output: 0, tokens: 0, messages: 0, unknownPrice: 0, label: monthLabel(month) };
  const spent = cur.usd;
  const ratio = limit > 0 ? spent / limit : 0;
  const pct = limit > 0 ? Math.round(ratio * 100) : 0;
  const level = limit > 0 ? (ratio >= 1 ? 'over' : (ratio >= 0.8 ? 'warn' : 'ok')) : 'none';
  return {
    month, monthLabel: monthLabel(month),
    limitUsd: limit, spentUsd: spent,
    remainingUsd: limit > 0 ? Math.max(0, round6(limit - spent)) : null,
    ratio: round6(ratio), pct, level,
    byMonth,
    messages: cur.messages, tokens: cur.tokens, unknownPrice: cur.unknownPrice,
    updatedAt: new Date().toISOString()
  };
}

function collect(now = new Date()) {
  let convs = [];
  try { convs = store.listAllConversations(); } catch (_) { convs = []; }
  const limit = Number((store.getSettings().budget || {}).monthlyLimitUsd) || 0;
  return summarize(convs, now, limit);
}

function status(now = new Date()) { return collect(now); }

function fmtUsd(v) { return '$' + (Number(v) || 0).toFixed(2).replace('.', ','); }

/* Ellenőrzés: 80% és 100% elérésénél egyszeri értesítés havonta (a settings.budget.warned tárolja). */
function check(now = new Date()) {
  const st = status(now);
  if (!(st.limitUsd > 0)) return { status: st, warnings: [] };
  const settings = store.getSettings();
  const prev = (settings.budget || {}).warned || {};
  const warned = { month: st.month, w80: false, w100: false };
  if (prev.month === st.month) { warned.w80 = prev.w80 === true; warned.w100 = prev.w100 === true; }
  const warnings = [];
  const ratio = st.spentUsd / st.limitUsd;
  if (ratio >= 1 && !warned.w100) {
    warned.w100 = true; warned.w80 = true;
    warnings.push({ level: 'over', title: 'Havi költségkeret: elérted a 100%-ot', body: `A becsült havi költség ${fmtUsd(st.spentUsd)} – a keret ${fmtUsd(st.limitUsd)}. A további használat a kereten felül van.` });
  } else if (ratio >= 0.8 && !warned.w80) {
    warned.w80 = true;
    warnings.push({ level: 'warn', title: 'Havi költségkeret: elérted a 80%-ot', body: `A becsült havi költség ${fmtUsd(st.spentUsd)} a ${fmtUsd(st.limitUsd)}-os keretből (${st.pct}%).` });
  }
  if (warnings.length) {
    try { store.updateSettings({ budget: { monthlyLimitUsd: st.limitUsd, warned } }); } catch (_) { /* ignore */ }
    for (const w of warnings) { try { if (notifyFn) notifyFn({ title: w.title, body: w.body, kind: 'budget', level: w.level }); } catch (_) { /* ignore */ } }
    // 0.4.7: a figyelmeztetés a chatbe is bekerül (a legutóbb használt beszélgetésbe).
    for (const w of warnings) { try { if (warnFn) warnFn(w); } catch (_) { /* ignore */ } }
    try { if (emitFn) emitFn('budget:changed', { budget: status(now), warning: warnings[warnings.length - 1] }); } catch (_) { /* ignore */ }
  }
  return { status: st, warnings };
}

module.exports = { init, monthKey, monthLabel, summarize, collect, status, check, fmtUsd };
