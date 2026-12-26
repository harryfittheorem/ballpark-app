// Consume Anthropic SSE without forwarding free text, thinking, tool inputs or
// unverified links. The only previewable field follows an explicit no-notice
// decision, before any tool calls in this response. A saved turn always wins.
type Block={type:string;id?:string;name?:string;input?:unknown;text?:string};
function preview(json:string){
  const prefix=json.match(/^\s*\{\s*"notice"\s*:\s*null\s*,\s*"confident"\s*:\s*true\s*,\s*"answer"\s*:\s*"/);
  if(!prefix)return;
  const partial=json.slice(prefix[0].length);
  // Stop at the closing quote. Never speculate across partial escape sequences.
  const text=partial.match(/^(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*/)?.[0];
  if(!text || text.length!==partial.length)return;
  try{return (JSON.parse('"'+text+'"') as string).replace(/[\uD800-\uDBFF]$/,'');}catch{return;}
}
export async function readModelStream(response:Response, publish:(answer:string)=>void){
  if(!response.body)throw Error('Missing response stream');
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending='',stop_reason='',json='',last='';
  const content:Block[]=[];
  try {
    for(;;){
      const {value,done}=await reader.read();
      if(done)throw Error('Interrupted response stream');
      const lines=(pending+value).split('\n');pending=lines.pop()!;
      for(const line of lines){
        if(!line.startsWith('data:'))continue;
        const event=JSON.parse(line.slice(5));
        if(event.type==='error')throw Error('Model stream failed');
        if(event.type==='message_stop')return {content,stop_reason};
        if(event.type==='message_delta')stop_reason=event.delta.stop_reason;
        if(event.type==='content_block_start'){
          content[event.index]=event.content_block;
          json='';
        }
        const block=content[event.index];
        if(event.type==='content_block_delta'){
          if(event.delta.type==='text_delta')block.text=(block.text??'')+event.delta.text;
          if(event.delta.type==='input_json_delta'){
            json+=event.delta.partial_json;
            if(block.type==='tool_use' && block.name==='final_answer' && !content.slice(0,-1).some(b=>b.type==='tool_use')){
              const text=preview(json);
              if(text && text!==last){publish(text);last=text;}
            }
          }
        }
        if(event.type==='content_block_stop' && block.type==='tool_use' && json)block.input=JSON.parse(json);
      }
    }
  } finally {await reader.cancel().catch(()=>{});}
}
