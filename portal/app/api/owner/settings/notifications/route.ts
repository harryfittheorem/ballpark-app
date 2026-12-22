import { ownerRoute } from '@/lib/owner/scope';
import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { requireOwnerContext } from '@/lib/ownerAccess';

const VALID_ALERT_KEYS = [
  'preBillingReeval',
  'anniversary',
  'weeklyDigest',
  'failedPayment',
  'atRiskWeeklySummary',
] as const;

type NotificationConfig = Record<typeof VALID_ALERT_KEYS[number], boolean>;

async function onPOST(req: NextRequest) {
  try {
    const { tenantId } = await requireOwnerContext();
    const body = await req.json() as Partial<NotificationConfig>;

    const config: NotificationConfig = {
      preBillingReeval: body.preBillingReeval !== false,
      anniversary: body.anniversary !== false,
      weeklyDigest: body.weeklyDigest !== false,
      failedPayment: body.failedPayment !== false,
      atRiskWeeklySummary: body.atRiskWeeklySummary !== false,
    };

    const supabase = createServiceClient();
    const { error } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
      .from('tenant_config')
      .update({ notification_config: config })
      .eq('tenant_id', tenantId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Unknown error' }, { status: 500 });
  }
}

export const POST = ownerRoute(onPOST, { tenantWide: true });
