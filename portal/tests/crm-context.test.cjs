const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const path = require('node:path');
const USER='90000000-0000-0000-0000-000000000004';
const LOCATION='21000000-0000-0000-0000-000000000001';
const OTHER='21000000-0000-0000-0000-000000000002';
const FOREIGN='21000000-0000-0000-0000-000000000099';
const TENANT='11000000-0000-0000-0000-000000000001';
const FOREIGN_TENANT='11000000-0000-0000-0000-000000000099';
const encode=value=>`convert_from(decode('${Buffer.from(JSON.stringify(value)).toString('hex')}','hex'),'UTF8')::jsonb`;
function harness(options={}) {
  const state={role:'admin',grant:LOCATION,scope:{location_id:LOCATION,operator_id:USER},...options};
  const sql=[];
  const client={
    auth:{getUser:async()=>({data:{user:{id:USER}},error:state.authError||null}),
      getSession:async()=>({data:{session:{}}})},
    from(table) {
      const conditions=[];
      const query={
        select(){return this;},eq(key,value){conditions.push(row=>row[key]===value);return this;},
        in(key,values){conditions.push(row=>values.includes(row[key]));return this;},limit(){return this;},
        then(resolve,reject){
          const rows=table==='locations' ? [
            {id:LOCATION,tenant_id:TENANT,name:'Frisco Academy',timezone:'America/Chicago',is_active:true},
            {id:OTHER,tenant_id:TENANT,name:'Other location',timezone:'America/New_York',is_active:true},
            {id:FOREIGN,tenant_id:FOREIGN_TENANT,name:'Other tenant',timezone:'America/Chicago',is_active:true},
          ] : state.grant ? [{user_id:USER,location_id:state.grant}] : [];
          return Promise.resolve({data:rows.filter(row=>conditions.every(condition=>condition(row))),error:null}).then(resolve,reject);
        },
      };return query;
    },
    rpc: async (name) => {
      if (name !== 'crm_authorized_locations') return { data: null, error: { message: 'unexpected rpc' } };
      const data = state.authorized ?? (state.grant ? [{ id: state.grant, name: 'Granted location' }] : []);
      return { data, error: state.rpcError || null };
    },
  };
  const exports={};const module={exports};
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/crm/context.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
  }).outputText;
  const loader=name=>{
    if(name==='@/lib/agent/requestScope')return {agentTarget:()=>null,teamScope:()=>null};
    if(name==='@/lib/supabase/server')return {createClient:async()=>client};
    if(name==='@/lib/supabase/requestAuth')return {getRequestAuth:async()=>{
      const {data:{user},error}=await client.auth.getUser();
      const {data:{session}}=await client.auth.getSession();
      return {client,user:error?null:user,session};
    }};
    if(name==='@/lib/staffRequestAuth')return {getStaffRequestAuth:async()=>{
      const {data:{user},error}=await client.auth.getUser();
      const {data:{session}}=await client.auth.getSession();
      if(error||!user)return null;
      return {client,user,session:session&&session.access_token?session:{access_token:'cookie',user}};
    }};
    if(name==='@/lib/auth')return {readAppRole:()=>state.role,readTenantId:()=>TENANT};
    if(name==='node:fs/promises')return {readFile:async()=>{
      if(state.scope===null)throw Object.assign(new Error('absent'),{code:'ENOENT'});
      return typeof state.scope==='string'?state.scope:JSON.stringify(state.scope);
    }};
    if(name==='./local')return {root:'/isolated-fixture',previewReady:()=>true,literal:encode,
      assertUUID:value=>{assert.match(value,/^[a-f0-9-]{36}$/);return value;},
      fixtureLocation:'20000000-0000-0000-0000-000000000001',
      fixtureTenant:'10000000-0000-0000-0000-000000000001',
      localSQL:async query=>{sql.push(query);return true;}};
    return require(name);
  };
  new Function('require','exports','module',code)(loader,exports,module);
  return {resolve:module.exports.crmContext,sql};
}
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file);
const { calendarHandlers } = require('../lib/crm/calendars.ts');
const request=preview=>new Request('https://portal.test/api/crm'+(preview?'?preview=1':''));
test('approved preview scope reuses the real role and exact location grant',async()=>{
  for(const role of ['parent','coach','super_admin']){
    await assert.rejects(()=>harness({role}).resolve(request(true)),/Staff sign-in required/);
  }
  for(const role of ['owner','admin']){
    await assert.rejects(()=>harness({role,grant:null}).resolve(request(true)),/Explicit staff location required/);
    await assert.rejects(()=>harness({role,grant:OTHER}).resolve(request(true)),/Explicit staff location required/);
  }
  const approved=harness();
  const context=await approved.resolve(request(true));
  assert.equal(context.role,'admin');
  assert.equal(context.userId,USER);
  assert.match(context.locations[0].name,/Frisco Academy/);
  assert.equal(approved.sql.length,2);
  assert.match(approved.sql[0],/INSERT INTO auth.users\(id,raw_user_meta_data\)/);
  assert.ok(approved.sql[0].includes(encode('admin')));
  assert.ok(approved.sql[1].includes(encode('America/Chicago')));
  await assert.rejects(()=>harness({scope:{location_id:LOCATION,operator_id:'90000000-0000-0000-0000-000000000005'}}).resolve(request(true)),/Designated rehearsal operator/);
  await assert.rejects(()=>harness({scope:'not-json'}).resolve(request(true)),/scope is invalid/);
});
test('normal staff access never reads preview approval or writes a synthetic identity',async()=>{
  const normal=harness({scope:'invalid-preview-file'});
  const context=await normal.resolve(request(false));
  assert.equal(context.tenantId,TENANT);
  assert.deepEqual(context.locations.map(location=>location.id),[LOCATION]);
  assert.equal(normal.sql.length,0);
});
test('unbound deterministic rehearsal still requires an existing same-tenant grant',async()=>{
  const defaultPreview=harness({scope:null,grant:OTHER});
  assert.equal((await defaultPreview.resolve(request(true))).locations[0].name,'Clearwater • Rehearsal');
  await assert.rejects(()=>harness({scope:null,grant:null}).resolve(request(true)),/Explicit staff location required/);
});
test('an owner or super_admin can use every location in the tenant without a staff grant',async()=>{
  for (const role of ['owner','super_admin']) {
    const context=await harness({role,grant:null}).resolve(request(false));
    assert.deepEqual(context.locations.map(location=>location.id).sort(),[LOCATION,OTHER].sort());
    assert.equal(context.locations.some(location=>location.id===FOREIGN),false);
  }
  const granted=await harness({role:'owner',grant:LOCATION}).resolve(request(false));
  assert.deepEqual(granted.locations.map(location=>location.id).sort(),[LOCATION,OTHER].sort());
  const staff=await harness({role:'admin',grant:null}).resolve(request(false));
  assert.deepEqual(staff.locations,[]);
  await assert.rejects(()=>harness({role:'coach',grant:null,authorized:[]}).resolve(request(false)),/Explicit CRM staff capability/);

  const calls=[];
  const owner=await harness({role:'owner',grant:null}).resolve(request(false));
  owner.client={rpc:async(name,args)=>{calls.push({name,args});return {data:{calendars:[],manage:true},error:null};}};
  const handlers=calendarHandlers(async()=>owner);
  const listed=await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${LOCATION}`));
  assert.equal(listed.status,200);
  assert.equal(calls[0].name,'crm_calendar_snapshot');
  const created=await handlers.POST(new Request(`http://fixture/api/crm/calendars?location_id=${OTHER}`,{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({command:{kind:'save',calendar:{name:'Front desk',active:false}}}),
  }));
  assert.equal(created.status,200);
  assert.equal(calls[1].name,'crm_calendar_save');
  assert.equal(calls[1].args.p_location,OTHER);
  assert.equal(calls[1].args.p_data.active,false);
  const foreign=await handlers.GET(new Request(`http://fixture/api/crm/calendars?location_id=${FOREIGN}`));
  assert.equal(foreign.status,403);
  assert.match((await foreign.json()).error,/do not have access/);
  assert.equal(calls.length,2);

  const blocked=calendarHandlers(async()=>({...staff,client:{rpc:async()=>{throw new Error('staff rpc must not run');}}}));
  const denied=await blocked.GET(new Request(`http://fixture/api/crm/calendars?location_id=${LOCATION}`));
  assert.equal(denied.status,403);
  const deniedBody=await denied.json();
  assert.match(deniedBody.error,/do not have access/);
  assert.doesNotMatch(deniedBody.error,/staff_locations|ERROR:/);
});
