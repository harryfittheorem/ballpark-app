-- Scope evidence: same tenant at two sites, different tenant, and no site.
-- No copied customer rows, constraints, grants, trigger side effects or sends.
CREATE TEMP TABLE test_tables AS SELECT DISTINCT tablename FROM baseline;
DO $$ DECLARE t name; vals text; BEGIN
 FOR t IN SELECT tablename FROM test_tables LOOP
   SELECT string_agg(CASE
     WHEN attname='probe' THEN 'i'
     WHEN atttypid='uuid'::regtype AND attname IN ('location_id','primary_location_id') THEN 'CASE WHEN i=4 THEN NULL ELSE md5(i::text)::uuid END'
     WHEN atttypid='uuid'::regtype AND attname='tenant_id' THEN 'md5(CASE WHEN i=3 THEN ''3'' ELSE ''1'' END)::uuid'
     WHEN atttypid='uuid'::regtype THEN 'md5(i::text)::uuid'
     WHEN atttypid='boolean'::regtype THEN 'i<>2'
     WHEN atttypid='timestamptz'::regtype THEN 'now() - interval ''1 minute'''
     WHEN atttypid='text'::regtype THEN '(ARRAY[''ready'',''location'',''training'',''parent_to_coach''])[i]'
     ELSE 'NULL' END,',' ORDER BY attnum) INTO vals FROM pg_attribute WHERE attrelid=format('public.%I',t)::regclass AND attnum>0;
   EXECUTE format('INSERT INTO public.%I SELECT %s FROM generate_series(1,4)i',t,vals);
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
END $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated,anon,service_role;
CREATE FUNCTION pg_temp.matrix() RETURNS TABLE(scenario text,rel name,operation text,outcome text) LANGUAGE plpgsql AS $$
DECLARE claim text; test_role text; query text; result text; affected int; enabled boolean; site text; new_row jsonb;
BEGIN
 FOREACH scenario IN ARRAY ARRAY['super_admin','owner','admin','staff','coach','parent','anon','service_role'] LOOP
  test_role:=CASE WHEN scenario IN ('anon','service_role') THEN scenario ELSE 'authenticated' END;
  FOREACH enabled IN ARRAY ARRAY[true,false] LOOP
   claim:=CASE WHEN scenario='staff' THEN 'coach' ELSE scenario END;
   PERFORM set_config('request.jwt.claims',jsonb_build_object('app_role',claim,'preset',scenario,'role',test_role,'probe',enabled,
     'sub',CASE WHEN scenario<>'anon' THEN md5(CASE WHEN enabled THEN '1' ELSE '8' END)::uuid END,
     'tenant_id',md5('1')::uuid,'app_metadata',jsonb_build_object('tenant_id',md5('1')::uuid,'app_role',claim))::text,true);
   FOR rel IN SELECT tablename FROM test_tables ORDER BY tablename LOOP
    FOREACH operation IN ARRAY ARRAY['select','insert-home','insert-other','update','move','delete'] LOOP
     EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE probe=$1',rel) INTO new_row USING CASE WHEN operation='insert-other' THEN 3 ELSE 1 END;
     query:=CASE WHEN operation='select' THEN format('SELECT coalesce(string_agg(probe::text,'','' ORDER BY probe),''empty'') FROM public.%I',rel)
       WHEN operation LIKE 'insert%' THEN format('INSERT INTO public.%I SELECT * FROM jsonb_populate_record(null::public.%I,$1)',rel,rel)
       WHEN operation='update' THEN format('UPDATE public.%I SET probe=9',rel)
       WHEN operation='move' THEN CASE WHEN new_row?'tenant_id' THEN format('UPDATE public.%I SET tenant_id=md5(''3'')::uuid',rel) ELSE format('UPDATE public.%I SET probe=10 WHERE probe=2',rel) END
       ELSE format('DELETE FROM public.%I',rel) END;
     BEGIN
       EXECUTE format('SET LOCAL ROLE %I',test_role);
       IF operation='select' THEN EXECUTE query INTO result;
       ELSE EXECUTE query USING new_row; GET DIAGNOSTICS affected=ROW_COUNT;result:=affected::text; END IF;
       RAISE SQLSTATE 'ZX001'; -- undo every probe, including successful writes
     EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL; WHEN insufficient_privilege THEN result:='denied'; WHEN SQLSTATE '42P17' THEN result:='recursion'; END;
     outcome:=enabled::text||':'||result; RETURN NEXT;
    END LOOP;
   END LOOP;
  END LOOP;
 END LOOP;
END $$;
CREATE TEMP TABLE before_matrix AS SELECT * FROM pg_temp.matrix();
