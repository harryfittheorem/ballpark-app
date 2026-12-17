import type { UsageContext } from './ledger';

/**
 * Spend caps are checked before every model call. The caller reserves the
 * call's worst-case cost (see estimateMaxCost); the reservation is settled to
 * the real cost afterwards. Because reservations are worst-case, a cap can
 * never be exceeded, even with calls running in parallel.
 *
 * The database guard (crm_ai_reserve_spend / crm_ai_settle_spend) is wired in
 * a later phase; MemorySpendGuard caps one process (smoke runs, tests).
 */

export type SpendDecision =
  | { ok: true; reservationId: string; warnings: string[] }
  | { ok: false; reason: string };

export interface SpendGuard {
  reserve(context: UsageContext, maxCostUsd: string): Promise<SpendDecision>;
  /** Replace a reservation with the real cost. Must be safe to call twice. */
  settle(reservationId: string, actualCostUsd: string): Promise<void>;
}

/** USD string with up to 8 decimals -> integer units of 1e-8 USD. */
export function usdUnits(usd: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(usd);
  if (!match) throw new RangeError('USD amounts must be non-negative with at most 8 decimals');
  return BigInt(match[1]) * BigInt(100_000_000) + BigInt((match[2] ?? '').padEnd(8, '0'));
}

export function unitsToUsd(units: bigint): string {
  const whole = units / BigInt(100_000_000);
  return `${whole}.${(units % BigInt(100_000_000)).toString().padStart(8, '0')}`;
}

/** A single hard cap held in memory, with an optional warning ratio. */
export class MemorySpendGuard implements SpendGuard {
  private readonly limit: bigint;
  private spent = BigInt(0);
  private readonly reserved = new Map<string, bigint>();
  private nextId = 1;
  private warned = false;

  constructor(limitUsd: string, private readonly warnRatio = 0.8) {
    this.limit = usdUnits(limitUsd);
  }

  async reserve(_context: UsageContext, maxCostUsd: string): Promise<SpendDecision> {
    const amount = usdUnits(maxCostUsd);
    const held = [...this.reserved.values()].reduce((sum, value) => sum + value, BigInt(0));
    if (this.spent + held + amount > this.limit) {
      return { ok: false, reason: `Spend cap of $${unitsToUsd(this.limit)} would be exceeded` };
    }
    const reservationId = `memory-${this.nextId++}`;
    this.reserved.set(reservationId, amount);
    const warnings: string[] = [];
    const committed = Number(this.spent + held + amount);
    if (!this.warned && committed >= Number(this.limit) * this.warnRatio) {
      this.warned = true;
      warnings.push(`Spend has reached ${Math.round(this.warnRatio * 100)}% of the $${unitsToUsd(this.limit)} cap`);
    }
    return { ok: true, reservationId, warnings };
  }

  async settle(reservationId: string, actualCostUsd: string): Promise<void> {
    if (!this.reserved.has(reservationId)) return;
    this.reserved.delete(reservationId);
    this.spent += usdUnits(actualCostUsd);
  }

  spentUsd(): string {
    return unitsToUsd(this.spent);
  }
}
