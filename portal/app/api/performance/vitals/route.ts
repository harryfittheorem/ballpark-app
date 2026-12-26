import {getRequestAuth} from '@/lib/supabase/requestAuth';
import {liveAccess} from '@/lib/agent/accessContext';
import {execution} from '@/lib/agent/requestScope';
import {checkRateLimit} from '@/lib/rateLimit';
import {validVitals,vitals} from '@/lib/monitoring/areas';
import {deployed,record} from '@/lib/monitoring/queue';
export async function POST(req:Request){
  const end=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
  if(!deployed()||execution.getStore())return end(403);
  if(req.headers.get('sec-fetch-site')!=='same-origin' || req.headers.get('content-type')!=='application/json')return end(403);
  if(Number(req.headers.get('content-length')??Infinity)>512)return end(413);
  const body=await req.json().catch(()=>null);
  if(!validVitals(body))return end(400);
  const {user,session}=await getRequestAuth();
  if(!user || session?.user.id!==user.id)return end(401);
  if(!checkRateLimit('vitals:'+user.id,60,60000).allowed)return end(429);
  if(!await liveAccess(user.id).catch(()=>null))return end(403);
  for(const key of vitals){const value=body.values[key];if(value!==undefined)record(key,body.area,value);}
  return end(204);
}
