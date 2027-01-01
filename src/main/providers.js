'use strict';
/*
 * TreeAI – szolgáltatói előbeállítások (0.3.6)
 * ---------------------------------------------
 * Cherry Studio szintű, „csak írd be az API kulcsot” élmény: minden szolgáltatónak
 * van alapértelmezett végpontja (base URL), kész modelllistája és képmodell-listája.
 * A chat szolgáltatót a Beállításokban, a chatenkénti modellválasztóban
 * („preset|modell” alak, pl. „nvidia|meta/llama-3.3-70b-instruct”) és a képgenerálásnál
 * (külön kép szolgáltató és képmodell) is lehet váltani.
 *
 * A „type” a hívási protokollt jelöli: demo | anthropic | gemini | openai-kompatibilis
 * (minden más: openai, deepseek, groq, openrouter, mistral, xai, nvidia, together,
 * fireworks, cerebras, perplexity, ollama, lmstudio, custom).
 * Megjegyzés: a Stability AI képgeneráló REST végpontjai (v2beta stable-image generate core/sd3/ultra)
 * 2026 végén 410 „endpoint_sunset” választ adnak, ezért a Stability nem szerepel a kínált kép szolgáltatók között.
 */
const PRESETS = [
  {
    id: 'demo', name: 'Demó (kulcs nélkül)', type: 'demo', baseUrl: '', keyUrl: '',
    note: 'Beépített minta válaszok és helyi mintakép – internet és kulcs nélkül.',
    models: ['treeai-demo'], imageModels: ['demo']
  },
  {
    id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys',
    note: 'GPT modellek és képgenerálás (gpt-image-1, dall-e-3).',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'o4-mini', 'gpt-5-mini'],
    imageModels: ['gpt-image-1', 'dall-e-3']
  },
  {
    id: 'anthropic', name: 'Anthropic (Claude)', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Claude modellek (a /models lista lekérdezhető).', models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'], imageModels: []
  },
  {
    id: 'gemini', name: 'Google Gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', keyUrl: 'https://aistudio.google.com/apikey',
    note: 'Gemini modellek és képgenerálás (gemini-2.5-flash-image, más néven Nano Banana).',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'],
    imageModels: ['gemini-2.5-flash-image', 'gemini-2.0-flash-preview-image-generation']
  },
  {
    id: 'deepseek', name: 'DeepSeek', type: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek chat és reasoner modellek.', models: ['deepseek-chat', 'deepseek-reasoner'], imageModels: []
  },
  {
    id: 'groq', name: 'Groq', type: 'groq', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys',
    note: 'Nagyon gyors nyílt modellek (Llama, GPT-OSS, Qwen).',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3-32b'], imageModels: []
  },
  {
    id: 'openrouter', name: 'OpenRouter', type: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys',
    note: 'Egy kulccsal több száz modell és képmodell (GPT, Claude, Gemini, FLUX…).',
    models: ['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash', 'deepseek/deepseek-chat', 'meta-llama/llama-3.3-70b-instruct'],
    imageModels: ['google/gemini-2.5-flash-image', 'openai/gpt-image-1', 'black-forest-labs/flux-1.1-pro', 'black-forest-labs/flux-schnell']
  },
  {
    id: 'mistral', name: 'Mistral AI', type: 'mistral', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys',
    note: 'Mistral Large, Small, Codestral.', models: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest', 'codestral-latest'], imageModels: []
  },
  {
    id: 'xai', name: 'xAI (Grok)', type: 'xai', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai/',
    note: 'Grok modellek és képmodell.', models: ['grok-4', 'grok-3', 'grok-3-mini'], imageModels: ['grok-2-image']
  },
  {
    id: 'nvidia', name: 'NVIDIA NIM', type: 'nvidia', baseUrl: 'https://integrate.api.nvidia.com/v1', keyUrl: 'https://build.nvidia.com/settings/api-keys',
    note: 'NVIDIA NIM (OpenAI-kompatibilis): Llama, Nemotron, DeepSeek, Qwen, Mistral és FLUX / Stable Diffusion kép modellek.',
    models: ['meta/llama-3.3-70b-instruct', 'nvidia/llama-3.1-nemotron-70b-instruct', 'deepseek-ai/deepseek-r1', 'qwen/qwen2.5-coder-32b-instruct', 'mistralai/mistral-large-2-instruct', 'google/gemma-3-27b-it'],
    imageModels: ['black-forest-labs/flux.1-dev', 'black-forest-labs/flux.1-schnell', 'stabilityai/stable-diffusion-xl']
  },
  {
    id: 'together', name: 'Together AI', type: 'together', baseUrl: 'https://api.together.xyz/v1', keyUrl: 'https://api.together.ai/settings/api-keys',
    note: 'Nyílt modellek és FLUX képmodellek.',
    models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct-Turbo', 'mistralai/Mixtral-8x7B-Instruct-v0.1'],
    imageModels: ['black-forest-labs/FLUX.1-schnell-Free', 'black-forest-labs/FLUX.1-dev', 'stabilityai/stable-diffusion-xl-base-1.0']
  },
  {
    id: 'fireworks', name: 'Fireworks AI', type: 'fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', keyUrl: 'https://fireworks.ai/account/api-keys',
    note: 'Nyílt modellek és FLUX képmodellek.',
    models: ['accounts/fireworks/models/llama-v3p3-70b-instruct', 'accounts/fireworks/models/deepseek-v3', 'accounts/fireworks/models/qwen2p5-coder-32b-instruct'],
    imageModels: ['accounts/fireworks/models/flux-1-schnell', 'accounts/fireworks/models/flux-1-dev', 'accounts/fireworks/models/stable-diffusion-xl-1024-v1-0']
  },
  {
    id: 'cerebras', name: 'Cerebras', type: 'cerebras', baseUrl: 'https://api.cerebras.ai/v1', keyUrl: 'https://cloud.cerebras.ai/',
    note: 'Nagyon gyors következtetés (Llama, GPT-OSS, Qwen).', models: ['llama-3.3-70b', 'gpt-oss-120b', 'qwen-3-32b', 'llama3.1-8b'], imageModels: []
  },
  {
    id: 'perplexity', name: 'Perplexity', type: 'perplexity', baseUrl: 'https://api.perplexity.ai', keyUrl: 'https://www.perplexity.ai/settings/api',
    note: 'Sonar modellek beépített webkereséssel.', models: ['sonar', 'sonar-pro', 'sonar-reasoning', 'sonar-reasoning-pro'], imageModels: []
  },
  {
    id: 'ollama', name: 'Ollama (helyi)', type: 'ollama', baseUrl: 'http://localhost:11434/v1', keyUrl: '',
    note: 'Helyi modellek a saját gépen, kulcs nélkül (az Ollama futnia kell).', models: ['llama3.1', 'qwen2.5', 'mistral', 'llava'], imageModels: []
  },
  {
    id: 'lmstudio', name: 'LM Studio (helyi)', type: 'lmstudio', baseUrl: 'http://localhost:1234/v1', keyUrl: '',
    note: 'Helyi modellek LM Studio szerverrel, kulcs nélkül.', models: ['local-model'], imageModels: []
  },
  {
    id: 'custom', name: 'Egyéni végpont (OpenAI-kompatibilis)', type: 'custom', baseUrl: '', keyUrl: '',
    note: 'Saját vagy nem listázott végpont: írd be a base URL-t és a modell nevét.', models: [], imageModels: []
  }
];
const LOCAL_TYPES = new Set(['ollama', 'lmstudio']);

