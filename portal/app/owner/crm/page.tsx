import CRMEntry from '@/components/crm/CRMEntry';
export const metadata = { title: 'Staff CRM — Clubhouse' };
export default async function Page({ searchParams }: { searchParams: Promise<{preview?:string}> }) {
  const params = await searchParams;
  return <CRMEntry portal preview={params.preview === '1'} />;
}
