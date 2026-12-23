// Receives synthetic directory responses from the loopback fixture only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const ts=require('typescript');
const {JSDOM}=require('jsdom');
const root=path.resolve(__dirname,'..');
const resolve=Module._resolveFilename;
Module._resolveFilename=function(name,...rest){return resolve.call(this,name.startsWith('@/')?path.join(root,name.slice(2)):name,...rest)};
require.extensions['.ts']=require.extensions['.tsx']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f);
const dom=new JSDOM('<main></main>',{url:'https://fixture.example/owner/members',pretendToBeVisual:true});
const {window}=dom;
global.self=window;
global.ResizeObserver=class { observe(){} unobserve(){} disconnect(){} };
global.navigator??=window.navigator;
Object.assign(global,{window,document:window.document,localStorage:window.localStorage,IS_REACT_ACT_ENVIRONMENT:true,requestAnimationFrame:window.requestAnimationFrame,cancelAnimationFrame:window.cancelAnimationFrame});
const React=require('react');
const {act}=React;
const nav=require.resolve('next/navigation');
require.cache[nav]={exports:{useRouter:()=>({}),useSearchParams:()=>new URLSearchParams(),usePathname:()=>'/owner/members'}};
const {MembersContent}=require('../app/owner/members/MembersContent.tsx');
const {initial,all}=JSON.parse(fs.readFileSync(0,'utf8'));
let file,downloads=0,requests=[],responses=[];
global.fetch=async (path,options)=>{
  assert.equal(path,'/api/owner/members/directory');
  const body=JSON.parse(options.body);requests.push(body);
  if(body.exportAll && responses.length){
    const next=responses.shift();
    if(next instanceof Error) throw next;
    return next;
  }
  return Response.json(body.exportAll?all:initial);
};
URL.createObjectURL=blob=>{file=blob;return 'blob:fixture'};
window.HTMLAnchorElement.prototype.click=function(){assert.match(this.download,/^members-.*\.csv$/);downloads++};
const view=require('react-dom/client').createRoot(document.querySelector('main'));
(async()=>{
  await act(async()=>view.render(React.createElement(MembersContent,{members:initial.members,initial})));
  const button=[...document.querySelectorAll('button')].find(el=>el.textContent.trim()==='Export');
  await act(async()=>button.click());
  assert.equal(requests.filter(r=>r.exportAll).length,1);assert.equal(downloads,1);
  const csv=await file.text();assert.doesNotMatch(csv,/Frisco/i);
  const rows=csv.trim().split('\n').slice(1);
  assert.equal(rows.length,24);assert.equal(new Set(rows.map(row=>row.split(',')[0])).size,24);
  assert.ok(rows.every(row=>row.includes('Sample Plano')));
  assert.match(document.body.textContent,/Exported 24 plans as CSV/);
  console.log('Members Export click: 24 distinct Plano rows, zero Frisco, success toast');
  const failure=status=>Response.json({error:'unavailable'},{status});
  for(const [fixture,attempts,success] of [
    [[failure(503)],2,true],
    [[new TypeError('Failed to fetch')],2,true],
    [[failure(503),failure(503)],2,false],
    [[failure(403)],1,false],
    [[failure(401)],1,false],
    [[Response.json(initial)],1,false],
  ]){
    responses=fixture;requests=[];downloads=0;file=null;
    await act(async()=>{
      button.click();
      if(attempts>1) await new Promise(resolve=>setTimeout(resolve,400));
    });
    assert.equal(button.disabled,false);
    assert.equal(requests.length,attempts);
    assert.equal(requests[0].exportAll,true);
    if(attempts>1) assert.deepEqual(requests[1],requests[0]);
    assert.equal(downloads,success?1:0);
    if(success) assert.equal(await file.text(),csv);
    else assert.match(document.body.textContent,/Export failed. No file created. Please retry./);
  }
  console.log('Members Export: bounded retry, denial and incomplete-page checks passed');
})().finally(async()=>{await act(async()=>view.unmount());window.close()});
