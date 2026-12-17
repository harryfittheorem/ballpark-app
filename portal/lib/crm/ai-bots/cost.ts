import type { CatalogModel, RateCard } from './catalog';

/**
 * Cost maths for AI Bots. Exact: prices become integer micro-dollars per
 * million tokens, so tokens x price is an integer number of pico-dollars
 * (1e-12 USD). Results are rounded half-up to 8 decimal places of USD, the
 * precision of `crm_ai_usage.cost_usd`.
 *
 * Always uses real usage numbers returned by the API, never word counts.
 */

/** Token counts for one API response, normalised from the API's `usage`. */
export interface TokenUsage {
  /** Uncached input tokens. */
  inputTokens: number;
  /** Output tokens, thinking included (thinking is billed as output). */
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
}

/** The subset of the SDK's `Usage` this module reads. */
export interface ApiUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
}

export type PriceTier = 'base' | 'long_context';

export interface CostResult {
  /** USD with exactly 8 decimals, e.g. "0.00012345". Store this string. */
  costUsd: string;
  /** Same amount as a number, for display and sums. */
  costUsdNumber: number;
  tier: PriceTier;
  /** The rate card actually applied (USD per million tokens), stored with the ledger row. */
  rates: RateCard;
  /** All prompt tokens: uncached input + cache reads + cache writes. */
  promptTokens: number;
}

const count = (value: number | null | undefined) => {
  const n = value ?? 0;
  if (!Number.isInteger(n) || n < 0) throw new RangeError('Token counts must be non-negative integers');
  return n;
};

export function normalizeUsage(usage: ApiUsage): TokenUsage {
  const write = count(usage.cache_creation_input_tokens);
  const oneHour = count(usage.cache_creation?.ephemeral_1h_input_tokens);
  const fiveMinute = usage.cache_creation?.ephemeral_5m_input_tokens == null
    ? Math.max(write - oneHour, 0)
    : count(usage.cache_creation.ephemeral_5m_input_tokens);
  return {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    // If the breakdown is missing, every cache write is priced as 5-minute.
    cacheWrite5mTokens: fiveMinute,
    cacheWrite1hTokens: oneHour,
  };
}

export function promptTokens(usage: TokenUsage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWrite5mTokens + usage.cacheWrite1hTokens;
}

function tierFor(model: CatalogModel, prompt: number): { tier: PriceTier; rates: RateCard } {
  const long = model.prices.long_context;
  if (long && prompt > long.over_prompt_tokens) return { tier: 'long_context', rates: long.rates };
  return { tier: 'base', rates: model.prices.base };
}

/** Integer micro-dollars per million tokens. */
const micro = (pricePerMTok: number) => BigInt(Math.round(pricePerMTok * 1e6));

/** pico-dollars -> USD string with 8 decimals, rounded half-up. */
function formatUsd(pico: bigint): string {
  const unit = BigInt(10_000); // pico-dollars per 1e-8 USD
  const units = (pico + unit / BigInt(2)) / unit;
  const whole = units / BigInt(100_000_000);
  const fraction = (units % BigInt(100_000_000)).toString().padStart(8, '0');
  return `${whole}.${fraction}`;
}

export function costOf(model: CatalogModel, usage: TokenUsage): CostResult {
  const prompt = promptTokens(usage);
  const { tier, rates } = tierFor(model, prompt);
  const pico =
    BigInt(usage.inputTokens) * micro(rates.input) +
    BigInt(usage.outputTokens) * micro(rates.output) +
    BigInt(usage.cacheReadTokens) * micro(rates.cache_read) +
    BigInt(usage.cacheWrite5mTokens) * micro(rates.cache_write_5m) +
    BigInt(usage.cacheWrite1hTokens) * micro(rates.cache_write_1h);
  const costUsd = formatUsd(pico);
  return { costUsd, costUsdNumber: Number(costUsd), tier, rates, promptTokens: prompt };
}

/**
 * Tokens the API adds around the request body (message framing, the tool-use
 * system prompt). Generous on purpose: the estimate must never be too low.
 */
export const PROMPT_OVERHEAD_TOKENS = 2048;

export interface MaxCostInput {
  /** UTF-8 byte length of the JSON request body (system, messages, tools). */
  requestBytes: number;
  /** The request's max_tokens (thinking + text). */
  maxTokens: number;
}

/**
 * Worst-case cost of one call, reserved against spend caps before the call.
 *
 * Upper bounds: a token is at least one byte, so prompt tokens never exceed the
 * request's byte length plus framing; every prompt token is priced at the
 * dearest input rate (a cache write can cost more than plain input); output is
 * the full max_tokens. The settled cost is always at or below this.
 */
export function estimateMaxCost(model: CatalogModel, input: MaxCostInput): CostResult {
  if (!Number.isInteger(input.requestBytes) || input.requestBytes < 0) throw new RangeError('requestBytes must be a non-negative integer');
  if (!Number.isInteger(input.maxTokens) || input.maxTokens < 1) throw new RangeError('maxTokens must be a positive integer');
  const prompt = input.requestBytes + PROMPT_OVERHEAD_TOKENS;
  const { tier, rates } = tierFor(model, prompt);
  const dearestInput = [rates.input, rates.cache_write_5m, rates.cache_write_1h, rates.cache_read]
    .reduce((max, rate) => (rate > max ? rate : max), 0);
  const pico = BigInt(prompt) * micro(dearestInput) + BigInt(input.maxTokens) * micro(rates.output);
  const costUsd = formatUsd(pico);
  return { costUsd, costUsdNumber: Number(costUsd), tier, rates, promptTokens: prompt };
}

/** UTF-8 byte length of a request body, for estimateMaxCost. */
export function requestBytes(body: unknown): number {
  return Buffer.byteLength(JSON.stringify(body), 'utf8');
}
