import { ownerPage } from '@/lib/owner/scope';
import { Suspense } from 'react';
import { DashboardSkeleton } from '@/components/ui/RouteSkeletons';
import { MarketingContent } from '@/app/owner/marketing/MarketingContent';

export const metadata = { title: 'Marketing — Clubhouse' };

/** Tenant admins and super admins. The admin layout already refuses coaches and parents. */
async function AdminMarketingPage({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  const params = await searchParams;
  return (
    <Suspense fallback={<DashboardSkeleton label="Loading marketing" />}>
      <MarketingContent preview={params.preview === '1'} />
    </Suspense>
  );
}

export default ownerPage(AdminMarketingPage);
