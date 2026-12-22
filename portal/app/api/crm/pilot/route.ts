import { ownerRoute } from '@/lib/owner/scope';
import { crmContext } from '@/lib/crm/context';
import { pilotRPC } from '@/lib/crm/pilot';
import { assertUUID } from '@/lib/crm/local';
import { connectionCredential, applicationOrigin } from '@/lib/crm/connections';
import { internalCRMRequest } from '@/lib/crm/internal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handle(req: Request, write: boolean) {
  try {
    const ctx = await crmContext(req);
    const internal=await internalCRMRequest(req,ctx.preview);
    if (write && !internal) return Response.json({error:'Internal operator access required'},{status:403});
    const location = assertUUID(new URL(req.url).searchParams.get('location_id') || '');
    if (!ctx.locations.some(item => item.id === location)) throw new Error('Location not authorized');
    let status;
    if (write) {
      if (req.headers.get('origin') && req.headers.get('origin') !== applicationOrigin(req)) {
        return Response.json({ error: 'Origin not authorized' }, { status: 403 });
      }
      const body = await req.json();
      status = await pilotRPC(ctx, 'crm_pilot_manage', {
        p_location: location, p_action: body.action, p_payload: body.payload || {},
      });
    } else status = await pilotRPC(ctx, 'crm_pilot_status', { p_location: location });
    const blockers: string[] = [];
    if (!status.configured) blockers.push('Approved operator and staff test identities required');
    if (status.configured && !status.operator_authorized) blockers.push('Existing operator role or explicit location grant is missing');
    if (status.configured && status.active && (!status.last_worker_at ||
        Date.now() - Date.parse(status.last_worker_at) > 90000)) blockers.push('Automatic worker heartbeat is missing or stale');
    if (ctx.preview && status.connection === 'rehearsal') {
      try { await connectionCredential(location, ctx.tenantId, true); }
      catch { blockers.push('Reconnect the approved location account in location setup'); }
    }
    if (!ctx.preview) {
      const { createServiceClient } = await import('@/lib/supabase/serviceClient');
      const { data: binding } = await createServiceClient().from('crm_locations')
        .select('credential_ref,webhook_url').eq('location_id', location).eq('tenant_id', ctx.tenantId).maybeSingle();
      let credentialAvailable = !!binding?.credential_ref && !!process.env[binding.credential_ref];
      if (binding?.credential_ref === 'CRM_TWILIO_VAULT') {
        try { await connectionCredential(location, ctx.tenantId, false); credentialAvailable = true; } catch { credentialAvailable = false; }
      }
      if (!credentialAvailable) blockers.push('Connect the location-owned Twilio account in location setup');
      if (!binding?.webhook_url?.startsWith('https://')) blockers.push('Approved staging callback URL is missing');
      if (binding?.credential_ref !== 'CRM_TWILIO_VAULT' && process.env.CRM_PROVIDER_REHEARSAL_ENABLED !== 'staff-only') blockers.push('Server-side staff-only rehearsal enablement is missing');
      if (!process.env.CRM_WORKER_SECRET) blockers.push('Protected staging worker authorization is missing');
    }
    if(!internal)return Response.json({pilot:{configured:!!status.configured,active:!!status.active,paused:!!status.paused}},
      {headers:{'Cache-Control':'no-store'}});
    status = { ...status, blockers, readiness: !status.configured ? 'unconfigured' : status.connection === 'missing' ? 'disconnected'
      : blockers.length ? 'blocked' : status.paused ? 'paused' : status.connection === 'simulated' ? 'simulated ready' : 'ready' };
    return Response.json({ pilot: status, actor_id: ctx.userId, role: ctx.role,
      provider_verification: 'pending' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const text = error instanceof Error ? error.message : 'Pilot request failed';
    const denied=/authorized|permission|sign-in|operator/i.test(text);
    return Response.json({ code:denied?'permission_denied':'connection_failure',
      error:denied?'You do not have access to this location’s connection.':'Connection status is unavailable. Contact support if this continues.' },
      { status: denied ? 403 : 503, headers:{'Cache-Control':'no-store'} });
  }
}
export const GET = ownerRoute((req: Request) => handle(req, false), { crm: true });
export const POST = ownerRoute((req: Request) => handle(req, true), { crm: true });
