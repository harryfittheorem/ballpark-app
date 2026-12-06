const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const run = promisify(execFile);
test('actual approval-gated SQL: claims, fencing, atomic repair, refund reservations, merchant guards and privilege boundaries', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'billing-pg-'));
  const bin = path.dirname(execFileSync('which', ['psql'], { encoding: 'utf8' }).trim());
  const args = ['-h', dir, '-U', 'billing_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-X', '-Atq'];
  const sql = input => execFileSync(path.join(bin,'psql'), args, { input, encoding: 'utf8', stdio:['pipe','pipe','pipe'] }).trim();
  const rejected = (input, pattern) => assert.throws(() => sql(input), pattern);
  let started = false;
  try {
    execFileSync(path.join(bin,'initdb'), ['-D',path.join(dir,'data'),'-U','billing_test','-A','trust','--no-locale'], {stdio:'pipe'});
    execFileSync(path.join(bin,'pg_ctl'), ['-D',path.join(dir,'data'),'-l',path.join(dir,'log'),'-o',`-k ${dir} -c listen_addresses=''`,'-w','start'],{stdio:'pipe'}); started=true;
    sql(fs.readFileSync(path.join(__dirname,'fixtures/billing-schema.sql'),'utf8'));
    sql(fs.readFileSync(path.join(__dirname,'../supabase/operations/billing-safety.sql'),'utf8'));
    const tenant = '00000000-0000-0000-0000-000000000001';
    const family = '20000000-0000-0000-0000-000000000001';
    const member = '30000000-0000-0000-0000-000000000001';
    rejected(`SELECT billing_bind('30000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002')`,/Legacy merchant ownership/);
    sql(`INSERT INTO memberships(id,tenant_id,family_id,status) VALUES('${member}','${tenant}','${family}','active');`);
    const a = JSON.parse(sql(`SELECT row_to_json(billing_bind('${member}','${tenant}'))`));
    rejected(`SELECT billing_bind('${member}','00000000-0000-0000-0000-000000000002')`,/no rows/);
    rejected(`SET ROLE authenticated; SELECT * FROM billing_agreements`,/permission denied/);
    rejected(`SET ROLE authenticated; SELECT billing_claim()`,/permission denied/);
    rejected(`UPDATE locations SET stripe_account_id='acct_wrong' WHERE id='${a.location_id}'`,/Merchant change blocked/);
    rejected(`UPDATE families SET primary_location_id='10000000-0000-0000-0000-000000000002' WHERE id='${family}'`,/approved merchant review/);
    rejected(`SELECT billing_disconnect('${a.location_id}','${tenant}')`,/Disconnect blocked/);
    sql(`UPDATE billing_agreements SET stripe_customer_id='cus_one' WHERE id='${a.id}';
      INSERT INTO scheduled_charges(tenant_id,family_id,membership_id,amount_cents,charge_date)
      VALUES('${tenant}','${family}','${member}',10000,current_date);`);
    const claims = await Promise.all(Array.from({length:6}, () => run(path.join(bin,'psql'), [...args,'-c','SELECT billing_claim()'])));
    const all = claims.flatMap(r => r.stdout.trim() ? r.stdout.trim().split('\n').map(JSON.parse) : []);
    assert.equal(all.length,1,'only one overlapping worker owns the obligation');
    const o=all[0];
    rejected(`SELECT billing_observe('${o.id}','00000000-0000-0000-0000-000000000009','pi_one','paid')`,/Stale worker/);
    sql(`SELECT billing_observe('${o.id}','${o.claim_token}','pi_one','processing')`);
    rejected(`SELECT billing_observe('${o.id}','${o.claim_token}','pi_two','paid')`,/Cannot replace/);
    sql(`SELECT billing_observe('${o.id}','${o.claim_token}','pi_one','paid');
      SELECT billing_observe('${o.id}','${o.claim_token}','pi_one','paid');`);
    assert.equal(sql(`SELECT count(*) FROM payment_events WHERE status='paid'`),'1');
    const payment=sql(`SELECT id FROM payment_events WHERE status='paid'`);
    rejected(`UPDATE payment_events SET status='refunded' WHERE id='${payment}'`,/append an adjustment/);
    rejected(`DELETE FROM payment_events WHERE id='${payment}'`,/cannot be deleted/);
    const refund = id => `SELECT billing_reserve_refund('${id}','${payment}','${tenant}','${family}',6000,'Fixture authorization')`;
    const reservations = await Promise.allSettled([
      run(path.join(bin,'psql'),[...args,'-c',refund('40000000-0000-0000-0000-000000000001')]),
      run(path.join(bin,'psql'),[...args,'-c',refund('40000000-0000-0000-0000-000000000002')]),
    ]);
    assert.equal(reservations.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(sql('SELECT sum(amount_cents) FROM billing_adjustments'),'6000');
    const rid=sql('SELECT id FROM billing_adjustments');
    sql(refund(rid)); assert.equal(sql('SELECT count(*) FROM billing_adjustments'),'1');
    rejected(`SELECT billing_reserve_refund('${rid}','${payment}','${tenant}','${family}',5000,'Changed amount')`,/different refund/);
    rejected(`UPDATE billing_agreements SET stripe_account_id='acct_two' WHERE id='${a.id}'`,/immutable/);
    // A collection missing locally can be repaired repeatedly, without provider POST.
    sql(`SELECT billing_record_payment('${a.id}','pi_repaired','in_repaired',2500,now(),NULL);
      SELECT billing_record_payment('${a.id}','pi_repaired','in_repaired',2500,now(),NULL);`);
    assert.equal(sql(`SELECT count(*) FROM payment_events WHERE stripe_payment_intent_id='pi_repaired'`),'1');
    assert.equal(sql(`SELECT state FROM billing_reconciliation WHERE object_id='pi_repaired'`),'resolved');
    rejected(`SELECT billing_record_payment('${a.id}','pi_repaired','in_repaired',3000,now(),NULL)`,/differs/);
    // Actual SQL, not the JS database double: both provider event orders enrich
    // the SAME immutable cash receipt with both identities.
    sql(`SELECT billing_record_payment('${a.id}','pi_first',NULL,3000,now(),NULL);
      SELECT billing_record_payment('${a.id}','pi_first','in_second',3000,now(),NULL);
      SELECT billing_record_payment('${a.id}','pi_first','in_second',3000,now(),NULL);`);
    assert.equal(sql(`SELECT count(*) FROM payment_events WHERE stripe_payment_intent_id='pi_first'`),'1');
    assert.equal(sql(`SELECT stripe_invoice_id FROM payment_events WHERE stripe_payment_intent_id='pi_first'`),'in_second');
    sql(`SELECT billing_record_payment('${a.id}','pi_second','in_first',3500,now(),NULL);
      SELECT billing_record_payment('${a.id}','pi_second',NULL,3500,now(),NULL);`);
    assert.equal(sql(`SELECT count(*) FROM payment_events WHERE stripe_payment_intent_id='pi_second' AND stripe_invoice_id='in_first'`),'1');
    // Concurrent PI-only and invoice deliveries are serialized by agreement.
    await Promise.all(Array.from({length:8}, (_,i)=>run(path.join(bin,'psql'),[...args,'-c',
      `SELECT billing_record_payment('${a.id}','pi_race',${i%2 ? "'in_race'" : 'NULL'},4200,now(),NULL)`])));
    assert.equal(sql(`SELECT count(*) FROM payment_events WHERE stripe_payment_intent_id='pi_race'`),'1');
    assert.equal(sql(`SELECT stripe_invoice_id FROM payment_events WHERE stripe_payment_intent_id='pi_race'`),'in_race');
    rejected(`UPDATE payment_events SET stripe_invoice_id='in_replacement' WHERE stripe_payment_intent_id='pi_race'`,/link is immutable/);
    rejected(`SELECT billing_record_payment('${a.id}','pi_different','in_race',4200,now(),NULL)`,/differs/);
    rejected(`INSERT INTO payment_events(tenant_id,family_id,membership_id,amount_cents,status,payment_method,
      stripe_invoice_id) VALUES('${tenant}','${family}','${member}',4200,'paid','card','in_race')`,/duplicate key/);
  } finally {
    if(started) execFileSync(path.join(bin,'pg_ctl'),['-D',path.join(dir,'data'),'-m','immediate','-w','stop'],{stdio:'pipe'});
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
