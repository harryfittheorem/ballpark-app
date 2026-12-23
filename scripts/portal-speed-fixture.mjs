// Synthetic Supabase adapter for local production builds only. Not an RLS or origin benchmark.
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const port=Number(process.argv[2]);
assert([5192,5193].includes(port));
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const tenant=id(1), plano=id(2), frisco=id(3);
const sites=[{id:plano,tenantId:tenant,name:'Plano'},{id:frisco,tenantId:tenant,name:'Frisco'}];
const families=Array.from({length:36},(_,i)=>({id:id(100+i),parent_first_name:'Sample',parent_last_name:i%3?'Plano':'Frisco',primary_location_id:i%3?plano:frisco,kids:[{id:id(200+i),first_name:'Kid'+i,last_name:'Example'}]}));
const memberships=families.map((f,i)=>({id:id(300+i),family_id:f.id,kid_id:f.kids[0].id,kids:f.kids[0],families:f,status:'active',plan_type:'eft',plan_name:'Test',amount_cents:1000,started_at:'2026-01-01'}));
const concurrency=process.argv.includes('--concurrency');
const measured=[];
const sessions=new Map(),verified=new Set();
let preset='instructor',wide=false;
let role='super_admin', counts={}, owners=1, revoked=false;
const user=()=>({id:role==='owner'?id(4):id(5),app_metadata:{},user_metadata:{}});
const live=()=>({effectiveRole:role==='coach'?preset:role,tenantId:role==='super_admin'?null:tenant,locations:role!=='super_admin'&&!wide?sites.slice(0,1):sites,coachId:role==='coach'?id(987):null,tenantWide:wide});
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1'), q=u.searchParams, name=u.pathname.split('/').pop();
  counts[name]=(counts[name]||0)+1;
  let body=''; for await(const chunk of req) body+=chunk;
  let result=[];
  if(name==='user') {
    const actor=sessions.get(req.headers.authorization);
    if(actor) verified.add(actor.id);
    result=actor??user();
  }
  if(name==='agent_live_access') result=revoked?null:live();
  if(name==='agent_live_access_batch') result=Object.fromEntries(JSON.parse(body).p_users.map(uid=>[uid,live()]));
  if(name==='portal_record_metrics')measured.push(...JSON.parse(body).p_samples);
  if(name==='portal_metric_history')result=[{hour:'2026-12-23T01:00:00Z',area:'members',metric:'database',region:'unobserved',n:10,p50:100,p95:200,maximum:200}];
  if(name==='super_admins' && role==='super_admin')result=[{id:id(8)}];
  if(name==='tenants')result=[{name:'Test Club',id:tenant}];
  if(name==='coaches') result=[{id:id(987),capabilities:{preset},tenants:{staff_access_config:null}}];
  if(name==='staff_locations')result=[{location_id:plano}];
  if(name==='locations')result=sites.filter(site=>!q.has('id')||q.get('id').includes(site.id)).map(site=>({...site,tenant_id:tenant}));
  if(name==='agent_operations' && owners===51) {
    // Same timestamp across page boundaries exercises the secondary id key.
    const until=q.get('or')?.match(/id\.lt\.([a-f0-9-]+)/)?.[1];
    result=Array.from({length:103},(_,i)=>({id:id(1500-i),grant_id:id(500),actor_user_id:user().id,created_at:'2026-12-23T10:10:10.123456+00:00',effective_role:'owner',covered_location_ids:[plano]})).filter(o=>!until||o.id<until).slice(0,Number(q.get('limit')));
  }
  if(name==='agent_grants')result=Array.from({length:owners},(_,i)=>({id:id(500+i),user_id:i?id(600+i):user().id,tenant_id:tenant,location_ids:[plano],agent_clients:{client_name:'Fixture'},agent_tokens:[],limits:{},team_role:null}));
  if(name==='owner_member_window'){
    const {p_tenant,p_locations,p_options:o}=JSON.parse(body);
    assert.equal(p_tenant,tenant);assert.deepEqual(p_locations,[plano]);
    const rows=memberships.filter(m=>p_locations.includes(m.families.primary_location_id)&&m.families.parent_last_name.includes(o.searchQuery||''));
    result={ids:(o.exportAll?rows:rows.slice((o.page-1)*o.pageSize,o.page*o.pageSize)).map(m=>[m.id]),total:rows.length,duplicates:[],programs:['Test'],counts:{all:24,active:24,at_risk:24,totalActiveMrr:240,paused:0,cancelled:0,pending:0,card_expiring:0}};
  }
  if(name==='families'||name==='kids'||name==='memberships'){
    let rows=families.filter(f=>[...q].every(([key,val])=>!key.endsWith('primary_location_id')||val.includes(f.primary_location_id)));
    for(const or of q.getAll('or')){
      const term=or.match(/ilike\.\*([^*]+)\*/)?.[1];if(term) rows=rows.filter(f=>[f.parent_last_name,f.parent_first_name,f.kids[0].first_name].some(n=>n.includes(term)));
    }
    result=name==='memberships'?memberships.filter(m=>rows.includes(m.families)&&(!q.has('id')||q.get('id').includes(m.id))):name==='kids'?rows.flatMap(f=>f.kids.map(k=>({...k,family_id:f.id}))):rows;
    const start=Number(q.get('offset')); result=result.slice(start,start+Number(q.get('limit')??1000));
  }
  if(req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(result)) result=result[0]??null;
  await new Promise(resolve=>setTimeout(resolve,20));
  res.writeHead(200,{'content-type':'application/json','content-range':`0-0/${result?.length??1}`});res.end(JSON.stringify(result));
});
server.listen(5198,'127.0.0.1');await once(server,'listening');
const base=`http://127.0.0.1:${port}`;
function cookie(actor=user()){
  const session={user:actor,access_token:'fixture.'+Buffer.from(JSON.stringify({sub:actor.id,app_role:role,tenant_id:tenant,exp:2e9})).toString('base64url')+'.fixture',expires_at:2e9,refresh_token:'fixture'};
  if(concurrency)sessions.set('Bearer '+session.access_token,actor);
  return 'sb-127-auth-token=base64-'+Buffer.from(JSON.stringify(session)).toString('base64url');
}
const request=(path,body)=>fetch(base+path,{redirect:'manual',headers:{cookie:cookie(),'Content-Type':'application/json',Accept:path.startsWith('/api/')?'application/json':'text/html'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
async function burst(size){
  verified.clear();counts={};
  const durations=await Promise.all(Array.from({length:size},async(_,i)=>{
    const actor={...user(),id:id(9000+i)};
    const start=performance.now();
    const res=await fetch(base+'/api/owner/families?limit=5',{redirect:'error',signal:AbortSignal.timeout(15000),headers:{cookie:cookie(actor)}});
    assert.equal(res.status,200);
    const rows=await res.json();
    assert.equal(rows.length,5);assert(rows.every(r=>r.parentName==='Sample Plano'));
    return Math.round(performance.now()-start);
  }));
  // Before proceeding beyond a single request, prove this portal actually
  // used the test adapter for identity, live access AND scoped family reads.
  assert.equal(verified.size,size);assert.equal(counts.agent_live_access,size);assert.equal(counts.families,size);
  durations.sort((a,b)=>a-b);
  console.log('loopback synthetic sessions',size,'completion ms p50',durations[Math.ceil(size*.5)-1],'p95',durations[Math.ceil(size*.95)-1]);
}
try {
 if(process.argv.includes('--monitor')){
   assert.equal(port,5193);
   role='owner';
   const values={TTFB:381,LCP:1182,INP:73,CLS:0.017};
   const data={area:'members',values};
   async function post(body,expected,site='same-origin',signed=true){
     const res=await fetch(base+'/api/performance/vitals',{method:'POST',redirect:'error',
       headers:{'Content-Type':'application/json','Sec-Fetch-Site':site,...(signed?{cookie:cookie()}:{})},body:JSON.stringify(body)});
     assert.equal(res.status,expected);assert.match(res.headers.get('cache-control'),/no-store/);
   }
   await post(data,204);
   await post({...data,user:'fixture'},400);
   await post({...data,area:'/owner/members/fixture'},400);
   await post({...data,values:{LCP:-1}},400);
   await post({...data,area:'x'.repeat(513)},413);
   await post(data,403,'cross-site');
   await post(data,401,'same-origin',false);
   revoked=true;await post(data,403);revoked=false;
   const history=()=>request('/api/hq/timings?hourly=1');
   assert.equal((await history()).status,403);
   role='super_admin';
   const res=await history();assert.equal(res.status,200);
   assert.equal((await res.json()).delivery,'missing-recipient');
   revoked=true;assert.equal((await history()).status,403);assert.equal(counts.portal_metric_history,1);
   for(let i=0;i<40&&!measured.some(s=>s.metric==='LCP');i++)await new Promise(r=>setTimeout(r,500));
   const received=measured.filter(s=>Object.hasOwn(values,s.metric));
   assert.equal(received.length,4);
   for(const s of received){
     assert.equal(s.area,'members');assert.equal(s.value,values[s.metric]);
     assert.deepEqual(Object.keys(s).sort(),['area','at_ms','metric','value']);
   }
   assert.equal(new Set(received.map(s=>s.metric)).size,4);
   console.log('Four sanitized vitals flushed once. Invalid, cross-site, signed-out and revoked samples rejected. HQ history authorization passed.');
 }else if(concurrency){
   assert.equal(port,5193);assert.equal(process.argv.length,4);
   role='owner';for(const size of [1,10,25,50])await burst(size);
 }else{
 for(const path of ['/hq/agents','/owner/agents','/owner/dashboard','/owner/members','/owner/schedule','/owner/payments','/owner/crm','/hq/agents','/api/owner/families']){
  const runs=[];
  for(let i=0;i<5;i++){
    counts={};const start=performance.now(); const res=await request(path);const headers=Math.round(performance.now()-start);
    const html=await res.text();const end=Math.round(performance.now()-start);
    runs.push([headers,end]);
    if(i===4) console.log(role,path,res.status,Buffer.byteLength(html),/"digest":"[0-9]+"|NEXT_HTTP_ERROR_FALLBACK/.test(html),counts.user??0,counts.agent_live_access??0,JSON.stringify(runs),res.headers.get('server-timing'));
  }
  role='owner';
 }
 for(owners of [1,9,50]) {counts={};const r=await request('/api/agents/tokens');await r.text();console.log('agents',owners,r.status,Object.values(counts).reduce((a,b)=>a+b,0),counts.agent_live_access_batch??0);}
 if(port===5193){
  if(process.argv.includes('--timings')){
    const mcp=await request('/api/mcp',{jsonrpc:'2.0',id:1,method:'initialize'});
    assert.equal(mcp.status,200);
    assert.equal((await mcp.json()).result.serverInfo.name,'clubhouse-portal');
    console.log('owner MCP initialize',mcp.headers.get('server-timing'));
    const readTimes=[];
    for(const name of ['list_features','get_today','get_schedule','find_members']){
      const times=[];
      for(let n=0;n<5;n++){
        const start=performance.now();
        const res=await request('/api/mcp',{jsonrpc:'2.0',id:n+1,method:'tools/call',params:{name,arguments:name==='find_members'?{name:'Sample'}:{}}});
        const reply=await res.json();
        assert.equal(res.status,200);assert.equal(reply.result?.isError,false,name);
        assert.ok(reply.result.content.length>0);
        times.push(Math.round(performance.now()-start));
      }
      console.log('synthetic cookie MCP',name,times);readTimes.push(...times);
    }
    readTimes.sort((a,b)=>a-b);
    console.log('cookie MCP n=20 median/p95/max ms',(readTimes[9]+readTimes[10])/2,readTimes[18],readTimes[19]);
    assert.equal((await request('/api/hq/timings')).status,403);
    assert.equal((await request('/api/hq/timings?hourly=1')).status,403);
    role='super_admin';
    const hourly=await request('/api/hq/timings?hourly=1');
    assert.equal(hourly.status,200);assert.equal((await hourly.json()).hours[0].n,10);
    const timing=await request('/api/hq/timings');
    assert.equal(timing.status,200);
    assert.match(timing.headers.get('cache-control'),/no-store/);
    const {samples}=await timing.json();
    for(const path of ['/hq/agents','/owner/agents','/api/owner/families','/api/mcp']){
      const sample=samples.find(s=>s.route===path && s.status===200);
      assert.equal(sample.kind,path.startsWith('/api/')?'api':'document');
      assert.match(sample.serverTiming,/auth;dur=.*live;dur=.*db;dur=.*queries.*total;dur=/);
    }
    revoked=true;
    assert.equal((await request('/api/hq/timings')).status,403);
    assert.equal((await request('/api/hq/timings?hourly=1')).status,403);
    assert.equal(counts.portal_metric_history,1);
    revoked=false;
    role='owner';
    console.log('HQ timing fallback and owner denial passed');
  }
  const read=async(path,body)=>{const res=await request(path,body);assert.equal(res.status,200);return res.json()};
  const seen=new Set();
  for(let offset=0;offset<30;offset+=5){const rows=await read('/api/owner/families?limit=5&offset='+offset);assert(rows.length<=5);for(const row of rows){assert.equal(row.parentName,'Sample Plano');seen.add(row.familyId);}}
  assert.equal(seen.size,24);assert.equal((await read('/api/owner/families?search=Frisco')).length,0);assert.equal((await read('/api/owner/families?search=Kid13')).length,1);
  const directory=body=>read('/api/owner/members/directory',body);
  const ids=[];for(const page of [1,2,3]){const data=await directory({page});assert.equal(data.total,24);assert(data.members.length<=10);for(const m of data.members){assert.equal(m.parent,'Sample Plano');ids.push(m.id);}}
  assert.equal(new Set(ids).size,24);assert.deepEqual((await directory({exportAll:true})).members.map(m=>m.id),ids);assert.equal((await directory({searchQuery:'Frisco'})).total,0);
  assert.equal((await read('/api/owner/families?search=Kid12')).length,0);
  for(const [name,expected] of [['Frisco',0],['Kid12',0],['Kid13',1],['Plano',15]]){
    const reply=await read('/api/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'find_members',arguments:{name}}});
    assert.equal(reply.result.isError,false);
    const {matches}=reply.result.structuredContent;
    assert.equal(matches.length,expected,name);
    for(const match of matches)assert.equal(match.parent,'Sample Plano');
  }
  console.log('MCP find_members: allowed and excluded parent and child checks passed');
  execFileSync(process.execPath,[fileURLToPath(new URL('../portal/scripts/check-member-export.cjs',import.meta.url))],{
    input:JSON.stringify({initial:await directory({page:1}),all:await directory({exportAll:true})}),
    env:{NODE_ENV:'test',PATH:process.env.PATH},stdio:['pipe','inherit','inherit'],timeout:20000,
  });
  owners=51;
  const activity=[];let cursor='';
  for(const expected of [50,50,3]){
    const page=await read('/api/agents/tokens?before='+encodeURIComponent(cursor));
    assert.equal(page.operations.length,expected);
    activity.push(...page.operations.map(o=>o.id));cursor=page.next;
  }
  assert.equal(cursor,null);assert.equal(new Set(activity).size,103);
  console.log('fixture scope, pagination, activity and export passed');
  for(const [actor,path] of [['plano','/owner/calendar'],['wide','/owner/dashboard'],['admin','/admin/calendar'],['staff','/staff/crm'],['instructor','/coach/inbox']]){
    counts={};wide=actor==='wide';preset=actor==='staff'?'staff':'instructor';role=['staff','instructor'].includes(actor)?'coach':actor==='admin'?'admin':'owner';
    const response=await request(path);const html=await response.text();
    console.log('synthetic',actor,path,response.status,'auth',counts.user,'live',counts.agent_live_access??0);
    assert.equal(response.status,200);assert.doesNotMatch(html.match(/"digest":"[0-9]+"|NEXT_HTTP_ERROR_FALLBACK/)?.[0]??'',/./);
    assert.equal(counts.user,1);assert.ok((counts.agent_live_access??0)<=1);
  }
 }
 }
}finally{server.close();}
