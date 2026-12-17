/**
 * Optional single-charge selection for collect-scheduled-charges.
 *
 * No scheduled_charge_id means the daily job: every pending charge due today
 * or earlier. An id collects that one row only, and only when the family
 * email or parent name starts with "e2e-". Anything else is refused before
 * Stripe is called.
 *
 * An e2e- record is one whose families.parent_email, parent_first_name, or
 * the joined parent name ("first last") starts with the characters e2e-.
 * The prefix is case-sensitive. "E2E-" and "not-e2e-" do not qualify.
 */

export const E2E_RECORD_PREFIX = 'e2e-';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CollectionSelection =
  | { mode: 'daily' }
  | { mode: 'one'; scheduledChargeId: string }
  | { mode: 'invalid' };

export function isE2eTestLabel(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().startsWith(E2E_RECORD_PREFIX);
}

export function isE2eScheduledChargeFamily(family: {
  parent_email?: string | null;
  parent_first_name?: string | null;
  parent_last_name?: string | null;
} | null | undefined): boolean {
  if (!family) return false;
  const name = [family.parent_first_name, family.parent_last_name].filter(Boolean).join(' ').trim();
  return isE2eTestLabel(family.parent_email)
    || isE2eTestLabel(family.parent_first_name)
    || isE2eTestLabel(name);
}

/** Refusal message for sk_live, rk_live, and pk_live. Test keys return null. */
export function liveStripeKeyRefusal(key: string | null | undefined): string | null {
  const raw = String(key ?? '').trim().replace(/^['"]|['"]$/g, '');
  if (/^(sk|rk|pk)_live/i.test(raw)) {
    return 'Live Stripe keys are refused. Use a test key (sk_test).';
  }
  return null;
}

/**
 * `{}`, a missing body, and a body with no scheduled_charge_id stay on the
 * daily path. A present but unusable id is invalid so it cannot fall through
 * and collect every due charge.
 */
export function selectionFromBody(body: unknown): CollectionSelection {
  if (body == null) return { mode: 'daily' };
  if (typeof body !== 'object' || Array.isArray(body)) return { mode: 'invalid' };
  if (!Object.hasOwn(body, 'scheduled_charge_id')) return { mode: 'daily' };
  const id = (body as { scheduled_charge_id?: unknown }).scheduled_charge_id;
  if (id == null || id === '') return { mode: 'daily' };
  if (typeof id !== 'string' || !UUID.test(id.trim())) return { mode: 'invalid' };
  return { mode: 'one', scheduledChargeId: id.trim() };
}

export async function selectionFromRequest(req: Request): Promise<CollectionSelection> {
  let text = '';
  try {
    text = await req.text();
  } catch {
    return { mode: 'daily' };
  }
  if (!text.trim()) return { mode: 'daily' };
  try {
    return selectionFromBody(JSON.parse(text));
  } catch {
    return { mode: 'daily' };
  }
}
