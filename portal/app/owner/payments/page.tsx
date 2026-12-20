import { Suspense } from 'react';
import { TableSkeleton } from '@/components/ui/RouteSkeletons';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getLocationsStripeStatus } from '@/lib/supabase/ownerQueries';
import { loadTenantProcessingFeeConfig } from '@/lib/stripe/processingFees';
import { PaymentsContent } from './PaymentsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export default async function PaymentsPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();
  const [locations, processingFeeConfig] = await Promise.all([
    getLocationsStripeStatus(supabase, tenantId),
    loadTenantProcessingFeeConfig(supabase, tenantId),
  ]);
  return (
    <Suspense fallback={<TableSkeleton label="Loading payments" />}>
      <PaymentsContent locations={locations} processingFeeConfig={processingFeeConfig} />
    </Suspense>
  );
}
