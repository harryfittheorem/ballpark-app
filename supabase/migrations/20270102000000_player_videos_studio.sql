-- =============================================================================
-- Player swing videos + timestamped drawing annotations (web studio)
-- =============================================================================
-- Adds:
--   1. videos.purpose value 'player_video' (existing values kept)
--   2. player_videos  — a player's clip library row wrapping a videos asset
--   3. video_annotations — timestamped telestrator drawings + coach notes
--
-- Idempotent: IF NOT EXISTS / DROP POLICY IF EXISTS throughout.
-- RLS: tenant-pinned owner / admin / coach / super_admin access.
-- Portal API routes use the service role after verifying owner context.
-- =============================================================================

-- 1. videos.purpose ----------------------------------------------------------
ALTER TABLE public.videos
  DROP CONSTRAINT IF EXISTS videos_purpose_check;

ALTER TABLE public.videos
  ADD CONSTRAINT videos_purpose_check
  CHECK (purpose IN (
    'coach_message',
    'drill',
    'parent_to_coach',
    'training',
    'player_video'
  ));

COMMENT ON COLUMN public.videos.purpose IS
  'What this video was uploaded for. coach_message | drill | parent_to_coach | training | player_video.';

-- Owners, coaches, and admins can read player_video assets in their tenant.
DROP POLICY IF EXISTS videos_select_player_video_staff ON public.videos;
CREATE POLICY videos_select_player_video_staff ON public.videos
  FOR SELECT
  TO authenticated
  USING (
    purpose = 'player_video'
    AND tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

-- 2. player_videos -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.player_videos (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id   uuid        REFERENCES public.locations(id) ON DELETE SET NULL,
  kid_id        uuid        NOT NULL REFERENCES public.kids(id) ON DELETE CASCADE,
  video_id      uuid        NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  title         text        NOT NULL,
  tag           text        NOT NULL DEFAULT 'swing_check'
                            CHECK (tag IN ('swing_check', 'coach_demo', 'game_footage', 'home_practice', 'other')),
  camera_angle  text        NOT NULL DEFAULT 'side_view'
                            CHECK (camera_angle IN ('side_view', 'open_view', 'front_view', 'rear_view', 'other')),
  recorded_at   date,
  notes         text,
  uploaded_by   uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_videos_tenant_kid_created_idx
  ON public.player_videos (tenant_id, kid_id, created_at DESC);
CREATE INDEX IF NOT EXISTS player_videos_video_id_idx
  ON public.player_videos (video_id);

COMMENT ON TABLE public.player_videos IS
  'Player swing / practice clip library. Each row wraps a public.videos Mux asset.';

DROP TRIGGER IF EXISTS trg_player_videos_updated_at ON public.player_videos;
CREATE TRIGGER trg_player_videos_updated_at
  BEFORE UPDATE ON public.player_videos
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. video_annotations -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.video_annotations (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                   uuid        NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  player_video_id             uuid        NOT NULL REFERENCES public.player_videos(id) ON DELETE CASCADE,
  comparison_video_id         uuid        REFERENCES public.player_videos(id) ON DELETE SET NULL,
  comparison_source_video_id  uuid        REFERENCES public.videos(id) ON DELETE SET NULL,
  timestamp_ms                integer     NOT NULL DEFAULT 0,
  right_offset_ms             integer     NOT NULL DEFAULT 0,
  side                        text        NOT NULL DEFAULT 'both'
                                          CHECK (side IN ('left', 'right', 'both')),
  drawings                    jsonb       NOT NULL DEFAULT '[]'::jsonb,
  note                        text        NOT NULL DEFAULT '',
  created_by                  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT video_annotations_timestamp_nonneg CHECK (timestamp_ms >= 0),
  CONSTRAINT video_annotations_drawings_array CHECK (jsonb_typeof(drawings) = 'array')
);

CREATE INDEX IF NOT EXISTS video_annotations_tenant_player_ts_idx
  ON public.video_annotations (tenant_id, player_video_id, timestamp_ms ASC);

COMMENT ON TABLE public.video_annotations IS
  'Timestamped telestrator drawings and coach notes for the side-by-side swing studio.';
COMMENT ON COLUMN public.video_annotations.drawings IS
  'Array of { id, side, tool, color, width, pts: [{x,y}] } with x,y normalized 0..1 to the rendered video picture box.';

DROP TRIGGER IF EXISTS trg_video_annotations_updated_at ON public.video_annotations;
CREATE TRIGGER trg_video_annotations_updated_at
  BEFORE UPDATE ON public.video_annotations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. RLS ---------------------------------------------------------------------
ALTER TABLE public.player_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_annotations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS player_videos_select_staff ON public.player_videos;
CREATE POLICY player_videos_select_staff ON public.player_videos
  FOR SELECT TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

DROP POLICY IF EXISTS player_videos_insert_staff ON public.player_videos;
CREATE POLICY player_videos_insert_staff ON public.player_videos
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.kids k
        JOIN public.families f ON f.id = k.family_id
       WHERE k.id = player_videos.kid_id
         AND f.tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    )
    AND EXISTS (
      SELECT 1 FROM public.videos v
       WHERE v.id = player_videos.video_id
         AND v.tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    )
  );

DROP POLICY IF EXISTS player_videos_update_staff ON public.player_videos;
CREATE POLICY player_videos_update_staff ON public.player_videos
  FOR UPDATE TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  )
  WITH CHECK (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

DROP POLICY IF EXISTS player_videos_delete_staff ON public.player_videos;
CREATE POLICY player_videos_delete_staff ON public.player_videos
  FOR DELETE TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

DROP POLICY IF EXISTS video_annotations_select_staff ON public.video_annotations;
CREATE POLICY video_annotations_select_staff ON public.video_annotations
  FOR SELECT TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

DROP POLICY IF EXISTS video_annotations_insert_staff ON public.video_annotations;
CREATE POLICY video_annotations_insert_staff ON public.video_annotations
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
    AND EXISTS (
      SELECT 1 FROM public.player_videos pv
       WHERE pv.id = video_annotations.player_video_id
         AND pv.tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    )
  );

DROP POLICY IF EXISTS video_annotations_update_staff ON public.video_annotations;
CREATE POLICY video_annotations_update_staff ON public.video_annotations
  FOR UPDATE TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  )
  WITH CHECK (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

DROP POLICY IF EXISTS video_annotations_delete_staff ON public.video_annotations;
CREATE POLICY video_annotations_delete_staff ON public.video_annotations
  FOR DELETE TO authenticated
  USING (
    tenant_id = ((auth.jwt() ->> 'tenant_id')::uuid)
    AND (auth.jwt() ->> 'app_role') IN ('owner', 'admin', 'coach', 'super_admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.player_videos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.video_annotations TO authenticated;
GRANT ALL ON public.player_videos TO service_role;
GRANT ALL ON public.video_annotations TO service_role;
