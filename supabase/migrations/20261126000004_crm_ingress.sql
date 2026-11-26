BEGIN;
CREATE TABLE public.crm_ingress_events (
 provider text NOT NULL,event_id text NOT NULL,location_id uuid REFERENCES crm_locations(location_id),
 source_id uuid REFERENCES crm_suite_records(id),payload jsonb NOT NULL,history jsonb NOT NULL DEFAULT '[]',
 status text NOT NULL DEFAULT 'pending',reason text,thread_id uuid REFERENCES crm_threads(id),
 received_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(provider,event_id)
);
ALTER TABLE crm_ingress_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_ingress_events FROM PUBLIC,anon,authenticated;
GRANT ALL ON crm_ingress_events TO service_role;
CREATE FUNCTION public.crm_ingress(p_provider text,p_event_id text,p_source uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
<<ingress>>
DECLARE s crm_suite_records%ROWTYPE; e crm_ingress_events%ROWTYPE; tid uuid; reason text;
BEGIN
 IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Verified ingress server required'; END IF;
 IF p_provider NOT IN ('meta','native') OR COALESCE(length(p_event_id),0) NOT BETWEEN 1 AND 180 OR octet_length(p_payload::text)>16384 THEN RAISE EXCEPTION 'Bounded source event identity required'; END IF;
 SELECT * INTO s FROM crm_suite_records WHERE id=p_source AND kind='source' AND data->>'kind'=p_provider AND COALESCE((data->>'enabled')::boolean,false);
 PERFORM pg_advisory_xact_lock(hashtextextended('crm-ingress:'||p_provider||':'||p_event_id,0));
 -- Unknown/unmapped events retain evidence server-side; no location is guessed.
 INSERT INTO crm_ingress_events(provider,event_id,source_id,location_id,payload)
 VALUES(p_provider,p_event_id,s.id,s.location_id,p_payload) ON CONFLICT DO NOTHING;
 SELECT * INTO e FROM crm_ingress_events WHERE provider=p_provider AND event_id=p_event_id FOR UPDATE;
 IF e.status='committed' THEN
  IF e.source_id IS DISTINCT FROM s.id OR (e.payload<>p_payload AND NOT COALESCE((p_payload->>'_pending')::boolean,false)) THEN RAISE EXCEPTION 'Source event identity collision'; END IF;
  RETURN jsonb_build_object('duplicate',true,'committed',true,'thread_id',e.thread_id);
 END IF;
 IF e.source_id IS DISTINCT FROM s.id AND NOT (e.source_id IS NULL AND s.data->>'page_id'=e.payload->>'page_id'
  AND s.data->>'form_id'=e.payload->>'form_id') THEN RAISE EXCEPTION 'Source mapping changed without matching verified page/form'; END IF;
 IF e.payload<>p_payload THEN
  UPDATE crm_ingress_events SET history=history||jsonb_build_array(jsonb_build_object('at',now(),'payload',payload,'reason',crm_ingress_events.reason)),
   payload=p_payload,source_id=s.id,location_id=s.location_id WHERE provider=p_provider AND event_id=p_event_id;
 END IF;
 IF s.id IS NULL THEN reason:='Unmapped or disabled source; approved mapping required';
 ELSIF COALESCE((p_payload->>'_pending')::boolean,false) THEN reason:='Approved test event received; awaiting bounded provider retrieval';
 ELSE
  BEGIN
   PERFORM pg_advisory_xact_lock(hashtextextended('booking:'||s.tenant_id::text,0));
   PERFORM pg_advisory_xact_lock(hashtextextended('crm:'||s.location_id::text,0));
   tid:=crm_suite_intake(s.location_id,p_payload||jsonb_build_object('source',p_provider,'source_id',p_event_id));
   PERFORM crm_suite_emit(s.location_id,'lead_created',tid,'source:'||p_provider||':'||p_event_id);
  EXCEPTION WHEN OTHERS THEN
   reason:='Approved fields incomplete or conflicted; staff review required';
  END;
 END IF;
 UPDATE crm_ingress_events SET status=CASE WHEN tid IS NULL THEN 'held' ELSE 'committed' END,
  thread_id=tid,reason=ingress.reason,updated_at=now() WHERE provider=p_provider AND event_id=p_event_id;
 IF s.id IS NOT NULL THEN
  UPDATE crm_suite_records SET data=data||jsonb_build_object('last_event_at',now(),
   'status',CASE WHEN tid IS NULL THEN 'held' ELSE 'event committed' END,'reason',COALESCE(reason,'Source identity reconciled; no outbound consent inferred')),updated_at=now() WHERE id=s.id;
  IF tid IS NULL THEN PERFORM crm_suite_record(s.location_id,'match','ingress:'||p_provider||':'||p_event_id,
   jsonb_build_object('status','held','reason',reason,'source_event_id',p_event_id,'next_action','Review authorized source fields, correct mapping and replay')); END IF;
 END IF;
 RETURN jsonb_build_object('committed',tid IS NOT NULL,'held',tid IS NULL,'thread_id',tid);
END; $$;
REVOKE ALL ON FUNCTION crm_ingress(text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION crm_ingress(text,text,uuid,jsonb) TO service_role;
COMMIT;
