import { activeOwnerScope } from '@/lib/owner/scopeStore';
import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { Assignment, Course, CourseContent, Revision, TrainingPerson, TrainingRole } from './types';
import { lessonAssetIds, requireValue, TrainingError } from './validation';

// Staff preset lookups are cached briefly per process so every training request
// does not pay an extra database round trip. Preset changes apply within 30s.
const STAFF_TTL_MS=30_000;
const staffCache=new Map<string,{value:boolean;expires:number}>();
async function staffPreset(db:ReturnType<typeof createServiceClient>,tenantId:string,userId:string) {
  const key=`${tenantId}:${userId}`;
  const hit=staffCache.get(key);
  if(hit && hit.expires>Date.now()) return hit.value;
  const {data,error}=await db.from('coaches').select('capabilities').eq('tenant_id',tenantId).eq('user_id',userId).maybeSingle();
  dbError(error);
  const value=data?.capabilities?.preset==='staff';
  if(staffCache.size>2000) staffCache.clear();
  staffCache.set(key,{value,expires:Date.now()+STAFF_TTL_MS});
  return value;
}
/** The playbook is shared by every location, so an owner of some locations learns from it but does not manage it. */
export async function trainingContext() {
  const auth = await createClient();
  // getClaims verifies the access token signature locally (cached JWKS) instead
  // of a network round trip to the auth server on every request.
  const { data, error } = await auth.auth.getClaims();
  const claims = data?.claims as Record<string, unknown> | undefined;
  requireValue(!error && claims && typeof claims.sub === 'string', 'Sign in to access training', 401);
  const role = readAppRoleClaim(claims!.app_role);
  const tenantId = typeof claims!.tenant_id === 'string' && claims!.tenant_id ? claims!.tenant_id : null;
  requireValue(tenantId && ['owner','admin','coach'].includes(role), 'Training is restricted to business team members', 403);
  const userId = claims!.sub as string;
  const db=createServiceClient();
  const isStaff = role==='coach' ? await staffPreset(db,tenantId!,userId) : false;
  return { db, tenantId: tenantId!, userId, email: typeof claims!.email === 'string' ? claims!.email : '', role:role as TrainingRole, isStaff, canManage: role === 'admin' || (role === 'owner' && !activeOwnerScope()) };
}
function readAppRoleClaim(value: unknown) {
  return value === 'owner' || value === 'admin' || value === 'coach' ? value : 'other';
}
export type TrainingContext = Awaited<ReturnType<typeof trainingContext>>;
export function audienceAllows(ctx:TrainingContext,content:CourseContent) {
  return content.audience.includes(ctx.role) || ctx.isStaff && content.audience.includes('staff');
}
export function manager(ctx: TrainingContext) {
  requireValue(ctx.canManage, 'Only owners and admins may manage training', 403);
}
export function dbError(error: {message:string;code?:string} | null) {
  if (!error) return;
  if (error.code === '42P01' || error.code === 'PGRST205') throw new TrainingError('Training storage is not installed yet. Apply the training database migration.',503);
  if (error.code === '23505') throw new TrainingError('This source item or enrollment already exists; no duplicate was created.',409);
  if (error.code === 'P0001') throw new TrainingError(friendlyRpcError(error.message),409);
  console.error('[training]',error.code,error.message);
  throw new TrainingError(`The server couldn't reach the training database just now, so this change was not saved. Wait a few seconds and try again (error code ${error.code ?? 'unknown'}).`,500);
}
const RPC_HINTS: Record<string,string> = {
  'This draft changed. Reload before saving.': 'Someone (or another tab) saved this subject after you opened it, so your latest edits were not saved. Copy any text you need, reload the page, then make the change again.',
  'This draft changed. Reload before publishing.': 'This subject was changed in another tab or by another person while you were publishing. Reload the page, check the content, then publish again.',
};
function friendlyRpcError(message:string) { return RPC_HINTS[message] ?? message; }
export async function courseById(ctx: TrainingContext,id:string): Promise<Course> {
  const {data,error} = await ctx.db.from('training_courses').select('*').eq('tenant_id',ctx.tenantId).eq('id',id).maybeSingle();
  dbError(error); requireValue(data,'Course not found',404); return data as Course;
}
export async function revision(ctx:TrainingContext,courseId:string,version:number): Promise<Revision> {
  const {data,error}=await ctx.db.from('training_revisions').select('*').eq('course_id',courseId).eq('version',version).single();
  dbError(error); requireValue(data,'Published version not found',404); return data as Revision;
}
export async function assignmentById(ctx:TrainingContext,id:string,allowManager=false): Promise<Assignment & {prerequisite_ids:string[]}> {
  const {data,error}=await ctx.db.from('training_assignments').select('*').eq('tenant_id',ctx.tenantId).eq('id',id).maybeSingle();
  dbError(error); requireValue(data && (data.user_id === ctx.userId || allowManager && ctx.canManage),'Assignment not found',404);
  return data;
}
export async function mutate(ctx:TrainingContext,action:string,id:string|null,data:unknown={}) {
  const {data:result,error}=await ctx.db.rpc('training_mutate',{p_tenant:ctx.tenantId,p_actor:ctx.userId,p_action:action,p_id:id,p_data:data});
  dbError(error); return result;
}
export async function audit(ctx:TrainingContext,action:string,id:string,detail:unknown={}) {
  const {error}=await ctx.db.from('training_audit').insert({tenant_id:ctx.tenantId,actor_id:ctx.userId,action,entity_id:id,detail}); dbError(error);
}
export async function validateAssets(ctx:TrainingContext,content:CourseContent) {
  const ids=[...new Set(content.lessons.flatMap(lessonAssetIds))];
  if (!ids.length) return;
  const {data,error}=await ctx.db.from('training_assets').select('id,mime,uploaded_by').eq('tenant_id',ctx.tenantId).eq('status','ready').in('id',ids);
  dbError(error);
  if((data?.length ?? 0)!==ids.length) {
    const found=new Set((data ?? []).map(a=>a.id));
    const missing=ids.filter(id=>!found.has(id));
    const {data:other,error:otherError}=await ctx.db.from('training_assets').select('id,status').eq('tenant_id',ctx.tenantId).in('id',missing);
    dbError(otherError);
    const named=(id:string)=>{
      for(const [i,l] of content.lessons.entries()) {
        const a=l.attachments?.find(a=>a.assetId===id);
        if(a || l.assetId===id) return `"${a?.filename ?? 'the file'}" in step ${i+1}${l.title ? ` "${l.title.slice(0,60)}"` : ''}`;
      }
      return 'an attached file';
    };
    const pending=(other ?? []).filter(a=>a.status!=='ready').map(a=>a.id);
    if(pending.length) throw new TrainingError(`${pending.map(named).join(', ')} ${pending.length===1 ? 'is' : 'are'} still uploading or processing. Wait until the upload finishes, then save again.`,409);
    throw new TrainingError(`${missing.filter(id=>!other?.some(a=>a.id===id)).map(named).join(', ')} could not be found — the upload may have failed or been deleted. Remove it from the step and upload it again.`,409);
  }
  if(!ctx.canManage) {
    const {data:editable,error:editError}=await ctx.db.from('training_courses').select('draft').eq('tenant_id',ctx.tenantId).contains('editors',[ctx.userId]);
    dbError(editError);
    const alreadyAccessible=new Set((editable ?? []).flatMap(c=>(c.draft as CourseContent).lessons.flatMap(lessonAssetIds)));
    requireValue((data ?? []).every(a=>a.uploaded_by===ctx.userId || alreadyAccessible.has(a.id)),'One of the files in this subject was uploaded by someone else. Content editors can only attach files they uploaded themselves — upload your own copy instead.',403);
  }
  for (const l of content.lessons) if(l.kind==='video' && l.assetId) requireValue(data?.find(a=>a.id===l.assetId)?.mime.startsWith('video/'),'Video lessons require a video file');
}
export async function people(ctx:TrainingContext): Promise<TrainingPerson[]> {
  manager(ctx);
  const [{data:tenant,error:tenantError},{data:coaches,error:coachesError}]=await Promise.all([
    ctx.db.from('tenants').select('slug').eq('id',ctx.tenantId).single(),
    ctx.db.from('coaches').select('user_id,capabilities').eq('tenant_id',ctx.tenantId),
  ]);
  dbError(tenantError); dbError(coachesError);
  const result:TrainingPerson[]=[];
  for (let page=1; ;page++) {
    const {data,error}=await ctx.db.auth.admin.listUsers({page,perPage:1000});
    if(error) throw new TrainingError('Unable to load team members',503);
    for (const u of data.users) {
      const meta=u.user_metadata;
      const role=meta.app_role;
      if (!['owner','admin','coach'].includes(role) || !(meta.tenant_slug===tenant?.slug || meta.tenant_id===ctx.tenantId)) continue;
      result.push({id:u.id,email:u.email ?? '',name:meta.full_name || [meta.first_name,meta.last_name].filter(Boolean).join(' ') || u.email || 'Team member',
        role,staff:coaches?.some(c=>c.user_id===u.id && c.capabilities?.preset==='staff') ?? false});
    }
    if(data.users.length<1000) break;
    requireValue(page<100,'Team directory is too large for this operation',503);
  }
  return result;
}
