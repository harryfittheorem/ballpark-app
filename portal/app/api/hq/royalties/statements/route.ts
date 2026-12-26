/**
 * GET / POST /api/hq/royalties/statements
 *
 * GET  ?month=YYYY-MM&recalculate=1  — returns monthly royalty statements for all active locations
 * POST { billingMonth: 'YYYY-MM' }   — recalculates ledger revenue/refunds and refreshes draft/ready statements
 *
 * Security: HQ super-admin only.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertHQSuperAdmin } from '@/lib/royalties/auth';
import { getDefaultBillingMonth, parseBillingMonth } from '@/lib/royalties/calculations';
import {
  generateMonthlyRoyaltyStatements,
  loadHQMonthlyRoyalties,
} from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const rawMonth = req.nextUrl.searchParams.get('month');
  const month = rawMonth ?? getDefaultBillingMonth();
  if (!parseBillingMonth(month)) {
    return NextResponse.json({ error: 'month must be in YYYY-MM format' }, { status: 400 });
  }

  const recalculate = req.nextUrl.searchParams.get('recalculate') === '1';
  const service = createServiceClient();

  try {
    const payload = recalculate
      ? await generateMonthlyRoyaltyStatements(service, month)
      : await loadHQMonthlyRoyalties(service, month, { autoGenerateIfEmpty: true });
    return NextResponse.json({ ok: true, ...payload });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load royalty statements';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { billingMonth?: string };
  const month = body.billingMonth ?? getDefaultBillingMonth();
  if (!parseBillingMonth(month)) {
    return NextResponse.json({ error: 'billingMonth must be in YYYY-MM format' }, { status: 400 });
  }

  const service = createServiceClient();
  try {
    const payload = await generateMonthlyRoyaltyStatements(service, month);
    return NextResponse.json({ ok: true, ...payload });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to recalculate royalty statements';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
