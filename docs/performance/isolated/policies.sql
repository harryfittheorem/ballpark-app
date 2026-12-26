-- Private copy only. Inventory the actual installed definitions, including ALL
-- commands. These groups are review candidates, NOT permission to OR together
-- checks with different role sets, command types or default WITH CHECK rules.
SELECT tablename, roles, cmd, count(*) AS permissive_count
FROM pg_policies WHERE schemaname='public' AND permissive='PERMISSIVE'
GROUP BY 1,2,3 HAVING count(*)>1 ORDER BY 1,2,3;
-- Narrow rewrite: no DDL on restrictive policies, no role or command changes,
-- no custom functions or dynamic current_setting arguments. Skip literals that
-- could contain a function spelling and predicates with existing initplans.
DO $policy$
DECLARE p record; predicate text; check_clause text; before_text text;
BEGIN
 FOR p IN SELECT * FROM pg_policies WHERE schemaname='public' AND permissive='PERMISSIVE' LOOP
  before_text:=concat(p.qual,' ',p.with_check);
  IF before_text !~ 'auth\.(jwt|uid|role)\(\)' OR before_text ~* 'select\s+auth\.'
    OR before_text ~ $literal$'[^']*auth\.(jwt|uid|role)\(\)[^']*'$literal$ THEN CONTINUE; END IF;
  predicate:=regexp_replace(p.qual,'\mauth\.(jwt|uid|role)\(\)','(SELECT auth.\1())','g');
  check_clause:=regexp_replace(p.with_check,'\mauth\.(jwt|uid|role)\(\)','(SELECT auth.\1())','g');
  EXECUTE format('ALTER POLICY %I ON public.%I%s%s',p.policyname,p.tablename,
    CASE WHEN predicate IS NULL THEN '' ELSE ' USING ('||predicate||')' END,
    CASE WHEN check_clause IS NULL THEN '' ELSE ' WITH CHECK ('||check_clause||')' END);
 END LOOP;
END $policy$;
