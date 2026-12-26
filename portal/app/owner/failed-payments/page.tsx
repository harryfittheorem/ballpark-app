import { ownerPage } from '@/lib/owner/scope';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getFailedPayments } from '@/lib/supabase/ownerQueries';
import { FailedPaymentsContent } from './FailedPaymentsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

async function FailedPaymentsPage({
  searchParams,
}: {
  searchParams?: Promise<{ window?: string | string[] }>;
}) {
  const [{ tenantId }, params] = await Promise.all([
    requireOwnerContext(),
    searchParams ?? Promise.resolve({} as { window?: string | string[] }),
  ]);
  const rawWindow = Array.isArray(params.window) ? params.window[0] : params.window;
  const initialWindow: '30d' | 'all' = rawWindow === '30d' ? '30d' : 'all';
  const supabase = createServiceClient();
  const payments = await getFailedPayments(supabase, tenantId);
  return <FailedPaymentsContent payments={payments} initialWindow={initialWindow} />;
}

export default ownerPage(FailedPaymentsPage);
