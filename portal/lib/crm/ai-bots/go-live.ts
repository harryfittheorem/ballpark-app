/**
 * Rules for turning a bot on (Phase 5 decisions): its live version watches a
 * calendar, and no other bot is on at that location. The database enforces
 * both (crm_ai_bots_go_live trigger, crm_ai_bots_one_active index); these give
 * managers a plain reason. Browser-safe.
 */

export const NEEDS_CALENDAR = 'Choose a calendar under Actions, "Stop when booked on", and publish that version before the bot can be on.';
export const ONE_ACTIVE_BOT = 'Another AI bot is already on at this location. Pause it first: only one can be on at a time.';

/** The calendars a version watches; [] for anything unreadable. */
export function watchedCalendars(settings: unknown): string[] {
  const ids = (settings as { stop_on_booking?: { calendar_ids?: unknown } } | null | undefined)?.stop_on_booking?.calendar_ids;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
}

/** Why a bot cannot be on with this live version; null when it can. */
export function goLiveProblem(input: { liveSettings: unknown; otherActiveBots: number }): string | null {
  if (watchedCalendars(input.liveSettings).length === 0) return NEEDS_CALENDAR;
  if (input.otherActiveBots > 0) return ONE_ACTIVE_BOT;
  return null;
}

/** The same reasons from a database refusal (e.g. two people pressing Turn on at once). */
export function goLiveRefusal(error: unknown): string | null {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (e?.code === 'AIB01') return NEEDS_CALENDAR;
  if (e?.code === '23505' && typeof e.message === 'string' && e.message.includes('crm_ai_bots_one_active')) return ONE_ACTIVE_BOT;
  return null;
}
