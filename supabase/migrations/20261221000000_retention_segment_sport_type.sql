-- Capture kids.sport_type (falling back to legacy sport) in retention segment snapshots
-- for new inserts/updates without mutating existing closed-period evidence rows.
CREATE OR REPLACE FUNCTION public.retention_segment_state(j jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'division', CASE WHEN j->>'age_group' = 'HS' THEN 'High School' ELSE j->>'age_group' END,
    'sport', COALESCE(
      NULLIF(btrim(j->>'sport_type'), ''),
      NULLIF(btrim(j->>'sport'), '')
    ),
    'gender', j->'gender',
    'competition', j->'competition'
  )
$$;
