import PortalVitals from '@/components/PortalVitals';
import { ownerPage } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import CRMWorkspace from '@/components/crm/CRMWorkspace';
import { redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import { GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
export const dynamic='force-dynamic';
async function StaffCRM({searchParams}:{searchParams:Promise<{location_id?:string}>}) {
  let ctx;
  try{ctx=await crmContext(new Request('http://portal.internal/staff/crm'));}
  catch{redirect('/login?reason=staff-crm');}
  if(!ctx.locations.length)return <GlassPublicFrame><section className="gx-panel gx-auth"><div className="gx-auth-center"><span className="gx-auth-icon" aria-hidden="true"><ShieldAlert size={20}/></span><p className="gx-auth-text gx-auth-text--strong">Staff CRM needs an explicit location grant and CRM capability. Contact the location administrator; owner access is not required.</p></div></section></GlassPublicFrame>;
  const requested=(await searchParams).location_id;
  const location=ctx.locations.find(item=>item.id===requested) || ctx.locations[0];
  return <>{process.env.REPLIT_DEPLOYMENT==='1' && <PortalVitals/>}<CRMWorkspace botsEnabled={process.env.AI_BOTS_ENABLED === 'true'} initialLocation={location.id} initialActor={ctx.userId}/></>;
}

export default ownerPage(StaffCRM);
