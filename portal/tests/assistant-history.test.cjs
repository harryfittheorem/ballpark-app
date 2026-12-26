// Real, private PostgreSQL, portal handlers and palette. No providers or shared database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Module = require('node:module'), ts = require('typescript');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id,...rest) {
  return resolve.call(this,id.startsWith('@/') ? path.join(root,id.slice(2)) : id,...rest);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true }
}).outputText,file);

const scopeMigration=fs.readFileSync(path.join(root,'../docs/agent-delegation/isolated/location-scope.sql'),'utf8');
function isolated(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ask-test-'));
  const db = path.join(dir,'db');
  function run(name,args,input) {
    const cmd = spawnSync(name,args,{input, encoding:'utf8',timeout:20000});
    assert.equal(cmd.status,0,cmd.stderr || cmd.error?.message);
    return cmd.stdout.trim();
  }
  run('initdb',['-D',db,'-U','postgres','--auth=trust','--no-locale','-E','UTF8']);
  run('pg_ctl',['-D',db,'-l',path.join(dir,'log'),'-o',`-F -h '' -k ${dir}`,'-w','start']);
  t.after(()=>{run('pg_ctl',['-D',db,'-m','immediate','-w','stop']); fs.rmSync(dir,{recursive:true,force:true});});
  const sql = text => run('psql',['-XqAt','-v','ON_ERROR_STOP=1','-h',dir,'-U','postgres','-d','postgres'],text);
  const migration = name => fs.readFileSync(path.resolve(root,'../supabase/migrations',name),'utf8');
  sql(`create role service_role; create role authenticated; create role anon; create role supabase_auth_admin;
    create schema auth; create table auth.users(id uuid,raw_user_meta_data jsonb);
    create table tenants(id uuid primary key,slug text); create table locations(id uuid,tenant_id uuid,is_active boolean);
    create table families(parent_user_id uuid,id uuid,tenant_id uuid,role text);
    create table super_admins(user_id uuid); create table coaches(id uuid,user_id uuid,tenant_id uuid,is_active boolean,capabilities jsonb);
    create table crm_operators(user_id uuid,tenant_id uuid,location_id uuid,access_role text);
    create table staff_locations(user_id uuid,location_id uuid); create table coach_locations(coach_id uuid,location_id uuid);
    ${migration('20261204000002_fix_super_admin_tenant_id_in_jwt.sql')}
    ${migration('20261204000003_assistant_learning.sql')}
    ${migration('20261229010000_assistant_threads.sql')}`);
  sql(fs.readFileSync(path.join(__dirname,'agent-scope-fixture.sql'),'utf8')+migration('20261206000000_agent_delegation.sql'));
  sql.restart=()=>run('pg_ctl',['-D',db,'-l',path.join(dir,'log'),'-m','fast','-w','restart']);
  return sql;
}
const quote = v => v === null ? 'null' : `'${String(v).replaceAll("'","''")}'`;
function adapter(sql) {
  return {
    rpc(name,args) {
      assert.equal(name,'agent_assistant_history');
      const values = Object.values(args).map(v=>quote(v && typeof v==='object'?JSON.stringify(v):v));
      return {data: JSON.parse(sql(`set role service_role; select agent_assistant_history(${values.join(',')})`))};
    },
    from(table) {
      assert.equal(table,'assistant_interactions');
      const where = []; let set, columns;
      return {
        update(fields) {set = Object.entries(fields).map(([k,v])=>`${k}=${k==='tools' ? 'array[]::text[]' : quote(k==='presentation'?JSON.stringify(v):v)}`);return this;},
        eq(k,v) {where.push(`${k}=${quote(v)}`);return this;}, select(c){columns=c;return this;}, lt(k,v){where.push(`${k}<${quote(v)}`);return this;},
        maybeSingle(){return {data:JSON.parse(sql(`select to_jsonb(t) from (select ${columns} from assistant_interactions where ${where.join(' and ')}) t`)||'null')};},
        then(ok){sql(`update assistant_interactions set ${set} where ${where.join(' and ')}`);ok({error:null});},
        single(){return { data: {id: sql(`update assistant_interactions set ${set} where ${where.join(' and ')} returning id`)}};},
      };
    },
  };
}

