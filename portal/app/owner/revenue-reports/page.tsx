import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getRevenueReportsData, getRevenueTransactions } from '@/lib/supabase/ownerQueries';
import { RevenueReportsContent } from './RevenueReportsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { REPORT_TIME_ZONE, parseRevenueRange } from '@/lib/reports/dateRange';
import { formatDateInTimeZone } from '@/lib/marketing/metrics';

export default async function RevenueReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; start?: string; end?: string }>;
}) {
  const params = await searchParams;
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  const today = formatDateInTimeZone(new Date(), REPORT_TIME_ZONE)!;
  const range = parseRevenueRange(params, today);

  const [data, transactions] = await Promise.all([
    getRevenueReportsData(supabase, tenantId, range),
    getRevenueTransactions(supabase, tenantId, range.from, range.to),
  ]);

  return (
    <RevenueReportsContent
      data={data}
      transactions={transactions}
      range={range}
      today={today}
    />
  );
}
