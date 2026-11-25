import type { Assignment, Course, CourseCard, CourseContent, Revision } from './types';
import { assignmentById, audienceAllows, audit, courseById, dbError, manager, mutate, people, validateAssets, type TrainingContext } from './server';
import { learnerContent, requireValue, uuid, validateCourse } from './validation';
import { applyRules } from './rules';
import { sourceReviewState } from './review';

type VisibleCourse = { course: Course; content: CourseContent };
const LIST_LIMIT='Training list exceeds the current page limit. Please contact an administrator rather than using incomplete results.';

function assignmentsQuery(ctx:TrainingContext) {
  const q=ctx.db.from('training_assignments').select('*').eq('tenant_id',ctx.tenantId);
  return (ctx.canManage ? q : q.eq('user_id',ctx.userId)).limit(1000);
}
/** Rules run first so newly due enrollments appear in the same response. */
async function loadAssignments(ctx:TrainingContext): Promise<Assignment[]> {
  await applyRules(ctx);
  const {data,error}=await assignmentsQuery(ctx);
  dbError(error); requireValue((data?.length ?? 0)<1000,LIST_LIMIT,503);
  return data ?? [];
}
/** Courses the viewer may see, with the content version they are allowed to read. */
async function visibleCourses(ctx:TrainingContext,assignments:Promise<Assignment[]>): Promise<VisibleCourse[]> {
  const [coursesResult,revisionsResult]=await Promise.all([
    ctx.db.from('training_courses').select('*').eq('tenant_id',ctx.tenantId).order('updated_at',{ascending:false}).limit(1000),
    ctx.canManage ? Promise.resolve({data:[],error:null}) :
      ctx.db.from('training_revisions').select('course_id,version,content,training_courses!inner(tenant_id)').eq('training_courses.tenant_id',ctx.tenantId).limit(1000),
  ]);
  dbError(coursesResult.error); dbError(revisionsResult.error);
  requireValue((coursesResult.data?.length ?? 0)<1000,LIST_LIMIT,503);
  requireValue((revisionsResult.data?.length ?? 0)<1000,'Too many training versions to list safely',503);
  const courses=(coursesResult.data ?? []) as Course[];
  if(ctx.canManage) return courses.map(course=>({course,content:course.draft}));
  const revs=(revisionsResult.data ?? []) as unknown as Pick<Revision,'course_id'|'version'|'content'>[];
  const mine=await assignments;
  return courses.flatMap(c=>{
    if(c.editors.includes(ctx.userId)) return [{course:c,content:c.draft}];
    const r=c.published_version ? revs.find(r=>r.course_id===c.id && r.version===c.published_version) : undefined;
    if(!r || c.archived || !audienceAllows(ctx,r.content)) {
      // Only assigned revisions are disclosed when current content is restricted.
      const a=mine.find(a=>a.course_id===c.id);
      const assigned=a ? revs.find(r=>r.course_id===c.id && r.version===a.version) : undefined;
      return assigned ? [{course:{...c,editors:[]},content:learnerContent(assigned.content)}] : [];
    }
    return [{course:{...c,editors:[]},content:learnerContent(r.content)}];
  });
}
/** Trainual's "Updated October 27, 2026" as YYYY-MM-DD, falling back to the course's own timestamp. */
function updatedOn(course:Course,content:CourseContent) {
  const source=content.sourceReview?.updated ? Date.parse(`${content.sourceReview.updated} 12:00 UTC`) : NaN;
  return new Date(Number.isFinite(source) ? source : Date.parse(course.updated_at)).toISOString().slice(0,10);
}
function card({course,content}:VisibleCourse): CourseCard {
  return {...course,draft:{title:content.title,description:content.description,category:content.category,reviewDate:content.reviewDate,audience:content.audience,
    topics:new Set(content.lessons.map(l=>l.sectionId || l.section)).size,steps:content.lessons.length,reviewState:sourceReviewState(content),
    updatedOn:updatedOn(course,content)}};
}
export async function overview(ctx:TrainingContext) {
  const assignments=loadAssignments(ctx);
  const [visible,assignmentRows,pathsResult,assetsResult,team,progressResult]=await Promise.all([
    visibleCourses(ctx,assignments),
    assignments,
    ctx.db.from('training_paths').select('*').eq('tenant_id',ctx.tenantId).limit(1000),
    ctx.canManage ? ctx.db.from('training_assets').select('id,filename,mime,size,checksum,status,created_at').eq('tenant_id',ctx.tenantId).eq('status','ready').limit(1000) : Promise.resolve({data:[],error:null}),
    ctx.canManage ? people(ctx) : Promise.resolve([]),
    ctx.db.from('training_progress').select('assignment_id,training_assignments!inner(user_id,tenant_id)').eq('training_assignments.user_id',ctx.userId).eq('training_assignments.tenant_id',ctx.tenantId).limit(5000),
  ]);
  dbError(progressResult.error);
  const completedSteps:Record<string,number>={};
  for(const p of progressResult.data ?? []) completedSteps[p.assignment_id]=(completedSteps[p.assignment_id] ?? 0)+1;
  for(const result of [pathsResult,assetsResult]) { dbError(result.error); requireValue((result.data?.length ?? 0)<1000,LIST_LIMIT,503); }
  const ids=new Set(visible.map(v=>v.course.id));
  return {viewer:{id:ctx.userId,role:ctx.role,canManage:ctx.canManage},courses:visible.map(card),
    assignments:assignmentRows,people:team,
    paths:ctx.canManage ? pathsResult.data : pathsResult.data?.filter(p=>p.course_ids.every((id:string)=>ids.has(id))),
    assets:assetsResult.data,completedSteps};
}
/** Full-text search index for the library, loaded on demand to keep the overview small. */
export async function searchIndex(ctx:TrainingContext) {
  const assignments=ctx.canManage ? Promise.resolve([]) : (async()=>{const {data,error}=await assignmentsQuery(ctx);dbError(error);return data ?? [];})();
  const visible=await visibleCourses(ctx,assignments);
  return {index:visible.map(({course,content})=>({id:course.id,text:[content.title,content.description,content.category,
    ...content.lessons.flatMap(l=>[l.title,l.section,l.body,l.transcript || '',...(l.checklist || [])])].join(' ').replace(/\s+/g,' ').toLowerCase()}))};
}
export async function courseDetail(ctx:TrainingContext,id:string,assignmentId:string|null) {
  // One parallel round trip for the course, the viewer's enrollments and every revision.
  const [c,mineResult,revisionsResult,requested]=await Promise.all([
    courseById(ctx,id),
    ctx.db.from('training_assignments').select('*').eq('tenant_id',ctx.tenantId).eq('user_id',ctx.userId).eq('course_id',id).order('version',{ascending:false}),
    ctx.db.from('training_revisions').select('*').eq('course_id',id).order('version',{ascending:false}),
    assignmentId ? assignmentById(ctx,uuid(assignmentId),true) : Promise.resolve(null),
  ]);
  dbError(mineResult.error); dbError(revisionsResult.error);
  const allRevisions=(revisionsResult.data ?? []) as Revision[];
  const canEdit=ctx.canManage || c.editors.includes(ctx.userId);
  const mine=mineResult.data ?? [];
  const published=c.published_version ? allRevisions.find(r=>r.version===c.published_version) : undefined;
  const readable=canEdit || mine.length>0 || (!c.archived && !!published && audienceAllows(ctx,published.content));
  requireValue(readable,'Course not found',404);
  if(requested) requireValue(requested.course_id===id,'Enrollment belongs to another course');
  const assignment=requested ?? mine[0] ?? null;
  const versionContent=(version:number)=>{const r=allRevisions.find(r=>r.version===version);requireValue(r,'Published version not found',404);return r.content;};
  let content:CourseContent;
  if(assignment) content=versionContent(assignment.version);
  else if(canEdit) content=c.draft;
  else { requireValue(c.published_version,'Course not published',404); content=versionContent(c.published_version!); }
  const [p,a]=assignment ? await Promise.all([
    ctx.db.from('training_progress').select('*').eq('assignment_id',assignment.id),
    ctx.db.from('training_attempts').select('id,assignment_id,score,passed,created_at').eq('assignment_id',assignment.id).order('created_at'),
  ]) : [{data:[],error:null},{data:[],error:null}];
  dbError(p.error); dbError(a.error);
  return {course:canEdit ? c : {...c,draft:learnerContent(content),editors:[]},content:canEdit ? content : learnerContent(content),
    revisions:canEdit ? allRevisions : [],assignment,progress:p.data,attempts:a.data};
}
export async function listBatches(ctx:TrainingContext) {
  manager(ctx);
  const {data,error}=await ctx.db.from('training_import_batches').select('*').eq('tenant_id',ctx.tenantId).order('created_at',{ascending:false}).limit(100);
  dbError(error); return {batches:data ?? []};
}
export async function createCourse(ctx:TrainingContext,body:Record<string,unknown>) {
  manager(ctx);
  const draft=validateCourse(body.draft);
  await validateAssets(ctx,draft);
  // New subjects join the end of the training order, as in Trainual.
  const {data:last,error:lastError}=await ctx.db.from('training_courses').select('position').eq('tenant_id',ctx.tenantId).not('position','is',null).order('position',{ascending:false}).limit(1).maybeSingle();
  dbError(lastError);
  const {data,error}=await ctx.db.from('training_courses').insert({tenant_id:ctx.tenantId,created_by:ctx.userId,draft,position:(last?.position ?? 0)+1}).select('id').single();
  dbError(error); requireValue(data,'Could not create course',500); await audit(ctx,'create',data.id); return data;
}
export async function updateCourse(ctx:TrainingContext,id:string,body:Record<string,unknown>) {
  const c=await courseById(ctx,id);
  if(body.draft) {
    requireValue(ctx.canManage || c.editors.includes(ctx.userId),'You cannot edit this course',403);
    const draft=validateCourse(body.draft);
    await validateAssets(ctx,draft);
    requireValue(typeof body.updated_at==='string','The editor lost track of the latest saved version. Reload the page and make the change again.',409);
    return mutate(ctx,'save',id,{draft,updated_at:body.updated_at});
  }
  manager(ctx);
  if(body.action==='publish') {
    const draft=validateCourse(c.draft,true); await validateAssets(ctx,draft);
    return mutate(ctx,'publish',id,{updated_at:c.updated_at});
  }
  if(body.action==='duplicate') return createCourse(ctx,{draft:{...c.draft,title:(c.draft.title+' (copy)').slice(0,180)}});
  if(body.action==='editors') {
    requireValue(Array.isArray(body.editors) && body.editors.length<=100,'Choose valid editors');
    const team=await people(ctx);
    const ids=body.editors.map(uuid);
    requireValue(ids.every(id=>team.some(p=>p.id===id)),'Editors must belong to this business');
    return mutate(ctx,'editors',id,{editors:ids});
  }
  requireValue(body.action==='archive' || body.action==='restore','Unknown course action');
  return mutate(ctx,body.action,id);
}

/** Trainual's "Set training order": one order for the whole library, saved as positions 1..n. */
export async function setTrainingOrder(ctx:TrainingContext,body:Record<string,unknown>) {
  manager(ctx);
  requireValue(Array.isArray(body.courseIds) && body.courseIds.length>0 && body.courseIds.length<=1000,'Send the subjects in their new order');
  const ids=body.courseIds.map(uuid);
  requireValue(new Set(ids).size===ids.length,'Each subject can appear only once');
  const {data,error}=await ctx.db.from('training_courses').select('id').eq('tenant_id',ctx.tenantId).in('id',ids);
  dbError(error); requireValue(data?.length===ids.length,'Some subjects were not found',404);
  const results=await Promise.all(ids.map((id,i)=>ctx.db.from('training_courses').update({position:i+1}).eq('tenant_id',ctx.tenantId).eq('id',id)));
  for(const r of results) dbError(r.error);
  await audit(ctx,'reorder',ctx.tenantId,{courseIds:ids});
  return {ok:true};
}
