'use client';
import {useReportWebVitals} from 'next/web-vitals';
import {areaFor,vitals,type Vital} from '@/lib/monitoring/areas';

const pending:Partial<Record<Vital,number>>={};
let timer:ReturnType<typeof setTimeout>|undefined;
function send(){
  clearTimeout(timer);timer=undefined;
  const nav=performance.getEntriesByType('navigation')[0];
  if(!nav)return;
  // The initial document owns these metrics even after client navigation.
  const area=areaFor(new URL(nav.name).pathname);
  if(area==='other')return;
  const body=JSON.stringify({area,values:pending});
  for(const name of vitals)delete pending[name];
  void fetch('/api/performance/vitals',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true,referrerPolicy:'no-referrer',redirect:'error'}).catch(()=>{});
}
function collect({name,value}:{name:string;value:number}){
  if(!vitals.includes(name as Vital) || !Number.isFinite(value))return;
  pending[name as Vital]=name==='CLS'?Math.round(value*10000)/10000:Math.round(value);
  if(document.visibilityState==='hidden')queueMicrotask(()=>{if(Object.keys(pending).length)send();});
  else timer??=setTimeout(send,2500);
}
export default function PortalVitals(){useReportWebVitals(collect);return null;}
