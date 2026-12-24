import { createHash, randomUUID } from 'node:crypto';
import { assertResolvedCustomWording } from './custom-data';
import type { CRMContext } from './http';
import type { ConnectionInfo } from './connection-types';
import { applicationOrigin, connectionCredential } from './connections';
import { channelReadiness } from './channel-readiness';
import { normalMailboxRPC } from './normal-mailbox';
import { openCredential, sealCredential } from './credentialVault';
import { inspectTwilio, routeTwilioSMS, routingFingerprint, twilioRequest, type TwilioRequest } from './twilioAccount';
import { newMailEnvelope, sendNewMail, refreshGoogleGrant, googleMailboxProfile, GoogleMailError, listConversationReplies, fetchStaffMessage,
  staffEmail, reconcileNewMail, type GoogleMailConfig, type GoogleMailGrant } from './googleMail';
import { assertUUID } from './local';
import { diagnosticReference, diagnosticScope, recordDiagnostic, diagnosticCategory } from './diagnostics';
import { MAX_SMS_ATTACHMENTS, validateAttachmentUrl } from './sms-attachments';

export type MessagingChannel = 'sms' | 'email';
export class MessagingPolicyError extends Error {
  constructor(message:string,readonly code="CHANNEL_POLICY_CONFLICT"){super(message);}
}
const policyMessages=new Set([
  'Messaging is off or paused','Connection changed; repeat testing','Testing expired',
  'Reconcile uncertain sends before sending another message','Contact is suppressed or unresolved',
  'Contact is on DND (replied STOP)','Phone number is required','Email address is required',
  'Recipient identity changed','Recipient email identity changed','Only explicitly approved staff test recipients are allowed',
  'Staff test messages cannot be promoted to live','Review recipient identity before sending',
  'Recorded channel consent is required','Email consent must match the current address',
  'Recipient timezone is unresolved','Outside recipient contact hours','Outside facility contact hours',
  'Location channel daily limit reached','Shared contact limit reached','Channel changed; refresh',
  'Current provider test and reply evidence required','Repeat testing for current connection',
  'Turn off paused testing and start a fresh bounded test','Conversation changed',
  'Send requires fresh review','Use a staff-only endpoint, not an existing customer contact',
  'Reconcile uncertain attempts before changing test scope',
]);
export type MessagingState = {
  mode: 'off'|'test'|'live'|'paused'; revision: number; sender?: string; expires_at?: string;
  policy?: {start_hour:number;end_hour:number;daily_cap:number};
  connection_current: boolean; test_passed: boolean;
  recipients: {endpoint:string;thread_id:string;thread_revision:number}[];
  attempts: {id:string;status:string;thread_id:string;mode:string;created_at:string}[];
};
type Attempt = {id:string;generation:string;thread_id:string;endpoint:string;body:string;subject:string;rfc_message_id:string;
  mode:string;status:string;provider_id?:string;provider_thread?:string;created_at:string;sender:string;callback_url:string};
