'use strict';
/*
 * TreeAI – MCP katalógus
 * ----------------------
 * Előre összeállított MCP szerverek a hivatalos MCP Registryből és néhány kézi
 * bejegyzés. A katalógus csak adat: a felhasználó egy kattintással hozzáadhatja
 * a szervert a saját MCP listájához (a szükséges kulcsokat a Beállítások → MCP
 * űrlap kéri be).
 */
const fs = require('fs');
const path = require('path');

const CATALOG_FILE = path.join(__dirname, 'mcp-catalog.json');
const VERIFIED_FILE = path.join(__dirname, 'mcp-catalog-verified.json');
/* Állapotok: mi kell ahhoz, hogy egy bejegyzés tényleg használható legyen. */
const READINESS = {
  ready: 'Kész',
  'needs-key': 'Kulcs kell',
  docker: 'Docker kell',
  remote: 'Távoli – OAuth/kulcs',
  unverified: 'Nem ellenőrzött'
};
let cache = null;

function loadVerified() {
  try {
    const raw = JSON.parse(fs.readFileSync(VERIFIED_FILE, 'utf8'));
    const entries = raw && raw.entries && typeof raw.entries === 'object' ? raw.entries : {};
    const ok = new Set(Object.keys(entries).filter((id) => entries[id] && entries[id].ok === true));
    return { checkedAt: raw.checkedAt || '', entries, ok };
  } catch (_) {
    return { checkedAt: '', entries: {}, ok: new Set() };
  }
}
/* Egy bejegyzés valós állapota. Csak az lehet „Kész”, amit ez az app ténylegesen
   elindított (verified), vagy aminek valódi végpontja van és nem kér kulcsot.
   Minden más egyértelmű jelzést kap (kulcs kell, Docker kell, távoli, nem ellenőrzött). */
function readinessOf(e, verifiedOk) {
  if (e.verified || (verifiedOk && verifiedOk.has(e.id))) return 'ready';
  const needsKey = (Array.isArray(e.env) && e.env.some((v) => v && v.required)) || (Array.isArray(e.placeholders) && e.placeholders.some((p) => p && p.required !== false));
  if (e.transport !== 'stdio') return needsKey ? 'needs-key' : 'remote';
  if (e.command === 'docker') return 'docker';
  if (needsKey) return 'needs-key';
  return 'unverified';
}

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
    const v = loadVerified();
    const entries = (Array.isArray(raw.entries) ? raw.entries : []).map((e) => {
      const readiness = readinessOf(e, v.ok);
      const chk = v.entries[e.id];
      return { ...e, readiness, readinessLabel: READINESS[readiness] || readiness, verified: readiness === 'ready', checkedAt: chk ? chk.checkedAt || '' : '', checkError: chk && chk.ok === false ? String(chk.error || '') : '' };
    });
    cache = { generatedAt: raw.generatedAt || '', note: raw.note || '', entries, verifiedCheckedAt: v.checkedAt || '', verifiedCount: v.ok.size };
  } catch (err) {
    cache = { generatedAt: '', note: '', entries: [], verifiedCheckedAt: '', verifiedCount: 0, error: err.message };
  }
  return cache;
}

