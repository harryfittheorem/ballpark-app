// Imported by a QA client with existing isolated test sessions. No production
// targets, credentials, question text or response contents in the report.
const reads=['connection_info','get_location_overview','get_today','get_schedule','list_families','find_members','get_failed_payments','get_revenue','get_retention_followup','report_billing','crm_overview'];
const median = a=>{const values=[...a].sort((x,y)=>x-y);return (values[Math.floor(a.length/2)]+values[Math.floor((a.length-1)/2)])/2};
export async function benchmark({read,ask,plano,frisco,questions}) {
  if(questions.length!==30) throw Error('Use the same 30 synthetic questions on both builds');
  const tools=[];
  for(const name of reads) for(const location of name==='get_location_overview'?[plano,frisco]:[plano]) {
    const samples=[];
    for(let i=0;i<4;i++) {
      const start=performance.now();
      const reply=await read(name,name==='connection_info'?{}:{location_id:location,...(name==='find_members'?{name:'Test'}:{})});
      if(reply.isError || !reply.content) throw Error('Read failed: '+name);
      samples.push({ms:performance.now()-start,bytes:new TextEncoder().encode(JSON.stringify(reply.content)).length});
    }
    tools.push({name,site:name==='connection_info'?null:location===plano?'Plano':'Frisco',samples,median:median(samples.map(s=>s.ms))});
  }
  const answers=[];
  for(const question of questions){
    const start=performance.now();let first=null;
    const answer=await ask(question,{readOnly:true,onText:text=>{if(text.trim()) first??=performance.now()-start}});
    if(!answer?.answer?.trim()||answer.actions?.length||answer.confirmations?.length) throw Error('Not an answered read-only turn');
    const ms=performance.now()-start;
    answers.push({ms,first:first??ms});
  }
  const times=answers.map(s=>s.ms).sort((a,b)=>a-b);
  return {tools,answers,median:median(times),p95:times[28],first:median(answers.map(s=>s.first))};
}

// Install at document start in a signed-in QA browser. The harness must pass
// a page-specific readiness assertion, not a skeleton or network response.
export function browserSample(isReady) {
  let ready=null, lcp=null,cls=0,interaction=null;
  const observers=[];
  const collect=(type,fn)=>{
    if(!PerformanceObserver.supportedEntryTypes.includes(type))return;
    const o=new PerformanceObserver(list=>list.getEntries().forEach(fn));
    o.observe({type,buffered:true,durationThreshold:16});observers.push(o);
  };
  collect('largest-contentful-paint',e=>lcp=e.startTime);
  collect('layout-shift',e=>{if(!e.hadRecentInput)cls+=e.value});
  collect('event',e=>{if(e.interactionId) interaction=Math.max(interaction??0,e.duration)});
  const frame=()=>{if(isReady())ready=performance.now();else raf=requestAnimationFrame(frame)};
  let raf=requestAnimationFrame(frame);
  return ()=>{
    observers.forEach(o=>o.disconnect());cancelAnimationFrame(raf);
    const nav=performance.getEntriesByType('navigation')[0];
    const resources=performance.getEntriesByType('resource');
    return {ttfb:nav.responseStart,ready,lcp,layoutShiftSum:cls,longestInteraction:interaction,
      bytes:resources.reduce((a,r)=>a+r.transferSize,nav.transferSize),rsc:resources.filter(r=>new URL(r.name).searchParams.has('_rsc')).length,
      oversized:resources.filter(r=>r.decodedBodySize>200000).map(r=>({type:r.initiatorType,bytes:r.decodedBodySize})),
      errors:resources.filter(r=>r.responseStatus>=400).length};
  };
}
