-- =============================================================================
-- Automated Homework Rules & Self-Check Drill Assignments (Task #742)
-- =============================================================================
-- Adds:
--   1. Metadata columns on public.assignments so automated drills (from
--      completed session milestones or athlete self-check dropdowns) can be
--      assigned idempotently without requiring a specific coach_user_id, and
--      can optionally link to a catalog training_video_id.
--   2. public.homework_session_rules   (session-number milestone -> drill rules)
--   3. public.homework_prompt_options  ("What did you work on?" /
--                                       "What are you struggling with?" options)
--   4. public.homework_prompt_drills   (mapped drills per dropdown option)
--   5. public.kid_homework_checkins    (athlete self-check selection log)
--   6. public.seed_default_homework_rules(p_tenant_id uuid)
--   7. public.sync_session_homework_for_kid(p_kid_id uuid)
--   8. public.apply_self_check_homework(p_kid_id, p_worked_on_option_id,
--                                       p_struggling_with_option_id)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extend public.assignments for automated homework & training video links
-- -----------------------------------------------------------------------------
ALTER TABLE public.assignments
  ALTER COLUMN coach_user_id DROP NOT NULL;

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'coach';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'assignments_source_check'
       AND conrelid = 'public.assignments'::regclass
  ) THEN
    ALTER TABLE public.assignments
      ADD CONSTRAINT assignments_source_check
      CHECK (source IN ('coach', 'session_rule', 'self_check'));
  END IF;
END $$;

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS source_key text;

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS training_video_id uuid
    REFERENCES public.training_videos(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_kid_source_key
  ON public.assignments (kid_id, source_key)
  WHERE source_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_assignments_training_video_id
  ON public.assignments (training_video_id);


-- -----------------------------------------------------------------------------
-- 2. Table: homework_session_rules
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.homework_session_rules (
  id                         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                  uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  session_number             int         NOT NULL CHECK (session_number BETWEEN 1 AND 500),
  title                      text        NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description                text,
  training_video_id          uuid        REFERENCES public.training_videos(id) ON DELETE SET NULL,
  duration_estimate_minutes  int         CHECK (duration_estimate_minutes IS NULL OR duration_estimate_minutes BETWEEN 1 AND 240),
  point_reward               int         NOT NULL DEFAULT 25 CHECK (point_reward BETWEEN 0 AND 1000),
  sort_order                 int         NOT NULL DEFAULT 0,
  is_active                  boolean     NOT NULL DEFAULT true,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_homework_session_rules_tenant_session
  ON public.homework_session_rules (tenant_id, session_number, sort_order);

DROP TRIGGER IF EXISTS trg_homework_session_rules_updated_at ON public.homework_session_rules;
CREATE TRIGGER trg_homework_session_rules_updated_at
  BEFORE UPDATE ON public.homework_session_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.homework_session_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS homework_session_rules_select_tenant ON public.homework_session_rules;
CREATE POLICY homework_session_rules_select_tenant ON public.homework_session_rules
  FOR SELECT TO authenticated
  USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

DROP POLICY IF EXISTS homework_session_rules_staff_insert ON public.homework_session_rules;
CREATE POLICY homework_session_rules_staff_insert ON public.homework_session_rules
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS homework_session_rules_staff_update ON public.homework_session_rules;
CREATE POLICY homework_session_rules_staff_update ON public.homework_session_rules
  FOR UPDATE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  )
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS homework_session_rules_staff_delete ON public.homework_session_rules;
CREATE POLICY homework_session_rules_staff_delete ON public.homework_session_rules
  FOR DELETE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.homework_session_rules TO authenticated;
GRANT ALL ON public.homework_session_rules TO service_role;


-- -----------------------------------------------------------------------------
-- 3. Table: homework_prompt_options
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.homework_prompt_options (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  prompt_type text        NOT NULL CHECK (prompt_type IN ('worked_on', 'struggling_with')),
  label       text        NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  sort_order  int         NOT NULL DEFAULT 0,
  is_active   boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT homework_prompt_options_tenant_type_label_uniq UNIQUE (tenant_id, prompt_type, label)
);

CREATE INDEX IF NOT EXISTS idx_homework_prompt_options_tenant_type
  ON public.homework_prompt_options (tenant_id, prompt_type, sort_order);

DROP TRIGGER IF EXISTS trg_homework_prompt_options_updated_at ON public.homework_prompt_options;
CREATE TRIGGER trg_homework_prompt_options_updated_at
  BEFORE UPDATE ON public.homework_prompt_options
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.homework_prompt_options ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS homework_prompt_options_select_tenant ON public.homework_prompt_options;
CREATE POLICY homework_prompt_options_select_tenant ON public.homework_prompt_options
  FOR SELECT TO authenticated
  USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

DROP POLICY IF EXISTS homework_prompt_options_staff_insert ON public.homework_prompt_options;
CREATE POLICY homework_prompt_options_staff_insert ON public.homework_prompt_options
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS homework_prompt_options_staff_update ON public.homework_prompt_options;
CREATE POLICY homework_prompt_options_staff_update ON public.homework_prompt_options
  FOR UPDATE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  )
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