test('private SQL and handlers: resume, page, role and location changes, no booking replay',async t=>{
  const sql = isolated(t);
  const user = randomUUID(), other = randomUUID(), tenant = randomUUID(), site = randomUUID(), legacy = randomUUID();
  sql(`insert into tenants values('${tenant}','demo'); insert into locations values('${site}','${tenant}',true),(gen_random_uuid(),'${tenant}',true);
    insert into auth.users select u,'{"app_role":"owner","tenant_slug":"demo"}' from unnest(array['${user}','${other}']::uuid[]) u;
    insert into assistant_interactions(id,user_id,tenant_id,role,question,answer,outcome) values
      ('${legacy}','${user}','${tenant}','owner','Old question','old answer','answered'),
      (gen_random_uuid(),'${user}','${tenant}','owner','Old question','different answer','answered');`);
  assert.equal(sql("select has_function_privilege('authenticated','assistant_history(uuid,uuid,text,uuid,boolean,jsonb)','EXECUTE')"),'f');
  sql(scopeMigration);
  const ctx = {effectiveLocationIds:[site,sql(`select id from locations where id<>'${site}'`)],userId:user,tenantId:tenant,role:'owner',isStaff:false,coachId:null};
  require('@/lib/assistant/context').requestContext = async()=>ctx;
  require('@/lib/supabase/serviceClient').createServiceClient = ()=>adapter(sql);
  const agent = require('@/lib/assistant/agent');
  agent.assistantConfigured = ()=>true;
  let calls=0,bookings=0,seen;
  agent.askAssistant = async (_,question,history,origin,deps)=>{
    calls++; seen=history;
    const actions = [];
    if(question==='book' || question==='interrupted') {
      bookings++;
      actions.push({title:'Book session',status:'succeeded',operationId:randomUUID(),tool:'booking',error:null});
      await deps.recording.onProgress(actions,[]);
      if(question==='interrupted') throw new Error('model interrupted');
    }
    return {actions,answer:'Saved '+question,needs:[{key:'day',kind:'date',label:'When?'}],links:[{href:'/owner',label:'Home'}],confident:true};
  };
  const { GET,POST } = require('@/app/api/assistant/route');
  const url='https://club.example/api/assistant';
  const get=async (suffix='')=>(await GET(new Request(url+'?history'+suffix))).json();
  const {scope,tasks}=await get();
  assert.equal(tasks.length,2);
  const post=async (question,thread,version=0,request=randomUUID())=>POST(new Request(url,{ method:'POST',body:JSON.stringify({scope,request,question,thread,version}) }));
  assert.equal((await get('&thread='+legacy)).turns.length,1);
  const id = randomUUID();
  const {thread} = await (await post('book',null,0,id)).json();
  assert.ok(thread);
  const lines=[];t.mock.method(console,'info',l=>lines.push(l));
  const same=await post('book',null,0,id);
  assert.equal(same.status,200);const again=await same.json();
  assert.equal(again.thread,thread);assert.equal(again.repeated,true);assert.equal(again.turns.length,1);assert.equal(bookings,1);
  assert.equal((await get('&request='+id)).thread,thread);assert.deepEqual(await get('&request='+randomUUID()),{received:false});
  for(let i=0;i<6;i++) assert.equal((await post('new '+i)).status,200);
  const recent=await get();
  assert.equal(recent.tasks.length,5);assert.equal(recent.more,true);
  assert.equal((await get('&offset=5')).tasks.length,4);
  for(let i=1;i<=7;i++) assert.equal((await post('next '+i,thread,i)).status,200);
  const stale=await post('duplicate',thread,7);
  assert.equal(stale.status,409);const moved=await stale.json();
  assert.equal(moved.code,'task_changed');assert.equal(moved.thread,thread);assert.equal(moved.chat.turns.length,8);
  assert.equal(moved.message.code,'chat_moved_on');assert.match(moved.error,/haven't run your new message yet/);
  const twin=await (await post('next 7',thread,7)).json();
  assert.equal(twin.code,'task_changed');assert.equal(twin.repeated,true);assert.equal(twin.message,null);
  assert.deepEqual(lines.map(l=>JSON.parse(l.slice(6)).reason).filter(Boolean),['repeated_request','stale_version','stale_version']);
  assert.equal(seen.length,7);assert.match(seen[0].answer,/succeeded/);
  assert.equal((await get()).tasks[0].id,thread);
  const detail=()=>get('&thread='+thread);
  const old=(await detail()).turns;
  assert.equal(old.length,8);assert.equal(old[0].result.actions[0].status,'succeeded');
  assert.equal(old[0].result.needs[0].kind,'date');assert.equal(old[0].result.links[0].href,'/owner');
  assert.equal((await detail()).turns[0].result.interactionId,old[0].result.interactionId);
  assert.equal(bookings,1);assert.equal(calls,14);
  ctx.userId=other;assert.deepEqual((await get()).tasks,[]);assert.ok((await detail()).error);
  assert.equal((await post('next',thread,8)).status,403);
  ctx.userId=user;ctx.tenantId=randomUUID();assert.ok((await detail()).error);ctx.tenantId=tenant;
  sql(`insert into staff_locations values('${user}','${site}','${tenant}')`);
  assert.deepEqual((await get()).tasks,[]);assert.ok((await detail()).error);
  sql(`update auth.users set raw_user_meta_data='{"app_role":"admin","tenant_slug":"demo"}'`);
  assert.ok((await get()).error);ctx.role='admin';assert.deepEqual((await get()).tasks,[]);
  assert.equal(calls,14);
  const coach = randomUUID();
  sql(`insert into coaches values('${coach}','${user}','${tenant}',true,'{"preset":"staff"}')`);
  Object.assign(ctx,{role:'coach',coachId:coach,isStaff:true});
  const staff = await get();
  const failed=await (await POST(new Request(url,{ method:'POST',body:JSON.stringify({scope:staff.scope,request:randomUUID(),question:'interrupted',version:0}) }))).json();
  assert.equal(failed.turns[0].status,'error');
  assert.equal(failed.turns[0].result.actions[0].status,'succeeded');
  assert.equal(failed.turns[0].message.changedText,'The changes listed here were made.');
  // The server died in the middle of a change: unknown, not failed, and the conversation can continue.
  sql(`update assistant_interactions set pending=true,outcome='answered',created_at=now()-interval '7 minutes',presentation='{"actions":[{"tool":"pos_checkout_saved_card","title":"Sale","operationId":null,"status":"running","error":null}],"links":[],"needs":[]}' where thread_id='${failed.thread}'`);
  const stalled=await (await GET(new Request(url+'?history&thread='+failed.thread))).json();
  assert.equal(stalled.turns[0].status,'error');assert.equal(stalled.locked,false);assert.equal(stalled.turns[0].message.code,'unknown_outcome');
  assert.doesNotMatch(stalled.turns[0].error,/failed|try again/i);
  const next=await POST(new Request(url,{method:'POST',body:JSON.stringify({scope:staff.scope,request:randomUUID(),question:'after',thread:failed.thread,version:1})}));
  assert.equal(next.status,200);assert.equal((await next.json()).turns.length,2);
  assert.equal((await get()).tasks.length,1);
  sql(`update coaches set capabilities='{"preset":"instructor"}'`);
  assert.ok((await get()).error);
  ctx.isStaff=false;assert.deepEqual((await get()).tasks,[]);
  sql(`update coaches set is_active=false`);assert.ok((await get()).error);
});

test('keyboard palette: paging, reload, long conversation, late response, separate new task', async t=>{
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<div id="root"></div>',{pretendToBeVisual:true,url:'https://club.example'});
  const {window}=dom;
  global.navigator ??= window.navigator; global.crypto ??= require("node:crypto").webcrypto;
  Object.assign(global,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true,
    requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame});
  window.HTMLElement.prototype.scrollIntoView=()=>{};
  const React=require('react'); const {act}=React;
  const {createRoot}=require('react-dom/client');
  const {AskOrJump}=require('@/components/navigation/AskOrJump');
  const root=createRoot(document.querySelector('#root'));
  t.after(async()=>{await act(()=>root.unmount());dom.window.close();});
  const tasks=Array.from({length:23},(_,i)=>({id:`id${i}`,title:`Task #${i}`,activity:'2026-12-19T13:00:00Z'}));
  let refreshes=0;
  window.addEventListener('assistant:booking-changed',()=>refreshes++);
  const scope='demo', posts=[];
  const turn=(question)=>({question,status:'done',result:{answer:'ok',links:[],actions:[],needs:[],confident:true}});
  const detail=thread=>({thread,scope,turns:Array.from({length:9},(_,i)=>turn(`${thread} turn ${i}`))});
  let reply;
  global.fetch=async (url,opts)=>{
    const params=new URL(url,window.location.href).searchParams;
    if(opts.method==='POST') {
      posts.push(JSON.parse(opts.body));
      return new Promise(resolve=>{reply=()=>resolve(Response.json({thread:'id0',scope,turns:[{...turn('LATE RESPONSE'),result:{...turn('ok').result,actions:[{tool:'create_booking',status:'succeeded',title:'Book'}]}}]}));});
    }
    if(!params.has('history')) return Response.json({enabled:true,suggestions:[],members:[],pages:[dest],role:'admin',effectiveRole:'admin',recentKey:'fixture',locations:[{name:'A'}]});
    if(params.has('thread')) return Response.json(detail(params.get('thread')));
    const offset=Number(params.get('offset')),end=offset+(params.has('all')?20:5);
    return Response.json({scope,tasks:tasks.slice(offset,end),more:end<tasks.length});
  };
  const dest={label:'Today',href:'/admin',section:'Home'};
  require('@/components/navigation/commandSearch').recordRecentPage('fixture',dest.href);
  const render=open=>act(async()=>{root.render(React.createElement(AskOrJump,{open,role:'admin',destinations:[dest],recentHrefs:[dest.href],quickActions:[dest],features:[],paymentPausedCount:0,onClose(){},onNavigate(){}}));});
  const input=()=>document.querySelector('input');
  const text=()=>document.body.textContent;
  const click=label=>act(async()=>{
    const button=[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(label));
    assert.ok(button,`Missing ${label} in ${text()}`);button.click();
  });
  const enter=()=>input().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  const submit=async()=>{
    await act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input(),'How many?');input().dispatchEvent(new window.Event('input',{bubbles:true}));});
    await act(async()=>{enter();enter();});
  };
  await render(true);
  assert.match(text(),/Recent conversations.*Task #4.*Recent pages.*Quick actions/);assert.doesNotMatch(text(),/Task #5/);
  await click('See all');await click('Next');await click('Task #22');
  assert.match(text(),/id22 turn 0.*id22 turn 8/);
  await click('Back to conversations');assert.match(text(),/Task #22/);
  await render(false);await render(true);await act(async()=>{enter();});
  assert.match(text(),/id0 turn 8/);
  await submit();assert.equal(posts.length,1);assert.equal(posts[0].thread,'id0');assert.equal(posts[0].version,9);
  assert.match(text(),/Working on your request/);
  await click('Back to search');await click('Task #1');
  assert.equal(refreshes,0);
  await act(async()=>reply());assert.equal(refreshes,1);assert.match(text(),/id1 turn 8/);assert.doesNotMatch(text(),/LATE RESPONSE/);
  await click('New conversation');await submit();assert.equal(posts.length,2);assert.equal(posts[1].thread,undefined);
  assert.equal(posts[1].version,0);assert.notEqual(posts[0].request,posts[1].request);
  await act(async()=>reply());
});

