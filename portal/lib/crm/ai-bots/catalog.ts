import { z } from 'zod';

/**
 * Model catalog for AI Bots.
 *
 * Every per-model difference (sampling, how thinking is turned off, allowed
 * effort levels, forced tool choice, limits, prices) lives in a catalog row,
 * stored in `crm_ai_models`. No other code may hardcode model quirks: request
 * building reads `capabilities`, cost reads `prices`. Adding a model is a new
 * row, not a code change.
 */

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

const effort = z.enum(EFFORTS);

/** USD per million tokens. At most 6 decimals so cost maths stays exact. */
const price = z.number().finite().nonnegative().refine(
  (value) => Math.abs(value * 1e6 - Math.round(value * 1e6)) < 1e-6,
  'Prices may have at most 6 decimal places',
);

const rateCard = z.object({
  input: price,
  output: price,
  cache_write_5m: price,
  cache_write_1h: price,
  cache_read: price,
}).strict();

export const capabilitiesSchema = z.object({
  /** false: temperature, top_p and top_k must never be sent. */
  sampling: z.boolean(),
  /** How to turn thinking off, or null when the model cannot. */
  thinking_off: z.enum(['between_tools', 'disabled']).nullable(),
  /** Effort levels accepted while thinking is off. */
  thinking_off_efforts: z.array(effort),
  efforts: z.array(effort).min(1),
  default_effort: effort,
  /** false: tool_choice "any" or a named tool returns 400. */
  forced_tool_choice: z.boolean(),
  /** true: a forced tool call comes back without a thinking block. */
  forced_tool_choice_skips_thinking: z.boolean(),
  max_output_tokens: z.number().int().positive(),
  context_window: z.number().int().positive(),
  min_cacheable_tokens: z.number().int().positive(),
  /** Informational only: AI Bots never enables server-side fallback. */
  server_side_fallback: z.boolean(),
}).strict().superRefine((caps, ctx) => {
  if (!caps.efforts.includes(caps.default_effort)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'default_effort must be one of efforts' });
  }
  if (caps.thinking_off === null && caps.thinking_off_efforts.length > 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'thinking_off_efforts must be empty when thinking cannot be turned off' });
  }
  if (caps.thinking_off_efforts.some((level) => !caps.efforts.includes(level))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'thinking_off_efforts must be a subset of efforts' });
  }
});

export const pricesSchema = z.object({
  currency: z.literal('USD'),
  unit: z.literal('per_million_tokens'),
  base: rateCard,
  /** Higher rates for every token of a request whose prompt is over the threshold. */
  long_context: z.object({
    over_prompt_tokens: z.number().int().positive(),
    rates: rateCard,
  }).strict().nullable(),
  verified_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source: z.string().url(),
}).strict();

export const catalogRowSchema = z.object({
  model_id: z.string().regex(/^claude-[a-z0-9-]{1,60}$/, 'Only Anthropic Claude model IDs are allowed'),
  display_name: z.string().min(1).max(80),
  sort_order: z.number().int(),
  active: z.boolean(),
  capabilities: capabilitiesSchema,
  prices: pricesSchema,
}).strict();

export type ModelCapabilities = z.infer<typeof capabilitiesSchema>;
export type ModelPrices = z.infer<typeof pricesSchema>;
export type RateCard = z.infer<typeof rateCard>;
export type CatalogModel = z.infer<typeof catalogRowSchema>;

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogError';
  }
}

/** Validate raw catalog rows (database or seed). Throws on the first invalid row. */
export function parseCatalogRows(rows: unknown): CatalogModel[] {
  const list = z.array(z.unknown()).safeParse(rows);
  if (!list.success) throw new CatalogError('Model catalog must be a list');
  const seen = new Set<string>();
  return list.data.map((row, index) => {
    const parsed = catalogRowSchema.safeParse(row);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new CatalogError(`Model catalog row ${index} is invalid at ${issue.path.join('.') || 'row'}: ${issue.message}`);
    }
    if (seen.has(parsed.data.model_id)) throw new CatalogError(`Model ${parsed.data.model_id} appears twice in the catalog`);
    seen.add(parsed.data.model_id);
    return parsed.data;
  });
}

/** In-memory view of the catalog used by request building and cost maths. */
export class ModelCatalog {
  private readonly byId: Map<string, CatalogModel>;

  constructor(models: CatalogModel[]) {
    this.byId = new Map(models.map((model) => [model.model_id, model]));
  }

  static fromRows(rows: unknown): ModelCatalog {
    return new ModelCatalog(parseCatalogRows(rows));
  }

  /** Active models only, in display order. */
  list(): CatalogModel[] {
    return [...this.byId.values()].filter((model) => model.active).sort((a, b) => a.sort_order - b.sort_order);
  }

  /** An active model, or a CatalogError naming the ID (never a silent substitute). */
  get(modelId: string): CatalogModel {
    const model = this.byId.get(modelId);
    if (!model) throw new CatalogError(`Model ${modelId} is not in the catalog`);
    if (!model.active) throw new CatalogError(`Model ${modelId} is not active in the catalog`);
    return model;
  }
}
