'use strict';

function normalizeBaseUrl(url) {
  let u = String(url || 'https://api.openai.com/v1').trim();
  u = u.replace(/\/+$/, '');
  u = u.replace(/\/chat\/completions$/i, '');
  return u;
}

function authHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('\n');
  }
  return '';
}

async function listModels(provider, apiKey) {
  if (provider.type === 'demo') return ['treeai-demo'];
  if (provider.type === 'anthropic') return listAnthropicModels(provider, apiKey);
  if (provider.type === 'gemini') return listGeminiModels(provider, apiKey);
  const base = normalizeBaseUrl(provider.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${base}/models`, { headers: authHeaders(apiKey), signal: controller.signal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${body ? ': ' + body.slice(0, 300) : ''}`);
    }
    const json = await res.json();
    const ids = (json.data || []).map((m) => m.id).filter(Boolean);
    ids.sort((a, b) => a.localeCompare(b));
    return ids;
  } finally {
    clearTimeout(timer);
  }
}

async function testConnection(provider, apiKey) {
  if (provider.type === 'demo') return { ok: true, message: 'A beépített demó mód készen áll. Valódi válaszokhoz állíts be egy OpenAI-kompatibilis szolgáltatót.' };
  const models = await listModels(provider, apiKey);
  return { ok: true, message: `Kapcsolat rendben. ${models.length} modell érhető el.`, models: models.slice(0, 100) };
}

function normalizeToolCalls(toolCalls) {
  return (toolCalls || []).map((tc, index) => ({
    id: tc.id || `call_${index}_${Date.now()}`,
    type: 'function',
    function: {
      name: tc.function ? tc.function.name : tc.name,
      arguments: typeof (tc.function ? tc.function.arguments : tc.arguments) === 'string'
        ? (tc.function ? tc.function.arguments : tc.arguments)
        : JSON.stringify((tc.function ? tc.function.arguments : tc.arguments) || {})
    }
  }));
}

/* ------------------------- natív Anthropic (Claude) --------------------- */
const ANTHROPIC_DEFAULT = 'https://api.anthropic.com/v1';
const GEMINI_DEFAULT = 'https://generativelanguage.googleapis.com/v1beta';

function anthropicBase(provider) {
  let base = String(provider.baseUrl || '').trim() || ANTHROPIC_DEFAULT;
  if (!/anthropic/i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(base)) base = ANTHROPIC_DEFAULT;
  return base.replace(/\/+$/, '').replace(/\/messages$/i, '');
}
function geminiBase(provider) {
  let base = String(provider.baseUrl || '').trim() || GEMINI_DEFAULT;
  if (!/googleapis\.com/i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(base)) base = GEMINI_DEFAULT;
  return base.replace(/\/+$/, '');
}