test('connection lists say Never expires for active and revoked connections, and dates otherwise',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {AppRouterContext}=require('next/dist/shared/lib/app-router-context.shared-runtime');
  const {ConnectedAgents}=require('@/components/agents/ConnectedAgents');
  const c=(id,expiresAt,revoked)=>({id,label:id,client:'c',email:'e',effectiveRole:'owner',locationNames:['Plano'],readOnly:true,createdAt:'2026-12-01T12:00:00Z',lastUsedAt:null,expiresAt,revoked,canManage:true});
  const show=list=>renderToStaticMarkup(React.createElement(AppRouterContext.Provider,{value:{}},React.createElement(ConnectedAgents,{data:{actor:{effectiveRole:'owner',allowedLocations:[{id:'a',name:'Plano'}]},permittedGroups:['read'],myConnections:list,managedConnections:[],teamConnections:[],teamRoles:null,operations:[]}})));
  for(const revoked of [false,true]){
    const never=show([c('one',null,revoked)]);
    assert.match(never,/Never expires/);assert.doesNotMatch(never,/expires never|Expires never/);
    const dated=show([c('one','2027-01-15T12:00:00Z',revoked)]);
    assert.match(dated,/Expires Jan 15/);assert.doesNotMatch(dated,/Never expires/);
  }
});

