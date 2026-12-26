import { ownerRoute } from '@/lib/owner/scope';
import { activeOwnerScope } from '@/lib/owner/scopeStore';
import {execution} from '@/lib/agent/requestScope';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { billingSafetyEnabled, checked, provider, refund, reconcileAgreement } from '@/lib/stripe/billingSafety';
import { AGENT_CEILING_HEADER, ceilingDenial } from '@/lib/agent/ceiling';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function onGET() {
  const { tenantId } = await requireOwnerContext();
  if (!billingSafetyEnabled()) return NextResponse.json({ error: 'Billing safety is awaiting separately approved activation. Refunds and ledger repair are locked.', notPerformed: true }, { status: 503 });
  const db = createServiceClient();
  try {
    const [payments, adjustments, issues, agreements] = await Promise.all([
      checked(db.from('payment_events').select('id,amount_cents,stripe_account_id,stripe_payment_intent_id,created_at')
        .eq('tenant_id', tenantId).eq('status', 'paid').not('billing_identity', 'is', null).order('created_at', { ascending: false }).limit(100)),
      checked(db.from('billing_adjustments').select('*').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(100)),
      execution.getStore()||activeOwnerScope()?Promise.resolve(null):checked(db.from('billing_reconciliation').select('*').eq('tenant_id', tenantId).order('observed_at', { ascending: false }).limit(100)),
      checked(db.from('billing_agreements').select('id,membership_id,stripe_account_id').eq('tenant_id', tenantId).limit(100)),
    ]);
    return NextResponse.json({ payments, adjustments, issues, agreements, ...(issues===null?{notice:'Tenant-wide reconciliation issues are not available for individual locations.'}:{}) });
  } catch { return NextResponse.json({ error: 'Billing evidence unavailable; no figures should be treated as zero.' }, { status: 503 }); }
}

async function onPOST(req: NextRequest) {
  const { tenantId, user } = await requireOwnerContext();
  if (!billingSafetyEnabled()) return NextResponse.json({ error: 'Billing safety activation is not approved. No refund or ledger repair was made.', notPerformed: true }, { status: 503 });
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return NextResponse.json({ error: 'Billing provider is unavailable. No refund or ledger repair was made.', notPerformed: true }, { status: 503 });
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const db = createServiceClient();
  try {
    if (body.action === 'refund') {
      const ceilingRefusal = ceilingDenial(req.headers.get(AGENT_CEILING_HEADER), body.amountCents);
      if (ceilingRefusal) return NextResponse.json({ error: ceilingRefusal.replace('Nothing was charged.', 'Nothing was refunded.') }, { status: 403 });
      const result = await refund(db, provider(key), {
        id: body.requestId, payment: body.paymentId, amount: body.amountCents,
        reason: typeof body.reason === 'string' ? body.reason : '', tenant: tenantId, actor: user.id,
      });
      return NextResponse.json({ result });
    }
    if (body.action === 'reconcile') {
      const a = await checked(db.from('billing_agreements').select('*').eq('id', body.agreementId).eq('tenant_id', tenantId).single());
      const result = await reconcileAgreement(db, provider(key), a, user.id);
      return NextResponse.json({ result });
    }
    return NextResponse.json({ error: 'Invoice void, write-off, credits and royalty/fee reimbursement require separately approved financial rules. No provider action was taken.' }, { status: 409 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Billing action requires review. Retry only the same request.' }, { status: 409 });
  }
}

export const GET = ownerRoute(onGET);
export const POST = ownerRoute(onPOST);
