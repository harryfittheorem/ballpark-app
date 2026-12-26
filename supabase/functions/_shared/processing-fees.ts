/**
 * Option A blended processing fee configuration and Destination Charge helpers
 * for Clubhouse Payments (Deno / Supabase Edge Functions).
 *
 * Keep in sync with `portal/lib/stripe/processingFees.ts`.
 */

export type ProcessingFeeConfig = {
  one_off_percent: number;
  one_off_fixed_cents: number;
  recurring_percent: number;
};

export const DEFAULT_PROCESSING_FEE_CONFIG: ProcessingFeeConfig = {
  one_off_percent: 3.49,
  one_off_fixed_cents: 30,
  recurring_percent: 3.5,
};

const MAX_PERCENT = 25;
const MAX_FIXED_CENTS = 500;

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function normalizeProcessingFeeConfig(raw: unknown): ProcessingFeeConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const rawOneOffPct = finiteNumber(obj.one_off_percent);
  const rawOneOffFixed = finiteNumber(obj.one_off_fixed_cents);
  const rawRecurringPct = finiteNumber(obj.recurring_percent);

  const one_off_percent =
    rawOneOffPct !== null && rawOneOffPct >= 0 && rawOneOffPct <= MAX_PERCENT
      ? Math.round(rawOneOffPct * 100) / 100
      : DEFAULT_PROCESSING_FEE_CONFIG.one_off_percent;

  const one_off_fixed_cents =
    rawOneOffFixed !== null && rawOneOffFixed >= 0 && rawOneOffFixed <= MAX_FIXED_CENTS
      ? Math.round(rawOneOffFixed)
      : DEFAULT_PROCESSING_FEE_CONFIG.one_off_fixed_cents;

  const recurring_percent =
    rawRecurringPct !== null && rawRecurringPct >= 0 && rawRecurringPct <= MAX_PERCENT
      ? Math.round(rawRecurringPct * 100) / 100
      : DEFAULT_PROCESSING_FEE_CONFIG.recurring_percent;

  return {
    one_off_percent,
    one_off_fixed_cents,
    recurring_percent,
  };
}

export function calculateOneOffApplicationFeeCents(
  amountCents: number,
  config: ProcessingFeeConfig,
): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  const pctPart = Math.round(amountCents * (config.one_off_percent / 100));
  const total = pctPart + config.one_off_fixed_cents;
  return Math.max(0, Math.min(Math.round(amountCents), total));
}

export function getRecurringApplicationFeePercent(config: ProcessingFeeConfig): number {
  return Math.round(config.recurring_percent * 100) / 100;
}

export function buildStatementDescriptorSuffix(
  locationName: string | null | undefined,
): string | undefined {
  if (!locationName) return undefined;
  const cleaned = locationName
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[<>\\"'*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22)
    .trim();
  if (!cleaned || !/[A-Za-z]/.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * Loads a tenant's processing_fee_config safely (falling back to defaults if
 * the column has not yet been migrated in an older environment).
 */
export async function loadTenantProcessingFeeConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: { from: (table: string) => any },
  tenantId: string,
): Promise<ProcessingFeeConfig> {
  const { data, error } = await supabase
    .from('tenants')
    .select('processing_fee_config')
    .eq('id', tenantId)
    .maybeSingle();
  if (error || !data) return { ...DEFAULT_PROCESSING_FEE_CONFIG };
  return normalizeProcessingFeeConfig((data as { processing_fee_config?: unknown }).processing_fee_config);
}
