// Modern browser document dependencies (not a substitute for browser network idle).
import {gzipSync} from 'node:zlib';
const base = new URL(process.argv[2]);
if(base.hostname!=='127.0.0.1'||base.protocol!=='http:') throw Error('Only isolated builds');
const read=async path=>{
  const start=performance.now();
  const response=await fetch(new URL(path,base),{redirect:'manual'});
  const text=await response.text();
  return {text,total:performance.now()-start,status:response.status,timing:response.headers.get('server-timing')};
};
for(const path of ['/login','/hq/agents','/api/owner/families','/favicon.ico']) {
  const samples=[];for(let i=0;i<5;i++) samples.push(await read(path));
  const {text,timing,status}=samples[0];
  console.log(path,{status,timing,first:samples[0].total,warm:samples.slice(1).map(s=>s.total)});
  if(path!=='/login') continue;
  const assets=new Set([...text.matchAll(/<(?:script|link) [^>]*>/g)].filter(([tag])=>!tag.includes('noModule')).map(([tag])=>tag.match(/(?:href|src)="(\/_next\/static\/[^"?]+\.(?:js|css|woff2))/)?.[1]).filter(Boolean));
  for(const [,font] of text.matchAll(/(\/_next\/static\/media\/[a-zA-Z0-9_.-]+\.woff2)/g))assets.add(font);
  const sizes={html:gzipSync(text).length};let checked=false;
  for(const asset of assets){
    const response=await fetch(new URL(asset,base),{headers:{'Accept-Encoding':'br'},redirect:'error'});
    if(!response.ok)throw Error('Missing asset');
    const ext=asset.split('.').pop();const b=Buffer.from(await response.arrayBuffer());
    if(!checked&&ext==='js'){console.log('encoding',response.headers.get('content-encoding'),'cache',response.headers.get('cache-control'));checked=true;}
    sizes[ext]=(sizes[ext]??0)+(ext==='woff2'?b.length:gzipSync(b).length);
  }
  console.log(sizes,Object.values(sizes).reduce((a,b)=>a+b));
}
