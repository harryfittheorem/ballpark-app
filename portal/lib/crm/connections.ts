import type { CRMContext } from './http';
import { randomUUID } from 'node:crypto';
import type { ConnectionInfo, CRMConnections, CRMOperator } from './connection-types';
import { assertUUID, literal, localSQL } from './local';
import { openCredential, sealCredential, vaultReady } from './credentialVault';
import { inspectTwilio, routeTwilioNumber, routingFingerprint, type TwilioCredentials, type TwilioRequest } from './twilioAccount';
import { diagnosticCategory, diagnosticReference, diagnosticScope, recordDiagnostic, type DiagnosticEvent, type DiagnosticScope } from './diagnostics';
import { internalCRMRequest, internalChannelRPC } from './internal';
import { channelReadiness } from './channel-readiness';

type StoredConnection = { revision: number; info: ConnectionInfo; encrypted_credential: string };
const scope = (tenant: string, location: string) => `crm:twilio:${tenant}:${location}`;
/** Shown when valid credentials belong to a different account than the one this location is bound to. */
export const ACCOUNT_SWITCH_BLOCKED = 'This location is still linked to a different Twilio account. Switching accounts needs a migration; ask engineering.';
async function connectionLease(preview:boolean,location:string,lease:string,release=false) {
  if(preview) return localSQL(`SELECT crm_channel_connection_lease('${assertUUID(location)}','${assertUUID(lease)}',${release});`);
  const {createServiceClient}=await import('../supabase/serviceClient');
  const {data,error}=await createServiceClient().rpc('crm_channel_connection_lease',{p_location:location,p_lease:lease,p_release:release});
  if(error)throw new Error('Connection lock storage unavailable');
  return data;
}