test('never-expiry migration is additive and re-runnable: defaults and existing rows are unchanged',t=>{
  const sql=isolated(t);
  const migration=fs.readFileSync(path.join(root,'../supabase/migrations/20270110000000_agent_never_expiring_connections.sql'),'utf8');
  sql("insert into agent_clients(id,client_name,redirect_uris) values('11111111-1111-4111-8111-111111111111','c','{}')");
  const add=(cols,vals)=>sql(`insert into agent_grants(client_id,user_id,label${cols}) values('11111111-1111-4111-8111-111111111111',gen_random_uuid(),'x'${vals}) returning id`);
  add('','');
  const before=sql('select id,expires_at from agent_grants');
  assert.throws(()=>add(',expires_at',',null'),/not-null/);
  sql(migration);sql(migration);
  assert.equal(sql('select id,expires_at from agent_grants'),before);
  const dated=add('',''),never=add(',expires_at',',null');
  assert.equal(sql(`select expires_at between now()+interval '89 days' and now()+interval '91 days' from agent_grants where id='${dated}'`),'t');
  assert.equal(sql(`select expires_at is null from agent_grants where id='${never}'`),'t');
  sql(`insert into agent_tokens(token_hash,grant_id,kind,audience,expires_at) values('h','${never}','refresh','a',null)`);
  // How the already published portal reads an empty expiry.
  assert.ok(new Date(null).getTime()<=Date.now());
});

