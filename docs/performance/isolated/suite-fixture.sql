-- Synthetic volume shaped on read-only aggregate sizes of the busiest location
-- (24 Dec 2026): 520 runs / ~8 MB JSON with a few ~430 KB, 755 audits, 280
-- taggings, 34 workflows, ~40 threads. No customer content. Private profile only.
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '%/generated-artifacts/crm-perf1038/data' THEN RAISE EXCEPTION 'private profile required'; END IF; END $$;
\set loc '20000000-0000-0000-0000-000000000001'
\set ten '10000000-0000-0000-0000-000000000001'
INSERT INTO crm_threads(id,tenant_id,location_id,phone,data,created_at)
SELECT md5('t'||i)::uuid,:'ten',:'loc','+1555010'||(1000+i),
 jsonb_build_object('parent','Sample '||i,'athlete','Athlete '||i,'stage',(ARRAY['New inquiry','Enrolled','Lost'])[1+i%3],'owner','Staff','revision',1,
  'events',(SELECT jsonb_agg(jsonb_build_object('at',now()-interval '1 day'*n,'author',(ARRAY['staff','parent'])[1+n%2],'kind','parent SMS','text','message '||md5(i||':'||n)))
    FROM generate_series(1,CASE WHEN i<=3 THEN 140 ELSE 20 END)n)),
 now()-interval '1 hour'*i
FROM generate_series(1,40)i;
INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data,created_at)
SELECT :'ten',:'loc','run','perf:'||i,
 jsonb_build_object('workflow_id',md5('w'||(i%34))::uuid,'version',1,'thread_id',md5('t'||(1+i%40))::uuid,
  'status',(ARRAY['completed','stopped','skipped','failed'])[1+i%4],'next_at',now(),
  'logs',(SELECT jsonb_agg(jsonb_build_object('at',now(),'step_id','step-'||(n%12),'type','sms','status','completed','detail','Step finished for contact. Reference '||md5(i||':'||n)))
    FROM generate_series(1,CASE WHEN i%104=0 THEN 2200 ELSE 62 END)n)),
 now()-interval '1 minute'*i
FROM generate_series(1,520)i;
INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data,created_at)
SELECT :'ten',:'loc',k.kind,'perf:'||k.kind||i,jsonb_build_object('name','Item '||i,'entity','family','thread_id',md5('t'||(1+i%40))::uuid,'detail',repeat('x',k.pad)),now()-interval '1 minute'*i
FROM (VALUES('audit',755,140),('internal_notification',104,560),('policy',132,150),('tag',53,20),('tagging',280,60),('task',36,100),('lead_event',10,300)) k(kind,n,pad)
CROSS JOIN LATERAL generate_series(1,k.n)i;
INSERT INTO crm_suite_records(id,tenant_id,location_id,kind,external_key,data,created_at)
SELECT md5('w'||i)::uuid,:'ten',:'loc','workflow','perf:'||i,
 jsonb_build_object('name','Workflow '||i,'trigger','lead_created','version',1,'status','draft','published_steps','[]'::jsonb,
  'steps',(SELECT jsonb_agg(jsonb_build_object('id',n,'type','sms','text','Hello '||md5(i||'-'||n))) FROM generate_series(1,CASE WHEN i=1 THEN 400 ELSE 65 END)n)),
 now()-interval '1 day'*i
FROM generate_series(0,33)i;
INSERT INTO crm_suite_records(tenant_id,location_id,kind,external_key,data)
SELECT :'ten',:'loc','opportunity',md5('t'||i)::uuid::text,jsonb_build_object('source','website','program','Evaluation','detail',repeat('x',200)) FROM generate_series(1,12)i;
ANALYZE crm_threads; ANALYZE crm_suite_records;
