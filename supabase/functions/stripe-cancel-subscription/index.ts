// =============================================================================
// supabase/functions/stripe-cancel-subscription/index.ts
// =============================================================================
// Task #189 — Stripe Connect Phase 3: Cancel a recurring membership subscription
//
// Auth model: Standard Supabase JWT required (admin or owner role only).
// Tenant isolation: caller's tenant_id (from JWT app_metadata) must match
// the target membership's tenant_id. The service-role membership query is
// scoped to BOTH membership_id AND tenant_id, preventing cross-tenant access.
//
// Deploy with:
//   npx supabase functions deploy stripe-cancel-subscription
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import { agreementIfSchemaReady } from '../_shared/billing-safety.ts';

const STRIPE_API_VERSION = '2024-06-20';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function encodeFormBody(obj: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.join('&');
}

async function stripePost(
  path: string,
  secretKey: string,
  body: Record<string, unknown>,
  stripeAccountId?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${secretKey}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers,
    body: encodeFormBody(body),
  });

  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string; code?: string } | undefined;
    if ((err as { code?: string })?.code === 'resource_missing') {
      throw Object.assign(new Error(err?.message ?? 'Not found'), { code: 'resource_missing' });
    }
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

async function stripeDelete(
  path: string,
  secretKey: string,
  stripeAccountId?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${secretKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
  };
  if (stripeAccountId) headers['Stripe-Account'] = stripeAccountId;

  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'DELETE',
    headers,
  });

  const data = await res.json() as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string; code?: string } | undefined;
    if ((err as { code?: string })?.code === 'resource_missing') {
      throw Object.assign(new Error(err?.message ?? 'Not found'), { code: 'resource_missing' });
    }
    throw new Error(err?.message ?? `Stripe error ${res.status}`);
  }
  return data;
}

function parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function resolveCancelTiming(
  cancelDate: string | undefined,
  immediate: boolean | undefined,
  now: Date = new Date(),
): { isImmediate: boolean; futureCancelAtUnix: number | null; futureCancelIso: string | null } {
  const nowSec = Math.floor(now.getTime() / 1000);
  const todayUtc = now.toISOString().slice(0, 10);
  const parsed = cancelDate ? parseIsoDate(cancelDate) : null;

  if (immediate === true) {
    return { isImmediate: true, futureCancelAtUnix: null, futureCancelIso: null };
  }

  if (!parsed || !cancelDate) {
    return { isImmediate: false, futureCancelAtUnix: null, futureCancelIso: null };
  }

  const endOfDayUnix = Math.floor(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day, 23, 59, 59) / 1000,
  );

  // Respect explicit immediate === false whenever end-of-day UTC is still strictly in the future
  // (e.g. US evening hours when local tomorrow equals todayUtc).
  if (immediate === false) {
    if (endOfDayUnix > nowSec) {
      return {
        isImmediate: false,
        futureCancelAtUnix: endOfDayUnix,
        futureCancelIso: new Date(endOfDayUnix * 1000).toISOString(),
      };
    }
    return { isImmediate: true, futureCancelAtUnix: null, futureCancelIso: null };
  }

  if (cancelDate <= todayUtc || endOfDayUnix <= nowSec) {
    return { isImmediate: true, futureCancelAtUnix: null, futureCancelIso: null };
  }

  return {
    isImmediate: false,
    futureCancelAtUnix: endOfDayUnix,
    futureCancelIso: new Date(endOfDayUnix * 1000).toISOString(),
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      },
    });
  }

  if (req.method !== 'POST') {
    return json({ error: { code: 'method_not_allowed', message: 'POST only' } }, 405);
  }

  const stripeKey = Deno.env.get('STRIPE_SECRET_KEY');
  if (!stripeKey) {
    return json({ error: { code: 'config_error', message: 'Stripe not configured' } }, 500);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;

  // ── Auth: verify caller JWT, role, and tenant ──────────────────────────────
  const authHeader = req.headers.get('Authorization') ?? '';
  const callerToken = authHeader.replace(/^Bearer\s+/i, '');
  if (!callerToken) {
    return json({ error: { code: 'unauthorized', message: 'Missing Authorization header' } }, 401);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${callerToken}` } },
  });
  const { data: { user }, error: authErr } = await callerClient.auth.getUser();
  if (authErr || !user) {
    return json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
  }

  let claims: Record<string, unknown> = {};
  try {
    const b64 = callerToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')));
  } catch { /* verified claims required */ }
  const userRole = claims.app_role;
  if (userRole !== 'admin' && userRole !== 'owner') {
    return json({ error: { code: 'forbidden', message: 'Admin or owner role required' } }, 403);
  }

  // Tenant isolation: read tenant_id from the JWT payload.
  // The Custom Access Token Hook injects tenant_id as a top-level JWT claim —
  // it is NOT stored in raw_app_meta_data, so auth.getUser() does NOT surface
  // it in user.app_metadata. Decode the token payload directly (signature was
  // already verified by auth.getUser() above).
  const callerTenantId: string = (() => {
    try {
      const parts = callerToken.split('.');
      if (parts.length < 2) return '';
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(b64)) as Record<string, unknown>;
      return (payload.tenant_id as string | undefined)
        ?? (user.app_metadata?.tenant_id as string | undefined)
        ?? '';
    } catch {
      return (user.app_metadata?.tenant_id as string | undefined) ?? '';
    }
  })();
  if (!callerTenantId) {
    return json({ error: { code: 'forbidden', message: 'No tenant in token — re-authenticate' } }, 403);
  }

  let body: { membership_id?: string; cancel_date?: string; immediate?: boolean };
  try {
    body = await req.json();
  } catch {
    return json({ error: { code: 'bad_json', message: 'Invalid request body' } }, 400);
  }

  const { membership_id, cancel_date, immediate } = body;
  if (!membership_id) {
    return json({ error: { code: 'missing_param', message: 'membership_id required' } }, 422);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const todayUtc = nowIso.slice(0, 10);
  const yesterdayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1))
    .toISOString()
    .slice(0, 10);

  let parsedCancelDate: { year: number; month: number; day: number } | null = null;
  if (cancel_date !== undefined) {
    if (typeof cancel_date !== 'string') {
      return json({ error: { code: 'invalid_param', message: 'cancel_date must be a YYYY-MM-DD string' } }, 422);
    }
    parsedCancelDate = parseIsoDate(cancel_date);
    if (!parsedCancelDate) {
      return json({ error: { code: 'invalid_param', message: 'cancel_date must be a valid YYYY-MM-DD date' } }, 422);
    }
    // Allow 1-day buffer behind UTC for US timezones picking their local "today",
    // while rejecting dates strictly in the past.
    if (cancel_date < yesterdayUtc) {
      return json({ error: { code: 'invalid_param', message: 'Cancellation date cannot be in the past' } }, 422);
    }
  }

  const { isImmediate, futureCancelAtUnix, futureCancelIso } = resolveCancelTiming(
    cancel_date,
    immediate,
    now,
  );

  const supabase = createClient(supabaseUrl, serviceKey);

  // Load membership — scoped to BOTH membership_id AND caller's tenant_id (tenant isolation)
  const { data: mem, error: memErr } = await supabase
    .from('memberships')
    .select(`
      id, stripe_subscription_id, status, tenant_id, family_id, plan_type,
      families!inner(id, primary_location_id)
    `)
    .eq('id', membership_id)
    .eq('tenant_id', callerTenantId)
    .single();

  if (memErr || !mem) {
    return json({ error: { code: 'not_found', message: 'Membership not found or access denied' } }, 404);
  }

  if (immediate !== true && mem.plan_type === 'otc') return json({ ok:false, notPerformed:true, error:{code:'immediate_only',message:'OTC packs can only be cancelled immediately; pass immediate: true to cancel now'} },422);
  if ((immediate === false && isImmediate) || (!isImmediate && !futureCancelIso && !mem.stripe_subscription_id)) {
    return json({ ok:false, notPerformed:true, error:{code:'invalid_date',message:'Choose a future cancellation date.'} },422);
  }
  const recordAudit = async (eventType: string, note: string) => {
    await supabase.from('membership_admin_events').insert({
      tenant_id: callerTenantId,
      membership_id,
      event_type: eventType,
      note,
      created_by: user.email ?? user.id,
    }).then(null, () => {});
  };

  if (!mem.stripe_subscription_id) {
    if (futureCancelIso) {
      const { error: saveError } = await supabase
        .from('memberships')
        .update({
          cancel_at: futureCancelIso,
          cancel_effective_at: futureCancelIso,
          cancel_requested_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', membership_id)
        .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);
      await recordAudit('cancellation_scheduled', `Scheduled cancellation for ${cancel_date} (no Stripe subscription linked).`);
      return json({
        ok: true,
        cancel_at_period_end: false,
        cancelled_immediately: false,
        cancel_at: futureCancelIso,
        cancel_effective_at: futureCancelIso,
      });
    }

    // Immediate cancellation with no Stripe subscription
    const { error: saveError } = await supabase
      .from('memberships')
      .update({
        status: 'cancelled',
        cancelled_at: nowIso,
        cancel_at: nowIso,
        cancel_effective_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', membership_id)
      .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);
    await recordAudit('cancelled', 'Cancelled membership immediately (no Stripe subscription linked).');
    return json({
      ok: true,
      cancel_at_period_end: false,
      cancelled_immediately: true,
      cancel_at: nowIso,
      cancel_effective_at: nowIso,
    });
  }

  const fam = mem.families as unknown as { id: string; primary_location_id: string };

  const { data: location } = await supabase
    .from('locations')
    .select('stripe_account_id')
    .eq('id', fam.primary_location_id)
    .single();

  let connectedAccountId = location?.stripe_account_id as string | null;
  let safetyBound = false;
  if (Deno.env.get('BILLING_SAFETY_ENABLED') === 'true') {
    try {
      const bound = await agreementIfSchemaReady(supabase, membership_id, callerTenantId);
      if (bound) {
        connectedAccountId = bound.stripe_account_id;
        safetyBound = true;
      }
    } catch {
      return json({ error: { code: 'merchant_unverified', message: 'Cancellation needs verified original merchant ownership. No subscription was changed.' } }, 409);
    }
  }
  if (!connectedAccountId) return json({ error: { code: 'merchant_unverified', message: 'Originating merchant required' } }, 409);

  // Destination Charges: subscriptions live on the PLATFORM account (no
  // Stripe-Account header). Fall back to the connected account if Stripe
  // returns resource_missing for a legacy direct-charge subscription.
  // When billing safety schema is present, preserve the bound-merchant path.
  const runPlatformWithLegacyFallback = async <T,>(
    fn: (account?: string) => Promise<T>,
  ): Promise<T> => {
    if (safetyBound && connectedAccountId) {
      return await fn(connectedAccountId);
    }
    try {
      return await fn(undefined);
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === 'resource_missing' && connectedAccountId) {
        return await fn(connectedAccountId);
      }
      throw e;
    }
  };

  try {
    if (isImmediate) {
      // Cancel immediately on Stripe
      await runPlatformWithLegacyFallback((acct) =>
        stripeDelete(`subscriptions/${mem.stripe_subscription_id}`, stripeKey, acct),
      );

      const { error: saveError } = await supabase
        .from('memberships')
        .update({
          status: 'cancelled',
          cancelled_at: nowIso,
          cancel_at: nowIso,
          cancel_effective_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', membership_id)
        .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);

      await recordAudit('cancelled', `Cancelled Stripe subscription immediately (${cancel_date ?? todayUtc}).`);
      console.log(`[stripe-cancel-subscription] sub=${mem.stripe_subscription_id} immediate=true tenant=${callerTenantId}`);

      return json({
        ok: true,
        cancel_at_period_end: false,
        cancelled_immediately: true,
        cancel_at: nowIso,
        cancel_effective_at: nowIso,
      });
    }

    if (futureCancelAtUnix && futureCancelIso) {
      // Schedule Stripe subscription cancellation for the explicit cancellation date
      const cancelled = await runPlatformWithLegacyFallback((acct) =>
        stripePost(
          `subscriptions/${mem.stripe_subscription_id}`,
          stripeKey,
          { cancel_at: futureCancelAtUnix },
          acct,
        ),
      );

      const cancelAt = cancelled.cancel_at
        ? new Date((cancelled.cancel_at as number) * 1000).toISOString()
        : futureCancelIso;

      const { error: saveError } = await supabase
        .from('memberships')
        .update({
          cancel_at: cancelAt,
          cancel_effective_at: cancelAt,
          cancel_requested_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', membership_id)
        .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);

      await recordAudit('cancellation_scheduled', `Scheduled Stripe subscription cancellation for ${cancel_date}.`);
      console.log(`[stripe-cancel-subscription] sub=${mem.stripe_subscription_id} cancel_at=${cancelAt} tenant=${callerTenantId}`);

      return json({
        ok: true,
        cancel_at_period_end: false,
        cancelled_immediately: false,
        cancel_at: cancelAt,
        cancel_effective_at: cancelAt,
      });
    }

    // Legacy fallback when no cancel_date was supplied: cancel at period end
    const cancelled = await runPlatformWithLegacyFallback((acct) =>
      stripePost(
        `subscriptions/${mem.stripe_subscription_id}`,
        stripeKey,
        { cancel_at_period_end: 'true' },
        acct,
      ),
    );

    const periodEnd = cancelled.cancel_at ?? cancelled.current_period_end;
    if (!periodEnd) throw new Error('Could not confirm period end; reconcile the subscription.');
    const cancelAt = new Date((periodEnd as number) * 1000).toISOString();

    const { error: saveError } = await supabase
      .from('memberships')
      .update({
        cancel_at: cancelAt,
        cancel_effective_at: cancelAt,
        cancel_requested_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', membership_id)
      .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);

    await recordAudit('cancellation_scheduled', `Scheduled Stripe subscription cancellation at period end${cancelAt ? ` (${cancelAt.slice(0, 10)})` : ''}.`);
    console.log(`[stripe-cancel-subscription] sub=${mem.stripe_subscription_id} cancel_at=${cancelAt} tenant=${callerTenantId}`);

    return json({
      ok: true,
      cancel_at_period_end: true,
      cancelled_immediately: false,
      cancel_at: cancelAt,
      cancel_effective_at: cancelAt,
    });
  } catch (err) {
    const e = err as Error & { code?: string };
    if (e.code === 'resource_missing') {
      if (!isImmediate) return json({ok:false, notPerformed:true, error:{code:'missing_subscription',message:'Subscription missing. Cancellation was not scheduled.'}},422);
      if (safetyBound) return json({ error: { code: 'reconcile_required', message: 'Stripe subscription missing on the bound merchant. Reconcile before changing local status.' } }, 409);
      // Subscription already gone — clean up DB (tenant-scoped)
      const { error: saveError } = await supabase
        .from('memberships')
        .update({
          status: 'cancelled',
          cancelled_at: nowIso,
          cancel_at: nowIso,
          cancel_effective_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', membership_id)
        .eq('tenant_id', callerTenantId).select('id').single();
      if (saveError) return json({error:{code:'reconcile_required',message:'Membership update not confirmed. Check cancellation status before retrying.'}}, 502);
      return json({
        ok: true,
        cancel_at_period_end: false,
        cancelled_immediately: true,
        cancel_at: nowIso,
        cancel_effective_at: nowIso,
      });
    }
    console.error(`[stripe-cancel-subscription] Stripe error: ${e.message}`);
    return json({ error: { code: 'stripe_error', message: e.message } }, 500);
  }
});