async function listAnthropicModels(provider, apiKey) {
  const base = anthropicBase(provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${base}/models?limit=100`, {
      headers: { 'x-api-key': apiKey || '', 'anthropic-version': '2023-06-01' }, signal: controller.signal
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`HTTP ${res.status}${json && json.error ? ': ' + (json.error.message || '') : ''}`);
    return ((json && json.data) || []).map((m) => m.id).filter(Boolean).sort((a, b) => a.localeCompare(b));
  } finally { clearTimeout(timer); }
}

async function listGeminiModels(provider, apiKey) {
  const base = geminiBase(provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${base}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey || '' }, signal: controller.signal });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`HTTP ${res.status}${json && json.error ? ': ' + (json.error.message || '') : ''}`);
    return ((json && json.models) || [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, '')).filter(Boolean).sort((a, b) => a.localeCompare(b));
  } finally { clearTimeout(timer); }
}

function toAnthropicContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') parts.push({ type: 'text', text: part });
    else if (part && part.type === 'text') parts.push({ type: 'text', text: String(part.text || '') });
    else if (part && part.type === 'image_url' && part.image_url && part.image_url.url) {
      const m = /^data:([^;]+);base64,(.*)$/.exec(part.image_url.url);
      if (m) parts.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
    }
  }
  return parts;
}

/* ------------------- 0.3.9: gondolkodási szint (reasoning effort) -------------------
 * A szolgáltatók szokásos módjai:
 *   OpenAI / OpenAI-kompatibilis: reasoning_effort (low | medium | high) – o-sorozat, gpt-5, DeepSeek-R1 stb.
 *   Anthropic: thinking blokk (budget_tokens: 1024 / 4096 / 16000) + a gondolatmenet (thinking_delta) megjelenítése.
 *   Gemini: generationConfig.thinkingConfig.thinkingBudget (0 / 1024 / 8192 / 24576) + includeThoughts.
 * A szintek: '' (alap, a modell döntése), 'off' (kikapcsolva), 'low', 'medium', 'high'. */
const REASONING_LEVELS = ['off', 'low', 'medium', 'high'];
function normReasoning(r) { const v = String(r === undefined || r === null ? '' : r).trim().toLowerCase(); return REASONING_LEVELS.includes(v) ? v : ''; }
/** Támogatja-e a modell a gondolkodási szintet? (iparági névszűrő; ha nem, a szintet egyszerűen kihagyjuk) */
function modelSupportsReasoning(providerType, model) {
  const m = String(model || '').toLowerCase();
  if (!m) return false;
  if (providerType === 'gemini') return /gemini-(2\.5|3)|gemini-2\.0-flash-thinking/.test(m);
  if (providerType === 'anthropic') return /claude-(3[-.]7|sonnet-4|opus-4|haiku-4|4[-.])/.test(m) && !/claude-3-(haiku|sonnet|opus)/.test(m);
  return /(^|[\/:])(o1|o3|o4|gpt-5|gpt-oss|deepseek-r1|deepseek-reasoner|qwq|qwen3|magistral|kimi-k2-thinking|glm-4\.[56]|ernie-x1|minimax-m2|grok-4|grok-3-mini|grok-code|reasoner|thinking)/.test(m) || /(deepseek-r1|reasoner|thinking)/.test(m);
}
function buildAnthropicBody({ provider, messages, tools, temperature, reasoning }) {
  const systemParts = [];
  const out = [];
  const pushBlocks = (role, blocks) => {
    if (!blocks || !blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages || []) {
    if (m.role === 'system') { const t = contentToText(m.content); if (t) systemParts.push(t); continue; }
    if (m.role === 'user') {
      const c = toAnthropicContent(m.content);
      pushBlocks('user', typeof c === 'string' ? [{ type: 'text', text: c }] : c);
    } else if (m.role === 'assistant') {
      const blocks = [];
      const t = contentToText(m.content);
      if (t) blocks.push({ type: 'text', text: t });
      for (const tc of (m.tool_calls || [])) {
        let input = {};
        try { input = JSON.parse(tc.function.arguments || '{}'); } catch (_) { input = {}; }
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: input && typeof input === 'object' ? input : {} });
      }
      if (blocks.length) pushBlocks('assistant', blocks);
    } else if (m.role === 'tool') {
      pushBlocks('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content || '').slice(0, 30000) }]);
    }
  }
  const body = {
    model: provider.model || 'claude-sonnet-4-5',
    max_tokens: Number(provider.maxTokens) > 0 ? Number(provider.maxTokens) : 8192,
    messages: out,
    stream: true
  };
  if (systemParts.length) body.system = systemParts.join('\n\n');
  // Az Anthropic nem fogadja el egyszerre a temperature és a top_p mezőt: ha van top_p, azt küldjük.
  const topP = provider.topP !== undefined && provider.topP !== null && provider.topP !== '' && Number.isFinite(Number(provider.topP)) ? Math.min(1, Math.max(0, Number(provider.topP))) : null;
  if (topP !== null) body.top_p = topP;
  else if (temperature !== undefined && temperature !== null) body.temperature = Math.min(1, Math.max(0, Number(temperature)));
  // 0.3.9: gondolkodási szint (Anthropic thinking blokk). Thinking mellett a temperature/top_p nem használható.
  const rLvl = normReasoning(reasoning);
  if (rLvl && rLvl !== 'off' && modelSupportsReasoning('anthropic', provider.model)) {
    const budget = rLvl === 'low' ? 1024 : rLvl === 'medium' ? 4096 : 16000;
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.max_tokens = Math.max(body.max_tokens, budget + 4096);
    delete body.temperature; delete body.top_p;
  }
  if (tools && tools.length) {
    body.tools = tools.map((t) => ({
      name: t.function.name,
      description: t.function.description || '',
      input_schema: t.function.parameters || { type: 'object', properties: {} }
    }));
    body.tool_choice = { type: 'auto' };
  }
  return body;
}

async function streamAnthropic({ provider, apiKey, messages, tools, temperature, signal, onDelta, onReasoning, reasoning }) {
  const base = anthropicBase(provider);
  const body = buildAnthropicBody({ provider, messages, tools, temperature, reasoning });
  let res;
  try {
    res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey || '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body), signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error(`Nem sikerült elérni az Anthropic szolgáltatást (${base}). ${err.message || err}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = text.slice(0, 500);
    try { const j = JSON.parse(text); detail = (j.error && j.error.message) || j.message || detail; } catch (_) { /* nyers */ }
    throw new Error(`Az Anthropic hibát adott (HTTP ${res.status}): ${detail || 'ismeretlen hiba'}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoningText = '';
  const toolMap = new Map();
  let finishReason = 'stop';
  const usage = { input: 0, output: 0, seen: false };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch (_) { return; }
    if (json.type === 'error') throw new Error((json.error && json.error.message) || 'Az Anthropic hibát jelzett a válasz közben.');
    if (json.type === 'message_start' && json.message && json.message.usage) {
      const u = json.message.usage;
      if (Number.isFinite(Number(u.input_tokens))) { usage.input = Number(u.input_tokens); usage.seen = true; }
      if (Number.isFinite(Number(u.output_tokens))) { usage.output = Math.max(usage.output, Number(u.output_tokens)); }
    } else if (json.type === 'message_delta' && json.usage) {
      if (Number.isFinite(Number(json.usage.input_tokens))) { usage.input = Math.max(usage.input, Number(json.usage.input_tokens)); usage.seen = true; }
      if (Number.isFinite(Number(json.usage.output_tokens))) { usage.output = Math.max(usage.output, Number(json.usage.output_tokens)); usage.seen = true; }
    }
    if (json.type === 'content_block_start' && json.content_block && json.content_block.type === 'tool_use') {
      toolMap.set(json.index ?? 0, { id: json.content_block.id || `toolu_${Date.now()}_${json.index}`, name: json.content_block.name || '', args: '' });
    } else if (json.type === 'content_block_delta' && json.delta) {
      if (json.delta.type === 'text_delta' && json.delta.text) {
        content += json.delta.text;
        if (onDelta) onDelta(json.delta.text);
      } else if (json.delta.type === 'thinking_delta' && json.delta.thinking) {
        // 0.3.9: a gondolatmenet külön csatornán érkezik (nem a válasz szövege).
        reasoningText += json.delta.thinking;
        if (onReasoning) onReasoning(json.delta.thinking);
      } else if (json.delta.type === 'input_json_delta' && json.delta.partial_json) {
        const acc = toolMap.get(json.index ?? 0);
        if (acc) acc.args += json.delta.partial_json;
      }
    } else if (json.type === 'message_delta' && json.delta && json.delta.stop_reason) {
      finishReason = json.delta.stop_reason === 'tool_use' ? 'tool_calls' : 'stop';
    }
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        handleLine(line);
      }
    }
    if (buffer.trim()) handleLine(buffer);
  } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }

  const toolCalls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => ({
    id: t.id, type: 'function', function: { name: t.name, arguments: t.args || '{}' }
  })).filter((t) => t.function.name);
  return { content, toolCalls, finishReason, ...(reasoningText ? { reasoning: reasoningText } : {}), usage: usage.seen ? { input: usage.input, output: usage.output } : undefined };
}

/* ------------------------------ natív Gemini ----------------------------- */
// A Gemini a függvénydeklarációkban csak a saját, szűk Schema-nyelvét fogadja el. Az MCP-szerverek
// (zod) és más eszközök JSON Schema-i viszont olyan kulcsokat is tartalmaznak, amiket a Google
// 400-zal elutasít: propertyNames, exclusiveMinimum/exclusiveMaximum, const, $ref/$defs, oneOf,
// allOf, type-tömbök, példányok, readOnly, additionalProperties stb. Ezért itt engedélylistával
// tisztítjuk a sémát, és a gyakori szerkezeteket a Gemini által ismert formára alakítjuk:
//   $ref → a hivatkozott séma behelyettesítése, allOf → összefésülés, oneOf → anyOf,
//   const → enum (szöveg) vagy minimum/maximum (szám), exclusiveMinimum → minimum,
//   type: ['string','null'] → type: 'string' + nullable: true, nem szöveges enum → elhagyva.
const GEMINI_SCHEMA_KEYS = new Set([
  'type', 'format', 'description', 'nullable', 'enum', 'items', 'properties', 'required',
  'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'anyOf'
]);
const GEMINI_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const GEMINI_TYPE_ALIASES = { str: 'string', int: 'integer', float: 'number', double: 'number', bool: 'boolean' };
const GEMINI_FORMATS = {
  string: new Set(['date-time', 'enum']),
  number: new Set(['float', 'double']),
  integer: new Set(['int32', 'int64'])
};
const GEMINI_MAX_DEPTH = 12;

function geminiPointer(ref, root) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  let cur = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur == null || typeof cur !== 'object' || !(key in cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

// $ref feloldása és az allOf ágak összefésülése (a hivatkozott cél a gyökér $defs/definitions alól jön).
function geminiDeref(schema, root, depth) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  let s = schema;
  if (typeof s.$ref === 'string') {
    const { $ref, ...rest } = s;
    const target = depth < GEMINI_MAX_DEPTH ? geminiPointer($ref, root) : undefined;
    const resolved = target && typeof target === 'object' && !Array.isArray(target) ? geminiDeref(target, root, depth + 1) : null;
    s = resolved ? { ...resolved, ...rest } : rest;
  }
  if (Array.isArray(s.allOf) && s.allOf.length) {
    const { allOf, ...rest } = s;
    const merged = { ...rest };
    const props = { ...(rest.properties && typeof rest.properties === 'object' ? rest.properties : {}) };
    const req = new Set(Array.isArray(rest.required) ? rest.required : []);
    for (const part of allOf) {
      const p = geminiDeref(part, root, depth + 1);
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      for (const [k, v] of Object.entries(p)) {
        if (k === 'properties' && v && typeof v === 'object') Object.assign(props, v);
        else if (k === 'required' && Array.isArray(v)) v.forEach((x) => { if (typeof x === 'string') req.add(x); });
        else if (k === 'allOf' || k === '$ref') continue;
        else if (merged[k] === undefined || merged[k] === null) merged[k] = v;
      }
    }
    if (Object.keys(props).length) merged.properties = props;
    if (req.size) merged.required = [...req];
    s = merged;
  }
  return s;
}

function cleanGeminiSchema(schema, root, depth = 0) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return undefined;
  if (root === undefined) root = schema;
  if (depth > GEMINI_MAX_DEPTH) return { type: 'string' };
  const s = geminiDeref(schema, root, depth);
  if (!s || typeof s !== 'object' || Array.isArray(s)) return undefined;
  const desc = typeof s.description === 'string' ? s.description : (typeof s.title === 'string' ? s.title : '');
  const out = {};
  const nullable0 = s.nullable === true;

  // Típus: lehet tömb is (pl. ['string','null']); a Gemini csak egy típust ismer, a null → nullable.
  let nullable = nullable0;
  let type;
  if (Array.isArray(s.type)) {
    const types = s.type.filter((t) => typeof t === 'string' && t !== 'null');
    if (s.type.includes('null')) nullable = true;
    type = types[0];
  } else if (typeof s.type === 'string') type = s.type;
  if (typeof type === 'string') {
    const low = type.toLowerCase();
    type = GEMINI_TYPE_ALIASES[low] || low;
    if (!GEMINI_TYPES.has(type)) type = undefined;
  } else type = undefined;

  // anyOf / oneOf: a Gemini csak az anyOf-ot ismeri; a null ág nullable lesz.
  const branchesRaw = Array.isArray(s.anyOf) ? s.anyOf : (Array.isArray(s.oneOf) ? s.oneOf : null);
  if (branchesRaw && branchesRaw.length) {
    const branches = [];
    for (const b of branchesRaw) {
      if (b && typeof b === 'object' && !Array.isArray(b) && b.type === 'null') { nullable = true; continue; }
      const c = cleanGeminiSchema(b, root, depth + 1);
      if (c) branches.push(c);
    }
    if (branches.length === 1) {
      const only = { ...branches[0] };
      if (desc && !only.description) only.description = desc;
      if (nullable) only.nullable = true;
      return only;
    }
    if (branches.length > 1) {
      if (desc) out.description = desc;
      if (nullable) out.nullable = true;
      out.anyOf = branches;
      return out;
    }
  }

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const int = (v) => { const n = num(v); return n === undefined ? undefined : Math.max(0, Math.round(n)); };
  const strEnum = Array.isArray(s.enum) && s.enum.length > 0 && s.enum.every((v) => typeof v === 'string');

  // Típus következtetése, ha a séma nem adta meg.
  if (!type) {
    if (s.const !== undefined) {
      if (typeof s.const === 'string') type = 'string';
      else if (typeof s.const === 'boolean') type = 'boolean';
      else if (typeof s.const === 'number') type = Number.isInteger(s.const) ? 'integer' : 'number';
    } else if (s.properties || s.patternProperties || s.additionalProperties !== undefined) type = 'object';
    else if (s.items !== undefined || s.prefixItems !== undefined) type = 'array';
    else if (strEnum) type = 'string';
    else if (Array.isArray(s.enum) && s.enum.length) {
      const v = s.enum[0];
      if (typeof v === 'number') type = Number.isInteger(v) ? 'integer' : 'number';
      else if (typeof v === 'boolean') type = 'boolean';
    }
    else if (s.minimum !== undefined || s.maximum !== undefined || s.exclusiveMinimum !== undefined || s.exclusiveMaximum !== undefined || s.multipleOf !== undefined) type = 'number';
    else if (s.minLength !== undefined || s.maxLength !== undefined || s.pattern !== undefined) type = 'string';
  }

  // const → enum (szöveg) vagy minimum/maximum (szám)
  let extraNote = '';
  let constStr;
  if (typeof s.const === 'string') constStr = s.const;
  if (s.const !== undefined) {
    if (typeof s.const === 'string' && type === 'string') constStr = s.const;
    else if (typeof s.const === 'number' && (type === 'number' || type === 'integer')) {
      const ex = num(s.const);
      if (ex !== undefined) {
        const curMin = num(s.minimum); const curMax = num(s.maximum);
        s.minimum = curMin === undefined ? ex : Math.max(curMin, ex);
        s.maximum = curMax === undefined ? ex : Math.min(curMax, ex);
      }
    } else if (typeof s.const !== 'string') extraNote = `Érték: ${String(s.const)}.`;
  }

  if (desc || extraNote) out.description = [desc, extraNote].filter(Boolean).join(' ').trim();
  if (type) out.type = type;
  if (nullable) out.nullable = true;

  // enum: a Gemini csak szöveges felsorolást ismer; a szám/logikai felsorolás a leírásba kerül.
  if (strEnum && (!type || type === 'string')) {
    if (!out.type) out.type = 'string';
    const vals = [...new Set(s.enum.map((v) => String(v)))];
    out.enum = vals;
    if (constStr !== undefined && !vals.includes(constStr)) out.enum = [constStr];
  } else if (constStr !== undefined && out.type === 'string') {
    out.enum = [constStr];
  } else if (Array.isArray(s.enum) && s.enum.length && !strEnum && (type === 'number' || type === 'integer' || type === 'boolean')) {
    const vals = s.enum.filter((v) => typeof v === 'number' || typeof v === 'boolean').slice(0, 30);
    if (vals.length) out.description = `${out.description ? out.description + ' ' : ''}Lehetséges értékek: ${vals.join(', ')}.`.trim();
  }

  // format: csak a Gemini által ismert formátumok maradnak, a típushoz illően.
  if (typeof s.format === 'string' && out.type && GEMINI_FORMATS[out.type] && GEMINI_FORMATS[out.type].has(s.format)) out.format = s.format;

  // Számok: exclusiveMinimum/Maximum → minimum/maximum (a Gemini nem ismeri a kizáró határt).
  if (out.type === 'number' || out.type === 'integer') {
    let minimum = num(s.minimum); let maximum = num(s.maximum);
    const exMin = num(s.exclusiveMinimum); const exMax = num(s.exclusiveMaximum);
    if (exMin !== undefined) minimum = minimum === undefined ? exMin : Math.max(minimum, exMin);
    if (exMax !== undefined) maximum = maximum === undefined ? exMax : Math.min(maximum, exMax);
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) maximum = minimum;
    if (minimum !== undefined) out.minimum = minimum;
    if (maximum !== undefined) out.maximum = maximum;
  }

  // Szöveg: hossz- és mintakorlátok.
  if (out.type === 'string') {
    const minLength = int(s.minLength); const maxLength = int(s.maxLength);
    if (minLength !== undefined && minLength > 0) out.minLength = minLength;
    if (maxLength !== undefined && maxLength > 0) out.maxLength = maxLength;
    if (typeof s.pattern === 'string' && s.pattern) out.pattern = s.pattern;
  }

  // Tömb: a Gemini items-e egyetlen séma (a tuple/prefixItems első elemét vesszük).
  if (out.type === 'array') {
    let rawItems = s.items;
    if (Array.isArray(rawItems)) rawItems = rawItems[0];
    if (rawItems === undefined && Array.isArray(s.prefixItems)) rawItems = s.prefixItems[0];
    const items = rawItems && typeof rawItems === 'object' && !Array.isArray(rawItems)
      ? (cleanGeminiSchema(rawItems, root, depth + 1) || { type: 'string' })
      : { type: 'string' };
    out.items = items;
    const minItems = int(s.minItems); const maxItems = int(s.maxItems);
    if (minItems !== undefined && minItems > 0) out.minItems = minItems;
    if (maxItems !== undefined && maxItems > 0) out.maxItems = maxItems;
  }

  // Objektum: tulajdonságok és a kötelező mezők (csak a tényleg létező tulajdonságokra).
  if (out.type === 'object') {
    const rawProps = (s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties)) ? s.properties : null;
    if (rawProps && Object.keys(rawProps).length) {
      const props = {};
      for (const [pk, pv] of Object.entries(rawProps)) {
        const cleaned = pv && typeof pv === 'object' && !Array.isArray(pv) ? cleanGeminiSchema(pv, root, depth + 1) : undefined;
        props[pk] = cleaned || { type: 'string' };
      }
      out.properties = props;
      if (Array.isArray(s.required)) {
        const req = [...new Set(s.required.filter((k) => typeof k === 'string' && k in props))];
        if (req.length) out.required = req;
      }
    }
  }

  if (!out.type && !out.anyOf) {
    // Üres vagy csak leírásból álló séma: a Gemini minden tulajdonsághoz típust kér.
    out.type = 'string';
  }
  // Biztosíték: csak az engedélyezett kulcsok maradhatnak bent.
  for (const k of Object.keys(out)) if (!GEMINI_SCHEMA_KEYS.has(k)) delete out[k];
  return out;
}

// A függvénydeklaráció paramétereinek gyökere mindig objektum kell legyen.
function geminiParameters(schema) {
  let params;
  try { params = cleanGeminiSchema(schema, schema, 0); } catch (_) { params = undefined; }
  if (!params || typeof params !== 'object') return { type: 'object' };
  if (params.type !== 'object') {
    const props = params.properties || {};
    const wrapped = { type: 'object' };
    if (Object.keys(props).length) { wrapped.properties = props; if (params.required) wrapped.required = params.required; }
    if (params.description) wrapped.description = params.description;
    return wrapped;
  }
  return params;
}

// A Gemini 3 és az utána következő modellek megkövetelik, hogy a függvényhíváshoz kapott
// gondolati aláírást (thoughtSignature) változatlanul küldjük vissza a következő kérésben.
// Ha a modell nem adott aláírást (pl. más szolgáltatótól származó előzmény), az első
// functionCall rész a hivatalos „kihagyás” jelölőt kapja, különben a Google 400-zal elutasítja.
function geminiNeedsThoughtSignature(model) {
  const m = /^gemini-(\d+)/i.exec(String(model || '').replace(/^models\//, ''));
  return !!m && Number(m[1]) >= 3;
}
const GEMINI_SKIP_SIGNATURE = 'skip_thought_signature_validator';
function buildGeminiBody({ messages, tools, temperature, model, provider = {}, reasoning }) {
  const needsSignature = geminiNeedsThoughtSignature(model);
  const systemParts = [];
  const contents = [];
  const toolNames = new Map();
  const pushParts = (role, parts) => {
    if (!parts.length) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };
  for (const m of messages || []) {
    if (m.role === 'system') { const t = contentToText(m.content); if (t) systemParts.push(t); continue; }
    if (m.role === 'user') {
      const parts = [];
      if (Array.isArray(m.content)) {
        for (const part of m.content) {
          if (part && part.type === 'text') parts.push({ text: String(part.text || '') });
          else if (part && part.type === 'image_url' && part.image_url) {
            const mm = /^data:([^;]+);base64,(.*)$/.exec(part.image_url.url || '');
            if (mm) parts.push({ inlineData: { mimeType: mm[1], data: mm[2] } });
          }
        }
      } else parts.push({ text: contentToText(m.content) });
      pushParts('user', parts);
    } else if (m.role === 'assistant') {
      const parts = [];
      const t = contentToText(m.content);
      const calls = m.tool_calls || [];
      if (t) {
        const textPart = { text: t };
        if (m.thoughtSignature && !calls.length) textPart.thoughtSignature = m.thoughtSignature;
        parts.push(textPart);
      }
      let hasSignature = false;
      for (const tc of calls) {
        if (tc.thoughtSignature || tc.thought_signature) hasSignature = true;
      }
      calls.forEach((tc, index) => {
        let args = {};
        try { args = JSON.parse(tc.function.arguments || '{}'); } catch (_) { args = {}; }
        toolNames.set(tc.id, tc.function.name);
        const part = { functionCall: { name: tc.function.name, args: args && typeof args === 'object' ? args : {} } };
        const sig = tc.thoughtSignature || tc.thought_signature;
        if (sig) part.thoughtSignature = sig;
        else if (needsSignature && !hasSignature && index === 0) part.thoughtSignature = GEMINI_SKIP_SIGNATURE;
        parts.push(part);
      });
      pushParts('model', parts);
    } else if (m.role === 'tool') {
      const name = toolNames.get(m.tool_call_id) || 'tool';
      pushParts('user', [{ functionResponse: { name, response: { content: String(m.content || '').slice(0, 30000) } } }]);
    }
  }
  const body = { contents };
  if (systemParts.length) body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  if (tools && tools.length) {
    body.tools = [{ functionDeclarations: tools.map((t) => {
      const decl = { name: t.function.name, description: t.function.description || '' };
      const params = geminiParameters(t.function.parameters);
      if (params) decl.parameters = params;
      return decl;
    }) }];
  }
  const gen = {};
  if (temperature !== undefined && temperature !== null) gen.temperature = Number(temperature);
  const topP = provider.topP !== undefined && provider.topP !== null && provider.topP !== '' && Number.isFinite(Number(provider.topP)) ? Math.min(1, Math.max(0, Number(provider.topP))) : null;
  if (topP !== null) gen.topP = topP;
  const maxTokens = Number(provider.maxTokens);
  if (Number.isFinite(maxTokens) && maxTokens > 0) gen.maxOutputTokens = Math.round(maxTokens);
  // 0.3.9: gondolkodási szint – Gemini thinkingConfig.thinkingBudget (a 2.5 Pro nem kapcsolható ki teljesen).
  const rLvl = normReasoning(reasoning);
  if (rLvl && modelSupportsReasoning('gemini', model)) {
    let budget = rLvl === 'off' ? 0 : rLvl === 'low' ? 1024 : rLvl === 'medium' ? 8192 : 24576;
    if (rLvl === 'off' && /2\.5-pro/i.test(model)) budget = 128;
    gen.thinkingConfig = { thinkingBudget: budget, includeThoughts: rLvl !== 'off' };
  }
  if (Object.keys(gen).length) body.generationConfig = gen;
  return body;
}

async function streamGemini({ provider, apiKey, messages, tools, temperature, signal, onDelta, onReasoning, reasoning }) {
  const base = geminiBase(provider);
  const model = String(provider.model || 'gemini-2.5-flash').replace(/^models\//, '');
  const body = buildGeminiBody({ messages, tools, temperature, model, provider: provider || {}, reasoning });
  let res;
  try {
    res = await fetch(`${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey || '' },
      body: JSON.stringify(body), signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error(`Nem sikerült elérni a Google Gemini szolgáltatást (${base}). ${err.message || err}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = text.slice(0, 500);
    try { const j = JSON.parse(text); detail = (j.error && j.error.message) || detail; } catch (_) { /* nyers */ }
    throw new Error(`A Gemini hibát adott (HTTP ${res.status}): ${detail || 'ismeretlen hiba'}`);
  }
  let content = '';
  let reasoningText = '';
  const toolCalls = [];
  let finishReason = 'stop';
  let counter = 0;
  let pendingSignature = '';
  let responseSignature = '';
  const usage = { input: 0, output: 0, seen: false };
  const handleChunk = (json) => {
    if (!json) return;
    if (json.error) throw new Error(json.error.message || 'A Gemini hibát jelzett.');
    if (json.usageMetadata) {
      const um = json.usageMetadata;
      if (Number.isFinite(Number(um.promptTokenCount))) { usage.input = Math.max(usage.input, Number(um.promptTokenCount)); usage.seen = true; }
      const out = Number(um.candidatesTokenCount);
      if (Number.isFinite(out)) { usage.output = Math.max(usage.output, out); usage.seen = true; }
    }
    for (const cand of (json.candidates || [])) {
      if (cand.finishReason && cand.finishReason !== 'STOP') finishReason = /MAX_TOKENS/.test(cand.finishReason) ? 'length' : finishReason;
      for (const part of ((cand.content && cand.content.parts) || [])) {
        const sig = part.thoughtSignature || part.thought_signature || '';
        // A gondolati összefoglaló (thought: true) nem a felhasználónak szóló válasz: 0.3.9-től külön csatornán
        // (onReasoning) jelenik meg összecsukható „Gondolatmenet” blokkban, a válasz szövegébe nem kerül bele.
        if (typeof part.text === 'string' && part.text && part.thought) {
          reasoningText += part.text;
          if (onReasoning) onReasoning(part.text);
        } else if (typeof part.text === 'string' && part.text) {
          content += part.text;
          if (onDelta) onDelta(part.text);
        }
        if (sig && !part.functionCall) { pendingSignature = sig; responseSignature = sig; }
        if (part.functionCall && part.functionCall.name) {
          counter += 1;
          const tc = {
            id: `call_gem_${Date.now()}_${counter}`, type: 'function',
            function: { name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args || {}) }
          };
          const useSig = sig || pendingSignature;
          if (useSig) tc.thoughtSignature = useSig;
          pendingSignature = '';
          toolCalls.push(tc);
        }
      }
    }
  };
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    const json = await res.json().catch(() => null);
    handleChunk(json);
  } else {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const data = trimmed.slice(5).trim();
      if (!data || data === '[DONE]') return;
      let json; try { json = JSON.parse(data); } catch (_) { return; }
      handleChunk(json);
    };
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          handleLine(line);
        }
      }
      if (buffer.trim()) handleLine(buffer);
    } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
  }
  if (toolCalls.length) finishReason = 'tool_calls';
  return { content, toolCalls, finishReason, ...(reasoningText ? { reasoning: reasoningText } : {}), ...(responseSignature ? { thoughtSignature: responseSignature } : {}), ...(usage.seen ? { usage: { input: usage.input, output: usage.output } } : {}) };
}

async function streamChat({ provider, apiKey, messages, tools, temperature, signal, onDelta, onReasoning, reasoning }) {
  if (provider.type === 'demo') {
    return streamDemo({ messages, tools, signal, onDelta, temperature });
  }
  if (provider.type === 'anthropic') return streamAnthropic({ provider, apiKey, messages, tools, temperature, signal, onDelta, onReasoning, reasoning });
  if (provider.type === 'gemini') return streamGemini({ provider, apiKey, messages, tools, temperature, signal, onDelta, onReasoning, reasoning });
  const base = normalizeBaseUrl(provider.baseUrl);
  const model = provider.model || 'gpt-4.1-mini';
  const body = {
    model,
    messages,
    temperature: temperature === undefined || temperature === null ? 0.7 : temperature,
    stream: true
  };
  // topP / maxTokens: csak akkor küldjük, ha a felhasználó beállította.
  const topP = provider.topP !== undefined && provider.topP !== null && provider.topP !== '' && Number.isFinite(Number(provider.topP)) ? Math.min(1, Math.max(0, Number(provider.topP))) : null;
  if (topP !== null) body.top_p = topP;
  const maxTokens = Number(provider.maxTokens);
  if (Number.isFinite(maxTokens) && maxTokens > 0) {
    // Az o-sorozat és a gpt-5 modellek a max_completion_tokens mezőt várják.
    if (/^(o\d|gpt-5)/i.test(String(model))) body.max_completion_tokens = Math.round(maxTokens);
    else body.max_tokens = Math.round(maxTokens);
  }
  // 0.3.9: gondolkodási szint – OpenAI-kompatibilis reasoning_effort (csak ha a modell támogatja).
  const rLvl = normReasoning(reasoning);
  if (rLvl && rLvl !== 'off' && modelSupportsReasoning('openai', model)) {
    body.reasoning_effort = rLvl;
    // Az o-sorozat / gpt-5 a reasoning_effort mellett nem fogadja el a temperature/top_p beállítást.
    delete body.temperature; delete body.top_p;
  }
  if (tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  // A streamelt válasz tokenhasználatát csak akkor kapjuk meg, ha kérjük. Egyes
  // OpenAI-kompatibilis végpontok nem ismerik: ilyenkor kérés nélkül újrapróbáljuk.
  const wantsUsage = /api\.openai\.com|openrouter\.ai|api\.deepseek\.com|api\.mistral\.ai|api\.groq\.com|api\.x\.ai/i.test(base);
  if (wantsUsage) body.stream_options = { include_usage: true };

  const doFetch = async (b) => {
    try {
      return await fetch(`${base}/chat/completions`, { method: 'POST', headers: authHeaders(apiKey), body: JSON.stringify(b), signal });
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new Error(`Nem sikerült elérni a modellszolgáltatót (${base}). ${err.message || err}`);
    }
  };
  let res = await doFetch(body);
  let retryText = '';
  if (!res.ok && res.status === 400 && body.stream_options) {
    retryText = await res.text().catch(() => '');
    if (/stream_options|include_usage/i.test(retryText)) {
      delete body.stream_options;
      res = await doFetch(body);
      retryText = '';
    }
  }
  if (!res.ok) {
    const text = retryText || await res.text().catch(() => '');
    let detail = text.slice(0, 500);
    try {
      const parsed = JSON.parse(text);
      detail = parsed.error?.message || parsed.message || detail;
    } catch (_) { /* marad a nyers szöveg */ }
    throw new Error(`A szolgáltató hibát adott (HTTP ${res.status}): ${detail || 'ismeretlen hiba'}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !res.body) {
    // Egyes szolgáltatók nem streaminggel válaszolnak.
    const json = await res.json();
    const choice = json.choices?.[0];
    const msg = choice?.message || {};
    const content = contentToText(msg.content);
    if (content && onDelta) onDelta(content);
    const rTxt = contentToText(msg.reasoning_content || msg.reasoning || '');
    if (rTxt && onReasoning) onReasoning(rTxt);
    const u = json.usage;
    const usage = u && (Number.isFinite(Number(u.prompt_tokens)) || Number.isFinite(Number(u.completion_tokens)))
      ? { input: Number(u.prompt_tokens) || 0, output: Number(u.completion_tokens) || 0 }
      : undefined;
    return {
      content,
      ...(rTxt ? { reasoning: rTxt } : {}),
      toolCalls: normalizeToolCalls(msg.tool_calls || []),
      finishReason: choice?.finish_reason || 'stop',
      ...(usage ? { usage } : {})
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoningText = '';
  const toolMap = new Map();
  let finishReason = null;
  const usage = { input: 0, output: 0, seen: false };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) return;
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch (_) { return; }
    if (json.error) throw new Error(json.error.message || 'A szolgáltató hibát jelzett a válasz közben.');
    if (json.usage && typeof json.usage === 'object') {
      const pi = Number(json.usage.prompt_tokens);
      const co = Number(json.usage.completion_tokens);
      if (Number.isFinite(pi) || Number.isFinite(co)) {
        usage.input = Number.isFinite(pi) ? pi : usage.input;
        usage.output = Number.isFinite(co) ? co : usage.output;
        usage.seen = true;
      }
    }
    const choice = json.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || choice.message || {};
    const piece = contentToText(delta.content);
    if (piece) {
      content += piece;
      if (onDelta) onDelta(piece);
    }
    // 0.3.9: a gondolatmenet (reasoning_content / reasoning) külön csatornán jelenik meg.
    const rPiece = contentToText(delta.reasoning_content || delta.reasoning || '');
    if (rPiece) {
      reasoningText += rPiece;
      if (onReasoning) onReasoning(rPiece);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const index = tc.index ?? 0;
        if (!toolMap.has(index)) toolMap.set(index, { id: tc.id || '', type: 'function', function: { name: '', arguments: '' } });
        const acc = toolMap.get(index);
        if (tc.id) acc.id = tc.id;
        if (tc.function?.name) acc.function.name += tc.function.name;
        if (tc.function?.arguments) acc.function.arguments += tc.function.arguments;
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        handleLine(line);
      }
    }
    if (buffer.trim()) handleLine(buffer);
  } finally {
    try { reader.releaseLock(); } catch (_) { /* ignore */ }
  }

  const toolCalls = [...toolMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({
      id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      type: 'function',
      function: { name: tc.function.name, arguments: tc.function.arguments || '{}' }
    }))
    .filter((tc) => tc.function.name);

  return { content, ...(reasoningText ? { reasoning: reasoningText } : {}), toolCalls, finishReason: finishReason || 'stop', ...(usage.seen ? { usage: { input: usage.input, output: usage.output } } : {}) };
}

/* ------------------------------ beépített demó ------------------------- */

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => { clearTimeout(timer); reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function streamDemo({ messages, tools, signal, onDelta }) {
  const toolNames = new Set((tools || []).map((t) => t.function?.name));
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { lastUserIdx = i; break; }
  }
  const userText = contentToText(messages[lastUserIdx]?.content || '').trim();
  const after = messages.slice(lastUserIdx + 1);
  const toolResults = after.filter((m) => m.role === 'tool');
  const lastAssistantTool = [...after].reverse().find((m) => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length);
  // Hány send_message ment már el ebben a körben (a köztes üzenetek darabszáma).
  const sentBefore = after.filter((m) => m.role === 'tool' && m.name === 'send_message').length;

  let response;
  if (toolResults.length && lastAssistantTool) {
    const names = lastAssistantTool.tool_calls.map((tc) => tc.function.name);
    // Csak az utolsó eszközhívás-csoporthoz tartozó eredmények (tool_call_id szerint), különben az
    // egymás utáni lépéseknél (pl. shop_product → basket_add) az eredmények elcsúsznának.
    const ids = new Set(lastAssistantTool.tool_calls.map((tc) => tc.id));
    const matched = toolResults.filter((m) => m.tool_call_id && ids.has(m.tool_call_id));
    const picked = matched.length === lastAssistantTool.tool_calls.length ? matched : toolResults.slice(-lastAssistantTool.tool_calls.length);
    const results = picked.map((m) => String(m.content || ''));
    // A sentBefore már tartalmazza az éppen lefutott send_message-t is (a tool üzenet a history-ban van),
    // ezért a mostani hívások számát nem adjuk hozzá újra.
    response = demoAfterTools(names, results, userText, { sent: sentBefore });
  } else {
    const decision = demoDecide(userText, toolNames, messages);
    response = decision;
  }

  const text = response.content || '';
  const chunks = text.match(/[\s\S]{1,18}/g) || [];
  for (const chunk of chunks) {
    if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    if (onDelta) onDelta(chunk);
    await sleep(12, signal);
  }
  const promptChars = (messages || []).reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content || '').length), 0);
  return {
    content: text, toolCalls: response.toolCalls || [], finishReason: response.toolCalls?.length ? 'tool_calls' : 'stop',
    usage: { input: Math.max(1, Math.round(promptChars / 4)), output: Math.max(1, Math.round(text.length / 4)), estimated: true }
  };
}

