-- =============================================================================
-- Task #743 — GM-Only Messages & MLB Player Videos Catalog
-- =============================================================================
-- 1. Location GM resolution & RLS for parent/athlete messaging:
--    - `is_location_gm(user_id, location_id, tenant_id)` identifies a General
--      Manager assigned to a location (either a staff-preset coach assigned to
--      that location or a non-instructor admin in `staff_locations`). Regular
--      instructors (`capabilities->>'preset' = 'instructor'`) are explicitly
--      excluded.
--    - `get_family_location_gm()` resolves the deterministic GM recipient for
--      the signed-in parent's `families.primary_location_id` without exposing
--      individual instructor identities.
--    - `coach_messages_insert_own_parent` is tightened so parents can ONLY
--      address their family's primary location GM (blocking direct messages to
--      non-GM instructors at the DB layer).
--    - Location GMs (`admin` in `staff_locations`, `staff`-preset coaches at
--      that location, and `owner`/`super_admin`) can SELECT and mark viewed
--      incoming parent messages for their location, and SELECT attached
--      `parent_to_coach` videos without RLS recursion.
--
-- 2. Training videos catalog:
--    - Extend `training_videos.category` CHECK constraint to include
--      `mlb_player` while preserving historical `mental`, `situational`, and
--      `fielding` rows untouched in the database.
--    - Allow `owner` / `super_admin` alongside `admin` to manage
--      `training_videos` in the web portal.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1A. Helper: is_location_gm(p_user_id, p_location_id, p_tenant_id)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_location_gm(
  p_user_id     uuid,
  p_location_id uuid,
  p_tenant_id   uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_user_id IS NOT NULL
    AND p_location_id IS NOT NULL
    AND p_tenant_id IS NOT NULL
    AND (
      -- Path 1: Active staff-preset coach (GM) assigned to this location.
      EXISTS (
        SELECT 1
          FROM public.coaches c
         WHERE c.user_id = p_user_id
           AND c.tenant_id = p_tenant_id
           AND c.is_active = true
           AND (c.capabilities ->> 'preset') = 'staff'
           AND (
             c.primary_location_id = p_location_id
             OR EXISTS (
               SELECT 1
                 FROM public.coach_locations cl
                WHERE cl.coach_id = c.id
                  AND cl.location_id = p_location_id
             )
             OR EXISTS (
               SELECT 1
                 FROM public.staff_locations sl
                WHERE sl.user_id = p_user_id
                  AND sl.location_id = p_location_id
                  AND sl.tenant_id = p_tenant_id
             )
           )
      )
      OR (
        -- Path 2: Location admin/GM in staff_locations who is NOT an
        -- instructor-preset coach.
        EXISTS (
          SELECT 1
            FROM public.staff_locations sl
           WHERE sl.user_id = p_user_id
             AND sl.location_id = p_location_id
             AND sl.tenant_id = p_tenant_id
        )
        AND NOT EXISTS (
          SELECT 1
            FROM public.coaches c
           WHERE c.user_id = p_user_id
             AND c.tenant_id = p_tenant_id
             AND COALESCE(c.capabilities ->> 'preset', 'instructor') = 'instructor'
        )
      )
    );
$$;

ALTER FUNCTION public.is_location_gm(uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_location_gm(uuid, uuid, uuid) FROM public, anon;
GRANT  EXECUTE ON FUNCTION public.is_location_gm(uuid, uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.is_location_gm(uuid, uuid, uuid) IS
  'Returns true iff p_user_id is an authorized General Manager for (p_location_id, p_tenant_id). Excludes non-GM instructors (preset=instructor).';


-- ---------------------------------------------------------------------------
-- 1B. RPC: get_family_location_gm()
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_family_location_gm()
RETURNS TABLE (
  user_id       uuid,
  location_id   uuid,
  location_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id     uuid;
  v_location_id   uuid;
  v_location_name text;
  v_gm_user_id    uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  SELECT f.tenant_id, f.primary_location_id
    INTO v_tenant_id, v_location_id
    FROM public.families f
   WHERE f.parent_user_id = auth.uid()
   LIMIT 1;

  IF v_tenant_id IS NULL OR v_location_id IS NULL THEN
    RETURN;
  END IF;

  SELECT l.name
    INTO v_location_name
    FROM public.locations l
   WHERE l.id = v_location_id
     AND l.tenant_id = v_tenant_id;

  -- Priority 1: Active staff-preset coach assigned to this location.
  SELECT c.user_id
    INTO v_gm_user_id
    FROM public.coaches c
   WHERE c.tenant_id = v_tenant_id
     AND c.is_active = true
     AND c.user_id IS NOT NULL
     AND (c.capabilities ->> 'preset') = 'staff'
     AND (
       c.primary_location_id = v_location_id
       OR EXISTS (
         SELECT 1
           FROM public.coach_locations cl
          WHERE cl.coach_id = c.id
            AND cl.location_id = v_location_id
       )
       OR EXISTS (
         SELECT 1
           FROM public.staff_locations sl
          WHERE sl.user_id = c.user_id
            AND sl.location_id = v_location_id
            AND sl.tenant_id = v_tenant_id
       )
     )
   ORDER BY c.created_at ASC, c.user_id ASC
   LIMIT 1;

  -- Priority 2: Location admin/GM in staff_locations (excluding instructors).
  IF v_gm_user_id IS NULL THEN
    SELECT sl.user_id
      INTO v_gm_user_id
      FROM public.staff_locations sl
     WHERE sl.tenant_id = v_tenant_id
       AND sl.location_id = v_location_id
       AND NOT EXISTS (
         SELECT 1
           FROM public.coaches c
          WHERE c.user_id = sl.user_id
            AND c.tenant_id = v_tenant_id
            AND COALESCE(c.capabilities ->> 'preset', 'instructor') = 'instructor'
       )
     ORDER BY sl.created_at ASC, sl.user_id ASC
     LIMIT 1;
  END IF;

  IF v_gm_user_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT v_gm_user_id, v_location_id, v_location_name;
END;
$$;

ALTER FUNCTION public.get_family_location_gm() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_family_location_gm() FROM public, anon;
GRANT  EXECUTE ON FUNCTION public.get_family_location_gm() TO authenticated;

COMMENT ON FUNCTION public.get_family_location_gm() IS
  'Resolves the General Manager recipient (user_id, location_id, location_name) for the signed-in parent''s primary location. Returns 0 rows when no GM is assigned.';


-- ---------------------------------------------------------------------------
-- 1C. Recursion-safe helper for parent video verification in INSERT policy
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._parent_video_in_tenant(
  p_video_id  uuid,
  p_user_id   uuid,
  p_tenant_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.videos v
     WHERE v.id = p_video_id
       AND v.tenant_id = p_tenant_id
       AND v.uploaded_by_user_id = p_user_id
       AND v.purpose = 'parent_to_coach'
  );
$$;

ALTER FUNCTION public._parent_video_in_tenant(uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._parent_video_in_tenant(uuid, uuid, uuid) FROM public, anon;
GRANT  EXECUTE ON FUNCTION public._parent_video_in_tenant(uuid, uuid, uuid) TO authenticated;


-- ---------------------------------------------------------------------------
-- 1D. Tighten parent INSERT RLS: GM-only recipient for family's primary location
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS coach_messages_insert_own_parent ON public.coach_messages;
CREATE POLICY coach_messages_insert_own_parent ON public.coach_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND sender_user_id = auth.uid()
    AND (auth.jwt() ->> 'app_role') = 'parent'
    AND coach_messages.recipient_coach_user_id IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.kids k
        JOIN public.families f ON f.id = k.family_id
       WHERE k.id = coach_messages.recipient_kid_id
         AND f.id = coach_messages.recipient_family_id
         AND f.parent_user_id = auth.uid()
         AND f.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
         AND f.primary_location_id IS NOT NULL
         AND public.is_location_gm(
               coach_messages.recipient_coach_user_id,
               f.primary_location_id,
               (auth.jwt() ->> 'tenant_id')::uuid
             )
    )
    AND (
      coach_messages.video_id IS NULL
      OR public._parent_video_in_tenant(
           coach_messages.video_id,
           auth.uid(),
           (auth.jwt() ->> 'tenant_id')::uuid
         )
    )
  );

COMMENT ON POLICY coach_messages_insert_own_parent ON public.coach_messages IS
  'Parents may only send messages to an authorized General Manager assigned to their family''s primary location. Direct messages to non-GM instructors are blocked.';


-- ---------------------------------------------------------------------------
-- 1E. Location GM SELECT, INSERT & UPDATE policies on coach_messages
-- ---------------------------------------------------------------------------
-- Defense-in-depth: scope location GM (admin / staff-preset coach) replies
-- to families at their assigned location while keeping owner/super_admin
-- tenant-wide.
DROP POLICY IF EXISTS coach_messages_insert_own_coach ON public.coach_messages;
CREATE POLICY coach_messages_insert_own_coach ON public.coach_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND sender_user_id = auth.uid()
    AND (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.kids k
        JOIN public.families f ON f.id = k.family_id
       WHERE k.id = coach_messages.recipient_kid_id
         AND f.id = coach_messages.recipient_family_id
         AND f.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
         AND (
           (auth.jwt() ->> 'app_role') IN ('owner', 'super_admin')
           OR (
             f.primary_location_id IS NOT NULL
             AND public.is_location_gm(
                   auth.uid(),
                   f.primary_location_id,
                   (auth.jwt() ->> 'tenant_id')::uuid
                 )
           )
         )
    )
    AND (
      coach_messages.video_id IS NULL
      OR public._video_in_tenant(
           coach_messages.video_id,
           (auth.jwt() ->> 'tenant_id')::uuid
         )
    )
  );

DROP POLICY IF EXISTS coach_messages_select_location_gm ON public.coach_messages;
CREATE POLICY coach_messages_select_location_gm ON public.coach_messages
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    AND (
      sender_user_id = auth.uid()
      OR recipient_coach_user_id = auth.uid()
      OR (auth.jwt() ->> 'app_role') IN ('owner', 'super_admin')
      OR EXISTS (
        SELECT 1
          FROM public.families f
         WHERE f.id = coach_messages.recipient_family_id
           AND f.tenant_id = coach_messages.tenant_id
           AND f.primary_location_id IS NOT NULL
           AND public.is_location_gm(
                 auth.uid(),
                 f.primary_location_id,
                 coach_messages.tenant_id
               )
      )
    )
  );

DROP POLICY IF EXISTS coach_messages_update_location_gm ON public.coach_messages;
CREATE POLICY coach_messages_update_location_gm ON public.coach_messages
  FOR UPDATE TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    AND recipient_coach_user_id IS NOT NULL
    AND (
      recipient_coach_user_id = auth.uid()
      OR (auth.jwt() ->> 'app_role') IN ('owner', 'super_admin')
      OR EXISTS (
        SELECT 1
          FROM public.families f
         WHERE f.id = coach_messages.recipient_family_id
           AND f.tenant_id = coach_messages.tenant_id
           AND f.primary_location_id IS NOT NULL
           AND public.is_location_gm(
                 auth.uid(),
                 f.primary_location_id,
                 coach_messages.tenant_id
               )
      )
    )
  )
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    AND recipient_coach_user_id IS NOT NULL
    AND (
      recipient_coach_user_id = auth.uid()
      OR (auth.jwt() ->> 'app_role') IN ('owner', 'super_admin')
      OR EXISTS (
        SELECT 1
          FROM public.families f
         WHERE f.id = coach_messages.recipient_family_id
           AND f.tenant_id = coach_messages.tenant_id
           AND f.primary_location_id IS NOT NULL
           AND public.is_location_gm(
                 auth.uid(),
                 f.primary_location_id,
                 coach_messages.tenant_id
               )
      )
    )
  );


