import { createHash, randomUUID } from 'node:crypto';
import type { CRMContext } from './http';
import type { GmailLink, GmailStatus } from './gmail-types';
import { assertUUID, literal, localSQL } from './local';
import { applicationOrigin } from './connections';
import { openCredential, sealCredential, vaultReady } from './credentialVault';
import { diagnosticCategory, diagnosticReference, diagnosticScope, recordDiagnostic, type DiagnosticEvent, type DiagnosticScope } from './diagnostics';
import { internalCRMRequest } from './internal';
import {
  exchangeGoogleCode, fetchStaffMessage, googleMailboxProfile, GoogleMailError,
  listStaffMessageIds, newGoogleAuthorization, reconcileStaffReply, refreshGoogleGrant, revokeGoogleGrant, sendStaffReply, staffEmail, staffReplyEnvelope,
  type GoogleMailConfig, type GoogleMailGrant, type GoogleMailMessage,
} from './googleMail';

type Info = { state: string; mailbox: string; links: GmailLink[]; approval: string; after: number; error?: string; checked_at?:string;
  policy: {start_hour:number;end_hour:number;daily_cap:number;approval:string} };
type Mailbox = { revision: number; epoch: string; info: Info; encrypted_grant: string | null };
type Options = { request?: typeof fetch; config?: (callback: string) => GoogleMailConfig; customerOnly?: boolean };
class ActionError extends Error {}
export function gmailAuthorizationFailure(stage: string, error: unknown): string {
  const suffix = ' No email was read or sent.';
  if (stage === 'identity') return 'The Google account does not match Expected staff mailbox. Change Expected staff mailbox to the account you control, then choose Authorize with Google again.' + suffix;
  if (stage === 'consent') return 'Google consent was cancelled or this connection was replaced. Start a fresh authorization from the Gmail setup form.' + suffix;
  if (error instanceof GoogleMailError && error.code === 'missing_scope') return 'Google did not grant both Gmail read and send permissions. Review both permissions when authorizing.' + suffix;
  if (stage === 'token') return 'Google authorization code exchange failed. The application credentials, callback registration, or expired code need checking; this is not proof of a mailbox mismatch.' + suffix;
  if (stage === 'profile') return 'Google mailbox identity could not be verified. Gmail API access or account authorization needs checking.' + suffix;
  return 'The mailbox connection could not be securely saved. Contact the staging operator before retrying.' + suffix;
}
const text = (value: unknown) => `${literal(value)}#>>'{}'`;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const scope = (ctx: CRMContext, location: string, epoch: string) => `crm:gmail:${ctx.tenantId}:${location}:${epoch}`;
function fail(message: string): never { throw new ActionError(message); }
const callbackURL = (request: Request) => `${applicationOrigin(request)}/api/crm/gmail/callback?preview=1`;

