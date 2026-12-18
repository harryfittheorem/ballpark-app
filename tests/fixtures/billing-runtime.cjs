const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { randomUUID, webcrypto } = require('node:crypto');
function load(relative, overrides = {}, cache = new Map()) {
  const file = path.resolve(__dirname, '../..', relative);
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  cache.set(file, exports);
  const mockedRequire = name => {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (name.startsWith('.')) return load(path.relative(path.resolve(__dirname, '../..'),
      path.resolve(path.dirname(file), name.endsWith('.ts') ? name : `${name}.ts`)), overrides, cache);
    return require(name);
  };
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'), {compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,
  }}).outputText;
  const env={BILLING_SAFETY_ENABLED:'true',STRIPE_SECRET_KEY:'sk_test_fixture',SUPABASE_SERVICE_ROLE_KEY:'service-fixture',
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'anon-fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',...overrides.__env};
  new Function('require','exports','crypto','process','fetch','Deno',code)(mockedRequire,exports,webcrypto,
    {env},overrides.__fetch ?? fetch,{env:{get:k=>env[k]},serve:overrides.__serve ?? (()=>{})});
  return exports;
}
const merchant = {id:randomUUID(),membership_id:randomUUID(),tenant_id:randomUUID(),family_id:randomUUID(),
  stripe_account_id:'acct_fixture',stripe_customer_id:'cus_fixture',location_id:randomUUID()};
