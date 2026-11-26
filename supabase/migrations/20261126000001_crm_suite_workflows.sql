BEGIN;
CREATE FUNCTION public.crm_suite_validate(p_steps jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE s jsonb; target text;
BEGIN
 IF jsonb_typeof(p_steps)<>'array' OR jsonb_array_length(p_steps) NOT BETWEEN 1 AND 40 THEN
  RAISE EXCEPTION 'A workflow requires 1–40 steps'; END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_steps) x)<>jsonb_array_length(p_steps) THEN
  RAISE EXCEPTION 'Every step requires a unique identifier'; END IF;
 FOR s IN SELECT * FROM jsonb_array_elements(p_steps) LOOP
  IF COALESCE(s->>'id','')!~'^[a-zA-Z0-9_-]{1,60}$' OR COALESCE(s->>'type','') NOT IN
   ('wait','branch','reply_or_timeout','task','tag','draft','sms','exit') THEN RAISE EXCEPTION 'Unsupported step or channel'; END IF;
  IF s->>'type' IN ('wait','reply_or_timeout') AND COALESCE((s->>'minutes')::int,0) NOT BETWEEN 1 AND 43200 THEN RAISE EXCEPTION 'Wait must be 1–43200 minutes'; END IF;
  IF s->>'type' IN ('task','draft','sms') AND (COALESCE(length(trim(s->>'text')),0) NOT BETWEEN 1 AND 1600 OR s->>'text'~'\{\{|\[[^]]*\]') THEN RAISE EXCEPTION 'Resolved, nonblank step wording required'; END IF;
  IF s->>'type'='branch' AND (COALESCE(s->>'field','') NOT IN ('stage','consent','verified','hold') OR
   NOT (s ? 'yes' AND s ? 'no' AND s ? 'unknown')) THEN RAISE EXCEPTION 'Branch requires field, yes, no and unknown paths'; END IF;
   IF s->>'type'='reply_or_timeout' AND NOT(s?'yes' AND s?'no') THEN RAISE EXCEPTION 'Reply-or-timeout requires reply and timeout targets'; END IF;
   FOR target IN SELECT value FROM jsonb_each_text(s) WHERE key IN ('yes','no','unknown','next') LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_steps) x WHERE x->>'id'=target) THEN RAISE EXCEPTION 'Branch target not found'; END IF;
  END LOOP;
 END LOOP;
END; $$;

CREATE FUNCTION public.crm_suite_enroll(p_location uuid,p_workflow uuid,p_thread uuid,p_event text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w crm_suite_records%ROWTYPE; t crm_threads%ROWTYPE; rid uuid; identity_key text; filters jsonb; op jsonb;
BEGIN
 SELECT * INTO w FROM crm_suite_records WHERE id=p_workflow AND location_id=p_location AND kind='workflow';
 SELECT * INTO t FROM crm_threads WHERE id=p_thread AND location_id=p_location;
 IF w.id IS NULL OR t.id IS NULL THEN RAISE EXCEPTION 'Workflow or thread not available in this location'; END IF;
 filters:=COALESCE(w.data->'filters','{}');
 SELECT data INTO op FROM crm_suite_records WHERE location_id=p_location AND kind='opportunity' AND external_key=t.id::text;
 IF (NULLIF(filters->>'source','') IS NOT NULL AND COALESCE(op->>'source','')<>filters->>'source') OR
  (NULLIF(filters->>'program','') IS NOT NULL AND COALESCE(op->>'program','')<>filters->>'program') OR
  (NULLIF(filters->>'stage','') IS NOT NULL AND t.data->>'stage'<>filters->>'stage') THEN RAISE EXCEPTION 'Workflow filter excluded this opportunity';END IF;
 IF w.data->>'status'<>'published' OR COALESCE((w.data->>'pause_new')::boolean,true) THEN RAISE EXCEPTION 'Workflow is not accepting new entries'; END IF;
 IF COALESCE(w.data->>'reentry','never')='never' AND EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location
  AND kind='run' AND data->>'workflow_id'=w.id::text AND data->>'thread_id'=t.id::text) THEN
  RAISE EXCEPTION 'Re-entry disabled for this workflow'; END IF;
 IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='run'
  AND data->>'workflow_id'=w.id::text AND data->>'thread_id'=t.id::text AND data->>'status' IN ('active','waiting','held')) THEN
  RAISE EXCEPTION 'An active enrollment already exists'; END IF;
 identity_key:=w.id::text||':'||COALESCE(t.family_id::text,t.phone)||':'||
  CASE WHEN w.data->>'intent'='appointment' THEN COALESCE(t.data->'booking'->>'id',t.id::text) ELSE 'campaign' END;
 IF EXISTS(SELECT 1 FROM crm_suite_records WHERE location_id=p_location AND kind='run' AND (external_key=identity_key OR data->>'intent_scope'=identity_key)
  AND (data->>'status' IN ('active','waiting','held') OR w.data->>'reentry'='never')) THEN RAISE EXCEPTION 'Household already entered this campaign intent'; END IF;
 rid:=crm_suite_record(p_location,'run',identity_key||CASE WHEN w.data->>'reentry'='after_exit' THEN ':'||p_event ELSE '' END,
 jsonb_build_object('intent_scope',identity_key,'workflow_id',w.id,'version',w.data->'version',
  'thread_id',t.id,'status','active','cursor',0,'next_at',now(),'entered_at',now(),'event',p_event,
  'entry_booking_id',t.data->'booking'->>'id','snapshot',w.data,'history','[]'::jsonb,'visits','{}'::jsonb));
 RETURN rid;
