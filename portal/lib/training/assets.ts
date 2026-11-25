import { createHash, randomUUID } from 'node:crypto';
import { audienceAllows, dbError, type TrainingContext } from './server';
import { lessonAssetIds, requireValue, text } from './validation';
import type { CourseContent } from './types';
import { TRAINING_MIMES, trainingFileMime } from './formats';

const BUCKET='training-private';
const MIMES=Object.values(TRAINING_MIMES);
// The storage project caps single uploads at 50 MB; videos go to Mux instead.
const MAX_SIZE=50*1024*1024;
const MAX_VIDEO_SIZE=5*1024*1024*1024;
const MUX_API='https://api.mux.com/video/v1';
function muxAuth() {
  const id=process.env.MUX_TOKEN_ID, secret=process.env.MUX_TOKEN_SECRET;
  requireValue(id && secret,'Video hosting is not configured',503);
  return 'Basic '+Buffer.from(`${id}:${secret}`).toString('base64');
}
async function mux<T>(path:string,init?:RequestInit):Promise<T> {
  const response=await fetch(MUX_API+path,{...init,cache:'no-store',headers:{Authorization:muxAuth(),'Content-Type':'application/json'}});
  const body=await response.json().catch(()=>null);
  requireValue(response.ok && body?.data,'The video service is unavailable. Try again shortly.',503);
  return body.data as T;
}
async function requireUploader(ctx:TrainingContext) {
  if(ctx.canManage) return;
  const {data,error}=await ctx.db.from('training_courses').select('id').eq('tenant_id',ctx.tenantId).contains('editors',[ctx.userId]).limit(1);
  dbError(error); requireValue(data?.length,'Only managers or designated content editors can upload files',403);
}
/** Large videos upload straight from the browser to Mux and stream back with adaptive playback. */
export async function createVideoUpload(ctx:TrainingContext,body:Record<string,unknown>,origin:string) {
  await requireUploader(ctx);
  const filename=text(body.filename,240,true);
  const mime=trainingFileMime(filename);
  requireValue(mime?.startsWith('video/'),'Choose an MP4, MOV, M4V or WebM video');
  requireValue(typeof body.size==='number' && Number.isInteger(body.size) && body.size>0 && body.size<=MAX_VIDEO_SIZE,'Videos must be smaller than 5 GB');
  const id=randomUUID();
  const upload=await mux<{id:string;url:string}>('/uploads',{method:'POST',body:JSON.stringify({cors_origin:origin,new_asset_settings:{playback_policy:['public'],passthrough:`training:${ctx.tenantId}:${id}`}})});
  const {error}=await ctx.db.from('training_assets').insert({id,tenant_id:ctx.tenantId,uploaded_by:ctx.userId,filename,mime,size:body.size,path:`mux/${upload.id}`,provider:'mux',mux_upload_id:upload.id});
  dbError(error);
  return {id,uploadUrl:upload.url};
}
async function confirmVideo(ctx:TrainingContext,asset:{id:string;mux_upload_id:string}) {
  const upload=await mux<{status:string;asset_id?:string}>(`/uploads/${asset.mux_upload_id}`);
  requireValue(!['errored','cancelled','timed_out'].includes(upload.status),'The video upload failed. Upload it again.',409);
  if(!upload.asset_id) return {ok:false,processing:true};
  const video=await mux<{status:string;playback_ids?:{id:string;policy:string}[]}>(`/assets/${upload.asset_id}`);
  requireValue(video.status!=='errored','The video could not be processed. Try another file.',409);
  const playback=video.playback_ids?.find(p=>p.policy==='public')?.id;
  if(!playback) return {ok:false,processing:true};
  const {error}=await ctx.db.from('training_assets').update({status:'ready',mux_asset_id:upload.asset_id,mux_playback_id:playback,checksum:upload.asset_id}).eq('tenant_id',ctx.tenantId).eq('id',asset.id);
  dbError(error); return {ok:true};
}
export async function createAsset(ctx:TrainingContext,body:Record<string,unknown>) {
  await requireUploader(ctx);
  const filename=text(body.filename,240,true);
  const mime=text(body.mime,100,true);
  requireValue(MIMES.includes(mime) && trainingFileMime(filename)===mime,'Use supported PDF, text, Office, ZIP, image, MP4, MOV, WebM or MP3 files with matching extensions');
  requireValue(typeof body.size==='number' && Number.isInteger(body.size) && body.size>0 && body.size<=MAX_SIZE,'Documents and images must be 50 MB or smaller. Upload videos as videos.');
  const id=randomUUID();
  const path=`${ctx.tenantId}/${id}/${filename.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
  const {error}=await ctx.db.from('training_assets').insert({id,tenant_id:ctx.tenantId,uploaded_by:ctx.userId,filename,mime,size:body.size,path});
  dbError(error);
  const {data,error:uploadError}=await ctx.db.storage.from(BUCKET).createSignedUploadUrl(path,{upsert:false});
  requireValue(!uploadError && data,'Could not prepare private upload',503);
  return {id,path,token:data.token,signedUrl:data.signedUrl};
}
async function getAsset(ctx:TrainingContext,id:string) {
  const {data,error}=await ctx.db.from('training_assets').select('*').eq('tenant_id',ctx.tenantId).eq('id',id).maybeSingle();
  dbError(error); requireValue(data,'File not found',404); return data;
}
export async function confirmAsset(ctx:TrainingContext,id:string) {
  const asset=await getAsset(ctx,id);
  requireValue(ctx.canManage || asset.uploaded_by===ctx.userId,'You cannot confirm this upload',403);
  if(asset.status==='ready') return {ok:true};
  if(asset.provider==='mux') return confirmVideo(ctx,asset);
  const {data,error}=await ctx.db.storage.from(BUCKET).createSignedUrl(asset.path,300);
  requireValue(!error && data,'Unable to verify uploaded file',503);
  const response=await fetch(data.signedUrl,{cache:'no-store'});
  requireValue(response.ok && response.body,'Upload not found. Retry uploading before confirming.',409);
  // Hash streamed bytes rather than trusting a client-supplied checksum.
  const hash=createHash('sha256'); let size=0;
  const reader=response.body.getReader();
  try {
    while(true) {
      const {done,value}=await reader.read(); if(done)break;
      size+=value.byteLength; requireValue(size<=MAX_SIZE,'Uploaded file exceeds the size limit');
      hash.update(value);
    }
  } finally { await reader.cancel(); }
  requireValue(size===asset.size,'Uploaded file size differs from the selected file. Upload again.',409);
  const {error:update}=await ctx.db.from('training_assets').update({status:'ready',checksum:hash.digest('hex')}).eq('tenant_id',ctx.tenantId).eq('id',id);
  dbError(update); return {ok:true};
}
export async function assetUrl(ctx:TrainingContext,id:string) {
  const asset=await getAsset(ctx,id);
  requireValue(asset.status==='ready','File upload has not been verified',409);
  let allowed=ctx.canManage;
  if(!allowed) {
    // An uploader may preview their own attachment; others need a visible course
    // revision that actually references the asset (not merely the same tenant).
    allowed=asset.uploaded_by===ctx.userId;
    if(!allowed) {
      const {data:assignments,error:aError}=await ctx.db.from('training_assignments').select('course_id,version').eq('tenant_id',ctx.tenantId).eq('user_id',ctx.userId);
      dbError(aError);
      const {data:courses,error:cError}=await ctx.db.from('training_courses').select('id,published_version,editors,draft,archived').eq('tenant_id',ctx.tenantId);
      dbError(cError);
      for(const c of courses ?? []) {
        if(c.editors.includes(ctx.userId) && (c.draft as CourseContent).lessons.some(l=>lessonAssetIds(l).includes(id))) {allowed=true;break;}
        const versions=[...new Set([...(assignments ?? []).filter(a=>a.course_id===c.id).map(a=>a.version),...(!c.archived && c.published_version?[c.published_version]:[])])];
        if(!versions.length)continue;
        const {data:rs,error}=await ctx.db.from('training_revisions').select('version,content').eq('course_id',c.id).in('version',versions);
        dbError(error);
        if(rs?.some(r=>{
          const content=r.content as CourseContent;
          const assigned=assignments?.some(a=>a.course_id===c.id && a.version===r.version);
          return (assigned || r.version===c.published_version && !c.archived && audienceAllows(ctx,content)) &&
            content.lessons.some(l=>lessonAssetIds(l).includes(id));
        })) {allowed=true;break;}
      }
    }
  }
  requireValue(allowed,'File not found',404);
  if(asset.provider==='mux') return {playbackId:asset.mux_playback_id as string};
  const {data,error}=await ctx.db.storage.from(BUCKET).createSignedUrl(asset.path,600);
  requireValue(!error && data,'Unable to open private file',503); return {url:data.signedUrl};
}
