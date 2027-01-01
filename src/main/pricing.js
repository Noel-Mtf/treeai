'use strict';
/*
 * Hozzávetőleges modell-árak (USD / 1 millió token) és költségbecslés.
 * A lista 2025 második felének nyilvános listaárait közelíti, tájékoztató jellegű:
 * a szolgáltatók áraitól és a kedvezményektől eltérhet. A Beállításokban megadott
 * saját ár (USD / 1M token, bemenet és kimenet) mindig felülírja a listát.
 * Ha egy modellhez nincs ár, a költség null: a felület csak a tokenszámot mutatja.
 */
const PRICES = [
  // OpenAI
  { re: /^gpt-4\.1-mini/i, input: 0.40, output: 1.60 },
  { re: /^gpt-4\.1-nano/i, input: 0.10, output: 0.40 },
  { re: /^gpt-4\.1(\b|-)/i, input: 2.00, output: 8.00 },
  { re: /^gpt-4o-mini/i, input: 0.15, output: 0.60 },
  { re: /^gpt-4o(\b|-)/i, input: 2.50, output: 10.00 },
  { re: /^o4-mini/i, input: 1.10, output: 4.40 },
  { re: /^o3-mini/i, input: 1.10, output: 4.40 },
  { re: /^o3(\b|-)/i, input: 2.00, output: 8.00 },
  { re: /^gpt-5-mini/i, input: 0.25, output: 2.00 },
  { re: /^gpt-5-nano/i, input: 0.05, output: 0.40 },
  { re: /^gpt-5(\b|-)/i, input: 1.25, output: 10.00 },
  // Anthropic Claude
  { re: /claude-haiku-4-5/i, input: 1.00, output: 5.00 },
  { re: /claude-sonnet-4(-5)?/i, input: 3.00, output: 15.00 },
  { re: /claude-opus-4(-1)?/i, input: 15.00, output: 75.00 },
  { re: /claude-3-5-haiku/i, input: 0.80, output: 4.00 },
  { re: /claude-3-5-sonnet/i, input: 3.00, output: 15.00 },
  // Google Gemini
  { re: /gemini-2\.5-pro/i, input: 1.25, output: 10.00 },
  { re: /gemini-2\.5-flash-lite/i, input: 0.10, output: 0.40 },
  { re: /gemini-2\.5-flash/i, input: 0.30, output: 2.50 },
  { re: /gemini-2\.0-flash-lite/i, input: 0.075, output: 0.30 },
  { re: /gemini-2\.0-flash/i, input: 0.10, output: 0.40 },
  // DeepSeek
  { re: /deepseek-reasoner/i, input: 0.55, output: 2.19 },
  { re: /deepseek-chat/i, input: 0.27, output: 1.10 },
  // xAI, Mistral, Groq
  { re: /^grok-4/i, input: 3.00, output: 15.00 },
  { re: /^grok-3-mini/i, input: 0.30, output: 0.50 },
  { re: /^grok-3/i, input: 3.00, output: 15.00 },
  { re: /mistral-large/i, input: 2.00, output: 6.00 },
  { re: /mistral-small/i, input: 0.20, output: 0.60 },
  { re: /llama-3\.3-70b/i, input: 0.59, output: 0.79 },
  { re: /llama-3\.1-8b/i, input: 0.05, output: 0.08 }
];

function stripPrefix(model) {
  // OpenRouter / néhány szolgáltató „provider/modell” alakot használ.
  return String(model || '').trim().replace(/^[^/]+\//, '');
}

function priceFor(model) {
  const name = stripPrefix(model);
  if (!name) return null;
  for (const p of PRICES) {
    if (p.re.test(name)) return { input: p.input, output: p.output, source: 'table' };
  }
  return null;
}

function customPrice(provider) {
  const pi = provider && provider.priceIn !== null && provider.priceIn !== undefined && provider.priceIn !== '' ? Number(provider.priceIn) : NaN;
  const po = provider && provider.priceOut !== null && provider.priceOut !== undefined && provider.priceOut !== '' ? Number(provider.priceOut) : NaN;
  if (!(Number.isFinite(pi) && pi >= 0) && !(Number.isFinite(po) && po >= 0)) return null;
  return { input: Number.isFinite(pi) && pi >= 0 ? pi : 0, output: Number.isFinite(po) && po >= 0 ? po : 0, source: 'custom' };
}

/* usage: { input, output } tokenben. Visszaad: { usd, inputPrice, outputPrice, source } vagy null. */
function costOf(model, usage, provider) {
  if (!usage) return null;
  const input = Math.max(0, Number(usage.input) || 0);
  const output = Math.max(0, Number(usage.output) || 0);
  if (!input && !output) return null;
  const price = customPrice(provider) || priceFor(model);
  if (!price) return null;
  const usd = (input / 1e6) * price.input + (output / 1e6) * price.output;
  return { usd, inputPrice: price.input, outputPrice: price.output, source: price.source };
}

/* Egyszerű, tartalék tokenbecslés, ha a szolgáltató nem küld használati adatot. */
function estimateTokens(text) {
  const s = String(text == null ? '' : text);
  if (!s.trim()) return 0;
  return Math.max(1, Math.round(s.length / 4));
}

module.exports = { PRICES, priceFor, customPrice, costOf, estimateTokens };
