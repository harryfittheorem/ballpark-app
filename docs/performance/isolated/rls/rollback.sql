-- Rehearsal rollback. Run only in an explicit transaction against the exact
-- approved post-state, never against new or independently changed policies.
DO $$ DECLARE h text; p record; BEGIN
 IF to_regclass('pg_temp.baseline') IS NULL THEN RAISE EXCEPTION 'Missing original policy inventory'; END IF;
 SELECT md5(string_agg(v,'' ORDER BY v COLLATE "C")) INTO h FROM (
  SELECT md5(row(policyname,tablename,roles,permissive,cmd,qual,with_check)::text) v FROM pg_policies WHERE schemaname='public') x;
 IF h IS DISTINCT FROM '0e2f262da74c97a75f5fcf1d9059871e' THEN RAISE EXCEPTION 'Changed policy inventory'; END IF;
 FOR p IN SELECT * FROM pg_policies WHERE schemaname='public' AND
  (policyname LIKE 'clubhouse_authenticated_%' OR concat(qual,with_check) ~ 'auth\.(jwt|uid)\(\)|current_setting\(') LOOP
   EXECUTE format('DROP POLICY %I ON public.%I',p.policyname,p.tablename);
 END LOOP;
END $$;
SELECT format('CREATE POLICY %I ON public.%I FOR %s TO %s%s%s',p.policyname,p.tablename,p.cmd,
  CASE WHEN p.roles='{public}' THEN 'PUBLIC' ELSE quote_ident(p.roles[1]) END,
  CASE WHEN p.qual IS NULL THEN '' ELSE ' USING ('||p.qual||')' END,
  CASE WHEN p.with_check IS NULL THEN '' ELSE ' WITH CHECK ('||p.with_check||')' END)
 FROM pg_temp.baseline p WHERE NOT EXISTS(SELECT FROM pg_policies x WHERE x.schemaname='public' AND x.policyname=p.policyname AND x.tablename=p.tablename) \gexec
DO $$ BEGIN IF EXISTS(TABLE pg_temp.baseline EXCEPT SELECT * FROM pg_policies WHERE schemaname='public') OR EXISTS(SELECT * FROM pg_policies WHERE schemaname='public' EXCEPT TABLE pg_temp.baseline) THEN RAISE EXCEPTION 'Restore mismatch';END IF;END $$;
