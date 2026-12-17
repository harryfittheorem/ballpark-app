-- AI Bots, Phase 5: per-contact Enable/Disable, the "stop on booking" gate and
-- the go-live rules (one active bot per location, with a watched calendar).
--
-- PENDING: NOT APPROVED FOR THE SHARED DATABASE.
-- Lives outside supabase/migrations/ on purpose (post-merge pushes that folder
-- to the shared production project). Apply after the foundation, engine,
-- manager and routing files. Rehearse with scripts/ai-bots-sql-rehearsal.mjs
-- (always rolls back) against a staging project only.
--
-- Additive only: one new table, four new functions, and one index and one
-- trigger on crm_ai_bots. Button presses add rows to the existing crm_activity
-- (the contact timeline). CRM tags are not read or written. Reverse with
-- 20261221000000_crm_ai_bots_contacts.rollback.sql.
--
-- Rules (enforced by the app's contact gate, outside the model):
--   * The bot never sends first and replies only to contacts that are Enabled.
--   * New contacts have no row here, which means Disabled.
--   * DND (crm_threads.data->>'hold' = 'STOP') and suppression always win.
--   * A booking on a watched calendar made after the last Enable stops it,
--     whatever its status (a cancelled or no-show booking does not restart it).
--   * Pressing Enable again sets a new enabled_at, which overrides that stop.

-- ---------------------------------------------------------------------------
-- Going live: one active bot per location, and it must watch a calendar
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX crm_ai_bots_one_active ON public.crm_ai_bots (location_id) WHERE status = 'active';

-- Checked when a bot is turned on and whenever an active bot's live version
-- changes (publish, rollback). SQLSTATE AIB01 lets the portal explain it.
CREATE FUNCTION public.crm_ai_guard_bot_active()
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

-- ---------------------------------------------------------------------------
-- Per-contact control (one row per CRM thread)
-- ---------------------------------------------------------------------------
CREATE TABLE public.crm_ai_contact_controls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.crm_locations(location_id),
  thread_id uuid NOT NULL UNIQUE REFERENCES public.crm_threads(id),
  enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  enabled_by uuid,
  disabled_at timestamptz,
  disabled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_ai_contact_controls_enabled_check CHECK (NOT enabled OR enabled_at IS NOT NULL)
);
CREATE INDEX crm_ai_contact_controls_location ON public.crm_ai_contact_controls (location_id);

-- The thread's tenant and location are copied in, never taken from the caller.
CREATE FUNCTION public.crm_ai_contact_controls_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  t record;
BEGIN
  SELECT th.tenant_id, th.location_id INTO t FROM crm_threads th WHERE th.id = NEW.thread_id;
  IF NOT FOUND OR t.tenant_id IS DISTINCT FROM NEW.tenant_id OR t.location_id IS DISTINCT FROM NEW.location_id THEN
    RAISE EXCEPTION 'AI contact control does not match its thread';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER crm_ai_contact_controls_scope BEFORE INSERT OR UPDATE ON public.crm_ai_contact_controls
  FOR EACH ROW EXECUTE FUNCTION public.crm_ai_contact_controls_scope();

-- ---------------------------------------------------------------------------
-- Enable / Disable (staff button in the inbox contact panel)
-- ---------------------------------------------------------------------------
-- Returns {ok, changed, enabled, enabled_at, enabled_by, disabled_at, disabled_by}
-- or {ok:false, reason:'not_found'|'dnd'}. Enable always sets a new enabled_at
-- (so it overrides an earlier booking stop); Disable on a disabled contact
-- changes nothing. Every change is audited and shown in the contact timeline.
CREATE FUNCTION public.crm_ai_set_contact_bot(p_tenant uuid, p_thread uuid, p_enabled boolean, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  t record;
  c crm_ai_contact_controls%ROWTYPE;
  v_changed boolean := true;
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'p_enabled is required';
  END IF;
  SELECT th.id, th.tenant_id, th.location_id, th.data INTO t FROM crm_threads th WHERE th.id = p_thread FOR UPDATE;
  IF NOT FOUND OR t.tenant_id IS DISTINCT FROM p_tenant THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  IF p_enabled AND coalesce(t.data->>'hold', '') = 'STOP' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'dnd');
  END IF;

  SELECT * INTO c FROM crm_ai_contact_controls WHERE thread_id = p_thread FOR UPDATE;
  IF p_enabled THEN
    INSERT INTO crm_ai_contact_controls (tenant_id, location_id, thread_id, enabled, enabled_at, enabled_by)
    VALUES (t.tenant_id, t.location_id, p_thread, true, clock_timestamp(), p_actor)
    ON CONFLICT (thread_id) DO UPDATE SET enabled = true, enabled_at = clock_timestamp(), enabled_by = p_actor
    RETURNING * INTO c;
  ELSIF c.id IS NULL OR NOT c.enabled THEN
    v_changed := false;
  ELSE
    UPDATE crm_ai_contact_controls SET enabled = false, disabled_at = clock_timestamp(), disabled_by = p_actor
    WHERE id = c.id RETURNING * INTO c;
  END IF;

  IF v_changed THEN
    INSERT INTO crm_ai_audit (tenant_id, location_id, bot_id, actor_id, action, detail)
    VALUES (t.tenant_id, t.location_id, NULL, p_actor, CASE WHEN p_enabled THEN 'contact.enable' ELSE 'contact.disable' END,
      jsonb_build_object('thread_id', p_thread));
    INSERT INTO crm_activity (tenant_id, location_id, thread_id, actor, kind, evidence)
    VALUES (t.tenant_id, t.location_id, p_thread, p_actor,
      CASE WHEN p_enabled THEN 'ai bot enabled' ELSE 'ai bot disabled' END,
      jsonb_build_object('status', CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,
        'summary', CASE WHEN p_enabled THEN 'AI bot enabled for this contact' ELSE 'AI bot disabled for this contact' END));
  END IF;

  RETURN jsonb_build_object('ok', true, 'changed', v_changed, 'enabled', coalesce(c.enabled, false),
    'enabled_at', c.enabled_at, 'enabled_by', c.enabled_by, 'disabled_at', c.disabled_at, 'disabled_by', c.disabled_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- Gate facts for one contact (read by the reply pipeline and the inbox button)
-- ---------------------------------------------------------------------------
-- Bookings are those on the given (watched) calendars, any status, newest
-- first, at most 20; the app decides which ones count (made after enabled_at).
-- dnd is true when the thread is missing, so a lost thread never gets a reply.
CREATE FUNCTION public.crm_ai_contact_gate(p_thread uuid, p_calendar_ids uuid[])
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

-- ---------------------------------------------------------------------------
-- Access: service role only (the portal checks staff roles first)
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_ai_contact_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_ai_contact_controls FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_ai_contact_controls TO service_role;

REVOKE ALL ON FUNCTION
  public.crm_ai_contact_controls_scope(),
  public.crm_ai_guard_bot_active(),
  public.crm_ai_set_contact_bot(uuid, uuid, boolean, uuid),
  public.crm_ai_contact_gate(uuid, uuid[])
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.crm_ai_set_contact_bot(uuid, uuid, boolean, uuid),
  public.crm_ai_contact_gate(uuid, uuid[])
TO service_role;
