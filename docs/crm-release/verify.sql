-- SELECT ONLY. Later approved verification under a read-only operator session.
-- Each violation query must return zero rows unless explicitly stated otherwise.
SELECT t.id,t.location_id FROM crm_threads t LEFT JOIN crm_sales_opportunities o
 ON o.id=t.id AND o.location_id=t.location_id AND o.thread_id=t.id AND o.legacy
 WHERE o.id IS NULL;
SELECT thread_id,count(*) FROM crm_sales_opportunities WHERE legacy GROUP BY thread_id HAVING count(*)<>1;
-- Immediately after initial mapping ONLY: all mapped deals Open and unset value.
-- Later deliberate sales edits can legitimately change these.
SELECT id,status,value FROM crm_sales_opportunities WHERE legacy AND (status<>'Open' OR value IS NOT NULL);
SELECT o.id FROM crm_sales_opportunities o JOIN crm_threads t ON t.id=o.thread_id
 JOIN crm_sales_stages s ON s.id=o.stage_id
 WHERE o.legacy AND (o.location_id<>t.location_id OR s.semantic IS DISTINCT FROM t.data->>'stage');
SELECT o.id FROM crm_sales_opportunities o LEFT JOIN crm_sales_stages s
 ON s.id=o.stage_id AND s.location_id=o.location_id AND s.pipeline_id=o.pipeline_id WHERE s.id IS NULL;
SELECT location_id,count(*) AS default_count FROM crm_sales_pipelines WHERE is_default GROUP BY location_id HAVING count(*)<>1;
SELECT l.location_id FROM crm_locations l WHERE NOT EXISTS(
 SELECT 1 FROM crm_sales_pipelines p WHERE p.location_id=l.location_id AND p.is_default);
SELECT l.location_id FROM crm_locations l WHERE 7<>(SELECT count(*) FROM crm_sales_stages s
 WHERE s.location_id=l.location_id AND s.semantic IS NOT NULL);
SELECT o.id,count(e.id) FROM crm_sales_opportunities o LEFT JOIN crm_sales_events e
 ON e.opportunity_id=o.id AND e.kind='opportunity.created'
 WHERE o.legacy GROUP BY o.id HAVING count(e.id)<>1;
-- Report, compare with approved counts, no assumed fixed fixture totals.
SELECT l.location_id,(SELECT count(*) FROM crm_threads t WHERE t.location_id=l.location_id) AS threads,
 (SELECT count(*) FROM crm_sales_opportunities o WHERE o.location_id=l.location_id AND o.legacy) AS mapped_deals,
 (SELECT count(*) FROM crm_sales_opportunities o WHERE o.location_id=l.location_id AND NOT o.legacy) AS independent_deals
 FROM crm_locations l ORDER BY l.location_id;
SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl FROM pg_class c
 JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
 AND (c.relname LIKE 'crm_sales_%' OR c.relname LIKE 'crm_custom_%' OR c.relname='crm_contact_workspace_events')
 ORDER BY c.relname;
SELECT p.oid::regprocedure::text AS signature,p.prosecdef,p.proconfig,p.proacl
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND (p.proname LIKE 'crm_workspace_%' OR p.proname LIKE 'crm_custom_%'
 OR p.proname LIKE 'crm_sales_%' OR p.proname LIKE 'crm_contacts_%'
 OR p.proname LIKE 'crm_google_reply_reason%') ORDER BY signature;
-- PUBLIC/anon must never execute the feature functions. Authenticated may use
-- only inventory.json's allowlist; aliases/helpers must have no client grants.
SELECT p.oid::regprocedure::text AS signature,r.rolname
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 CROSS JOIN (VALUES ('anon'),('authenticated')) r(rolname)
 WHERE n.nspname='public' AND
 (p.proname ~ '^crm_(workspace|custom|sales)_' OR p.proname LIKE '%before_workspace%'
 OR p.proname LIKE '%before_custom%' OR p.proname LIKE '%before_sales%')
 AND has_function_privilege(r.rolname,p.oid,'EXECUTE') ORDER BY signature,r.rolname;
SELECT t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)
 FROM pg_trigger t WHERE t.tgname IN ('crm_workspace_outbox_guard','crm_workspace_attempt_guard',
 'crm_custom_outbound_wording','crm_sales_event','crm_sales_thread_sync',
 'crm_sales_legacy_details','crm_sales_list_reference_guard') ORDER BY 1,2;
-- The source fingerprint after mapping must equal its pre-release value:
-- mapping adds sales rows/events ONLY, and does not edit source records.