test('live assignments, restart, rerun, role and active changes, staff booking and one debit',t=>{
 const sql=isolated(t);
 const [tenant,other,a,b,c,owner,staff,coach,f,k,type,req,hq]=Array.from({length:13},()=>randomUUID());
 sql(`insert into tenants values('${tenant}','local'),('${other}','other');
 insert into locations values('${a}','${tenant}',true,'A'),('${b}','${tenant}',true,'B'),('${c}','${other}',true,'C');
 insert into auth.users values('${owner}','{"app_role":"owner","tenant_slug":"local"}'),('${staff}','{}'),('${hq}','{}');
 insert into super_admins values('${hq}');
 insert into coaches values('${coach}','${staff}','${tenant}',true,'{"preset":"staff"}','${a}');
 insert into staff_locations values('${staff}','${b}','${tenant}');`);
 sql(scopeMigration);
 const live=u=>JSON.parse(sql(`set role service_role;select agent_live_access('${u}')`)||'null');
 const sites=u=>live(u).locations.map(l=>l.id).sort();
 const parent=randomUUID(),unknown=randomUUID(),admin=randomUUID();
 sql(`insert into auth.users values('${parent}','{}'),('${unknown}','{"app_role":"owner","tenant_slug":"local"}'),('${admin}','{"app_role":"admin","tenant_slug":"local"}');
 insert into families values('${parent}',gen_random_uuid(),'${tenant}','parent','${b}');`);
 assert.equal(live(parent),null);assert.equal(live(unknown),null);assert.deepEqual(sites(admin),[]);
 sql(`insert into staff_locations values('${admin}','${a}','${tenant}')`);assert.deepEqual(sites(admin),[a]);
 sql(`update locations set is_active=false where id='${a}'`);assert.deepEqual(sites(admin),[]);
 sql(`update locations set is_active=true where id='${a}'`);
 assert.deepEqual(sites(owner),[a,b].sort());assert.deepEqual(sites(hq),[a,b,c].sort());
 sql(`insert into staff_locations values('${owner}','${a}','${tenant}')`);assert.deepEqual(sites(owner),[a]);
 sql(`delete from staff_locations where user_id='${owner}'`);sql.restart();sql(scopeMigration);assert.deepEqual(sites(owner),[]);assert.equal(live(unknown),null);
 sql(`insert into staff_locations values('${owner}','${b}','${tenant}')`);assert.deepEqual(sites(owner),[b]);
 assert.deepEqual(sites(staff),[a,b].sort());
 sql(`insert into families values(null,'${f}','${tenant}','parent','${a}');insert into kids values('${k}','${f}');
 insert into session_types values('${type}','${tenant}',true,'private',30);insert into memberships values(gen_random_uuid(),'${k}','otc',3);`);
 const start=sql("select now()+interval '1 day'");
 const book=`set role service_role;select agent_create_staff_booking('${staff}','${k}','${a}','${type}','${start}','${start}'::timestamptz+interval '30 min',p_request_id=>'${req}')`;
 assert.equal(sql(book),sql(book));assert.equal(sql('select sessions_remaining from memberships'),'2');assert.equal(sql('select count(*) from booking_credit_debits'),'1');
 sql(`update coaches set capabilities='{"preset":"instructor"}'`);assert.deepEqual(sites(staff),[a]);assert.throws(()=>sql(book),/PERMISSION_DENIED/);
 sql('update coaches set is_active=false');assert.equal(live(staff),null);
 sql(`update auth.users set banned_until=now()+interval '1 day' where id='${owner}'`);assert.equal(live(owner),null);
});