function categories() {
  const counts = new Map();
  for (const e of load().entries) {
    const c = e.category || 'egyéb';
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

function stats() {
  const c = load();
  const entries = c.entries;
  const http = entries.filter((e) => e.transport !== 'stdio').length;
  const stdio = entries.length - http;
  const needsKey = entries.filter((e) => Array.isArray(e.env) && e.env.some((v) => v && v.required)).length;
  const secretKey = entries.filter((e) => Array.isArray(e.env) && e.env.some((v) => v && v.secret)).length;
  const noKey = entries.filter((e) => !(Array.isArray(e.env) && e.env.some((v) => v && v.required))).length;
  const by = (r) => entries.filter((e) => e.readiness === r).length;
  return {
    total: entries.length, http, stdio, needsKey, secretKey, noKey,
    curated: entries.filter((e) => e.curated).length,
    verified: by('ready'),
    ready: by('ready'), needsKeyState: by('needs-key'), docker: by('docker'), remote: by('remote'), unverified: by('unverified'),
    readiness: READINESS,
    verifiedCheckedAt: c.verifiedCheckedAt || '',
    generatedAt: c.generatedAt, note: c.note
  };
}

function normalizeText(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); }

function list({ query = '', category = '', readiness = '', limit = 400, curatedOnly = false } = {}) {
  const q = normalizeText(query).trim();
  const words = q.split(/\s+/).filter(Boolean);
  let items = load().entries.filter((e) => {
    if (category && e.category !== category) return false;
    if (readiness && e.readiness !== readiness) return false;
    if (curatedOnly && !e.curated) return false;
    if (!words.length) return true;
    const hay = normalizeText([e.title, e.name, e.id, e.description, e.category, (e.env || []).map((v) => v.name).join(' ')].join(' '));
    return words.every((w) => hay.includes(w));
  });
  // Elöl a használható (Kész), utána a kiemeltek, végül név szerint.
  const rank = { ready: 0, unverified: 1, 'needs-key': 2, remote: 3, docker: 4 };
  items = items.slice().sort((a, b) => ((rank[a.readiness] ?? 9) - (rank[b.readiness] ?? 9)) || (Number(!!b.curated) - Number(!!a.curated)) || String(a.title || a.name).localeCompare(String(b.title || b.name)));
  return { total: items.length, items: items.slice(0, limit).map(publicEntry) };
}

function publicEntry(e) {
  return {
    id: e.id, name: e.name, title: e.title || e.name, description: e.description || '',
    version: e.version || '', transport: e.transport || 'stdio',
    command: e.command || '', args: Array.isArray(e.args) ? e.args : [],
    url: e.url || '', headers: Array.isArray(e.headers) ? e.headers : [],
    env: Array.isArray(e.env) ? e.env.map((v) => ({ name: v.name, description: v.description || '', required: !!v.required, secret: !!v.secret })) : [],
    website: e.website || '', category: e.category || 'egyéb',
    curated: !!e.curated, verified: !!e.verified, note: e.note || '', updatedAt: e.updatedAt || '',
    readiness: e.readiness || 'unverified', readinessLabel: e.readinessLabel || READINESS[e.readiness] || 'Nem ellenőrzött',
    checkedAt: e.checkedAt || '', checkError: e.checkError || '',
    placeholders: Array.isArray(e.placeholders) ? e.placeholders.map((v) => ({ name: v.name, label: v.label || v.name, required: v.required !== false, hint: v.hint || '' })) : []
  };
}

function get(id) {
  const e = load().entries.find((x) => x.id === id);
  return e ? publicEntry(e) : null;
}

/* A katalógus bejegyzéséből MCP szerver bemenet (az mcp.addServer számára). */
function toServerInput(id, { name, env = {}, headers = {}, enabled = true, placeholders = {} } = {}) {
  const e = get(id);
  if (!e) throw new Error('Nincs ilyen bejegyzés a katalógusban.');
  const input = {
    name: String(name || e.title || e.name).slice(0, 60),
    transport: e.transport === 'http' || e.transport === 'sse' ? e.transport : 'stdio',
    enabled,
    catalogId: e.id
  };
  if (input.transport === 'stdio') {
    input.command = e.command;
    // A {{NÉV}} helyőrzőket a felhasználó által megadott értékekkel töltjük ki.
    // Ha egy argumentum csak a helyőrző, és több értéket adtak meg (soronként / ;-vel), több argumentum lesz belőle.
    const ph = placeholders && typeof placeholders === 'object' ? placeholders : {};
    const args = [];
    for (const a of (e.args || [])) {
      const m = /^\{\{([^}]+)\}\}$/.exec(String(a));
      if (m) {
        const raw = ph[m[1]];
        const vals = Array.isArray(raw) ? raw : String(raw || '').split(/[\r\n;]+/);
        for (const v of vals) { const t = String(v || '').trim(); if (t) args.push(t); }
        continue;
      }
      args.push(String(a).replace(/\{\{([^}]+)\}\}/g, (_, k) => String(ph[k] || '').trim()));
    }
    for (const p of (e.placeholders || [])) {
      if (p && p.required !== false && !String(ph[p.name] || '').trim()) throw new Error(`Add meg: ${p.label || p.name}`);
    }
    input.args = args;
    input.env = { ...(env || {}) };
  } else {
    input.url = e.url;
    input.headers = { ...(headers || {}) };
  }
  return input;
}

module.exports = { load, list, get, categories, stats, toServerInput, readinessOf, READINESS, VERIFIED_FILE };
