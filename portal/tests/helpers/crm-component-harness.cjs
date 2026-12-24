const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),{createRequire}=Module;
const ts=require('typescript'),{webcrypto}=require('node:crypto');

// A small hook/effect driver for isolated UI regressions without a browser,
// real sessions, provider calls, DOM storage or additional dependencies.
exports.harness=(file,props,fetch)=>{
 const slots=[],effects=[],timers=new Map();let cursor=0,tree,nextTimer=0;
 const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
 const hooks={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;
   return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
  useRef(initial){const i=cursor++;return slots[i]??(slots[i]={current:initial});},
  useMemo(factory,deps){const i=cursor++;if(!slots[i]||!equal(slots[i].deps,deps))slots[i]={deps,value:factory()};return slots[i].value;},
  useCallback(fn,deps){return hooks.useMemo(()=>fn,deps);},
  useEffect(effect,deps){const i=cursor++;if(!slots[i]||!equal(slots[i].deps,deps)){
   const previous=slots[i];slots[i]={deps};effects.push(()=>{previous?.cleanup?.();slots[i].cleanup=effect();});
  }},
 };
 // Resolve the app's '@/' alias for modules Node loads itself (nested components).
 if(!Module._resolveFilename.__crmAlias){const orig=Module._resolveFilename;Module._resolveFilename=function(r,...rest){
  if(typeof r==='string'&&r.startsWith('@/'))r=path.join(__dirname,'../..',r.slice(2));return orig.call(this,r,...rest);};Module._resolveFilename.__crmAlias=true;}
 if(!require.extensions['.css'])require.extensions['.css']=m=>{m.exports={};};
 // Sibling components are .tsx; register it so relative imports (e.g. './CRMCustomMerge') resolve.
 if(!require.extensions['.tsx'])require.extensions['.tsx']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
 const filename=path.resolve(file),local=createRequire(filename),module={exports:{}};
 const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true,
 }}).outputText;
 new Function('require','module','exports','fetch','setInterval','clearInterval','crypto',compiled)(
  name=>name==='react'?hooks:local(name),module,module.exports,fetch,
  (fn,delay)=>{const id=++nextTimer;timers.set(id,{fn,delay});return id;},id=>timers.delete(id),webcrypto);
 const render=()=>{cursor=0;tree=module.exports.default(props);while(effects.length)effects.shift()();return tree;};
 const flush=async()=>{for(let i=0;i<4;i++){render();await new Promise(setImmediate);}return render();};
 const all=node=>node==null||typeof node==='boolean'?[]:Array.isArray(node)?node.flatMap(n=>all(n)):
  typeof node==='object'?[node,...all(node.props?.children)]:[];
 const text=node=>node==null||typeof node==='boolean'?'':Array.isArray(node)?node.map(text).join(''):
  typeof node==='object'?text(node.props?.children):String(node);
 return {flush,render,timers,all:()=>all(tree),text:()=>text(tree),
  button:label=>all(tree).find(n=>n.type==='button'&&text(n).includes(label)),
  dispose(){for(const slot of slots)slot?.cleanup?.();timers.clear();},
 };
};
