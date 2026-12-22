import { ownerPage } from '@/lib/owner/scope';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRevenueReportsData, getRevenueTransactions } from '@/lib/supabase/ownerQueries';
import { getPaymentAdjustments } from '@/lib/billing/adjustments';
import { RevenueReportsContent } from './RevenueReportsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { REPORT_TIME_ZONE, parseRevenueRange } from '@/lib/reports/dateRange';
import { formatDateInTimeZone } from '@/lib/marketing/metrics';

async function RevenueReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; start?: string; end?: string }>;
}) {
  const params = await searchParams;
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const today = formatDateInTimeZone(new Date(), REPORT_TIME_ZONE)!;
  const range = parseRevenueRange(params, today);

  const startIso = new Date(`${range.from}T00:00:00`).toISOString();
  const endIso = new Date(new Date(`${range.to}T00:00:00`).getTime() + 86_400_000).toISOString();

  const [data, transactions, periodAdjustments] = await Promise.all([
    getRevenueReportsData(supabase, tenantId, range),
    getRevenueTransactions(supabase, tenantId, range.from, range.to),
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
      range={range}
      today={today}
      periodSummary={{ gross, refunds, chargebacks, net }}
    />
  );
}

export default ownerPage(RevenueReportsPage);
