import { NextResponse } from 'next/server';

import { getReceiptFamily, hasReceipt, requireReceiptsAdmin, type ReceiptPayment } from '@/lib/adminReceipts';
import { findReceiptUrl } from '@/lib/stripe/receiptUrl';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const text = (message: string, status: number) =>
  new NextResponse(message, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(_req: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  const [{ paymentId }, scope] = await Promise.all([params, requireReceiptsAdmin()]);
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return text('Receipt not found.', 404);

  const { data, error } = await scope.service.from('payment_events').select('*')
    .eq('tenant_id', scope.tenantId).eq('id', paymentId).maybeSingle();
  if (error) return text('Unable to load the receipt. Please retry.', 500);
  const payment = data as ReceiptPayment | null;
  // Same answer for "missing" and "another location", so ids reveal nothing.
  if (!payment?.family_id || !(await getReceiptFamily(scope, payment.family_id))) return text('Receipt not found.', 404);
  if (!hasReceipt(payment)) return text('There is no Stripe receipt for this payment.', 404);

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return text('Stripe is not configured.', 503);
  const locations = await scope.service.from('locations').select('stripe_account_id').eq('tenant_id', scope.tenantId);
  if (locations.error) return text('Unable to load the receipt. Please retry.', 500);

  try {
    const url = await findReceiptUrl(
      payment,
      [payment.stripe_account_id, ...(locations.data ?? []).map((l) => l.stripe_account_id as string | null)],
      key,
    );
    return url ? NextResponse.redirect(url) : text('Stripe has no receipt for this payment.', 404);
  } catch {
    return text('Stripe could not return the receipt. Please retry.', 502);
  }
}
