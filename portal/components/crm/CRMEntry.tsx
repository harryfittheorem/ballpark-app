import CRMWorkspace from './CRMWorkspace';
import CorporateWorkspace from './CorporateWorkspace';
import {crmContext} from '@/lib/crm/context';
import { cookies } from 'next/headers';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
/** The normal authenticated entry: corporate distribution is not private CRM. */
export default async function CRMEntry({preview=false,portal=false}:{preview?:boolean;portal?:boolean}){
 if(preview)return <CRMWorkspace botsEnabled={process.env.AI_BOTS_ENABLED === 'true'} preview portal={portal}/>;
 try{
  const ctx=await crmContext(new Request('http://portal.internal/crm'));
  const saved=(await cookies()).get(PORTAL_LOCATION_COOKIE)?.value;
  const chosen=ctx.locations.find(item=>item.id===pickPortalLocation(ctx.locations,saved));
  const location=chosen??ctx.locations[0];
  if(!location)return <main>CRM requires an explicit location grant. Owner privileges are not required.</main>;
  const {data,error}=await ctx.client!.rpc('crm_suite_corporate',{p_location:location.id});
   if(data===true&&!error)return <CorporateWorkspace portal={portal} actorId={ctx.userId} locations={ctx.locations} preview={false}/>;
   return <>{error&&<p role="status">Advanced CRM setup is not yet available. Basic conversations still require your existing location grant.</p>}<CRMWorkspace botsEnabled={process.env.AI_BOTS_ENABLED === 'true'} key={location.id} portal={portal} initialLocation={location.id} initialActor={ctx.userId}/></>;
 }catch{return <main>Staff CRM access could not be verified. Sign in with your designated staff login and ask the administrator to check its CRM capability and location grant.</main>;}
}
