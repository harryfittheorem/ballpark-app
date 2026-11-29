import { Suspense } from 'react';
import { MarketingContent } from '@/app/owner/marketing/MarketingContent';

export const metadata = { title: 'Marketing — Clubhouse' };

/** Tenant admins and super admins. The admin layout already refuses coaches and parents. */
export default async function AdminMarketingPage({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  const params = await searchParams;
  return (
    <Suspense fallback={null}>
      <MarketingContent preview={params.preview === '1'} />
    </Suspense>
  );
}
