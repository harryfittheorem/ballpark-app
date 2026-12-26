import { activeOwnerScope, outsideOwnerScope } from '@/lib/owner/scopeStore';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import {
  DUPLICATE_EMAIL_EDIT_ERROR,
  INVALID_EMAIL_ERROR,
  MEMBER_EMAIL_RE,
  normalizeMemberEmail,
  validateMemberEmailFormat,
} from '@/lib/emailFormat';

export {
  DUPLICATE_EMAIL_EDIT_ERROR,
  INVALID_EMAIL_ERROR,
  MEMBER_EMAIL_RE,
  normalizeMemberEmail,
  validateMemberEmailFormat,
};

export type EmailAvailabilityResult =
  | { available: true; email: string; normalized: string }
  | { available: false; status: 409 | 422 | 500 | 502; error: string };

export interface CheckMemberEmailOptions {
  email: unknown;
  tenantId: string;
  context: 'enroll' | 'edit';
  /** Exclude this family row when editing an existing member's email. */
  excludeFamilyId?: string | null;
  /** Exclude this Supabase Auth user when editing an existing member's email. */
  excludeAuthUserId?: string | null;
  /** Dependency injection hooks for unit testing. */
  supabaseUrl?: string;
  serviceKey?: string;
  serviceClient?: ReturnType<typeof createServiceClient>;
  fetchImpl?: typeof fetch;
}

/**
 * Shared email format + duplicate check used by both enrollment
 * (`POST /api/owner/enroll/check-email`) and admin member edits
 * (`PATCH /api/owner/memberships/[id]/update`).
 *
 * Checks both Supabase Auth users and the tenant's `families` table
 * case-insensitively after trimming whitespace, excluding the current
 * member's own record when `excludeFamilyId` / `excludeAuthUserId` are passed.
 */
export async function checkMemberEmailAvailability(
  opts: CheckMemberEmailOptions,
): Promise<EmailAvailabilityResult> {
  const parsed = validateMemberEmailFormat(opts.email);
  if (!parsed.ok) {
    return { available: false, status: 422, error: parsed.error };
  }

  const { email, normalized } = parsed;
  const supabaseUrl = opts.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = opts.serviceKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    return { available: false, status: 500, error: 'Server auth configuration missing.' };
  }

  const fetchFn = opts.fetchImpl ?? fetch;

  // 1. Check Supabase Auth users
  const listRes = await fetchFn(
    `${supabaseUrl}/auth/v1/admin/users?filter=${encodeURIComponent(normalized)}`,
    { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
  );
  if (!listRes.ok) {
    return {
      available: false,
      status: 502,
      error: 'Could not verify email right now. Please retry.',
    };
  }
  const listBody = await listRes.json() as { users?: Array<{ email?: string; id?: string }> };
  const existingAuthUser = (listBody.users ?? []).find(
    (u) =>
      typeof u.email === 'string'
      && u.email.trim().toLowerCase() === normalized
      && (!opts.excludeAuthUserId || u.id !== opts.excludeAuthUserId),
  );
  if (existingAuthUser) {
    return {
      available: false,
      status: 409,
      error:
        opts.context === 'edit'
          ? DUPLICATE_EMAIL_EDIT_ERROR
          : `An account with email ${email} already exists. Use the invite flow to add them.`,
    };
  }

  // 2. Check tenant families table case-insensitively (handles legacy mixed-case emails)
  const serviceClient = opts.serviceClient ?? createServiceClient();
  // Emails are unique across the business, so this looks past the caller's own
  // locations. Only "already exists" is returned, never whose it is.
  const { data: tenantFamilies, error: famErr } = await outsideOwnerScope(async () => serviceClient
    .from('families')
    .select('id, parent_email')
    .eq('tenant_id', opts.tenantId));

  if (famErr) {
    return {
      available: false,
      status: 502,
      error: 'Could not verify email right now. Please retry.',
    };
  }

  const existingFamily = ((tenantFamilies ?? []) as Array<{ id: string; parent_email: string | null }>).find(
    (f) =>
      typeof f.parent_email === 'string'
      && f.parent_email.trim().toLowerCase() === normalized
      && (!opts.excludeFamilyId || f.id !== opts.excludeFamilyId),
  );
  if (existingFamily) {
    return {
      available: false,
      status: 409,
      error:
        opts.context === 'edit'
          ? DUPLICATE_EMAIL_EDIT_ERROR
          : `A family with email ${email} already exists. Use the invite flow to add them.`,
    };
  }

  return { available: true, email, normalized };
}

/**
 * For a location-scoped owner: whether a family at another location already uses
 * this email. Returns nothing about that family. False for everyone else.
 */
export async function emailUsedOutsideOwnerScope(tenantId: string, normalized: string): Promise<boolean> {
  if (!activeOwnerScope()) return false;
  const { data, error } = await outsideOwnerScope(async () => createServiceClient()
    .from('families').select('parent_email').eq('tenant_id', tenantId));
  if (error) throw new Error('Could not verify email right now. Please retry.');
  return (data ?? []).some((row) => typeof row.parent_email === 'string' && row.parent_email.trim().toLowerCase() === normalized);
}
