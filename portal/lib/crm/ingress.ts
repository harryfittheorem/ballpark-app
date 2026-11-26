import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
type Mapping = { id: string; location_id: string; data: Record<string, unknown> };
const safeEqual = (a: string,b: string) => {const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
export function metaSignatureValid(raw: string, signature: string, secret: string) {
  return !!secret && safeEqual(signature,`sha256=${createHmac('sha256',secret).update(raw).digest('hex')}`);
}
export function approvedMetaFields(input: { field_data?: { name: string; values: string[] }[]; created_time?:string }) {
  const values = Object.fromEntries((input.field_data || []).filter(f => ['full_name','phone_number','athlete_name','athlete_age','program'].includes(f.name)).map(f => [f.name,f.values?.[0]]));
  return { adult_name:values.full_name,phone:values.phone_number,athlete_name:values.athlete_name,age:Number(values.athlete_age||0),program:values.program||'Evaluation', ...(input.created_time?{original_at:input.created_time}:{}) };
}
async function service() {const {createServiceClient}=await import('../supabase/serviceClient');return createServiceClient();}
export async function mappingFor(id:string,preview:boolean) {
  assertUUID(id);
  if(preview) {
    if(!previewReady())return null;
    return localSQL(`SELECT to_jsonb(r) FROM crm_suite_records r WHERE id='${id}' AND kind='source' AND (data->>'enabled')::boolean;`) as Promise<Mapping|null>;
  }
  const {data,error}=await (await service()).from('crm_suite_records').select('id,location_id,data').eq('id',id).eq('kind','source').maybeSingle();
  if(error)throw new Error('Source mapping unavailable');
  return data?.data?.enabled?data as Mapping:null;
}
export async function ingestEvent(provider:'native'|'meta',event:string,mapping:string|null,payload:Record<string,unknown>,preview:boolean) {
  if(preview) {
    return localSQL(`SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
      SELECT crm_ingress(${literal(provider)}#>>'{}',${literal(event)}#>>'{}',${mapping?`'${assertUUID(mapping)}'`:'NULL'},${literal(payload)});`);
  }
  const {data,error}=await (await service()).rpc('crm_ingress',{p_provider:provider,p_event_id:event,p_source:mapping,p_payload:payload});
  if(error)throw new Error('Source event was not committed; retain the original event for replay');
  return data;
}
export async function metaWebhook(request:Request) {
  const rehearsal=new URL(request.url).searchParams.get('preview')==='1'&&previewReady();
  const secret=rehearsal?await(await import('./provider')).localSigner():process.env.CRM_META_APP_SECRET;
  if(!secret||(!rehearsal&&process.env.CRM_META_STAGING_ENABLED!=='staff-only'))return Response.json({error:'Approved Meta staging adapter is not connected'},{status:503});
  const raw=await request.text();
  if(raw.length>65536)return Response.json({error:'Payload too large'},{status:413});
  if(!metaSignatureValid(raw,request.headers.get('x-hub-signature-256')||'',secret))return Response.json({error:'Invalid Meta signature'},{status:403});
  const approved=new Set((process.env.CRM_META_APPROVED_TEST_LEAD_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
  try {
    const body=JSON.parse(raw);
    for(const entry of body.entry||[])for(const change of entry.changes||[]) {
      if(change.field!=='leadgen')continue;
      const value=change.value||{},lead=String(value.leadgen_id||''),page=String(value.page_id||entry.id||''),form=String(value.form_id||'');
      if(!/^\d{1,40}$/.test(lead)||(!rehearsal&&!approved.has(lead)))continue;
      const {data,error}=rehearsal?{data:await localSQL(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'location_id',location_id,'data',data)),'[]')
       FROM crm_suite_records WHERE kind='source' AND external_key=${literal(`meta:${page}:${form}`)}#>>'{}';`) as Mapping[],error:null}:
       await(await service()).from('crm_suite_records').select('id,location_id,data').eq('kind','source').eq('external_key',`meta:${page}:${form}`);
      if(error)throw new Error('Mapping unavailable');
      const matches=(data||[]).filter(r=>r.data?.enabled);
      if(rehearsal&&(!matches[0]?.data.fixture_lead||!(matches[0].data.approved_test_lead_ids as string[]||[]).includes(lead)))return Response.json({error:'Isolated test lead is not allowlisted'},{status:403});
      if(matches.length!==1){await ingestEvent('meta',lead,null,{page_id:page,form_id:form,reason:'Unmapped authorized test event'},rehearsal);continue;}
      const received=await ingestEvent('meta',lead,matches[0].id,{_pending:true,page_id:page,form_id:form},rehearsal);
      if(received.committed)continue;
      const token=process.env.CRM_META_PAGE_TOKEN;
      if(!rehearsal&&!token)throw new Error('Approved page token unavailable');
      let detail;
      if(rehearsal)detail={...(matches[0].data.fixture_lead as object),id:lead,form_id:form};
      else {
       const response=await fetch(`https://graph.facebook.com/v22.0/${lead}?fields=id,created_time,field_data,form_id`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
       if(!response.ok)throw new Error('Approved test lead retrieval failed');
       detail=await response.json();
      }
      if(String(detail.id)!==lead||String(detail.form_id)!==form)throw new Error('Provider lead/form mismatch');
      await ingestEvent('meta',lead,matches[0].id,{...approvedMetaFields(detail),page_id:page,form_id:form},rehearsal);
    }
    return Response.json({received:true});
  }catch{return Response.json({error:'Verified event needs replay; no outreach was started'},{status:503});}
}
