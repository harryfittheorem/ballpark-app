-- Fix infinite recursion in assignments_insert_own_coach.
-- Migration 20260614000001 widened the policy to staff roles but re-introduced
-- a raw EXISTS on videos, which cycles back through videos_select_assignment_parent.
-- Replace with _video_in_tenant() (SECURITY DEFINER) to break the cycle,
-- matching the identical fix applied to coach_messages in 20260614000002.

DROP POLICY IF EXISTS assignments_insert_own_coach ON public.assignments;

CREATE POLICY assignments_insert_own_coach ON public.assignments
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND coach_user_id = auth.uid()
    AND (auth.jwt() ->> 'app_role') IN ('coach', 'admin', 'owner', 'super_admin')
    AND EXISTS (
      SELECT 1
        FROM public.kids k
        JOIN public.families f ON f.id = k.family_id
       WHERE k.id = assignments.kid_id
         AND f.id = assignments.family_id
         AND f.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    )
    AND (
      assignments.drill_video_id IS NULL
      OR public._video_in_tenant(
           assignments.drill_video_id,
           (auth.jwt() ->> 'tenant_id')::uuid
         )
    )
  );
