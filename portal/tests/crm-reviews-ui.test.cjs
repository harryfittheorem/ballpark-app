// Component-level synthetic acceptance. No real browser/provider/auth session.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const React=require('react');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..');
function loadModule(filename, cache = new Map()){
 if(cache.has(filename)) return cache.get(filename);
 const source=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const mod={exports:{}};
 cache.set(filename, mod.exports);
 const resolveLocal=(id)=>{
  if(id.endsWith('.css')) return {};
  const base=id.startsWith('@/')?path.join(root,id.slice(2)):id.startsWith('.')?path.resolve(path.dirname(filename),id):null;
  if(base){
   for(const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base,'index.ts'), path.join(base,'index.tsx')]){
    if(fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return loadModule(candidate, cache);
   }
  }
  return require(id);
 };
 vm.runInThisContext(`(function(require,module,exports){${source}\n})`,{filename})(resolveLocal,mod,mod.exports);
 cache.set(filename, mod.exports);
 return mod.exports;
}
function component(){
 return loadModule(path.join(root,'components/crm/CRMReviews.tsx')).default;
}
test('native Reviews UI: provider errors, exact preview, confirmed actions, reconciliation and staff pagination',async()=>{
 const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://portal.test/owner/crm?view=reviews'});
 const prior={};
 const fixture={reviewId:'synthetic_review',starRating:'FIVE',comment:'Synthetic Google review\nExact provider wording',
  reviewer:{displayName:'Synthetic Reviewer'},createTime:'2026-12-01T00:00:00Z',updateTime:'2026-12-01T00:00:00Z',
  reviewReply:{comment:'Exact existing public response',updateTime:'2026-12-02T00:00:00Z'}};
 let data={state:'connected',revision:1,can_manage:true,can_reply:true,synthetic:true,page_key:'first',
  readiness:{project:true,oauth:true,storage:true,retention:true,authorization:true,public_replies:true,blockers:[]},
  mapping:{account:'accounts/123',location:'locations/11'},page:{reviews:[fixture],averageRating:4.7,totalReviewCount:247,nextPageToken:'next'},
  observed_at:new Date().toISOString(),last_successful_sync:new Date().toISOString(),
  error:'Previous Google refresh failed. Cached content is still valid.'};
 const calls=[];
 const mockFetch=async(url,init={})=>{
  if(String(url).includes('/api/crm/reviews/requests')){
   return Response.json({revision:1,can_manage:data.can_manage,settings:{review_url:'https://g.page/r/test/review',sms_template:'Hi {{contact_name}}: {{review_link}}',email_subject:'Review us',email_template:'Leave a review: {{review_link}}'},requests:[],channels:{sms:{ready:true},email:{ready:true}}});
  }
  if(!init.method)return Response.json(data);
  const body=JSON.parse(init.body);calls.push(body);
  assert.equal(body.revision,data.revision,'preview and reconciliation must update the client revision');
  data={...data,revision:data.revision+1};
  if(body.action==='preview')return Response.json({...data,preview:{review:fixture,baseline:'opaque-hash-not-content',kind:body.kind,comment:body.comment||''}});
  if(body.action==='reply'){
   data={...data,can_reply:false,operation:{id:body.operation_id,reviewId:fixture.reviewId,kind:'put',status:'unknown'}};
   return Response.json(data);
  }
  if(body.action==='reconcile'){
   data={...data,operation:{...data.operation,status:'conflict'}};
   return Response.json({...data,preview:{review:fixture,baseline:'current-hash',comment:'',kind:'put'}});
  }
  if(body.action==='accept_provider')data={...data,can_reply:true,operation:{...data.operation,status:'confirmed'}};
  if(body.action==='sync')data={...data,page_key:'next-cached'};
  return Response.json(data);
 };
 for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,
  HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true,fetch:mockFetch})){
  prior[key]=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
 }
 let client;
 const {act}=React;
 const click=async(label)=>{
  const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
  assert.ok(button,`Missing ${label}`);assert.equal(button.disabled,false,`${label} disabled`);
  await act(async()=>button.click());
 };
 try{
  const Reviews=component();const {createRoot}=require('react-dom/client');
  client=createRoot(document.getElementById('root'));
  await act(async()=>client.render(React.createElement(Reviews,{locationId:'facility-a',preview:false})));
  assert.match(document.body.textContent,/Previous Google refresh failed/);
  assert.match(document.body.textContent,/Exact provider wording/);
  assert.match(document.body.textContent,/247/);
  // Save only synthetic rendered evidence, outside tracked app files.
  const out=path.resolve(root,'../generated-artifacts/google-reviews');fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'reviews.html'),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Synthetic Reviews fixture</title><style>body{margin:24px;background:#f0f2ee} ${fs.readFileSync(path.join(root,'components/crm/reviews.css'),'utf8')}</style></head><body>${document.getElementById('root').innerHTML}</body></html>`);
  await click('Edit response');
  await click('Preview before public action');
  const preview=document.querySelector('.crv-preview-columns');
  assert.match(preview.textContent,/Exact existing public response/);
  assert.doesNotMatch(preview.textContent,/opaque-hash-not-content/);
  assert.equal(calls.some(c=>c.action==='reply'),false);
  const confirmation=document.querySelector('.crv-public-confirm input');
  await act(async()=>confirmation.click());
  await click('Post public response');
  assert.match(document.body.textContent,/needs reconciliation/);
  assert.doesNotMatch(document.body.textContent,/Google accepted the public response action/);
  await click('Reconcile status');
  assert.match(document.body.textContent,/Provider conflict/);
  const accept=document.querySelector('.crv-reconcile input');
  await act(async()=>accept.click());
  await click('Accept provider state');
  assert.equal(calls.filter(c=>c.action==='reply').length,1,'reconciliation must never repeat a public write');
  // Same component instance changing facility must drop prior review/draft data.
  data={...data,can_manage:false,can_reply:false,error:undefined};
  await act(async()=>client.render(React.createElement(Reviews,{locationId:'facility-b',preview:false})));
  assert.match(document.body.textContent,/Read-only staff access/);
  assert.equal([...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Edit response'),false);
  await click('Next page');
  assert.equal(calls.at(-1).action,'sync');assert.equal(calls.at(-1).page_token,'next');
 }finally{
  if(client)await act(async()=>client.unmount());
  dom.window.close();
  for(const [key,descriptor] of Object.entries(prior)){
   if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  }
 }
});
