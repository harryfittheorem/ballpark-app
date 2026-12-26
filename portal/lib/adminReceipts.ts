/**
 * Read-only member receipts for location admins.
 *
 * Every read is limited to families whose home location is one of the admin's
 * staff_locations grants. No grants (or a failed grant read) means no families.
 */
import { redirect } from 'next/navigation';

import { readAppRole, readTenantId } from '@/lib/auth';
import { memberSearchMatches } from '@/lib/memberSearch';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRequestAuth } from '@/lib/supabase/requestAuth';

export const RECEIPT_STATUSES = ['paid', 'refunded', 'partially_refunded'];

export type ReceiptFamily = { id: string; parent: string; email: string | null; athletes: string[] };

export type ReceiptPayment = {
  id: string;
  family_id: string;
  amount_cents: number;
  created_at: string;
  status: string;
  payment_method: string | null;
  description?: string | null;
  membership_id: string | null;
  stripe_invoice_id: string | null;
  stripe_payment_intent_id: string | null;
  stripe_account_id?: string | null;
};

export function hasReceipt(p: ReceiptPayment): boolean {
  return RECEIPT_STATUSES.includes(p.status) && Boolean(p.stripe_invoice_id || p.stripe_payment_intent_id);
}

export async function requireReceiptsAdmin() {
  const { user, session } = await getRequestAuth();
  if (!user || !session) redirect('/login?reason=unauthenticated');
  let role: string = readAppRole(session);
  if (role === 'parent' && user.app_metadata?.app_role) role = String(user.app_metadata.app_role);
  if (role !== 'admin') redirect('/logout?reason=forbidden');
  const tenantId = readTenantId(session);
  if (!tenantId) redirect('/logout?reason=no-tenant');

  const service = createServiceClient();
  const grants = await service.from('staff_locations').select('location_id')
    .eq('user_id', user.id).eq('tenant_id', tenantId);
  if (grants.error) throw new Error('Unable to check your locations. Please retry.');
  const locationIds = (grants.data ?? []).map((g) => g.location_id as string).filter(Boolean);
  return { service, tenantId, locationIds };
}

type Scope = Awaited<ReturnType<typeof requireReceiptsAdmin>>;

type FamilyRow = {
  id: string;
  parent_first_name: string | null;
  parent_last_name: string | null;
  parent_email: string | null;
  parent_phone: string | null;
  kids: { first_name: string | null; last_name: string | null }[] | null;
};

const FAMILY_COLUMNS = 'id, parent_first_name, parent_last_name, parent_email, parent_phone, kids(first_name, last_name)';

const fullName = (first: string | null, last: string | null) => `${first ?? ''} ${last ?? ''}`.trim();

function toFamily(row: FamilyRow): ReceiptFamily {
  return {
    id: row.id,
    parent: fullName(row.parent_first_name, row.parent_last_name) || 'Unnamed parent',
    email: row.parent_email,
    athletes: (row.kids ?? []).map((k) => fullName(k.first_name, k.last_name)).filter(Boolean),
  };
}

export async function searchReceiptFamilies(scope: Scope, query: string): Promise<ReceiptFamily[]> {
  const found: ReceiptFamily[] = [];
  if (!scope.locationIds.length || query.trim().length < 2) return found;
  for (let from = 0; found.length < 25; from += 1000) {
    const { data, error } = await scope.service.from('families').select(FAMILY_COLUMNS)
      .eq('tenant_id', scope.tenantId).in('primary_location_id', scope.locationIds)
      .order('id').range(from, from + 999);
    if (error) throw new Error('Unable to search members. Please retry.');
    const rows = (data ?? []) as unknown as FamilyRow[];
    for (const row of rows) {
      const family = toFamily(row);
      const matches = [...(family.athletes.length ? family.athletes : [family.parent])].some((name) =>
        memberSearchMatches({
          name,
          parent: family.parent,
          parentLastName: row.parent_last_name,
          parentEmail: row.parent_email,
          parentPhone: row.parent_phone,
        }, query));
      if (matches) found.push(family);
    }
    if (rows.length < 1000) break;
  }
  return found.slice(0, 25);
}

/** Null when the family does not exist or is outside the admin's locations. */
export async function getReceiptFamily(scope: Scope, familyId: string): Promise<ReceiptFamily | null> {
  if (!scope.locationIds.length || !/^[0-9a-f-]{36}$/i.test(familyId)) return null;
  const { data, error } = await scope.service.from('families').select(FAMILY_COLUMNS)
    .eq('tenant_id', scope.tenantId).eq('id', familyId)
    .in('primary_location_id', scope.locationIds).maybeSingle();
  if (error) throw new Error('Unable to load this member. Please retry.');
  return data ? toFamily(data as unknown as FamilyRow) : null;
}

export async function listFamilyPayments(scope: Scope, familyId: string) {
  const { data, error } = await scope.service.from('payment_events').select('*')
    .eq('tenant_id', scope.tenantId).eq('family_id', familyId)
    .order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error('Unable to load payments. Please retry.');
  const payments = (data ?? []) as ReceiptPayment[];

  const ids = [...new Set(payments.map((p) => p.membership_id).filter((id): id is string => Boolean(id)))];
  const plans = new Map<string, string>();
  if (ids.length) {
    const memberships = await scope.service.from('memberships').select('id, plan_name')
      .eq('tenant_id', scope.tenantId).in('id', ids);
    for (const m of memberships.data ?? []) plans.set(m.id as string, m.plan_name as string);
  }
  return payments.map((p) => ({ ...p, item: p.description || (p.membership_id && plans.get(p.membership_id)) || 'Payment' }));
}
