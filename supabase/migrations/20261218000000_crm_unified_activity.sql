-- Expand crm_workspace_activity with workflow runs, voice calls, and linked
-- family membership & payment milestones (Task 729).
--
-- Preserves all existing activity sources and accuracy fixes from
-- 20261215000200_crm_activity_accuracy.sql while strictly enforcing tenant and
-- location authorization via crm_workspace_profile(p_location, p_contact).
--
-- Guarded views handle optional tables (payment_events, membership_admin_events,
-- crm_voice_calls) so both production databases and minimal staging/preview
-- fixtures execute cleanly without schema assumptions.

BEGIN;

DO $$ BEGIN
 IF to_regclass('public.payment_events') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_payment_activity AS
   SELECT id, tenant_id, membership_id, amount_cents, payment_method, status, created_at
   FROM payment_events$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_payment_activity AS SELECT
   NULL::uuid AS id, NULL::uuid AS tenant_id, NULL::uuid AS membership_id,
   NULL::integer AS amount_cents, NULL::text AS payment_method,
   NULL::text AS status, NULL::timestamptz AS created_at
  WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_payment_activity FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
 IF to_regclass('public.membership_admin_events') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_membership_admin_activity AS
   SELECT id, tenant_id, membership_id, event_type, note, created_by, created_at
   FROM membership_admin_events$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_membership_admin_activity AS SELECT
   NULL::uuid AS id, NULL::uuid AS tenant_id, NULL::uuid AS membership_id,
   NULL::text AS event_type, NULL::text AS note,
   NULL::text AS created_by, NULL::timestamptz AS created_at
  WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_membership_admin_activity FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
 IF to_regclass('public.crm_voice_calls') IS NOT NULL THEN
  EXECUTE $view$CREATE OR REPLACE VIEW crm_workspace_call_activity AS
   SELECT id, tenant_id, location_id, thread_id, actor_id, method, phase,
    customer_status, customer_joined, created_at, ended_at
   FROM crm_voice_calls$view$;
 ELSE
  CREATE OR REPLACE VIEW crm_workspace_call_activity AS SELECT
   NULL::uuid AS id, NULL::uuid AS tenant_id, NULL::uuid AS location_id,
   NULL::uuid AS thread_id, NULL::uuid AS actor_id, NULL::text AS method,
   NULL::text AS phase, NULL::text AS customer_status,
   NULL::boolean AS customer_joined, NULL::timestamptz AS created_at,
   NULL::timestamptz AS ended_at
  WHERE false;
 END IF;