DROP POLICY IF EXISTS homework_prompt_options_staff_delete ON public.homework_prompt_options;
CREATE POLICY homework_prompt_options_staff_delete ON public.homework_prompt_options
  FOR DELETE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.homework_prompt_options TO authenticated;
GRANT ALL ON public.homework_prompt_options TO service_role;


-- -----------------------------------------------------------------------------
-- 4. Table: homework_prompt_drills
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.homework_prompt_drills (
  id                         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                  uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  option_id                  uuid        NOT NULL REFERENCES public.homework_prompt_options(id) ON DELETE CASCADE,
  title                      text        NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description                text,
  training_video_id          uuid        REFERENCES public.training_videos(id) ON DELETE SET NULL,
  duration_estimate_minutes  int         CHECK (duration_estimate_minutes IS NULL OR duration_estimate_minutes BETWEEN 1 AND 240),
  point_reward               int         NOT NULL DEFAULT 25 CHECK (point_reward BETWEEN 0 AND 1000),
  sort_order                 int         NOT NULL DEFAULT 0,
  is_active                  boolean     NOT NULL DEFAULT true,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  updated_at                 timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_homework_prompt_drills_option_sort
  ON public.homework_prompt_drills (option_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_homework_prompt_drills_tenant_id
  ON public.homework_prompt_drills (tenant_id);

DROP TRIGGER IF EXISTS trg_homework_prompt_drills_updated_at ON public.homework_prompt_drills;
CREATE TRIGGER trg_homework_prompt_drills_updated_at
  BEFORE UPDATE ON public.homework_prompt_drills
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.homework_prompt_drills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS homework_prompt_drills_select_tenant ON public.homework_prompt_drills;
CREATE POLICY homework_prompt_drills_select_tenant ON public.homework_prompt_drills
  FOR SELECT TO authenticated
  USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

DROP POLICY IF EXISTS homework_prompt_drills_staff_insert ON public.homework_prompt_drills;
CREATE POLICY homework_prompt_drills_staff_insert ON public.homework_prompt_drills
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.homework_prompt_options o
       WHERE o.id = homework_prompt_drills.option_id
         AND o.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    )
  );

DROP POLICY IF EXISTS homework_prompt_drills_staff_update ON public.homework_prompt_drills;
CREATE POLICY homework_prompt_drills_staff_update ON public.homework_prompt_drills
  FOR UPDATE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  )
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.homework_prompt_options o
       WHERE o.id = homework_prompt_drills.option_id
         AND o.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    )
  );

DROP POLICY IF EXISTS homework_prompt_drills_staff_delete ON public.homework_prompt_drills;
CREATE POLICY homework_prompt_drills_staff_delete ON public.homework_prompt_drills
  FOR DELETE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'super_admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.homework_prompt_drills TO authenticated;
GRANT ALL ON public.homework_prompt_drills TO service_role;