test('connector UI: five role views, locked scope, team audit, create and hide a one-time fixture',async t=>{
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<div id="root"></div>',{pretendToBeVisual:true,url:'https://club.example'});
  const {window}=dom;
  Object.assign(global,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const React=require('react'),{act}=React;
  const {createRoot}=require('react-dom/client');
  const {AppRouterContext}=require('next/dist/shared/lib/app-router-context.shared-runtime');
  const {ConnectedAgents}=require('@/components/agents/ConnectedAgents');
  const root=createRoot(document.querySelector('#root'));
  t.after(async()=>{await act(()=>root.unmount());dom.window.close();});
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
  let submitted;
  global.fetch=async (url,opts)=>{assert.equal(url,'/api/agents/tokens');submitted=JSON.parse(opts.body);return Response.json({accessToken:'fixture-only',expiresAt:submitted.expires_days==='never'?null:'2027-01-01',mcpUrl:'https://club.example/api/mcp'})};
  for(const role of ['super_admin','owner','admin','staff','instructor']){
    const manager=!['staff','instructor'].includes(role),hq=role==='super_admin';
    const actor={effectiveRole:role,allowedLocations:[{id:'a',name:'Plano'}],allLocations:hq,manager};
    const data={actor,permittedGroups:manager?['read','payments']:['read'],myConnections:[],managedConnections:[],teamConnections:[],teamRoles:hq?{owner:['read','payments'],admin:['read','payments'],staff:['read','scheduling'],super_admin:['read']}:null,operations:[{id:'1',effective_role:role,connection:'Ask or jump',status:'blocked',command:'transaction_refund',covered_location_ids:['a']}]};
    await act(()=>root.render(React.createElement(AppRouterContext.Provider,{value:{refresh(){}}},React.createElement(ConnectedAgents,{key:role,data}))));
    assert.equal(!!button('Team Tokens'),manager);
    const locked=document.querySelector('fieldset input:disabled');assert.ok(locked.checked);
    assert.deepEqual([...document.querySelectorAll('option')].map(el=>el.value),['7','30','90','never']);
    const life=document.querySelector('select');assert.equal(life.value,'30');
    const input=document.querySelector('input:not([type=checkbox])');
    await act(()=>{Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(input,'Test');input.dispatchEvent(new window.Event('input',{bubbles:true}))});
    await act(()=>button('Create token').click());
    assert.equal(submitted.read_only,true);assert.deepEqual(submitted.location_ids,['a']);
    assert.match(document.body.textContent,/fixture-only/);
    assert.equal(submitted.expires_days,30);assert.match(document.body.textContent,/Expires Jan/);assert.doesNotMatch(document.body.textContent,/Never expires/);
    await act(()=>{life.value='never';life.dispatchEvent(new window.Event('change',{bubbles:true}))});
    assert.match(document.body.textContent,/This token works until it is revoked/);
    await act(()=>button('Create token').click());
    assert.equal(submitted.expires_days,'never');assert.match(document.body.textContent,/Never expires\. It works until you revoke it/);
    await act(()=>button('Hide token').click());assert.doesNotMatch(document.body.textContent,/fixture-only/);
    await act(()=>button('Audit Log').click());assert.match(document.body.textContent,/Ask or jump/);
    const status=document.querySelector('select[aria-label=Status]');
    await act(()=>{status.value='succeeded';status.dispatchEvent(new window.Event('change',{bubbles:true}))});
    assert.doesNotMatch(document.body.textContent,/transaction_refund/);
  }
});

test('team token storage: re-runnable, existing connections stay empty, only supported roles with named locations',t=>{
  const sql=isolated(t);sql(scopeMigration);
  const user=randomUUID(),client=randomUUID(),site=randomUUID();
  sql(`insert into auth.users values('${user}','{}');insert into agent_clients(id,client_name,redirect_uris) values('${client}','x','{}')`);
  const add=(columns,values)=>sql(`insert into agent_grants(client_id,user_id,label,expires_at${columns}) values('${client}','${user}','x',now()+interval '1 day'${values})`);
  add('','');
  const team=fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20270114000000_agent_team_tokens.sql'),'utf8');
  sql(team);sql(team);
  assert.equal(sql('select count(*) from agent_grants where team_role is null'),'1');
  add('','');
  for(const role of ['owner','admin','staff','super_admin'])add(',team_role,location_ids',`,'${role}',array['${site}']::uuid[]`);
  for(const role of ['instructor','coach','root',''])assert.throws(()=>add(',team_role,location_ids',`,'${role}',array['${site}']::uuid[]`),/team_role_check/);
  for(const none of ['null',"'{}'::uuid[]"])assert.throws(()=>add(',team_role,location_ids',`,'owner',${none}`),/team_locations_check/);
});

test('team token form: role required, permissions reset with the role, one-time copy and manual fallback',async t=>{
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<div id="root"></div>',{pretendToBeVisual:true,url:'https://club.example'});
  const {window}=dom;
  Object.assign(global,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const React=require('react'),{act}=React;
  const {createRoot}=require('react-dom/client');
  const {AppRouterContext}=require('next/dist/shared/lib/app-router-context.shared-runtime');
  const {ConnectedAgents}=require('@/components/agents/ConnectedAgents');
  const root=createRoot(document.querySelector('#root'));
  t.after(async()=>{await act(()=>root.unmount());dom.window.close();});
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
  const box=text=>[...document.querySelectorAll('label')].find(l=>l.textContent.includes(text))?.querySelector('input');
  const set=(el,value,type)=>act(()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);el.dispatchEvent(new window.Event(type,{bubbles:true}))});
  let sent;
  global.fetch=async(_,opts)=>{sent=JSON.parse(opts.body);return Response.json({accessToken:'cha_fixture',label:sent.label,locationNames:['Plano'],expiresAt:'2027-01-20T12:00:00Z',mcpUrl:'https://club.example/api/mcp'})};
  let copied=[];
  Object.defineProperty(global,'navigator',{configurable:true,value:{clipboard:{writeText:async text=>{copied.push(text)}}}});
  const row={id:'t1',userId:'u',email:'issuer@example.test',teamRole:'staff',issuerActive:true,effectiveRole:'staff',canManage:true,client:'x',label:'Desk',locationNames:['Plano'],capabilityGroups:['read'],createdAt:null,lastUsedAt:null,expiresAt:null};
  const data={actor:{effectiveRole:'super_admin',allowedLocations:[{id:'a',name:'Plano',tenantName:'IH'},{id:'b',name:'Frisco',tenantName:'IH'}],allLocations:true,manager:true},permittedGroups:['read'],
    teamRoles:{owner:['read','payments'],admin:['read','payments'],staff:['read','scheduling'],super_admin:['read']},myConnections:[],teamConnections:[row],managedConnections:[{...row,id:'p1',label:'Grok',teamRole:null,effectiveRole:'admin',email:'peer@example.test'}],operations:[]};
  await act(()=>root.render(React.createElement(AppRouterContext.Provider,{value:{refresh(){}}},React.createElement(ConnectedAgents,{data}))));
  assert.doesNotMatch(document.body.textContent,/Desk/);
  await act(()=>button('Team Tokens').click());
  assert.match(document.body.textContent,/Front desk · issued by issuer@example\.test/);assert.match(document.body.textContent,/Personal connections.*Grok.*peer@example\.test · admin/);
  const role=document.querySelector('select');
  assert.equal(role.value,'');assert.ok(button('Create team token').disabled);assert.equal(box('payments'),undefined);
  await set(document.querySelector('input:not([type=checkbox])'),'Plano desk – Sarah','input');
  await act(()=>box('Plano').click());
  await set(role,'owner','change');await act(()=>box('payments').click());
  assert.ok(box('payments').checked&&!button('Create team token').disabled);
  await set(role,'admin','change');assert.equal(box('payments').checked,false);assert.ok(button('Create team token').disabled);
  await set(role,'staff','change');assert.equal(box('payments'),undefined);await act(()=>box('scheduling').click());
  await act(async()=>button('Create team token').click());
  assert.deepEqual(sent,{action:'create_header_token',team_role:'staff',label:'Plano desk – Sarah',location_ids:['a'],capability_groups:['scheduling'],read_only:false,max_amount:null,expires_days:30});
  assert.match(document.body.textContent,/cannot be shown again/);
  await act(async()=>button('Copy token').click());await act(async()=>button('Copy setup instructions').click());
  assert.equal(copied[0],'cha_fixture');
  for(const part of ['Plano desk – Sarah','https://club.example/api/mcp','Authorization: Bearer cha_fixture','Role: Front desk','Locations: Plano','Expires: January 20, 2027','Anyone holding this token'])assert.ok(copied[1].includes(part),part);
  global.navigator.clipboard=undefined;
  await act(async()=>button('Copy setup instructions').click());
  assert.equal(document.querySelector('textarea').value,copied[1]);
  await act(()=>button('Done').click());assert.doesNotMatch(document.body.textContent,/cha_fixture/);
});