/* Több üzenet egymás után (mint egy emberi munkatárs): a demó a send_message eszközzel küldi őket. */
const MULTI_RE = /(több üzenet|több üzenetet|több üzenetben|több részletben|több rövid|több körben|több külön|mint egy munkatárs|munkatársként|több buborék)/i;
const DEMO_MULTI_LINES = [
  'Szia! 👋 Ránéztem a kérésedre, és ahogy egy munkatárs tenné, több rövid üzenetben írok.',
  'Először is: minden lépésnél látod a chatben, éppen mit teszek. Ha egy művelet-kártyára kattintasz, megnyílik a megfelelő nézet – böngészésnél élő kép mutatja, mit csinálok, parancsnál ott a parancs és a kimenete.',
  'Ha fájlt készítek, az a chatben is megjelenik kártyaként (Megnyitás, Mentés a gépre), nem csak az oldalpanelen. Szólj, ha valamit másképp szeretnél!'
];
const DEMO_FOOTER = '_A demó mód API kulcs nélkül fut. Valódi modellért nyisd meg a Beállításokat, és válassz szolgáltatót._';

function demoAfterTools(names, results, userText, { sent = 0 } = {}) {
  // Több üzenetes demó: az első két köztes üzenet után a harmadik a végleges válasz.
  if (MULTI_RE.test(String(userText || ''))) {
    if (sent < 2) {
      const text = DEMO_MULTI_LINES[Math.min(sent, DEMO_MULTI_LINES.length - 1)];
      return { content: '', toolCalls: [{ id: `demo_${Date.now()}`, type: 'function', function: { name: 'send_message', arguments: JSON.stringify({ text }) } }] };
    }
    return { content: `${DEMO_MULTI_LINES[2]}\n\n${DEMO_FOOTER}`, toolCalls: [] };
  }
  // Bevásárlókosár: a termékoldal beolvasása után a demó a kosárba is beteszi, ha a felhasználó azt kérte.
  const wantsBasket = /(kosárba|kosarat|kosár|bevásárl|rendelj|vásárolj|hozzáad|tedd be)/i.test(String(userText || ''));
  if (names.length === 1 && names[0] === 'shop_product' && wantsBasket) {
    const m = /^URL: (\S+)/m.exec(results[0] || '');
    if (m) {
      const qm = /(\d+)\s*(?:db|darab)\b/i.exec(String(userText || ''));
      return { content: '', toolCalls: [{ id: `demo_${Date.now()}`, type: 'function', function: { name: 'basket_add', arguments: JSON.stringify({ url: m[1], qty: qm ? Number(qm[1]) : 1 }) } }] };
    }
  }
  const parts = [];
  names.forEach((name, i) => {
    const result = results[i] || '';
    if (name === 'send_message') {
      // maga az üzenet már megjelent a chatben, nincs külön összefoglaló
    } else if (name === 'get_location') {
      if (/^Hiba:|nem engedélyezte|nincs engedélyezve/i.test(result)) parts.push(result);
      else parts.push(`${result}\n\n_A helyzeted a válasz alatt látható kártyán is szerepel._`);
    } else if (name === 'weather_forecast') {
      if (/^Hiba:|nem engedélyezte|nincs engedélyezve/i.test(result)) parts.push(result);
      else parts.push(`${result}\n\n_A részletes időjárás-kártya (mostani idő, következő órák, napi előrejelzés) a válasz alatt látható._`);
    } else if (name === 'route_plan') {
      if (/^Hiba:|nem engedélyezte|nincs engedélyezve/i.test(result)) parts.push(result);
      else parts.push(`${result}\n\n_Az útvonal-kártya a válasz alatt látható; a Google Maps linkre kattintva megnyílik az útvonal._`);
    } else if (name === 'fx_rates') {
      if (/^Hiba:/i.test(result)) parts.push(result);
      else parts.push(`${result}\n\n_Az árfolyam alakulása diagramon a válasz alatt látható._`);
    } else if (name === 'make_chart') {
      parts.push(/^Hiba:/i.test(result) ? result : 'Elkészült a diagram – a válasz alatt látható.');
    } else if (name === 'write_file') {
      let rel = 'a fájl';
      try { rel = JSON.parse(result).path || rel; } catch (_) { /* ignore */ }
      parts.push(`Elkészült a fájl: **${rel}**. A Fájlok panelen megnyithatod és átnézheted.`);
    } else if (name === 'note_create') {
      let title = 'az új jegyzet';
      try { title = JSON.parse(result).title || title; } catch (_) { /* ignore */ }
      parts.push(`Létrehoztam a jegyzetet: **${title}**. A Jegyzetek fülön szerkeszthető.`);
    } else if (name === 'memory_add') {
      parts.push('Elmentettem a memóriámba. A fejlécben a Memória gombbal bármikor szerkesztheted.');
    } else if (name === 'search_files') {
      parts.push(`Megnéztem a fájlokat. Az eredményt az eszközhívás részletei alatt találod.\n\n\`\`\`\n${result.slice(0, 700)}\n\`\`\``);
    } else if (name === 'web_search') {
      const lines = result.split('\n').slice(0, 9).join('\n');
      parts.push(`Megnéztem a webet. A találatok:\n\n\`\`\`\n${lines.slice(0, 900)}\n\`\`\``);
    } else if (name === 'kb_search') {
      parts.push(`Megnéztem a tudásbázist. A találatok:\n\n\`\`\`\n${result.slice(0, 900)}\n\`\`\``);
    } else if (name === 'fk_write') {
      const m = /^Elmentve a Fájltudásba: ([^\n(]+?)\s*\(/.exec(result);
      parts.push(`Elmentettem a közös Fájltudásba: **${m ? m[1] : 'a fájl'}**. A jobb oldali Fájltudás panelen látod, és minden TreeBit és TreeByte chat eléri.`);
    } else if (name === 'fk_list') {
      parts.push(`A Fájltudás tartalma:\n\n\`\`\`\n${result.slice(0, 900)}\n\`\`\``);
    } else if (name === 'fk_read') {
      parts.push(`Elolvastam a fájlt a Fájltudásból. A tartalom eleje:\n\n\`\`\`\n${result.slice(0, 900)}\n\`\`\``);
    } else if (name === 'editor_edit') {
      if (result.startsWith('Hiba')) parts.push(result);
      else parts.push('Célzottan szerkesztettem a szerkesztő dokumentumát: csak a kért részt cseréltem ki, a többi sor érintetlen maradt. A „+ File” panelen látod a változást; a Változások nézet mutatja, mi tér el a mentett állapottól. Mentés: Ctrl+S (vagy „Mentés”), visszavonás: Ctrl+Z.');
    } else if (name === 'editor_write') {
      if (result.startsWith('Hiba')) parts.push(result);
      else if (result.startsWith('Új dokumentum')) parts.push(`Létrehoztam egy új dokumentumot a szerkesztőben. ${result}`);
      else parts.push('Lecseréltem a szerkesztő dokumentumának teljes tartalmát (a kérésedre). A panelen látod; Ctrl+Z visszavonja.');
    } else if (name === 'editor_list' || name === 'editor_read') {
      parts.push(`A szerkesztő tartalma:\n\n\`\`\`\n${result.slice(0, 900)}\n\`\`\``);
    } else if (name === 'editor_save') {
      if (result.startsWith('Hiba')) parts.push(result);
      else parts.push(`Elmentettem a szerkesztő dokumentumát a lemezre. ${result}`);
    } else if (name === 'web_fetch') {
      const m = /^Oldal: ([^\n]*)\nURL: ([^\n]*)\n\n([\s\S]*)$/.exec(result);
      if (m) parts.push(`Elolvastam az oldalt: **${m[1] || m[2]}** (${m[2]}). A szöveg eleje:\n\n> ${m[3].replace(/\s+/g, ' ').slice(0, 520)}`);
      else parts.push(`Az oldal olvasásának eredménye: ${result.slice(0, 400)}`);
    } else if (name === 'browser') {
      let parsed = null;
      try { parsed = JSON.parse(result); } catch (_) { /* ignore */ }
      if (parsed && parsed.title) parts.push(`Megnyitottam a böngészőben: **${parsed.title}**. Az oldal szövegének eleje:\n\n> ${String(parsed.text || '').replace(/\s+/g, ' ').slice(0, 420)}`);
      else parts.push(`A böngészőművelet eredménye: ${result.slice(0, 400)}`);
    } else if (name === 'run_shell') {
      parts.push(`A parancs lefutott. Kimenet:\n\n\`\`\`\n${result.slice(0, 700)}\n\`\`\``);
    } else if (name === 'request_secret') {
      parts.push('A biztonságos kitöltőablak bezárult. Az értéket nem látom, csak azt, hogy sikerült-e elmenteni vagy kitölteni.');
    } else if (name === 'shop_product') {
      parts.push(/^Hiba:/.test(result) ? result : `${result}\n\n_A termékadatokat áruház-semlegesen olvastam ki (JSON-LD, microdata, Open Graph vagy ár-selector). A kosárba a kosár-kártyával kerül._`);
    } else if (name === 'basket_add' || name === 'basket_update' || name === 'basket_remove' || name === 'basket_show') {
      parts.push(`${result}\n\n_A kosár-kártya a válasz alatt látható: áruházak szerinti csoportok, kiszállítás és végösszeg._`);
    } else if (name === 'basket_clear') {
      parts.push(result);
    } else if (name === 'shop_search') {
      parts.push(result);
    } else if (name === 'shop_profile' || name === 'shop_setup') {
      parts.push(result);
    } else if (name === 'shop_checkout') {
      parts.push(result);
    } else if (['job_start', 'job_list', 'job_status', 'job_cancel', 'job_resume', 'macro_list', 'macro_run', 'macro_record_start', 'macro_record_stop', 'macro_delete', 'undo_last', 'undo_list', 'watch_add', 'watch_list', 'watch_remove', 'watch_toggle'].includes(name)) {
      parts.push(result);
    } else {
      parts.push(`Az eszköz (${name}) eredménye: ${result.slice(0, 500)}`);
    }
  });
  return {
    content: parts.length ? `${parts.join('\n\n')}\n\n${DEMO_FOOTER}` : DEMO_FOOTER,
    toolCalls: []
  };
}

/* ---- demó: helynév és pénznem felismerése a magyar kérdésből ---- */
const PLACE_STOP = new Set(('milyen hogyan hogy mennyi mennyire mi mit hol hova honnan van lesz ma most holnap hétvégén hétvégére időjárás időjárást időjárásra idő az a egy kérem kérlek mondd meg nálam itt helyzetem helyem pontos alapján szerint hőmérséklet esni fog eső havazás szél fok várható előrejelzés nap napi heti hét hétvégi útvonal útvonaltervezés útvonaltervezést google maps térkép autóval kocsival gyalog busszal vonattal kerékpárral biciklivel szeretnék szeretném eljutni jutok érek alatt kérdezni jelenleg kint kinn treeai szia helló légyszi kérném megtudnám érdekelne miért mikor meddig mennyit hány fokos hideg meleg jó szép rossz esik vajon azért mert és de is nem igen merre menjek menjünk megyek megy kell kéne lehet tudnád tudnál megmondanád megmondaná úti cél célállomás innen onnan otthonról otthon helyemről helyzetemből házunktól irodából segíts segítenél mutasd add adj írj készíts csinálj nézd nézz keresd keress kérdés válasz reggel este délután éjjel hajnalban mostanában éppen épp térkép útvonalat').split(/\s+/));
const PLACE_SUFFIX = [['ról', 'from'], ['ről', 'from'], ['ból', 'from'], ['ből', 'from'], ['tól', 'from'], ['től', 'from'], ['ban', 'in'], ['ben', 'in'], ['nál', 'in'], ['nél', 'in'], ['ba', 'to'], ['be', 'to'], ['ra', 'to'], ['re', 'to']];

/** Nagybetűs szavak a szövegből, a magyar toldalékok levágásával (Bécsbe → Bécs, Budapestről → Budapest). */
function placeCandidates(text) {
  const words = String(text || '').match(/[A-ZÁÉÍÓÖŐÚÜŰ][a-záéíóöőúüű]+/g) || [];
  const out = [];
  for (const w of words) {
    const low = w.toLowerCase();
    if (PLACE_STOP.has(low)) continue;
    let name = w; let suffix = 'none';
    for (const [end, kind] of PLACE_SUFFIX) {
      if (low.length > end.length + 2 && low.endsWith(end)) { name = w.slice(0, -end.length); suffix = kind; break; }
    }
    if (suffix === 'none' && low.length >= 7) {
      for (const end of ['on', 'en', 'ön']) if (low.endsWith(end)) { name = w.slice(0, -end.length); suffix = 'in'; break; }
    }
    const nl = name.toLowerCase();
    if (PLACE_STOP.has(nl) || nl.length < 2) continue;
    out.push({ raw: w, name, suffix });
  }
  return out;
}

const CUR_WORDS = [
  ['AUD', /(ausztrál dollár|aud\b)/], ['CAD', /(kanadai dollár|cad\b)/],
  ['EUR', /(euró|euro\b|eur\b)/], ['USD', /(dollár|dollar\b|usd\b)/], ['HUF', /(forint|huf\b)/], ['GBP', /(font\b|gbp\b)/],
  ['CHF', /(frank\b|chf\b)/], ['JPY', /(jen\b|jpy\b)/], ['PLN', /(złoty|zloty|pln\b)/], ['CZK', /(cseh korona|czk\b)/],
  ['RON', /(román lej|lej\b|ron\b)/], ['SEK', /(svéd korona|sek\b)/], ['NOK', /(norvég korona|nok\b)/], ['DKK', /(dán korona|dkk\b)/],
  ['CNY', /(jüan|yuan\b|cny\b)/], ['TRY', /(török líra|try\b)/], ['INR', /(rúpia|inr\b)/]
];
/** Mely pénznemeket említi a szöveg (kód szerint, említési sorrendben). */
function currenciesIn(text) {
  let t = String(text || '').toLowerCase();
  const out = [];
  for (const [code, re] of CUR_WORDS) {
    if (re.test(t)) { out.push(code); t = t.replace(new RegExp(re.source, 'g'), ' '); }
  }
  return out;
}

const MONTH_WORDS = [['január', 'jan'], ['február', 'feb'], ['március', 'már'], ['április', 'ápr'], ['május', 'máj'], ['június', 'jún'], ['július', 'júl'], ['augusztus', 'aug'], ['szeptember', 'szept'], ['október', 'okt'], ['november', 'nov'], ['december', 'dec']];

function demoDecide(text, toolNames, messages) {
  const t = (text || '').toLowerCase();
  const has = (name) => toolNames.has(name);
  const hasPrevAssistant = messages.some((m) => m.role === 'assistant');
  const toolCall = (name, args) => [{
    id: `demo_${Date.now()}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) }
  }];

  // Több üzenet egymás után (send_message): úgy, ahogy egy emberi munkatárs írna a chatben.
  if (MULTI_RE.test(text) && has('send_message')) {
    return { content: '', toolCalls: toolCall('send_message', { text: DEMO_MULTI_LINES[0] }) };
  }

  // 0.3.0 – háttérfeladatok, makrók, visszavonás, mappa-figyelők (demó ágak).
  // Háttérfeladat indítása (a TreeBit is adhat munkát a TreeByte-nak): „Indíts háttérfeladatot Byte-nak: …”
  if (has('job_start') && /(háttérfeladat|háttér feladat|háttérben|bízd (?:byte|rá|egy treebyte)|adj munkát|adjon munkát|dolgozzon a háttérben|fusson a háttérben|job_start)/.test(t) && !/(milyen|mik|mi fut|listáz|állapota|állítsd le|szakítsd meg|folytasd)/.test(t)) {
    let instruction = text.replace(/^.*?(?:háttérfeladatot|háttérfeladat|háttérben|job_start)\s*(?:byte-nak|byte-nak|a byte-nak|egy treebyte-nak)?\s*[:\-–]?\s*/i, '').trim();
    if (!instruction || instruction.length < 4) instruction = text.trim();
    const title = instruction.replace(/\s+/g, ' ').slice(0, 60);
    return { content: `Elindítom a háttérfeladatot Byte-nak: „${title}”. Közben nyugodtan folytathatjuk a munkát; amikor kész vagy elakad, ide is elküldöm az eredményt.`, toolCalls: toolCall('job_start', { agent: 'Byte', title, instruction }) };
  }
  if (has('job_list') && /(milyen háttérfeladat|háttérfeladat(?:ok)?(?: vannak| listája|at)?\b.*(?:fut|van|vannak|list)|mik futnak|mi fut a háttérben|háttérben futó|háttérfeladatokat|job_list)/.test(t)) {
    return { content: 'Megnézem a háttérfeladatokat.', toolCalls: toolCall('job_list', {}) };
  }
  // Makró felvétele: „Vedd fel makróba a napi jelentést: …” / „Vedd fel, amit most csinálsz, makróba”
  if (has('macro_record_start') && /(makróba|műveletsorba|receptként|makrót készít|makrót vesz|makró felvétel|vedd fel.*(?:makró|műveletsor)|vegyél fel.*(?:makró|műveletsor)|rögzítsd.*(?:makró|műveletsor)|kezdd el a felvételt|felvételt indít|macro_record_start)/.test(t) && !/(állítsd le|állítsd meg|fejezd be|futtasd|játszd)/.test(t)) {
    let name = '';
    const q = /[„"]([^”"]{2,50})[”"]/.exec(text);
    if (q) name = q[1].trim();
    if (!name) { const m = /(?:makróba|műveletsorba|receptként)\s*(?:a\s+|az\s+)?([^:.!?]{2,50})/i.exec(text); if (m) name = m[1].trim(); }
    if (!name) { const m = /(?:makró|műveletsor|recept)\s*(?:a\s+|az\s+)?([^:.!?]{2,50})/i.exec(text); if (m) name = m[1].replace(/^(felvétel|felvétele|rögzítés)$/i, '').trim(); }
    if (!name) name = 'Demó makró';
    return { content: `Elkezdem a(z) „${name}” makró felvételét. Mostantól minden sikeres műveletet feljegyzek – csináld végig a folyamatot, és amikor kész, írd meg: „állítsd le a felvételt”.`, toolCalls: toolCall('macro_record_start', { name: name.slice(0, 60), description: 'A demó módban felvett műveletsor.' }) };
  }
  if (has('macro_record_stop') && /(állítsd le a felvételt|állítsd meg a felvételt|fejezd be a felvételt|vége a felvételnek|kész a felvétel|stop.*felvétel|macro_record_stop)/.test(t)) {
    return { content: 'Leállítom a makró felvételét, és elmentem receptként.', toolCalls: toolCall('macro_record_stop', {}) };
  }
  if (has('macro_run') && /(futtasd|játszd le|játszd újra|hajtsd végre|indítsd újra|ismételd meg)\b.*(makró|recept)|(?:makró|recept)\w*\s+(?:futtatása|lejátszása)|macro_run/.test(t)) {
    let name = '';
    const q = /[„"]([^”"]{2,60})[”"]/.exec(text);
    if (q) name = q[1].trim();
    if (!name) { const m = /(?:futtasd|játszd le|játszd újra|hajtsd végre|indítsd újra|ismételd meg)\s+(?:(?:a\(z\)|az|a)\s+)?(.+?)\s+(?:makrót|makrót|receptet|műveletsort)/i.exec(text); if (m) name = m[1].trim(); }
    if (!name) { const m = /(?:futtasd|játszd le|játszd újra|hajtsd végre)\s+(?:(?:a\(z\)|az|a)\s+)?(.+?)\s*(?:makró|recept)/i.exec(text); if (m) name = m[1].trim(); }
    return { content: `Lejátszom a(z) „${name || 'makró'}” makrót lépésről lépésre.`, toolCalls: toolCall('macro_run', { name: name || '' }) };
  }
  if (has('macro_list') && /(milyen makró|makrók vannak|makró lista|listázd a makrókat|mik a makrók|milyen recept|makró_list|milyen műveletsor)/.test(t)) {
    return { content: 'Megnézem a felvett makrókat.', toolCalls: toolCall('macro_list', {}) };
  }
  if (has('macro_delete') && /(töröld|vegyél le|dobd el)\b.*(makrót|makrót|receptet)/.test(t)) {
    const q = /[„"]([^”"]{2,60})[”"]/.exec(text);
    const m = /(?:töröld|vegyél le|dobd el)\s+(?:(?:a\(z\)|az|a)\s+)?(.+?)\s+(?:makrót|makrót|receptet)/i.exec(text);
    return { content: 'Törlöm a makrót.', toolCalls: toolCall('macro_delete', { name: (q ? q[1] : (m ? m[1] : '')).trim() }) };
  }
  // Visszavonás: „Vond vissza az utolsó műveletet”, „mégis vissza”, „visszavonás”
  if (has('undo_list') && /(mi vonható vissza|visszavonási (?:előzmény|lista|napló)|milyen művelet vonható|undo_list)/.test(t)) {
    return { content: 'Megnézem, mi vonható vissza.', toolCalls: toolCall('undo_list', {}) };
  }
  if (has('undo_last') && /(vondd? vissza|vonja vissza|visszavonás|mégis vissza|visszaállítsd|visszaállítom|undo_last|visszavonom|legyen visszavonva)/.test(t)) {
    const n = /(\d+)\s*(?:művelet|műveletet|lépés|lépést)/.exec(t);
    return { content: n ? `Visszavonom az utolsó ${n[1]} műveletet.` : 'Visszavonom a legutóbbi műveletet.', toolCalls: toolCall('undo_last', n ? { n: Number(n[1]) } : {}) };
  }
  // Mappa-figyelő: „Figyeld a Letöltések mappát, és dolgozd fel az új számlákat”
  if (has('watch_list') && /(mappa-?figyelő|mappafigyelő|figyelők vannak|milyen figyelő|watch_list)/.test(t) && /(milyen|vannak|listázd|mutasd|nézd meg|mik)/.test(t)) {
    return { content: 'Megnézem a beállított mappa-figyelőket.', toolCalls: toolCall('watch_list', {}) };
  }
  if (has('watch_add') && /(figyeld|figyelj|figyelőt|mappa-?figyelő|mappafigyelő|watch_add|ha új (?:fájl|számla|letöltött)|új fájl (?:jön|érkezik|kerül))/.test(t)) {
    let folder = '';
    const pm = /([A-Za-z]:\\[^\s,;:"']+|\/[\w.\-/]+)/.exec(text);
    if (pm) folder = pm[1];
    if (!folder) { const fm = /(?:a\s+|az\s+)?([\wÁÉÍÓÖŐÚÜŰáéíóöőúüű.-]+)\s+mapp[áa]t?\b/i.exec(text); if (fm) folder = fm[1]; }
    if (!folder) folder = 'Letöltések';
    let instruction = '';
    const cm = /:\s*([\s\S]+)$/.exec(text);
    if (cm) instruction = cm[1].trim();
    if (!instruction) instruction = 'Új fájl érkezett a figyelt mappába: {{file}} ({{folder}}). Nézd meg, és dolgozd fel a felhasználó kérése szerint: ' + text.slice(0, 200);
    return { content: `Beállítom a(z) „${folder}” mappa figyelését. Ha új fájl érkezik bele, a rendszer magától elindít egy háttérfeladatot, és feldolgozza.`, toolCalls: toolCall('watch_add', { folder, instruction }) };
  }

  // Időjárás: a pontos helyzethez kötött kérdés (place nélkül → a rendszer a helyzetet használja, engedélykéréssel),
  // vagy egy megnevezett város („Milyen az idő Bécsben?” → place: "Bécs").
  if (has('weather_forecast') && /(időjárás|időjárást|időjárásra|időjárásról|időjárást|milyen (?:az |lesz az |lesz )?idő\b|milyen idő|eső|havazás|hőmérséklet|(?:hány|mennyi) fok|fokos|\d+\s*(?:°|fok)|szél\b|vihar|zivatar|felhő|napos|esni fog|esik az eső|mikor esik)/.test(t)) {
    const days = /(hét|heti|hétvég|5 nap|öt nap|napi)/.test(t) ? 5 : 3;
    const cand = placeCandidates(text).filter((c) => c.suffix !== 'from')[0];
    if (cand) return { content: `Megnézem az időjárást: ${cand.name}.`, toolCalls: toolCall('weather_forecast', { place: cand.name, days }) };
    return { content: 'Megnézem az időjárást a pontos helyzeted alapján.', toolCalls: toolCall('weather_forecast', { days }) };
  }

  // Útvonaltervezés: „Hogyan jutok el Bécsbe?”, „Útvonal innen Bécsbe autóval”, „Budapestről Bécsbe mennyi idő alatt érek?”
  if (has('route_plan') && /(útvonal|útvonaltervez|hogyan jutok|hogy jutok|hogyan jussak|hogy jussak|merre menjek|merre induljak|google maps|google térkép|mennyi idő alatt érek|mennyi idő az út|távolság|eljutok|eljutni)/.test(t)) {
    const mode = /(gyalog|séta|sétálva|gyalogszerrel)/.test(t) ? 'walking' : /(kerékpár|bicikli|biciklivel|bringával)/.test(t) ? 'cycling' : /(busszal|vonattal|tömegközleked|metróval|villamossal|hévvel)/.test(t) ? 'transit' : 'driving';
    const cands = placeCandidates(text);
    const fromC = cands.find((c) => c.suffix === 'from');
    const toC = cands.find((c) => c.suffix === 'to') || cands.find((c) => c !== fromC && c.suffix !== 'from');
    if (toC) {
      const args = { to: toC.name, mode };
      if (fromC) args.from = fromC.name;
      return {
        content: fromC ? `Megtervezem az útvonalat: ${fromC.name} → ${toC.name}.` : `Megtervezem az útvonalat innen: ${toC.name}.`,
        toolCalls: toolCall('route_plan', args)
      };
    }
  }

  // Pontos helyzet lekérése.
  if (has('get_location') && /(hol vagyok|pontos helyzet|helyzetem|helyem\b|helyadat|gps|melyik városban|melyik országban|hol tartózkodom|aktuális hely|a helyzetemet|hol található vagyok)/.test(t)) {
    return { content: 'Megnézem a pontos helyzetedet.', toolCalls: toolCall('get_location', {}) };
  }

  // Diagram készítése számokból: „Készíts diagramot: 10, 20, 35, 28” (ha nincs benne legalább két szám, továbbengedjük az árfolyam-ág felé).
  if (has('make_chart') && /(diagram|grafikon|chart|ábra|oszlopdiagram|kördagram|kördiagram|vonaldiagram)/.test(t)) {
    const nums = (String(text).replace(/(\d),(\d)/g, '$1.$2').match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => Number.isFinite(n));
    if (nums.length >= 2) {
      const type = /(oszlop|bar\b|bar-)/.test(t) ? 'bar' : /(kör|pie|torta)/.test(t) ? 'pie' : 'line';
      const months = [];
      for (const [word, short] of MONTH_WORDS) if (new RegExp(`\\b${word}`).test(t)) months.push(short);
      const labels = months.length === nums.length ? months : nums.map((_, i) => String(i + 1));
      const topic = /(bevétel\w*|kiadás\w*|költség\w*|eladás\w*|forgalom\w*|látogató\w*|hőmérséklet\w*|súly\w*|pontszám\w*|eredmény\w*)/.exec(t);
      const title = topic ? topic[1][0].toUpperCase() + topic[1].slice(1) : 'Diagram';
      const unit = /(%|százalék)/.test(t) ? '%' : /(forint|ft\b)/.test(t) ? 'Ft' : /\bdb\b/.test(t) ? 'db' : '';
      return {
        content: 'Elkészítem a diagramot.',
        toolCalls: toolCall('make_chart', { title, type, labels, series: [{ name: topic ? title : 'Érték', values: nums.slice(0, labels.length) }], unit })
      };
    }
  }

  // Árfolyamok: ECB napi árfolyamok + idősor-diagram + táblázat.
  if (has('fx_rates') && /(árfolyam|árfolyamok|árfolyamot|árfolyama|árfolyamát|átvált|valuta|deviza|euró|forint|dollár|frank\b|jen\b|font\b|korona\b|złoty|lej\b|\b(?:huf|usd|gbp|chf|jpy|eur|pln|czk|ron|sek|nok|dkk|aud|cad|cny|try|inr)\b)/.test(t)) {
    const mentioned = currenciesIn(text);
    let base = 'EUR';
    if (mentioned.includes('EUR')) base = 'EUR';
    else if (mentioned.includes('USD')) base = 'USD';
    else if (mentioned.includes('GBP')) base = 'GBP';
    else if (mentioned.includes('CHF')) base = 'CHF';
    let symbols = mentioned.filter((c) => c !== base);
    if (!symbols.length) symbols = base === 'USD' ? ['HUF', 'EUR'] : ['HUF', 'USD'];
    const days = /(év|365|éves|egy év)/.test(t) ? 365 : /(hónap|30 nap|havi|egy hónap)/.test(t) ? 30 : /(hét|heti|7 nap)/.test(t) ? 7 : 14;
    return { content: `Megnézem az árfolyamokat (${base} → ${symbols.join(', ')}) az elmúlt ${days} napra.`, toolCalls: toolCall('fx_rates', { base, symbols, days }) };
  }

  // Szerkesztő („+ File”): célzott szerkesztés demó módban. Csak a megadott részt cseréli ki.
  // Bevásárlókosár több áruházból (0.2.9): termékoldal beolvasása, kosárba tétel, kosár, cím/kártya, checkout.
  const demoStoreNames = ['tesco', 'auchan', 'interspar', 'spar', 'penny', 'lidl', 'aldi', 'rossmann', 'mediamarkt', 'alza', 'emag', 'ikea'];
  const demoStoreHit = demoStoreNames.find((s) => new RegExp(`\\b${s}\\b`).test(t)) || (/dm\b|dm\-/.test(t) ? 'dm' : '');
  const shopUrl = (String(text).match(/https?:\/\/[^\s,;)]+/i) || [])[0] || '';
  if (has('shop_product') && shopUrl && /(kosár|kosar|termék|termek|árat|árát|nézd meg|shop_product|tedd be|hozzáad|rendelj|vásárolj|bevásárl)/i.test(t)) {
    return { content: 'Megnézem a termékoldalt, és kiolvasom az adatait (név, márka, ár).', toolCalls: toolCall('shop_product', { url: shopUrl }) };
  }
  if (has('shop_setup') && /(szállítási cím|szallitasi cim|bankkártya|kártyaadat|fizetési adat|szállítási adat|szallitasi adat)/.test(t) && /(add meg|megadom|megadnám|megadná|mentsd|ments el|elment|beállít|be kell adni|bekér|kérd be|shop_setup|beír|megadni|meg kell adni|vedd fel|vegyél fel|fel kell venni|felveszem|rögzítsd|beírom|meg kell adnom)/.test(t)) {
    return { content: 'Megnyitom a titkos ablakot a szállítási címhez és a bankkártyához. Csak egyszer adod meg őket, az értékeket nem látom.', toolCalls: toolCall('shop_setup', {}) };
  }
  if (has('shop_checkout') && /(fizesd ki|fizetés|fizetek|fizetni szeretn|fizetnék|checkout|rendelés leadása|rendeld meg|leadom a rendelést|jóváhagyom a fizetést|shop_checkout)/.test(t) && !/(ne fizess|ne rendelj)/.test(t)) {
    return { content: 'Előkészítem a fizetést: a teljes kosarat és a végösszeget jóváhagyásra eléd tárom. A Megrendelés gombot nem nyomom meg.', toolCalls: toolCall('shop_checkout', {}) };
  }
  if (has('shop_profile') && /(mentett cím|mentett kártya|van mentett|fizetési adataim|szállítási adataim|shop_profile|mentett adataim)/.test(t)) {
    return { content: 'Megnézem, van-e mentett szállítási cím és bankkártya.', toolCalls: toolCall('shop_profile', {}) };
  }
  if (has('basket_clear') && /(ürítsd a kosarat|ürítsd ki a kosarat|töröld a kosarat|kosár törlése|kosár ürítése|basket_clear)/.test(t)) {
    return { content: 'Kiürítem a bevásárlókosarat.', toolCalls: toolCall('basket_clear', {}) };
  }
  if (has('basket_remove') && /(vedd ki|töröld|vegyél ki)/.test(t) && /kosárb[óo]l/.test(t)) {
    const m = /kosárb[óo]l[:\s]+(.+)$/i.exec(text);
    return { content: 'Kiveszem a tételt a kosárból.', toolCalls: toolCall('basket_remove', { item: (m ? m[1] : text).trim().slice(0, 80) }) };
  }
  if (has('basket_update') && /(mennyiség|darabszám|db-ra|darabra)/.test(t) && /kosár/.test(t)) {
    const num = /(\d+)\s*(?:db|darab|ra|re)?\b/.exec(text);
    const m = /a\s+(.+?)\s+(?:mennyiség|darabszám)/i.exec(text) || /kosárban[:\s]+(.+)$/i.exec(text);
    if (num && m) return { content: 'Módosítom a mennyiséget a kosárban.', toolCalls: toolCall('basket_update', { item: m[1].trim().slice(0, 80), qty: Number(num[1]) }) };
  }
  if (has('basket_show') && /(mutasd a kosarat|mi van a kosárban|kosár tartalma|összesített kosár|bevásárlókosár|kosár-kártya|kosar kártya|mutasd a bevásárlókosarat|nézd meg a kosarat|basket_show)/.test(t)) {
    return { content: 'Megjelenítem az összesített bevásárlókosarat áruházak szerint.', toolCalls: toolCall('basket_show', {}) };
  }
  if (has('basket_add') && !shopUrl && /(kosárba|tedd be|hozzáad|rendelj)/.test(t) && !/mutasd|kosárba tett/.test(t)) {
    const rest = text.replace(/^.*?kosárba[:\s]+/i, '').trim();
    const qtyM = /(\d+)\s*(?:db|darab)\b/i.exec(rest);
    const priceM = /(\d[\d\s.,]*)\s*(?:Ft|HUF)\b/i.exec(rest);
    const name = rest.replace(/^(\d+)\s*(?:db|darab)\s*/i, '').replace(/\d[\d\s.,]*\s*(?:Ft|HUF)\b/i, '').replace(/\b(a|az)\s+(tesco|auchan|interspar|spar|penny|lidl|aldi|rossmann|mediamarkt|alza|emag|ikea|dm)(ból|ban|ben|ből)?\b/i, '').replace(/[–—-]\s*$/, '').trim();
    if (name && name !== rest.replace(/^.*?kosárba[:\s]+/i, '').trim() || priceM || qtyM) {
      const price = priceM ? Number(priceM[1].replace(/\s/g, '').replace(/\./g, '').replace(',', '.')) : undefined;
      if (name) return { content: 'Beteszem a terméket a kosárba.', toolCalls: toolCall('basket_add', { name: name.slice(0, 120), price: Number.isFinite(price) ? price : undefined, qty: qtyM ? Number(qtyM[1]) : 1, store: demoStoreHit }) };
    }
  }
  if (has('shop_search') && /(keress|keresd|keres|hol van|hol kapható|legolcsóbb|vásárolj|rendelj)/.test(t) && /(áruház|bolt|tesco|auchan|interspar|spar|penny|lidl|aldi|rossmann|dm\b|mediamarkt|alza|emag|ikea|termék|tej|kávé|kenyér|vaj|sajt|tojás|alma|víz|ásványvíz|mosószer|papír)/.test(t)) {
    let q = text.replace(/^\s*(kérlek[,\s]+)?(keress|keresd|keres|keress rá|vásárolj|rendelj|hol van|hol kapható|legolcsóbb)\s*/i, '').replace(/\b(áruházban|áruházból|boltban|a(z)?\s+(tesco|auchan|interspar|spar|penny|lidl|aldi|rossmann|mediamarkt|alza|emag|ikea|dm)(ban|ból|ben|ből)?)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (q.length >= 2) return { content: `Keresek: ${q}${demoStoreHit ? ` (${demoStoreHit})` : ''}.`, toolCalls: toolCall('shop_search', { query: q, store: demoStoreHit }) };
  }

  // Szerkesztő („+ File”): célzott szerkesztés demó módban. Csak a megadott részt cseréli ki.
  const edWord = /(szerkesztő|szerkesztőben|szerkesztőbe|editor_|\+ file)/.test(t);
  if (edWord && has('editor_edit') && /(cseréld|javítsd|módosítsd|változtasd|írj át)/.test(t)) {
    const m = /[„"]([^”"]+)[”"][^„"]*?[„"]([^”"]+)[”"]/.exec(text);
    if (m) return {
      content: 'Célzottan szerkesztem a szerkesztő dokumentumát: csak a megadott részt cserélem ki.',
      toolCalls: toolCall('editor_edit', { find: m[1], replace: m[2] })
    };
  }
  if (edWord && has('editor_list') && /(mi van|mi szerepel|listázd|melyik|milyen dokumentum|nyitva)/.test(t)) {
    return { content: 'Megnézem, mi van a szerkesztőben.', toolCalls: toolCall('editor_list', {}) };
  }
  if (edWord && has('editor_read') && /(olvasd|nézd meg|mi áll|tartalma|mutasd)/.test(t)) {
    return { content: 'Elolvasom a szerkesztő dokumentumát.', toolCalls: toolCall('editor_read', {}) };
  }
  // Fájltudás: minden TreeBit és TreeByte eléri; a „fájl” szót is tartalmazza, ezért a write_file előtt vizsgáljuk.
  const fkWord = /(fájltudás|fájltudas|fájltár|fajltar|file knowledge|fk_)/.test(t);
  if (fkWord && has('fk_write') && /(írj|szerkeszd|módosítsd|készíts|hozz létre|ments|tegyél|módosít|javítsd|fogalmazd)/.test(t)) {
    const titleMatch = text.match(/(?:fájltudásba|fájltárba|fájltudásban|fájltárban)[,\s:–—-]+(?:egy\s+|a\s+|az\s+)?([\w\-áéíóöőúüű]+\.(?:md|txt|json|csv|js|html))/i);
    const name = titleMatch ? titleMatch[1] : 'jegyzet.md';
    const body = /(?:tartalma|tartalom|szövege|tartalmazzon)[:\s]+([\s\S]+)$/i.exec(text);
    const content = body && body[1].trim().length > 2
      ? `# ${name.replace(/\.[a-z0-9]+$/i, '')}\n\n${body[1].trim()}\n`
      : `# ${name.replace(/\.[a-z0-9]+$/i, '')}\n\nEzt a fájlt a TreeAI demó írta a közös Fájltudásba.\n\n- Minden TreeBit és TreeByte chat eléri.\n- A felhasználó a jobb oldali Fájltudás panelen szerkesztheti.\n- Az AI az fk_list / fk_read / fk_write eszközökkel dolgozik vele.\n`;
    return {
      content: 'Megírom a fájlt a közös Fájltudásba, hogy minden TreeBit és TreeByte chat elérje.',
      toolCalls: toolCall('fk_write', { path: name, content })
    };
  }
  if (fkWord && has('fk_list') && /(mi van|listázd|listáz|nézd meg|nézz rá|olvasd|mi szerepel|mik vannak|milyen fájl)/.test(t)) {
    return {
      content: 'Megnézem, mi van a közös Fájltudásban.',
      toolCalls: toolCall('fk_list', {})
    };
  }
  if (has('write_file') && /(fájl|file|dokumentum)/.test(t) && /(készíts|írj|ments|csinálj|hozz létre|generálj)/.test(t)) {
    return {
      content: 'Elkészítem a fájlt a munkaterületeden.',
      toolCalls: toolCall('write_file', {
        path: 'demo/udvozlo.md',
        content: '# Üdvözöl a TreeAI demó\n\nEzt a fájlt egy TreeByte ügynök hozta létre a saját munkaterületén.\n\n- A fájl a Fájlok panelen megjelenik.\n- A felhasználó átveheti, szerkesztheti vagy törölheti.\n- Valódi modellnél ide bármilyen dokumentum vagy kód kerülhet.\n'
      })
    };
  }
  if (has('note_create') && /jegyzet/.test(t) && /(készíts|írj|ments|csinálj|hozz létre)/.test(t)) {
    return {
      content: 'Megnyitom a jegyzetfüzetet és létrehozom a jegyzetet.',
      toolCalls: toolCall('note_create', {
        title: 'Demó jegyzet',
        body: '# Demó jegyzet\n\nEz egy igazi jegyzet a TreeAI notebookjában.\n\n- [ ] Szerkeszd át nyugodtan\n- [ ] Nézd meg előnézetben\n\n> A jegyzetek helyben, a védett adatmappában tárolódnak.'
      })
    };
  }
  if (has('memory_add') && /(jegyezz meg|emlékezz|memóri)/.test(t)) {
    const fact = text.replace(/^(jegyezz meg|emlékezz|emlékezz rá,? hogy|jegyezd meg,? hogy)\s*/i, '').trim() || text;
    return { content: 'Elmentem a memóriámba.', toolCalls: toolCall('memory_add', { fact }) };
  }
  if (has('search_files') && /(keress|keres|találj).*(fájl|file|dokumentum)|fájl.*(keres|talál)/.test(t)) {
    const q = text.replace(/.*?(?:keress|keres|találj)\s*(?:egy|egyik|valami)?\s*/i, '').replace(/(fájlt|fájlt a gépen|fájlokat|filet).*$/i, '').trim() || '.md';
    return { content: 'Megnézem, mi van a munkaterületen.', toolCalls: toolCall('search_files', { query: q || '.md' }) };
  }
  if (has('web_fetch') && /https?:\/\/[^\s]+/i.test(text) && /(olvasd el|olvasd|foglald össze|elemezd|tartalmát|szövegét|mi van)/.test(t)) {
    const urlMatch = text.match(/https?:\/\/[^\s,;)]+/i);
    return {
      content: 'Letöltöm az oldalt, és elolvasom a szövegét.',
      toolCalls: toolCall('web_fetch', { url: urlMatch ? urlMatch[0] : 'https://example.com' })
    };
  }
  if (has('kb_search') && /(tudásbázis|tudasbazis|tudástár|saját dokumentum|dokumentumaim|anyagaim)/.test(t) && /(keres|keresd|nézz|mi van|mit mond|foglald|kérdezz)/.test(t)) {
    let q = text.replace(/^.*?(tudásbázis(?:ból|ban)?|tudástár(?:ból|ban)?)\s*/i, '').replace(/^(keresd ki|keress|keresd|nézz utána|nézd meg|hogy|mi van|mit mond)[^:,.!?]*[,:!?]?\s*/i, '').trim();
    if (!q || q.length < 2) q = text.replace(/^.*?(tudásbázis(?:ból|ban)?)\s*/i, '').trim() || text;
    q = q.replace(/^[\s:;,.!?–—-]+/, '').trim() || text;
    return {
      content: 'Megnézem a tudásbázist.',
      toolCalls: toolCall('kb_search', { query: q, limit: 5 })
    };
  }
  if (has('web_search') && !/(fájl|file|jegyzet)/.test(t) && /(keress|keresd|kutass|nézz utána|keress rá|weben|interneten)/.test(t)) {
    let q = text.replace(/^\s*(kérlek[,\s]+)?(keress rá|keress|keresd|kutass|nézz utána)[^:,.!?]*[,:!?]?\s*/i, '').replace(/\s*(a weben|az interneten|a neten|nekem|kérlek)\s*/gi, ' ').trim();
    if (!q || q.length < 2) q = text.replace(/^\s*(keress rá|keress|keresd|kutass|nézz utána)\s*/i, '').trim() || text;
    return {
      content: 'Keresek a weben, és összeszedem a találatokat.',
      toolCalls: toolCall('web_search', { query: q, max_results: 5 })
    };
  }
  if (has('browser') && /(nyisd meg|nyiss meg|nyisd|nézd meg|keress rá|böngésző)/.test(t)) {
    const urlMatch = text.match(/https?:\/\/[^\s]+/i);
    const url = urlMatch ? urlMatch[0] : 'https://example.com';
    return {
      content: 'Megnyitom az oldalt a saját böngészőmben, és elolvasom.',
      toolCalls: toolCall('browser', { action: 'read', url })
    };
  }
  if (has('run_shell') && /(futtass|parancs|shell|terminál)/.test(t)) {
    return {
      content: 'Egy rövid demóparancsot futtatok – ehhez a jóváhagyásodat fogom kérni.',
      toolCalls: toolCall('run_shell', { command: 'echo Hello from TreeAI' })
    };
  }
  if (has('request_secret') && /(jelszó|titok|bankkártya|kártyaadat)/.test(t)) {
    return {
      content: 'Ehhez biztonságos kitöltőablakot nyitok, hogy az értéket ne lássam.',
      toolCalls: toolCall('request_secret', {
        label: 'Demó jelszó',
        kind: 'password',
        reason: 'A demó bemutatja a külön titokbeviteli ablakot. Az érték soha nem kerül a beszélgetésbe.'
      })
    };
  }
  const mcpNames = [...toolNames].filter((n) => String(n).startsWith('mcp__'));
  if (mcpNames.length && /(mcp|model context)/i.test(text)) {
    const chosen = mcpNames.find((n) => /echo_text$/.test(n)) || mcpNames[0];
    const args = /echo_text$/.test(chosen) ? { text: 'Szia TreeAI, itt az MCP szerver!' } : (/add_numbers$/.test(chosen) ? { a: 2, b: 3 } : {});
    return {
      content: 'Megszólítom a csatlakoztatott MCP szervert, és a jóváhagyásodat fogom kérni az eszközhíváshoz.',
      toolCalls: toolCall(chosen, args)
    };
  }
  if (has('task_create') && /feladat/.test(t) && /(készíts|adj|hozz létre|írj)/.test(t)) {
    return {
      content: 'Felvettem a feladatot a közös táblára.',
      toolCalls: toolCall('task_create', { title: text.slice(0, 100), description: 'A demó módban létrehozott feladat.' })
    };
  }

  if (/^(szia|helló|hello|hali|hi|jó (reggelt|estét|napot))/i.test(text)) {
    return {
      content: `Szia! 🌿 **Demó módban** vagyok, API kulcs nélkül, de az alkalmazás minden felülete működik. Kipróbálhatod: kérj tőlem egy fájlt („Készíts egy fájlt!”), egy jegyzetet, vagy nyisd meg a Beállításokat egy valódi modellhez.\n\n_Amit most írtál:_ „${text.slice(0, 300)}”`
    };
  }
  return {
    content: `**Demó válasz** (API kulcs nélkül)\n\nEzt írtad: „${text.slice(0, 500)}”\n\nA demó mód nem valódi nagy nyelvi modell, csak az alkalmazás felületeit és eszközeit mutatja be. Valódi beszélgetéshez nyisd meg a bal alsó sarokban a **Beállításokat**, és adj meg egy OpenAI-kompatibilis szolgáltatót (OpenAI, OpenRouter, Ollama vagy egyéni cím).\n\n${hasPrevAssistant ? '' : 'Tipp: kérj egy fájlt, jegyzetet, feladatot, vagy böngészőműveletet – a demó ezeket végigcsinálja.'}`
  };
}

module.exports = { normalizeBaseUrl, listModels, testConnection, streamChat, cleanGeminiSchema, buildGeminiBody, buildAnthropicBody, GEMINI_SCHEMA_KEYS, demoDecide, demoAfterTools, modelSupportsReasoning, normReasoning, REASONING_LEVELS };
