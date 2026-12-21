/**
 * POST / DELETE /api/hq/royalties/statements/[id]/adjustments
 *
 * Adds or removes a manual line-item adjustment (credit or debit) on a monthly
 * royalty statement that has not yet been charged (`draft`, `ready`, or `failed`).
 *
 * Security: HQ super-admin only.
 */
import { type NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { assertHQSuperAdmin } from '@/lib/royalties/auth';
import { isStatementEditable, type RoyaltyStatementStatus } from '@/lib/royalties/calculations';
import { recomputeStatementAfterAdjustment } from '@/lib/royalties/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id: statementId } = await context.params;
  if (!statementId) {
    return NextResponse.json({ error: 'Statement ID is required' }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    amountCents?: number;
    reason?: string;
  };

  const amountCents = Math.round(Number(body.amountCents));
  const reason = (body.reason ?? '').trim();

  if (!Number.isFinite(amountCents) || amountCents === 0) {
    return NextResponse.json(
      { error: 'amountCents must be a non-zero integer (negative for credit, positive for debit)' },
      { status: 400 },
    );
  }
  if (Math.abs(amountCents) > 50_000_000) {
    return NextResponse.json({ error: 'Adjustment amount exceeds allowed bounds' }, { status: 400 });
  }
  if (reason.length < 2 || reason.length > 500) {
    return NextResponse.json({ error: 'reason must be between 2 and 500 characters' }, { status: 400 });
  }

  const service = createServiceClient();
  const { data: stmt, error: stmtErr } = await service
    .from('royalty_statements')
    .select('id, tenant_id, location_id, status')
    .eq('id', statementId)
    .maybeSingle();

  if (stmtErr) return NextResponse.json({ error: stmtErr.message }, { status: 500 });
  if (!stmt) return NextResponse.json({ error: 'Royalty statement not found' }, { status: 404 });

  if (!isStatementEditable(stmt.status as RoyaltyStatementStatus)) {
    return NextResponse.json(
      { error: `Cannot adjust a statement while status is "${stmt.status}".` },
      { status: 409 },
    );
  }

  const { data: inserted, error: insErr } = await service
    .from('royalty_statement_adjustments')
    .insert({
      statement_id: statementId,
      tenant_id: stmt.tenant_id,
      location_id: stmt.location_id,
      amount_cents: amountCents,
      reason,
      created_by: admin.userId,
      created_by_email: admin.email,
    })
    .select('id, statement_id, amount_cents, reason, created_by_email, created_at')
    .single();

  if (insErr || !inserted) {
    return NextResponse.json({ error: insErr?.message ?? 'Failed to add adjustment' }, { status: 500 });
  }

  const totals = await recomputeStatementAfterAdjustment(service, statementId);
  return NextResponse.json({
    ok: true,
    adjustment: {
      id: inserted.id,
      statementId: inserted.statement_id,
      amountCents: inserted.amount_cents,
      reason: inserted.reason,
      createdByEmail: inserted.created_by_email,
      createdAt: inserted.created_at,
    },
    ...totals,
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const admin = await assertHQSuperAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id: statementId } = await context.params;
  const adjustmentId = req.nextUrl.searchParams.get('adjustmentId');
  if (!statementId || !adjustmentId) {
    return NextResponse.json({ error: 'statementId and adjustmentId are required' }, { status: 400 });
  }

  const service = createServiceClient();
  const { data: stmt, error: stmtErr } = await service
    .from('royalty_statements')
    .select('id, status')
    .eq('id', statementId)
    .maybeSingle();

  if (stmtErr) return NextResponse.json({ error: stmtErr.message }, { status: 500 });
  if (!stmt) return NextResponse.json({ error: 'Royalty statement not found' }, { status: 404 });

  if (!isStatementEditable(stmt.status as RoyaltyStatementStatus)) {
    return NextResponse.json(
      { error: `Cannot remove adjustments while status is "${stmt.status}".` },
      { status: 409 },
    );
  }

  const { error: delErr } = await service
    .from('royalty_statement_adjustments')
    .delete()
    .eq('id', adjustmentId)
    .eq('statement_id', statementId);

  if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });

  const totals = await recomputeStatementAfterAdjustment(service, statementId);
  return NextResponse.json({ ok: true, ...totals });
}
