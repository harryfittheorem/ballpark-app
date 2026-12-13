-- Grant INSERT, UPDATE, DELETE on membership_plans to authenticated so the
-- existing admins_all_plans RLS policy (owner/admin scoped by tenant_id) works
-- for portal plan management without "permission denied for table membership_plans".
GRANT INSERT, UPDATE, DELETE ON public.membership_plans TO authenticated;