END; $$;
CREATE FUNCTION public.crm_suite_emit(p_location uuid,p_event text,p_thread uuid,p_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w crm_suite_records%ROWTYPE;
BEGIN
 FOR w IN SELECT * FROM crm_suite_records WHERE location_id=p_location AND kind='workflow'
  AND data->>'trigger'=p_event AND data->>'status'='published' AND NOT COALESCE((data->>'pause_new')::boolean,true) LOOP
  BEGIN
   PERFORM crm_suite_enroll(p_location,w.id,p_thread,p_key);
  EXCEPTION WHEN raise_exception THEN
   -- Explicit duplicate/re-entry suppression must not roll back a booking.
   PERFORM crm_suite_record(p_location,'audit','entry:'||w.id||':'||p_key,
    jsonb_build_object('kind','entry excluded','workflow_id',w.id,'thread_id',p_thread,'reason',SQLERRM));
  END;
 END LOOP;
END; $$;

CREATE FUNCTION public.crm_suite_advance(p_location uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
<<advance>>
DECLARE r crm_suite_records%ROWTYPE; w crm_suite_records%ROWTYPE; t crm_threads%ROWTYPE;
 d jsonb; steps jsonb; s jsonb; snap jsonb; visits jsonb; cursor int; n int; target text; result text;
 v_id uuid; reason text; out_id uuid;
BEGIN
 FOR r IN SELECT * FROM crm_suite_records WHERE location_id=p_location AND kind='run'
  AND data->>'status' IN ('active','waiting') AND (data->>'next_at')::timestamptz<=now()
  ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 100 LOOP
  SELECT * INTO t FROM crm_threads WHERE id=(r.data->>'thread_id')::uuid AND location_id=p_location FOR UPDATE;
  SELECT * INTO w FROM crm_suite_records WHERE id=(r.data->>'workflow_id')::uuid AND location_id=p_location AND kind='workflow';
  d:=r.data; steps:=d->'snapshot'->'published_steps'; cursor:=(d->>'cursor')::int;
  reason:=NULL;
  IF t.id IS NULL OR w.id IS NULL THEN reason:='Missing authoritative thread/workflow';
  ELSIF t.data->>'hold'='STOP' THEN reason:='STOP';
  ELSIF t.data->>'hold' IS NOT NULL THEN reason:='Human/identity hold';
  ELSIF COALESCE((w.data->>'pause_outbound')::boolean,true) THEN
   CONTINUE; -- no catch-up: the next check evaluates only this one run cursor
  ELSIF t.data->'booking'->>'status'='confirmed' AND
   (d->'snapshot'->>'trigger') NOT IN ('booking','attendance','enrollment') AND
   (d->>'entry_booking_id') IS DISTINCT FROM (t.data->'booking'->>'id') THEN reason:='Authoritative booking goal';
  END IF;
  IF reason IS NOT NULL THEN
   d:=d||jsonb_build_object('status',CASE WHEN reason='Authoritative booking goal' THEN 'exited' ELSE 'held' END,'reason',reason);
   UPDATE crm_outbox SET status='suppressed',reason=advance.reason WHERE location_id=p_location
    AND logical_key LIKE 'run:'||r.id||':%' AND status IN ('queued','held');
  ELSE
   FOR n IN 1..16 LOOP
    s:=steps->cursor;
    IF s IS NULL THEN d:=d||'{"status":"exited","reason":"End of pinned version"}'; EXIT; END IF;
    visits:=COALESCE(d->'visits','{}'); result:=''; target:=NULL;
    IF COALESCE((visits->>(s->>'id'))::int,0)>=3 THEN
     d:=d||'{"status":"held","reason":"Bounded loop limit: staff review"}'; EXIT;
    END IF;
    visits:=jsonb_set(visits,ARRAY[s->>'id'],to_jsonb(COALESCE((visits->>(s->>'id'))::int,0)+1));
    d:=jsonb_set(d,'{visits}',visits);
    CASE s->>'type'
    WHEN 'exit' THEN d:=d||'{"status":"exited","reason":"Goal/exit step"}'; result:='Exited';
    WHEN 'wait','reply_or_timeout' THEN
     IF d->>'waiting_step' IS DISTINCT FROM s->>'id' THEN
      d:=d||jsonb_build_object('status','waiting','waiting_step',s->>'id','wait_started',now(),
       'next_at',now()+make_interval(mins=>(s->>'minutes')::int));
      result:='Waiting from first execution; no backdated catch-up';
     ELSE
      IF s->>'type'='reply_or_timeout' THEN
       IF EXISTS(SELECT 1 FROM jsonb_array_elements(t.data->'events') e WHERE e->>'author'='parent'
        AND (e->>'at')::timestamptz>(d->>'wait_started')::timestamptz) THEN target:=s->>'yes'; result:='Parent replied';
       ELSE target:=s->>'no'; result:='Timeout elapsed'; END IF;
      END IF;
      d:=(d-'waiting_step')||'{"status":"active"}';
     END IF;
    WHEN 'branch' THEN
      result:=CASE WHEN s->>'field'='verified' THEN 'guardian_verified' ELSE s->>'field' END;
      IF NOT (t.data ? result) OR t.data->result='null'::jsonb THEN target:=s->>'unknown'; result:='Unknown path';
      ELSIF t.data->>result=s->>'equals' THEN target:=s->>'yes'; result:='Matched path';
     ELSE target:=s->>'no'; result:='Not matched path'; END IF;
    WHEN 'task' THEN
     PERFORM crm_execute(p_location,jsonb_build_object('kind','callback','key','run:'||r.id||':'||cursor,
      'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
     result:='One durable staff callback; human hold set';
    WHEN 'tag' THEN
     IF NOT EXISTS(SELECT 1 FROM crm_suite_records WHERE id=(s->>'tag_id')::uuid AND location_id=p_location
      AND kind='tag' AND NOT COALESCE((data->>'archived')::boolean,false) AND data->>'entity'='opportunity') THEN
      d:=d||'{"status":"held","reason":"Active opportunity tag required"}'; EXIT;
     END IF;
     PERFORM crm_suite_record(p_location,'tagging',(s->>'tag_id')||':'||t.id,
      jsonb_build_object('tag_id',s->>'tag_id','entity_type','opportunity','entity_id',t.id,'thread_id',t.id,'reason','Pinned workflow step'));
     result:='Opportunity tag applied';
    WHEN 'draft','sms' THEN
     IF EXISTS(SELECT 1 FROM crm_outbox WHERE location_id=p_location AND logical_key='run:'||r.id||':'||cursor AND status='unknown') THEN
      d:=d||'{"status":"held","reason":"Provider outcome unknown; never automatically resend"}'; EXIT;
     END IF;
     -- Reviewed/delegated permissions still pass through the existing native
     -- action boundary and provider policy; never infer consent from a tag.
     IF s->>'type'='sms' AND d->'snapshot'->>'authority'='delegated'
      AND COALESCE((d->'snapshot'->>'approved_sms')::boolean,false) THEN
      PERFORM crm_execute(p_location,jsonb_build_object('kind','send','source','agent','key','run:'||r.id||':'||cursor,
       'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
      result:='Queued for current native permission checks; not delivered';
     ELSE
      IF COALESCE(t.data->>'sms_draft','')<>'' THEN
       PERFORM crm_suite_record(p_location,'assistant_draft',r.id||':'||cursor,
        jsonb_build_object('thread_id',t.id,'text',s->>'text','version',d->'version','reason','Preserved existing human draft'));
       result:='Suggestion saved separately; human draft preserved';
      ELSE
       PERFORM crm_execute(p_location,jsonb_build_object('kind','save_sms','key','run:'||r.id||':'||cursor,
        'thread_id',t.id,'revision',(t.data->>'revision')::int,'text',s->>'text'));
       result:='Editable draft only; no outreach';
      END IF;
     END IF;
     d:=d||jsonb_build_object('next_at',now()+interval '1 minute'); -- one contact action per check
    ELSE d:=d||'{"status":"held","reason":"Unsupported node"}'; result:='Unsupported';
    END CASE;
    d:=jsonb_set(d,'{history}',COALESCE(d->'history','[]')||jsonb_build_array(jsonb_build_object('id',s->>'id','type',s->>'type','result',result,'at',now())));
    IF d->>'status' IN ('held','exited') OR d->>'waiting_step'=s->>'id' THEN EXIT; END IF;
    IF target IS NOT NULL THEN
     SELECT ordinality::int-1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY x WHERE value->>'id'=target;
    ELSIF s?'next' THEN SELECT ordinality::int-1 INTO cursor FROM jsonb_array_elements(steps) WITH ORDINALITY WHERE value->>'id'=s->>'next';
    ELSE cursor:=cursor+1; END IF;
    d:=jsonb_set(d,'{cursor}',to_jsonb(cursor));
    SELECT * INTO t FROM crm_threads WHERE id=t.id;
    IF s->>'type' IN ('draft','sms','task') THEN EXIT; END IF;
   END LOOP;
  END IF;
  UPDATE crm_suite_records SET data=d,updated_at=now() WHERE id=r.id;
 END LOOP;
END; $$;

CREATE FUNCTION public.crm_suite_booking_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t crm_threads%ROWTYPE; event text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM crm_evaluation_services WHERE location_id=NEW.location_id AND session_type_id=NEW.session_type_id) THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE location_id=NEW.location_id AND
 (id=NEW.crm_prospect_id OR (kid_id IS NOT NULL AND kid_id=NEW.kid_id)) LOOP
  IF NEW.status IN ('confirmed','completed') THEN
   UPDATE crm_outbox SET status='suppressed',reason='Canonical booking stopped pending sales follow-up'
   WHERE thread_id=t.id AND location_id=NEW.location_id AND purpose='inquiry' AND status IN ('queued','held');
  END IF;
  event:=CASE WHEN NEW.status='completed' THEN 'attendance' WHEN NEW.status='confirmed' THEN 'booking' ELSE 'stage_changed' END;
  IF NEW.status='completed' THEN
   UPDATE crm_threads SET data=data||'{"stage":"Evaluated"}' WHERE id=t.id AND data->>'stage'<>'Enrolled';
  ELSIF NEW.status IN ('no_show','cancelled') THEN
   UPDATE crm_threads SET data=data||jsonb_build_object('stage','In follow-up','callback',
    jsonb_build_object('id',COALESCE(data->'callback'->>'id',gen_random_uuid()::text),'reason','Evaluation '||NEW.status||'; review and rebook',
    'question','Offer a new eligible opening','due',now(),'status','due','owner',COALESCE(data->>'owner','Staff queue')))
    WHERE id=t.id;
  END IF;
  UPDATE crm_suite_records SET data=data||jsonb_build_object('appointment_outcome',NEW.status,
   'next_action',CASE WHEN NEW.status IN ('no_show','cancelled') THEN 'Review evaluation outcome and rebook' ELSE 'Review next lifecycle step' END),
   updated_at=now() WHERE location_id=NEW.location_id AND kind='opportunity' AND data->>'thread_id'=t.id::text;
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start THEN
   PERFORM crm_suite_emit(NEW.location_id,event,t.id,'booking:'||NEW.id||':'||NEW.status||':'||NEW.scheduled_start);
  END IF;
 END LOOP;
 RETURN NEW;
END; $$;
CREATE TRIGGER crm_suite_booking AFTER INSERT OR UPDATE OF scheduled_start,status ON bookings FOR EACH ROW EXECUTE FUNCTION crm_suite_booking_event();
CREATE FUNCTION public.crm_suite_enrollment_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t crm_threads%ROWTYPE;
BEGIN
 IF NEW.status<>'active' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status='active' THEN RETURN NEW; END IF;
 FOR t IN SELECT * FROM crm_threads WHERE tenant_id=NEW.tenant_id AND kid_id=NEW.kid_id LOOP
  UPDATE crm_threads SET data=data||jsonb_build_object('stage','Enrolled','revision',(data->>'revision')::int+1,
   'events',(data->'events')||crm_event('enrollment','native','Native active membership verified. No CRM stage edit or payment action created this membership.','verified',false)) WHERE id=t.id;
  PERFORM crm_suite_emit(t.location_id,'enrollment',t.id,'membership:'||NEW.id||':active');
 END LOOP;
 RETURN NEW;
END; $$;
CREATE TRIGGER crm_suite_enrollment AFTER INSERT OR UPDATE OF status ON memberships FOR EACH ROW EXECUTE FUNCTION crm_suite_enrollment_event();

REVOKE ALL ON FUNCTION crm_suite_validate(jsonb),crm_suite_enroll(uuid,uuid,uuid,text),
 crm_suite_emit(uuid,text,uuid,text),crm_suite_advance(uuid),crm_suite_booking_event(),crm_suite_enrollment_event() FROM PUBLIC,anon,authenticated;
COMMIT;
