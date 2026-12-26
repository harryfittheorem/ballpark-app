-- Rehearsed catalog only. Never infer equivalence for different commands,
-- restrictive policies, or different role lists (including PUBLIC vs named).
DO $plan$
DECLARE p record; g record; nm name; using_sql text; check_sql text; inventory text; rewritten int:=0; merged int:=0;
BEGIN
 SELECT md5(string_agg(h,'' ORDER BY h COLLATE "C")) INTO inventory FROM (
   SELECT md5(row(policyname,tablename,roles,permissive,cmd,qual,with_check)::text) h FROM pg_policies WHERE schemaname='public'
 ) a;
 IF inventory<>'f90e9b9ab45852dc83bc040de8c277e1' OR inventory IS NULL THEN RAISE EXCEPTION 'Policy inventory changed: %',inventory; END IF;
 IF EXISTS(SELECT FROM pg_proc WHERE oid IN ('auth.jwt()'::regprocedure,'auth.uid()'::regprocedure) AND provolatile='v') THEN RAISE EXCEPTION 'Volatile auth helper'; END IF;
 FOR p IN SELECT * FROM pg_policies WHERE schemaname='public' AND concat(qual,with_check) ~ 'auth\.(jwt|uid)\(\)|current_setting\(' ORDER BY tablename,policyname LOOP
   using_sql:=replace(regexp_replace(p.qual,'\mauth\.(jwt|uid)\(\)','(SELECT auth.\1())','g'),
       'current_setting(''request.jwt.claims''::text, true)','(SELECT current_setting(''request.jwt.claims''::text, true))');
   check_sql:=replace(regexp_replace(p.with_check,'\mauth\.(jwt|uid)\(\)','(SELECT auth.\1())','g'),
       'current_setting(''request.jwt.claims''::text, true)','(SELECT current_setting(''request.jwt.claims''::text, true))');
   IF using_sql IS NOT DISTINCT FROM p.qual AND check_sql IS NOT DISTINCT FROM p.with_check THEN RAISE EXCEPTION 'No substitution'; END IF;
   EXECUTE format('ALTER POLICY %I ON public.%I%s%s',p.policyname,p.tablename,
     CASE WHEN using_sql IS NULL THEN '' ELSE ' USING ('||using_sql||')' END,
     CASE WHEN check_sql IS NULL THEN '' ELSE ' WITH CHECK ('||check_sql||')' END);
   rewritten:=rewritten+1;
 END LOOP;
 -- Each permissive command ORs the old-row predicates separately from the
 -- new-row checks. Resolve implicit WITH CHECK per original policy FIRST.
 FOR g IN SELECT tablename,cmd,array_agg(policyname ORDER BY policyname) names,
    string_agg('('||coalesce(qual,'true')||')',' OR ' ORDER BY policyname) old_rows,
    string_agg('('||coalesce(with_check,qual,'true')||')',' OR ' ORDER BY policyname) new_rows
   FROM pg_policies WHERE schemaname='public' AND roles='{authenticated}' AND permissive='PERMISSIVE'
   GROUP BY tablename,cmd HAVING count(*)>1 ORDER BY tablename,cmd LOOP
   EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO authenticated%s%s',
     'clubhouse_authenticated_'||lower(g.cmd),g.tablename,g.cmd,
     CASE WHEN g.cmd='INSERT' THEN '' ELSE ' USING ('||g.old_rows||')' END,
     CASE WHEN g.cmd IN ('INSERT','UPDATE','ALL') THEN ' WITH CHECK ('||g.new_rows||')' ELSE '' END);
   FOREACH nm IN ARRAY g.names LOOP EXECUTE format('DROP POLICY %I ON public.%I',nm,g.tablename); END LOOP;
   merged:=merged+1;
 END LOOP;
 IF rewritten<>205 OR merged<>38 THEN RAISE EXCEPTION 'Unexpected policy scope %, %',rewritten,merged; END IF;
END $plan$;
