import type {Vital} from './areas';
import type {Alert} from './alerts';
import {traces} from '../performance';
type Metric=Vital|'origin'|'database'|'cold'|'snapshot'|'batch404'|'jobFailure'|'jobDuration';
type Sample={metric:Metric;area:string;value:number;at_ms:number};
type Health={storage:'untested'|'healthy'|'recovered'|'storage-unavailable'|'queue-full';delivery:'untested'|'provider-accepted'|'delivery-failed'|'missing-recipient'};
// Fixed names only: logs never carry error text, samples or recipients.
type Stage='capacity'|'connect'|'write'|'response'|'recipient'|'send';
type State={queue:Sample[];running:boolean;sent:Map<string,number>;health:Health;timer?:NodeJS.Timeout};
const root=globalThis as typeof globalThis & {clubhouseMetrics?:State};
const state:State=root.clubhouseMetrics??={queue:[],running:false,sent:new Map(),health:{storage:'untested',delivery:'untested'}};
export function monitorStatus():Health{return {...state.health};}
export function deployed(){return process.env.NODE_ENV==='production' && process.env.REPLIT_DEPLOYMENT==='1';}
function report<K extends keyof Health>(kind:K,status:Health[K],stage?:Stage){
  if(state.health[kind]!==status)console.error(JSON.stringify({event:'portal_monitor',kind,status,stage}));
  state.health[kind]=status;
}
export function startMonitoring(){
  if(!deployed() || state.timer)return;
  if(!process.env.PORTAL_ALERT_EMAIL)report('delivery','missing-recipient','recipient');
  state.timer=setInterval(()=>void flush(),15000);
  state.timer.unref();
}
export function record(metric:Metric,area:string,value:number){
  if(!deployed() || !Number.isFinite(value) || value<0 || value>3600000)return;
  if(state.queue.length>=2000){report('storage','queue-full','capacity');return;}
  state.queue.push({metric,area,value,at_ms:Date.now()});
  if(metric==='batch404'||metric==='jobFailure'||state.queue.length>=500)traces.exit(()=>void flush());
}
async function flush(){
  if(state.running || !state.queue.length)return;
  state.running=true;
  const samples=state.queue.splice(0,500);
  let stage:Stage='connect';
  let data:Alert[];
  try{
    const {createServiceClient}=await import('../supabase/serviceClient');
    const client=createServiceClient();
    stage='write';
    const result=await client.rpc('portal_record_metrics',{p_samples:samples}).abortSignal(AbortSignal.timeout(10000));
    if(result.error)throw Error('Monitoring unavailable');
    stage='response';
    if(!Array.isArray(result.data))throw Error('Monitoring unavailable');
    data=result.data as Alert[];
    const failedBefore=!['untested','healthy'].includes(state.health.storage);
    if(failedBefore)report('storage','recovered');
    else state.health.storage='healthy';
  }catch{
    // Never replay ambiguous writes: a timeout could follow a committed batch.
    report('storage','storage-unavailable',stage);
    state.running=false;
    return;
  }
  try{
    if(!data.length)return;
    const {sendAlert,recipientReady}=await import('./alerts');
    if(!recipientReady()){report('delivery','missing-recipient','recipient');return;}
    const now=Date.now(),bucket=Math.floor(now/900000);
    let failed=false,attempted=false;
    for(const alert of data){
      const key=alert.reason+':'+alert.area;
      if(state.sent.get(key)===bucket)continue;
      attempted=true;
      if(await sendAlert(alert,now).catch(()=>false))state.sent.set(key,bucket);
      else failed=true;
    }
    if(failed)report('delivery','delivery-failed','send');
    else if(attempted)state.health.delivery='provider-accepted';
  }catch{
    report('delivery','delivery-failed','send');
  }finally{state.running=false;}
}