type Mailbox = {epoch:string;info:{mailbox:string};encrypted_grant:string};
async function client() { return (await import('../supabase/serviceClient')).createServiceClient(); }
export async function messagingRPC(ctx: CRMContext, location: string, channel: MessagingChannel, action: string, args = {}) {
  if (ctx.preview) throw new Error('Normal messaging cannot use staging storage');
  const parameters = {
    p_tenant:ctx.tenantId,p_actor:ctx.userId,p_role:ctx.dbRole??ctx.role,p_location:location,p_channel:channel,p_args:args,
  };
  const {data,error} = action === 'enable'
    ? await (await client()).rpc('crm_messaging_enable', parameters)
    : await (await client()).rpc('crm_messaging_control', {...parameters,p_action:action});
  if(error) throw new MessagingPolicyError(['PGRST202','42P01','42883'].includes(error.code)
    ? 'Staff testing and messaging controls need the prepared Clubhouse database release. Engineering setup is required; this is not a provider credential failure.'
    : policyMessages.has(error.message)?error.message:
    // The SQL requires an explicit staff_locations grant; say so instead of the generic text.
    error.message==='Location not authorized'?'Your account is not assigned to this location. Ask an owner to add you to it before using SMS or email.':
      'Messaging is not eligible or changed. Review consent, contact hours, limits, connection and channel status.',
    ['PGRST202','42P01','42883'].includes(error.code)?'CHANNEL_RELEASE_REQUIRED':'CHANNEL_POLICY_CONFLICT');
  return data;
}
/** SMS routing points Twilio at this URL, so it must be public HTTPS (not localhost or plain http). */
export function assertPublicSmsCallback(callback: string) {
  let url: URL;
  try { url = new URL(callback); } catch { url = new URL('http://invalid'); }
  if (url.protocol !== 'https:' || ['localhost','127.0.0.1','0.0.0.0','[::1]'].includes(url.hostname))
    throw new MessagingPolicyError('Texting setup must be done from the portal’s public HTTPS address (https://ih.fittcoaching.ai). Nothing was changed.');
}
async function savedTwilio(ctx: CRMContext, location: string) {
  const {data,error}=await (await client()).from('crm_channel_connections').select('revision,info').eq('tenant_id',ctx.tenantId).eq('location_id',location).maybeSingle();
  if(error || !data)throw new Error('Connect this location’s Twilio account first');
  return data as {revision:number;info:ConnectionInfo};
}
function googleConfig(request: Request): GoogleMailConfig {
  return {client_id:process.env.CRM_GOOGLE_CLIENT_ID || '',client_secret:process.env.CRM_GOOGLE_CLIENT_SECRET || '',
    redirect_uri:`${applicationOrigin(request)}/api/crm/gmail/callback`};
}
async function withGrant<T>(ctx: CRMContext, location: string, request: Request, work: (access: string, mailbox: Mailbox,renew:()=>Promise<unknown>)=>Promise<T>,reconcileOnly=false):Promise<T> {
  const lease=randomUUID();
  const leaseArgs={lease,reconcile:reconcileOnly};
  const row=await normalMailboxRPC(ctx,location,'grant_lock',leaseArgs) as Mailbox;
  const scope=`crm:gmail:${ctx.tenantId}:${location}:${row.epoch}`;
  try {
    let grant=JSON.parse(await openCredential(row.encrypted_grant,scope,false)) as GoogleMailGrant;
    if(grant.expires_at<Date.now()+60000) {
      const correlationId=diagnosticReference(),eventScope=diagnosticScope(ctx,location);
      try {
        grant=await refreshGoogleGrant(googleConfig(request),grant);
        await normalMailboxRPC(ctx,location,'grant_refresh',{...leaseArgs,encrypted_grant:await sealCredential(JSON.stringify(grant),scope,false)});
        await recordDiagnostic(eventScope,{channel:'gmail',action:'refresh',stage:'storage',outcome:'succeeded',correlationId});
      } catch(error) {
        await recordDiagnostic(eventScope,{channel:'gmail',action:'refresh',stage:'refresh',outcome:'failed',category:diagnosticCategory(error),correlationId});
        throw error;
      }
    }
    return await work(grant.access_token,row,()=>normalMailboxRPC(ctx,location,'grant_renew',leaseArgs));
  } catch(error) {
    if(error instanceof GoogleMailError && ['authorization_required','missing_scope'].includes(error.code))
      await normalMailboxRPC(ctx,location,'grant_invalid',leaseArgs);
    throw error;
  } finally { await normalMailboxRPC(ctx,location,'grant_release',leaseArgs).catch(()=>undefined); }
}
async function generation(ctx: CRMContext, location: string, channel: MessagingChannel) {
  const {data,error}=await (await client()).rpc('crm_messaging_generation',{p_location:location,p_channel:channel});
  if(error || !data)throw new Error('Current connected account required');
  return String(data);
}
async function requireReady(ctx:CRMContext,channel:MessagingChannel) {
  const readiness=await channelReadiness(ctx,channel==='sms'?'twilio':'gmail');
  if(!readiness.ready)throw new Error(readiness.blockers.join(' '));
}
export async function explicitMessage(ctx:CRMContext,location:string,channel:MessagingChannel,body:Record<string,unknown>,request:Request) {
  if(body.confirm_send!==true || body.source==='agent')throw new Error('Explicit staff send confirmation required');
  assertResolvedCustomWording(String(body.text || ''),String(body.subject || ''));
  await requireReady(ctx,channel);
  const key=assertUUID(String(body.key)),text=String(body.text || ''),subject=String(body.subject || 'Clubhouse conversation');
  const bodyHtml = typeof body.body_html === 'string' ? body.body_html : '';
  const fromName = typeof body.from_name === 'string' ? body.from_name.trim() : '';
  const preheader = typeof body.preheader === 'string' ? body.preheader.trim() : '';
  const ccList = Array.isArray(body.cc) ? body.cc.map(v => String(v || '').trim()).filter(Boolean) : [];
  const bccList = Array.isArray(body.bcc) ? body.bcc.map(v => String(v || '').trim()).filter(Boolean) : [];
  if(!text.trim() || text.length>(channel==='sms'?1600:8000) || channel==='email'&&(!subject.trim() || subject.length>240 || /[\r\n]/.test(subject)))
    throw new Error('Review message length and subject before sending');
  const rawMediaUrls = Array.isArray(body.media_urls) ? body.media_urls : [];
  const mediaUrls: string[] = [];
  if (channel === 'sms' && rawMediaUrls.length > 0) {
    if (rawMediaUrls.length > MAX_SMS_ATTACHMENTS) {
      throw new Error(`You can attach at most ${MAX_SMS_ATTACHMENTS} files to an SMS.`);
    }
    for (const rawUrl of rawMediaUrls) {
      const checked = validateAttachmentUrl(String(rawUrl || ''));
      if (!checked.ok) throw new Error(checked.error);
      if (!mediaUrls.includes(checked.url)) mediaUrls.push(checked.url);
    }
  }
  const fingerprint=createHash('sha256').update(JSON.stringify([location,channel,body.thread_id,body.thread_revision,text,subject,mediaUrls])).digest('hex');
  const args:Record<string,unknown>={key,thread_id:assertUUID(String(body.thread_id)),thread_revision:body.thread_revision,text,subject,fingerprint};
  if(typeof body.workflow_id==='string' && body.workflow_id.trim())args.workflow_id=assertUUID(body.workflow_id.trim());
  if(typeof body.workflow_run_id==='string' && body.workflow_run_id.trim())args.workflow_run_id=assertUUID(body.workflow_run_id.trim());
  if(typeof body.bulk_batch_id==='string' && body.bulk_batch_id.trim())args.bulk_batch_id=assertUUID(body.bulk_batch_id.trim());
  const row=await messagingRPC(ctx,location,channel,'prepare',args) as Attempt;
  // An identical click may only observe its existing evidence, never resend it.
  if(row.status!=='queued')return {status:row.status};
  async function send(access?:string,mailbox?:Mailbox) {
    // begin is the actual dispatch authorization: fresh permissions, generation,
    // pause, STOP, consent, identity, expiry, hours and shared limits in one lock.
    const claim=await messagingRPC(ctx,location,channel,'begin',{key}) as Attempt;
    let result:{status:string;provider_id?:string;provider_thread?:string},invalidGrant=false;
    if(channel==='sms') {
      const credential=await connectionCredential(location,ctx.tenantId,false);
      const callback=new URL(claim.callback_url);callback.searchParams.set('attempt_id',key);
      try {
        const twilioForm = new URLSearchParams({From:claim.sender,To:claim.endpoint,Body:claim.body,StatusCallback:callback.toString()});
        for (const mediaUrl of mediaUrls) {
          twilioForm.append('MediaUrl', mediaUrl);
        }
        const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${credential.account}/Messages.json`,{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
          headers:{Authorization:'Basic '+Buffer.from(`${credential.account}:${credential.token}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
          body:twilioForm,
        });
        if(!response.ok)result={status:response.status<500?'failed':'unknown'};
        else {
          const sent=await response.json();
          result=sent.account_sid===credential.account && /^(?:SM|MM)[a-f0-9]{32}$/i.test(sent.sid) && sent.to===claim.endpoint && sent.from===claim.sender
            ? {status:'accepted',provider_id:sent.sid} : {status:'unknown'};
        }
      } catch {result={status:'unknown'};}
    } else {
      const envelope=newMailEnvelope(mailbox!.info.mailbox,claim.endpoint,subject,text,key,{
        html: bodyHtml || undefined,
        fromName: fromName || undefined,
        cc: ccList.length ? ccList : undefined,
        bcc: bccList.length ? bccList : undefined,
        preheader: preheader || undefined,
      });
      const sent=await sendNewMail(access!,envelope);
      result={status:sent.status,provider_id:'id' in sent?sent.id:undefined,provider_thread:'thread_id' in sent?sent.thread_id:undefined};
      invalidGrant='authorization_required' in sent && sent.authorization_required===true;
    }
    // On a lost DB write, 'attempting' remains durable. No automatic retry.
    await messagingRPC(ctx,location,channel,'finish',{key,...result});
    if(invalidGrant)throw new GoogleMailError('authorization_required');
    const observed=await messagingRPC(ctx,location,channel,'read') as MessagingState;
    return {...result,status:observed.attempts.find(attempt=>attempt.id===key)?.status || result.status};
  }
  return channel==='sms' ? send() : withGrant(ctx,location,request,send);
}
export function messagingHandlers(resolve:(request:Request)=>Promise<CRMContext>, twilio?:TwilioRequest) {
  async function handle(request:Request,write:boolean) {
    let release:(()=>Promise<unknown>)|undefined;
    try {
      if(write && (request.headers.get('origin')!==applicationOrigin(request) || !request.headers.get('content-type')?.includes('application/json')))
        return Response.json({error:'Same-origin JSON action required'},{status:403});
      const ctx=await resolve(request),query=new URL(request.url).searchParams;
      const location=assertUUID(query.get('location_id') || ''),channel=query.get('channel');
      if(ctx.preview || !ctx.locations.some(l=>l.id===location) || !['sms','email'].includes(channel || ''))throw new Error('Location not authorized');
      const kind=channel as MessagingChannel;
      const conversation=query.get('conversation_id');
      const read=()=>messagingRPC(ctx,location,kind,'read',conversation?{thread_id:assertUUID(conversation)}:{});
      if(!write)return Response.json(await read(),{headers:{'Cache-Control':'no-store'}});
      const raw=await request.text();if(raw.length>14000)throw new Error('Request too large');
      const body=JSON.parse(raw), action=String(body.action);
      if(action==='send')return Response.json(await explicitMessage(ctx,location,kind,body,request),{headers:{'Cache-Control':'no-store'}});
      if(action==='email_consent') {
        if(kind!=='email')throw new Error('Email channel required');
        await messagingRPC(ctx,location,kind,'email_consent',{...body,key:assertUUID(body.key),thread_id:assertUUID(body.thread_id)});
      } else if(action==='poll') {
        if(kind!=='email')throw new Error('Email channel required');
        await pollReplies(ctx,location,request);
      } else if(action==='reconcile') {
        await reconcileAttempt(ctx,location,kind,assertUUID(body.key),request);
      } else {
        if(!['enable','test','activate','resume','pause','off'].includes(action))throw new Error('Unsupported messaging action');
        const current=await read() as MessagingState;
        if(current.revision!==body.revision)throw new Error('Channel changed; refresh');
        // Check manager BEFORE a provider routing write, not only inside SQL.
        const permission=await ctx.client?.rpc('crm_suite_manager',{p_location:location});
        if(permission?.error || permission?.data!==true)throw new Error('Connection manager permission required');
        const args={...body,key:assertUUID(body.key)};
        if(action==='enable') {
          if(body.confirm_enable!==true || body.confirm_live!==true || body.confirm_consent!==true ||
            body.confirm_charges!==true || body.confirm_restrictions!==true)
            throw new MessagingPolicyError('Review the sender, recipient consent, normal charges and provider restrictions before enabling messaging.');
          // Check the release BEFORE any provider routing write. Old databases
          // remain off and actionable instead of failing after changing Twilio.
          const installed=await (await client()).rpc('crm_messaging_onboarding_version');
          if(installed.error || installed.data!==1)throw new MessagingPolicyError(
            'Simplified messaging setup needs a platform update. Existing pause and off controls remain available.',
            'CHANNEL_RELEASE_REQUIRED');
        }
        if(['enable','test','activate','resume'].includes(action)) {
          await requireReady(ctx,kind);
          const lease=randomUUID();
          const db=await client();
          const held=await db.rpc('crm_channel_connection_lease',{p_location:location,p_lease:lease,p_release:false});
          if(held.error || held.data!==true)throw new Error('Another connection change is busy');
          release=async()=>await db.rpc('crm_channel_connection_lease',{p_location:location,p_lease:lease,p_release:true});
          args.generation=await generation(ctx,location,kind);
          if(kind==='sms') {
            const stored=await savedTwilio(ctx,location);
            if(stored.info.sms_routing_pending)throw new MessagingPolicyError('A previous SMS callback change is uncertain. Use Check account status, review the observed routing, then start a new test. Messaging remains off.');
            const credential=await connectionCredential(location,ctx.tenantId,false);
            const inventory=await inspectTwilio(credential,twilio);
            const number=action==='test'||action==='enable'?inventory.numbers.find(n=>n.sid===body.number_sid)
              : inventory.numbers.find(n=>n.phone===current.sender);
            if(!number?.sms)throw new Error('An existing SMS-capable sender is required');
            if(action==='enable' && number.sms_application_sid)throw new MessagingPolicyError(
              'This number is managed by another SMS application. Choose a dedicated number or ask your Twilio administrator to release its existing SMS application before connecting it here.');
            args.sender=number.phone;
            args.number_sid=number.sid;
            const callback=`${applicationOrigin(request)}/api/crm/messaging/callback?location_id=${location}`;
            args.callback_url=callback;
            if(action==='test'||action==='enable') {
              // Before any provider write: Twilio can only reach a public HTTPS callback.
              assertPublicSmsCallback(callback);
              if(body.confirm_dedicated!==true || body.confirm_sms_callback!==true || body.confirm_charges!==true ||
                body.confirm_consent!==true || body.confirm_restrictions!==true)throw new Error('Approve dedicated sender, SMS callback, consent, restrictions and real charges');
              // Reject before any provider write if the form is malformed.
              if(action==='test')validateTest(body);
              // Turn messaging off before routing; partial outcomes stay off.
              const conflict=await db.from('crm_messaging_channels').select('location_id').eq('channel','sms').eq('sender',number.phone).neq('location_id',location).neq('tenant_id',ctx.tenantId).limit(1);
              if(conflict.error)throw new Error('Sender ownership could not be confirmed');
              if(conflict.data?.length)throw new Error('This sender is already used by another organization');
              if(current.revision>0) {
                await messagingRPC(ctx,location,kind,'off',{key:randomUUID(),revision:current.revision});
                args.revision=current.revision+1;
              }
              // Record uncertainty BEFORE the external write. A lost response
              // cannot invite another routing mutation or replace credentials.
              const pendingInfo={...stored.info,generation:stored.info.generation || args.generation,
                sms_sender:number.phone,sms_number_sid:number.sid,sms_callback_url:callback,sms_routing_pending:true};
              const reserved=await db.from('crm_channel_connections').update({revision:stored.revision+1,
                info:{...pendingInfo,revision:stored.revision+1}})
                .eq('location_id',location).eq('tenant_id',ctx.tenantId).eq('revision',stored.revision).select('revision').maybeSingle();
              if(reserved.error || !reserved.data)throw new Error('Connection changed before SMS callback setup');
              const routed=await routeTwilioSMS(credential,number.sid,routingFingerprint(number),callback,twilio);
              args.sender=routed.phone;
              // Keep the account fixed while signed SMS receipts may arrive.
              // These SMS-only fields do not modify the calling task's binding.
              const saved=await db.from('crm_channel_connections').update({revision:stored.revision+2,
                info:{...pendingInfo,sms_routing_pending:false,revision:stored.revision+2}})
                .eq('location_id',location).eq('tenant_id',ctx.tenantId).eq('revision',stored.revision+1).select('revision').maybeSingle();
              if(saved.error || !saved.data)throw new Error('SMS routing may have changed; keep messaging off and review connection status');
            } else if(number.sms_url!==callback || number.sms_method!=='POST' || number.sms_application_sid)
              throw new Error('Approved SMS callback is no longer configured. Repeat staff testing.');
          } else {
            const mailbox=await normalMailboxRPC(ctx,location,'read') as Mailbox;
            args.sender=mailbox.info.mailbox;
            if(action==='test')validateTest(body);
            else await withGrant(ctx,location,request,async(access,current)=>{
              const profile=await googleMailboxProfile(access);
              if(profile.email!==current.info.mailbox)throw new GoogleMailError('authorization_required');
            });
          }
        }
        await messagingRPC(ctx,location,kind,action,args);
        if(kind==='sms' && ['enable','test','activate','resume'].includes(action) && args.sender) {
          const { syncLocationTwilio } = await import('./connections');
          const credential=await connectionCredential(location,ctx.tenantId,false);
          await syncLocationTwilio(false, ctx.tenantId, location, credential.account, String(args.sender), String(args.callback_url||''));
        }
      }
      return Response.json(await read(),{headers:{'Cache-Control':'no-store'}});
    } catch(error) {
      const message=error instanceof Error?error.message:'Messaging operation failed';
      // Never expose provider/database bodies or credentials.
      const code=error instanceof MessagingPolicyError?error.code:'CHANNEL_ACTION_UNCONFIRMED';
      return Response.json({code,error:error instanceof MessagingPolicyError || error instanceof GoogleMailError?message:/authorized|permission/.test(message)?'Current location and channel-manager permissions are required.':
        /Engineering|provisioned|database setup|callback for regular/.test(message)?message:
        'Messaging could not be confirmed. Refresh status and review readiness, recipient consent, contact hours and limits. Never resend an uncertain attempt.'},
        {status:code==='CHANNEL_RELEASE_REQUIRED'?503:/authorized|permission/.test(message)?403:409,headers:{'Cache-Control':'no-store'}});
    } finally {if(release)await release().catch(()=>undefined);}
  }
  return {GET:(r:Request)=>handle(r,false),POST:(r:Request)=>handle(r,true)};
}
function validateTest(body:Record<string,unknown>) {
  const recipients=body.recipients as {endpoint:string;name:string;timezone:string}[],policy=body.policy as {start_hour:number;end_hour:number;daily_cap:number};
  if(!Array.isArray(recipients) || recipients.length<1 || recipients.length>3 ||
    recipients.some(r=>!r || typeof r.endpoint!=='string' || typeof r.name!=='string' || !r.name.trim() || r.name.length>100 ||
      typeof r.timezone!=='string' || !validTimezone(r.timezone)) ||
    new Set(recipients.map(r=>r.endpoint.toLowerCase())).size!==recipients.length ||
    !policy || !Number.isInteger(policy.start_hour) || !Number.isInteger(policy.end_hour) || !Number.isInteger(policy.daily_cap) ||
    policy.start_hour<0 || policy.end_hour>24 || policy.end_hour<=policy.start_hour || policy.daily_cap<1 || policy.daily_cap>5)
    throw new Error('Review bounded staff test recipients and policy');
}
function validTimezone(timezone:string) {try{new Intl.DateTimeFormat('en',{timeZone:timezone});return true;}catch{return false;}}
async function pollReplies(ctx:CRMContext,location:string,request:Request) {
  const state=await messagingRPC(ctx,location,'email','read') as MessagingState;
  if(!['test','live'].includes(state.mode) || !state.connection_current || state.expires_at && Date.parse(state.expires_at)<=Date.now())throw new Error('Mailbox polling is off');
  await withGrant(ctx,location,request,async(access,_mailbox,renew)=>{
    const config=await (await client()).from('crm_messaging_channels').select('mode,generation,enabled_after')
      .eq('location_id',location).eq('tenant_id',ctx.tenantId).eq('channel','email').single();
    if(config.error || !['test','live'].includes(config.data.mode))throw new Error('Mailbox polling is off');
    const {data,error}=await (await client()).from('crm_messaging_attempts').select('*')
      .eq('location_id',location).eq('tenant_id',ctx.tenantId).eq('channel','email').eq('mode',config.data.mode)
      .eq('generation',config.data.generation).gte('created_at',config.data.enabled_after)
      .in('status',['accepted','delivered']).not('provider_thread','is',null)
      .order('created_at',{ascending:false}).limit(20);
    if(error)throw new Error('Conversation scope unavailable');
    const outboundIds=new Set((data || []).map(attempt=>attempt.provider_id).filter(Boolean));
    for(const attempt of data || []) {
      const current=await messagingRPC(ctx,location,'email','read') as MessagingState;
      if(!['test','live'].includes(current.mode) || !current.connection_current || current.expires_at && Date.parse(current.expires_at)<=Date.now())break;
      await renew();
      const messages=await listConversationReplies(access,attempt.provider_thread);
      for(const candidate of messages) {
        if(outboundIds.has(candidate.id) || !candidate.inbox || candidate.thread_id!==attempt.provider_thread || candidate.after<Date.parse(attempt.created_at) || candidate.from.length!==1)continue;
        let from='';try{from=staffEmail(candidate.from[0].match(/<([^<>]+)>$/)?.[1] || candidate.from[0]);}catch{continue;}
        if(from!==attempt.endpoint)continue;
        const active=await messagingRPC(ctx,location,'email','read') as MessagingState;
        if(!['test','live'].includes(active.mode) || !active.connection_current || active.expires_at && Date.parse(active.expires_at)<=Date.now())return;
        await renew();
        const message=await fetchStaffMessage(access,candidate.id,[from],Date.parse(attempt.created_at));
        if(message.thread_id!==attempt.provider_thread)continue;
        const result=await (await client()).rpc('crm_messaging_receive',{p_location:location,p_channel:'email',p_attempt:attempt.id,
          p_provider_id:message.id,p_endpoint:from,p_body:message.text,p_status:'received'});
        if(result.error)throw new Error('Reply storage unavailable');
      }
    }
  });
}
async function reconcileAttempt(ctx:CRMContext,location:string,channel:MessagingChannel,key:string,request:Request) {
  // Reconciliation observes evidence only; it does not resend, even when paused.
  const {data,error}=await (await client()).from('crm_messaging_attempts').select('*')
    .eq('id',key).eq('tenant_id',ctx.tenantId).eq('location_id',location).eq('channel',channel).maybeSingle();
  if(error || !data || !['attempting','unknown'].includes(data.status))throw new Error('No uncertain attempt found');
  await messagingRPC(ctx,location,channel,'read'); // current staff/location access
  if(channel==='sms') {
    if(!data.provider_id)throw new Error('Provider outcome remains unknown; do not resend');
    const credential=await connectionCredential(location,ctx.tenantId,false,true);
    const found=await twilioRequest(credential,`/Messages/${data.provider_id}.json`);
    if(found.to!==data.endpoint || found.sid!==data.provider_id)throw new Error('Provider evidence mismatch');
    await messagingRPC(ctx,location,channel,'finish',{key,status:['failed','undelivered'].includes(found.status)?'failed':'accepted',provider_id:found.sid});
  } else await withGrant(ctx,location,request,async(access,mailbox)=>{
    const found=await reconcileNewMail(access,newMailEnvelope(mailbox.info.mailbox,data.endpoint,data.subject,data.body,key).rfc_message_id);
    if(found)await messagingRPC(ctx,location,channel,'finish',{key,status:'accepted',provider_id:found.id,provider_thread:found.thread_id});
  },true);
}

export async function sendWorkflowTestEmail(
  ctx: CRMContext,
  location: string,
  request: Request,
  args: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    fromName?: string;
    cc?: string[];
    bcc?: string[];
    preheader?: string;
    operationId: string;
  },
): Promise<{ ok: boolean; id?: string; error?: string }> {
  await requireReady(ctx, 'email');
  return withGrant(ctx, location, request, async (access, mailbox) => {
    const envelope = newMailEnvelope(
      mailbox.info.mailbox,
      args.to,
      args.subject,
      args.text,
      args.operationId,
      {
        html: args.html,
        fromName: args.fromName,
        cc: args.cc,
        bcc: args.bcc,
        preheader: args.preheader,
        allowSelf: true,
      },
    );
    const sent = await sendNewMail(access, envelope);
    if (sent.status === 'accepted') {
      return { ok: true, id: 'id' in sent ? sent.id : undefined };
    }
    return {
      ok: false,
      error:
        'authorization_required' in sent && sent.authorization_required
          ? 'Google mailbox authorization expired. Reconnect this location in Settings.'
          : 'Gmail rejected or could not confirm the test email.',
    };
  });
}
