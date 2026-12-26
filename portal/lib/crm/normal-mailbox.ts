import { createHash, randomUUID } from 'node:crypto';
import type { CRMContext } from './http';
import type { GmailStatus } from './gmail-types';
import { applicationOrigin } from './connections';
import { channelReadiness, type ChannelReadiness } from './channel-readiness';
import { openCredential, sealCredential } from './credentialVault';
import { diagnosticReference, diagnosticScope, recordDiagnostic, diagnosticCategory } from './diagnostics';
import {
  exchangeGoogleCode, googleMailboxProfile, newGoogleAuthorization, revokeGoogleGrant,
  staffEmail, GoogleMailError, type GoogleMailConfig, type GoogleMailGrant,
} from './googleMail';

type Mailbox = { revision: number; epoch: string; info: { state: string; mailbox: string; checked_at?: string; revocation_confirmed?: boolean }; encrypted_grant: string | null };
type Nonce = { revision: number; epoch: string; mailbox: string; encrypted_verifier: string; correlation_id: string };
export type MailboxRPC = (ctx: CRMContext, location: string, operation: string, args?: Record<string, unknown>) => Promise<unknown>;
export type NormalMailboxOptions = {
  request?: typeof fetch;
  config?: (callback: string) => GoogleMailConfig;
  rpc?: MailboxRPC;
  readiness?: (ctx: CRMContext) => Promise<ChannelReadiness>;
  locate?: (ctx: CRMContext, stateHash: string) => Promise<string | null>;
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const scope = (ctx: CRMContext, location: string, epoch: string) => `crm:gmail:${ctx.tenantId}:${location}:${epoch}`;
const nonceScope = (ctx: CRMContext, location: string, state: string) => `crm:gmail:oauth:${ctx.tenantId}:${location}:${ctx.userId}:${state}`;
function binding(ctx: CRMContext) {
  if (!ctx.sessionId) throw new Error('Current staff session required');
  return hash(`${ctx.tenantId}:${ctx.userId}:${ctx.sessionId}`);
}
function callbackURL(request: Request) { return `${applicationOrigin(request)}/api/crm/gmail/callback`; }
function config(callback: string): GoogleMailConfig {
  const client_id = process.env.CRM_GOOGLE_CLIENT_ID || '', client_secret = process.env.CRM_GOOGLE_CLIENT_SECRET || '';
  if (!process.env.CRM_GOOGLE_PROJECT_NUMBER || !client_id.startsWith(process.env.CRM_GOOGLE_PROJECT_NUMBER + '-')) throw new GoogleMailError('configuration');
  return { client_id, client_secret, redirect_uri: callback };
}
export async function normalMailboxRPC(ctx: CRMContext, location: string, operation: string, args = {}) {
  const { createServiceClient } = await import('../supabase/serviceClient');
  const { data, error } = await createServiceClient().rpc('crm_normal_mailbox', {
    p_tenant: ctx.tenantId, p_actor: ctx.userId, p_role: ctx.dbRole ?? ctx.role,
    p_location: location, p_operation: operation, p_args: args,
  });
  if (error) throw new Error('Mailbox changed, permission expired, or secure storage is unavailable. Refresh before continuing.');
  return data;
}
async function locate(ctx: CRMContext, state: string): Promise<string | null> {
  const { createServiceClient } = await import('../supabase/serviceClient');
  const { data, error } = await createServiceClient().from('crm_google_oauth_states')
    .select('location_id').eq('id', state).eq('tenant_id', ctx.tenantId).eq('actor_id', ctx.userId)
    .eq('session_hash', binding(ctx)).gt('expires_at', new Date().toISOString()).maybeSingle();
  if (error) throw new Error('Authorization state unavailable');
  return data?.location_id || null;
}
async function permission(ctx: CRMContext, location: string) {
  if (ctx.preview || !ctx.locations.some(item => item.id === location) || !ctx.client) throw new Error('Location not authorized');
  const { data, error } = await ctx.client.rpc('crm_suite_manager', { p_location: location });
  if (error || data !== true) throw new Error('Connection manager permission required');
}
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
function publicStatus(row: Mailbox | null, readiness: ChannelReadiness): GmailStatus {
  return {
    can_manage: true, platform_ready: readiness.ready, setup_ready: readiness.ready, readiness,
    callback_url: '', revision: row?.revision || 0, mailbox: row?.info.mailbox || null,
    state: row?.info.state === 'connected' && !row.encrypted_grant ? 'authorization_required' : row?.info.state || 'disconnected',
    checked_at: row?.info.checked_at, revocation_confirmed: row?.info.revocation_confirmed,
    links: [], threads: [], messages: [], attempts: [],
  };
}
/** Normal Supabase workspace only. Connecting never reads messages, starts a
 * poller, sends mail or needs synthetic contacts/staff-rehearsal mappings. */
export function normalMailbox(options: NormalMailboxOptions = {}) {
  const rpc = options.rpc || normalMailboxRPC, requestGoogle = options.request || fetch;
  const getConfig = options.config || config;
  const ready = options.readiness || ((ctx: CRMContext) => channelReadiness(ctx, 'gmail'));
  async function handle(request: Request, ctx: CRMContext, write: boolean) {
    const reference = diagnosticReference();
    let location: string | undefined;
    try {
      if (write && (request.headers.get('origin') !== applicationOrigin(request) ||
        !request.headers.get('content-type')?.includes('application/json'))) return Response.json({ error: 'Same-origin JSON action required' }, { status: 403, headers });
      location = new URL(request.url).searchParams.get('location_id') || '';
      await permission(ctx, location);
      const readiness = await ready(ctx);
      if (readiness.oauth) {
        try { newGoogleAuthorization(getConfig(callbackURL(request))); }
        catch {
          readiness.ready=false; readiness.oauth=false;
          readiness.blockers.push('The Google application or secure callback for this portal address is invalid. Engineering must verify its configuration before authorization.');
        }
      }
      // Even before schema release, authorized managers get an honest blocker.
      if (!readiness.database) {
        if (write) return Response.json({ error: readiness.blockers.join(' '), readiness }, { status: 409, headers });
        return Response.json(publicStatus(null, readiness), { headers });
      }
      let row = await rpc(ctx, location, 'read') as Mailbox | null;
      if (!write) return Response.json(publicStatus(row, readiness), { headers });
      const raw = await request.text();
      if (raw.length > 4096) throw new Error('Mailbox request too large');
      const body = JSON.parse(raw);
      if (!Number.isInteger(body.revision) || body.revision !== (row?.revision || 0)) throw new Error('Mailbox changed. Refresh before continuing.');
      if (body.action === 'connect') {
        if (!readiness.ready) return Response.json({ error: readiness.blockers.join(' '), readiness }, { status: 409, headers });
        if (body.confirm_consent !== true) throw new Error('Approve mailbox ownership before connecting');
        const mailbox = staffEmail(body.mailbox_email), callback = callbackURL(request);
        const session = binding(ctx), authorization = newGoogleAuthorization(getConfig(callback));
        const stateHash = hash(authorization.state), epoch = randomUUID();
        // State contains no identity, grant or callback URL. PKCE stays encrypted.
        await rpc(ctx, location, 'begin', {
          revision: body.revision, epoch,
          info: { state: 'authorizing', mailbox, links: [], after: Date.now() },
          session_hash: session, state_hash: stateHash, redirect_uri: callback,
          encrypted_verifier: await sealCredential(authorization.verifier, nonceScope(ctx, location, stateHash), false),
          reference,
        });
        await recordDiagnostic(diagnosticScope(ctx, location), { channel: 'gmail', action: 'connect', stage: 'consent', outcome: 'succeeded', correlationId: reference });
        return Response.json({ authorization_url: authorization.url }, { headers });
      }
      if (!['disconnect', 'revoke'].includes(body.action) || body.confirm_disconnect !== true || !row) throw new Error('Review and confirm the current mailbox action');
      const lease = randomUUID();
      row = await rpc(ctx, location, 'disconnect', { revision: body.revision, lease }) as Mailbox;
      let revoked = false;
      try {
        if (body.action === 'revoke') {
          if (!row.encrypted_grant) throw new Error('No saved Google grant is available for revocation. Remove application access in Google if needed.');
          const grant = JSON.parse(await openCredential(row.encrypted_grant, scope(ctx, location, row.epoch), false)) as GoogleMailGrant;
          revoked = await revokeGoogleGrant(grant.refresh_token, requestGoogle);
        }
      } finally {
        await rpc(ctx, location, 'finish_disconnect', { lease, revoked });
      }
      await recordDiagnostic(diagnosticScope(ctx, location), { channel: 'gmail', action: body.action, stage: 'revocation',
        outcome: body.action === 'revoke' && !revoked ? 'unknown' : 'succeeded', correlationId: reference });
      if (body.action === 'revoke' && !revoked) throw new Error('This location is disconnected, but Google revocation is unconfirmed. Do not repeat uncertain sends.');
      return Response.json(publicStatus(await rpc(ctx, location, 'read') as Mailbox | null, readiness), { headers });
    } catch (error) {
      if (location && ctx.locations.some(item => item.id === location)) await recordDiagnostic(diagnosticScope(ctx, location), {
        channel: 'gmail', action: 'connect', stage: 'request', outcome: 'failed', category: diagnosticCategory(error), correlationId: reference,
      });
      // Fixed vocabulary only; no provider, database, code or secret input.
      const message = error instanceof GoogleMailError ? error.message
        : /permission|not authorized|session/i.test(error instanceof Error ? error.message : '') ? 'Current channel-manager permission and staff session are required.'
        : 'Mailbox action could not be confirmed. Refresh status before continuing. If revoking, this location may already be disconnected.';
      return Response.json({ error: message, reference }, { status: /permission|session/.test(message) ? 403 : 409, headers });
    }
  }
  async function callback(request: Request, ctx: CRMContext) {
    const origin = applicationOrigin(request);
    let returnLocation: string | null = null;
    const redirect = (state: string) => new Response(null, { status: 303, headers: {
      ...headers, Location: `${origin}/staff/crm?view=settings&gmail=${state}${returnLocation ? `&location_id=${encodeURIComponent(returnLocation)}` : ''}`,
    } });
    let location: string | null = null, nonce: Nonce | null = null, lease = '';
    let stage: 'consent' | 'token' | 'profile' | 'identity' | 'storage' = 'consent';
    let reference: string = diagnosticReference();
    try {
      if (ctx.preview) return redirect('authorization_failed');
      const url = new URL(request.url), state = url.searchParams.get('state') || '';
      if (!/^[a-f0-9]{64}$/.test(state)) return redirect('authorization_failed');
      const stateHash = hash(state);
      location = await (options.locate || locate)(ctx, stateHash);
      if (!location) return redirect('authorization_failed');
      await permission(ctx, location);
      returnLocation = location;
      lease = randomUUID();
      nonce = await rpc(ctx, location, 'consume', {
        state_hash: stateHash, session_hash: binding(ctx), redirect_uri: callbackURL(request), lease,
      }) as Nonce;
      reference = nonce.correlation_id;
      if (url.searchParams.has('error')) throw new Error('Consent cancelled');
      if (!(await ready(ctx)).ready) throw new Error('Platform readiness changed');
      const verifier = await openCredential(nonce.encrypted_verifier, nonceScope(ctx, location, stateHash), false);
      stage = 'token';
      const grant = await exchangeGoogleCode(getConfig(callbackURL(request)), url.searchParams.get('code') || '', verifier, requestGoogle);
      stage = 'profile';
      const profile = await googleMailboxProfile(grant.access_token, requestGoogle);
      stage = 'identity';
      if (profile.email !== nonce.mailbox) throw new Error('Mailbox identity mismatch');
      // Re-check current role and location after network calls; RPC checks again.
      await permission(ctx, location);
      stage = 'storage';
      await rpc(ctx, location, 'complete', { lease, revision: nonce.revision,
        encrypted_grant: await sealCredential(JSON.stringify(grant), scope(ctx, location, nonce.epoch), false) });
      await recordDiagnostic(diagnosticScope(ctx, location), { channel: 'gmail', action: 'oauth', stage, outcome: 'succeeded', correlationId: reference });
      return redirect('connected');
    } catch (error) {
      if (nonce && location) {
        await rpc(ctx, location, 'failed', { lease, revision: nonce.revision,
          error: stage === 'identity' ? 'The authorized mailbox did not match the expected mailbox. Start a fresh connection.'
            : stage === 'consent' ? 'Google consent was cancelled, expired or replaced. Start a fresh connection.'
            : 'Google authorization could not be completed. Check application setup and reconnect.' }).catch(() => undefined);
        await recordDiagnostic(diagnosticScope(ctx, location), { channel: 'gmail', action: 'oauth', stage, outcome: 'failed', category: diagnosticCategory(error), correlationId: reference });
      }
      return redirect('authorization_failed');
    }
  }
  return { handle, callback };
}
