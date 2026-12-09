-- Fix inaccurate activity items in the contact Activity tab (Task 15).
--
-- Two issues:
--   1. crm_actions type mapping: send/send_later/call/email mapped to 'profile'
--      instead of 'communication', making them invisible when filtering by type.
--   2. crm_threads.events duplicates: staff outbound SMS/email events appear both
--      in the conversation event log AND in crm_actions + crm_outbox, causing
--      the same message to show 2-3 times in the activity list.
--
-- Fix: replace crm_workspace_activity with a corrected version that:
--   * Maps send/email/call actions to type='communication'
--   * Excludes staff-authored outbound SMS/email events from crm_threads.events
--     (they are already represented by crm_actions and crm_outbox entries)

CREATE OR REPLACE FUNCTION crm_workspace_activity(p_location uuid,p_contact text,p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w jsonb:=crm_workspace_profile(p_location,p_contact); ids uuid[]; rows jsonb; next_key text;
BEGIN
 SELECT array_agg((x->>'id')::uuid) INTO ids FROM jsonb_array_elements(w->'threads') x;
 WITH evidence AS (
  SELECT 'profile:'||id AS id,kind AS type,created_at AS at,actor::text AS actor,'CRM profile'::text AS source,
   'saved'::text AS outcome,evidence->>'summary' AS summary FROM crm_contact_workspace_events
   WHERE location_id=p_location AND contact_id=p_contact
  UNION ALL
  SELECT id,type,at,actor,source,outcome,summary FROM crm_workspace_normal_activity
   WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'audit:'||id,CASE WHEN kind ILIKE '%note%' THEN 'note' WHEN kind ILIKE '%tag%' THEN 'tag'
   WHEN kind ILIKE '%stage%' THEN 'opportunity' WHEN kind ILIKE '%callback%' THEN 'task' ELSE 'communication' END,
   created_at,actor::text,'CRM audit',COALESCE(evidence->>'status','recorded'),
   COALESCE(evidence->>'summary',evidence->>'reason',kind)
   FROM crm_activity WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  SELECT 'outbox:'||o.id,'communication',o.created_at,(SELECT actor::text FROM crm_actions WHERE location_id=p_location AND key=o.logical_key),'SMS queue',status,
   concat(left(body,1000),' · historical destination: ',COALESCE(destination_snapshot,'not recorded'))
   FROM crm_outbox o WHERE location_id=p_location AND thread_id=ANY(ids)
  UNION ALL
  -- Fixed: send/send_later/email/call map to 'communication'; profile stays for other actions.
  SELECT 'action:'||key,
   CASE WHEN payload->>'kind' LIKE 'tag%' THEN 'tag'
        WHEN payload->>'kind'='move_stage' THEN 'opportunity'
        WHEN payload->>'kind' IN ('note','save_note') THEN 'note'
        WHEN payload->>'kind' LIKE '%callback%' THEN 'task'
        WHEN payload->>'kind' IN ('send','send_later','email','call') THEN 'communication'
        ELSE 'profile' END,
   created_at,actor::text,'CRM action',state,COALESCE(payload->>'reason',payload->>'text',payload->>'kind')
   FROM crm_actions WHERE location_id=p_location AND (thread_id=ANY(ids) OR payload->>'contact_id'=p_contact OR
    EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'targets')='array' THEN payload->'targets' ELSE '[]' END) x WHERE x->>'contact_id'=p_contact))
  UNION ALL
  -- Fixed: skip staff outbound SMS/email events (already covered by crm_actions + crm_outbox).
  -- Keep: inbound (parent/guardian), internal notes, booking/stage/callback events.
  SELECT 'event:'||t.id||':'||e.ordinality,CASE WHEN e.value->>'kind' ILIKE '%note%' THEN 'note'
   WHEN e.value->>'kind' ILIKE '%stage%' THEN 'opportunity' WHEN e.value->>'kind' ILIKE '%book%' THEN 'booking'
   WHEN e.value->>'kind' ILIKE '%callback%' THEN 'task' ELSE 'communication' END,
   crm_contacts_timestamp(e.value->>'at'),NULL,'Conversation event',e.value->>'status',
   concat(e.value->>'kind',': ',e.value->>'body')
   FROM crm_threads t CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.data->'events','[]')) WITH ORDINALITY e
   WHERE t.id=ANY(ids)
   -- Exclude staff-sent SMS/email events that duplicate crm_actions + crm_outbox entries.
   AND NOT (
     e.value->>'author' = 'staff'
     AND (e.value->>'kind' ILIKE '%sms%' OR e.value->>'kind' ILIKE '%email%'
          OR e.value->>'kind' ILIKE '%sent%' OR e.value->>'kind' = 'send')
   )
  UNION ALL
  SELECT 'suite:'||r.id,CASE WHEN kind='tagging' THEN 'tag' WHEN kind='opportunity' THEN 'opportunity'
   WHEN kind='email' THEN 'communication' WHEN kind='import_task' THEN 'task' ELSE 'communication' END,
   created_at,NULL,'CRM '||kind,COALESCE(data->>'status','recorded'),
   COALESCE(data->>'subject',data->>'reason',data->>'next_action',data->>'name','Persisted '||kind||' record')
   FROM crm_suite_records r WHERE location_id=p_location AND kind IN ('tagging','opportunity','email','import_task','audit')
    AND (data->>'thread_id'=ANY(SELECT unnest(ids)::text) OR (kind='opportunity' AND external_key=ANY(SELECT unnest(ids)::text))
     OR (kind='tagging' AND ((data->>'entity_type'='family' AND 'family:'||(data->>'entity_id')=p_contact)
      OR (data->>'entity_type'='adult' AND data->>'entity_id'=crm_contacts_tag_target(p_location,w->'contact','adult')::text)
      OR (data->>'entity_type'='athlete' AND EXISTS(SELECT 1 FROM kids k WHERE k.id::text=r.data->>'entity_id'
        AND ('family:'||k.family_id=p_contact OR EXISTS(SELECT 1 FROM crm_threads tr WHERE tr.id=ANY(ids) AND tr.kid_id=k.id)))))))
  UNION ALL
  SELECT 'booking:'||b.id,'booking',COALESCE(crm_contacts_timestamp(to_jsonb(b)->>'created_at'),crm_contacts_timestamp(to_jsonb(b)->>'updated_at'),
   crm_contacts_timestamp(to_jsonb(b)->>'scheduled_start')),NULL,'Native booking snapshot',b.status,
   concat('Booking · ',COALESCE(to_jsonb(b)->>'starts_at',to_jsonb(b)->>'scheduled_start',to_jsonb(b)->>'scheduled_at',to_jsonb(b)->>'start_time','time not recorded'))
   FROM bookings b WHERE b.location_id=p_location AND b.tenant_id=(auth.jwt()->>'tenant_id')::uuid
    AND (EXISTS(SELECT 1 FROM crm_threads t WHERE t.id=ANY(ids) AND t.kid_id=b.kid_id)
     OR EXISTS(SELECT 1 FROM kids k WHERE k.id=b.kid_id AND 'family:'||k.family_id=p_contact))
 ), filtered AS (
  SELECT *,to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US')||'|'||id AS cursor_key FROM evidence
   WHERE at IS NOT NULL AND (COALESCE(p_filters->>'type','')='' OR type=p_filters->>'type')
   AND (COALESCE(p_filters->>'actor','')='' OR actor=p_filters->>'actor' OR (p_filters->>'actor'='unknown' AND actor IS NULL))
   AND (NULLIF(p_filters->>'date_from','') IS NULL OR at>=((p_filters->>'date_from')::date::timestamp AT TIME ZONE 'UTC'))
   AND (NULLIF(p_filters->>'date_to','') IS NULL OR at<(((p_filters->>'date_to')::date+interval '1 day') AT TIME ZONE 'UTC'))
 ), page AS (
  SELECT * FROM filtered WHERE COALESCE(p_filters->>'cursor','')='' OR cursor_key<p_filters->>'cursor'
   ORDER BY at DESC,id DESC LIMIT 51
 )
 SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('actor_label',(
  SELECT COALESCE(NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,full_name}',''),NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,name}',''))
  FROM auth.users u JOIN staff_locations g ON g.user_id=u.id AND g.location_id=p_location WHERE u.id::text=x.actor LIMIT 1
 )) ORDER BY at DESC,id DESC),'[]') INTO rows FROM page x;
 IF jsonb_array_length(rows)>50 THEN next_key:=rows->49->>'cursor_key'; rows:=rows-50; END IF;
 RETURN jsonb_build_object('items',rows,'next_cursor',next_key);
END; $$;

REVOKE ALL ON FUNCTION crm_workspace_activity(uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION crm_workspace_activity(uuid,text,jsonb) TO authenticated;
