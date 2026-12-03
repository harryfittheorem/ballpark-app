import { crmContext } from '@/lib/crm/context';
import CRMWorkspace from '@/components/crm/CRMWorkspace';
import { redirect } from 'next/navigation';
export const dynamic='force-dynamic';
export default async function StaffCRM() {
  let ctx;
  try{ctx=await crmContext(new Request('http://portal.internal/staff/crm'));}
  catch{redirect('/login?reason=staff-crm');}
  if(!ctx.locations.length)return <main>Staff CRM needs an explicit location grant and CRM capability. Contact the location administrator; owner access is not required.</main>;
  return <CRMWorkspace initialLocation={ctx.locations[0].id} initialActor={ctx.userId}/>;
}
