BEGIN;
CREATE FUNCTION public.crm_suite_reports(p_location uuid,p_filter jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH config AS (SELECT timezone FROM crm_locations WHERE location_id=p_location),
 cohort AS (
  SELECT t.*,r.data AS opportunity FROM crm_threads t LEFT JOIN crm_suite_records r ON
   r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text
  WHERE t.location_id=p_location AND t.created_at IS NOT NULL
  AND (NULLIF(p_filter->>'date_from','') IS NULL OR (t.created_at AT TIME ZONE (SELECT timezone FROM config))::date >= (p_filter->>'date_from')::date)
  AND (NULLIF(p_filter->>'date_to','') IS NULL OR (t.created_at AT TIME ZONE (SELECT timezone FROM config))::date <= (p_filter->>'date_to')::date)
  AND (NULLIF(p_filter->>'source','') IS NULL OR r.data->>'source'=p_filter->>'source')
 ), observations AS (
  SELECT c.*,EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=c.tenant_id AND m.kid_id=c.kid_id AND m.status='active') AS enrolled,
  EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=c.tenant_id AND
   (b.crm_prospect_id=c.id OR b.kid_id=c.kid_id) AND b.status='completed') AS attended,
  EXISTS(SELECT 1 FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=c.tenant_id AND
   (b.crm_prospect_id=c.id OR b.kid_id=c.kid_id) AND b.status='no_show') AS no_show,
  (SELECT min((e->>'at')::timestamptz) FROM jsonb_array_elements(c.data->'events') e
   WHERE e->>'author'='staff' AND e->>'kind'='parent SMS' AND (e->>'at')::timestamptz>=c.created_at) AS first_response
  FROM cohort c
 ), measurements AS (
 SELECT 'leads' AS key,'Sourced leads' AS label,count(*)::numeric AS value,count(*)::numeric AS denominator,
  'One persisted inquiry per distinct source event; source replay creates no new inquiry.' AS definition,
  'Legacy inquiries without a known creation time are excluded, never assigned an invented historical time.' AS exclusions,
  COALESCE(jsonb_agg(id),'[]') AS rows,'inquiries' AS unit FROM observations
 UNION ALL SELECT 'first_response','First human response',avg(extract(epoch FROM first_response-created_at)),count(first_response),
  'Mean seconds from lead creation to first recorded manual staff SMS intent in this cohort; not proof of provider delivery.',
  'No-response, assistant-only and unknown-history inquiries excluded from mean.',COALESCE(jsonb_agg(id) FILTER(WHERE first_response IS NOT NULL),'[]'),'seconds' FROM observations
 UNION ALL SELECT 'queue_age','Open queue age',avg(extract(epoch FROM now()-created_at)) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),
  count(*) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),'Mean age of currently open cohort inquiries at this cutoff.',
  'Won/lost and unknown creation times excluded.',COALESCE(jsonb_agg(id) FILTER(WHERE data->>'stage' NOT IN ('Enrolled','Lost')),'[]'),'seconds' FROM observations
 UNION ALL SELECT 'booked','Evaluations booked',count(*) FILTER(WHERE data->'booking'->>'status' IN ('confirmed','completed')),count(*),
  'Cohort inquiries with a currently linked confirmed/completed canonical evaluation.','Cancelled/no-show excluded from booked; historical outcomes reported separately.',
  COALESCE(jsonb_agg(id) FILTER(WHERE data->'booking'->>'status' IN ('confirmed','completed')),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'attended','Evaluations attended',count(*) FILTER(WHERE attended),count(*),'Cohort inquiries with a native completed evaluation.',
  'No display-stage inference.',COALESCE(jsonb_agg(id) FILTER(WHERE attended),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'no_show','Evaluations no-show',count(*) FILTER(WHERE no_show),count(*),'Cohort inquiries with a native no-show evaluation; rebooking does not erase that evidence.',
  'Not inferred from a missed phone call.',COALESCE(jsonb_agg(id) FILTER(WHERE no_show),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'enrolled','Verified enrollments',count(*) FILTER(WHERE enrolled),count(*),'Cohort inquiries explicitly linked to a canonical athlete with an active membership at this cutoff.',
  'Stage-only wins and unresolved athlete links excluded.',COALESCE(jsonb_agg(id) FILTER(WHERE enrolled),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'conversion','Verified enrollment conversion',round(100.0*count(*) FILTER(WHERE enrolled)/NULLIF(count(*),0),2),count(*),
  'Verified enrollment inquiries divided by sourced inquiries in the same creation cohort.','Unavailable for an empty cohort.',COALESCE(jsonb_agg(id) FILTER(WHERE enrolled),'[]'),'percent' FROM observations
 UNION ALL SELECT 'lost','Lost opportunities',count(*) FILTER(WHERE data->>'stage'='Lost'),count(*),'Reasoned staff closures in the creation cohort.',
  'Loss reason and movement history remain on the native thread.',COALESCE(jsonb_agg(id) FILTER(WHERE data->>'stage'='Lost'),'[]'),'inquiries' FROM observations
 UNION ALL SELECT 'source:'||COALESCE(opportunity->>'source','unknown'),'Leads · '||COALESCE(opportunity->>'source','unknown'),count(*),count(*),
  'Distinct recorded source events in this creation cohort.','No phone-based deduplication of different guardians.',jsonb_agg(id),'inquiries' FROM observations GROUP BY opportunity->>'source'
 UNION ALL SELECT 'dispatch:'||o.status,'Dispatch · '||o.status,count(*),count(*),
  'Current durable dispatch state for this lead cohort. Accepted is not delivered; simulated evidence is not provider verification.',
  'Created-cohort view, including late receipts as of the current cutoff; not a send-date cohort.',jsonb_agg(DISTINCT o.thread_id),'dispatches'
  FROM crm_outbox o JOIN cohort c ON c.id=o.thread_id WHERE o.location_id=p_location GROUP BY o.status
 UNION ALL SELECT 'runs:'||(r.data->>'status'),'Workflow runs · '||(r.data->>'status'),count(*),count(*),
  'Pinned workflow enrollments for inquiries in the selected creation cohort.','One entry per permitted entity/intent; skipped entries remain in recovery evidence.',
  jsonb_agg(DISTINCT r.data->>'thread_id'),'runs' FROM crm_suite_records r JOIN cohort c ON c.id::text=r.data->>'thread_id'
  WHERE r.location_id=p_location AND r.kind='run' GROUP BY r.data->>'status'
 ) SELECT COALESCE(jsonb_agg(to_jsonb(measurements)),'[]') FROM measurements;
$$;

CREATE FUNCTION public.crm_suite_snapshot(p_location uuid,p_filter jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE l crm_locations%ROWTYPE; corp boolean; manage boolean; opps jsonb; records jsonb; workflows jsonb;
BEGIN
 SELECT * INTO l FROM crm_locations WHERE location_id=p_location;
 corp:=crm_suite_corporate(p_location); manage:=crm_suite_manager(p_location);
 IF l.location_id IS NULL OR NOT (crm_can_access(l.tenant_id,p_location) OR corp) THEN RAISE EXCEPTION 'Location not authorized'; END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC),'[]') INTO records FROM crm_suite_records r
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
   'enrollment_id',(SELECT id FROM memberships WHERE kid_id=t.kid_id AND tenant_id=l.tenant_id AND status='active' LIMIT 1),
   'reconciliation',CASE WHEN t.kid_id IS NULL THEN 'No verified native athlete/enrollment link' ELSE 'Native identity linked; evidence required for lifecycle outcomes' END)
   ORDER BY t.created_at NULLS LAST,t.id),'[]') INTO opps FROM crm_threads t LEFT JOIN crm_suite_records r
   ON r.location_id=p_location AND r.kind='opportunity' AND r.external_key=t.id::text WHERE t.location_id=p_location;
  SELECT COALESCE(jsonb_agg(data||jsonb_build_object('id',id) ORDER BY created_at),'[]') INTO workflows
   FROM crm_suite_records WHERE location_id=p_location AND kind='workflow';
 END IF;
 RETURN jsonb_build_object('capabilities',jsonb_build_object('manage',manage,'corporate',corp,'export',manage AND EXISTS(
  SELECT 1 FROM crm_operators WHERE user_id=auth.uid() AND location_id=p_location AND can_export)),
  'opportunities',opps,'workflows',workflows,'records',records,'stages',COALESCE((SELECT data->'stages'
  FROM crm_suite_records WHERE location_id=p_location AND kind='stage' AND external_key='main'),
  '["New inquiry","In follow-up","Evaluation booked","Evaluated","Decision pending","Enrolled","Lost"]'),
  'reports',CASE WHEN corp THEN '[]'::jsonb ELSE crm_suite_reports(p_location,p_filter) END,
  'timezone',l.timezone,'generated_at',now());
END; $$;
CREATE FUNCTION public.crm_suite_execute(p_location uuid,p_command jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE extra jsonb;
BEGIN
 extra:=crm_suite_command(p_location,p_command);
 RETURN crm_suite_snapshot(p_location)||extra;
END; $$;
-- Reports are exposed only through the authorization-checked snapshot.
REVOKE ALL ON FUNCTION crm_suite_reports(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION crm_suite_snapshot(uuid,jsonb),crm_suite_execute(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_suite_snapshot(uuid,jsonb),crm_suite_execute(uuid,jsonb) TO authenticated;
COMMIT;
