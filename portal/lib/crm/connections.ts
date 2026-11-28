import type { CRMContext } from './http';
import type { ConnectionInfo, CRMConnections, CRMOperator } from './connection-types';
import { assertUUID, literal, localSQL } from './local';
import { openCredential, sealCredential, vaultReady } from './credentialVault';
import { inspectTwilio, routeTwilioNumber, routingFingerprint, type TwilioCredentials, type TwilioRequest } from './twilioAccount';

type StoredConnection = { revision: number; info: ConnectionInfo; encrypted_credential: string };
const scope = (tenant: string, location: string) => `crm:twilio:${tenant}:${location}`;

async function readStored(location: string, isolated: boolean): Promise<StoredConnection | null> {
  if (isolated) return localSQL(`SELECT to_jsonb(c) FROM crm_channel_connections c WHERE location_id='${assertUUID(location)}';`);
  const { createServiceClient } = await import('../supabase/serviceClient');
  const { data, error } = await createServiceClient().from('crm_channel_connections')
    .select('revision,info,encrypted_credential').eq('location_id', assertUUID(location)).maybeSingle();
  if (error) throw new Error('Connection storage is unavailable in this release target');
  return data;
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
  if (ctx.preview) return localSQL(`SELECT ${name}('${assertUUID(location)}'${name === 'crm_connection_setup' ? `,${literal(binding)},${literal(config)}` : ''});`, ctx);
  if (!ctx.client) throw new Error('Authenticated staff client required');
  const { data, error } = await ctx.client.rpc(name, { p_location: location, ...(name === 'crm_connection_setup' ? { p_binding: binding, p_config: config } : {}) });
  if (error) throw new Error('Connection permission or release setup is unavailable');
  return data;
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
      (incoming.protocol !== 'https:' || ['localhost','127.0.0.1','[::1]'].includes(incoming.hostname))) {
    return `https://${process.env.REPLIT_DEV_DOMAIN}`;
  }
  if (process.env.CRM_PUBLIC_ORIGIN && new URL(process.env.CRM_PUBLIC_ORIGIN).protocol === 'https:') return new URL(process.env.CRM_PUBLIC_ORIGIN).origin;
  return incoming.origin;
}
export function connectionHandlers(resolve: (r: Request) => Promise<CRMContext>, requestTwilio?: TwilioRequest) {
  async function handle(request: Request, write: boolean) {
    let externalWrite = false;
    try {
      if (write && (request.headers.get('origin') !== applicationOrigin(request) ||
          !request.headers.get('content-type')?.includes('application/json'))) return Response.json({ error: 'Same-origin JSON action required' }, { status: 403 });
      const ctx = await resolve(request), location = assertUUID(new URL(request.url).searchParams.get('location_id') || '');
      if (!ctx.locations.some(l => l.id === location)) return Response.json({ error: 'Location not authorized' }, { status: 403 });
      const canManage = Boolean(await connectionRPC(ctx, 'crm_suite_manager', location));
      if (!canManage) return Response.json({ error: 'Connection manager permission required' }, { status: 403 });
      const callback = connectionCallback(request, ctx.preview);
      const stored = await readStored(location, ctx.preview);
      if (write) {
        const raw = await request.text();
        if (raw.length > 12000) return Response.json({ error: 'Connection request too large' }, { status: 413 });
        const body = JSON.parse(raw);
        expectedRevision(body, stored);
        if (body.action === 'authorize') {
          if (!await vaultReady(ctx.preview)) throw new Error('Platform credential protection is unavailable');
          const credentials = { account: String(body.account_sid || '').trim(), token: String(body.auth_token || '').trim() };
          const inspected = await inspectTwilio(credentials, requestTwilio);
          if (stored?.info.sender) {
            const old = JSON.parse(await openCredential(stored.encrypted_credential, scope(ctx.tenantId, location), ctx.preview));
            if (old.account !== credentials.account) throw new Error('Reconnect the same account; changing a bound account requires a separately reviewed migration');
          }
          await pauseBinding(ctx, location);
          await ensureNoUncertain(ctx, location);
          const encrypted = await sealCredential(JSON.stringify(credentials), scope(ctx.tenantId, location), ctx.preview);
          await writeStored(ctx, location, { ...stored?.info, ...inspected, provider: 'twilio', revision: (stored?.revision || 0) + 1,
            state: 'authorized', account_hint: '…' + credentials.account.slice(-6), checked_at: new Date().toISOString() }, encrypted, stored?.revision || 0);
        } else if (body.action === 'disconnect') {
          if (!stored) throw new Error('No connection to disconnect');
          await pauseBinding(ctx, location);
          await writeStored(ctx, location, { ...stored.info, state: 'disconnected', revision: stored.revision + 1 }, stored.encrypted_credential, stored.revision);
        } else if (body.action === 'health') {
          if (!stored) throw new Error('Connect the location account first');
          const credential = await connectionCredential(location, ctx.tenantId, ctx.preview);
          let inspected;
          try { inspected = await inspectTwilio(credential, requestTwilio); }
          catch (failure) {
            await pauseBinding(ctx, location);
            await writeStored(ctx, location, { ...stored.info, state: 'authorization_error', error: 'Provider health failed; reconnect before resuming', revision: stored.revision + 1 }, stored.encrypted_credential, stored.revision);
            throw failure;
          }
          const selected = inspected.numbers.find(n => n.sid === stored.info.number_sid);
          const routed = !!selected && selected.sms_url === callback && selected.voice_url === callback &&
            selected.sms_method === 'POST' && selected.voice_method === 'POST' &&
            !selected.sms_application_sid && !selected.voice_application_sid && !selected.trunk_sid;
          if (stored.info.sender && !routed) await pauseBinding(ctx, location);
          await writeStored(ctx, location, { ...stored.info, ...inspected, state: routed ? 'routed' : 'authorized',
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
          externalWrite = true;
          const routed = await routeTwilioNumber(credential, number.sid, routingFingerprint(number), callback, requestTwilio);
          const saved = await connectionRPC(ctx, 'crm_connection_setup', location,
            { account_sid: credential.account, sender: routed.phone, webhook_url: callback },
            { operator_id: body.operator_id, staff_handset: handset, approved_numbers: [...new Set([number.phone, ...recipients])],
              approval: String(body.approval).trim(), policy });
          if (saved.operator_id !== body.operator_id || !saved.paused || saved.active) {
            throw new Error('Binding readback did not match the selected operator and paused state. Keep dispatch paused and review setup.');
          }
          await writeStored(ctx, location, { ...stored.info, state: 'routed', number_sid: routed.sid, sender: routed.phone,
            numbers: stored.info.numbers!.map(n => n.sid === routed.sid ? routed : n),
            callback_url: callback, policy, revision: stored.revision + 1, routed_at: new Date().toISOString() }, stored.encrypted_credential, stored.revision);
        } else throw new Error('Unsupported connection action');
      }
      const current = await readStored(location, ctx.preview);
      const pilot = await connectionRPC(ctx, 'crm_pilot_status', location);
      const { gmailConnectionSummary } = await import('./gmail');
      const result: CRMConnections = { can_manage: true, operators: await connectionRPC(ctx, 'crm_connection_operators', location),
        actor_id: ctx.userId, saved_operator_id: pilot.operator_id || null,
        connection: current ? { ...current.info, revision: current.revision } : null,
        callback_url: callback, storage_ready: await vaultReady(ctx.preview), staging: ctx.preview,
        gmail: await gmailConnectionSummary(ctx,location,request),
        meta: { state: 'blocked', message: 'Real Meta page/form authorization is not available. Signed local ingestion tests are not provider retrieval.' },
        model: { state: 'blocked', message: 'Real-model authorization has not been verified. Deterministic assistant behavior is not real-model acceptance.' } };
      return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
    } catch (failure) {
      // Never surface raw SQL, provider bodies, auth headers, tokens or ciphertext.
      const text = failure instanceof Error ? failure.message : 'Connection could not be saved';
      const safe = /psql|Command failed|ERROR:|postgres|supabase/i.test(text) ? 'Connection setup could not be saved. Check release readiness; the pilot must remain paused.' : text;
      return Response.json({ error: safe.slice(0, 350), routing_review_required: externalWrite }, {
        status: /sign-in|permission|not authorized/i.test(safe) ? 403 : 409, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