async function readStored(location: string, isolated: boolean): Promise<StoredConnection | null> {
  if (isolated) return localSQL(`SELECT to_jsonb(c) FROM crm_channel_connections c WHERE location_id='${assertUUID(location)}';`);
  const { createServiceClient } = await import('../supabase/serviceClient');
  const { data, error } = await createServiceClient().from('crm_channel_connections')
    .select('revision,info,encrypted_credential').eq('location_id', assertUUID(location)).maybeSingle();
  if (error) throw new Error('Connection storage is unavailable in this release target');
  return data;
}
/** Mirror a Twilio binding onto crm_locations so calling status sees it immediately. */
export async function syncLocationTwilio(preview: boolean, tenant: string, location: string, account: string, sender: string | null, webhook: string | null) {
  if (!/^AC(?:[0-9a-fA-F]{32}|_SYNTH_[A-Za-z0-9_]+)$/.test(account)) return;
  const nextSender = sender && /^\+[1-9]\d{7,14}$/.test(sender) ? sender : null;
  if (preview) {
    const senderSql = nextSender ? `${literal(nextSender)}#>>'{}'` : 'NULL';
    const webhookSql = webhook ? `${literal(webhook)}#>>'{}'` : 'NULL';
    await localSQL(`UPDATE crm_locations SET account_sid=${literal(account)}#>>'{}',
      sender=COALESCE(${senderSql}, sender),
      credential_ref=CASE WHEN credential_ref IS NULL OR credential_ref='isolated-signer' THEN 'CRM_TWILIO_VAULT' ELSE credential_ref END,
      webhook_url=COALESCE(${webhookSql}, webhook_url),
      connection=CASE
        WHEN COALESCE(${senderSql}, sender) IS NULL THEN connection
        WHEN left(${literal(account)}#>>'{}', 9)='AC_SYNTH_' THEN 'simulated' ELSE 'rehearsal' END
      WHERE location_id='${assertUUID(location)}' AND tenant_id='${assertUUID(tenant)}'
      RETURNING true;`);
    return;
  }
  const { createServiceClient } = await import('../supabase/serviceClient');
  const client = createServiceClient();
  const current = await client.from('crm_locations').select('sender,credential_ref,webhook_url')
    .eq('location_id', location).eq('tenant_id', tenant).maybeSingle();
  if (current.error || !current.data) throw new Error('Location calling connection could not be saved');
  const savedSender = nextSender || current.data.sender;
  if (!savedSender) return;
  const { error } = await client.from('crm_locations').update({
    account_sid: account, sender: savedSender,
    credential_ref: !current.data.credential_ref || current.data.credential_ref === 'isolated-signer' ? 'CRM_TWILIO_VAULT' : current.data.credential_ref,
    webhook_url: webhook || current.data.webhook_url,
    connection: account.startsWith('AC_SYNTH_') ? 'simulated' : 'rehearsal',
  }).eq('location_id', location).eq('tenant_id', tenant);
  if (error) {
    if (/duplicate key|account_sid_key/i.test(error.message)) throw new Error('This Twilio account is already connected. Apply the shared-account calling update before using it at another location.');
    throw new Error('Location calling connection could not be saved');
  }
}
export async function connectionCredential(location: string, tenant: string, isolated: boolean, receiveOnly = false) {
  const stored = await readStored(location, isolated);
  if (!stored || (!receiveOnly && stored.info.state === 'disconnected')) throw new Error('Location connection is disconnected');
  return JSON.parse(await openCredential(stored.encrypted_credential, scope(tenant, location), isolated)) as TwilioCredentials;
}
async function writeStored(ctx: CRMContext, location: string, info: ConnectionInfo, encrypted: string, expected: number) {
  const revision = expected + 1;
  if (ctx.preview) {
    const record = JSON.stringify(info);
    const result = expected === 0 ? await localSQL(`INSERT INTO crm_channel_connections(location_id,tenant_id,revision,info,encrypted_credential)
      VALUES('${location}','${ctx.tenantId}',1,${literal(info)},${literal(encrypted)}#>>'{}')
      ON CONFLICT DO NOTHING RETURNING revision;`)
      : await localSQL(`UPDATE crm_channel_connections SET revision=${revision},info=${literal(JSON.parse(record))},
        encrypted_credential=${literal(encrypted)}#>>'{}',updated_at=now()
        WHERE location_id='${location}' AND tenant_id='${ctx.tenantId}' AND revision=${expected} RETURNING revision;`);
    if (!result) throw new Error('Connection changed in another session. Refresh before continuing.');
  } else {
    const { createServiceClient } = await import('../supabase/serviceClient');
    const client = createServiceClient(), row = { location_id: location, tenant_id: ctx.tenantId, revision, info, encrypted_credential: encrypted, updated_at: new Date().toISOString() };
    const result = expected === 0 ? await client.from('crm_channel_connections').insert(row).select('revision').maybeSingle()
      : await client.from('crm_channel_connections').update(row).eq('location_id', location).eq('tenant_id', ctx.tenantId).eq('revision', expected).select('revision').maybeSingle();
    if (result.error || !result.data) throw new Error('Connection changed or could not be saved. Refresh before continuing.');
  }
}
async function connectionRPC(ctx: CRMContext, name: 'crm_suite_manager' | 'crm_connection_operators' | 'crm_connection_setup' | 'crm_pilot_status', location: string, binding?: unknown, config?: unknown) {
  if(name==='crm_connection_setup')return internalChannelRPC(ctx,location,'setup',{binding,config});
  if(name==='crm_pilot_status')return internalChannelRPC(ctx,location,'status');
  if (ctx.preview) return localSQL(`SELECT ${name}('${assertUUID(location)}');`, ctx);
  if (!ctx.client) throw new Error('Authenticated staff client required');
  const { data, error } = await ctx.client.rpc(name, { p_location: location });
  if (error) throw new Error('Connection permission or release setup is unavailable');
  return data;
}
/** Fields that tie a location to one Twilio account and number; a disconnect must drop all of them. */
const BINDING_FIELDS = ['sender','sms_sender','number_sid','sms_number_sid','sms_callback_url','account_hint','account_name','account_status','account_type','sms_routing_pending','generation'] as const;
export function unboundInfo(info: ConnectionInfo, revision: number): ConnectionInfo {
  const next: Record<string, unknown> = { ...info };
  for (const key of BINDING_FIELDS) delete next[key];
  return { ...next, numbers: [], state: 'disconnected', revision } as unknown as ConnectionInfo;
}
/** Clear the account, sender and browser-calling setup of the old account so another account can be connected. */
async function releaseLocationBinding(ctx: CRMContext, location: string) {
  if (ctx.preview) {
    await localSQL(`BEGIN; UPDATE crm_locations SET sender=NULL,account_sid=NULL,connection='missing' WHERE location_id='${assertUUID(location)}' AND tenant_id='${assertUUID(ctx.tenantId)}';
      UPDATE crm_voice_config SET enabled=false,state='disabled',application_sid=NULL,key_sid=NULL,encrypted_credentials=NULL WHERE location_id='${assertUUID(location)}'; COMMIT; SELECT true;`);
    return;
  }
  const { createServiceClient } = await import('../supabase/serviceClient');
  const client = createServiceClient();
  // connection='missing' is required by crm_locations_check before sender/account_sid may be null.
  const loc = await client.from('crm_locations').update({ sender: null, account_sid: null, connection: 'missing' }).eq('location_id', location).eq('tenant_id', ctx.tenantId);
  if (loc.error) throw new Error('Could not clear the location Twilio account');
  const voice = await client.from('crm_voice_config').update({ enabled: false, state: 'disabled', application_sid: null, key_sid: null, encrypted_credentials: null }).eq('location_id', location);
  if (voice.error) throw new Error('Could not clear browser calling setup');
}
async function pauseBinding(ctx: CRMContext, location: string) {
  if (ctx.preview) {
    await localSQL(`BEGIN; UPDATE crm_pilot_config SET paused=true,revision=revision+1 WHERE location_id='${location}';
      UPDATE crm_locations SET connection='missing' WHERE location_id='${location}'; COMMIT; SELECT true;`);
  } else {
    const { createServiceClient } = await import('../supabase/serviceClient');
    const client = createServiceClient();
    const { error } = await client.from('crm_pilot_config').update({ paused: true }).eq('location_id', location);
    if (error) throw new Error('Could not pause pilot; connection was not changed');
    const { error: failure } = await client.from('crm_locations').update({ connection: 'missing' }).eq('location_id', location).eq('tenant_id', ctx.tenantId);
    if (failure) throw new Error('Could not disconnect transport');
  }
}
function expectedRevision(body: Record<string, unknown>, stored: StoredConnection | null) {
  if (!Number.isInteger(body.revision) || body.revision !== (stored?.revision || 0)) throw new Error('Connection changed. Refresh and review before continuing.');
}
export function connectionCallback(request: Request, isolated: boolean) {
  // Always same origin: an administrator cannot use this as an arbitrary URL writer.
  const origin = applicationOrigin(request);
  const host = new URL(origin).hostname;
  if (!origin.startsWith('https://') && !['localhost', '127.0.0.1'].includes(host)) throw new Error('HTTPS is required for connection setup');
  return `${origin}/api/crm/provider${isolated ? '?preview=1' : ''}`;
}
async function ensureNoUncertain(ctx: CRMContext, location: string) {
  let uncertain = false;
  if (ctx.preview) {
    uncertain = Boolean(await localSQL(`SELECT EXISTS(
      SELECT 1 FROM crm_pilot_attempts WHERE location_id='${location}' AND phase='attempting'
    ) OR EXISTS(SELECT 1 FROM crm_outbox WHERE location_id='${location}' AND status='unknown');`));
  } else {
    const { createServiceClient } = await import('../supabase/serviceClient');
    const client = createServiceClient();
    const [attempts, outbox] = await Promise.all([
      client.from('crm_pilot_attempts').select('id').eq('location_id',location).eq('phase','attempting').limit(1),
      client.from('crm_outbox').select('id').eq('location_id',location).eq('status','unknown').limit(1),
    ]);
    if (attempts.error || outbox.error) throw new Error('Dispatch state could not be verified; connection remains paused');
    uncertain = !!attempts.data?.length || !!outbox.data?.length;
  }
  if (uncertain) throw new Error('Reconcile uncertain dispatch attempts before changing a connection');
}
export function applicationOrigin(request: Request) {
  const incoming = new URL(request.url);
  if (process.env.NODE_ENV !== 'production' && process.env.REPLIT_DEV_DOMAIN &&
      (incoming.protocol !== 'https:' || ['localhost','127.0.0.1','0.0.0.0','[::1]'].includes(incoming.hostname))) {
    return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  }
  const configured = process.env.CRM_PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_PORTAL_URL;
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:') return parsed.origin;
    } catch { /* fall through */ }
  }
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (fwdHost && !['localhost', '127.0.0.1', '0.0.0.0'].includes(fwdHost.split(':')[0])) {
    return `${fwdProto === 'http' ? 'http' : 'https'}://${fwdHost}`;
  }
  return incoming.origin;
}
export function connectionHandlers(resolve: (r: Request) => Promise<CRMContext>, requestTwilio?: TwilioRequest, customerOnly = false) {
  async function handle(request: Request, write: boolean) {
    let externalWrite = false;
    let eventScope: DiagnosticScope | undefined;
    let action: DiagnosticEvent['action']='health',stage: DiagnosticEvent['stage']='request';
    const reference=diagnosticReference();
    let locked:{preview:boolean;location:string}|undefined;
    const customer=(customerOnly && !await internalCRMRequest(request,new URL(request.url).searchParams.get('preview')==='1')) || new URL(request.url).searchParams.get('customer')==='1';
    const log=async(outcome:DiagnosticEvent['outcome'],category:DiagnosticEvent['category']='none')=>{
      if(eventScope) await recordDiagnostic(eventScope,{channel:'twilio',action,stage,outcome,category,correlationId:reference});
    };
    try {
      if (write && (request.headers.get('origin') !== applicationOrigin(request) ||
          !request.headers.get('content-type')?.includes('application/json'))) return Response.json({ error: 'Same-origin JSON action required' }, { status: 403 });
      const ctx = await resolve(request), location = assertUUID(new URL(request.url).searchParams.get('location_id') || '');
      if (!ctx.locations.some(l => l.id === location)) return Response.json({ error: 'Location not authorized' }, { status: 403 });
      eventScope=diagnosticScope(ctx,location);
      const canManage = Boolean(await connectionRPC(ctx, 'crm_suite_manager', location));
      if (!canManage) {
        await log('blocked','access');
        return Response.json({ error: 'Connection manager permission required' }, { status: 403 });
      }
      const callback = connectionCallback(request, ctx.preview);
      const readiness = await channelReadiness(ctx, 'twilio');
      if (!ctx.preview && !readiness.ready) {
        if (write) return Response.json({ error: readiness.blockers.join(' '), readiness, category: 'configuration' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
        return Response.json({ can_manage: true, connection: null, operators: [], actor_id: '', saved_operator_id: null,
          callback_url: '', storage_ready: readiness.encryption, staging: false, setup_ready: false, readiness,
          gmail: { state: 'setup_required', message: '' }, meta: { state: 'blocked', message: '' }, model: { state: 'blocked', message: '' } },
        { headers: { 'Cache-Control': 'no-store' } });
      }
      let stored = await readStored(location, ctx.preview);
      if (write) {
        const raw = await request.text();
        if (raw.length > 12000) return Response.json({ error: 'Connection request too large' }, { status: 413 });
        let body = JSON.parse(raw);
        if (['authorize','configure','health','disconnect','bind'].includes(body.action)) action=body.action==='bind'?'configure':body.action;
        await log('started');
        expectedRevision(body, stored);
        if (!await connectionLease(ctx.preview,location,reference)) throw new Error('Another connection change is in progress. Refresh before continuing.');
        locked={preview:ctx.preview,location};
        stored=await readStored(location,ctx.preview);
        expectedRevision(body,stored);
        if (customer && body.action==='bind') throw new Error('Internal rehearsal setup is restricted to engineering');
        if (body.action==='configure') {
          // Customer choices never define test identities, operator authority or approval scope.
          if (!ctx.preview) throw new Error('Platform setup required before location routing can be enabled');
          const approved=await localSQL(`SELECT jsonb_build_object('operator_id',p.operator_id,'staff_handset',p.staff_handset,
            'approved_numbers',p.approved_numbers,'approval',p.approval,'policy',l.dispatch_policy)
            FROM crm_pilot_config p JOIN crm_locations l USING(location_id)
            WHERE p.location_id='${location}' AND l.tenant_id='${ctx.tenantId}';`);
          if (!approved?.operator_id || !approved.approval || !approved.policy?.approval) throw new Error('Platform setup required for this location’s approved staff-only connection');
          if (body.confirm_ownership!==true || body.confirm_routing!==true || body.confirm_consent!==true || body.confirm_registration!==true) throw new Error('Approve number ownership, routing, consent and registration before continuing');
          const policy=body.policy;
          if (!policy || !Number.isInteger(policy.start_hour) || !Number.isInteger(policy.end_hour) ||
              !Number.isInteger(policy.daily_cap) || policy.start_hour<approved.policy.start_hour ||
              policy.end_hour>approved.policy.end_hour || policy.daily_cap>approved.policy.daily_cap) throw new Error('Contact policy must stay within this location’s approved hours and daily limit');
          body={action:'bind',revision:body.revision,number_sid:body.number_sid,operator_id:approved.operator_id,
            staff_handset:approved.staff_handset,approved_numbers:approved.approved_numbers,
            approval:approved.approval,policy:{...policy,approval:approved.policy.approval},
            confirm_dedicated:true,confirm_routing:true,confirm_consent:true,confirm_registration:true};
        }
        if (body.action === 'authorize') {
          stage='verification';
          if (!await vaultReady(ctx.preview)) throw new Error('Platform credential protection is unavailable');
          const credentials = { account: String(body.account_sid || '').trim(), token: String(body.auth_token || '').trim() };
          const inspected = await inspectTwilio(credentials, requestTwilio);
          await log('succeeded');
          if (stored?.info.state !== 'disconnected' && (stored?.info.sender || stored?.info.sms_sender)) {
            const old = JSON.parse(await openCredential(stored.encrypted_credential, scope(ctx.tenantId, location), ctx.preview));
            if (old.account !== credentials.account) throw new Error(ACCOUNT_SWITCH_BLOCKED);
          }
          await pauseBinding(ctx, location);
          await ensureNoUncertain(ctx, location);
          const encrypted = await sealCredential(JSON.stringify(credentials), scope(ctx.tenantId, location), ctx.preview);
          stage='persistence';
          await writeStored(ctx, location, { ...stored?.info, ...inspected, provider: 'twilio', revision: (stored?.revision || 0) + 1,
            generation: randomUUID(), state: 'authorized', account_hint: '…' + credentials.account.slice(-6), checked_at: new Date().toISOString() }, encrypted, stored?.revision || 0);
          const knownSender = stored?.info.sender || stored?.info.sms_sender || (inspected.numbers.length === 1 ? inspected.numbers[0].phone : null);
          await syncLocationTwilio(ctx.preview, ctx.tenantId, location, credentials.account, knownSender, null);
        } else if (body.action === 'disconnect') {
          if (!stored) throw new Error('No connection to disconnect');
          await pauseBinding(ctx, location);
          await writeStored(ctx, location, unboundInfo(stored.info, stored.revision + 1), stored.encrypted_credential, stored.revision);
          await releaseLocationBinding(ctx, location);
        } else if (body.action === 'health') {
          stage='inventory';
          if (!stored) throw new Error('Connect the location account first');
          const credential = await connectionCredential(location, ctx.tenantId, ctx.preview);
          let inspected;
          try { inspected = await inspectTwilio(credential, requestTwilio); }
          catch (failure) {
            await pauseBinding(ctx, location);
            await writeStored(ctx, location, { ...stored.info, state: 'authorization_error', error: 'Provider health failed; reconnect before resuming', revision: stored.revision + 1 }, stored.encrypted_credential, stored.revision);
            throw failure;
          }
          const savedNumberSid=stored.info.number_sid;
          const selected = inspected.numbers.find(n => n.sid === savedNumberSid);
          const routed = !!selected && selected.sms_url === callback && selected.voice_url === callback &&
            selected.sms_method === 'POST' && selected.voice_method === 'POST' &&
            !selected.sms_application_sid && !selected.voice_application_sid && !selected.trunk_sid;
          if (stored.info.sender && !routed) await pauseBinding(ctx, location);
          await writeStored(ctx, location, { ...stored.info, ...inspected, state: routed ? 'routed' : 'authorized',
            // Explicit inventory inspection resolves uncertainty about the last
            // SMS route write; it never retries or changes provider routing.
            sms_routing_pending: false,
            error: undefined, revision: stored.revision + 1, checked_at: new Date().toISOString() }, stored.encrypted_credential, stored.revision);
        } else if (body.action === 'bind') {
          if (!stored || !['authorized', 'routed'].includes(stored.info.state)) throw new Error('Authorize and inspect the account first');
          const number = stored.info.numbers?.find(n => n.sid === body.number_sid);
          if (!number || body.confirm_routing !== true || body.confirm_dedicated !== true ||
            body.confirm_consent !== true || body.confirm_registration !== true) throw new Error('Approve the dedicated staging number, routing, consent and account restrictions');
          if (!callback.startsWith('https://')) throw new Error('A public HTTPS staging origin is required for real callbacks');
          const operators = await connectionRPC(ctx, 'crm_connection_operators', location) as CRMOperator[];
          if (!operators.some(o => o.id === body.operator_id)) throw new Error('Select an eligible location operator');
          const recipients = Array.isArray(body.approved_numbers) ? body.approved_numbers.map(String) : [];
          const handset = String(body.staff_handset || '');
          const policy = body.policy;
          if (!policy || !Number.isInteger(policy.start_hour) || !Number.isInteger(policy.end_hour) ||
            !Number.isInteger(policy.daily_cap) || policy.start_hour < 0 || policy.end_hour > 24 ||
            policy.end_hour <= policy.start_hour || policy.daily_cap < 1 || policy.daily_cap > 100 ||
            !String(policy.approval || '').trim() || !String(body.approval || '').trim() ||
            recipients.length < 2 || recipients.length > 19 || !recipients.every((n: string) => /^\+[1-9]\d{7,14}$/.test(n)) ||
            !recipients.includes(handset) || handset === number.phone || !recipients.some((n: string) => n !== handset && n !== number.phone)) throw new Error('Provide two distinct approved staff handsets, consent evidence and valid contact hours/cap');
          const credential = await connectionCredential(location, ctx.tenantId, ctx.preview);
          // Stop first. Network or persistence failures cannot leave old queued work active.
          await pauseBinding(ctx, location);
          await ensureNoUncertain(ctx, location);
          // Check other location ownership BEFORE any provider write, not after a UNIQUE violation.
          const conflict=ctx.preview ? await localSQL(`SELECT EXISTS(SELECT 1 FROM crm_locations WHERE
            location_id<>'${location}' AND tenant_id<>'${ctx.tenantId}' AND (sender=${literal(number.phone)}#>>'{}' OR account_sid=${literal(credential.account)}#>>'{}'));`)
            : await (async()=>{
              const {createServiceClient}=await import('../supabase/serviceClient');
              const {data,error}=await createServiceClient().from('crm_locations').select('location_id')
                .neq('location_id',location).neq('tenant_id',ctx.tenantId).or(`sender.eq.${number.phone},account_sid.eq.${credential.account}`).limit(1);
              if(error) throw new Error('Connection ownership could not be verified');
              return !!data?.length;
            })();
          if(conflict) throw new Error('This number or account is already assigned to another organization');
          stage='routing';
          externalWrite = true;
          const routed = await routeTwilioNumber(credential, number.sid, routingFingerprint(number), callback, requestTwilio);
          await log('succeeded');
          stage='persistence';
          const saved = await connectionRPC(ctx, 'crm_connection_setup', location,
            { account_sid: credential.account, sender: routed.phone, webhook_url: callback },
            { operator_id: body.operator_id, staff_handset: handset, approved_numbers: [...new Set([number.phone, ...recipients])],
              approval: String(body.approval).trim(), policy });
          if (saved.operator_id !== body.operator_id || !saved.paused || saved.active) {
            throw new Error('Binding readback did not match the selected operator and paused state. Keep dispatch paused and review setup.');
          }
          await syncLocationTwilio(ctx.preview, ctx.tenantId, location, credential.account, routed.phone, callback);
          await writeStored(ctx, location, { ...stored.info, state: 'routed', number_sid: routed.sid, sender: routed.phone,
            numbers: stored.info.numbers!.map(n => n.sid === routed.sid ? routed : n),
            callback_url: callback, policy, revision: stored.revision + 1, routed_at: new Date().toISOString() }, stored.encrypted_credential, stored.revision);
        } else throw new Error('Unsupported connection action');
        await log('succeeded');
      }
      const current = await readStored(location, ctx.preview);
      const pilot = ctx.preview ? await connectionRPC(ctx, 'crm_pilot_status', location) : {};
      const { gmailConnectionSummary } = await import('./gmail');
      const result: CRMConnections = { can_manage: true, operators: await connectionRPC(ctx, 'crm_connection_operators', location),
        actor_id: ctx.userId, saved_operator_id: pilot.operator_id || null,
        connection: current ? { ...current.info, revision: current.revision } : null,
        callback_url: callback, storage_ready: await vaultReady(ctx.preview), staging: ctx.preview, readiness,
        gmail: await gmailConnectionSummary(ctx,location,request),
        meta: { state: 'blocked', message: 'Real Meta page/form authorization is not available. Signed local ingestion tests are not provider retrieval.' },
        model: { state: 'blocked', message: 'Real-model authorization has not been verified. Deterministic assistant behavior is not real-model acceptance.' } };
      if (customer) {
        result.setup_ready=ctx.preview && Boolean(await localSQL(`SELECT EXISTS(SELECT 1 FROM crm_pilot_config p
          JOIN crm_locations l USING(location_id) WHERE p.location_id='${location}' AND l.tenant_id='${ctx.tenantId}'
          AND p.approval<>'' AND l.dispatch_policy->>'approval'<>'');`));
        // Do not return technical routing or internal test identities to the browser.
        result.operators=[];result.actor_id='';result.saved_operator_id=null;result.callback_url='';
        if(result.connection) {
          const c=result.connection;
          result.connection={provider:c.provider,revision:c.revision,state:c.state,account_name:c.account_name,
            account_hint:c.account_hint,sender:c.sender,number_sid:c.number_sid,checked_at:c.checked_at,
            numbers:c.numbers?.map(n=>({sid:n.sid,phone:n.phone,name:n.name,sms:n.sms,voice:n.voice,
              sms_url:'',voice_url:'',sms_method:'',voice_method:'',sms_application_sid:'',voice_application_sid:'',trunk_sid:''})),
            ...(c.policy?{policy:{...c.policy,approval:''}}:{})};
        }
        result.meta={state:'blocked',message:''};result.model={state:'blocked',message:''};
      }
      return Response.json(result, { headers: { 'Cache-Control': 'no-store','X-CRM-Reference':reference } });
    } catch (failure) {
      // Never surface raw SQL, provider bodies, auth headers, tokens or ciphertext.
      const text = failure instanceof Error ? failure.message : 'Connection could not be saved';
      // Twilio accepted the credentials but the location is bound to another account:
      // a conflict, not an authorization failure, and the user needs the real reason.
      const accountSwitch = text === ACCOUNT_SWITCH_BLOCKED;
      const category=accountSwitch?'conflict':diagnosticCategory(failure);
      await log(externalWrite?'unknown':'failed',category);
      const safe = /psql|Command failed|ERROR:|postgres|supabase/i.test(text) ? 'Connection setup could not be saved. Check release readiness; the pilot must remain paused.' : text;
      const customerError=accountSwitch?ACCOUNT_SWITCH_BLOCKED:category==='authorization'?'Account access could not be verified. Check the account credentials and reconnect.':
        category==='conflict'?'The connection changed or the number is already in use. Refresh and review your selection.':
        category==='policy'?'Review number ownership, contact hours, consent and account restrictions before continuing.':
        category==='access'?'You do not have permission to manage this location’s channels.':
        category==='uncertain'?'A previous change or send needs review. Contact support before trying again.':
        'This connection could not be confirmed. Contact support; no messages were sent by this setup action.';
      return Response.json({ error: customer?customerError:safe.slice(0, 350), reference, category, routing_review_required: externalWrite }, {
        status: /sign-in|permission|not authorized/i.test(safe) ? 403 : 409, headers: { 'Cache-Control': 'no-store' } });
    } finally {
      if(locked)await connectionLease(locked.preview,locked.location,reference,true).catch(()=>console.warn('{"event":"crm_connection_lease_release_failed"}'));
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
