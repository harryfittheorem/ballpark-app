import {createServiceClient} from '../supabase/serviceClient';
import {connectionCredential} from './connections';
import {signatureValid} from './provider';
import {assertUUID} from './local';
import {diagnosticReference,recordSystemDiagnostic} from './diagnostics';

export async function processMessagingCallback(request:Request) {
  try {
    const url=new URL(request.url),location=assertUUID(url.searchParams.get('location_id') || '');
    if([...url.searchParams.keys()].some(k=>!['location_id','attempt_id'].includes(k)))throw new Error();
    const raw=await request.text();if(raw.length>16384)throw new Error();
    const form=new URLSearchParams(raw);
    // Ambiguous duplicate signature fields are not allowed.
    if([...new Set(form.keys())].some(k=>form.getAll(k).length!==1))throw new Error();
    const db=createServiceClient(),attempt=url.searchParams.get('attempt_id');
    const config=await db.from('crm_messaging_channels').select('tenant_id,sender,callback_url').eq('location_id',location).eq('channel','sms').maybeSingle();
    if(config.error || !config.data)throw new Error();
    let sender=config.data.sender,canonical=config.data.callback_url;
    if(attempt) {
      assertUUID(attempt);
      const saved=await db.from('crm_messaging_attempts').select('sender,callback_url,endpoint').eq('id',attempt).eq('location_id',location).eq('channel','sms').maybeSingle();
      if(saved.error || !saved.data)throw new Error();
      sender=saved.data.sender;canonical=saved.data.callback_url;
      const signed=new URL(canonical);signed.searchParams.set('attempt_id',attempt);canonical=signed.toString();
      if(form.get('To')!==saved.data.endpoint || form.get('From')!==sender)throw new Error();
    } else if(form.get('To')!==sender)throw new Error();
    const credential=await connectionCredential(location,config.data.tenant_id,false,true);
    if(form.get('AccountSid')!==credential.account || !signatureValid(canonical,form,request.headers.get('x-twilio-signature') || '',credential.token))throw new Error();
    const sid=form.get('MessageSid') || '';
    if(!/^(SM|MM)[a-f0-9]{32}$/i.test(sid))throw new Error();
    const state=form.get('MessageStatus') || '';
    if(attempt && !['accepted','scheduled','queued','sending','sent','delivered','failed','undelivered','canceled'].includes(state))throw new Error();
    const status=attempt ? state==='delivered'?'delivered':['failed','undelivered','canceled'].includes(state)?'failed':'accepted' : 'received';
    const result=await db.rpc('crm_messaging_receive',{p_location:location,p_channel:'sms',p_attempt:attempt,
      p_provider_id:sid,p_endpoint:attempt?form.get('To'):form.get('From'),p_body:attempt?'':form.get('Body') || '',p_status:status});
    if(result.error)return Response.json({error:'Evidence could not be saved'},{status:409});
    await recordSystemDiagnostic(false,location,'provider',{channel:'twilio',action:'callback',stage:'evidence',
      outcome:'succeeded',correlationId:diagnosticReference(),...(attempt?{evidenceId:attempt}:{})});
    // AI Bots (off unless AI_BOTS_ENABLED=true): hand a newly stored inbound text
    // to the location's bot. It never throws and has its own time limit, so the
    // answer to Twilio below is the same whatever happens there.
    const stored=result.data as {recorded?:unknown}|null;
    if(!attempt && stored?.recorded===true && process.env.AI_BOTS_ENABLED==='true') {
      try {
        const {forwardSmsToAiBot}=await import('./ai-bots/sms-webhook');
        await forwardSmsToAiBot(location,sid);
      } catch {/* the CRM has the text; the bot does not */}
    }
    // Inbound response cannot initiate a reply or call.
    return new Response('<Response/>',{headers:{'Content-Type':'text/xml','Cache-Control':'no-store'}});
  } catch {return Response.json({error:'Invalid message callback'},{status:403});}
}
