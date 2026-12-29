'use strict';

/**
 * Statisztika: valós, helyi adatokból számolt áttekintés az app használatáról.
 * A `summarize()` tiszta függvény (tesztelhető), a `collect()` a valódi modulokból gyűjt.
 */

const DAYS = 14;

function dayKey(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  // Durva becslés: ~4 karakter / token (a magyar szöveg kicsit token-igényesebb, ezt a látható szöveg jelezze).
  return Math.ceil(s.length / 4);
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join(' ');
  return '';
}

/**
 * @param {object} data – nyers adatok (lásd collect()).
 * @param {Date} [now]
 */
function summarize(data = {}, now = new Date()) {
  const agents = Array.isArray(data.agents) ? data.agents : [];
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const conversations = Array.isArray(data.conversations) ? data.conversations : [];
  const notesState = data.notes || {};
  const collab = data.collab || {};
  const mcpState = data.mcp || {};
  const kbBases = Array.isArray(data.kbBases) ? data.kbBases : [];
  const channelsState = data.channels || {};
  const scheduleState = data.schedule || {};

  const out = {
    generatedAt: now.toISOString(),
    agents: { total: agents.length, bit: agents.filter((a) => a.kind === 'bit').length, byte: agents.filter((a) => a.kind === 'byte').length },
    groups: groups.length,
    conversations: { total: conversations.length, byOwner: {} },
    messages: { total: 0, user: 0, assistant: 0, tool: 0, other: 0 },
    toolCalls: 0,
    tokens: { prompt: 0, completion: 0, total: 0 },
    daily: [],
    mcp: { servers: 0, connected: 0, tools: 0 },
    kb: { bases: kbBases.length, documents: 0, chunks: 0, chars: 0 },
    channels: { total: 0, enabled: 0, connected: 0, in: 0, out: 0 },
    schedule: { tasks: 0, enabled: 0, runs: 0 },
    notes: { notes: (notesState.notes || []).length, folders: (notesState.folders || []).length },
    collab: { tasks: (collab.tasks || []).length, pages: (collab.pages || []).length, done: (collab.tasks || []).filter((t) => t.done || t.status === 'done').length },
    snippets: Array.isArray(data.snippets) ? data.snippets.length : 0,
    perAgent: []
  };

  const dayMap = new Map();
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = dayKey(d);
    const row = { date: key, label: `${d.getMonth() + 1}.${d.getDate()}.`, messages: 0, user: 0, assistant: 0, tool: 0, toolCalls: 0, tokens: 0 };
    dayMap.set(key, row);
    out.daily.push(row);
  }

  const perAgent = new Map();
  for (const a of agents) perAgent.set(a.id, { id: a.id, name: a.name, kind: a.kind, emoji: a.emoji || '', conversations: 0, messages: 0, toolCalls: 0, tokens: 0 });

  for (const conv of conversations) {
    const ownerKey = conv.ownerType || 'unknown';
    out.conversations.byOwner[ownerKey] = (out.conversations.byOwner[ownerKey] || 0) + 1;
    const pa = perAgent.get(conv.ownerId);
    if (pa) pa.conversations += 1;
    for (const m of conv.messages || []) {
      out.messages.total += 1;
      const role = m.role || 'other';
      if (role === 'user') out.messages.user += 1;
      else if (role === 'assistant') out.messages.assistant += 1;
      else if (role === 'tool') out.messages.tool += 1;
      else out.messages.other += 1;
      const content = textOf(m.content);
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls.length : (m.toolName ? 1 : 0);
      const toks = estimateTokens(content);
      if (role === 'assistant' || role === 'tool') out.tokens.completion += toks; else out.tokens.prompt += toks;
      out.toolCalls += calls;
      if (pa) { pa.messages += 1; pa.toolCalls += calls; pa.tokens += toks; }
      const key = dayKey(m.createdAt);
      const row = key && dayMap.get(key);
      if (row) {
        row.messages += 1;
        if (role === 'user') row.user += 1; else if (role === 'assistant') row.assistant += 1; else if (role === 'tool') row.tool += 1;
        row.toolCalls += calls;
        row.tokens += toks;
      }
    }
  }
  out.tokens.total = out.tokens.prompt + out.tokens.completion;
  out.perAgent = [...perAgent.values()].sort((a, b) => (b.messages - a.messages) || (b.conversations - a.conversations)).slice(0, 8);

  const servers = Array.isArray(mcpState.servers) ? mcpState.servers : [];
  out.mcp.servers = servers.length;
  for (const s of servers) {
    if (s.connected || s.status === 'connected') out.mcp.connected += 1;
    out.mcp.tools += Array.isArray(s.tools) ? s.tools.length : (Number(s.toolCount) || 0);
  }

  for (const b of kbBases) {
    out.kb.documents += Number(b.docCount) || 0;
    out.kb.chunks += Number(b.chunkCount) || 0;
    out.kb.chars += Number(b.chars) || 0;
  }

  const chs = Array.isArray(channelsState.channels) ? channelsState.channels : [];
  out.channels.total = chs.length;
  for (const c of chs) {
    if (c.enabled) out.channels.enabled += 1;
    if (c.status === 'connected' || c.status === 'running') out.channels.connected += 1;
    if (c.stats) { out.channels.in += Number(c.stats.in) || 0; out.channels.out += Number(c.stats.out) || 0; }
  }

  const tasks = Array.isArray(scheduleState.tasks) ? scheduleState.tasks : [];
  out.schedule.tasks = tasks.length;
  for (const t of tasks) {
    if (t.enabled) out.schedule.enabled += 1;
    out.schedule.runs += Number(t.runCount) || (Array.isArray(t.runs) ? t.runs.length : 0);
  }

  return out;
}

/** A valódi modulokból gyűjtött statisztika. */
function collect(now = new Date()) {
  const store = require('./store');
  const mcp = require('./mcp');
  const kb = require('./kb');
  const channels = require('./channels');
  const scheduler = require('./scheduler');
  return summarize({
    agents: store.listAgents(),
    groups: store.listGroups(),
    conversations: store.listAllConversations(),
    notes: store.getNotesState(),
    collab: store.getCollab(),
    snippets: store.listSnippets(),
    mcp: mcp.publicState(),
    kbBases: kb.listBases(),
    channels: channels.publicState(),
    schedule: scheduler.publicState()
  }, now);
}

module.exports = { summarize, collect, estimateTokens, dayKey, DAYS };
