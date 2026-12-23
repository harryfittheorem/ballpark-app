import type {Vital} from './areas';
import type {Alert} from './alerts';
import {traces} from '../performance';
type Metric=Vital|'origin'|'database'|'cold'|'snapshot'|'batch404'|'jobFailure'|'jobDuration';
type Sample={metric:Metric;area:string;value:number;at_ms:number};
type State={queue:Sample[];running:boolean;sent:Map<string,number>;status:string;timer?:NodeJS.Timeout};
const root=globalThis as typeof globalThis & {clubhouseMetrics?:State};
const state:State=root.clubhouseMetrics??={queue:[],running:false,sent:new Map(),status:'untested'};
export function monitorStatus(){return state.status;}
export function deployed(){return process.env.NODE_ENV==='production' && process.env.REPLIT_DEPLOYMENT==='1';}
function report(status:string){
  if(state.status!==status)console.error(JSON.stringify({event:'portal_monitor',status}));
  state.status=status;
}
export function startMonitoring(){
  if(!deployed() || state.timer)return;
  if(!process.env.PORTAL_ALERT_EMAIL)report('missing-recipient');
  state.timer=setInterval(()=>void flush(),15000);
  state.timer.unref();
}
export function record(metric:Metric,area:string,value:number){
  if(!deployed() || !Number.isFinite(value) || value<0 || value>3600000)return;
  if(state.queue.length>=2000){report('queue-full');return;}
  state.queue.push({metric,area,value,at_ms:Date.now()});
  if(metric==='batch404'||metric==='jobFailure'||state.queue.length>=500)traces.exit(()=>void flush());
}
async function flush(){
  if(state.running || !state.queue.length)return;
  state.running=true;
  const samples=state.queue.splice(0,500);
  try{
    const {createServiceClient}=await import('../supabase/serviceClient');
    const {data,error}=await createServiceClient().rpc('portal_record_metrics',{p_samples:samples}).abortSignal(AbortSignal.timeout(10000));
    if(error||!Array.isArray(data))throw Error('Monitoring unavailable');
    if(!data.length)return;
    const {sendAlert,recipientReady}=await import('./alerts');
    if(!recipientReady()){report('missing-recipient');return;}
    const now=Date.now(),bucket=Math.floor(now/900000);
    let failed=false,attempted=false;
    for(const alert of data as Alert[]){
      const key=alert.reason+':'+alert.area;
      if(state.sent.get(key)===bucket)continue;
      attempted=true;
      if(await sendAlert(alert,now).catch(()=>false))state.sent.set(key,bucket);
      else failed=true;
    }
    if(failed)report('delivery-failed');
    else if(attempted)state.status='provider-accepted';
  }catch{
    // Never replay ambiguous writes: a timeout could follow a committed batch.
    report('storage-unavailable');
  }finally{state.running=false;}
}