function get(id) { return PRESETS.find((p) => p.id === id) || null; }
function byType(type) { return PRESETS.find((p) => p.type === type) || null; }
/** „preset|modell” alakú hivatkozás felbontása. Ha nincs preset előtag, a modell egyszerű név. */
function parseModelRef(ref) {
  const s = String(ref || '').trim();
  const i = s.indexOf('|');
  if (i > 0) {
    const preset = s.slice(0, i);
    if (get(preset)) return { preset, model: s.slice(i + 1) };
  }
  return { preset: '', model: s };
}
/** Modellhivatkozás összeállítása a modellválasztóhoz (a chatenkénti modell mentése így történik). */
function modelRef(preset, model) { return preset ? `${preset}|${model}` : String(model || ''); }
/** A szolgáltatóhoz tartozó preset azonosítója a beállított provider objektumból. */
function presetOf(provider) {
  const p = provider || {};
  if (p.preset && get(p.preset)) return p.preset;
  const t = byType(p.type);
  if (t) return t.id;
  if (p.type === 'demo' || !p.type) return 'demo';
  return 'custom';
}
/**
 * A beállított provider másolata egy preset alkalmazásával.
 * Az „egyéni” presetnél a felhasználó saját base URL-je marad; minden másnál a preset végpontja.
 */
function applyPreset(provider, presetId, model) {
  const base = { ...(provider || {}) };
  const p = get(presetId);
  if (!p) return base;
  const next = { ...base, preset: p.id, type: p.type, baseUrl: p.id === 'custom' ? (base.baseUrl || '') : p.baseUrl };
  if (model) next.model = model;
  else if (!next.model || p.id !== 'custom') next.model = p.models[0] || next.model || '';
  return next;
}
/** Az adott presethez tartozó képmodell alapértelmezés (ha a beállított képmodell ehhez a szolgáltatóhoz tartozik). */
function imageModelsFor(presetId) {
  const p = get(presetId);
  return p ? p.imageModels || [] : [];
}
/** Az összes képmodell (a választóhoz): [{ preset, provider, model, label }]. */
function allImageModels() {
  const out = [];
  for (const p of PRESETS) for (const m of p.imageModels || []) out.push({ preset: p.id, provider: p.name, model: m, label: `${p.name} – ${m}` });
  return out;
}
/** Az összes chat modell (a választóhoz): [{ preset, provider, model, ref, label }]. */
function allChatModels() {
  const out = [];
  for (const p of PRESETS) for (const m of p.models || []) out.push({ preset: p.id, provider: p.name, model: m, ref: modelRef(p.id, m), label: `${p.name} – ${m}` });
  return out;
}
/** Van-e értelme API kulcsot kérni ehhez a szolgáltatóhoz (helyi és demó nem kér). */
function needsKey(presetId) {
  const p = get(presetId);
  if (!p) return true;
  return p.type !== 'demo' && !LOCAL_TYPES.has(p.type);
}

module.exports = { PRESETS, get, byType, parseModelRef, modelRef, presetOf, applyPreset, imageModelsFor, allImageModels, allChatModels, needsKey, LOCAL_TYPES };
