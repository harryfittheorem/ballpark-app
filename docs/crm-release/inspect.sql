-- SELECT ONLY. DO NOT RUN during preparation. Run as read-only after separate
-- inspection authorization; capture results in restricted operator storage.
SELECT current_database() AS database_name,current_user AS inspector,version(),
 inet_server_addr() AS server_address,pg_is_in_recovery() AS replica;
SELECT nspname,pg_get_userbyid(nspowner) AS owner,nspacl FROM pg_namespace
 WHERE nspname IN ('public','auth');
SELECT n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
 pg_get_userbyid(c.relowner) AS owner,c.relacl
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','auth') AND (c.relname LIKE 'crm_%'
 OR c.relname IN ('users','locations','tenants','staff_locations','families','kids','bookings','memberships','coaches','super_admins'))
 ORDER BY n.nspname,c.relname;
SELECT table_schema,table_name,column_name,data_type,udt_schema,udt_name,
 is_nullable,column_default,ordinal_position
 FROM information_schema.columns
 WHERE table_schema IN ('public','auth') AND (table_name LIKE 'crm_%'
 OR table_name IN ('users','locations','tenants','staff_locations','families','kids','bookings','memberships','coaches','super_admins'))
 ORDER BY table_schema,table_name,ordinal_position;
SELECT n.nspname,p.oid::regprocedure::text AS signature,
 pg_get_function_arguments(p.oid) AS named_arguments,
 pg_get_function_result(p.oid) AS result,p.prosecdef,p.provolatile,p.proconfig,
 pg_get_userbyid(p.proowner) AS owner,p.proacl,pg_get_functiondef(p.oid) AS definition
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prokind='f' AND ((n.nspname='public' AND (p.proname LIKE 'crm_%' OR p.proname='custom_access_token_hook'))
 OR (n.nspname='auth' AND p.proname IN ('uid','jwt')))
 ORDER BY n.nspname,signature;
SELECT t.tgrelid::regclass::text AS relation,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY relation,t.tgname;
SELECT conrelid::regclass::text AS relation,conname,pg_get_constraintdef(oid)
 FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY relation,conname;
SELECT * FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname;
SELECT * FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname;
SELECT pg_get_userbyid(defaclrole) AS owner,defaclnamespace::regnamespace,defaclobjtype,defaclacl
 FROM pg_default_acl ORDER BY owner,defaclnamespace,defaclobjtype;
SELECT rolname,rolsuper,rolbypassrls,rolinherit FROM pg_roles
 WHERE rolname IN (current_user,'anon','authenticated','service_role');
SELECT pg_get_userbyid(roleid) AS granted_role,pg_get_userbyid(member) AS member
 FROM pg_auth_members ORDER BY granted_role,member;
-- If this returns no rows or errors, do not infer the migrations are absent.
-- An authorized operator must resolve history visibility separately.
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;
-- Exact affected locations, not names guessed from private fixtures.
SELECT l.location_id,l.tenant_id,x.name AS location_name,
 (SELECT count(*) FROM crm_threads t WHERE t.location_id=l.location_id) AS source_threads,
 (SELECT count(*) FROM crm_contact_profiles p WHERE p.location_id=l.location_id) AS profiles,
 (SELECT count(*) FROM crm_contact_lists s WHERE s.location_id=l.location_id) AS saved_lists
 FROM crm_locations l JOIN locations x ON x.id=l.location_id ORDER BY l.location_id;
SELECT location_id,data->>'stage' AS canonical_stage,count(*)
 FROM crm_threads GROUP BY location_id,data->>'stage' ORDER BY location_id,canonical_stage;
-- Restricted, exact-ID reconciliation report. No name/email/phone matching.
SELECT t.location_id,t.tenant_id,t.id AS thread_and_legacy_deal_id,
 CASE WHEN f.id IS NOT NULL AND (t.kid_id IS NULL OR EXISTS(
  SELECT 1 FROM kids k WHERE k.id=t.kid_id AND k.family_id=f.id))
  THEN 'family:'||f.id ELSE 'thread:'||t.id END AS proposed_contact_id,
 t.family_id,t.kid_id,t.data->>'stage' AS canonical_stage,
 md5(t.location_id||':evaluation')::uuid AS proposed_pipeline_id,
 md5(t.location_id||':evaluation:'||(t.data->>'stage'))::uuid AS proposed_stage_id,
 CASE WHEN t.data->>'stage' IN ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')
  THEN 'review exact mapping' ELSE 'BLOCK unknown stage' END AS disposition,
 'Open' AS proposed_initial_status,NULL::numeric AS proposed_value
 FROM crm_threads t LEFT JOIN families f ON f.id=t.family_id
 AND f.tenant_id=t.tenant_id AND f.primary_location_id=t.location_id ORDER BY t.location_id,t.id;
-- Optional metadata decisions must be signed off before mapping. These are
-- source facts, not inferred authorization or automatic date corrections.
SELECT t.location_id,t.id AS thread_id,t.data->>'owner' AS recorded_owner,
 CASE WHEN COALESCE(t.data->>'owner','')='' THEN 'unset'
  WHEN t.data->>'owner' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   THEN 'review current operator/token-hook authority' ELSE 'review malformed owner' END AS owner_review,
 r.id AS suite_record_id,r.data->>'source' AS recorded_source,
 COALESCE(r.data->>'next_action',t.data->'callback'->>'reason') AS recorded_next_action,
 COALESCE(r.data->>'due_at',t.data->'callback'->>'due') AS due_date_requires_format_review,
 CASE WHEN t.kid_id IS NULL THEN 'unset'
  WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id
   WHERE k.id=t.kid_id AND f.id=t.family_id AND f.tenant_id=t.tenant_id
    AND f.primary_location_id=t.location_id) THEN 'exact athlete evidence'
  ELSE 'review omitted unsupported athlete link' END AS athlete_review
 FROM crm_threads t LEFT JOIN crm_suite_records r ON r.location_id=t.location_id
 AND r.kind='opportunity' AND r.external_key=t.id::text ORDER BY t.location_id,t.id,r.id;
SELECT r.location_id,labels.key AS canonical_semantic,labels.value AS display_name,
 length(trim(labels.value)) AS trimmed_length
 FROM crm_suite_records r CROSS JOIN LATERAL jsonb_each_text(r.data->'labels') labels
 WHERE r.kind='stage' AND r.external_key='main' ORDER BY r.location_id,labels.key;
SELECT location_id,kind,external_key,count(*) AS ambiguous_rows FROM crm_suite_records
 WHERE kind IN ('opportunity','stage') GROUP BY location_id,kind,external_key HAVING count(*)>1;
SELECT t.id,t.location_id,t.tenant_id,l.tenant_id AS location_tenant
 FROM crm_threads t JOIN crm_locations l USING(location_id) WHERE t.tenant_id<>l.tenant_id;
SELECT location_id,status,count(*) FROM crm_outbox GROUP BY location_id,status ORDER BY location_id,status;
SELECT location_id,status,count(*) FROM crm_google_send_attempts GROUP BY location_id,status ORDER BY location_id,status;
SELECT location_id,status,count(*) FROM crm_messaging_attempts GROUP BY location_id,status ORDER BY location_id,status;
