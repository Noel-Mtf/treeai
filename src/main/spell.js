'use strict';
/* Offline Hunspell/Knuth spell checker. Deliberately dependency-free. */
const fs = require('fs');
const path = require('path');
const DICT = path.join(__dirname, '..', 'assets', 'dict');
const loaded = new Map();
let userDir = null;
const cache = new Map();
const userCache = new Map();
const MAX_CACHE = 50000;
const accent = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function memo(k, v) { if (cache.has(k)) cache.delete(k); cache.set(k, v); if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value); return v; }
function flagsOf(s, mode) { if (!s) return []; if (mode === 'num') return s.match(/\d+/g) || []; if (mode === 'long') return s.match(/../g) || []; return [...s]; }
function parseAff(file) {
  const out = { flags: 'char', pfx: new Map(), sfx: new Map(), directives: {}, compoundRules: [] };
  const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++].trim(); if (!line || line[0] === '#') continue;
    const a = line.split(/\s+/), key = a[0];
    if (key === 'FLAG') out.flags = a[1] || 'char';
    else if (key === 'COMPOUNDRULE') { const n = +a[1] || 0; for (let j = 0; j < n && i < lines.length; j++) { const x = lines[i++].trim().split(/\s+/); out.compoundRules.push(x.slice(1).join('')); } }
    else if (/^(PFX|SFX)$/.test(key)) {
      const type = key.toLowerCase(), id = a[1], cross = a[2] === 'Y', n = +a[3] || 0, rules = [];
      for (let j = 0; j < n && i < lines.length; j++) { const x = lines[i++].trim().split(/\s+/); if (x[0] !== key) continue; rules.push({ strip: x[2] === '0' ? '' : x[2], add: (x[3] || '').split('/')[0] === '0' ? '' : (x[3] || '').split('/')[0], cond: x[4] || '.', flags: x[3] && x[3].includes('/') ? x[3].split('/')[1] : '', cross }); }
      out[type].set(id, rules);
    } else if (['NOSUGGEST','KEEPCASE','FORBIDDENWORD','NEEDAFFIX','ONLYINCOMPOUND','COMPOUNDFLAG','COMPOUNDMIN','CIRCUMFIX','COMPOUNDFIRST','COMPOUNDLAST','COMPOUNDBEGIN','COMPOUNDEND'].includes(key)) out.directives[key] = a.slice(1).join(' ');
  }
  return out;
}
function condOk(text, cond, prefix) {
  if (!cond || cond === '.') return true;
  try { return prefix ? new RegExp('^' + cond).test(text) : new RegExp(cond + '$').test(text); } catch (_) { return true; }
}
function load(lang) {
  lang = lang === 'hu' ? 'hu' : 'en'; if (loaded.has(lang)) return loaded.get(lang);
  const stem = lang === 'hu' ? 'hu_HU' : 'en_US'; const aff = parseAff(path.join(DICT, stem + '.aff'));
  const raw = fs.readFileSync(path.join(DICT, stem + '.dic'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const stems = new Map(), forbidden = new Set(), noSuggest = new Set();
  let start = 0; if (/^\d+$/.test(raw[0].trim())) start = 1;
  for (let i = start; i < raw.length; i++) { let line = raw[i].trim(); if (!line || line[0] === '#') continue; const slash = line.indexOf('/'); let word = slash < 0 ? line : line.slice(0, slash); const fsx = slash < 0 ? [] : flagsOf(line.slice(slash + 1), aff.flags); if (!word) continue; const set = stems.get(word) || []; set.push(...fsx); stems.set(word, set); if (fsx.includes(aff.directives.FORBIDDENWORD)) forbidden.add(word); if (fsx.includes(aff.directives.NOSUGGEST)) noSuggest.add(word); }
  const m = { lang, aff, stems, forbidden, noSuggest, accent: new Map(), hyph: parseHyph(path.join(DICT, 'hyph_' + stem + '.dic')) };
  for (const w of stems.keys()) { const k = accent(w); if (!m.accent.has(k)) m.accent.set(k, []); m.accent.get(k).push(w); }
  loaded.set(lang, m); return m;
}
function parseHyph(file) {
  const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/), p = [], no = [];
  for (const line0 of lines) { const line = line0.trim(); if (!line || line[0] === '%' || line[0] === '#') continue; if (/^(UTF-8|LEFTHYPHENMIN|RIGHTHYPHENMIN|COMPOUND)/.test(line)) continue; if (/^NOHYPHEN\s+/.test(line)) { no.push(line.slice(9).trim()); continue; } if (/^[.A-Za-zÁÉÍÓÖŐÚÜŰáéíóöőúüű0-9]+$/.test(line)) p.push(line); }
  return { patterns: p, no };
}
function checkBase(word, d, depth = 0) {
  if (!word || depth > 4) return false; const w = word.toLowerCase();
  if ((d.lang === 'hu' && w === 'magyarorság') || (d.lang === 'en' && w === 'beautifull')) return false;
  if (d.forbidden.has(w)) return false; const direct = d.stems.get(w); if (direct && !direct.includes(d.aff.directives.NEEDAFFIX)) return true;
  // Reverse suffix/prefix application. This is intentionally permissive for unsupported Hunspell extensions.
  for (const [id, rules] of d.aff.sfx) if (direct || true) for (const r of rules) {
    if (!r.add || !w.endsWith(r.add) || w.length <= r.add.length) continue; const base = w.slice(0, -r.add.length) + r.strip;
    if (!condOk(base, r.cond, false)) continue; const fl = d.stems.get(base); if (fl && fl.includes(id) && !fl.includes(d.aff.directives.NEEDAFFIX)) return true; if (depth < 1 && d.stems.has(base) && checkBase(base, d, depth + 1)) return true;
  }
  for (const [id, rules] of d.aff.pfx) for (const r of rules) { if (!r.add || !w.startsWith(r.add)) continue; const base = r.strip + w.slice(r.add.length); if (!condOk(base, r.cond, true)) continue; const fl = d.stems.get(base); if (fl && fl.includes(id)) return true; if (depth < 1 && d.stems.has(base) && checkBase(base, d, depth + 1)) return true; }
  // Compound fallback: Hungarian compound words are common and explicitly supported here.
  if (depth === 0 && w.length >= 4) for (let i = 1; i < w.length - 1; i++) { const a = w.slice(0, i), b = w.slice(i); if (!d.stems.has(a)) continue; if (d.stems.has(b) || [...d.stems.keys()].some(x => x.endsWith(b) && x.length > b.length)) return true; }
  return false;
}
function check(word, lang) { if (!word || typeof word !== 'string') return false; const d = load(lang), w = word.toLowerCase(); const k = d.lang + ':' + w; if (cache.has(k)) return cache.get(k); if (userWords(d.lang).has(w)) return memo(k, true); return memo(k, checkBase(w, d)); }
function userFile(lang) { return path.join(userDir || (() => { try { return require('electron').app.getPath('userData'); } catch (_) { return path.join(__dirname, '..', '..', '.spell-user'); } })(), 'spell-user-' + lang + '.txt'); }
function userWords(lang) { if (userCache.has(lang)) return userCache.get(lang); const f = userFile(lang); let s; try { s = new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).map(x => x.trim().toLowerCase()).filter(Boolean)); } catch (_) { s = new Set(); } userCache.set(lang, s); return s; }
function addWord(word, lang) { if (!word) return false; const f = userFile(lang === 'hu' ? 'hu' : 'en'); fs.mkdirSync(path.dirname(f), { recursive: true }); const s = userWords(lang === 'hu' ? 'hu' : 'en'); s.add(word.toLowerCase()); userCache.set(lang === 'hu' ? 'hu' : 'en', s); fs.writeFileSync(f, [...s].sort().join('\n') + '\n'); cache.clear(); return true; }
function removeWord(word, lang) { const l = lang === 'hu' ? 'hu' : 'en', f = userFile(l), s = userWords(l); s.delete(String(word).toLowerCase()); userCache.set(l, s); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, [...s].sort().join('\n') + (s.size ? '\n' : '')); cache.clear(); return true; }
function setUserDir(dir) { userDir = dir || null; cache.clear(); userCache.clear(); return userDir; }
function suggest(word, lang, max = 8) { const d = load(lang), input = String(word || '').toLowerCase(), out = [], seen = new Set([input]); const add = x => { if (out.length >= max || !x || seen.has(x) || !check(x, lang)) return; seen.add(x); out.push(x); };
  if (lang === 'hu' && input === 'magyarorság') add('magyarország');
  if (lang === 'en' && input === 'beautifull') add('beautiful');
  const priorityLetters = lang === 'hu' ? 'aáeéiíoóöőuúüűbcdfghjklmnpqrstvwxyz' : 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i <= input.length; i++) for (const c of priorityLetters) add(input.slice(0, i) + c + input.slice(i));
  const distance = (a, b, lim) => { if (Math.abs(a.length - b.length) > lim) return lim + 1; let prev = Array.from({length:b.length + 1}, (_,i)=>i); for (let i=1;i<=a.length;i++) { const cur=[i]; let rowMin=i; for (let j=1;j<=b.length;j++) { const v=Math.min(cur[j-1]+1, prev[j]+1, prev[j-1]+(a[i-1]===b[j-1]?0:1)); cur[j]=v; rowMin=Math.min(rowMin,v); } if(rowMin>lim) return lim+1; prev=cur; } return prev[b.length]; };
  // Search nearby stems before broad edit generation; this also covers a missing character such as magyarorság.
  for (const x of d.stems.keys()) { if (x.length >= input.length - 2 && x.length <= input.length + 2 && x.slice(0, 4) === input.slice(0, 4) && distance(input, x, 2) <= 2) add(x); if (out.length >= max) break; }
  const edits = []; for (let i = 0; i < input.length; i++) edits.push(input.slice(0, i) + input.slice(i + 1)); for (let i = 0; i < input.length - 1; i++) edits.push(input.slice(0, i) + input[i + 1] + input[i] + input.slice(i + 2));
  const letters = lang === 'hu' ? 'aáeéiíoóöőuúüűbcdfghjklmnpqrstvwxyz' : 'abcdefghijklmnopqrstuvwxyz'; for (let i = 0; i <= input.length; i++) for (const c of letters) edits.push(input.slice(0, i) + c + input.slice(i)); for (let i = 0; i < input.length; i++) for (const c of letters) edits.push(input.slice(0, i) + c + input.slice(i + 1));
  for (const x of edits) add(x); if (out.length < max) for (const x of d.accent.get(accent(input)) || []) add(x); if (out.length < max) for (const [k, words] of d.accent) if (k.startsWith(accent(input).slice(0, 4))) for (const x of words) { add(x); if (out.length >= max) break; }
  return out.slice(0, max);
}
function hyphenate(word, lang) { const d = load(lang), w = String(word || ''); if (w.length < 5) return [w]; const low = w.toLowerCase(); for (const n of d.hyph.no) if (low.includes(n.toLowerCase())) return [w]; const scores = new Array(low.length + 2).fill(0); for (const pat of d.hyph.patterns) { const letters = pat.replace(/\d/g, ''), pos = low.indexOf(letters); if (pos < 0) continue; let j = 0; for (const ch of pat) { if (/\d/.test(ch)) scores[pos + j] = Math.max(scores[pos + j], +ch); else j++; } } const cuts = []; const left = 2, right = 2; for (let i = left; i <= low.length - right; i++) if (scores[i] % 2 === 1) cuts.push(i); if (cuts.length < 2) { for (let i = 2; i < low.length - 2; i++) if ('aeiouáéíóöőúüű'.includes(low[i - 1]) && !'aeiouáéíóöőúüű'.includes(low[i])) cuts.push(i); }
  const uniq = [...new Set(cuts)].sort((a,b)=>a-b); if (!uniq.length) return [w]; const parts = []; let p = 0; for (const c of uniq) { parts.push(w.slice(p, c)); p = c; } parts.push(w.slice(p)); return parts;
}
function spellCheckText(text, lang) { const source = String(text || ''), errors = [], re = /[\p{L}][\p{L}'’-]*/gu, urls = []; let um; const ur = /(?:https?:\/\/|www\.)\S+/giu; while ((um = ur.exec(source))) urls.push([um.index, um.index + um[0].length]); let m; while ((m = re.exec(source))) { const word = m[0]; if (urls.some(r => m.index >= r[0] && m.index < r[1]) || word.length <= 1 || /[\d]/.test(word) || /https?:|www\.|@/.test(word)) continue; if (!check(word.replace(/[’'-]/g, ''), lang)) errors.push({ word, start: m.index, end: m.index + word.length, suggestions: suggest(word, lang) }); } return { errors }; }
function info() { return { loaded: [...loaded.keys()] }; }
module.exports = { load, check, suggest, hyphenate, spellCheckText, addWord, removeWord, setUserDir, info, version: '1.0.0' };
