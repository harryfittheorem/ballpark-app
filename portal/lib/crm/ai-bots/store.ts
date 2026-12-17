import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { ModelCatalog } from './catalog';
import type { UsageEntry, UsageLedger } from './ledger';

/**
 * Database access for AI Bots foundation tables. Server only, service role:
 * callers must already have checked the person's role and location.
 * Requires the pending crm_ai_* schema (supabase/pending/ai-bots).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Active models from crm_ai_models, validated. Throws if the catalog is invalid. */
export async function loadModelCatalog(db: SupabaseClient = createServiceClient()): Promise<ModelCatalog> {
  const { data, error } = await db
    .from('crm_ai_models')
    .select('model_id, display_name, sort_order, active, capabilities, prices')
    .order('sort_order');
  if (error) throw new Error('AI Bots model catalog is unavailable');
  return ModelCatalog.fromRows(data ?? []);
}

/** Writes one crm_ai_usage row per model response. IDs and numbers only. */
export class SupabaseUsageLedger implements UsageLedger {
  constructor(private readonly db: SupabaseClient = createServiceClient()) {}

  async record(entry: UsageEntry): Promise<void> {
    const { error } = await this.db.from('crm_ai_usage').insert({
      tenant_id: entry.tenantId,
      location_id: entry.locationId,
      bot_id: entry.botId ?? null,
      bot_version_id: entry.botVersionId ?? null,
      conversation_id: entry.conversationId ?? null,
      // Only database reservations are UUIDs; an in-memory guard's ids are not stored.
      reservation_id: entry.reservationId && UUID.test(entry.reservationId) ? entry.reservationId : null,
      purpose: entry.purpose,
      route_reason: entry.routeReason ?? null,
      model_id: entry.model,
      response_id: entry.responseId,
      attempt: entry.attempt,
      input_tokens: entry.inputTokens,
      output_tokens: entry.outputTokens,
      cache_read_tokens: entry.cacheReadTokens,
      cache_write_5m_tokens: entry.cacheWrite5mTokens,
      cache_write_1h_tokens: entry.cacheWrite1hTokens,
      price_tier: entry.priceTier,
      rates: entry.rates,
      cost_usd: entry.costUsd,
      latency_ms: entry.latencyMs,
      stop_reason: entry.stopReason,
    });
    // Never include the row or provider details in the error.
    if (error) throw new Error('AI Bots usage ledger write failed');
  }
}
