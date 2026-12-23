-- Read-only metadata, no calls and no user rows. Verify project and region in
-- the project dashboard separately. Keep definitions private for review.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT p.oid::regprocedure AS signature, p.prosecdef AS security_definer,
       p.provolatile AS volatility, p.proconfig AS settings,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anonymous,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS signed_in,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service,
       p.proacl AS privileges, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('agent_live_access','agent_live_access_batch')
ORDER BY 1;
SELECT version,name FROM supabase_migrations.schema_migrations
WHERE name ILIKE '%agent%' OR name ILIKE '%live_access%' ORDER BY version;
ROLLBACK;