-- ---------------------------------------------------------------------------
-- 1F. Recursion-safe video SELECT policy for location GMs / admins / owners
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._gm_can_view_video(
  p_video_id  uuid,
  p_user_id   uuid,
  p_role      text,
  p_tenant_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_role IN ('coach', 'admin', 'owner', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.coach_messages cm
        LEFT JOIN public.families f ON f.id = cm.recipient_family_id
       WHERE cm.video_id = p_video_id
         AND cm.tenant_id = p_tenant_id
         AND (
           cm.sender_user_id = p_user_id
           OR cm.recipient_coach_user_id = p_user_id
           OR p_role IN ('owner', 'super_admin')
           OR (
             f.primary_location_id IS NOT NULL
             AND public.is_location_gm(p_user_id, f.primary_location_id, p_tenant_id)
           )
         )
    );
$$;

ALTER FUNCTION public._gm_can_view_video(uuid, uuid, text, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._gm_can_view_video(uuid, uuid, text, uuid) FROM public, anon;
GRANT  EXECUTE ON FUNCTION public._gm_can_view_video(uuid, uuid, text, uuid) TO authenticated;

DROP POLICY IF EXISTS videos_select_location_gm ON public.videos;
CREATE POLICY videos_select_location_gm ON public.videos
  FOR SELECT TO authenticated
  USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND public._gm_can_view_video(
          videos.id,
          auth.uid(),
          auth.jwt() ->> 'app_role',
          (auth.jwt() ->> 'tenant_id')::uuid
        )
  );


-- ---------------------------------------------------------------------------
-- 2. Training videos: add 'mlb_player' category (preserve legacy rows)
-- ---------------------------------------------------------------------------
ALTER TABLE public.training_videos
  DROP CONSTRAINT IF EXISTS training_videos_category_check;

ALTER TABLE public.training_videos
  ADD CONSTRAINT training_videos_category_check
  CHECK (category IN ('hitting', 'mlb_player', 'mental', 'situational', 'fielding'));

COMMENT ON COLUMN public.training_videos.category IS
  'Active catalog categories: hitting, mlb_player. Legacy categories (mental, situational, fielding) are preserved for historical records and filtered out of active mobile UI.';

-- Allow owners/super_admins alongside admins to manage training_videos.
DROP POLICY IF EXISTS training_videos_select_published ON public.training_videos;
CREATE POLICY training_videos_select_published ON public.training_videos
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (
      published_at IS NOT NULL
      OR (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    )
  );

DROP POLICY IF EXISTS training_videos_admin_write_insert ON public.training_videos;
CREATE POLICY training_videos_admin_write_insert ON public.training_videos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
  );

DROP POLICY IF EXISTS training_videos_admin_write_update ON public.training_videos;
CREATE POLICY training_videos_admin_write_update ON public.training_videos
  FOR UPDATE
  TO authenticated
  USING (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
  )
  WITH CHECK (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
  );

DROP POLICY IF EXISTS training_videos_admin_write_delete ON public.training_videos;
CREATE POLICY training_videos_admin_write_delete ON public.training_videos
  FOR DELETE
  TO authenticated
  USING (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
  );