function platformConfig(callback: string): GoogleMailConfig {
  const client_id = process.env.CRM_GOOGLE_CLIENT_ID || '', client_secret = process.env.CRM_GOOGLE_CLIENT_SECRET || '';
  const project = process.env.CRM_GOOGLE_PROJECT_NUMBER;
  if (!client_id || !client_secret || !project || !client_id.startsWith(project + '-')) throw new GoogleMailError('configuration');
  return { client_id, client_secret, redirect_uri: callback };
}
async function mailbox(location: string): Promise<Mailbox | null> {
  return localSQL(`SELECT to_jsonb(m) FROM crm_google_mailboxes m WHERE location_id='${location}';`);
}
export function gmailCapability(preview: boolean, ready: boolean, state: string, hasGrant: boolean) {
  if (!preview) return !ready
    ? {state:'setup_required',message:'Platform encryption, database and Google callback readiness must be confirmed before connecting.'}
    : {state:state==='connected'&&hasGrant?'connected':state==='connected'?'authorization_required':state,
      message:'Saved mailbox authorization only. Message access, send eligibility and delivery are separate; connection does not enable messaging.'};
  if (!ready) return {state:'setup_required',message:'The Google application or private credential storage is not ready. Platform setup is required before mailbox authorization.'};
  if (state==='connected' && hasGrant) return {state:'connected',message:'This location has an authorized Gmail mailbox for the approved staff-only rehearsal. This is not evidence of email delivery.'};
  if (state==='authorizing') return {state,message:'Google authorization is pending. Complete it from Contacts → Gmail staff rehearsal using the approved mailbox.'};
  if (state==='authorization_required' || (state==='connected' && !hasGrant)) return {state:'authorization_required',message:'Google mailbox authorization must be completed again in Contacts → Gmail staff rehearsal.'};
  return {state:'disconnected',message:'Google platform setup is ready; no active mailbox is connected. Open Contacts → Gmail staff rehearsal and choose Authorize with Google. Twilio authorization does not connect Gmail.'};
}
/** Read local capability metadata only; never refresh a grant or read Gmail. */
export async function gmailConnectionSummary(ctx: CRMContext, location: string, request: Request) {
  if (!ctx.preview) {
    // Metadata only, never refresh or call Google on a status read.
    const { channelReadiness } = await import('./channel-readiness');
    const readiness = await channelReadiness(ctx, 'gmail');
    if (!readiness.ready) return { state: 'setup_required', message: readiness.blockers.join(' ') };
    try {
      const { createServiceClient } = await import('../supabase/serviceClient');
      const { data, error } = await createServiceClient().from('crm_google_mailboxes')
        .select('info,encrypted_grant').eq('location_id', assertUUID(location)).eq('tenant_id', ctx.tenantId).maybeSingle();
      if (error) throw new Error();
      return { state: data?.info?.state === 'connected' && !data.encrypted_grant ? 'authorization_required' : data?.info?.state || 'disconnected',
        message: 'Saved mailbox authorization only. Message access, sending and delivery are separate.' };
    } catch { return { state: 'unavailable', message: 'Saved mailbox status could not be read. No Google request was made.' }; }
  }
  let ready=false;
  try { newGoogleAuthorization(platformConfig(callbackURL(request))); ready=await vaultReady(true); } catch { /* Report setup separately from mailbox consent. */ }
  if (!ready) return gmailCapability(true,false,'disconnected',false);
  try {
    const row=await localSQL(`SELECT jsonb_build_object('state',info->>'state','has_grant',encrypted_grant IS NOT NULL)
      FROM crm_google_mailboxes WHERE location_id='${assertUUID(location)}' AND tenant_id='${assertUUID(ctx.tenantId)}';`) as {state:string;has_grant:boolean}|null;
    return gmailCapability(true,true,row?.state || 'disconnected',row?.has_grant || false);
  } catch {
    return {state:'unavailable',message:'Mailbox connection status could not be read. Open Contacts → Gmail staff rehearsal to check readiness; no provider request was made.'};
  }
}
async function access(ctx: CRMContext, location: string) {
  if (!ctx.preview) fail('Gmail is restricted to isolated staff-only staging. Production activation is outside this release.');
  if (!ctx.locations.some(l => l.id === location) ||
      !await localSQL(`SELECT crm_can_access('${assertUUID(ctx.tenantId)}','${location}');`,ctx)) fail('Location not authorized');
  return Boolean(await localSQL(`SELECT crm_suite_manager('${location}');`,ctx));
}
async function pending(location: string) {
  return Boolean(await localSQL(`SELECT EXISTS(SELECT 1 FROM crm_google_send_attempts
    WHERE location_id='${location}' AND status IN ('attempting','unknown'));`));
}
async function lock(location: string) {
  const lease=randomUUID();
  const result = await localSQL(`UPDATE crm_google_mailboxes SET busy_until=now()+interval '120 seconds',lease_id='${lease}'
    WHERE location_id='${location}' AND (busy_until IS NULL OR busy_until<now()) RETURNING true;`);
  if (!result) fail('Another mailbox operation is in progress. Refresh status before trying again.');
  return lease;
}
async function renew(location: string, lease: string) {
  if (!await localSQL(`UPDATE crm_google_mailboxes SET busy_until=now()+interval '120 seconds'
    WHERE location_id='${location}' AND lease_id='${lease}' AND busy_until>now() RETURNING true;`)) fail('Mailbox operation lease expired. Refresh status; do not retry an uncertain send.');
}
async function unlock(location: string, lease: string) {
  await localSQL(`UPDATE crm_google_mailboxes SET busy_until=NULL,lease_id=NULL WHERE location_id='${location}' AND lease_id='${lease}'; SELECT true;`);
}
function browserHash(request: Request) {
  const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)crm_staging_session=([^;]+)/)?.[1];
  if (!cookie) fail('Staff sign-in required');
  return hash(cookie);
}
async function currentGrant(ctx: CRMContext, location: string, row: Mailbox, config: GoogleMailConfig, request: typeof fetch, lease: string, reconcileOnly=false, parentReference?:string) {
  if ((!reconcileOnly && row.info.state !== 'connected') || !row.encrypted_grant) fail('Reconnect this location’s approved Google mailbox.');
  let grant = JSON.parse(await openCredential(row.encrypted_grant!,scope(ctx,location,row.epoch),true)) as GoogleMailGrant;
  if (grant.expires_at < Date.now()+60000) {
    const correlationId=parentReference || diagnosticReference(), eventScope=diagnosticScope(ctx,location);
    try {
      await recordDiagnostic(eventScope,{channel:'gmail',action:'refresh',stage:'refresh',outcome:'started',correlationId});
      grant = await refreshGoogleGrant(config,grant,request);
      await renew(location,lease);
      const encrypted = await sealCredential(JSON.stringify(grant),scope(ctx,location,row.epoch),true);
      await localSQL(`UPDATE crm_google_mailboxes SET encrypted_grant=${text(encrypted)}
        WHERE location_id='${location}' AND epoch='${row.epoch}'; SELECT true;`);
      await recordDiagnostic(eventScope,{channel:'gmail',action:'refresh',stage:'storage',outcome:'succeeded',correlationId});
    } catch (error) {
      await recordDiagnostic(eventScope,{channel:'gmail',action:'refresh',stage:'refresh',outcome:'failed',category:diagnosticCategory(error),correlationId});
      if (error instanceof GoogleMailError && error.code === 'authorization_required') await localSQL(
        `UPDATE crm_google_mailboxes SET info=info||'{"state":"authorization_required","error":"Google authorization requires reconnect. Drafts and attempt evidence are retained."}' WHERE location_id='${location}'; SELECT true;`);
      throw error;
    }
  }
  return grant;
}
async function status(ctx: CRMContext, location: string, canManage: boolean, callback: string, getConfig: (callback: string) => GoogleMailConfig, customer=false, conversation?: string): Promise<GmailStatus> {
  const row = await mailbox(location);
  let ready = false;
  try { newGoogleAuthorization(getConfig(callback)); ready = await vaultReady(true); } catch { /* Explicit platform blocker, not a synthetic connection. */ }
  if(customer) return {
    can_manage:canManage,platform_ready:ready,setup_ready:!!row?.info.links?.length && !!row.info.approval,
    callback_url:'',revision:row?.revision || 0,state:row?.info.state==='connected' && !row.encrypted_grant ? 'authorization_required' : row?.info.state || 'disconnected',
    mailbox:row?.info.mailbox || null,links:[],threads:[],messages:[],attempts:[],
    checked_at:row?.info.checked_at,
    ...(row?.info.policy?{policy:{...row.info.policy,approval:''}}:{})
  };
  const threads = await localSQL(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,
    'label',COALESCE(data->>'parent_name',data->>'parent',phone,'Staff thread')) ORDER BY id),'[]') FROM crm_threads WHERE location_id='${location}';`);
  const messages = await localSQL(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'thread_id',e.data->>'thread_id',
    'thread_label',COALESCE(t.data->>'parent_name',t.data->>'parent',t.phone,'Staff thread'),
    'from',e.data->>'from','subject',e.data->>'subject','text',e.data->>'text',
    'status',e.data->>'status','direction',e.data->>'direction','received_at',e.data->'received_at')
    ORDER BY e.created_at DESC),'[]') FROM
    (SELECT * FROM crm_suite_records WHERE location_id='${location}' AND kind='email' AND data->>'provider'='gmail' ORDER BY created_at DESC LIMIT 30) e
    JOIN crm_threads t ON t.id=(e.data->>'thread_id')::uuid AND t.location_id=e.location_id;`);
  const attempts = await localSQL(`SELECT COALESCE(jsonb_agg(to_jsonb(a)),'[]') FROM
    (SELECT id,status,message_id,created_at FROM crm_google_send_attempts WHERE location_id='${location}' ORDER BY created_at DESC LIMIT 30) a;`);
  return { can_manage: canManage,platform_ready: ready,callback_url: callback,revision: row?.revision || 0,
    state: row?.info.state || 'disconnected',mailbox: row?.info.mailbox || null,links: row?.info.links || [],
    error: row?.info.error || (!ready ? 'The separate Google application is not provisioned. Platform engineering setup is required, not location-admin SQL or environment edits.' : undefined),
    policy:conversation?undefined:row?.info.policy,
    threads:conversation?[]:threads,
    messages:conversation?messages.filter((m:{thread_id:string})=>m.thread_id===conversation):messages,
    attempts:conversation?[]:attempts,
    ...(conversation?{links:row?.info.links.filter(l=>l.thread_id===conversation)||[],callback_url:'',error:undefined}:{}) };
}
async function saveEmail(ctx: CRMContext, location: string, epoch: string, thread: string, message: GoogleMailMessage) {
  const data = { provider: 'gmail',epoch,thread_id: thread,provider_message_id: message.id,
    from: message.from,subject: message.subject,text: message.text,received_at: message.received_at,
    direction: 'inbound',status: 'received from Gmail',google_message: message };
  await localSQL(`INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data)
    VALUES('${ctx.tenantId}','${location}','email',${text(`gmail:${epoch}:${message.id}`)},${literal(data)})
    ON CONFLICT(location_id,kind,external_key) DO NOTHING; SELECT true;`);
}
export function gmailHandlers(resolve: (request: Request) => Promise<CRMContext>, options: Options = {}) {
  const requestGoogle = options.request || fetch, getConfig = options.config || platformConfig;
  async function handle(request: Request, write: boolean) {
    let locked: {location:string;lease:string} | null = null;
    let eventScope:DiagnosticScope|undefined;
    let action:DiagnosticEvent['action']='health', stage:DiagnosticEvent['stage']='request',evidenceId:string|undefined;
    const reference=diagnosticReference();
    const internal=!options.customerOnly || await internalCRMRequest(request,true);
    const query=new URL(request.url).searchParams;
    let conversation:string|undefined;
    let customer=query.get('customer')==='1';
    const log=async(outcome:DiagnosticEvent['outcome'],category:DiagnosticEvent['category']='none')=>{
      if(eventScope) await recordDiagnostic(eventScope,{channel:'gmail',action,stage,outcome,category,correlationId:reference,evidenceId});
    };
    try {
      if(!internal && query.get('conversation_id'))conversation=assertUUID(query.get('conversation_id')!);
      customer=customer || (!internal && !conversation);
      if (write && (request.headers.get('origin') !== applicationOrigin(request) ||
          !request.headers.get('content-type')?.includes('application/json'))) fail('Same-origin JSON action required');
      const ctx = await resolve(request);
      if (!ctx.preview) {
        const { normalMailbox } = await import('./normal-mailbox');
        return normalMailbox({ request: options.request, config: options.config }).handle(request, ctx, write);
      }
      const location = assertUUID(new URL(request.url).searchParams.get('location_id') || '');
      const canManage = await access(ctx,location), callback = callbackURL(request);
      eventScope=diagnosticScope(ctx,location);
      const readStatus=()=>status(ctx,location,canManage,callback,getConfig,customer,conversation);
      if (!write) return Response.json(await readStatus(),{headers:{'Cache-Control':'no-store'}});
      const raw = await request.text();
      if (raw.length>16000) fail('Mailbox request is too large');
      let body = JSON.parse(raw);
      if(['connect','sync','reply','reconcile','disconnect','revoke'].includes(body.action))action=body.action;
      await log('started');
      let row = await mailbox(location);
      if (['connect','disconnect','revoke'].includes(body.action) && !canManage) fail('Connection manager permission required');
      if (!internal && body.action==='connect') {
        if(!customer) fail('Open channel settings to connect this mailbox.');
        // Internal correspondence approval is not editable through customer requests.
        if(!row?.info.links?.length || !row.info.approval || !row.info.policy?.approval) fail('Platform setup is required for this location’s approved staff mailbox.');
        if(body.confirm_staff_only!==true || body.confirm_consent!==true) fail('Approve staff-only mailbox ownership and consent.');
        const policy=body.policy,approved=row.info.policy;
        if(!policy || !Number.isInteger(policy.start_hour) || !Number.isInteger(policy.end_hour) ||
          !Number.isInteger(policy.daily_cap) || policy.start_hour<approved.start_hour ||
          policy.end_hour>approved.end_hour || policy.daily_cap>approved.daily_cap) fail('Contact policy must remain within the approved hours and daily limit.');
        body={...body,links:row.info.links,approval:row.info.approval,policy:{...policy,approval:approved.approval}};
      }
      if (!internal && customer && !['connect','disconnect','revoke'].includes(body.action)) fail('This action is not available in channel settings.');
      if (body.action === 'connect') {
        stage='consent';
        if (!Number.isInteger(body.revision) || body.revision !== (row?.revision || 0)) fail('Mailbox changed. Refresh before continuing.');
        const expected = staffEmail(body.mailbox_email), approval = typeof body.approval === 'string' ? body.approval.trim() : '';
        const policy=body.policy;
        if (!policy || !Number.isInteger(policy.start_hour) || policy.start_hour<0 || policy.start_hour>23 ||
            !Number.isInteger(policy.end_hour) || policy.end_hour<=policy.start_hour || policy.end_hour>24 ||
            !Number.isInteger(policy.daily_cap) || policy.daily_cap<1 || policy.daily_cap>100 ||
            typeof policy.approval!=='string' || !policy.approval.trim() || policy.approval.length>1000) fail('Approve contact hours and a daily staff-email attempt cap.');
        if (body.confirm_staff_only !== true || !approval || approval.length>1000 || !Array.isArray(body.links) ||
            !body.links.length || body.links.length>10) fail('Approved staff-only correspondents, exact threads and consent evidence are required.');
        const links: GmailLink[] = body.links.map((link: GmailLink) => ({email:staffEmail(link.email),thread_id:assertUUID(link.thread_id)}))
          .sort((a: GmailLink,b: GmailLink) => a.email.localeCompare(b.email));
        if (new Set(links.map(l=>l.email)).size !== links.length || links.some(l=>l.email===expected)) fail('Use distinct approved staff email addresses, separate from the mailbox.');
        for (const link of links) if (!await localSQL(`SELECT EXISTS(SELECT 1 FROM crm_threads WHERE id='${link.thread_id}' AND location_id='${location}' AND tenant_id='${ctx.tenantId}');`)) fail('Thread not available in this location');
        const same = row?.info.mailbox === expected && JSON.stringify(row.info.links) === JSON.stringify(links);
        if (await pending(location) && !same) fail('Reconcile uncertain sends before changing mailbox identity or thread mappings.');
        const authorization = newGoogleAuthorization(getConfig(callback)), session = browserHash(request);
        const epoch = same ? row!.epoch : randomUUID(), next = (row?.revision || 0)+1, stateHash=hash(authorization.state);
        const encrypted = await sealCredential(authorization.verifier,`crm:gmail:oauth:${stateHash}`,true);
        const info: Info = {state:'authorizing',mailbox:expected,links,approval,policy,after:same ? row!.info.after : Date.now()};
        const result = await localSQL(`BEGIN;
          INSERT INTO crm_google_mailboxes(location_id,tenant_id,revision) VALUES('${location}','${ctx.tenantId}',0) ON CONFLICT DO NOTHING;
          WITH reserved AS (UPDATE crm_google_mailboxes SET revision=${next},epoch='${epoch}',info=${literal(info)},updated_at=now()
          WHERE location_id='${location}' AND tenant_id='${ctx.tenantId}' AND revision=${body.revision}
          AND (busy_until IS NULL OR busy_until<now()) RETURNING location_id)
          INSERT INTO crm_google_oauth_states(id,location_id,tenant_id,actor_id,session_hash,encrypted_verifier,redirect_uri,revision,correlation_id)
          SELECT '${stateHash}','${location}','${ctx.tenantId}','${ctx.userId}',${text(session)},${text(encrypted)},${text(callback)},${next}
          ,'${reference}' FROM reserved RETURNING true;
          DELETE FROM crm_google_oauth_states WHERE expires_at<now(); COMMIT;`);
        if (!result) fail('Mailbox changed or is busy. Refresh before authorizing.');
        await log('succeeded');
        return Response.json({authorization_url:authorization.url},{headers:{'Cache-Control':'no-store'}});
      } else {
        if (!row) fail('Connect an approved staff mailbox first.');
        const lease=await lock(location);locked={location,lease};
        row=await mailbox(location);
        if (body.action === 'sync') {
          stage='verification';
          const grant = await currentGrant(ctx,location,row!,getConfig(callback),requestGoogle,lease,false,reference);
          const approved=row!.info.links.map(l=>l.email), ids=await listStaffMessageIds(grant.access_token,approved,row!.info.after,requestGoogle);
          for (const id of ids) {
            await renew(location,lease);
            const message=await fetchStaffMessage(grant.access_token,id,approved,row!.info.after,requestGoogle);
            const link=row!.info.links.find(l=>l.email===message.from)!;
            await saveEmail(ctx,location,row!.epoch,link.thread_id,message);
          }
          await localSQL(`UPDATE crm_google_mailboxes SET info=info||jsonb_build_object('checked_at',clock_timestamp())
            WHERE location_id='${location}' AND tenant_id='${ctx.tenantId}';SELECT true;`);
        } else if (body.action === 'reply') {
          const id=assertUUID(body.message_id), key=assertUUID(body.key);
          if (body.confirm_send !== true || typeof body.text !== 'string') fail('Review the exact staff recipient, private thread and reply before sending.');
          const record=await localSQL(`SELECT data FROM crm_suite_records WHERE id='${id}' AND location_id='${location}' AND kind='email' AND data->>'provider'='gmail';`);
          if (!record || record.epoch!==row!.epoch || record.direction!=='inbound') fail('An exact current private-thread Gmail message is required.');
          const message=record.google_message as GoogleMailMessage, link=row!.info.links.find(l=>l.email===message.from && l.thread_id===record.thread_id);
          if (!link) fail('Staff correspondent mapping changed. Review this private thread.');
          const fingerprint=hash(JSON.stringify({id,text:body.text})), existing=await localSQL(`SELECT to_jsonb(a) FROM crm_google_send_attempts a WHERE id='${key}';`);
          if (existing) {
            if (existing.location_id!==location || existing.payload_hash!==fingerprint) fail('Reply action identity was reused with different arguments.');
            return Response.json(await readStatus(),{headers:{'Cache-Control':'no-store'}});
          }
          if (await pending(location)) fail('Reconcile the uncertain previous send; do not resend it.');
          const grant=await currentGrant(ctx,location,row!,getConfig(callback),requestGoogle,lease,false,reference);
          const envelope=staffReplyEnvelope(row!.info.mailbox,message,row!.info.links.map(l=>l.email),body.text,key);
          await renew(location,lease);
          const reason=await localSQL(`SELECT to_jsonb(crm_google_reply_reason('${location}','${link.thread_id}',${text(message.from)},${literal(row!.info.policy)}));`);
          if (reason) fail(reason);
          const outbound={provider:'gmail',epoch:row!.epoch,thread_id:link.thread_id,from:row!.info.mailbox,
            to:message.from,subject:message.subject,text:body.text,received_at:Date.now(),direction:'outbound',status:'attempting',
            rfc_message_id:envelope.rfc_message_id,operation_id:key};
          const reserved=await localSQL(`BEGIN;
            SELECT pg_advisory_xact_lock(hashtextextended('booking:'||'${ctx.tenantId}',0));
            SELECT pg_advisory_xact_lock(hashtextextended('crm:'||'${location}',0));
            WITH reserved AS (INSERT INTO crm_google_send_attempts(id,location_id,tenant_id,epoch,actor_id,message_id,payload_hash,rfc_message_id,status)
            SELECT '${key}','${location}','${ctx.tenantId}','${row!.epoch}','${ctx.userId}','${id}',${text(fingerprint)},${text(envelope.rfc_message_id)},'attempting'
            WHERE crm_google_reply_reason('${location}','${link.thread_id}',${text(message.from)},${literal(row!.info.policy)}) IS NULL
            ON CONFLICT DO NOTHING RETURNING id)
            INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data)
            SELECT '${ctx.tenantId}','${location}','email',${text('gmail-out:'+key)},${literal(outbound)} FROM reserved
            RETURNING true; COMMIT;`);
          if (!reserved) fail('STOP, unresolved guardian, or a repeated action blocked the reply. No send was attempted.');
          evidenceId=key;stage='begin';
          await log('started');
          await renew(location,lease);
          const sent=await sendStaffReply(grant.access_token,envelope,requestGoogle);
          await localSQL(`UPDATE crm_google_send_attempts SET status=${text(sent.status)},provider_id=${text('id' in sent ? sent.id : null)}
            WHERE id='${key}';
            UPDATE crm_suite_records SET data=data||jsonb_build_object('status',${text(sent.status)}),updated_at=now()
            WHERE location_id='${location}' AND kind='email' AND external_key=${text('gmail-out:'+key)}; SELECT true;`);
          stage='finish';await log(sent.status==='unknown'?'unknown':sent.status==='rejected'?'rejected':'accepted',sent.status==='unknown'?'uncertain':sent.status==='rejected'?'provider':'none');
          if('authorization_required' in sent && sent.authorization_required) throw new GoogleMailError('authorization_required');
        } else if (body.action === 'reconcile') {
          const id=assertUUID(body.attempt_id), attempt=await localSQL(`SELECT to_jsonb(a) FROM crm_google_send_attempts a
            WHERE id='${id}' AND location_id='${location}' AND epoch='${row!.epoch}' AND status IN ('attempting','unknown');`);
          if (!attempt) fail('No current uncertain reply was found. Refresh status.');
          evidenceId=id;
          const record=await localSQL(`SELECT data FROM crm_suite_records WHERE id='${attempt.message_id}' AND location_id='${location}';`);
          const grant=await currentGrant(ctx,location,row!,getConfig(callback),requestGoogle,lease,true,reference);
          const found=await reconcileStaffReply(grant.access_token,attempt.rfc_message_id,record.google_message.thread_id,requestGoogle);
          const reconciled=found?'accepted':'unknown';
          await localSQL(`UPDATE crm_google_send_attempts SET status=${text(reconciled)},provider_id=${text(found)} WHERE id='${id}';
            UPDATE crm_suite_records SET data=data||jsonb_build_object('status',${text(reconciled)}),updated_at=now()
            WHERE location_id='${location}' AND kind='email' AND external_key=${text('gmail-out:'+id)}; SELECT true;`);
        } else if (['disconnect','revoke'].includes(body.action)) {
          if (body.confirm_disconnect!==true || body.revision!==row!.revision) fail('Review and confirm disconnect for the current mailbox revision.');
          await localSQL(`UPDATE crm_google_mailboxes SET revision=revision+1,info=info||'{"state":"disconnected","error":"CRM access is disconnected. Google consent is retained; remove the application in your Google account to revoke provider access."}'
            WHERE location_id='${location}';DELETE FROM crm_google_oauth_states WHERE location_id='${location}';SELECT true;`);
          if (body.action==='revoke') {
            stage='revocation';
            const grant=row!.encrypted_grant ? JSON.parse(await openCredential(row!.encrypted_grant,scope(ctx,location,row!.epoch),true)) as GoogleMailGrant : null;
            const revoked=!!grant && await revokeGoogleGrant(grant.refresh_token,requestGoogle);
            await log(revoked?'succeeded':'unknown',revoked?'none':'provider');
            await localSQL(`UPDATE crm_google_mailboxes SET encrypted_grant=${revoked?'NULL':'encrypted_grant'},
              info=info||${literal({error:revoked?'Google confirmed application grant revocation. Prior send evidence is retained.':'CRM access is disconnected, but Google revocation is unconfirmed. Retry revocation or remove access in Google; never resend uncertain replies.'})}
              WHERE location_id='${location}'; SELECT true;`);
            if(!revoked) fail('This facility is disconnected, but Google did not confirm revocation. Remove access in your Google account or ask support for help.');
          }
        } else fail('Unsupported mailbox action');
      }
      stage='request';await log('succeeded');
      return Response.json(await readStatus(),{headers:{'Cache-Control':'no-store','X-CRM-Reference':reference}});
    } catch (error) {
      await log('failed',diagnosticCategory(error));
      if(eventScope && error instanceof GoogleMailError && ['authorization_required','missing_scope'].includes(error.code)){
        // API-side revocation can surface before token expiry; do not keep a
        // saved "connected" label after a 401/403 from the mailbox provider.
        await localSQL(`UPDATE crm_google_mailboxes SET info=info||'{"state":"authorization_required","error":"Google access needs to be reconnected. Drafts and prior send evidence are retained."}'
          WHERE location_id='${eventScope.locationId}' AND tenant_id='${eventScope.tenantId}';SELECT true;`)
          .catch(()=>console.warn('{"event":"crm_gmail_authorization_state_persistence_failed"}'));
      }
      const message=error instanceof ActionError || error instanceof GoogleMailError ? error.message : 'Mailbox operation could not be confirmed. Refresh status; never retry an uncertain send.';
      return Response.json({error:message,reference,category:diagnosticCategory(error)},{status:/permission|authorized|sign-in|origin/i.test(message)?403:409,headers:{'Cache-Control':'no-store'}});
    } finally { if (locked) await unlock(locked.location,locked.lease).catch(()=>undefined); }
  }
  async function callback(request: Request) {
    const origin=applicationOrigin(request);
    const target=new URL(request.url).searchParams.get('preview')==='1'?'/crm-staging':'/staff/crm';
    const redirect=(state:string)=>new Response(null,{status:303,headers:{Location:`${origin}${target}?view=settings&gmail=${state}`,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
    let correlationId:string=diagnosticReference();
    let eventScope:DiagnosticScope|undefined;
    let callbackStage:DiagnosticEvent['stage']='consent';
    try {
      const ctx=await resolve(request);
      if (!ctx.preview) {
        const { normalMailbox } = await import('./normal-mailbox');
        return normalMailbox({ request: options.request, config: options.config }).callback(request, ctx);
      }
      const url=new URL(request.url), state=url.searchParams.get('state') || '';
      if (!ctx.preview || !/^[a-f0-9]{64}$/.test(state)) return redirect('authorization_failed');
      const stateHash=hash(state), session=browserHash(request);
      const nonce=await localSQL(`DELETE FROM crm_google_oauth_states WHERE id='${stateHash}' AND actor_id='${assertUUID(ctx.userId)}'
        AND tenant_id='${assertUUID(ctx.tenantId)}' AND session_hash=${text(session)} AND expires_at>now() RETURNING to_jsonb(crm_google_oauth_states);`);
      if (!nonce) return redirect('authorization_failed');
      correlationId=assertUUID(nonce.correlation_id);
      const location=assertUUID(nonce.location_id);
      if (!await access(ctx,location)) return redirect('authorization_failed');
      eventScope=diagnosticScope(ctx,location);
      const lease=await lock(location);
      let stage='consent';
      try {
        const row=await mailbox(location);
        if (!row || row.revision!==nonce.revision || row.info.state!=='authorizing' || url.searchParams.has('error')) fail('Google authorization was not completed.');
        stage='token';
        callbackStage='token';
        const verifier=await openCredential(nonce.encrypted_verifier,`crm:gmail:oauth:${stateHash}`,true);
        const config=getConfig(nonce.redirect_uri), grant=await exchangeGoogleCode(config,url.searchParams.get('code') || '',verifier,requestGoogle);
        stage='profile';
        await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:'token',outcome:'succeeded',correlationId});
        callbackStage='profile';
        const profile=await googleMailboxProfile(grant.access_token,requestGoogle);
        await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:'profile',outcome:'succeeded',correlationId});
        stage='identity';
        callbackStage='identity';
        if (profile.email!==row!.info.mailbox) fail('Choose the exact approved location mailbox, not another Google account.');
        await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:'identity',outcome:'succeeded',correlationId});
        stage='storage';
        callbackStage='storage';
        await renew(location,lease);
        const encrypted=await sealCredential(JSON.stringify(grant),scope(ctx,location,row!.epoch),true);
        await localSQL(`UPDATE crm_google_mailboxes SET encrypted_grant=${text(encrypted)},info=info||'{"state":"connected","error":null}'||
          jsonb_build_object('checked_at',clock_timestamp()),updated_at=now()
          WHERE location_id='${location}' AND revision=${nonce.revision}; SELECT true;`);
        await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:'storage',outcome:'succeeded',correlationId});
      } catch (error) {
        await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:callbackStage,outcome:'failed',category:diagnosticCategory(error),correlationId});
        await localSQL(`UPDATE crm_google_mailboxes SET info=info||${literal({state:'authorization_required',error:gmailAuthorizationFailure(stage,error)})}
          WHERE location_id='${location}' AND revision=${nonce.revision};SELECT true;`);
        return redirect('authorization_failed');
      } finally { await unlock(location,lease); }
      return redirect('connected');
    } catch(error) {
      if(eventScope)await recordDiagnostic(eventScope,{channel:'gmail',action:'oauth',stage:callbackStage,outcome:'failed',category:diagnosticCategory(error),correlationId});
      return redirect('authorization_failed');
    }
  }
  return {GET:(r:Request)=>handle(r,false),POST:(r:Request)=>handle(r,true),callback};
}