test('batch access is service-only and matches single results for active, banned, deleted and missing owners',t=>{
  const sql=isolated(t);
  const tenant=randomUUID(), site=randomUUID(), ids=Array.from({length:4},()=>randomUUID());
  const users=`array[${ids.map(quote)}]::uuid[]`;
  sql(`insert into tenants values('${tenant}','demo'); insert into locations values('${site}','${tenant}',true);
    insert into auth.users select u,'{"app_role":"owner","tenant_slug":"demo"}' from unnest((${users})[1:3]) u;
    update auth.users set banned_until=now()+interval '1 hour' where id='${ids[1]}';
    update auth.users set deleted_at=now() where id='${ids[2]}';`);
  sql(scopeMigration);
  const batch=fs.readFileSync(path.join(root,'../docs/performance/isolated/agent-batch.sql'),'utf8');
  sql(batch);sql(batch);
  for(const role of ['authenticated','anon'])assert.equal(sql(`select has_function_privilege('${role}','agent_live_access_batch(uuid[])','execute')`),'f');
  const read=()=>JSON.parse(sql(`set role service_role;select agent_live_access_batch(${users})`));
  const data=read();assert.equal(data[ids[0]].effectiveRole,'owner');
  for(const id of ids)assert.deepEqual(data[id],JSON.parse(sql(`select agent_live_access('${id}')`)||'null'));
  for(const id of ids.slice(1))assert.equal(data[id],null);
  sql(`update auth.users set banned_until=now()+interval '1 hour' where id='${ids[0]}'`);
  assert.equal(read()[ids[0]],null);
});

