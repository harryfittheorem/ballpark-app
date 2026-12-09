import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertUUID, literal, localSQL, previewReady } from './local';
import { processMetaLeadgenChange } from './meta-lead-ads';
import type { MetaGraphClient } from './meta-graph';
import type { MetaLeadAdsStore } from './meta-lead-ads-store';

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
export type MetaWebhookDeps = {
  secret?: string;
  store?: MetaLeadAdsStore;
  graph?: MetaGraphClient;
};
export async function metaWebhook(request:Request, deps?: MetaWebhookDeps) {
  const rehearsal=new URL(request.url).searchParams.get('preview')==='1'&&previewReady();
  const secret=deps?.secret ?? (rehearsal?await(await import('./provider')).localSigner():(process.env.CRM_META_APP_SECRET || process.env.META_APP_SECRET || ''));
  if(!secret)return Response.json({error:'Meta webhook app secret is not configured'},{status:503});
  const raw=await request.text();
  if(raw.length>65536)return Response.json({error:'Payload too large'},{status:413});
  if(!metaSignatureValid(raw,request.headers.get('x-hub-signature-256')||'',secret))return Response.json({error:'Invalid Meta signature'},{status:403});
  try {
    const body=JSON.parse(raw);
    const results: { leadgen_id: string; status: string }[] = [];
    for(const entry of body.entry||[])for(const change of entry.changes||[]) {
      if(change.field!=='leadgen')continue;
      const value=change.value||{},lead=String(value.leadgen_id||''),page=String(value.page_id||entry.id||''),form=String(value.form_id||'');
      if(!/^\d{1,40}$/.test(lead))continue;

      // Preserve legacy isolated rehearsal fixture path for crm-suite tests when no custom store is injected.
      if(rehearsal && !deps?.store) {
        const legacyMatches=((await localSQL(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'location_id',location_id,'data',data)),'[]')
          FROM crm_suite_records WHERE kind='source' AND external_key=${literal(`meta:${page}:${form}`)}#>>'{}';`)) as Mapping[] || []).filter(r=>r.data?.enabled);
        if(legacyMatches.length>0) {
          if(!legacyMatches[0]?.data.fixture_lead||!(legacyMatches[0].data.approved_test_lead_ids as string[]||[]).includes(lead)) {
            return Response.json({error:'Isolated test lead is not allowlisted'},{status:403});
          }
          const received=await ingestEvent('meta',lead,legacyMatches[0].id,{_pending:true,page_id:page,form_id:form},true);
          if(received.committed)continue;
          const detail={...(legacyMatches[0].data.fixture_lead as object),id:lead,form_id:form};
          await ingestEvent('meta',lead,legacyMatches[0].id,{...approvedMetaFields(detail as {field_data?:{name:string;values:string[]}[]}),page_id:page,form_id:form},true);
          results.push({ leadgen_id: lead, status: 'committed' });
          continue;
        }
      }

      // Production & connected-Page flow: resolves per-location encrypted Page token,
      // applies saved form mappings, stores Ads Manager attribution, and logs replayable errors.
      const processed = await processMetaLeadgenChange({
        pageId: page,
        metaFormId: form,
        leadgenId: lead,
        rawWebhook: { entry_id: entry.id, time: entry.time, value },
        adId: value.ad_id ? String(value.ad_id) : null,
        adgroupId: value.adgroup_id ? String(value.adgroup_id) : null,
        preview: rehearsal,
        store: deps?.store,
        graph: deps?.graph,
      });
      results.push({ leadgen_id: lead, status: processed.status });
    }
    return Response.json({received:true, processed: results},{headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'Verified event needs replay; no outreach was started'},{status:503});}
}
