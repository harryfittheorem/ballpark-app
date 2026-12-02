import { Suspense } from 'react';
import { DashboardSkeleton } from '@/components/ui/RouteSkeletons';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { MarketingContent } from './MarketingContent';

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  await requireOwnerContext();
  const params = await searchParams;
  return (
    <Suspense fallback={<DashboardSkeleton label="Loading marketing" />}>
      <MarketingContent preview={params.preview === '1'} />
    </Suspense>
  );
}
