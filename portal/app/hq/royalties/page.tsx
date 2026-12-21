import { createServiceClient } from '@/lib/supabase/serviceClient';
import { getDefaultBillingMonth, parseBillingMonth } from '@/lib/royalties/calculations';
import { loadHQMonthlyRoyalties } from '@/lib/royalties/service';
import { HQRoyaltiesContent } from './HQRoyaltiesContent';

export const dynamic = 'force-dynamic';

export default async function HQRoyaltiesPage(props: {
  searchParams: Promise<{ month?: string }>;
}) {
  const sp = await props.searchParams;
  const month =
    sp?.month && parseBillingMonth(sp.month) ? sp.month : getDefaultBillingMonth();

  const service = createServiceClient();
  const initialData = await loadHQMonthlyRoyalties(service, month, {
    autoGenerateIfEmpty: true,
  });

  return <HQRoyaltiesContent initialData={initialData} />;
}
