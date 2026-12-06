/**
 * POST /api/stripe/connect/disconnect
 *
 * Removes a connection only after an atomic dependency check. Never cancels
 * subscriptions or deauthorizes the merchant at Stripe.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { billingSafetyEnabled, rpc, provider } from '@/lib/stripe/billingSafety';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return err(401, 'Unauthorized');
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') return err(403, 'Forbidden');

  const tenantId = readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  const body = await req.json().catch(() => ({})) as { location_id?: string };
  const locationId = body.location_id as string | undefined;
  if (!locationId) return err(400, 'location_id is required');

  // Verify the location belongs to the owner's tenant using the user client
  const { data: location, error: locErr } = await supabase
    .from('locations')
    .select('id, tenant_id, stripe_account_id')
    .eq('id', locationId)
    .eq('tenant_id', tenantId)
    .single();

  if (locErr || !location) return err(404, 'Location not found');

  // Clear Stripe fields using service-role client
  const svc = createServiceClient();
  if (!billingSafetyEnabled()) return err(409, 'Disconnect is release-blocked until billing dependencies can be verified. No subscriptions were cancelled.');
  try {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return err(409, 'Cannot verify provider dependencies; disconnect blocked.');
    if (location.stripe_account_id) {
      const stripe = provider(key);
      let after = '';
      do {
        const page = await stripe(`subscriptions?status=all&limit=100${after ? `&starting_after=${after}` : ''}`, location.stripe_account_id);
        if ((page.data ?? []).some((s: { status: string }) => !['canceled','incomplete_expired'].includes(s.status))) {
          return err(409, 'Disconnect blocked: Stripe still has subscriptions on this merchant. No subscriptions were cancelled.');
        }
        if (!page.has_more) break;
        if (!page.data?.length) return err(409, 'Provider dependency listing incomplete; disconnect blocked.');
        after = page.data[page.data.length - 1].id;
      } while (true);
      for (const status of ['open','draft']) {
        const invoices = await stripe(`invoices?status=${status}&limit=1`, location.stripe_account_id);
        if (invoices.data?.length) return err(409, 'Disconnect blocked: unresolved Stripe invoices require finance review.');
      }
      const payments = await stripe('payment_intents?limit=1', location.stripe_account_id);
      if (payments.data?.length) return err(409, 'Disconnect blocked: merchant payment history requires an approved retention and reconciliation plan.');
    }
    await rpc(svc, 'billing_disconnect', { p_location: locationId, p_tenant: tenantId });
    return NextResponse.json({ ok: true });
  } catch (e) { return err(409, e instanceof Error ? e.message : 'Billing dependencies prevent disconnect'); }
}
