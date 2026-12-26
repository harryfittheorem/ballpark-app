// Manual only, after approval. The recipient cannot be configured; use the
// provider's delivery simulator, never a staff member or customer address.
const fs=require('node:fs');
const ts=require('typescript');
if(process.argv.length!==3 || process.argv[2]!=='--send-to-test-sink'){
  console.error('No message sent. Explicit test-sink approval required.');process.exit(2);
}
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {sendAlert}=require('../lib/monitoring/alerts.ts');
async function main(){
  const accepted=await sendAlert({reason:'cold',area:'owner'},Date.now(),true);
  if(!accepted)throw Error('The provider did not accept the test.');
  console.log('Synthetic alert accepted by provider. Checking delivery.');
  // This script receives only its own test message ID, never lists emails.
  if(!receipt)throw Error('Missing receipt.');
  for(let n=0;n<5;n++){
    await new Promise(resolve=>setTimeout(resolve,2000));
    const response=await fetch('https://api.resend.com/emails/'+receipt,{redirect:'error',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`},signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('Delivery lookup unavailable.');
    const {last_event}=await response.json();
    if(last_event==='delivered'){console.log('Test sink delivery verified.');return;}
    if(['bounced','failed','suppressed'].includes(last_event))break;
  }
  throw Error('Unconfirmed delivery.');
}
let receipt;
const transport=globalThis.fetch;
globalThis.fetch=async(url,options)=>{
  if(options.method!=='POST')return transport(url,options);
  if(url!=='https://api.resend.com/emails'||JSON.parse(options.body).to!=='delivered+clubhouse-monitor@resend.dev')throw Error('Not a synthetic alert');
  const response=await transport(url,{...options,redirect:'error'});
  if(response.ok){const {id}=await response.clone().json();if(/^[a-f0-9-]{36}$/i.test(id))receipt=id;}
  return response;
};
main().catch(()=>{console.error('Test delivery was not verified. Check provider access and delivery status before retrying.');process.exitCode=1;});
