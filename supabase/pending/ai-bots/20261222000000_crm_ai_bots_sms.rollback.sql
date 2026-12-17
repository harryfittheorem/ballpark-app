-- Reverses 20261222000000_crm_ai_bots_sms.sql. Run before the contacts,
-- routing, manager, engine and foundation rollbacks. Restores the go-live guard
-- and the contact gate exactly as the contacts file defines them, and drops
-- only what the sms file added. Bot texts already written to
-- crm_messaging_attempts and the contact timeline are message history and stay.

DROP FUNCTION IF EXISTS public.crm_ai_finish_spend_alert_email(uuid, text);
DROP FUNCTION IF EXISTS public.crm_ai_claim_spend_alert_emails(integer, integer);
DROP FUNCTION IF EXISTS public.crm_ai_spend_alert_recipients(uuid, uuid);
DROP INDEX IF EXISTS public.crm_ai_spend_alerts_email_due;
ALTER TABLE public.crm_ai_spend_alerts
  DROP COLUMN IF EXISTS email_state,
  DROP COLUMN IF EXISTS email_attempts,
  DROP COLUMN IF EXISTS email_lease_until,
  DROP COLUMN IF EXISTS emailed_at;

DROP FUNCTION IF EXISTS public.crm_ai_sms_attempt(text);
DROP FUNCTION IF EXISTS public.crm_ai_sms_finish(text, text, text, text);
DROP FUNCTION IF EXISTS public.crm_ai_sms_begin(text);
DROP FUNCTION IF EXISTS public.crm_ai_sms_inbound(uuid, text);

DROP TRIGGER IF EXISTS crm_ai_spend_caps_keep_bot_limit ON public.crm_ai_spend_caps;
DROP FUNCTION IF EXISTS public.crm_ai_guard_last_bot_cap();

CREATE OR REPLACE FUNCTION public.crm_ai_contact_gate(p_thread uuid, p_calendar_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'thread_id', p_thread,
    'enabled', coalesce(c.enabled, false),
    'enabled_at', c.enabled_at,
    'enabled_by', c.enabled_by,
    'disabled_at', c.disabled_at,
    'disabled_by', c.disabled_by,
    'dnd', coalesce((SELECT coalesce(th.data->>'hold', '') = 'STOP' FROM crm_threads th WHERE th.id = p_thread), true),
    'bookings', coalesce((
      SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC)
      FROM (
        SELECT jsonb_build_object('appointment_id', a.id, 'calendar_id', a.calendar_id,
          'calendar_name', cal.data->>'name', 'created_at', b.created_at, 'status', b.status) AS x
        FROM crm_lead_appointments a
        JOIN bookings b ON b.id = a.booking_id
        JOIN crm_lead_calendars cal ON cal.id = a.calendar_id
        WHERE a.thread_id = p_thread AND a.calendar_id = ANY (coalesce(p_calendar_ids, '{}'::uuid[]))
        ORDER BY b.created_at DESC
        LIMIT 20
      ) q
    ), '[]'::jsonb)
  )
  FROM (SELECT 1) one
  LEFT JOIN crm_ai_contact_controls c ON c.thread_id = p_thread;
$$;

DROP TRIGGER IF EXISTS crm_ai_bots_go_live ON public.crm_ai_bots;
ALTER TABLE public.crm_ai_bots
  DROP COLUMN IF EXISTS real_texts,
  DROP COLUMN IF EXISTS real_texts_at,
  DROP COLUMN IF EXISTS real_texts_by;
CREATE OR REPLACE FUNCTION public.crm_ai_guard_bot_active()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids jsonb;
BEGIN
  IF NEW.status <> 'active' OR NEW.live_version_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT v.settings->'stop_on_booking'->'calendar_ids' INTO v_ids FROM crm_ai_bot_versions v WHERE v.id = NEW.live_version_id;
  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_ids) = 'array' THEN v_ids ELSE '[]'::jsonb END) AS w(id)
    JOIN crm_lead_calendars c ON c.id::text = w.id AND c.location_id = NEW.location_id AND c.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'An active AI bot needs a watched calendar at its location' USING ERRCODE = 'AIB01';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER crm_ai_bots_go_live BEFORE INSERT OR UPDATE OF status, live_version_id, location_id ON public.crm_ai_bots
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_guard_bot_active();
