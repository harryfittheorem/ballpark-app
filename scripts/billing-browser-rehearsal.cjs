// Standalone, synthetic-only acceptance server. NEVER imports app credentials,
// shared Supabase clients, or a live Stripe transport. Not a production route.
const http = require('node:http');
const path = require('node:path');
const { buildSync } = require('../artifacts/mockup-sandbox/node_modules/esbuild');
const { load, fixture } = require('../tests/fixtures/billing-runtime.cjs');
const core = load('supabase/functions/_shared/billing-safety.ts');

async function main() {
  const f = fixture();
  await core.collectOne(f.db,f.stripe,f.o);
  f.objects.get('pi_1').latest_charge={id:'ch_fixture',payment_intent:'pi_1',currency:'usd',amount:10000,amount_refunded:0,disputed:false,
    balance_transaction:{id:'txn_fixture',fee:320,net:9680}};
  const js = buildSync({
    stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BillingSafetyPanel} from './portal/app/owner/billing/BillingSafetyPanel';
      createRoot(document.getElementById('root')).render(<BillingSafetyPanel/>);`,
      resolveDir:path.resolve(__dirname,'..'),loader:'tsx'},
    bundle:true,write:false,jsx:'automatic',minify:false,
    alias:{'@':path.resolve(__dirname,'../portal'),'react':path.dirname(require.resolve('react/package.json')),
      'react-dom':path.dirname(require.resolve('react-dom/package.json'))},
    nodePaths:[path.resolve(__dirname,'../portal/node_modules')],
    define:{'process.env.NODE_ENV':'"development"'},
  }).outputFiles[0].text;
  const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>Isolated billing acceptance</title><style>body{background:#171918;color:#eee;font:16px sans-serif;padding:24px;max-width:1100px;margin:auto}
    select,input{display:block;padding:12px;min-width:280px;background:#fff;color:#111;border:1px solid #999;border-radius:5px}button{cursor:pointer}</style></head>
    <body><h1>Isolated billing acceptance</h1><p>Only synthetic records and a fake provider. No real account, credentials, customer or money.</p>
    <div id="root"></div><script src="/app.js"></script></body></html>`;
  let owner=true;
  const route=load('portal/app/api/owner/payments/safety/route.ts',{
    'next/server':{NextResponse:{json:(body,options)=>Response.json(body,options)}},
    '@/lib/ownerAccess':{requireOwnerContext:async()=>{if(!owner)throw Error('Forbidden');return{tenantId:f.a.tenant_id,user:{id:f.a.family_id}};}},
    '@/lib/supabase/serviceClient':{createServiceClient:()=>f.db},
    '@/lib/stripe/billingSafety':{...core,billingSafetyEnabled:()=>true,
      reconcileAgreement:load('supabase/functions/_shared/billing-reconciliation.ts').reconcileAgreement,
      provider:()=>f.stripe},
  });
  const server=http.createServer(async(req,res)=>{
    try {
      if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return;}
      if(req.url==='/fixture/lose-next-refund'&&req.method==='POST'){f.calls.loseRefund=true;res.end('{}');return;}
      if(req.url==='/fixture/role'&&req.method==='POST'){owner=req.headers['x-fixture-role']!=='parent';res.end('{}');return;}
      if(req.url==='/fixture/evidence'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({
        calls:f.calls,payments:f.data.payment_events,adjustments:f.data.billing_adjustments}));return;}
      if(req.url==='/api/owner/payments/safety'){
        let response;
        if(req.method==='GET')response=await route.GET();
        else {
          let body='';for await(const part of req)body+=part;
          response=await route.POST(new Request('http://fixture/api/owner/payments/safety',{method:'POST',headers:{'Content-Type':'application/json'},body}));
        }
        res.writeHead(response.status,{'Content-Type':'application/json'});res.end(await response.text());return;
      }
      res.setHeader('Content-Type','text/html');res.end(html);
    } catch(e){res.writeHead(e.message==='Forbidden'?403:500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}
  });
  server.listen(5000,'0.0.0.0',()=>console.log('Isolated billing acceptance listening on 5000'));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