test('private policy rehearsal: same family reads and tenant-pinned updates across roles',t=>{
  const sql=isolated(t);
  const tenant=randomUUID(),user=randomUUID(),other=randomUUID();
  const initial=fs.readFileSync(path.join(root,'../supabase/migrations/20260505014743_initial_schema.sql'),'utf8');
  const update=fs.readFileSync(path.join(root,'../supabase/migrations/20260505015552_harden_update_policies_tenant_pin.sql'),'utf8');
  sql(`create or replace function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor')::uuid $$;
   create or replace function auth.jwt() returns jsonb language sql stable as $$ select current_setting('test.claims')::jsonb $$;
   grant usage on schema auth to authenticated; grant select,update on families to authenticated;
   insert into families(parent_user_id,id,tenant_id) values('${user}',gen_random_uuid(),'${tenant}'),('${other}',gen_random_uuid(),'${tenant}');
   alter table families enable row level security;
   ${initial.match(/CREATE POLICY families_select_own[^;]+;/)[0]}
   ${update.match(/CREATE POLICY families_update_own[^;]+;/)[0]}`);
  const check=()=>['super_admin','owner','admin','staff','coach','parent'].flatMap(role=>[user,other].map(actor=>{
    const claims=`set role authenticated;set test.actor='${actor}';set test.claims='{"tenant_id":"${tenant}","app_role":"${role}"}';`;
    assert.throws(()=>sql(claims+`update families set tenant_id=gen_random_uuid()`),/row-level security/);
    return sql(claims+`select id from families; update families set role='test' returning id`);
  }));
  const before=check();sql(fs.readFileSync(path.join(root,'../docs/performance/isolated/policies.sql'),'utf8'));
  assert.match(sql("select qual from pg_policies where policyname='families_select_own'"),/SELECT auth.uid/);
  assert.deepEqual(check(),before);
});

test('idle checks preserve workflow and bulk claims, stale recovery and deduplication', t=>{
  const sql=isolated(t);
  const migrate=(file,name)=>fs.readFileSync(path.join(root,'../supabase/migrations',file),'utf8').split('CREATE OR REPLACE FUNCTION public.'+name+'(')[1].split('$$;')[0];
  const names=['crm_workflow_claim_pending_sms','crm_workflow_claim_pending_email','crm_bulk_claim_due'];
  sql(`create table crm_suite_records(id uuid default gen_random_uuid(),kind text,tenant_id uuid,location_id uuid,data jsonb,updated_at timestamptz default now());
   create table crm_threads(id uuid,location_id uuid,family_id uuid,data jsonb);
   create table crm_locations(location_id uuid,timezone text);alter table locations add column timezone text;
   create table crm_bulk_recipients(id uuid default gen_random_uuid(),location_id uuid,tenant_id uuid,batch_id uuid,contact_id text,family_id uuid,thread_id uuid,contact_name text,endpoint text,attempt_key uuid,attempt_id uuid,workflow_run_id uuid,status text,claimed_at timestamptz,claimed_by text,updated_at timestamptz,created_at timestamptz,scheduled_for timestamptz);
   create table crm_bulk_batches(id uuid,status text,channel text,actor_id uuid,subject_template text,body_template text,name text,target_workflow_id uuid,allowed_days text,started_at timestamptz,updated_at timestamptz);
   create table crm_messaging_attempts(id uuid);`);
  for(const name of names)sql('CREATE OR REPLACE FUNCTION public.'+name+'('+migrate(name.includes('bulk')?'20261217000010_crm_phase2_workflow_engine.sql':'20261219120000_crm_round2_qa_fixes.sql',name)+'$$;');
  const idle=fs.readFileSync(path.join(root,'../docs/performance/isolated/idle.sql'),'utf8');
  const l=randomUUID(),thread=randomUUID(),batch=randomUUID();
  sql(`insert into crm_threads values('${thread}','${l}',null,'{}');
   insert into crm_suite_records(kind,location_id,data,updated_at) select 'run','${l}',jsonb_build_object('thread_id','${thread}','status',s,'pending_email',jsonb_build_object('claimed_at',now()-interval '3 minutes')),now()-interval '3 minutes' from unnest(array['pending_sms','dispatching_sms','pending_email']) s;
   insert into crm_bulk_batches(id,status) values('${batch}','queued');
   insert into crm_bulk_recipients(location_id,batch_id,status,claimed_at,scheduled_for) select '${l}','${batch}',s,now()-interval '6 minutes',now() from unnest(array['queued','claiming']) s;`);
  const sample=()=>names.map(name=>sql(`begin; select ${name}(gen_random_uuid());select jsonb_array_length(${name}('${l}'));select ${name}('${l}'); rollback`));
  const baseline=sample();assert.deepEqual(baseline,['[]\n2\n[]','[]\n1\n[]','[]\n2\n[]']);
  sql(idle);sql(idle);assert.deepEqual(sample(),baseline);
});
