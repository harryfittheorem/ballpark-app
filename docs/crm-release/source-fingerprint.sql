-- SELECT ONLY; restricted operator evidence, no raw destinations in output.
-- Detect changes to mapping inputs, queued-recipient state and profile history.
SELECT md5(COALESCE(string_agg(kind||':'||identity||':'||digest,E'\n'
 ORDER BY kind,identity),'')) AS source_fingerprint
FROM (
 SELECT 'location' AS kind,location_id::text AS identity,md5(to_jsonb(l)::text) AS digest FROM crm_locations l
 UNION ALL SELECT 'thread',id::text,md5(to_jsonb(t)::text) FROM crm_threads t
 UNION ALL SELECT 'suite',id::text,md5(to_jsonb(r)::text) FROM crm_suite_records r
 UNION ALL SELECT 'profile',location_id||':'||contact_id,md5(to_jsonb(p)::text) FROM crm_contact_profiles p
 UNION ALL SELECT 'list',id::text,md5(to_jsonb(l)::text) FROM crm_contact_lists l
 -- The release adds destination_snapshot without backfilling it. Normalize
 -- absent to JSON null BEFORE and AFTER DDL, while retaining any real snapshot.
 UNION ALL SELECT 'outbox',id::text,
  md5((jsonb_build_object('destination_snapshot',NULL)||to_jsonb(o))::text) FROM crm_outbox o
 UNION ALL SELECT 'gmail',id::text,md5(to_jsonb(g)::text) FROM crm_google_send_attempts g
 UNION ALL SELECT 'attempt',id::text,md5(to_jsonb(a)::text) FROM crm_messaging_attempts a
 UNION ALL SELECT 'family',id::text,
  md5(ROW(id,tenant_id,primary_location_id,parent_user_id,role)::text) FROM families
 UNION ALL SELECT 'kid',id::text,md5(ROW(id,family_id)::text) FROM kids
 UNION ALL SELECT 'staff',user_id||':'||location_id,md5(ROW(user_id,location_id)::text) FROM staff_locations
 UNION ALL SELECT 'operator',user_id||':'||location_id,md5(to_jsonb(o)::text) FROM crm_operators o
 UNION ALL SELECT 'tenant',id::text,md5(ROW(id,slug)::text) FROM tenants
 UNION ALL SELECT 'coach',user_id||':'||id,md5(ROW(user_id,tenant_id,is_active)::text) FROM coaches
 UNION ALL SELECT 'super-admin',user_id::text,md5(user_id::text) FROM super_admins
 UNION ALL SELECT 'actor-role',id::text,
  md5(ROW(raw_user_meta_data->>'app_role',raw_user_meta_data->>'tenant_slug')::text) FROM auth.users
) sources;
