-- =============================================================================
-- Persisted per-tenant points_rules table
-- =============================================================================
-- Backs the Owner Portal's Points & Rewards -> Rules tab so adding, editing,
-- and toggling earning rules persists across refreshes and aligns with the
-- actual earning rules awarded in the database.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.points_rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  rule_key   text,
  action     text NOT NULL,
  points     integer NOT NULL CHECK (points > 0),
  is_active  boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS points_rules_tenant_rule_key_uidx
  ON public.points_rules (tenant_id, rule_key)
  WHERE rule_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS points_rules_tenant_sort_idx
  ON public.points_rules (tenant_id, sort_order, created_at);

ALTER TABLE public.points_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS points_rules_select_tenant ON public.points_rules;
CREATE POLICY points_rules_select_tenant ON public.points_rules
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
    OR (auth.jwt() ->> 'app_role') = 'super_admin'
  );

DROP POLICY IF EXISTS points_rules_write_admin ON public.points_rules;
CREATE POLICY points_rules_write_admin ON public.points_rules
  FOR ALL TO authenticated
  USING (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND (
      (auth.jwt() ->> 'app_role') = 'super_admin'
      OR tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
    )
  )
  WITH CHECK (
    (auth.jwt() ->> 'app_role') IN ('admin', 'owner', 'super_admin')
    AND (
      (auth.jwt() ->> 'app_role') = 'super_admin'
      OR tenant_id = NULLIF(auth.jwt() ->> 'tenant_id', '')::uuid
    )
  );

-- Seed default rules for all existing tenants, matching real DB award values.
INSERT INTO public.points_rules (tenant_id, rule_key, action, points, is_active, sort_order)
SELECT t.id, r.rule_key, r.action, r.points, true, r.sort_order
FROM public.tenants t
CROSS JOIN (
  VALUES
    ('weekly_visit_1',       '1st visit this week (booking completed)',  2,   10),
    ('weekly_visit_2',       '2nd visit this week (booking completed)',  3,   20),
    ('weekly_visit_3_plus',  '3rd+ visit this week (booking completed)', 5,   30),
    ('assignment_completed', 'Complete a coach-assigned drill',          25,  40),
    ('pr_hit',               'Hit a personal record (EV / distance)',    15,  50),
    ('bring_a_friend',       'Bring a Friend bonus',                     100, 60)
) AS r(rule_key, action, points, sort_order)
ON CONFLICT (tenant_id, rule_key) WHERE rule_key IS NOT NULL DO NOTHING;
