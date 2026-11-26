import { mappingFor,ingestEvent } from '@/lib/crm/ingress';
export const runtime='nodejs';
export async function POST(request:Request) {
  try {
    const text=await request.text();if(text.length>16384)return Response.json({error:'Payload too large'},{status:413});
    const body=JSON.parse(text),preview=new URL(request.url).searchParams.get('preview')==='1';
    const source=await mappingFor(body.source_id,preview);
    if(!source||source.data.kind!=='native')return Response.json({error:'Inquiry form unavailable'},{status:404});
    if(typeof body.event_id!=='string'||body.event_id.length>180)throw new Error('Stable form event required');
    const {adult_name,athlete_name,age,phone,program}=body;
    const result=await ingestEvent('native',body.event_id,source.id,{adult_name,athlete_name,age,phone,program},preview);
    return Response.json({received:!!result.committed,held:!!result.held},{status:result.committed?200:202,headers:{'Cache-Control':'no-store'}});
  }catch{return Response.json({error:'Inquiry could not be confirmed; keep the same event ID when retrying'},{status:409});}
}
