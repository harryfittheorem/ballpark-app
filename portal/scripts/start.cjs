process.env.NODE_ENV = process.env.NODE_ENV || 'production';
const boot=performance.now();
const http=require('node:http');
const next=require('next');
const {staticAssets}=require('./static-assets.cjs');
const arg=process.argv.findIndex(v=>v==='--port'||v==='-p');
const port=Number(arg<0?process.env.PORT||3000:process.argv[arg+1]);
async function start(){
  const app=next({dev:false,hostname:'0.0.0.0',port});
  await app.prepare();
  const assets=await staticAssets('.next-build/static');
  const handle=app.getRequestHandler();
  const server=http.createServer(async(req,res)=>{
    try{if(!await assets(req,res))await handle(req,res);}
    catch{if(!res.headersSent)res.writeHead(500);res.end();console.error('Portal request failed');}
  });
  server.on('upgrade',app.getUpgradeHandler());
  server.listen(port,'0.0.0.0',()=>{globalThis.portalBootMs=performance.now()-boot;console.log('Portal ready',port,`boot=${Math.round(globalThis.portalBootMs)}ms`);});
}
start().catch(e=>{console.error(e.name,e.code);process.exit(1);});
