-- REVIEW ONLY. Not a migration.
-- Do not copy this file into supabase/migrations/.
-- Do not run it with supabase db push.
-- It is the database change Phase 2 could not apply from application code.

-- Gap 3. create_staff_booking rejects every session type that is not
-- private or cage, so Promote on a group class returns
-- event_or_appointment_workflow_required. The phone already calls this
-- function. Changing the allowed categories is a function replace, which
-- is a migration. The rest of the function (permission, idempotency,
-- duration, athlete location, entitlement) stays as it is in
-- supabase/migrations/20261120000010_scheduling_integrity.sql.
--
-- Proposed replacement of the category guard only:
--
--   IF NOT FOUND OR v_type.type_category NOT IN ('private', 'cage', 'group', 'class') THEN
--     RAISE EXCEPTION 'event_or_appointment_workflow_required';
--   END IF;
--
-- Confirm the live type_category values before applying. A group promote
-- still has to satisfy duration and athlete_not_at_location.

-- Gap 2 is not in this file. Owners are missing from
-- booking_waitlist policy bw_select_admin. The phone reads waitlist
-- through GET /api/owner/waitlist with the service role after an owner
-- or admin check, scoped to the caller's tenant. A later migration can
-- add 'owner' to that policy so the client can read the table directly.

-- Gap 1 is not in this file. gm_checklist_* is revoked from authenticated.
-- The phone reads and checks items through /api/owner/checklist, which
-- uses the service role after the same staff check. A later migration
-- would GRANT the tables back to authenticated and add owner RLS.

-- Gap 6. cancel_booking does not send SMS. The phone texts members who
-- already have a CRM thread via crm_execute. Members without a thread
-- are not texted. A database trigger or edge function would be required
-- to text every cancelled booking without a thread. That is not applied here.
