import { ownerPage } from '@/lib/owner/scope';
import CRMEntry from '@/components/crm/CRMEntry';
export const metadata = { title: 'Staff CRM — Clubhouse' };
async function Page({ searchParams }: { searchParams: Promise<{preview?:string; view?: string}> }) {
  const params = await searchParams;
  const { redirectLegacyCalendar } = await import('@/lib/calendar/go');
  redirectLegacyCalendar('/owner/crm', params, 'owner');
  return <CRMEntry portal preview={params.preview === '1'} />;
}

export default ownerPage(Page);
