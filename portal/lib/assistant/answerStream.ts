export type Progress = {tool:string} | {answer:string};
export type Notify = (event:Progress)=>void;

// Open only after the history/version check. Disconnecting cannot cancel a
// committed turn or trigger a replay. The last frame has the original response.
export function answerStream(run:(notify:Notify)=>Promise<Response>, started=performance.now()) {
  let firstTextMs:number|null=null;
  let closed=false;
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    cancel(){ closed=true; },
    async start(controller){
      const emit=(event:object)=>{
        if(!closed) controller.enqueue(encoder.encode(JSON.stringify(event)+'\n'));
      };
      try {
        emit({accepted:true});
        const result = await run(event=>{
          if('answer' in event && firstTextMs===null) firstTextMs=Math.round(performance.now()-started);
          emit(event);
        });
        const data=await result.json();
        const turn=data?.turns?.at?.(-1)?.result ?? data;
        const answered=result.ok && turn?.confident===true && !!turn?.answer && !turn?.notices?.length && !turn?.confirmations?.length && !turn?.needs?.length;
        emit({status:result.status, data});
        if(typeof window==='undefined' && process.env.NODE_ENV==='production')
          console.info(JSON.stringify({event:'portal_answer',answered,firstTextMs,totalMs:Math.round(performance.now()-started),disconnected:closed}));
      } finally { if(!closed) controller.close(); }
    },
  });
  return new Response(body,{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
}

export async function readAnswer(response:Response, notify:(event:Progress|{accepted:true})=>void) {
  if (!response.headers?.get('content-type')?.includes('application/x-ndjson') || !response.body) return response;
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  for (;;) {
    const {done,value}=await reader.read();
    if(done) throw Error('Interrupted answer');
    const lines=(buffer+value).split('\n');buffer=lines.pop()!;
    for(const line of lines){
      const frame=JSON.parse(line);
      if('status' in frame) return Response.json(frame.data,{status:frame.status});
      notify(frame);
    }
  }
}
