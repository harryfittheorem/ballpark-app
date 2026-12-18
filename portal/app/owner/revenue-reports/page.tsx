import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRevenueReportsData, getRevenueTransactions } from '@/lib/supabase/ownerQueries';
import { getPaymentAdjustments } from '@/lib/billing/adjustments';
import { RevenueReportsContent } from './RevenueReportsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export default async function RevenueReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ start?: string; end?: string }>;
}) {
  const params = await searchParams;
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const now = new Date();
  const twelveMonthsAgo = new Date(now.getTime() - 365 * 86_400_000);
  const defaultStart = `${twelveMonthsAgo.getFullYear()}-${String(twelveMonthsAgo.getMonth() + 1).padStart(2, '0')}-${String(twelveMonthsAgo.getDate()).padStart(2, '0')}`;
  const defaultEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const startDate = params.start ?? defaultStart;
  const endDate   = params.end   ?? defaultEnd;
  const startIso = new Date(startDate).toISOString();
  const endIso = new Date(new Date(endDate).getTime() + 86_400_000).toISOString();

  const [data, transactions, periodAdjustments] = await Promise.all([
    getRevenueReportsData(supabase, tenantId),
    getRevenueTransactions(supabase, tenantId, startDate, endDate),
    getPaymentAdjustments(supabase, tenantId, { startIso, endIso }),
  ]);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const gross = round2(
    transactions
      .filter(t => t.status === 'paid')
      .reduce((sum, t) => sum + t.amountDollars, 0),
  );
  const refunds = periodAdjustments.totals.refundedDollars;
  const chargebacks = periodAdjustments.totals.disputedDollars;
  const net = round2(gross - refunds - chargebacks);

  return (
    <RevenueReportsContent
      data={data}
      transactions={transactions}
      periodSummary={{ gross, refunds, chargebacks, net }}
      startDate={startDate}
      endDate={endDate}
      defaultStart={defaultStart}
      defaultEnd={defaultEnd}
    />
  );
}
