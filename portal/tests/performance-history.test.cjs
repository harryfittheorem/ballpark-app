const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const React = require('react');
const {act} = React;
const root = path.resolve(__dirname,'..');
const resolve = require('node:module')._resolveFilename;
require('node:module')._resolveFilename = function(name,...args){
  return resolve.call(this,name.startsWith('@/')?path.join(root,name.slice(2)):name,...args);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f);
test('HQ history loads on demand, shows percentiles and removes stale results after denial',async t=>{
  const dom=new JSDOM('<main></main>',{url:'https://fixture.example/hq/settings'});
  global.navigator??=dom.window.navigator;
  Object.assign(global,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
  const view=require('react-dom/client').createRoot(document.querySelector('main'));
  t.after(async()=>{await act(async()=>view.unmount());dom.window.close();});
  const Panel=require('../app/hq/settings/PerformanceHistory.tsx').default;
  let calls=0;
  t.mock.method(global,'fetch',async url=>{
    assert.equal(url,'/api/hq/timings?hourly=1');
    if(++calls>1)return new Response(null,{status:403});
    return Response.json({storage:'recovered',delivery:'missing-recipient',hours:[{hour:'2026-12-23T04:00:00Z',area:'members',metric:'database',region:'unobserved',n:11,p50:101,p95:278,maximum:500}]});
  });
  await act(async()=>view.render(React.createElement(Panel)));
  assert.equal(calls,0);
  const click=()=>act(async()=>document.querySelector('button').click());
  await click();
  for(const text of ['saving again','Alerts are off','members','unobserved','278','2026-12-23 04:00'])assert.ok(document.body.textContent.includes(text),text);
  await click();
  assert.match(document.body.textContent,/could not load/);assert.doesNotMatch(document.body.textContent,/members|278/);
});