function fixture() {
  const a={...merchant,id:randomUUID(),membership_id:randomUUID()};
  const o={id:randomUUID(),claim_token:randomUUID(),agreement_id:a.id,amount_cents:10000,currency:'usd',
    started_at:new Date().toISOString(),stripe_payment_intent_id:null,state:'processing',merchant:a};
  const data={billing_agreements:[a],billing_obligations:[o],payment_events:[],billing_adjustments:[],
    billing_reconciliation:[],billing_provider_inputs:[],billing_requests:[],
    families:[{id:a.family_id,tenant_id:a.tenant_id,parent_user_id:a.family_id,primary_location_id:a.location_id}],
    locations:[{id:a.location_id,stripe_account_id:a.stripe_account_id,stripe_onboarding_status:'connected'}],
    memberships:[{id:a.membership_id,tenant_id:a.tenant_id,family_id:a.family_id,stripe_subscription_id:'sub_fixture',
      status:'payment_overdue',payment_failure_count:0,plan_name:'Fixture plan',families:{primary_location_id:a.location_id}}]};
  const calls={creates:0,confirms:0,refunds:0,posts:0,failSave:0,loseConfirm:false,loseCreate:false,loseRefund:false,auth:false};
  const objects=new Map(), keys=new Map();
  class Query {
    constructor(table) {this.table=table;this.filters=[];this.mode='select';this.one=false;}
    select(){return this;} eq(k,v){this.filters.push(x=>x[k]===v);return this;}
    in(k,v){this.filters.push(x=>v.includes(x[k]));return this;}
    is(k,v){this.filters.push(x=>(x[k]??null)===v);return this;}
    neq(k,v){this.filters.push(x=>x[k]!==v);return this;}
    not(k,_op,v){this.filters.push(x=>x[k]!==v);return this;}
    order(){return this;} limit(){return this;} single(){this.one=true;return this;} maybeSingle(){this.one=true;return this;}
    update(v){this.mode='update';this.values=v;return this;} insert(v){this.mode='insert';this.values=v;return this;}
    upsert(v){this.mode='upsert';this.values=v;return this;}
    then(resolve,reject) {
      try {
        const table=data[this.table]??(data[this.table]=[]);
        let rows=table.filter(x=>this.filters.every(f=>f(x)));
        if(this.mode==='update') rows.forEach(x=>Object.assign(x,this.values));
        if(this.mode==='insert') {const v={id:randomUUID(),...this.values};table.push(v);rows=[v];}
        if(this.mode==='upsert') {
          let v=table.find(x=>this.values.stripe_object_id ? x.stripe_object_id===this.values.stripe_object_id
            : this.values.stripe_charge_id ? x.stripe_charge_id===this.values.stripe_charge_id
            : x.object_id===this.values.object_id && x.issue===this.values.issue);
          if(v)Object.assign(v,this.values); else{v={id:randomUUID(),...this.values};table.push(v);} rows=[v];
        }
        return Promise.resolve(resolve({data:this.one?rows[0]??null:rows,error:null}));
      } catch(e){return reject(e);}
    }
  }
  const db={from:t=>new Query(t),rpc:async(name,p)=>{
    if(name==='billing_bind') return p.p_membership===a.membership_id&&p.p_tenant===a.tenant_id
      ? {data:a} : {error:{message:'Membership scope mismatch'}};
    if(name==='billing_observe') {
      if(calls.failSave>0){calls.failSave--;return {error:{message:'Fixture database interruption'}};}
      if(o.stripe_payment_intent_id && p.p_intent!==o.stripe_payment_intent_id)return{error:{message:'identity mismatch'}};
      Object.assign(o,{stripe_payment_intent_id:p.p_intent,state:p.p_state,detail:p.p_detail});
      if(p.p_state==='paid' && !data.payment_events.some(x=>x.stripe_payment_intent_id===p.p_intent)) data.payment_events.push({
        id:randomUUID(),tenant_id:a.tenant_id,billing_agreement_id:a.id,stripe_account_id:a.stripe_account_id,
        amount_cents:o.amount_cents,stripe_payment_intent_id:p.p_intent,status:'paid'});
      return{data:null};
    }
    if(name==='billing_reserve_refund') {
      let r=data.billing_adjustments.find(x=>x.id===p.p_id);
      const payment=data.payment_events.find(x=>x.id===p.p_payment && x.tenant_id===p.p_tenant);
      if(!payment)return{error:{message:'Payment not found'}};
      if(r) {
        if(r.amount_cents!==p.p_amount||r.reason!==p.p_reason||r.tenant_id!==p.p_tenant||r.payment_event_id!==p.p_payment)
          return{error:{message:'Retry mismatch'}};
      } else {
        const used=data.billing_adjustments.filter(x=>x.payment_event_id===payment.id&&!['failed','canceled'].includes(x.state)).reduce((n,x)=>n+x.amount_cents,0);
        if(p.p_amount>payment.amount_cents-used)return{error:{message:'remaining refundable amount exceeded'}};
        r={id:p.p_id,payment_event_id:payment.id,tenant_id:p.p_tenant,stripe_account_id:payment.stripe_account_id,
          amount_cents:p.p_amount,reason:p.p_reason,actor_id:p.p_actor,kind:'refund',state:'reserved',created_at:new Date().toISOString()};
        data.billing_adjustments.push(r);
      }
      return{data:{...r}};
    }
    if(name==='billing_record_payment') {
      let payment=data.payment_events.find(x=>x.stripe_payment_intent_id===p.p_intent);
      if(!payment) {payment={id:randomUUID(),tenant_id:a.tenant_id,billing_agreement_id:a.id,stripe_account_id:a.stripe_account_id,
        amount_cents:p.p_amount,stripe_payment_intent_id:p.p_intent,stripe_invoice_id:p.p_invoice,status:'paid'};data.payment_events.push(payment);}
      return{data:payment.id};
    }
    if(name==='billing_settle_obligation'){o.state='paid';o.stripe_payment_intent_id=p.p_intent;return{data:null};}
    if(name==='billing_claim')return{data:o.state==='ready'?[{...o}]:[]};
    throw Error(`Unmocked RPC ${name}`);
  }};
  const stripe=async(path,account,body,key)=>{
    if(path.startsWith('accounts/'))return{id:a.stripe_account_id,charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}};
    if(account!==a.stripe_account_id)throw Error('Wrong merchant');
    if(body)calls.posts++;
    if(key&&keys.has(key))return structuredClone(keys.get(key));
    if(path.startsWith('customers/'))return{id:a.stripe_customer_id,invoice_settings:{default_payment_method:'pm_fixture'}};
    if(path==='payment_intents'&&body) {
      calls.creates++;
      const pi={id:`pi_${calls.creates}`,status:'requires_confirmation',amount:+body.amount,amount_received:0,currency:'usd',
        customer:body.customer,created:Math.floor(Date.now()/1000),latest_charge:'ch_fixture',metadata:{
          billing_obligation_id:body['metadata[billing_obligation_id]'],membership_id:body['metadata[membership_id]'],tenant_id:body['metadata[tenant_id]']}};
      objects.set(pi.id,pi);keys.set(key,structuredClone(pi));
      if(calls.loseCreate){calls.loseCreate=false;throw Error('Lost create response');}
      return structuredClone(pi);
    }
    if(path.match(/^payment_intents\/[^/?]+\/confirm/)) {
      calls.confirms++; const pi=objects.get(path.split('/')[1]);
      pi.status=calls.auth?'requires_action':'succeeded';pi.amount_received=calls.auth?0:pi.amount;
      keys.set(key,structuredClone(pi));
      if(calls.loseConfirm){calls.loseConfirm=false;throw Error('Lost confirmation response');}
      return structuredClone(pi);
    }
    if(path.startsWith('payment_intents/'))return structuredClone(objects.get(path.split(/[/?]/)[1]));
    if(path==='refunds'&&body) {
      calls.refunds++;
      const r={id:`re_${calls.refunds}`,payment_intent:body.payment_intent,charge:'ch_fixture',amount:+body.amount,status:'succeeded',
        metadata:{billing_adjustment_id:body['metadata[billing_adjustment_id]'],tenant_id:body['metadata[tenant_id]']}};
      objects.set(r.id,r);keys.set(key,structuredClone(r));
      if(calls.loseRefund){calls.loseRefund=false;throw Error('Lost refund response');} return structuredClone(r);
    }
    if(path.startsWith('refunds?'))return{data:[...objects.values()].filter(x=>x.id.startsWith('re_')),has_more:false};
    if(path.startsWith('refunds/')||path.startsWith('disputes/'))return structuredClone(objects.get(path.split(/[/?]/)[1]));
    if(path.startsWith('charges/')){
      const stored=objects.get(path.split(/[/?]/)[1]);
      return{id:stored?.id??'ch_fixture',payment_intent:stored?.payment_intent??'pi_1',invoice:stored?.invoice??null,
        amount:stored?.amount??10000,amount_refunded:
        [...objects.values()].filter(x=>x.id.startsWith('re_')).reduce((n,x)=>n+x.amount,0),currency:'usd',disputed:false,
        balance_transaction:{id:'txn_fixture',fee:320,net:9680}};
    }
    if(path.startsWith('invoices/'))return structuredClone(objects.get(path.split(/[/?]/)[1]));
    if(path.startsWith('subscriptions/'))return{id:'sub_fixture',customer:a.stripe_customer_id,latest_invoice:'in_current'};
    if(path.startsWith('payment_intents?'))return{data:[...objects.values()].filter(x=>x.id.startsWith('pi_')),has_more:false};
    if(path.startsWith('disputes?')){
      const intent=new URL('https://fixture.invalid/'+path).searchParams.get('payment_intent');
      return{data:[...objects.values()].filter(x=>x.id.startsWith('dp_')&&(!intent||x.payment_intent===intent)),has_more:false};
    }
    if(path.startsWith('invoices?'))return{data:[],has_more:false};
    throw Error(`Unmocked provider ${path}`);
  };
  return{a,o,data,db,stripe,calls,objects,keys};
}
module.exports={load,fixture};
