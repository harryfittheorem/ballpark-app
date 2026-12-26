const {test}=require('node:test');
const ownerScope = require('../portal/tests/helpers/owner-scope-passthrough.cjs');
const assert=require('node:assert/strict');
const {createHmac,randomUUID}=require('node:crypto');
const {load,fixture}=require('./fixtures/billing-runtime.cjs');
const core=load('supabase/functions/_shared/billing-safety.ts');
const reconciliation=load('supabase/functions/_shared/billing-reconciliation.ts');

test('lost create response reuses unconfirmed intent; only one confirmation/collection',async()=>{
  const f=fixture();f.calls.loseCreate=true;
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'unknown');assert.equal(f.calls.confirms,0);
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'paid');assert.equal(f.calls.creates,1);assert.equal(f.calls.confirms,1);
});
test('lost confirmation response and failed ledger commit recover same payment',async()=>{
  const f=fixture();f.calls.loseConfirm=true;
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'unknown');
  f.calls.failSave=1;
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'unknown');
  await core.collectOne(f.db,f.stripe,f.o);
  assert.equal(f.o.state,'paid');assert.equal(f.calls.creates,1);assert.equal(f.calls.confirms,1);assert.equal(f.data.payment_events.length,1);
});
test('database failure saving intent prevents confirmation',async()=>{
  const f=fixture();f.calls.failSave=1;
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.calls.confirms,0);assert.equal(f.o.state,'unknown');
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.calls.creates,1);assert.equal(f.calls.confirms,1);
});
test('expired idempotency window freezes unknown creation rather than charging again',async()=>{
  const f=fixture();f.o.started_at=new Date(Date.now()-25*3600_000).toISOString();
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'blocked');assert.equal(f.calls.posts,0);
});
test('customer authentication and asynchronous processing are not new collectible failures',async()=>{
  const f=fixture();f.calls.auth=true;
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.o.state,'requires_action');
  await core.collectOne(f.db,f.stripe,f.o);assert.equal(f.calls.creates,1);assert.equal(f.calls.confirms,1);
  assert.equal(core.paymentState({status:'processing'}),'unknown');
  assert.equal(core.paymentState({status:'requires_payment_method'}),'failed');
});
test('readiness requires explicit card capability; customer/amount/tenant cannot cross merchants',async()=>{
  await assert.rejects(core.ready(async()=>({id:'acct_fixture',charges_enabled:true,payouts_enabled:true,capabilities:{transfers:'active'}}),'acct_fixture'),/cannot accept/);
  const f=fixture();
  assert.throws(()=>core.verifyPayment({id:'pi_wrong',amount:999,currency:'usd',customer:f.a.stripe_customer_id,metadata:{}},f.o),/mismatch/);
  await assert.rejects(core.ready(f.stripe,''),/originating/);
});
test('full/partial refunds reserve amount, retain retry identity after lost response and never erase original gross',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);
  // Refund endpoint expands the actual confirmed payment charge.
  f.objects.get('pi_1').latest_charge={id:'ch_fixture',amount:10000,amount_refunded:0,disputed:false};
  const request={id:randomUUID(),payment:f.data.payment_events[0].id,tenant:f.a.tenant_id,actor:randomUUID(),amount:4000,reason:'Authorized test refund'};
  f.calls.loseRefund=true;
  await assert.rejects(core.refund(f.db,f.stripe,request),/Lost refund/);
  assert.equal(f.data.billing_adjustments[0].state,'unknown');
  assert.equal((await core.refund(f.db,f.stripe,request)).state,'succeeded');
  await core.refund(f.db,f.stripe,request);assert.equal(f.calls.refunds,1);
  await assert.rejects(core.refund(f.db,f.stripe,{...request,amount:5000}),/mismatch/);
  await assert.rejects(core.refund(f.db,f.stripe,{...request,id:randomUUID(),amount:7000}),/remaining/);
  await core.refund(f.db,f.stripe,{...request,id:randomUUID(),amount:6000});
  assert.equal(f.data.payment_events[0].amount_cents,10000);
  assert.equal(f.data.payment_events[0].status,'paid');
});
test('cross-tenant refund cannot reach provider; undefined amount and reason are rejected',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);const before=f.calls.posts;
  const request={id:randomUUID(),payment:f.data.payment_events[0].id,tenant:randomUUID(),actor:randomUUID(),amount:100,reason:'Fixture'};
  await assert.rejects(core.refund(f.db,f.stripe,request),/not found/);
  await assert.rejects(core.refund(f.db,f.stripe,{...request,reason:''}),/Explicit amount/);
  await assert.rejects(core.refund(f.db,f.stripe,{...request,amount:1.5}),/Explicit amount/);
  assert.equal(f.calls.posts,before);
});
test('reconciliation repairs missing cash ledger repeatedly without charging; retains fee and refund inputs separately',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);f.data.payment_events=[];
  const before=f.calls.posts;
  await reconciliation.reconcileAgreement(f.db,f.stripe,f.a,randomUUID());
  await reconciliation.reconcileAgreement(f.db,f.stripe,f.a,randomUUID());
  assert.equal(f.data.payment_events.length,1);assert.equal(f.calls.posts,before);
  assert.equal(f.data.billing_provider_inputs[0].gross_cents,10000);
  assert.equal(f.data.billing_provider_inputs[0].fee_cents,320);
  assert.equal(f.data.billing_provider_inputs[0].net_cents,9680);
});
test('charge.refunded records each partial refund once and leaves the paid receipt unchanged',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);
  f.objects.set('re_partial_a',{id:'re_partial_a',amount:4000,status:'succeeded',payment_intent:'pi_1',charge:'ch_fixture',metadata:{}});
  f.objects.set('re_partial_b',{id:'re_partial_b',amount:2500,status:'pending',payment_intent:'pi_1',charge:'ch_fixture',metadata:{}});
  const event={type:'charge.refunded',account:f.a.stripe_account_id,data:{object:{id:'ch_fixture'}}};
  await reconciliation.billingWebhook(f.db,f.stripe,event);
  await reconciliation.billingWebhook(f.db,f.stripe,event);
  const refunds=f.data.billing_adjustments.filter(x=>x.kind==='refund'&&x.stripe_object_id.startsWith('re_partial_'));
  assert.equal(refunds.length,2);
  assert.deepEqual(refunds.map(x=>x.amount_cents).sort((a,b)=>a-b),[2500,4000]);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].amount_cents,10000);
});
test('dispute created and closed keep a single adjustment row',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);
  f.objects.set('dp_fixture',{id:'dp_fixture',amount:10000,status:'needs_response',payment_intent:'pi_1',charge:'ch_fixture',reason:'fraudulent'});
  const base={account:f.a.stripe_account_id,data:{object:{id:'dp_fixture'}}};
  await reconciliation.billingWebhook(f.db,f.stripe,{type:'charge.dispute.created',...base});
  await reconciliation.billingWebhook(f.db,f.stripe,{type:'charge.dispute.created',...base});
  f.objects.get('dp_fixture').status='lost';
  await reconciliation.billingWebhook(f.db,f.stripe,{type:'charge.dispute.closed',...base});
  const disputes=f.data.billing_adjustments.filter(x=>x.kind==='dispute');
  assert.equal(disputes.length,1);
  assert.equal(disputes[0].amount_cents,10000);
  assert.equal(disputes[0].state,'lost');
  assert.equal(disputes[0].stripe_object_id,'dp_fixture');
  assert.equal(f.data.payment_events[0].status,'paid');
});
test('duplicate and out-of-order refund/dispute webhooks retrieve current provider state',async()=>{
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);
  f.objects.set('re_external',{id:'re_external',amount:2000,status:'succeeded',payment_intent:'pi_1',charge:'ch_fixture',metadata:{}});
  const event={type:'refund.updated',account:f.a.stripe_account_id,data:{object:{id:'re_external',status:'pending'}}};
  await reconciliation.billingWebhook(f.db,f.stripe,event);await reconciliation.billingWebhook(f.db,f.stripe,event);
  assert.equal(f.data.billing_adjustments.length,1);assert.equal(f.data.billing_adjustments[0].state,'succeeded');
  f.objects.set('dp_fixture',{id:'dp_fixture',amount:8000,status:'lost',payment_intent:'pi_1',charge:'ch_fixture',reason:'fraudulent'});
  await reconciliation.billingWebhook(f.db,f.stripe,{type:'charge.dispute.updated',account:f.a.stripe_account_id,data:{object:{id:'dp_fixture',status:'under_review'}}});
  assert.equal(f.data.billing_adjustments.find(x=>x.kind==='dispute').state,'lost');
  assert.equal(f.data.payment_events[0].status,'paid');
});
test('old failed invoice cannot regress recovered invoice; unbound and missing merchant events fail closed',async()=>{
  const f=fixture();f.objects.set('in_current',{id:'in_current',customer:f.a.stripe_customer_id,subscription:'sub_fixture',status:'paid'});
  assert.equal(await reconciliation.billingWebhook(f.db,f.stripe,{
    type:'invoice.payment_failed',account:f.a.stripe_account_id,data:{object:{id:'in_current',subscription:'sub_fixture'}},
  }),true);
  await assert.rejects(reconciliation.billingWebhook(f.db,f.stripe,{
    type:'customer.subscription.created',account:'acct_wrong',data:{object:{id:'sub_fixture',metadata:{membership_id:f.a.membership_id}}},
  }),/Unverified merchant/);
  await assert.rejects(reconciliation.billingWebhook(f.db,f.stripe,{
    type:'customer.subscription.created',data:{object:{id:'sub_fixture',metadata:{membership_id:f.a.membership_id}}},
  }),/missing originating/);
});
test('invoice write-off and waiver endpoint cannot change ledger or provider',async()=>{
  let authorized=true;let dbCalls=0;
  const handler=load('portal/app/api/owner/payments/waive/route.ts',{
    'next/server':{NextResponse:{json:(body,opts)=>Response.json(body,opts)}},
    ...ownerScope,
    '@/lib/ownerAccess':{requireOwnerContext:async()=>{if(!authorized)throw Error('Forbidden');return{tenantId:randomUUID(),user:{id:randomUUID()}};}},
    '@/lib/supabase/serviceClient':{createServiceClient:()=>{dbCalls++;throw Error('Must not write');}},
  });
  const res=await handler.POST();assert.equal(res.status,409);assert.match((await res.json()).error,/does not stop Stripe/);
  authorized=false;await assert.rejects(handler.POST(),/Forbidden/);assert.equal(dbCalls,0);
});
test('actual signed renewal webhook repairs cash ledger, recovers membership and preserves original period semantics',async()=>{
  const {createHmac}=require('node:crypto');
  const f=fixture();await core.collectOne(f.db,f.stripe,f.o);
  f.data.payment_events=[];
  f.objects.set('in_current',{id:'in_current',subscription:'sub_fixture',customer:f.a.stripe_customer_id,
    status:'paid',payment_intent:'pi_1',amount_paid:10000,currency:'usd',period_end:1,
    lines:{data:[{period:{end:2000000000}}]}});
  let handler;
  load('supabase/functions/stripe-webhook/index.ts',{
    'npm:@supabase/supabase-js@2':{createClient:()=>f.db},
    __serve:h=>handler=h,
    __fetch:async(url,init={})=>{
      const u=new URL(url);
      return Response.json(await f.stripe(u.pathname.replace('/v1/','')+u.search,
        init.headers?.['Stripe-Account'],init.body?Object.fromEntries(new URLSearchParams(init.body)):undefined,
        init.headers?.['Idempotency-Key']));
    },
  });
  const body=JSON.stringify({type:'invoice.payment_succeeded',account:f.a.stripe_account_id,data:{object:{id:'in_current',subscription:'sub_fixture'}}});
  const t=Math.floor(Date.now()/1000);
  const signature=createHmac('sha256','whsec_fixture').update(`${t}.${body}`).digest('hex');
  const request=()=>new Request('https://fixture.invalid/webhook',{method:'POST',body,headers:{'stripe-signature':`t=${t},v1=${signature}`}});
  assert.equal((await handler(request())).status,200);
  assert.equal(f.data.memberships[0].status,'active');
  assert.equal(f.data.memberships[0].next_billing_at,new Date(2000000000*1000).toISOString());
  assert.equal((await handler(request())).status,200);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].billing_agreement_id,f.a.id);
  const invalid=await handler(new Request('https://fixture.invalid/webhook',{method:'POST',body,headers:{'stripe-signature':'invalid'}}));
  assert.equal(invalid.status,401);
});
test('invoice and payment events record through today\'s handler when billing safety tables are absent',async()=>{
  const f=fixture();
  hideBillingSafetyTables(f.db);
  const handler=webhookHandler(f.db,f.stripe);
  const invoice={
    type:'invoice.payment_succeeded',account:f.a.stripe_account_id,
    data:{object:{id:'in_kiosk',subscription:'sub_fixture',customer:f.a.stripe_customer_id,
      amount_paid:10000,currency:'usd',payment_intent:'pi_kiosk'}},
  };
  const paid=await handler(signedRequest(invoice));
  assert.equal(paid.status,200);
  assert.equal((await paid.json()).ok,true);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].stripe_invoice_id,'in_kiosk');
  assert.equal(f.data.payment_events[0].amount_cents,10000);
  assert.equal(f.data.payment_events[0].billing_agreement_id,undefined);
  assert.equal(f.data.memberships[0].status,'active');
  assert.equal(f.data.billing_adjustments.length,0);
  const replay=await handler(signedRequest(invoice));
  assert.equal(replay.status,200);
  assert.equal(f.data.payment_events.length,1);

  const orderId=randomUUID();
  f.data.orders=[{id:orderId,status:'payment_pending',stripe_payment_intent_id:'pi_store',payment_method:'card',product_id:null}];
  const store=await handler(signedRequest({
    type:'payment_intent.succeeded',account:f.a.stripe_account_id,
    data:{object:{id:'pi_store',amount:2500,amount_received:2500,currency:'usd',metadata:{}}},
  }));
  assert.equal(store.status,200);
  assert.equal(f.data.orders[0].status,'ordered');
  assert.equal(f.data.orders[0].amount_paid_cents,2500);
  assert.equal(f.data.payment_events.length,1);
});
test('refund and dispute events still record adjustments when reconciliation tables are absent',async()=>{
  const f=fixture();
  await core.collectOne(f.db,f.stripe,f.o);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  hideBillingSafetyTables(f.db);
  f.objects.set('re_webhook',{id:'re_webhook',amount:4000,status:'succeeded',payment_intent:'pi_1',charge:'ch_fixture',metadata:{}});
  f.objects.set('dp_webhook',{id:'dp_webhook',amount:10000,status:'needs_response',payment_intent:'pi_1',charge:'ch_fixture',reason:'fraudulent'});
  const handler=webhookHandler(f.db,f.stripe);
  const refund=await handler(signedRequest({type:'charge.refunded',account:f.a.stripe_account_id,data:{object:{id:'ch_fixture'}}}));
  assert.equal(refund.status,200);
  const refunds=f.data.billing_adjustments.filter(row=>row.kind==='refund');
  assert.equal(refunds.length,1);
  assert.equal(refunds[0].amount_cents,4000);
  assert.equal(refunds[0].stripe_object_id,'re_webhook');
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  const dispute=await handler(signedRequest({type:'charge.dispute.created',account:f.a.stripe_account_id,data:{object:{id:'dp_webhook'}}}));
  assert.equal(dispute.status,200);
  const disputes=f.data.billing_adjustments.filter(row=>row.kind==='dispute');
  assert.equal(disputes.length,1);
  assert.equal(disputes[0].state,'needs_response');
  assert.equal(disputes[0].amount_cents,10000);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].amount_cents,10000);
});
test('an invoice payload without payment_intent still links the refund and an early dispute',async()=>{
  const f=fixture();
  hideBillingSafetyTables(f.db);
  f.objects.set('in_link',{id:'in_link',subscription:'sub_fixture',customer:f.a.stripe_customer_id,
    status:'paid',payment_intent:'pi_link',amount_paid:14900,currency:'usd'});
  f.objects.set('dp_link',{id:'dp_link',amount:14900,status:'needs_response',payment_intent:'pi_link',charge:'ch_fixture',reason:'fraudulent'});
  const handler=webhookHandler(f.db,f.stripe);
  const paid=await handler(signedRequest({
    type:'invoice.payment_succeeded',account:f.a.stripe_account_id,
    data:{object:{id:'in_link',subscription:'sub_fixture',customer:f.a.stripe_customer_id,amount_paid:14900,currency:'usd'}},
  }));
  assert.equal(paid.status,200);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].stripe_invoice_id,'in_link');
  assert.equal(f.data.payment_events[0].stripe_payment_intent_id,'pi_link');
  assert.equal(f.data.payment_events[0].stripe_account_id,f.a.stripe_account_id);
  const dispute=f.data.billing_adjustments.find(row=>row.kind==='dispute');
  assert.equal(dispute.stripe_object_id,'dp_link');
  assert.equal(dispute.amount_cents,14900);
  assert.equal(dispute.state,'needs_response');
  assert.equal(dispute.payment_event_id,f.data.payment_events[0].id);
  f.objects.set('re_link',{id:'re_link',amount:14900,status:'succeeded',payment_intent:'pi_link',charge:'ch_fixture',metadata:{}});
  const refund=await handler(signedRequest({type:'charge.refunded',account:f.a.stripe_account_id,data:{object:{id:'ch_fixture'}}}));
  assert.equal(refund.status,200);
  const refundRow=f.data.billing_adjustments.find(row=>row.kind==='refund'&&row.stripe_object_id==='re_link');
  assert.equal(refundRow.amount_cents,14900);
  assert.equal(refundRow.payment_event_id,f.data.payment_events[0].id);
  assert.equal(f.data.payment_events.length,1);
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].amount_cents,14900);
});
test('a receipt saved without a payment intent still records the refund from the charge invoice',async()=>{
  const f=fixture();
  const paymentId=randomUUID();
  f.data.payment_events.push({id:paymentId,tenant_id:f.a.tenant_id,stripe_account_id:f.a.stripe_account_id,
    stripe_invoice_id:'in_gap',stripe_payment_intent_id:null,status:'paid',amount_cents:10000});
  f.objects.set('ch_gap',{id:'ch_gap',invoice:'in_gap',payment_intent:'pi_gap',amount:10000});
  f.objects.set('re_gap',{id:'re_gap',amount:10000,status:'succeeded',payment_intent:'pi_gap',charge:'ch_gap',metadata:{}});
  const handled=await reconciliation.billingWebhook(f.db,f.stripe,{
    type:'charge.refunded',account:f.a.stripe_account_id,data:{object:{id:'ch_gap'}},
  });
  assert.equal(handled,true);
  const refund=f.data.billing_adjustments.find(row=>row.kind==='refund');
  assert.equal(refund.stripe_object_id,'re_gap');
  assert.equal(refund.payment_event_id,paymentId);
  assert.equal(f.data.payment_events[0].stripe_payment_intent_id,'pi_gap');
  assert.equal(f.data.payment_events[0].status,'paid');
  assert.equal(f.data.payment_events[0].amount_cents,10000);
});
test('a real invoice reconciliation mismatch still retries and does not write a cash receipt',async()=>{
  const f=fixture();
  f.data.payment_events=[];
  f.objects.set('in_mismatch',{id:'in_mismatch',subscription:'sub_fixture',customer:'cus_other',status:'paid',payment_intent:'pi_1',amount_paid:10000,currency:'usd'});
  const handler=webhookHandler(f.db,f.stripe);
  const response=await handler(signedRequest({
    type:'invoice.payment_succeeded',account:f.a.stripe_account_id,
    data:{object:{id:'in_mismatch',subscription:'sub_fixture',amount_paid:10000}},
  }));
  assert.equal(response.status,503);
  assert.equal((await response.json()).error.code,'billing_reconciliation_required');
  assert.equal(f.data.payment_events.length,0);
  assert.equal(f.data.memberships[0].status,'payment_overdue');
});
test('actual cancellation handler uses bound merchant and rejects editable staff claims',async()=>{
  const f=fixture();
  const claims={app_role:'owner',tenant_id:f.a.tenant_id};
  let handler;
  const client=(_url,key)=>key==='service-fixture'?f.db:{
    auth:{getUser:async()=>({data:{user:{id:f.a.family_id,user_metadata:{app_role:'owner'},app_metadata:{}}}})},
  };
  const calls=[];
  load('supabase/functions/stripe-cancel-subscription/index.ts',{
    'npm:@supabase/supabase-js@2':{createClient:client},__serve:h=>handler=h,
    __fetch:async(url,init)=>{calls.push({url,init});return Response.json({id:'sub_fixture',cancel_at:2000000000});},
  });
  const request=()=>new Request('https://fixture.invalid/cancel',{method:'POST',
    headers:{Authorization:`Bearer verified.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`},
    body:JSON.stringify({membership_id:f.a.membership_id})});
  // Original merchant binding is authoritative even if a stale location read differs.
  f.data.locations[0].stripe_account_id='acct_wrong';
  assert.equal((await handler(request())).status,200);
  assert.equal(calls[0].init.headers['Stripe-Account'],f.a.stripe_account_id);
  assert.match(calls[0].init.body,/cancel_at_period_end=true/);
  claims.app_role='parent';
  assert.equal((await handler(request())).status,403);assert.equal(calls.length,1);
  claims.app_role='owner';claims.tenant_id=randomUUID();
  assert.equal((await handler(request())).status,404);assert.equal(calls.length,1);
});
test('actual card setup uses original merchant despite primary-location drift and never falls back to platform',async()=>{
  const f=fixture();let handler;const requests=[];
  load('supabase/functions/stripe-setup-intent/index.ts',{
    'npm:@supabase/supabase-js@2':{createClient:(_url,key)=>key==='service-fixture'?f.db:{
      auth:{getUser:async()=>({data:{user:{id:f.a.family_id}}})}}},
    __serve:h=>handler=h,
    __fetch:async(url,init={})=>{
      requests.push({url,init});
      if(url.includes('/accounts/'))return Response.json({id:f.a.stripe_account_id,charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}});
      if(url.endsWith('/ephemeral_keys'))return Response.json({secret:'ek_fixture'});
      if(url.endsWith('/setup_intents'))return Response.json({client_secret:'seti_fixture_secret'});
      throw Error('Unexpected card setup request');
    },
  });
  f.data.families[0].primary_location_id=randomUUID();
  const request=()=>new Request('https://fixture.invalid/setup',{method:'POST',headers:{Authorization:'Bearer verified.fixture'},body:'{}'});
  let response=await handler(request());assert.equal(response.status,200);
  assert.equal((await response.json()).stripe_account_id,f.a.stripe_account_id);
  assert.equal(requests.find(x=>x.url.endsWith('/setup_intents')).init.headers['Stripe-Account'],f.a.stripe_account_id);
  f.data.billing_agreements=[];
  response=await handler(request());assert.equal(response.status,500);
  assert.equal(requests.filter(x=>x.url.endsWith('/setup_intents')).length,1);
});

