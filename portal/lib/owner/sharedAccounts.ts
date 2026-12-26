import { createServiceClient } from '@/lib/supabase/serviceClient';
import { activeOwnerScope, outsideOwnerScope } from './scopeStore';

/**
 * For a location-scoped owner: the given Stripe accounts that also take
 * payments for a location outside their access. A figure read from such an
 * account cannot be split by location. Empty for everyone else.
 */
export async function stripeAccountsSharedOutsideScope(accounts: (string | null | undefined)[]): Promise<Set<string>> {
  const scope = activeOwnerScope();
  const wanted = [...new Set(accounts.filter((id): id is string => !!id))];
  if (!scope || !wanted.length) return new Set();
  const { data, error } = await outsideOwnerScope(async () => createServiceClient()
    .from('locations').select('id, stripe_account_id').in('stripe_account_id', wanted));
  // Unsure means shared: never risk showing another location's total.
  if (error) return new Set(wanted);
  return new Set((data ?? []).filter((row) => !scope.ids.includes(row.id)).map((row) => row.stripe_account_id as string));
}

/** The same question for a Meta ad account, which reports spend for the whole account. */
export async function adAccountSharedOutsideScope(account: string | null, envMap: Record<string, string>): Promise<boolean> {
  const scope = activeOwnerScope();
  if (!scope || !account) return false;
  if (Object.entries(envMap).some(([id, value]) => value === account && !scope.ids.includes(id))) return true;
  const { data, error } = await outsideOwnerScope(async () => createServiceClient()
    .from('marketing_ad_account_links').select('location_id').eq('ad_account_id', account));
  // The table is optional; without it the environment map above is the whole picture.
  if (error) return !['42P01', 'PGRST205'].includes(error.code);
  return (data ?? []).some((row) => !scope.ids.includes(row.location_id as string));
}