END $$;
REVOKE ALL ON crm_workspace_call_activity FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION crm_workspace_activity(p_location uuid, p_contact text, p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
 w jsonb := crm_workspace_profile(p_location, p_contact);
 l_tenant uuid;
 v_family_id uuid;
 ids uuid[];
 rows jsonb;
 next_key text;
BEGIN
 SELECT tenant_id INTO l_tenant FROM crm_locations WHERE location_id = p_location;
 v_family_id := NULLIF(w->'contact'->>'family_id', '')::uuid;
 SELECT COALESCE(array_agg((x->>'id')::uuid), ARRAY[]::uuid[]) INTO ids
  FROM jsonb_array_elements(COALESCE(w->'threads', '[]'::jsonb)) x;

 WITH authorized_memberships AS (
  SELECT m.id, m.tenant_id, m.kid_id, m.plan_name, m.status, to_jsonb(m) AS raw
  FROM memberships m
  WHERE m.tenant_id = l_tenant
   AND (
    (v_family_id IS NOT NULL AND (
     to_jsonb(m)->>'family_id' = v_family_id::text
     OR EXISTS (SELECT 1 FROM kids k WHERE k.id = m.kid_id AND k.family_id = v_family_id)
    ))
    OR EXISTS (
     SELECT 1 FROM crm_threads t
     WHERE t.id = ANY(ids) AND t.tenant_id = l_tenant AND t.location_id = p_location
      AND t.kid_id IS NOT NULL AND t.kid_id = m.kid_id
    )
   )
 ),
 evidence AS (
  -- 1. Contact workspace profile/conversation events
  SELECT 'profile:'||id AS id, kind AS type, created_at AS at, actor::text AS actor,
   'CRM profile'::text AS source, 'saved'::text AS outcome, evidence->>'summary' AS summary
  FROM crm_contact_workspace_events
  WHERE location_id = p_location AND contact_id = p_contact

  UNION ALL
  -- 2. Normal-channel messaging attempts (SMS / email)
  SELECT id, type, at, actor, source, outcome, summary
  FROM crm_workspace_normal_activity
  WHERE location_id = p_location AND thread_id = ANY(ids)

  UNION ALL
  -- 3. CRM audit entries
  SELECT 'audit:'||id,
   CASE WHEN kind ILIKE '%note%' THEN 'note'
        WHEN kind ILIKE '%tag%' THEN 'tag'
        WHEN kind ILIKE '%stage%' THEN 'opportunity'
        WHEN kind ILIKE '%callback%' THEN 'task'
        WHEN kind ILIKE '%call%' THEN 'call'
        WHEN kind ILIKE '%workflow%' THEN 'workflow'
        ELSE 'communication' END,
   created_at, actor::text, 'CRM audit', COALESCE(evidence->>'status', 'recorded'),
   COALESCE(evidence->>'summary', evidence->>'reason', kind)
  FROM crm_activity
  WHERE location_id = p_location AND thread_id = ANY(ids)

  UNION ALL
  -- 4. SMS outbox queue
  SELECT 'outbox:'||o.id, 'communication', o.created_at,
   (SELECT actor::text FROM crm_actions WHERE location_id = p_location AND key = o.logical_key),
   'SMS queue', status,
   concat(left(body, 1000), ' · historical destination: ', COALESCE(destination_snapshot, 'not recorded'))
  FROM crm_outbox o
  WHERE location_id = p_location AND thread_id = ANY(ids)

  UNION ALL
  -- 5. CRM actions (send/send_later/email map to communication; call maps to call)
  SELECT 'action:'||key,
   CASE WHEN payload->>'kind' LIKE 'tag%' THEN 'tag'
        WHEN payload->>'kind' = 'move_stage' THEN 'opportunity'
        WHEN payload->>'kind' IN ('note', 'save_note') THEN 'note'
        WHEN payload->>'kind' LIKE '%callback%' THEN 'task'
        WHEN payload->>'kind' = 'call' THEN 'call'
        WHEN payload->>'kind' IN ('send', 'send_later', 'email') THEN 'communication'
        ELSE 'profile' END,
   created_at, actor::text, 'CRM action', state,
   COALESCE(payload->>'reason', payload->>'text', payload->>'kind')
  FROM crm_actions
  WHERE location_id = p_location
   AND (thread_id = ANY(ids) OR payload->>'contact_id' = p_contact OR
    EXISTS (SELECT 1 FROM jsonb_array_elements(
     CASE WHEN jsonb_typeof(payload->'targets') = 'array' THEN payload->'targets' ELSE '[]'::jsonb END
    ) x WHERE x->>'contact_id' = p_contact))

  UNION ALL
  -- 6. Conversation thread events (excluding duplicate staff outbound SMS/email)
  SELECT 'event:'||t.id||':'||e.ordinality,
   CASE WHEN e.value->>'kind' ILIKE '%note%' THEN 'note'
        WHEN e.value->>'kind' ILIKE '%stage%' THEN 'opportunity'
        WHEN e.value->>'kind' ILIKE '%book%' THEN 'booking'
        WHEN e.value->>'kind' ILIKE '%callback%' THEN 'task'
        WHEN e.value->>'kind' ILIKE '%call%' THEN 'call'
        WHEN e.value->>'kind' ILIKE '%enrollment%' THEN 'membership'
        ELSE 'communication' END,
   crm_contacts_timestamp(e.value->>'at'), NULL, 'Conversation event', e.value->>'status',
   concat(e.value->>'kind', ': ', e.value->>'body')
  FROM crm_threads t
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.data->'events', '[]'::jsonb)) WITH ORDINALITY e
  WHERE t.id = ANY(ids)
   AND NOT (
    e.value->>'author' = 'staff'
    AND (e.value->>'kind' ILIKE '%sms%' OR e.value->>'kind' ILIKE '%email%'
         OR e.value->>'kind' ILIKE '%sent%' OR e.value->>'kind' = 'send')
   )

  UNION ALL
  -- 7. CRM suite records (tags, opportunities, emails, import tasks, audits)
  SELECT 'suite:'||r.id,
   CASE WHEN kind = 'tagging' THEN 'tag'
        WHEN kind = 'opportunity' THEN 'opportunity'
        WHEN kind = 'email' THEN 'communication'
        WHEN kind = 'import_task' THEN 'task'
        ELSE 'communication' END,
   created_at, NULL, 'CRM '||kind, COALESCE(data->>'status', 'recorded'),
   COALESCE(data->>'subject', data->>'reason', data->>'next_action', data->>'name', 'Persisted '||kind||' record')
  FROM crm_suite_records r
  WHERE location_id = p_location
   AND kind IN ('tagging', 'opportunity', 'email', 'import_task', 'audit')
   AND (data->>'thread_id' = ANY(SELECT unnest(ids)::text)
    OR (kind = 'opportunity' AND external_key = ANY(SELECT unnest(ids)::text))
    OR (kind = 'tagging' AND (
     (data->>'entity_type' = 'family' AND 'family:'||(data->>'entity_id') = p_contact)
     OR (data->>'entity_type' = 'adult' AND data->>'entity_id' = crm_contacts_tag_target(p_location, w->'contact', 'adult')::text)
     OR (data->>'entity_type' = 'athlete' AND EXISTS (
      SELECT 1 FROM kids k WHERE k.id::text = r.data->>'entity_id'
       AND ('family:'||k.family_id = p_contact OR EXISTS (SELECT 1 FROM crm_threads tr WHERE tr.id = ANY(ids) AND tr.kid_id = k.id))
     ))
    )))

  UNION ALL
  -- 8. Workflow enrollments (from crm_suite_records kind='run')
  SELECT 'workflow_enter:'||r.id, 'workflow',
   COALESCE(crm_contacts_timestamp(r.data->>'entered_at'), r.created_at),
   NULL, 'CRM workflow', 'enrolled',
   concat('Enrolled in workflow: ', COALESCE(NULLIF(r.data->'snapshot'->>'name', ''), 'Workflow'))
  FROM crm_suite_records r
  WHERE r.location_id = p_location AND r.kind = 'run'
   AND r.data->>'thread_id' = ANY(SELECT unnest(ids)::text)

  UNION ALL
  -- 9. Workflow exits / holds (from crm_suite_records kind='run')
  SELECT 'workflow_exit:'||r.id, 'workflow',
   COALESCE(r.updated_at, r.created_at),
   NULL, 'CRM workflow', r.data->>'status',
   concat(
    CASE WHEN r.data->>'status' = 'exited' THEN 'Exited workflow: ' ELSE 'Workflow held: ' END,
    COALESCE(NULLIF(r.data->'snapshot'->>'name', ''), 'Workflow'),
    CASE WHEN NULLIF(r.data->>'reason', '') IS NOT NULL THEN ' · '||(r.data->>'reason') ELSE '' END
   )
  FROM crm_suite_records r
  WHERE r.location_id = p_location AND r.kind = 'run'
   AND r.data->>'thread_id' = ANY(SELECT unnest(ids)::text)
   AND r.data->>'status' IN ('exited', 'held')

  UNION ALL
  -- 10. Voice calls (completed / missed / ended)
  SELECT 'call:'||c.id, 'call',
   COALESCE(c.ended_at, c.created_at),
   c.actor_id::text, 'CRM calling',
   CASE
    WHEN c.customer_status IN ('no-answer', 'busy', 'failed', 'canceled') THEN 'missed'
    WHEN c.phase = 'ended' AND COALESCE(c.customer_joined, false) THEN 'completed'
    WHEN c.phase = 'ended' THEN 'missed'
    ELSE COALESCE(NULLIF(c.customer_status, ''), c.phase, 'recorded')
   END,
   CASE
    WHEN c.customer_status IN ('no-answer', 'busy', 'failed', 'canceled')
     OR (c.phase = 'ended' AND NOT COALESCE(c.customer_joined, false))
     THEN concat('Missed call (', COALESCE(c.customer_status, 'no answer'), ')')
    WHEN c.phase = 'ended' AND COALESCE(c.customer_joined, false)
     THEN 'Completed call'
    ELSE concat('Call ', COALESCE(NULLIF(c.phase, ''), 'started'))
   END
  FROM crm_workspace_call_activity c
  WHERE c.tenant_id = l_tenant AND c.location_id = p_location AND c.thread_id = ANY(ids)

  UNION ALL
  -- 11. Native booking snapshots
  SELECT 'booking:'||b.id, 'booking',
   COALESCE(crm_contacts_timestamp(to_jsonb(b)->>'created_at'), crm_contacts_timestamp(to_jsonb(b)->>'updated_at'),
    crm_contacts_timestamp(to_jsonb(b)->>'scheduled_start')),
   NULL, 'Native booking snapshot', b.status,
   concat('Booking · ', COALESCE(to_jsonb(b)->>'starts_at', to_jsonb(b)->>'scheduled_start',
    to_jsonb(b)->>'scheduled_at', to_jsonb(b)->>'start_time', 'time not recorded'))
  FROM bookings b
  WHERE b.location_id = p_location AND b.tenant_id = l_tenant
   AND (EXISTS (SELECT 1 FROM crm_threads t WHERE t.id = ANY(ids) AND t.kid_id = b.kid_id)
    OR EXISTS (SELECT 1 FROM kids k WHERE k.id = b.kid_id AND 'family:'||k.family_id = p_contact))

  UNION ALL
  -- 12. Linked family membership enrolled
  SELECT 'membership_start:'||m.id, 'membership',
   COALESCE(crm_contacts_timestamp(m.raw->>'started_at'), crm_contacts_timestamp(m.raw->>'created_at')),
   NULL, 'Membership', COALESCE(m.status, 'active'),
   concat('Membership enrolled: ', COALESCE(NULLIF(m.plan_name, ''), 'Membership'))
  FROM authorized_memberships m

  UNION ALL
  -- 13. Linked family membership paused
  SELECT 'membership_pause:'||m.id, 'membership',
   crm_contacts_timestamp(m.raw->>'paused_at'),
   NULL, 'Membership', 'paused',
   concat('Membership paused: ', COALESCE(NULLIF(m.plan_name, ''), 'Membership'),
    CASE WHEN NULLIF(m.raw->>'pause_end', '') IS NOT NULL
     THEN ' (until '||left(m.raw->>'pause_end', 10)||')' ELSE '' END)
  FROM authorized_memberships m
  WHERE NULLIF(m.raw->>'paused_at', '') IS NOT NULL

  UNION ALL
  -- 14. Linked family membership cancelled / cancel requested
  SELECT 'membership_cancel:'||m.id, 'membership',
   COALESCE(crm_contacts_timestamp(m.raw->>'cancel_effective_at'),
    crm_contacts_timestamp(m.raw->>'cancel_requested_at'),
    crm_contacts_timestamp(m.raw->>'cancelled_at'),
    crm_contacts_timestamp(m.raw->>'updated_at')),
   NULL, 'Membership',
   CASE WHEN m.status = 'cancelled' THEN 'cancelled' ELSE 'cancel_requested' END,
   concat(
    CASE WHEN m.status = 'cancelled' THEN 'Membership cancelled: ' ELSE 'Cancellation requested: ' END,
    COALESCE(NULLIF(m.plan_name, ''), 'Membership')
   )
  FROM authorized_memberships m
  WHERE m.status = 'cancelled'
   OR NULLIF(m.raw->>'cancel_effective_at', '') IS NOT NULL
   OR NULLIF(m.raw->>'cancel_requested_at', '') IS NOT NULL
   OR NULLIF(m.raw->>'cancelled_at', '') IS NOT NULL

  UNION ALL
  -- 15. Linked family membership admin events (pause, resume, reset failure, etc.)
  SELECT 'membership_admin:'||ae.id, 'membership',
   ae.created_at,
   NULLIF(ae.created_by, ''), 'Membership admin', ae.event_type,
   concat(
    CASE ae.event_type
     WHEN 'pause' THEN 'Membership paused'
     WHEN 'resume' THEN 'Membership resumed'
     WHEN 'cancel' THEN 'Membership cancelled'
     WHEN 'reset_failure_count' THEN 'Payment failure count reset'
     WHEN 'eft_future_first_charge' THEN 'Scheduled first EFT charge'
     ELSE replace(ae.event_type, '_', ' ')
    END,
    CASE WHEN NULLIF(ae.note, '') IS NOT NULL THEN ' · '||left(ae.note, 200) ELSE '' END
   )
  FROM crm_workspace_membership_admin_activity ae
  JOIN authorized_memberships m ON m.id = ae.membership_id
  WHERE ae.tenant_id = l_tenant

  UNION ALL
  -- 16. Linked family payment milestones
  SELECT 'payment:'||pe.id, 'payment',
   pe.created_at, NULL, 'Billing', COALESCE(pe.status, 'paid'),
   concat(
    CASE pe.status
     WHEN 'paid' THEN 'Payment received'
     WHEN 'failed' THEN 'Payment failed'
     WHEN 'refunded' THEN 'Payment refunded'
     ELSE 'Payment '||COALESCE(pe.status, 'recorded')
    END,
    ' · $', to_char(COALESCE(pe.amount_cents, 0)::numeric / 100.0, 'FM999999990.00'),
    CASE WHEN NULLIF(pe.payment_method, '') IS NOT NULL THEN ' · '||upper(pe.payment_method) ELSE '' END
   )
  FROM crm_workspace_payment_activity pe
  JOIN authorized_memberships m ON m.id = pe.membership_id
  WHERE pe.tenant_id = l_tenant
 ),
 filtered AS (
  SELECT *, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')||'|'||id AS cursor_key
  FROM evidence
  WHERE at IS NOT NULL
   AND (COALESCE(p_filters->>'type', '') = '' OR type = p_filters->>'type')
   AND (COALESCE(p_filters->>'actor', '') = '' OR actor = p_filters->>'actor'
    OR (p_filters->>'actor' = 'unknown' AND actor IS NULL))
   AND (NULLIF(p_filters->>'date_from', '') IS NULL
    OR at >= ((p_filters->>'date_from')::date::timestamp AT TIME ZONE 'UTC'))
   AND (NULLIF(p_filters->>'date_to', '') IS NULL
    OR at < (((p_filters->>'date_to')::date + interval '1 day') AT TIME ZONE 'UTC'))
 ),
 page AS (
  SELECT * FROM filtered
  WHERE COALESCE(p_filters->>'cursor', '') = '' OR cursor_key < p_filters->>'cursor'
  ORDER BY at DESC, id DESC
  LIMIT 51
 )
 SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('actor_label', (
  SELECT COALESCE(NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,full_name}', ''), NULLIF(to_jsonb(u)#>>'{raw_user_meta_data,name}', ''))
  FROM auth.users u
  JOIN staff_locations g ON g.user_id = u.id AND g.location_id = p_location
  WHERE u.id::text = x.actor
  LIMIT 1
 )) ORDER BY at DESC, id DESC), '[]'::jsonb) INTO rows
 FROM page x;

 IF jsonb_array_length(rows) > 50 THEN
  next_key := rows->49->>'cursor_key';
  rows := rows - 50;
 END IF;

 RETURN jsonb_build_object('items', rows, 'next_cursor', next_key);
END; $$;

REVOKE ALL ON FUNCTION crm_workspace_activity(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_workspace_activity(uuid, text, jsonb) TO authenticated;

COMMIT;