function signedRequest(body) {
  const raw=JSON.stringify(body);
  const t=Math.floor(Date.now()/1000);
  const signature=createHmac('sha256','whsec_fixture').update(`${t}.${raw}`).digest('hex');
  return new Request('https://fixture.invalid/webhook',{method:'POST',body:raw,headers:{'stripe-signature':`t=${t},v1=${signature}`}});
}

function webhookHandler(db, stripe) {
  let handler;
  load('supabase/functions/stripe-webhook/index.ts',{
    'npm:@supabase/supabase-js@2':{createClient:()=>db},
    __serve:h=>{handler=h;},
    __fetch:async(url,init={})=>{
      const u=new URL(url);
      return Response.json(await stripe(u.pathname.replace('/v1/','')+u.search,
        init.headers?.['Stripe-Account'],init.body?Object.fromEntries(new URLSearchParams(init.body)):undefined,
        init.headers?.['Idempotency-Key']));
    },
  });
  return handler;
}

function hideBillingSafetyTables(db) {
  const realFrom=db.from.bind(db);
  db.from=(table)=>{
    if(table==='billing_agreements'||table==='billing_reconciliation') return missingTableQuery(table);
    return realFrom(table);
  };
}

test('missing billing_bind falls back instead of blocking destination charges', async () => {
  const missing = { rpc: async () => ({ error: { message: 'Could not find the function public.billing_bind(p_membership, p_tenant) in the schema cache' } }) };
  assert.equal(await core.agreementIfSchemaReady(missing, 'membership', 'tenant'), null);
  assert.equal(core.missingBillingSafetySchema(new Error('Could not find the function public.billing_bind(p_membership, p_tenant) in the schema cache')), true);
  const legacy = { rpc: async () => ({ error: { message: 'Legacy merchant ownership requires verified adoption before billing' } }) };
  await assert.rejects(core.agreementIfSchemaReady(legacy, 'membership', 'tenant'), /Legacy merchant ownership/);
  const readyDb = { rpc: async () => ({ data: { id: 'agreement' } }) };
  assert.deepEqual(await core.agreementIfSchemaReady(readyDb, 'membership', 'tenant'), { id: 'agreement' });
});

function missingTableQuery(table) {
  const error={message:`Could not find the table 'public.${table}' in the schema cache`,code:'PGRST205'};
  const query={
    select(){return query;},eq(){return query;},in(){return query;},is(){return query;},
    neq(){return query;},not(){return query;},order(){return query;},limit(){return query;},
    single(){return query;},maybeSingle(){return query;},update(){return query;},
    insert(){return query;},upsert(){return query;},
    then(resolve,reject){return Promise.resolve({data:null,error}).then(resolve,reject);},
  };
  return query;
}
