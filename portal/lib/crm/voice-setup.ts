import { voiceBody, voiceReply, voiceStaff } from "./voice-http";
import { voiceRPC, voiceError } from "./voice-store";
import { connectionCredential, applicationOrigin, syncLocationTwilio } from "./connections";
import { sealCredential, vaultReady } from "./credentialVault";
import { CallingError } from "./calling";
import type { CRMContext } from "./http";
import { checkRateLimit } from "../rateLimit";
import { setupFailureState, twilioRefusalMessage, type ProvisionTrack } from "./voice-setup-errors";

async function admin(ctx:CRMContext,location:string,action:string,data:object={}) {
  return voiceRPC(ctx.preview,"crm_voice_admin",{p_tenant:ctx.tenantId,p_actor:ctx.userId,p_role:ctx.role,
    p_location:location,p_action:action,p_data:data});
}
export async function voiceSetupHandler(request:Request) {
  let started=false;let ctx:CRMContext|undefined;let location="";
  const resources:Record<string,string>={};
  // Only a request that Twilio might have acted on blocks a retry.
  const track:ProvisionTrack={created:false,uncertain:false};
  try {
    location=new URL(request.url).searchParams.get("location_id")||"";
    ctx=await voiceStaff(request,location);
    const state=await voiceRPC(ctx,"crm_voice_snapshot",{p_location:location,p_thread:null});
    if(request.method==="GET")return voiceReply({setup:state.voice.setup});
    if(!state.voice.setup.manager)throw new CallingError("A location manager must approve voice setup.",403);
    const body=await voiceBody(request);
    if(!checkRateLimit(`crm-voice-setup:${ctx.userId}`,4,60000).allowed)throw new CallingError("Refresh setup status before trying again.",429);
    if(body.action==="disable") {
      await admin(ctx,location,"disable");
      return voiceReply({setup:(await voiceRPC(ctx,"crm_voice_snapshot",{p_location:location,p_thread:null})).voice.setup});
    }
    if(body.action!=="enable"||body.confirm!==true)throw new CallingError("Explicit provider provisioning approval is required.",400);
    if(!await vaultReady(ctx.preview))throw new CallingError("Protected credential storage is not ready. Existing calling is unchanged.",409);
    if(!Number.isSafeInteger(body.retention_days)||body.retention_days<1||body.retention_days>30||
      typeof body.disclosure!=="string"||body.disclosure.trim().length<20||body.disclosure.length>700||
      typeof body.policy_version!=="string"||!body.policy_version||body.policy_version.length>80)
      throw new CallingError("Provide the approved disclosure, policy version and 1–30 day retention.",400);
    const credential=await connectionCredential(location,ctx.tenantId,ctx.preview,true);
    const verifyApplication=async(sid:string)=>{
      if(!/^AP[a-f0-9]{32}$/i.test(sid||""))throw new CallingError("Existing voice application is unavailable.",409);
      const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${credential.account}/Applications/${sid}.json`,{
        redirect:"error",signal:AbortSignal.timeout(12000),
        headers:{Authorization:`Basic ${Buffer.from(`${credential.account}:${credential.token}`).toString("base64")}`}});
      if(!response.ok)throw new CallingError("Existing voice application could not be verified. No routing was changed.",409);
      const app=await response.json();const url=new URL(app.voice_url);
      if(app.sid!==sid||app.account_sid!==credential.account||url.protocol!=="https:"||url.username||url.password||
        url.origin!==applicationOrigin(request)||url.pathname!=="/api/crm/calls/media"||
        (url.searchParams.get("preview")==="1")!==ctx!.preview)
        throw new CallingError("Existing voice application address does not match this portal. No routing was changed.",409);
      return url.origin;
    };
    const cfg=await admin(ctx,location,"begin");started=cfg.state==="preparing";
    if(started) {
      const root=`https://api.twilio.com/2010-04-01/Accounts/${credential.account}`;
      const authHeader={Authorization:`Basic ${Buffer.from(`${credential.account}:${credential.token}`).toString("base64")}`};
      const provider=async(path:string,payload:URLSearchParams)=>{
        track.uncertain=true;
        const response=await fetch(root+path,{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
          headers:{...authHeader,"Content-Type":"application/x-www-form-urlencoded"},body:payload});
        if(response.status>=400&&response.status<500) {
          // A definite refusal: Twilio created nothing for this request.
          track.uncertain=false;
          const detail=await response.json().catch(()=>null);
          throw new CallingError(twilioRefusalMessage(response.status,detail),409,"provider_refused");
        }
        if(!response.ok)throw new Error("Provisioning not confirmed");
        const created=await response.json();
        track.uncertain=false;track.created=true;
        return created;
      };
      const callback=new URL("/api/crm/calls/media",applicationOrigin(request));
      if(ctx.preview)callback.searchParams.set("preview","1");
      if(callback.protocol!=="https:")throw new CallingError("Voice setup requires the portal HTTPS address.",409);
      const shared=cfg.application_sid?null:await existingVoiceApplication(credential, ctx, location, verifyApplication);
      const app=cfg.application_sid?{sid:cfg.application_sid}:shared?{sid:shared}:await provider("/Applications.json",
        new URLSearchParams({FriendlyName:`Clubhouse supervised calls ${location}`,VoiceUrl:callback.toString(),VoiceMethod:"POST"}));
      if(!/^AP[a-f0-9]{32}$/i.test(app.sid))throw new Error("Application not confirmed");
      resources.application_sid=app.sid;
      resources.media_origin=await verifyApplication(app.sid);
      if(cfg.key_sid&&cfg.encrypted_credentials) {
        resources.key_sid=cfg.key_sid;resources.encrypted_credentials=cfg.encrypted_credentials;
      } else {
        const key=await provider("/Keys.json",new URLSearchParams({FriendlyName:`Clubhouse browser ${location}`}));
        if(!/^SK[a-f0-9]{32}$/i.test(key.sid)||typeof key.secret!=="string")throw new Error("Key not confirmed");
        resources.key_sid=key.sid;
        resources.encrypted_credentials=await sealCredential(JSON.stringify({secret:key.secret}),
          `crm:voice:${ctx.tenantId}:${location}`,ctx.preview);
      }
      const sender=await locationSender(ctx, location);
      await admin(ctx,location,"finish",{state:"ready",...resources,account_sid:credential.account,sender,webhook_url:callback.toString()});
      await syncLocationTwilio(ctx.preview, ctx.tenantId, location, credential.account, sender, callback.toString());
    } else {
      await admin(ctx,location,"verify_origin",{media_origin:await verifyApplication(cfg.application_sid)});
      const sender=await locationSender(ctx, location);
      await syncLocationTwilio(ctx.preview, ctx.tenantId, location, credential.account, sender, null);
    }
    await admin(ctx,location,"policy",{speech_approved:body.speech_approved===true,recording_approved:body.recording_approved===true,
      real_context_approved:body.real_context_approved===true,retention_days:body.retention_days,
      disclosure:body.disclosure.trim(),policy_version:body.policy_version});
    return voiceReply({setup:(await voiceRPC(ctx,"crm_voice_snapshot",{p_location:location,p_thread:null})).voice.setup});
  } catch(error) {
    if(started&&ctx)try {await admin(ctx,location,"finish",{state:setupFailureState(track),...resources});}catch{/* Never retry provisioning. */}
    const e=voiceError(error);return voiceReply({error:e.message,code:e.code},e.status);
  }
}
async function locationSender(ctx:CRMContext, location:string): Promise<string | null> {
  if(ctx.preview) {
    const { localSQL, assertUUID } = await import("./local");
    const info=await localSQL(`SELECT COALESCE(info,'{}'::jsonb) FROM crm_channel_connections WHERE location_id='${assertUUID(location)}';`);
    const sender=info?.sender || info?.sms_sender;
    return typeof sender==="string"?sender:null;
  }
  const { createServiceClient } = await import("../supabase/serviceClient");
  const { data } = await createServiceClient().from("crm_channel_connections").select("info")
    .eq("location_id", location).eq("tenant_id", ctx.tenantId).maybeSingle();
  const info=data?.info as { sender?: string; sms_sender?: string } | null;
  return info?.sender || info?.sms_sender || null;
}
async function existingVoiceApplication(
  credential:{account:string;token:string}, ctx:CRMContext, location:string, verify:(sid:string)=>Promise<string>,
): Promise<string | null> {
  const candidates:string[]=[];
  try {
    if(ctx.preview) {
      const { localSQL, assertUUID } = await import("./local");
      const found=await localSQL(`SELECT COALESCE(jsonb_agg(application_sid),'[]'::jsonb) FROM crm_voice_config
        WHERE tenant_id='${assertUUID(ctx.tenantId)}' AND location_id<>'${assertUUID(location)}' AND state='ready' AND application_sid IS NOT NULL;`);
      if(Array.isArray(found)) candidates.push(...found.filter((sid): sid is string => typeof sid==="string"));
    } else {
      const { createServiceClient } = await import("../supabase/serviceClient");
      const { data } = await createServiceClient().from("crm_voice_config").select("application_sid")
        .eq("tenant_id", ctx.tenantId).eq("state","ready").neq("location_id", location).not("application_sid","is", null);
      for(const row of data || []) if(typeof row.application_sid==="string") candidates.push(row.application_sid);
    }
  } catch { /* The account list below is the other way to reuse an application. */ }
  try {
    const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${credential.account}/Applications.json?PageSize=50`,{
      redirect:"error", signal:AbortSignal.timeout(12000),
      headers:{Authorization:`Basic ${Buffer.from(`${credential.account}:${credential.token}`).toString("base64")}`}});
    if(response.ok) {
      const body=await response.json() as { applications?: { sid?: unknown }[] };
      for(const app of body.applications || []) if(typeof app.sid==="string") candidates.push(app.sid);
    }
  } catch { /* A new application can still be created for this location. */ }
  const seen=new Set<string>();
  for(const sid of candidates) {
    if(seen.has(sid) || !/^AP[a-f0-9]{32}$/i.test(sid)) continue;
    seen.add(sid);
    try { await verify(sid); return sid; } catch { /* Different portal address. */ }
  }
  return null;
}
