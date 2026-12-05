import { timingSafeEqual } from 'node:crypto';
import { previewReady } from './local';
import { assertUUID, literal, localSQL } from './local';
import type { CRMContext } from './http';

/** Independent of customer roles; never accept a flag, a role label or a query parameter. */
export async function internalCRMRequest(request: Request, preview: boolean) {
  const supplied=request.headers.get('x-crm-operator-key') || '';
  if (!supplied) return false;
  const expected=preview && previewReady() ? await (await import('./provider')).localSigner()
    : !preview ? process.env.CRM_WORKER_SECRET : undefined;
  return !!expected && Buffer.byteLength(expected)===Buffer.byteLength(supplied) &&
    timingSafeEqual(Buffer.from(expected),Buffer.from(supplied));
}
/** Server-only fixed-operation bridge; HTTP callers must independently authenticate first. */
export async function internalChannelRPC(ctx: CRMContext,location:string,operation:'status'|'manage'|'setup',args:Record<string,unknown>={}) {
  assertUUID(location);assertUUID(ctx.tenantId);assertUUID(ctx.userId);
  if(!['owner','admin','coach'].includes(ctx.role))throw new Error('Internal channel identity not authorized');
  const parameters={p_tenant:ctx.tenantId,p_actor:ctx.userId,p_role:ctx.role,p_location:location,p_operation:operation,p_args:args};
  if(ctx.preview)return localSQL(`SELECT crm_channel_internal('${ctx.tenantId}','${ctx.userId}',${literal(ctx.role)}#>>'{}',
    '${location}','${operation}',${literal(args)});`);
  const {createServiceClient}=await import('../supabase/serviceClient');
  const {data,error}=await createServiceClient().rpc('crm_channel_internal',parameters);
  if(error)throw new Error('Internal channel operation unavailable');
  return data;
}
