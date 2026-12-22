import { ownerRoute } from '@/lib/owner/scope';
import { agentTarget } from '@/lib/agent/requestScope';
/**
 * POST /api/stripe/connect/disconnect
 *
 * Removes a Stripe Connect link safely:
 *  - In live mode or when BILLING_SAFETY_ENABLED=true, runs the full atomic
 *    provider dependency check + `billing_disconnect` RPC.
 *  - For pre-production Stripe test-mode accounts (`sk_test_...`), supports
 *    safe disconnect and optional Option A account recreation (`recreate: true`)
 *    so legacy Express test accounts can be cleanly migrated to embedded accounts.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { readAppRole, readTenantId } from '@/lib/auth';
import { billingSafetyEnabled, rpc, provider } from '@/lib/stripe/billingSafety';
import { createOptionAConnectedAccount, isMissingColumnError } from '@/lib/stripe/connectAccount';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function err(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

async function onPOST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return err(401, 'Unauthorized');
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) return err(401, 'Unauthorized');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin' && !agentTarget(session?.user?.id)) return err(403, 'Forbidden');

  const tenantId = agentTarget(session?.user?.id)?.tenantId ?? readTenantId(session);
  if (!tenantId) return err(401, 'No tenant in session');

  const body = await req.json().catch(() => ({})) as {
    location_id?: string;
    recreate?: boolean;
  };
  const locationId = body.location_id as string | undefined;
  if (!locationId) return err(400, 'location_id is required');

  const { data: location, error: locErr } = await supabase
    .from('locations')
    .select('id, name, email, tenant_id, stripe_account_id')
    .eq('id', locationId)
    .eq('tenant_id', tenantId)
    .single();

  if (locErr || !location) return err(404, 'Location not found');

  const svc = createServiceClient();
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return err(409, 'Cannot verify provider dependencies; disconnect blocked.');

  const isTestModeKey = key.startsWith('sk_test_');
  const safetyOn = billingSafetyEnabled();

  if (!safetyOn && !isTestModeKey) {
    return err(
      409,
      'Disconnect is release-blocked until billing dependencies can be verified. No subscriptions were cancelled.',
    );
  }

  try {
    if (safetyOn) {
      if (location.stripe_account_id) {
        const stripe = provider(key);
        let after = '';
        do {
          const page = await stripe(
            `subscriptions?status=all&limit=100${after ? `&starting_after=${after}` : ''}`,
            location.stripe_account_id,
          );
          if ((page.data ?? []).some((s: { status: string }) => !['canceled', 'incomplete_expired'].includes(s.status))) {
            return err(409, 'Disconnect blocked: Stripe still has subscriptions on this merchant. No subscriptions were cancelled.');
          }
          if (!page.has_more) break;
          if (!page.data?.length) return err(409, 'Provider dependency listing incomplete; disconnect blocked.');
          after = page.data[page.data.length - 1].id;
        } while (true);
        for (const status of ['open', 'draft']) {
          const invoices = await stripe(`invoices?status=${status}&limit=1`, location.stripe_account_id);
          if (invoices.data?.length) return err(409, 'Disconnect blocked: unresolved Stripe invoices require finance review.');
        }
        const payments = await stripe('payment_intents?limit=1', location.stripe_account_id);
        if (payments.data?.length) return err(409, 'Disconnect blocked: merchant payment history requires an approved retention and reconciliation plan.');
      }
      await rpc(svc, 'billing_disconnect', { p_location: locationId, p_tenant: tenantId });
    } else {
      // Pre-production test-mode disconnect (sk_test_...): clear local link so
      // test locations can be cleanly recreated as Option A embedded accounts.
      const baseReset = {
        stripe_account_id: null,
        stripe_onboarding_status: 'not_connected',
        stripe_account_name: null,
        stripe_payout_interval: null,
        updated_at: new Date().toISOString(),
      };
      const extendedReset = {
        ...baseReset,
        stripe_account_controller_mode: null,
        stripe_payout_alert_status: null,
        stripe_payout_alert_message: null,
        stripe_payout_alert_at: null,
        stripe_open_dispute_count: 0,
      };
      const resetRes = await svc
        .from('locations')
        .update(extendedReset)
        .eq('id', locationId)
        .eq('tenant_id', tenantId);
      if (resetRes.error && isMissingColumnError(resetRes.error)) {
        const retry = await svc
          .from('locations')
          .update(baseReset)
          .eq('id', locationId)
          .eq('tenant_id', tenantId);
        if (retry.error) return err(500, retry.error.message);
      } else if (resetRes.error) {
        return err(500, resetRes.error.message);
      }
    }

    // Optional immediate recreate for Option A embedded account
    if (body.recreate) {
      const created = await createOptionAConnectedAccount({
        secretKey: key,
        tenantId,
        locationId,
        locationName: (location.name as string | null) ?? null,
        ownerEmail: (location.email as string | null) ?? user.email ?? null,
        idempotencyKey: `location-recreate-embedded:${tenantId}:${locationId}:${Date.now()}`,
      });
      if (!created.ok) {
        return NextResponse.json({
          ok: true,
          disconnected: true,
          recreate_error: created.error,
        });
      }
      const updateBase = {
        stripe_account_id: created.accountId,
        stripe_onboarding_status: 'pending',
        updated_at: new Date().toISOString(),
      };
      const upd = await svc
        .from('locations')
        .update({ ...updateBase, stripe_account_controller_mode: 'platform_embedded' })
        .eq('id', locationId)
        .eq('tenant_id', tenantId);
      if (upd.error && isMissingColumnError(upd.error)) {
        await svc.from('locations').update(updateBase).eq('id', locationId).eq('tenant_id', tenantId);
      }
      return NextResponse.json({
        ok: true,
        recreated: true,
        stripe_account_id: created.accountId,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return err(409, e instanceof Error ? e.message : 'Billing dependencies prevent disconnect');
  }
}

export const POST = ownerRoute(onPOST);
