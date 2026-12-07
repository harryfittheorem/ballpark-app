-- Included ONLY inside the candidate's transaction, after approved locations
-- and locks. No public mapping RPC is created. No all-locations fixture loader.
DO $mapping$
DECLARE l record; label text; pid uuid; sid uuid; i integer;
BEGIN
 IF EXISTS(SELECT 1 FROM crm_threads t JOIN approved_crm_locations a USING(location_id)
  WHERE t.data->>'stage' IS NULL OR t.data->>'stage' NOT IN
  ('New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost')) THEN
  RAISE EXCEPTION 'Unknown/null canonical stage: reconcile exact rows before approval';
 END IF;
 IF EXISTS(SELECT 1 FROM crm_suite_records r JOIN approved_crm_locations a USING(location_id)
  WHERE r.kind IN ('opportunity','stage') GROUP BY r.location_id,r.kind,r.external_key HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Ambiguous source opportunity/stage metadata';
 END IF;
 FOR l IN SELECT * FROM approved_crm_locations ORDER BY location_id LOOP
  pid:=md5(l.location_id||':evaluation')::uuid;
  INSERT INTO crm_sales_pipelines(id,location_id,name,is_default)
   VALUES(pid,l.location_id,'Evaluation',true) ON CONFLICT(id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM crm_sales_pipelines WHERE id=pid AND location_id=l.location_id AND is_default AND NOT archived) THEN
   RAISE EXCEPTION 'Default pipeline identity collision';
  END IF;
  i:=0;
  FOREACH label IN ARRAY ARRAY['New inquiry','In follow-up','Evaluation booked','Evaluated','Decision pending','Enrolled','Lost'] LOOP
   sid:=md5(l.location_id||':evaluation:'||label)::uuid;
   INSERT INTO crm_sales_stages(id,location_id,pipeline_id,name,position,semantic)
   VALUES(sid,l.location_id,pid,COALESCE((SELECT data->'labels'->>label FROM crm_suite_records
    WHERE location_id=l.location_id AND kind='stage' AND external_key='main'),label),i,label)
   ON CONFLICT(id) DO NOTHING;
   IF NOT EXISTS(SELECT 1 FROM crm_sales_stages WHERE id=sid AND location_id=l.location_id
    AND pipeline_id=pid AND semantic=label AND NOT archived) THEN RAISE EXCEPTION 'Stage identity collision'; END IF;
   i:=i+1;
  END LOOP;
  -- Explicit columns preserve the historical thread UUID and leave status Open,
  -- value NULL, and USD as denomination only (not inferred cash).
  INSERT INTO crm_sales_opportunities(id,location_id,name,contact_id,kid_id,thread_id,
   pipeline_id,stage_id,owner_id,source,next_action,due_at,legacy)
  SELECT t.id,l.location_id,
   left(COALESCE(NULLIF(t.data->>'athlete',''),t.data->>'parent','Evaluation')||' · Evaluation',160),
   crm_sales_contact_ref(l.location_id,t.id),
   CASE WHEN EXISTS(SELECT 1 FROM kids k JOIN families f ON f.id=k.family_id
    WHERE k.id=t.kid_id AND f.id=t.family_id AND f.tenant_id=t.tenant_id
     AND f.primary_location_id=l.location_id) THEN t.kid_id END,
   t.id,pid,s.id,
   CASE WHEN t.data->>'owner' ~ '^[0-9a-fA-F-]{36}$'
    AND crm_pilot_operator_allowed((t.data->>'owner')::uuid,t.tenant_id,l.location_id)
    THEN (t.data->>'owner')::uuid END,
   COALESCE(r.data->>'source','Unknown'),
   left(COALESCE(r.data->>'next_action',t.data->'callback'->>'reason','Review inquiry'),200),
   NULLIF(COALESCE(r.data->>'due_at',t.data->'callback'->>'due'),'')::timestamptz,true
  FROM crm_threads t JOIN crm_sales_stages s
   ON s.location_id=l.location_id AND s.semantic=t.data->>'stage'
  LEFT JOIN crm_suite_records r ON r.location_id=l.location_id
   AND r.kind='opportunity' AND r.external_key=t.id::text
  WHERE t.location_id=l.location_id AND t.tenant_id=l.tenant_id
  ON CONFLICT(id) DO NOTHING;
  -- Reruns do not overwrite edited deals or emit duplicate creation events.
  -- Exact identity conflicts fail the transaction, never silently drop a row.
  IF EXISTS(SELECT 1 FROM crm_threads t WHERE t.location_id=l.location_id
   AND NOT EXISTS(SELECT 1 FROM crm_sales_opportunities o WHERE o.id=t.id
    AND o.location_id=l.location_id AND o.thread_id=t.id AND o.legacy)) THEN
   RAISE EXCEPTION 'Missing or conflicting exact legacy opportunity identity';
  END IF;
 END LOOP;
END $mapping$;