-- -----------------------------------------------------------------------------
-- 5. Table: kid_homework_checkins
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kid_homework_checkins (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                   uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kid_id                      uuid        NOT NULL REFERENCES public.kids(id) ON DELETE CASCADE,
  family_id                   uuid        NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  worked_on_option_id         uuid        REFERENCES public.homework_prompt_options(id) ON DELETE SET NULL,
  struggling_with_option_id   uuid        REFERENCES public.homework_prompt_options(id) ON DELETE SET NULL,
  created_at                  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kid_homework_checkins_kid_created
  ON public.kid_homework_checkins (kid_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kid_homework_checkins_tenant_id
  ON public.kid_homework_checkins (tenant_id);

ALTER TABLE public.kid_homework_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kid_homework_checkins_select_own ON public.kid_homework_checkins;
CREATE POLICY kid_homework_checkins_select_own ON public.kid_homework_checkins
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (
      family_id IN (
        SELECT id FROM public.families WHERE parent_user_id = auth.uid()
      )
      OR (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    )
  );

GRANT SELECT ON public.kid_homework_checkins TO authenticated;
GRANT ALL ON public.kid_homework_checkins TO service_role;


-- -----------------------------------------------------------------------------
-- 6. Starter defaults seeding helper
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_default_homework_rules(
  p_tenant_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_opt_id uuid;
BEGIN
  IF p_tenant_id IS NULL THEN
    RETURN;
  END IF;

  -- Seed session-number milestone rules only when the tenant has none yet.
  IF NOT EXISTS (
    SELECT 1 FROM public.homework_session_rules WHERE tenant_id = p_tenant_id
  ) THEN
    INSERT INTO public.homework_session_rules (
      tenant_id, session_number, title, description, duration_estimate_minutes, point_reward, sort_order
    ) VALUES
      (p_tenant_id, 1, 'Tee Setup & Balance Foundation',
       'Complete 25 dry swings focusing on an athletic stance, balanced load, and finishing tall on your back toe.',
       10, 25, 1),
      (p_tenant_id, 2, 'Lower Half Rotation & Separation',
       'Complete 3 sets of 10 hip-lead tee swings. Feel your belt buckle turn toward the pitcher before your hands fire.',
       15, 25, 2),
      (p_tenant_id, 3, 'Inside-Out Bat Path Drill',
       'Hit 25 tee swings set on the outer third, driving firm line drives to the opposite-field gap.',
       15, 25, 3),
      (p_tenant_id, 4, 'Front-Toss Timing & Rhythm',
       'Complete 3 rounds of 10 soft-toss swings. Start your load as the tosser''s hand drops to stay consistently on time.',
       15, 30, 4),
      (p_tenant_id, 5, 'Two-Strike Approach & Plate Coverage',
       'Choke up slightly and battle 20 pitches across all zones, focusing on hard contact up the middle.',
       15, 30, 5),
      (p_tenant_id, 6, 'High-Tee Barrel Control',
       'Take 20 swings off a chest-high tee keeping your hands above the ball and driving flat line drives.',
       15, 30, 6),
      (p_tenant_id, 8, 'Off-Speed Recognition & Weight Back',
       'Complete 25 mixed-speed front-toss reps. Keep weight stacked on your back hip until pitch release.',
       20, 35, 7),
      (p_tenant_id, 10, 'Game-Speed Exit Velo Challenge',
       'Take 30 max-intent swings off front toss or machine, tracking hard line-drive consistency.',
       20, 50, 8);
  END IF;

  -- Seed "What did you work on?" options + mapped drills when none exist yet.
  IF NOT EXISTS (
    SELECT 1 FROM public.homework_prompt_options
     WHERE tenant_id = p_tenant_id AND prompt_type = 'worked_on'
  ) THEN
    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Swing Mechanics & Bat Path', 1)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'One-Hand Top & Bottom Hand Tee Drill',
            'Hit 15 top-hand and 15 bottom-hand tee swings focusing on staying inside the ball through contact.',
            10, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Timing & Rhythm', 2)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Walk-Through Timing Tee Drill',
            'Complete 20 walk-through tee swings to build smooth rhythm and transfer momentum into a firm front side.',
            15, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Exit Velocity & Power', 3)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Max-Intent Gap-to-Gap Tee Rounds',
            'Hit 3 rounds of 10 max-intent tee swings resting 30 seconds between sets to maintain peak bat speed.',
            15, 30, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Plate Discipline & Pitch Selection', 4)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Zone Recognition Take-or-Swing Reps',
            'Track 25 front-toss pitches calling ball or strike early, swinging only at pitches in your damage zone.',
            10, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Opposite Field Hitting', 5)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Deep Outside-Tee Oppo Line Drives',
            'Set the tee deep on the outer corner and drive 25 line drives toward the opposite-field gap.',
            15, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'worked_on', 'Two-Strike Approach', 6)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Short-Stroke Contact Drill',
            'Widen your base slightly, eliminate extra stride movement, and spray 20 hard line drives up the middle.',
            10, 25, 1);
  END IF;

  -- Seed "What are you struggling with?" options + mapped drills when none exist yet.
  IF NOT EXISTS (
    SELECT 1 FROM public.homework_prompt_options
     WHERE tenant_id = p_tenant_id AND prompt_type = 'struggling_with'
  ) THEN
    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Rolling Over / Ground Balls', 1)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Palm-Up / Palm-Down High Finish Drill',
            'Take 25 tee swings pausing at extension to verify your top hand stays palm-up through the ball.',
            15, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Popping Up / Getting Under the Ball', 2)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'High-Tee Flat Barrel Path Drill',
            'Hit 20 swings off a chest-high tee keeping your barrel on plane and avoiding dipping the back shoulder.',
            15, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Late on Fastballs', 3)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Quick-Trigger Early Load Drill',
            'Complete 25 rapid front-toss swings focusing on getting your front foot down early and firing from launch position.',
            15, 30, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Lunging / Off-Speed Pitches', 4)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Back-Hip Hold & Wait Drill',
            'Pause for a 1-second count at toe-touch on 20 tee swings to keep your weight centered before rotating.',
            15, 30, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Casting Hands / Long Swing', 5)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Fence / Narrow-Space Connection Drill',
            'Stand a bat-length from a net or fence and take 20 compact dry swings keeping hands tight to your body.',
            10, 25, 1);

    INSERT INTO public.homework_prompt_options (tenant_id, prompt_type, label, sort_order)
    VALUES (p_tenant_id, 'struggling_with', 'Inconsistent Contact', 6)
    RETURNING id INTO v_opt_id;
    INSERT INTO public.homework_prompt_drills (tenant_id, option_id, title, description, duration_estimate_minutes, point_reward, sort_order)
    VALUES (p_tenant_id, v_opt_id, 'Small-Ball Eye-Hand Tracking Drill',
            'Hit 25 mini-wiffle or golf-size training balls off front toss, keeping your head still through contact.',
            10, 25, 1);
  END IF;
