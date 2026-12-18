import type { PriceTier } from './cost';
import type { RateCard } from './catalog';

/**
 * Cost ledger: one row per Claude API response (including a max_tokens retry),
 * written to `crm_ai_usage`. SMS delivery costs are recorded elsewhere.
 * Rows carry IDs and numbers only: never message text, phone numbers or keys.
 */

export type UsagePurpose = 'reply' | 'max_tokens_retry' | 'classifier' | 'eval' | 'smoke';

/** Who and what a call is for; passed by the caller, stored on every row. */
export interface UsageContext {
  tenantId: string | null;
  locationId: string | null;
  botId?: string | null;
  botVersionId?: string | null;
  conversationId?: string | null;
  /** The inbound message this call answers (test chat and real channels). */
  eventId?: string | null;
  /** The evaluation run this call belongs to; its $2 cap applies. */
  evalRunId?: string | null;
  /** Spend-cap reservation that covers this call, when one was taken. */
  reservationId?: string | null;
  purpose: UsagePurpose;
  /** Why the router picked this model, e.g. "rules:default" or "rules:complaint". */
  routeReason?: string | null;
}

export interface UsageEntry extends UsageContext {
  model: string;
  /** The API's response id, for support tickets. */
  responseId: string | null;
  /** 1 for the first call of a request, 2 for its single max_tokens retry. */
  attempt: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  priceTier: PriceTier;
  /** Rate card used, so old rows stay explainable after a price change. */
  rates: RateCard;
  costUsd: string;
  latencyMs: number;
  stopReason: string | null;
}

export interface UsageLedger {
  record(entry: UsageEntry): Promise<void>;
}

/** Keeps entries in memory. For tests and the smoke script only. */
export class MemoryLedger implements UsageLedger {
  readonly entries: UsageEntry[] = [];

  async record(entry: UsageEntry): Promise<void> {
    this.entries.push(entry);
  }

  /** Sum of recorded costs as a USD number. */
  total(): number {
    return this.entries.reduce((sum, entry) => sum + Number(entry.costUsd), 0);
  }
}
