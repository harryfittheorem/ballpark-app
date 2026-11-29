import { Suspense } from 'react';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { MarketingContent } from './MarketingContent';

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  await requireOwnerContext();
  const params = await searchParams;
  return (
    <Suspense fallback={null}>
      <MarketingContent preview={params.preview === '1'} />
    </Suspense>
  );
}
