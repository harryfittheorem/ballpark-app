-- Add optional p_sport_type parameter to get_hittrax_leaderboard.
-- 'baseball' → sport_type = 'Baseball'
-- 'softball' → sport_type IN ('Fastpitch Softball', 'Slowpitch Softball')
-- NULL (default) → no sport filter, all athletes shown
--
-- Backward-compatible: existing callers that omit p_sport_type still work.
-- PostgreSQL requires a new function signature when adding a parameter, so
-- we CREATE OR REPLACE with the extended signature. Old callers with 4 args
-- (metric, scope, location_id, age_group) continue to work because the new
-- p_sport_type parameter has a DEFAULT of NULL.

CREATE OR REPLACE FUNCTION public.get_hittrax_leaderboard(
  p_metric      text,
  p_scope       text    DEFAULT 'national',
  p_location_id uuid    DEFAULT NULL,
  p_age_group   text    DEFAULT NULL,
  p_sport_type  text    DEFAULT NULL
)
RETURNS TABLE (
  kid_id     uuid,
  first_name text,
  last_name  text,
  age_group  text,
  value      numeric,
  rank       bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  v_tenant_id := NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: missing tenant_id claim' USING ERRCODE = '28000';
  END IF;

  IF p_metric NOT IN ('exit_velocity_mph', 'distance_ft') THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: unsupported metric %', p_metric USING ERRCODE = '22023';
  END IF;

  IF p_scope NOT IN ('national', 'clubhouse') THEN
    RAISE EXCEPTION 'get_hittrax_leaderboard: unsupported scope %', p_scope USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH ranked AS (
    SELECT
      k.id                                           AS kid_id,
      k.first_name,
      k.last_name,
      k.age_group,
      pb.value,
      RANK() OVER (ORDER BY pb.value DESC)           AS rank
    FROM public.personal_bests pb
    JOIN public.kids k
      ON k.id = pb.kid_id
    LEFT JOIN public.families f
      ON f.id = k.family_id
    WHERE pb.tenant_id  = v_tenant_id
      AND pb.metric     = p_metric
      AND (
        p_age_group IS NULL
        OR (p_age_group = 'unranked' AND k.age_group IS NULL)
        OR (p_age_group <> 'unranked' AND k.age_group = p_age_group)
      )
      AND (
        p_sport_type IS NULL
        OR (p_sport_type = 'baseball' AND k.sport_type = 'Baseball')
        OR (p_sport_type = 'softball' AND k.sport_type IN ('Fastpitch Softball', 'Slowpitch Softball'))
      )
      AND (
        p_scope = 'national'
        OR (
          p_scope = 'clubhouse'
          AND p_location_id IS NOT NULL
          AND f.primary_location_id = p_location_id
        )
      )
  )
  SELECT r.kid_id, r.first_name, r.last_name, r.age_group, r.value, r.rank
    FROM ranked r
   WHERE r.rank <= CASE WHEN p_scope = 'clubhouse' THEN 10 ELSE 40 END
   ORDER BY r.rank, r.first_name;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_hittrax_leaderboard(text, text, uuid, text, text) FROM public, anon;
GRANT  EXECUTE ON FUNCTION public.get_hittrax_leaderboard(text, text, uuid, text, text) TO authenticated;
