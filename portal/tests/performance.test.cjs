const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {answerStream,readAnswer}=require('../lib/assistant/answerStream.ts');
const {visiblePoll}=require('../lib/visiblePoll.ts');
const {once,traces}=require('../lib/performance.ts');
test('request promises are single-flight and isolated even for the same id',async()=>{
  let reads=0;
  const run=()=>traces.run({memo:new Map()},async()=>{
    const fetch=()=>once('live:same',async()=>++reads);
    return Promise.all([fetch(),fetch()]);
  });
  assert.deepEqual(await Promise.all([run(),run()]),[[1,1],[2,2]]);
});
test('answer streaming delivers progress before completion; conflict is not reinterpreted',async()=>{
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const events=[];
  const stream=answerStream(async send=>{send({tool:'Members'});send({answer:'Two athletes.'});await gate;return Response.json({turns:[]})});
  const response=readAnswer(stream,frame=>events.push(frame));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events,[{accepted:true},{tool:'Members'},{answer:'Two athletes.'}]);
  release();assert.deepEqual(await (await response).json(),{turns:[]});
  const conflict=Response.json({repeated:true},{status:409});
  assert.equal(await readAnswer(conflict,()=>assert.fail()),conflict);
});
test('hidden tabs lose timers, resume once even when focus also fires, clean up on exit',()=>{
  const active=new Set();global.document=new EventTarget();global.window=new EventTarget();
  window.setInterval=(fn,delay)=>{assert.equal(delay,30000);active.add(fn);return fn};window.clearInterval=id=>active.delete(id);
  let ticks=0;
  const stop=visiblePoll(()=>ticks++,30000,true);
  assert.equal(active.size,1);
  document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));
  assert.equal(active.size,0);assert.equal(ticks,0);
  document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));
  assert.equal(ticks,1);assert.equal(active.size,1);
  stop();document.dispatchEvent(new Event('visibilitychange'));assert.equal(ticks,1);assert.equal(active.size,0);
});
