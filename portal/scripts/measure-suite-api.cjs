// Loopback measurement of GET /api/crm/suite against the private perf1038 profile
// (run through scripts/check-suite-snapshot.sh). Real suite handler and
// supabase-js; a stand-in PostgREST runs the function through psql. Excludes
// sign-in, location scope, TLS and network distance.
const fs=require('node:fs'),http=require('node:http'),zlib=require('node:zlib'),assert=require('node:assert/strict');
const {execFile}=require('node:child_process');
const ts=require('typescript');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
const {createClient}=require('@supabase/supabase-js');
const L='20000000-0000-0000-0000-000000000001';
const claims='{"sub":"90000000-0000-0000-0000-000000000010","tenant_id":"10000000-0000-0000-0000-000000000001","app_role":"coach","role":"authenticated"}';

const query=fn=>new Promise((resolve,reject)=>execFile('psql',['-XqAt','-h','/tmp/crm-perf1038-pg','-p','15439','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',`SET request.jwt.claims='${claims}'`,'-c',`SELECT ${fn}('${L}')`],{maxBuffer:64*1024*1024},(e,out)=>e?reject(e):resolve(out)));
const listen=handler=>new Promise(r=>{const s=http.createServer(handler);s.listen(0,'127.0.0.1',()=>r(s));});
const median=v=>[...v].sort((a,b)=>a-b)[Math.floor(v.length/2)];

async function run(label,installed){
 delete require.cache[require.resolve('../lib/crm/suite.ts')];
 const {suiteHandlers}=require('../lib/crm/suite.ts');
 let db=[];
 const rest=await listen(async(req,res)=>{
  const fn=req.url.split('/').pop();req.resume();
  if(fn==='crm_suite_snapshot_json'&&!installed){res.writeHead(404,{'content-type':'application/json'});return res.end('{"code":"PGRST202","message":"missing"}');}
  const t=performance.now(),body=await query(fn);db.push(performance.now()-t);
  res.writeHead(200,{'content-type':'application/json'});res.end(body);
 });
 const client=createClient(`http://127.0.0.1:${rest.address().port}`,'synthetic',{auth:{persistSession:false},realtime:{transport:class{}}});
 const handlers=suiteHandlers(async()=>({preview:false,userId:'90000000-0000-0000-0000-000000000010',role:'owner',tenantId:'t',locations:[{id:L,name:'x'}],client}));
 const api=await listen(async(req,res)=>{const r=await handlers.GET(new Request(`http://127.0.0.1${req.url}`));res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));});
 const total=[];let body;
 for(let i=0;i<17;i++){
  const t=performance.now(),r=await fetch(`http://127.0.0.1:${api.address().port}/api/crm/suite?location_id=${L}`);
  body=await r.text();assert.equal(r.status,200,body.slice(0,200));
  if(i>=2)total.push(performance.now()-t);
 }
 rest.close();api.close();
 const gz=[];let size=0;for(let i=0;i<5;i++){const t=performance.now();size=zlib.gzipSync(body).length;gz.push(performance.now()-t);}
 console.log(`${label}: n=15 end-to-end median ${median(total).toFixed(0)} ms, max ${Math.max(...total).toFixed(0)} ms; of which stand-in database ${median(db.slice(2)).toFixed(0)} ms; ${body.length} bytes (${size} gzip, ${median(gz).toFixed(0)} ms to compress, not included)`);
 const parsed=JSON.parse(body);delete parsed.suite.generated_at;
 // Queue age is measured from now(); the SQL check compares it within one transaction.
 for(const r of parsed.suite.reports)if(r.key==='queue_age')delete r.value;
 return parsed;
}
(async()=>{
 const before=await run('API before (jsonb function)',false);
 const after=await run('API after (json function)',true);
 assert.deepStrictEqual(after,before);
 console.log('API payload parity: identical apart from clock-derived values');
})().catch(e=>{console.error(e.message);process.exit(1);});
