-- NOT a migration: post-merge pushes supabase/migrations to the shared database.
-- Apply only after explicit approval of this exact change, in one transaction
-- (psql -1). Refuses a drifted crm_suite_snapshot. Safe to run twice.
-- The read logic and its authorization move, unchanged, into
-- crm_suite_snapshot_json; crm_suite_snapshot keeps its signature, privileges
-- and result and now wraps it.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.crm_suite_snapshot(uuid,jsonb)'::regprocedure)
    NOT IN ('cfc195e2746049ae71de3ab33a740c9c','63cc581dd0bd678f43c8ef412c81b576') THEN
  RAISE EXCEPTION 'crm_suite_snapshot differs from the reviewed definition';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.crm_suite_snapshot_json(p_location uuid,p_filter jsonb DEFAULT '{}') RETURNS json
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; corp boolean; manage boolean; opps jsonb; records json; workflows jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 corp:=crm_suite_corporate(p_location); manage:=crm_suite_manager(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(json_agg(r ORDER BY r.created_at DESC),'[]') INTO records FROM crm_suite_records r
  WHERE location_id=p_location AND (NOT corp OR kind IN ('template','proposal'));
 IF corp THEN opps:='[]';workflows:='[]';
 ELSE
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id,'thread_id',t.id,'adult',t.data->>'parent',
   'athlete',t.data->>'athlete','phone',t.phone,'program',COALESCE(r.data->>'program','Evaluation'),
   'source',COALESCE(r.data->>'source','legacy — source unknown'),'stage',COALESCE((SELECT data->'labels'->>(t.data->>'stage')
    FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),t.data->>'stage'),'owner',t.data->>'owner',
   'next_action',COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),
   'due_at',COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'booking_id',t.data->'booking'->>'id',
   'appointment_outcome',COALESCE(r.data->>'appointment_outcome',t.data->'booking'->>'status','awaiting reconciliation'),
   'enrollment_id',enrolled.id,
   'reconciliation',CASE WHEN t.kid_id IS NULL THEN 'No verified native athlete/enrollment link' ELSE 'Native identity linked; evidence required for lifecycle outcomes' END)
   ORDER BY t.created_at NULLS LAST,t.id),'[]') INTO opps FROM crm_threads t
   LEFT JOIN (
    SELECT m.kid_id,CASE WHEN count(*)=1 THEN (array_agg(m.id))[1]
      ELSE (SELECT id FROM memberships WHERE kid_id=m.kid_id AND tenant_id=l.tenant_id AND status='active' LIMIT 1)
      END AS id
    FROM memberships m WHERE m.tenant_id=l.tenant_id AND m.status='active'
      AND m.kid_id IN (SELECT kid_id FROM crm_threads WHERE location_id=p_location)
    GROUP BY m.kid_id
   ) enrolled USING(kid_id)
   LEFT JOIN crm_suite_records r
   ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text WHERE t.location_id=p_location;
  SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id) ORDER BY created_at),'[]') INTO workflows
   FROM crm_suite_records WHERE location_id=p_location AND kind='workflow';
 END IF;
 -- json, not jsonb: each jsonb level rebuilds the multi-megabyte records
 -- tree, and the result would be printed again for the response.
 RETURN json_build_object('capabilities',jsonb_build_object('manage',manage,'corporate',corp,'export',manage AND EXISTS(
  SELECT 1 FROM crm_operators WHERE user_id=auth.uid() AND location_id=p_location AND can_export)),
  'opportunities',opps,'workflows',workflows,'records',records,'stages',COALESCE((SELECT data->'stages'
  FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),
  '["New inquiry","In follow-up","Evaluation booked","Evaluated","Decision pending","Enrolled","Lost"]'),
  'reports',CASE WHEN corp THEN '[]'::jsonb ELSE crm_suite_reports(p_location,p_filter) END,
  'timezone',l.timezone,'generated_at',now());
END; $$;
CREATE OR REPLACE FUNCTION public.crm_suite_snapshot(p_location uuid,p_filter jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 RETURN crm_suite_snapshot_json(p_location,p_filter)::jsonb;
END; $$;
REVOKE ALL ON FUNCTION public.crm_suite_snapshot_json(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_suite_snapshot_json(uuid,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
