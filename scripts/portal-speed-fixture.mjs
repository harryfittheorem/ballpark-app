// Synthetic Supabase adapter for local production builds only. Not an RLS or origin benchmark.
import http from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const port=Number(process.argv[2]);
assert([5192,5193].includes(port));
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const tenant=id(1), plano=id(2), frisco=id(3);
const sites=[{id:plano,tenantId:tenant,name:'Plano'},{id:frisco,tenantId:tenant,name:'Frisco'}];
const families=Array.from({length:36},(_,i)=>({id:id(100+i),parent_first_name:'Sample',parent_last_name:i%3?'Plano':'Frisco',primary_location_id:i%3?plano:frisco,kids:[{id:id(200+i),first_name:'Kid'+i,last_name:'Example'}]}));
const memberships=families.map((f,i)=>({id:id(300+i),family_id:f.id,kid_id:f.kids[0].id,kids:f.kids[0],families:f,status:'active',plan_type:'eft',plan_name:'Test',amount_cents:1000,started_at:'2026-01-01'}));
let role='super_admin', counts={}, owners=1;
const user=()=>({id:role==='owner'?id(4):id(5),app_metadata:{},user_metadata:{}});
const live=()=>({effectiveRole:role,tenantId:role==='owner'?tenant:null,locations:role==='owner'?sites.slice(0,1):sites,coachId:null,tenantWide:false});
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1'), q=u.searchParams, name=u.pathname.split('/').pop();
  counts[name]=(counts[name]||0)+1;
  let body=''; for await(const chunk of req) body+=chunk;
  let result=[];
  if(name==='user') result=user();
  if(name==='agent_live_access') result=live();
  if(name==='agent_live_access_batch') result=Object.fromEntries(JSON.parse(body).p_users.map(uid=>[uid,live()]));
  if(name==='super_admins' && role==='super_admin')result=[{id:id(8)}];
  if(name==='tenants')result=[{name:'Test Club',id:tenant}];
  if(name==='locations')result=sites.map(site=>({...site,tenant_id:tenant}));
  if(name==='agent_operations' && owners===51) {
    // Same timestamp across page boundaries exercises the secondary id key.
    const until=q.get('or')?.match(/id\.lt\.([a-f0-9-]+)/)?.[1];
    result=Array.from({length:103},(_,i)=>({id:id(1500-i),grant_id:id(500),actor_user_id:user().id,created_at:'2026-12-23T10:10:10.123456+00:00',effective_role:'owner',covered_location_ids:[plano]})).filter(o=>!until||o.id<until).slice(0,Number(q.get('limit')));
  }
  if(name==='agent_grants')result=Array.from({length:owners},(_,i)=>({id:id(500+i),user_id:i?id(600+i):user().id,tenant_id:tenant,location_ids:[plano],agent_clients:{client_name:'Fixture'},agent_tokens:[],limits:{},team_role:null}));
  if(name==='families'||name==='kids'||name==='memberships'){
    let rows=families.filter(f=>[...q].every(([key,val])=>!key.endsWith('primary_location_id')||val.includes(f.primary_location_id)));
    for(const or of q.getAll('or')){
      const term=or.match(/ilike\.\*([^*]+)\*/)?.[1];if(term) rows=rows.filter(f=>[f.parent_last_name,f.parent_first_name,f.kids[0].first_name].some(n=>n.includes(term)));
    }
    result=name==='memberships'?memberships.filter(m=>rows.includes(m.families)):name==='kids'?rows.flatMap(f=>f.kids.map(k=>({...k,family_id:f.id}))):rows;
    const start=Number(q.get('offset')); result=result.slice(start,start+Number(q.get('limit')??1000));
  }
  if(req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(result)) result=result[0]??null;
  await new Promise(resolve=>setTimeout(resolve,20));
  res.writeHead(200,{'content-type':'application/json','content-range':`0-0/${result?.length??1}`});res.end(JSON.stringify(result));
});
server.listen(5198,'127.0.0.1');await once(server,'listening');
const base=`http://127.0.0.1:${port}`;
function cookie(){
  const session={user:user(),access_token:'fixture.'+Buffer.from(JSON.stringify({sub:user().id,app_role:role,tenant_id:tenant,exp:2e9})).toString('base64url')+'.fixture',expires_at:2e9,refresh_token:'fixture'};
  return 'sb-127-auth-token=base64-'+Buffer.from(JSON.stringify(session)).toString('base64url');
}
const request=(path,body)=>fetch(base+path,{redirect:'manual',headers:{cookie:cookie(),'Content-Type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
try {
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
  const read=async(path,body)=>{const res=await request(path,body);assert.equal(res.status,200);return res.json()};
  const seen=new Set();
  for(let offset=0;offset<30;offset+=5){const rows=await read('/api/owner/families?limit=5&offset='+offset);assert(rows.length<=5);for(const row of rows){assert.equal(row.parentName,'Sample Plano');seen.add(row.familyId);}}
  assert.equal(seen.size,24);assert.equal((await read('/api/owner/families?search=Frisco')).length,0);assert.equal((await read('/api/owner/families?search=Kid13')).length,1);
  const directory=body=>read('/api/owner/members/directory',body);
  const ids=[];for(const page of [1,2,3]){const data=await directory({page});assert.equal(data.total,24);assert(data.members.length<=10);for(const m of data.members){assert.equal(m.parent,'Sample Plano');ids.push(m.id);}}
  assert.equal(new Set(ids).size,24);assert.deepEqual((await directory({exportAll:true})).members.map(m=>m.id),ids);assert.equal((await directory({searchQuery:'Frisco'})).total,0);
  owners=51;
  const activity=[];let cursor='';
  for(const expected of [50,50,3]){
    const page=await read('/api/agents/tokens?before='+encodeURIComponent(cursor));
    assert.equal(page.operations.length,expected);
    activity.push(...page.operations.map(o=>o.id));cursor=page.next;
  }
  assert.equal(cursor,null);assert.equal(new Set(activity).size,103);
  console.log('fixture scope, pagination, activity and export passed');
 }
}finally{server.close();}
