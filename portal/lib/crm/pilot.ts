import { assertUUID, literal, localSQL } from './local';
import { connectionCredential } from './connections';
import { sendPilotClaim, type PilotClaim } from './pilotTransport';
import type { CRMContext } from './http';
import { diagnosticCategory, diagnosticReference, recordSystemDiagnostic } from './diagnostics';
import { internalChannelRPC } from './internal';

export async function pilotRPC(ctx: CRMContext, name: string, args: Record<string, unknown>) {
  if(name==='crm_pilot_status')return internalChannelRPC(ctx,String(args.p_location),'status');
  if(name==='crm_pilot_manage')return internalChannelRPC(ctx,String(args.p_location),'manage',{action:args.p_action,payload:args.p_payload});
  throw new Error('Unsupported pilot staff operation');
}

/** Private worker store. Never pass a browser-controlled SQL/function name. */
async function workerRPC(preview: boolean, operation: 'prepare' | 'begin' | 'finish',
  location: string, attempt?: string, result?: unknown) {
  const loc = assertUUID(location);
  if (preview) {
    if (operation === 'prepare') return localSQL(`SELECT crm_pilot_prepare('${loc}',NULL,true);`);
    const id = assertUUID(attempt!);
    if (operation === 'begin') return localSQL(`SELECT crm_pilot_begin('${id}');`);
    return localSQL(`SELECT crm_pilot_finish('${id}',${literal(result)}); SELECT true;`);
  }
  const { createServiceClient } = await import('../supabase/serviceClient');
  const args = operation === 'prepare' ? { p_location: loc, p_thread: null, p_worker: true }
    : operation === 'begin' ? { p_attempt: attempt }
    : { p_attempt: attempt, p_result: result };
  const { data, error } = await createServiceClient().rpc(`crm_pilot_${operation}`, args);
  if (error) throw new Error('Pilot worker operation unavailable');
  return data;
}

export async function drainPilotLocation(preview: boolean, location: string) {
  const loc = assertUUID(location);
  const reference=diagnosticReference();
  const log=(stage:'prepare'|'begin'|'finish',outcome:'started'|'succeeded'|'failed'|'unknown'|'blocked'|'accepted'|'rejected',evidenceId?:string,category:ReturnType<typeof diagnosticCategory>='none')=>
    recordSystemDiagnostic(preview,loc,'worker',{channel:'twilio',action:evidenceId?'dispatch':'worker',stage,outcome,category,correlationId:reference,evidenceId});
  try {
  // The encrypted per-location store replaces per-location environment edits.
  // Simulated profiles never use it accidentally: only an explicitly routed
  // connection and non-simulated claim may use real transport.
  let vaultToken: string | undefined;
  let vaultAccount: string | undefined;
  if (preview) {
    const binding = await localSQL(`SELECT jsonb_build_object('tenant',l.tenant_id,'ref',l.credential_ref,
      'routed',EXISTS(SELECT 1 FROM crm_channel_connections c WHERE c.location_id=l.location_id AND c.info->>'state'='routed'))
      FROM crm_locations l WHERE location_id='${loc}';`);
    if (binding?.ref === 'CRM_TWILIO_VAULT' && binding.routed) {
      const credentials = await connectionCredential(loc, binding.tenant, true);
      vaultToken = credentials.token; vaultAccount = credentials.account;
    }
  }
  if (!preview) {
    const { createServiceClient } = await import('../supabase/serviceClient');
    const { data: binding, error } = await createServiceClient().from('crm_locations')
      .select('credential_ref,connection,tenant_id').eq('location_id', loc).maybeSingle();
    if (!error && binding?.credential_ref === 'CRM_TWILIO_VAULT' && binding.connection === 'rehearsal') {
      const credentials = await connectionCredential(loc, binding.tenant_id, false);
      vaultToken = credentials.token; vaultAccount = credentials.account;
    }
    if (error || binding?.connection !== 'rehearsal' ||
        !/^CRM_TWILIO_[A-Z0-9_]+$/.test(binding.credential_ref || '') ||
        (!vaultToken && (!process.env[binding.credential_ref] || process.env.CRM_PROVIDER_REHEARSAL_ENABLED !== 'staff-only'))) {
      await log('prepare','blocked',undefined,'configuration');
      return { processed: 0, evidence: 'provider pending', reason: 'Approved location credential is unavailable; queue retained' };
    }
  }
  const ids: string[] = await workerRPC(preview, 'prepare', loc) || [];
  // One worker event per minute is enough for historical health; dispatch events remain per attempt.
  if(ids.length || Math.floor(Date.now()/30000)%2===0) await log('prepare','succeeded');
  let processed = 0;
  for (const id of ids) {
    // A prepared action with no request started is safe to pick up after a
    // restart. An attempting/unknown action is never returned by begin twice.
    const claim = await workerRPC(preview, 'begin', loc, id) as (PilotClaim & { simulated: boolean }) | null;
    if (!claim) continue;
    await log('begin','started',id);
    const realVaultClaim = vaultToken && claim.account_sid === vaultAccount && !claim.simulated;
    const voice=claim.kind==='call' ? await (await import('./voice-media')).dispatchVoiceClaim(preview,claim,!!realVaultClaim):null;
    const result = voice || (realVaultClaim ? await sendPilotClaim(claim, { enabled: true,
      credential: ref => ref === 'CRM_TWILIO_VAULT' ? vaultToken : undefined })
      : preview
      ? claim.simulated ? { status: 'accepted', provider_sid: `SIM-PILOT-${id}`,
        reason: claim.kind === 'sms' ? 'Simulated provider acceptance; signed delivery evidence pending'
          : 'Simulated staff bridge; no recipient answer established' }
        : { status: 'blocked', reason: 'Preview cannot use real transport; review the isolated binding' }
      : await sendPilotClaim(claim, {
        enabled: process.env.CRM_PROVIDER_REHEARSAL_ENABLED === 'staff-only',
        credential: reference => process.env[reference],
      }));
    await workerRPC(preview, 'finish', loc, id, result);
    if(voice)await (await import('./voice-store')).voiceInternal(preview,'settle_attempt',id);
    await log('finish',result.status==='unknown'?'unknown':result.status==='accepted'?'accepted':result.status==='blocked'?'blocked':'rejected',id,
      result.status==='unknown'?'uncertain':result.status==='accepted'?'none':'provider');
    processed++;
  }
  await (await import('./voice-worker')).drainVoice(preview,loc);
  return { processed, evidence: preview && !vaultToken ? 'simulated' : 'provider pending' };
  } catch(error) {
    await log('finish','failed',undefined,diagnosticCategory(error));
    throw error;
  }
}
