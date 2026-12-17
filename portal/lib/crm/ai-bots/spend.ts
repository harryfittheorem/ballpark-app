import type { UsageContext } from './ledger';
import { DEFAULT_TIMEZONE, localDate } from './time';

/**
 * Spend caps are checked before every model call. The caller reserves the
 * call's worst-case cost (see estimateMaxCost); the reservation is settled to
 * the real cost afterwards. Because reservations are worst-case, a cap can
 * never be exceeded, even with calls running in parallel.
 *
 * Limits apply per bot, per account (tenant) and per check run, by day, month
 * or in total. At a 'pause_handoff' limit the call is refused (the bot hands
 * the conversation to a person); at an 'alert_only' limit it goes ahead and an
 * alert is raised. A warning is raised once per period at warn_ratio (80%).
 *
 * SupabaseSpendGuard (store.ts) is the real guard. MemoryCapsGuard applies the
 * same rules in one process for tests; MemorySpendGuard is a single cap.
 */

export type SpendDecision =
  | { ok: true; reservationId: string; warnings: string[] }
  | { ok: false; reason: string; capId?: string; scope?: CapScope };

export type CapScope = 'tenant' | 'bot' | 'eval_run';
export type CapPeriod = 'day' | 'month' | 'total';
export type OnCap = 'pause_handoff' | 'alert_only';
export type SpendAlertKind = 'warning' | 'over_cap' | 'blocked';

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

export interface CapRule {
  id: string;
  tenantId: string;
  scope: CapScope;
  botId?: string | null;
  evalRunId?: string | null;
  period: CapPeriod;
  limitUsd: string;
  onCap: OnCap;
  warnRatio?: number;
  timezone?: string;
  active?: boolean;
}

export interface SpendAlert {
  capId: string;
  scope: CapScope;
  kind: SpendAlertKind;
  periodStart: string;
}

/** Start of the cap's current period, as crm_ai_spend_period_start computes it. */
export function periodStart(period: CapPeriod, now: Date, timeZone: string): string {
  if (period === 'total') return '1970-01-01';
  const day = localDate(now, timeZone);
  return period === 'day' ? day : `${day.slice(0, 7)}-01`;
}

/**
 * Several caps in memory, with the database's rules (crm_ai_reserve_spend):
 * worst-case reservations, pause_handoff blocks, alert_only alerts, one
 * warning per period, alerts recorded once per cap, period and kind.
 */
export class MemoryCapsGuard implements SpendGuard {
  readonly caps: CapRule[];
  readonly alerts: SpendAlert[] = [];
  private readonly counters = new Map<string, { spent: bigint; reserved: bigint; warned: boolean }>();
  private readonly reservations = new Map<string, { amount: bigint; keys: string[] }>();
  private nextId = 1;

  constructor(caps: CapRule[], private readonly clock: () => Date = () => new Date()) {
    this.caps = caps.map((cap) => ({ ...cap }));
  }

  private applicable(context: UsageContext): CapRule[] {
    return this.caps
      .filter((cap) => (cap.active ?? true) && cap.tenantId === context.tenantId && (
        cap.scope === 'tenant'
        || (cap.scope === 'bot' && !!context.botId && cap.botId === context.botId)
        || (cap.scope === 'eval_run' && !!context.evalRunId && cap.evalRunId === context.evalRunId)))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private key(cap: CapRule): string {
    return `${cap.id}|${periodStart(cap.period, this.clock(), cap.timezone ?? DEFAULT_TIMEZONE)}`;
  }

  private counter(key: string) {
    let counter = this.counters.get(key);
    if (!counter) {
      counter = { spent: BigInt(0), reserved: BigInt(0), warned: false };
      this.counters.set(key, counter);
    }
    return counter;
  }

  private note(cap: CapRule, kind: SpendAlertKind, key: string): void {
    const start = key.split('|')[1];
    if (this.alerts.some((a) => a.capId === cap.id && a.kind === kind && a.periodStart === start)) return;
    this.alerts.push({ capId: cap.id, scope: cap.scope, kind, periodStart: start });
  }

  async reserve(context: UsageContext, maxCostUsd: string): Promise<SpendDecision> {
    if (!context.tenantId) return { ok: false, reason: 'No account for the spend check' };
    const amount = usdUnits(maxCostUsd);
    const warnings: string[] = [];
    const raised: { cap: CapRule; key: string; kind: SpendAlertKind }[] = [];
    const keys: string[] = [];
    for (const cap of this.applicable(context)) {
      const key = this.key(cap);
      const counter = this.counter(key);
      const limit = usdUnits(cap.limitUsd);
      const total = counter.spent + counter.reserved + amount;
      if (cap.onCap === 'pause_handoff' && total > limit) {
        this.note(cap, 'blocked', key);
        return { ok: false, reason: `Spend cap reached (${cap.scope}, ${cap.period})`, capId: cap.id, scope: cap.scope };
      }
      if (total > limit) {
        raised.push({ cap, key, kind: 'over_cap' });
        warnings.push(`Over the ${cap.scope} cap of $${cap.limitUsd}`);
      } else if (!counter.warned && Number(total) >= Number(limit) * (cap.warnRatio ?? 0.8)) {
        raised.push({ cap, key, kind: 'warning' });
        warnings.push(`Near the ${cap.scope} cap of $${cap.limitUsd}`);
      }
      keys.push(key);
    }
    // Nothing is held until every cap has room (as in the database).
    for (const key of keys) this.counter(key).reserved += amount;
    for (const r of raised) {
      if (r.kind === 'warning') this.counter(r.key).warned = true;
      this.note(r.cap, r.kind, r.key);
    }
    const reservationId = `caps-${this.nextId++}`;
    this.reservations.set(reservationId, { amount, keys });
    return { ok: true, reservationId, warnings };
  }

  async settle(reservationId: string, actualCostUsd: string): Promise<void> {
    const reservation = this.reservations.get(reservationId);
    if (!reservation) return;
    this.reservations.delete(reservationId);
    for (const key of reservation.keys) {
      const counter = this.counter(key);
      counter.reserved = counter.reserved > reservation.amount ? counter.reserved - reservation.amount : BigInt(0);
      counter.spent += usdUnits(actualCostUsd);
    }
  }

  /** Settled spend in the cap's current period. */
  spentUsd(capId: string): string {
    const cap = this.caps.find((c) => c.id === capId);
    if (!cap) return '0.00000000';
    return unitsToUsd(this.counters.get(this.key(cap))?.spent ?? BigInt(0));
  }
}
