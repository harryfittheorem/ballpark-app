\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN IF current_setting('data_directory') NOT LIKE '/tmp/club-policy.%/data' THEN RAISE EXCEPTION 'Private instance required'; END IF; END $$;
CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claims',true)::jsonb$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT (auth.jwt()->>'sub')::uuid$$;
-- Keep helpers opaque: exercise both outcomes; production implementations are untouched.
CREATE FUNCTION probe_allowed() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT (auth.jwt()->>'probe')::boolean$$;
CREATE FUNCTION _get_caller_tenant_family_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$SELECT auth.uid() WHERE probe_allowed()$$;
CREATE FUNCTION get_my_coach_id() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT auth.uid()$$;
CREATE FUNCTION get_my_coach_preset() RETURNS text LANGUAGE sql STABLE AS $$SELECT auth.jwt()->>'preset'$$;
CREATE FUNCTION _gm_can_view_video(uuid,uuid,text,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION _parent_video_in_tenant(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION _video_in_tenant(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION can_access_coaching_booking(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION can_manage_booking_location(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION crm_can_access(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION crm_suite_corporate(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION is_location_gm(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION marketing_ad_account_can_manage(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
CREATE FUNCTION owns_coaching_athlete(uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT probe_allowed()';
\ir schema.sql
\ir original.sql
CREATE TEMP TABLE baseline AS SELECT * FROM pg_policies WHERE schemaname='public';
\ir matrix.sql
SAVEPOINT candidate;
\ir policy-plan.sql
SELECT count(*) FROM pg_policies WHERE schemaname='public';
CREATE TEMP TABLE after_matrix AS SELECT * FROM pg_temp.matrix();
DO $$ BEGIN
 IF EXISTS((TABLE before_matrix EXCEPT ALL TABLE after_matrix) UNION ALL (TABLE after_matrix EXCEPT ALL TABLE before_matrix)) THEN RAISE EXCEPTION 'RLS outcomes changed';END IF;
END $$;
SELECT rel,operation,count(*) FROM after_matrix WHERE outcome LIKE '%:recursion' GROUP BY rel,operation;
SELECT operation,count(*),count(*) FILTER(WHERE outcome LIKE '%:denied'),count(*) FILTER(WHERE outcome NOT SIMILAR TO '%:(denied|0|empty|recursion)') FROM after_matrix GROUP BY operation ORDER BY operation;
SELECT md5(string_agg(h,'' ORDER BY h COLLATE "C")) FROM (SELECT md5(row(policyname,tablename,roles,permissive,cmd,qual,with_check)::text) h FROM pg_policies WHERE schemaname='public') x;
SET LOCAL ROLE authenticated;
EXPLAIN (COSTS OFF) SELECT * FROM session_types;
RESET ROLE;
-- Explicit restoration also covers an already committed migration, without
-- dropping unrelated policies. Original expressions are in the catalog fixture.
\ir rollback.sql
ROLLBACK TO candidate;
DO $$ BEGIN IF EXISTS(TABLE baseline EXCEPT SELECT * FROM pg_policies WHERE schemaname='public') THEN RAISE EXCEPTION 'Rollback drift';END IF;END $$;
ROLLBACK;