END;
$$;

ALTER FUNCTION public.seed_default_homework_rules(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_default_homework_rules(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_homework_rules(uuid) TO service_role;

-- Seed starter defaults for all existing tenants.
DO $$
DECLARE
  r_tenant record;
BEGIN
  FOR r_tenant IN SELECT id FROM public.tenants LOOP
    PERFORM public.seed_default_homework_rules(r_tenant.id);
  END LOOP;
END $$;


-- -----------------------------------------------------------------------------
-- 7. RPC: sync_session_homework_for_kid(p_kid_id)
-- -----------------------------------------------------------------------------
-- Computes the athlete's completed session count and idempotently assigns all
-- active session-number drill rules up to that session number.
CREATE OR REPLACE FUNCTION public.sync_session_homework_for_kid(
  p_kid_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id            uuid := auth.uid();
  v_jwt_tenant_id      uuid;
  v_app_role           text;
  v_family_id          uuid;
  v_kid_tenant_id      uuid;
  v_completed_bookings int := 0;
  v_cage_sessions      int := 0;
  v_completed_sessions int := 0;
  v_inserted_count     int := 0;
  v_next_milestone     int;
  v_rule               record;
  v_source_key         text;
  v_row_id             uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'sync_session_homework_for_kid: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_app_role      := auth.jwt() ->> 'app_role';

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'sync_session_homework_for_kid: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  SELECT k.family_id, f.tenant_id
    INTO v_family_id, v_kid_tenant_id
    FROM public.kids k
    JOIN public.families f ON f.id = k.family_id
   WHERE k.id = p_kid_id
     AND (
       f.parent_user_id = v_user_id
       OR v_app_role IN ('coach', 'admin', 'owner', 'super_admin')
     );

  IF v_family_id IS NULL THEN
    RAISE EXCEPTION 'sync_session_homework_for_kid: kid not found or not authorized' USING ERRCODE = '42501';
  END IF;

  IF v_kid_tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'sync_session_homework_for_kid: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::int INTO v_completed_bookings
    FROM public.bookings b
   WHERE b.kid_id = p_kid_id
     AND b.tenant_id = v_jwt_tenant_id
     AND b.status = 'completed';

  SELECT count(*)::int INTO v_cage_sessions
    FROM public.sessions s
   WHERE s.kid_id = p_kid_id
     AND s.tenant_id = v_jwt_tenant_id;

  v_completed_sessions := GREATEST(v_completed_bookings, v_cage_sessions);

  IF v_completed_sessions > 0 THEN
    FOR v_rule IN
      SELECT r.*
        FROM public.homework_session_rules r
       WHERE r.tenant_id = v_jwt_tenant_id
         AND r.is_active = true
         AND r.session_number <= v_completed_sessions
       ORDER BY r.session_number ASC, r.sort_order ASC, r.created_at ASC
    LOOP
      v_source_key := 'session:' || v_rule.session_number || ':rule:' || v_rule.id;

      INSERT INTO public.assignments (
        tenant_id,
        kid_id,
        family_id,
        coach_user_id,
        title,
        description,
        training_video_id,
        duration_estimate_minutes,
        point_reward,
        status,
        source,
        source_key
      ) VALUES (
        v_jwt_tenant_id,
        p_kid_id,
        v_family_id,
        NULL,
        v_rule.title,
        v_rule.description,
        v_rule.training_video_id,
        v_rule.duration_estimate_minutes,
        v_rule.point_reward,
        'pending',
        'session_rule',
        v_source_key
      )
      ON CONFLICT (kid_id, source_key) WHERE source_key IS NOT NULL DO NOTHING
      RETURNING id INTO v_row_id;

      IF v_row_id IS NOT NULL THEN
        v_inserted_count := v_inserted_count + 1;
      END IF;
    END LOOP;
  END IF;

  SELECT MIN(r.session_number) INTO v_next_milestone
    FROM public.homework_session_rules r
   WHERE r.tenant_id = v_jwt_tenant_id
     AND r.is_active = true
     AND r.session_number > v_completed_sessions;

  RETURN jsonb_build_object(
    'completed_sessions', v_completed_sessions,
    'newly_assigned_count', v_inserted_count,
    'next_milestone_session', v_next_milestone
  );
END;
$$;

ALTER FUNCTION public.sync_session_homework_for_kid(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_session_homework_for_kid(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.sync_session_homework_for_kid(uuid) TO authenticated;


-- -----------------------------------------------------------------------------
-- 8. RPC: apply_self_check_homework(p_kid_id, p_worked_on_option_id, p_struggling_with_option_id)
-- -----------------------------------------------------------------------------
-- Records the athlete's self-check dropdown selections and idempotently assigns
-- every active drill mapped to the chosen options.
CREATE OR REPLACE FUNCTION public.apply_self_check_homework(
  p_kid_id                    uuid,
  p_worked_on_option_id       uuid DEFAULT NULL,
  p_struggling_with_option_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id          uuid := auth.uid();
  v_jwt_tenant_id    uuid;
  v_app_role         text;
  v_family_id        uuid;
  v_kid_tenant_id    uuid;
  v_inserted_count   int := 0;
  v_matched_count    int := 0;
  v_assignment_ids   uuid[] := ARRAY[]::uuid[];
  v_drill            record;
  v_source_key       text;
  v_row_id           uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'apply_self_check_homework: not authenticated' USING ERRCODE = '28000';
  END IF;

  v_jwt_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  v_app_role      := auth.jwt() ->> 'app_role';

  IF v_jwt_tenant_id IS NULL THEN
    RAISE EXCEPTION 'apply_self_check_homework: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  IF p_worked_on_option_id IS NULL AND p_struggling_with_option_id IS NULL THEN
    RAISE EXCEPTION 'apply_self_check_homework: select at least one option' USING ERRCODE = '22023';
  END IF;

  SELECT k.family_id, f.tenant_id
    INTO v_family_id, v_kid_tenant_id
    FROM public.kids k
    JOIN public.families f ON f.id = k.family_id
   WHERE k.id = p_kid_id
     AND (
       f.parent_user_id = v_user_id
       OR v_app_role IN ('coach', 'admin', 'owner', 'super_admin')
     );

  IF v_family_id IS NULL THEN
    RAISE EXCEPTION 'apply_self_check_homework: kid not found or not authorized' USING ERRCODE = '42501';
  END IF;

  IF v_kid_tenant_id <> v_jwt_tenant_id THEN
    RAISE EXCEPTION 'apply_self_check_homework: tenant mismatch' USING ERRCODE = '42501';
  END IF;

  IF p_worked_on_option_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.homework_prompt_options o
       WHERE o.id = p_worked_on_option_id
         AND o.tenant_id = v_jwt_tenant_id
         AND o.prompt_type = 'worked_on'
         AND o.is_active = true
    ) THEN
      RAISE EXCEPTION 'apply_self_check_homework: invalid worked_on option' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_struggling_with_option_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.homework_prompt_options o
       WHERE o.id = p_struggling_with_option_id
         AND o.tenant_id = v_jwt_tenant_id
         AND o.prompt_type = 'struggling_with'
         AND o.is_active = true
    ) THEN
      RAISE EXCEPTION 'apply_self_check_homework: invalid struggling_with option' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.kid_homework_checkins (
    tenant_id,
    kid_id,
    family_id,
    worked_on_option_id,
    struggling_with_option_id
  ) VALUES (
    v_jwt_tenant_id,
    p_kid_id,
    v_family_id,
    p_worked_on_option_id,
    p_struggling_with_option_id
  );

  FOR v_drill IN
    SELECT d.*
      FROM public.homework_prompt_drills d
     WHERE d.tenant_id = v_jwt_tenant_id
       AND d.is_active = true
       AND d.option_id IN (p_worked_on_option_id, p_struggling_with_option_id)
     ORDER BY d.sort_order ASC, d.created_at ASC
  LOOP
    v_matched_count := v_matched_count + 1;
    v_source_key := 'self_check:' || v_drill.option_id || ':drill:' || v_drill.id;
    v_row_id := NULL;

    INSERT INTO public.assignments (
      tenant_id,
      kid_id,
      family_id,
      coach_user_id,
      title,
      description,
      training_video_id,
      duration_estimate_minutes,
      point_reward,
      status,
      source,
      source_key
    ) VALUES (
      v_jwt_tenant_id,
      p_kid_id,
      v_family_id,
      NULL,
      v_drill.title,
      v_drill.description,
      v_drill.training_video_id,
      v_drill.duration_estimate_minutes,
      v_drill.point_reward,
      'pending',
      'self_check',
      v_source_key
    )
    ON CONFLICT (kid_id, source_key) WHERE source_key IS NOT NULL DO NOTHING
    RETURNING id INTO v_row_id;

    IF v_row_id IS NOT NULL THEN
      v_inserted_count := v_inserted_count + 1;
      v_assignment_ids := array_append(v_assignment_ids, v_row_id);
    ELSE
      SELECT a.id INTO v_row_id
        FROM public.assignments a
       WHERE a.kid_id = p_kid_id
         AND a.source_key = v_source_key
       LIMIT 1;
      IF v_row_id IS NOT NULL THEN
        v_assignment_ids := array_append(v_assignment_ids, v_row_id);
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'newly_assigned_count', v_inserted_count,
    'matched_drills_count', v_matched_count,
    'assignment_ids', to_jsonb(v_assignment_ids)
  );
END;
$$;

ALTER FUNCTION public.apply_self_check_homework(uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_self_check_homework(uuid, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.apply_self_check_homework(uuid, uuid, uuid) TO authenticated;
