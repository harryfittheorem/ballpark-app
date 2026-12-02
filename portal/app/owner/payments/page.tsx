import { Suspense } from 'react';
import { TableSkeleton } from '@/components/ui/RouteSkeletons';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getLocationsStripeStatus } from '@/lib/supabase/ownerQueries';
import { PaymentsContent } from './PaymentsContent';
import { requireOwnerContext } from '@/lib/ownerAccess';

export default async function PaymentsPage() {
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();
  const locations = await getLocationsStripeStatus(supabase, tenantId);
  return (
    <Suspense fallback={<TableSkeleton label="Loading payments" />}>
      <PaymentsContent locations={locations} />
    </Suspense>
  );
}
