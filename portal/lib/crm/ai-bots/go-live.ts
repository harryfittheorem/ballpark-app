/**
 * Rules for turning a bot on: its live version watches a calendar, no other
 * bot is on at that location (Phase 5), and it has its own daily or monthly
 * spending limit (Phase 6). Real texts need all of that plus live texting at
 * the location. The database enforces each rule (crm_ai_bots_go_live trigger,
 * crm_ai_bots_one_active index); these give managers a plain reason.
 * Browser-safe.
 */

export const NEEDS_CALENDAR = 'Choose a calendar under Actions, "Stop when booked on", and publish that version before the bot can be on.';
export const ONE_ACTIVE_BOT = 'Another AI bot is already on at this location. Pause it first: only one can be on at a time.';
export const NEEDS_SPEND_LIMIT = 'Set a daily or monthly spending limit for this bot under Usage before it can be on.';
export const REAL_TEXTS_NEEDS_ON = 'Turn the bot on before it can reply to real texts.';
export const REAL_TEXTS_NEEDS_SMS = 'Text messaging is not live at this location. Finish the text-message setup (Settings > Messaging) first.';

/** The calendars a version watches; [] for anything unreadable. */
export function watchedCalendars(settings: unknown): string[] {
  const ids = (settings as { stop_on_booking?: { calendar_ids?: unknown } } | null | undefined)?.stop_on_booking?.calendar_ids;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
}

/** Why a bot cannot be on with this live version; null when it can. */
export function goLiveProblem(input: { liveSettings: unknown; otherActiveBots: number; hasSpendLimit: boolean }): string | null {
  if (watchedCalendars(input.liveSettings).length === 0) return NEEDS_CALENDAR;
  if (!input.hasSpendLimit) return NEEDS_SPEND_LIMIT;
  if (input.otherActiveBots > 0) return ONE_ACTIVE_BOT;
  return null;
}

/** Why the bot cannot reply to real texts; null when it can. Turning real texts off is always allowed. */
export function realTextsProblem(input: { status: string; hasSpendLimit: boolean; smsLive: boolean }): string | null {
  if (input.status !== 'active') return REAL_TEXTS_NEEDS_ON;
  if (!input.hasSpendLimit) return NEEDS_SPEND_LIMIT;
  if (!input.smsLive) return REAL_TEXTS_NEEDS_SMS;
  return null;
}

/** A bot's own active daily or monthly limit (account limits do not count). */
export function hasBotSpendLimit(caps: readonly { scope: string; period: string; active: boolean }[]): boolean {
  return caps.some((c) => c.scope === 'bot' && c.active && (c.period === 'day' || c.period === 'month'));
}

/** The same reasons from a database refusal (e.g. two people pressing Turn on at once). */
export function goLiveRefusal(error: unknown): string | null {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (e?.code === 'AIB01') return NEEDS_CALENDAR;
  if (e?.code === 'AIB02') return NEEDS_SPEND_LIMIT;
  if (e?.code === 'AIB03') return REAL_TEXTS_NEEDS_ON;
  if (e?.code === 'AIB04') return REAL_TEXTS_NEEDS_SMS;
  if (e?.code === '23505' && typeof e.message === 'string' && e.message.includes('crm_ai_bots_one_active')) return ONE_ACTIVE_BOT;
  return null;
}
