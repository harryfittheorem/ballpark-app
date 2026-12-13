/**
 * Shared validation for future-dated charge dates (EFT first payment,
 * deferred/split OTC charges, and pending scheduled-charge reschedules).
 *
 * Enforces strict YYYY-MM-DD calendar date format and a 1–90 day UTC window
 * from today (tomorrow through 90 days out).
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type FutureDateValidationResult =
  | { ok: true; dateStr: string; diffDays: number; trialEndTimestamp: number }
  | { ok: false; error: string };

export function validateFutureChargeDate(
  value: unknown,
  opts?: { label?: string; now?: Date },
): FutureDateValidationResult {
  const label = opts?.label ?? 'Charge date';
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value.trim())) {
    return { ok: false, error: `${label} must be a valid YYYY-MM-DD date` };
  }

  const dateStr = value.trim();
  const match = ISO_DATE_RE.exec(dateStr)!;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // Verify real calendar date (rejects e.g. 2026-02-30)
  const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { ok: false, error: `${label} is not a valid calendar date` };
  }

  const today = new Date(opts?.now ? opts.now.getTime() : Date.now());
  today.setUTCHours(0, 0, 0, 0);

  const diffDays = Math.round((parsed.getTime() - today.getTime()) / 86_400_000);
  if (diffDays < 1 || diffDays > 90) {
    return { ok: false, error: `${label} must be 1–90 days from today` };
  }

  // Use 12:00:00Z (noon UTC) for Stripe trial_end so it is always >=12h in the
  // future even near UTC midnight and renders on the same calendar date in all
  // US timezones.
  const trialEndTimestamp = Math.floor(Date.UTC(year, month - 1, day, 12, 0, 0) / 1000);

  return { ok: true, dateStr, diffDays, trialEndTimestamp };
}
