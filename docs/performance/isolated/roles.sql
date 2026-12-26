-- Re-evaluate the same public functions for front desk, corporate and a staff
-- member assigned elsewhere. Compare refusals as well as successful results.
CREATE OR REPLACE FUNCTION pg_temp.sample_role(who int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l uuid:='20000000-0000-0000-0000-000000000001'; item text; result jsonb:='{}'; val jsonb;
BEGIN
 PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','app_role','coach','tenant_id','10000000-0000-0000-0000-000000000001','sub','90000000-0000-0000-0000-0000000000'||who)::text,true);
 FOREACH item IN ARRAY ARRAY['contacts','sales','suite'] LOOP
  BEGIN
   EXECUTE format('SELECT crm_%s_snapshot($1)',item) INTO val USING l;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Location not authorized' THEN RAISE; END IF;
   val:='"denied"';
  END;
  result:=result||jsonb_build_object(item,val);
 END LOOP;
 RETURN result;
END $$;
CREATE TEMP TABLE role_samples AS SELECT i,pg_temp.sample_role(i) val FROM generate_series(11,13) i;
