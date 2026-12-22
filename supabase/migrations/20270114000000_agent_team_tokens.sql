-- Team tokens: an optional role limit on an agent connection.
-- Additive and safe to run again. Empty means an ordinary personal connection.
-- Any value, including super_admin, marks a token a superadmin issued to share.
SET lock_timeout = '5s';
ALTER TABLE public.agent_grants ADD COLUMN IF NOT EXISTS team_role text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_grants_team_role_check' AND conrelid = 'public.agent_grants'::regclass) THEN
    ALTER TABLE public.agent_grants ADD CONSTRAINT agent_grants_team_role_check
      CHECK (team_role IS NULL OR team_role IN ('owner', 'admin', 'staff', 'super_admin'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_grants_team_locations_check' AND conrelid = 'public.agent_grants'::regclass) THEN
    ALTER TABLE public.agent_grants ADD CONSTRAINT agent_grants_team_locations_check
      CHECK (team_role IS NULL OR COALESCE(cardinality(location_ids), 0) > 0);
  END IF;
END $$;
RESET lock_timeout;
COMMENT ON COLUMN public.agent_grants.team_role IS 'NULL = personal connection. Otherwise the most this shared team token may do; only a superadmin can issue one.';
NOTIFY pgrst, 'reload schema';
