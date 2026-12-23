const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('real PostgreSQL: deduplication, cooldowns, leases, retries and access isolation', {timeout:60000}, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'meta-sync-sql-'));
  function command(name,args,input) {
    const result=spawnSync(name,args,{input,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,`${name}: ${result.stderr || result.error || result.stdout}`);
    return result.stdout;
  }
  const data=path.join(directory,'db');
  const user=os.userInfo().username;
  let started=false;
  try {
    command('initdb',['-D',data,'--auth=trust','--no-locale']);
    command('pg_ctl',['-D',data,'-l',path.join(directory,'server.log'),'-o',`-F -h '' -k ${directory}`,'-w','start']);
    started=true;
    const sql=`
      create role anon;
      create role authenticated;
      create role service_role;
      ${fs.readFileSync(path.resolve(__dirname,'../../supabase/migrations/20261207000000_marketing_report_sync.sql'),'utf8')}
      ${fs.readFileSync(path.resolve(__dirname,'../../docs/performance/isolated/idle.sql'),'utf8')}
      do $test$
      declare r marketing_report_snapshots; a uuid; b uuid;
      begin
        if has_table_privilege('authenticated','marketing_report_snapshots','SELECT') then raise exception 'User can read snapshots'; end if;
        if has_function_privilege('anon','claim_marketing_report()','EXECUTE') then raise exception 'Public can claim jobs'; end if;
        perform request_marketing_report('series','act_123','series','2026-01-01','2026-12-05');
        perform request_marketing_report('series','act_123','series','2026-01-01','2026-12-05');
        if (select count(*) from marketing_report_snapshots)<>1 then raise exception 'Duplicate work'; end if;
        select * into r from claim_marketing_report(); a:=r.lease_token;
        if a is null then raise exception 'Missing lease'; end if;
        if exists(select 1 from claim_marketing_report()) then raise exception 'Overlapping worker'; end if;
        if finish_marketing_report('series',gen_random_uuid(),'{}') then raise exception 'Wrong lease accepted'; end if;
        perform finish_marketing_report('series',a,'{"value":{"daily":[1]}}');
        perform request_marketing_report('series','act_123','series','2026-01-01','2026-12-05',null,true);
        if (select state from marketing_report_snapshots where cache_key='series')<>'idle' then raise exception 'Refresh bypassed cooldown'; end if;
        update marketing_report_snapshots set last_success_at=now()-interval '2 hours';
        perform request_marketing_report('series','act_123','series','2026-01-01','2026-12-05');
        select * into r from claim_marketing_report(); b:=r.lease_token;
        perform finish_marketing_report('series',b,null,'Provider unavailable');
        select * into r from marketing_report_snapshots where cache_key='series';
        if r.payload#>>'{value,daily,0}'<>'1' then raise exception 'Lost saved report'; end if;
        if r.last_success_at>now()-interval '1 hour' then raise exception 'Failure advanced success time'; end if;
        if r.next_attempt_at<now()+interval '14 minutes' then raise exception 'No backoff'; end if;
        perform request_marketing_report('series','act_123','series','2026-01-01','2026-12-05',null,true);
        if exists(select 1 from claim_marketing_report()) then raise exception 'Refresh bypassed retry backoff'; end if;
        update marketing_report_snapshots set state='running',lease_until=now()-interval '1 second',lease_token=gen_random_uuid();
        select * into r from claim_marketing_report();
        if r.lease_token is null then raise exception 'Expired lease not recovered'; end if;
        perform finish_marketing_report('series',r.lease_token,'{}');
        perform request_marketing_report('profile','act_123','profile');
        perform pause_marketing_sync(3600);
        if exists(select 1 from claim_marketing_report()) then raise exception 'Provider cooldown ignored'; end if;
      end $test$;
    `;
    command('psql',['-X','-v','ON_ERROR_STOP=1','-h',directory,'-U',user,'-d','postgres'],sql);
  } finally {
    if (started) spawnSync('pg_ctl',['-D',data,'-m','immediate','-w','stop'],{encoding:'utf8',timeout:10000});
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
