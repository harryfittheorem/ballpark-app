const fs=require('node:fs/promises');
const path=require('node:path');
const zlib=require('node:zlib');
const {promisify}=require('node:util');
const types={js:'application/javascript; charset=utf-8',css:'text/css; charset=utf-8',woff2:'font/woff2'};
const safe=/^(?:chunks|css|media)\/(?:[\w@().\[\]-]+\/)*[\w@().\[\]-]*[a-f0-9]{8,}[\w.-]*\.(js|css|woff2)$/i;
function encoding(header='') {
  const quality=new Map();
  for(const part of header.toLowerCase().split(',')){
    const [name,param]=part.trim().split(/\s*;\s*/);
    quality.set(name,param?Number(param.replace(/^q=/,'')):1);
  }
  const q=name=>quality.get(name)??quality.get('*')??0;
  return ['br','gzip'].filter(name=>q(name)>0).sort((a,b)=>q(b)-q(a))[0];
}
// Enumerate build output, never map arbitrary request paths onto disk.
async function staticAssets(root){
  const files=new Set((await fs.readdir(root,{recursive:true})).filter(f=>safe.test(f)));
  const cache=new Map();let bytes=0;
  return async function serve(req,res){
    if(!['GET','HEAD'].includes(req.method)||req.headers.range||!req.url.startsWith('/_next/static/'))return false;
    const file=req.url.split('?')[0].slice('/_next/static/'.length).replace(/%5B/ig,'[').replace(/%5D/ig,']');
    if(!files.has(file))return false;
    const ext=file.split('.').pop();
    const codec=ext==='woff2'?undefined:encoding(req.headers['accept-encoding']);
    const key=codec+':'+file;
    let body=cache.get(key);
    if(!body){
      const raw=await fs.readFile(path.join(root,file));
      body=codec==='br'?await promisify(zlib.brotliCompress)(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}}):codec==='gzip'?await promisify(zlib.gzip)(raw):raw;
      if(!cache.has(key)&&bytes+body.length<=32*1024*1024){cache.set(key,body);bytes+=body.length;}
    }
    res.writeHead(200,{'Content-Type':types[ext],'Content-Length':body.length,'Vary':'Accept-Encoding',
      'Cache-Control':'public, max-age=31536000, immutable',...(codec?{'Content-Encoding':codec}:{})});
    res.end(req.method==='HEAD'?undefined:body);return true;
  };
}
module.exports={staticAssets,encoding};
